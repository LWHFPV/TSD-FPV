"""Offline simulator-only terrain audit; AGL is a model, not DJI terrain-following approval."""
import math
from datetime import datetime
from pyproj import Geod
from forest_evidence_adapter import Evidence, EXPECTED_SHA, vertical_reference_review
G=Geod(ellps="WGS84")
def review(mission,evidence,timestamp,as_of):
 if mission.get("schema")!="tsd.survey.simulation/1" or mission.get("simulationOnly") is not True:raise ValueError("SIMULATION_ONLY_REQUIRED")
 pts=mission.get("waypoints",[]);home=mission["home"];s=mission["settings"]
 if not 2<=len(pts)<=200 or any(p.get("index")!=i+1 for i,p in enumerate(pts)):raise ValueError("INVALID_WAYPOINT_SEQUENCE")
 mode=s.get("altitudeMode")
 if mode not in ("takeoff","agl"):raise ValueError("UNSUPPORTED_ALTITUDE_MODE")
 if s.get("batteryLimitPct")!=60:raise ValueError("INVALID_BATTERY_LIMIT")
 if not all(isinstance(p.get("heightM"),(int,float)) and math.isfinite(p["heightM"]) and 20<=p["heightM"]<=120 for p in pts):raise ValueError("INVALID_WAYPOINT_HEIGHT")
 base=evidence.elevation(home["lat"],home["lng"])
 def terrain_profile(a,b):
  az,_,d=G.inv(a["lng"],a["lat"],b["lng"],b["lat"]);n=max(1,math.ceil(d/10))
  if n>2000:raise ValueError("REVIEW_RANGE_EXCEEDED")
  vals=[]
  for i in range(n+1):
   lng,lat,_=G.fwd(a["lng"],a["lat"],az,d*i/n);vals.append(evidence.elevation(lat,lng))
  return d,vals
 def terrain_summary(legs):
  vals=[];length=0.0
  for a,b in legs:
   d,z=terrain_profile(a,b);length+=d;vals.extend(z)
  return {"distanceM":round(length,3),"samples":len(vals),"minTerrainM":min(vals),"maxTerrainM":max(vals),"terrainRangeM":max(vals)-min(vals),"minRelativeTerrainM":min(vals)-base,"maxRelativeTerrainM":max(vals)-base}
 sections={"entry":terrain_summary([(home,pts[0])]),"survey":terrain_summary(zip(pts,pts[1:])),"return":terrain_summary([(pts[-1],home)])}
 vertices=[];absalts=[]
 for p in pts:
  ground=evidence.elevation(p["lat"],p["lng"])
  absolute=base+p["heightM"] if mode=="takeoff" else ground+p["heightM"]
  agl=absolute-ground;vertices.append({"index":p["index"],"terrainM":ground,"modelAGLM":agl,"modelAbsoluteAltitudeM":absolute});absalts.append(absolute)
 route_agl=[];targets=[];deficits=[];segments=[]
 for i,(a,b) in enumerate(zip(pts,pts[1:])):
  az,_,d=G.inv(a["lng"],a["lat"],b["lng"],b["lat"]);n=max(1,math.ceil(d/10))
  if n>2000:raise ValueError("REVIEW_RANGE_EXCEEDED")
  samples=[]
  for j in range(n+1):
   f=j/n;lng,lat,_=G.fwd(a["lng"],a["lat"],az,d*f);ground=evidence.elevation(lat,lng)
   absolute=absalts[i]+(absalts[i+1]-absalts[i])*f;agl=absolute-ground;route_agl.append(agl)
   target=a["heightM"]+(b["heightM"]-a["heightM"])*f if mode=="agl" else None
   if target is not None:
    targets.append(target);deficit=max(0.0,target-agl)
    if deficit>.25:deficits.append({"segment":i+1,"sample":j,"deficitM":round(deficit,3),"terrainM":ground,"modelAGLM":agl,"targetAGLM":target})
   samples.append({"fraction":f,"terrainM":ground,"absoluteAltitudeM":absolute,"modelAGLM":agl})
  segments.append({"fromIndex":i+1,"toIndex":i+2,"distanceM":round(d,3),"minAGLM":min(x["modelAGLM"] for x in samples),"maxAGLM":max(x["modelAGLM"] for x in samples),"sampleCount":len(samples)})
 wx=evidence.weather_at(timestamp,as_of)
 return {"simulationOnly":True,"altitudeMode":mode,"homeTerrainM":base,"waypointCount":len(pts),"sections":sections,
 "vertexAGLMinM":min(x["modelAGLM"] for x in vertices),"vertexAGLMaxM":max(x["modelAGLM"] for x in vertices),
 "routeAGLMinM":min(route_agl),"routeAGLMaxM":max(route_agl),
 "requestedAGLMinM":min(targets) if targets else None,"requestedAGLMaxM":max(targets) if targets else None,
 "terrainFollowDeficitSampleCount":len(deficits),"terrainFollowMaxDeficitM":max((x["deficitM"] for x in deficits),default=0.0),
 "terrainFollowDeficitSamples":deficits[:50],"terrainFollowingContinuousModel":mode=="agl" and not deficits,
 "vertices":vertices,"surveySegmentProfiles":segments,"weather":wx,"batteryEstimatePct":None,
 "verticalReferenceReview":vertical_reference_review(getattr(evidence,"dem",None)),
 "coverageVerified":False,"clearanceVerified":False,"flightApproved":False,
 "limitations":["10 m path sampling is not the native DEM pixel resolution","AGL mode is a simulation interpretation only; DJI Fly/RC 2 terrain-following execution is unverified","Linear altitude interpolation between waypoints can under-clear terrain between points","No corridor-width obstacle survey, canopy model, branch/wire/pole model, or terrain occlusion","Entry/return vertical climb and descent sequencing is not modeled","Archived weather is replay only when stale","No battery prediction or real flight export"]}
if __name__=="__main__":
 import argparse,json
 p=argparse.ArgumentParser();p.add_argument("archive");p.add_argument("mission");p.add_argument("--as-of",required=True);a=p.parse_args()
 e=Evidence(a.archive,EXPECTED_SHA);t=datetime.fromisoformat(a.as_of)
 with open(a.mission,encoding="utf-8") as f:m=json.load(f)
 print(json.dumps(review(m,e,t,t),ensure_ascii=False,indent=2))

"""Simulation-only 2-D image-footprint overlap review using DEM samples."""
import math
from pyproj import Geod
G=Geod(ellps="WGS84")
CAMERA_PROFILES={
 "M3_WIDE_20MP":{"aircraft":"DJI Mavic 3","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://www.dji.com/support/product/mavic-3"},
 "M3_TELE_12MP":{"aircraft":"DJI Mavic 3","photoMP":12,"dfov":15,"aspect":(4,3),"source":"https://www.dji.com/support/product/mavic-3"},
 "M3CINE_WIDE_20MP":{"aircraft":"DJI Mavic 3 Cine","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://www.dji.com/support/product/mavic-3"},
 "M3CINE_TELE_12MP":{"aircraft":"DJI Mavic 3 Cine","photoMP":12,"dfov":15,"aspect":(4,3),"source":"https://www.dji.com/support/product/mavic-3"},
 "M3CLASSIC_WIDE_20MP":{"aircraft":"DJI Mavic 3 Classic","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://www.dji.com/mavic-3-classic/specs"},
 "M3PRO_WIDE_20MP":{"aircraft":"DJI Mavic 3 Pro","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://www.dji.com/mavic-3-pro/specs"},
 "M3PRO_MEDIUM_TELE_12MP":{"aircraft":"DJI Mavic 3 Pro","photoMP":12,"dfov":35,"aspect":(4,3),"source":"https://www.dji.com/mavic-3-pro/specs"},
 "M3PRO_TELE_12MP":{"aircraft":"DJI Mavic 3 Pro","photoMP":12,"dfov":15,"aspect":(4,3),"source":"https://www.dji.com/mavic-3-pro/specs"},
 "M3PROCINE_WIDE_20MP":{"aircraft":"DJI Mavic 3 Pro Cine","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://www.dji.com/mavic-3-pro/specs"},
 "M3PROCINE_MEDIUM_TELE_12MP":{"aircraft":"DJI Mavic 3 Pro Cine","photoMP":12,"dfov":35,"aspect":(4,3),"source":"https://www.dji.com/mavic-3-pro/specs"},
 "M3PROCINE_TELE_12MP":{"aircraft":"DJI Mavic 3 Pro Cine","photoMP":12,"dfov":15,"aspect":(4,3),"source":"https://www.dji.com/mavic-3-pro/specs"},
 "M3M_WIDE_20MP":{"aircraft":"DJI Mavic 3M","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://enterprise.dji.com/mavic-3-m/specs"},
 "M3E_WIDE_20MP":{"aircraft":"DJI Mavic 3E","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://enterprise.dji.com/mavic-3-enterprise/specs"},
 "M3E_TELE_12MP":{"aircraft":"DJI Mavic 3E","photoMP":12,"dfov":15,"aspect":(4,3),"source":"https://enterprise.dji.com/mavic-3-enterprise/specs"},
 "M4E_WIDE_20MP":{"aircraft":"DJI Matrice 4E","photoMP":20,"dfov":84,"aspect":(5280,3956),"source":"https://enterprise.dji.com/matrice-4-series/specs"},
 "M4E_MEDIUM_TELE_12MP":{"aircraft":"DJI Matrice 4E","photoMP":12,"dfov":35,"aspect":(4,3),"source":"https://enterprise.dji.com/matrice-4-series/specs"},
 "M4E_TELE_12MP":{"aircraft":"DJI Matrice 4E","photoMP":12,"dfov":15,"aspect":(4,3),"source":"https://enterprise.dji.com/matrice-4-series/specs"},
 "AIR3S_WIDE_12MP":{"aircraft":"DJI Air 3S","photoMP":12,"dfov":84,"aspect":(4,3),"source":"https://www.dji.com/air-3s/specs"},
 "AIR3S_MEDIUM_TELE_12MP":{"aircraft":"DJI Air 3S","photoMP":12,"dfov":35,"aspect":(4,3),"source":"https://www.dji.com/air-3s/specs"},
 "MINI4PRO_WIDE_12MP":{"aircraft":"DJI Mini 4 Pro","photoMP":12,"dfov":82.1,"aspect":(4,3),"source":"https://www.dji.com/au/mini-4-pro/specs"},
 "MINI5PRO_WIDE_12MP":{"aircraft":"DJI Mini 5 Pro","photoMP":12,"dfov":84,"aspect":(4,3),"source":"https://www.dji.com/se/mini-5-pro/specs?set_region=SE"},
 "AIR3_WIDE_12MP":{"aircraft":"DJI Air 3","photoMP":12,"dfov":82.0,"aspect":(4,3),"source":"https://www.dji.com/air-3/specs"},
 "AIR3_MEDIUM_TELE_12MP":{"aircraft":"DJI Air 3","photoMP":12,"dfov":35.0,"aspect":(4,3),"source":"https://www.dji.com/air-3/specs"},
 "M3T_WIDE_12MP":{"aircraft":"DJI Mavic 3T","photoMP":12,"dfov":84.0,"aspect":(4,3),"source":"https://enterprise.dji.com/mavic-3-enterprise/specs"},
 "M3T_TELE_12MP":{"aircraft":"DJI Mavic 3T","photoMP":12,"dfov":15.0,"aspect":(4,3),"source":"https://enterprise.dji.com/mavic-3-enterprise/specs"},
 "M3T_THERMAL_640X512":{"aircraft":"DJI Mavic 3T","photoMP":0.32768,"dfov":61.0,"aspect":(5,4),"source":"https://enterprise.dji.com/mavic-3-enterprise/specs"}}
def _xy(o,p):
 az,_,d=G.inv(o["lng"],o["lat"],p["lng"],p["lat"]);a=math.radians(az);return d*math.sin(a),d*math.cos(a)
def _ll(o,e,n):
 d=math.hypot(e,n);az=math.degrees(math.atan2(e,n));lng,lat,_=G.fwd(o["lng"],o["lat"],az,d);return {"lat":lat,"lng":lng}
def _area(p):
 return abs(sum(p[i][0]*p[(i+1)%len(p)][1]-p[(i+1)%len(p)][0]*p[i][1] for i in range(len(p)))/2)
def _signed(p):
 return sum(p[i][0]*p[(i+1)%len(p)][1]-p[(i+1)%len(p)][0]*p[i][1] for i in range(len(p)))/2
def _clip(subject,clip):
 out=list(subject);orient=1 if _signed(clip)>=0 else -1
 def side(a,b,p):return orient*((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]))
 def cross(p,q,a,b):
  x1,y1=p;x2,y2=q;x3,y3=a;x4,y4=b;den=(x1-x2)*(y3-y4)-(y1-y2)*(x3-x4)
  if abs(den)<1e-12:return q
  d1=x1*y2-y1*x2;d2=x3*y4-y3*x4
  return ((d1*(x3-x4)-(x1-x2)*d2)/den,(d1*(y3-y4)-(y1-y2)*d2)/den)
 for i,a in enumerate(clip):
  b=clip[(i+1)%len(clip)]
  if not out:break
  inp=out;out=[];prev=inp[-1];pin=side(a,b,prev)>=-1e-9
  for cur in inp:
   cin=side(a,b,cur)>=-1e-9
   if cin:
    if not pin:out.append(cross(prev,cur,a,b))
    out.append(cur)
   elif pin:out.append(cross(prev,cur,a,b))
   prev,pin=cur,cin
 return out
def _overlap_pct(a,b):
 aa,bb=_area(a),_area(b)
 if max(aa,bb)<=1e-8:return 0.0
 return max(0.0,min(100.0,100*_area(_clip(a,b))/max(aa,bb)))
def _fov(profile):
 w,h=profile["aspect"];d=math.hypot(w,h);t=math.tan(math.radians(profile["dfov"])/2)
 th=t*w/d;tv=t*h/d
 return {"horizontalDeg":math.degrees(2*math.atan(th)),"verticalDeg":math.degrees(2*math.atan(tv)),"th":th,"tv":tv}
def review_overlap(mission,terrain,rows,canopy_m=0,elevation_at=None,camera_profile=None,gimbal_yaw_mode="aircraft_heading"):
 if mission.get("schema")!="tsd.survey.simulation/1" or mission.get("simulationOnly") is not True or terrain.get("simulationOnly") is not True:raise ValueError("SIMULATION_ONLY_REQUIRED")
 nav_pts=mission.get("waypoints",[]);s=mission.get("settings",{});verts=terrain.get("vertices",[])
 photo_plan=mission.get("photoPlan")
 if photo_plan:
  if photo_plan.get("triggerMode")!="timed_straight_leg" or photo_plan.get("intervalS")!=2 or photo_plan.get("actualShutterIntervalVerified") is not False or photo_plan.get("captureDuringTurns") is not False or photo_plan.get("waypointPhotoCommands")!=0:raise ValueError("INVALID_TIMED_PHOTO_PLAN")
  events=photo_plan.get("events",[])
  if len(events)!=len(nav_pts) or any(e.get("waypointIndex")!=i+1 for i,e in enumerate(events)):raise ValueError("PHOTO_EVENT_WAYPOINT_MISMATCH")
  if any(p.get("action")!="none" for p in nav_pts):raise ValueError("WAYPOINT_PHOTO_COMMAND_NOT_SEPARATED")
  segs=mission.get("routeSegments",[])
  if len(segs)!=len(nav_pts)-1:raise ValueError("ROUTE_SEGMENT_COUNT_MISMATCH")
  for i,seg in enumerate(segs):
   if seg.get("fromIndex")!=i+1 or seg.get("toIndex")!=i+2:raise ValueError("ROUTE_SEGMENT_INDEX_MISMATCH")
   if seg.get("type")=="turn_transition" and seg.get("captureDuringSegment") is not False:raise ValueError("CAPTURE_DURING_TURN")
   if seg.get("type")=="survey_straight" and seg.get("captureDuringSegment") is not True:raise ValueError("TIMED_CAPTURE_NOT_ON_SURVEY_LEG")
  pts=[{**p,"action":"photo"} for p in nav_pts]
 else:
  pts=nav_pts
 if not 2<=len(pts)<=200 or len(verts)!=len(pts) or terrain.get("waypointCount")!=len(pts):raise ValueError("VERTEX_COUNT_MISMATCH")
 if not isinstance(canopy_m,(int,float)) or not math.isfinite(canopy_m) or canopy_m<0:raise ValueError("INVALID_CANOPY")
 mode=s.get("altitudeMode")
 if mode not in ("takeoff","agl") or s.get("gimbalPitchDeg")!=-90:raise ValueError("UNSUPPORTED_ALTITUDE_OR_GIMBAL")
 if gimbal_yaw_mode!="aircraft_heading":raise ValueError("UNVERIFIED_GIMBAL_YAW_MODE")
 if not rows or len(rows)<2:raise ValueError("MULTIPLE_ROWS_REQUIRED")
 pid=camera_profile or mission.get("cameraProfile")
 if not pid and mission.get("aircraft")=="DJI Air 3":pid="AIR3_WIDE_12MP"
 if not pid:raise ValueError("EXPLICIT_CAMERA_PROFILE_REQUIRED")
 if pid not in CAMERA_PROFILES:raise ValueError("UNKNOWN_CAMERA_PROFILE")
 profile=CAMERA_PROFILES[pid]
 if mission.get("aircraft")!=profile["aircraft"]:raise ValueError("AIRCRAFT_CAMERA_PROFILE_MISMATCH")
 if abs(float(s.get("photoMP",-1))-profile["photoMP"])>1e-6:raise ValueError("CAMERA_RESOLUTION_PROFILE_MISMATCH")
 if s.get("photoIntervalS")!=2:raise ValueError("TWO_SECOND_INTERVAL_REQUIRED")
 ft,st=s.get("frontOverlapPct"),s.get("sideOverlapPct")
 if any(not isinstance(x,(int,float)) or not math.isfinite(x) or not 0<=x<=95 for x in (ft,st)):raise ValueError("INVALID_TARGET")
 if not isinstance(terrain.get("homeTerrainM"),(int,float)) or not math.isfinite(terrain["homeTerrainM"]):raise ValueError("INVALID_HOME_TERRAIN")
 expected=1;groups=[]
 for row in rows:
  a,b=row.get("firstIndex"),row.get("lastIndex")
  if type(a)is not int or type(b)is not int or a!=expected or not a<b<=len(pts):raise ValueError("INVALID_ROW_PARTITION")
  groups.append(list(range(a-1,b)));expected=b+1
 if expected!=len(pts)+1:raise ValueError("INVALID_ROW_PARTITION")
 origin=pts[0];pos=[_xy(origin,p) for p in pts]
 if any(not all(map(math.isfinite,p)) or math.hypot(*p)>1500 for p in pos):raise ValueError("INVALID_LOCAL_GEOMETRY")
 headings=[]
 for g in groups:
  az,_,d=G.inv(pts[g[0]]["lng"],pts[g[0]]["lat"],pts[g[-1]]["lng"],pts[g[-1]]["lat"])
  if d<.1:raise ValueError("DEGENERATE_ROW")
  headings.append(az)
 fov=_fov(profile);base=terrain["homeTerrainM"];polys=[];meta=[]
 for ri,g in enumerate(groups):
  a=math.radians(headings[ri]);ue,un=math.sin(a),math.cos(a);ve,vn=math.cos(a),-math.sin(a)
  for i in g:
   p,z=pts[i],verts[i]
   if p.get("index")!=i+1 or z.get("index")!=i+1 or p.get("action")!="photo":raise ValueError("INVALID_PHOTO_SEQUENCE")
   ground=z.get("terrainM")
   if not isinstance(ground,(int,float)) or not math.isfinite(ground):raise ValueError("INVALID_TERRAIN_VERTEX")
   if mode=="takeoff":alt=base+p["heightM"];expected_agl=alt-ground
   else:alt=ground+p["heightM"];expected_agl=p["heightM"]
   if abs(z.get("modelAGLM",float("inf"))-expected_agl)>1e-6:raise ValueError("AGL_MISMATCH")
   agl=alt-ground-canopy_m
   if agl<=0:raise ValueError("NONPOSITIVE_SURFACE_HEIGHT")
   corners=[];geo_corners=[]
   for sa,sc in ((-1,-1),(1,-1),(1,1),(-1,1)):
    h=agl;corner=None
    for _ in range(8):
     along=sa*h*fov["tv"];across=sc*h*fov["th"]
     corner=_ll(p,along*ue+across*ve,along*un+across*vn)
     zg=elevation_at(corner["lat"],corner["lng"]) if elevation_at else ground
     if not isinstance(zg,(int,float)) or not math.isfinite(zg):raise ValueError("INVALID_SURFACE_ELEVATION")
     nh=alt-zg-canopy_m
     if nh<=0:raise ValueError("NONPOSITIVE_SURFACE_HEIGHT")
     if abs(nh-h)<.02:h=nh;break
     h=nh
    corners.append(_xy(origin,corner));geo_corners.append({"lat":corner["lat"],"lng":corner["lng"]})
   area=_area(corners)
   if area<=.01:raise ValueError("DEGENERATE_IMAGE_FOOTPRINT")
   polys.append(corners);meta.append({"index":p["index"],"row":ri+1,"centerAGLM":agl,"terrainM":ground,"cameraAltitudeM":alt,"footprintAreaM2":area,"modelCornersWgs84":geo_corners})
 def station(i,ri):
  a=math.radians(headings[ri]);return pos[i][0]*math.sin(a)+pos[i][1]*math.cos(a)
 front=[_overlap_pct(polys[a],polys[b]) for g in groups for a,b in zip(g,g[1:])]
 side=[]
 for ri in range(len(groups)-1):
  for src,dst,sri in ((groups[ri],groups[ri+1],ri),(groups[ri+1],groups[ri],ri+1)):
   for i in src:
    j=min(dst,key=lambda k:abs(station(k,sri)-station(i,sri)))
    side.append(_overlap_pct(polys[i],polys[j]))
 areas=[m["footprintAreaM2"] for m in meta]
 return {"simulationOnly":True,"cameraProfile":pid,"cameraModel":f'{profile["aircraft"]} {pid} {profile["dfov"]}deg diagonal {profile["aspect"][0]}:{profile["aspect"][1]}',"cameraProfileDetails":profile,"cameraFov":{"diagonalDeg":profile["dfov"],"horizontalDeg":fov["horizontalDeg"],"verticalDeg":fov["verticalDeg"],"aspectRatio":f'{profile["aspect"][0]}:{profile["aspect"][1]}'},
 "surfaceSampling":"DEM_footprint_corner_samples" if elevation_at else "center_elevation_held_constant","altitudeMode":mode,"overlapDefinition":"intersection_area_divided_by_larger_footprint_area_conservative",
 "canopyAssumptionM":canopy_m,"photoCount":len(pts),"waypointPhotoCommandCount":0 if photo_plan else sum(p.get("action")=="photo" for p in nav_pts),"photoTriggerMode":"timed_straight_leg" if photo_plan else "waypoint_action","frontPairs":len(front),"sideComparisons":len(side),
 "frontMinPct":min(front) if front else None,"sideMinPct":min(side) if side else None,
 "frontBelowTarget":sum(x+1e-8<ft for x in front),"sideBelowTarget":sum(x+1e-8<st for x in side),
 "frontTargetPct":ft,"sideTargetPct":st,"footprintAreaMinM2":min(areas),"footprintAreaMaxM2":max(areas),"footprints":meta,
 "coverageVerified":False,"clearanceVerified":False,"batteryEstimatePct":None,"flightApproved":False,
 "limitations":["2-D polygon overlap is not full photogrammetric bundle adjustment or image-content validation","Aircraft-heading gimbal yaw is an unverified assumption","Canopy height is an assumption unless supplied by validated canopy data","DEM corner samples do not model branches, wires, poles, occlusion or obstacle clearance","2 s straight-row model does not validate turns, trigger latency or actual shutter timing","Conservative overlap metric is an internal screening rule, not a DJI-certified acceptance metric","No battery model, RC 2 validation or real flight export"]}

"""Adaptive simulator-only forest survey planner prototype; never a flight exporter."""
import argparse,json,math
from datetime import datetime
from pyproj import Geod,Transformer
from forest_evidence_adapter import Evidence,EXPECTED_SHA
from forest_overlap_review_v2 import CAMERA_PROFILES,_fov,review_overlap
from forest_mission_terrain_review_v2 import review as review_terrain
G=Geod(ellps="WGS84")
def _xy(o,p):
 az,_,d=G.inv(o["lng"],o["lat"],p["lng"],p["lat"]);a=math.radians(az);return d*math.sin(a),d*math.cos(a)
def _ll(o,e,n):
 d=math.hypot(e,n);az=math.degrees(math.atan2(e,n));lng,lat,_=G.fwd(o["lng"],o["lat"],az,d);return {"lat":lat,"lng":lng}
def _hits(poly,y):
 h=[]
 for i,a in enumerate(poly):
  b=poly[(i+1)%len(poly)]
  if (a[1]<=y<b[1]) or (b[1]<=y<a[1]):h.append(a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]))
 if len(h)!=2:raise ValueError("SCANLINE_INTERSECTION_FAILED")
 return min(h),max(h)

def review_wind(mission, weather):
 """Project one archived 10 m forecast vector onto each planned route leg; screening only."""
 if mission.get("simulationOnly") is not True:
  raise ValueError("SIMULATION_ONLY_REQUIRED")
 if not isinstance(weather,dict) or weather.get("kind")!="archived_model_forecast":
  raise ValueError("ARCHIVED_WEATHER_REQUIRED")
 values=weather.get("values") or {}
 direction=values.get("wind_direction_10m")
 mean=values.get("wind_speed_10m")
 gust=values.get("wind_gusts_10m")
 if any(type(v) not in (int,float) or not math.isfinite(v) for v in (direction,mean,gust)):
  raise ValueError("INVALID_WIND_VALUES")
 if not 0<=direction<=360 or mean<0 or gust<0:
  raise ValueError("WIND_VALUES_OUT_OF_RANGE")
 gust_screen=max(mean,gust)
 wind_to=(direction+180)%360
 pts=mission.get("waypoints",[])
 route=mission.get("routeSegments",[])
 if len(pts)<2 or len(route)!=len(pts)-1:
  raise ValueError("WIND_ROUTE_SEGMENT_COUNT_MISMATCH")
 segments=[]
 for i,seg in enumerate(route):
  if seg.get("fromIndex")!=i+1 or seg.get("toIndex")!=i+2:
   raise ValueError("INVALID_WIND_ROUTE_INDEX")
  a,b=pts[i],pts[i+1]
  az,_,distance=G.inv(a["lng"],a["lat"],b["lng"],b["lat"])
  if not math.isfinite(distance) or distance<0.1:
   raise ValueError("DEGENERATE_WIND_SEGMENT")
  bearing=az%360
  relative=math.radians(((wind_to-bearing+180)%360)-180)
  along=mean*math.cos(relative)
  cross=mean*math.sin(relative)
  gust_along=gust_screen*math.cos(relative)
  gust_cross=gust_screen*math.sin(relative)
  target=seg.get("speedMps",b.get("speedMps"))
  if type(target) not in (int,float) or not math.isfinite(target) or target<=0:
   raise ValueError("INVALID_WIND_TARGET_GROUND_SPEED")
  required=math.hypot(target-along,cross)
  gust_required=math.hypot(target-gust_along,gust_cross)
  segments.append({
   "fromIndex":i+1,"toIndex":i+2,"type":seg.get("type","unknown"),
   "distanceM":round(distance,3),"routeBearingDeg":round(bearing,2),
   "targetGroundSpeedMps":round(target,3),
   "headwindMps":round(max(0.0,-along),3),
   "tailwindMps":round(max(0.0,along),3),
   "crosswindMps":round(abs(cross),3),
   "requiredAirspeedMps":round(required,3),
   "gustRequiredAirspeedMps":round(gust_required,3),
   "captureDuringSegment":seg.get("captureDuringSegment") is True
  })
 def maximum(key):
  return round(max(x[key] for x in segments),3)
 freshness=weather.get("freshness","unknown")
 return {
  "model":"single_point_10m_forecast_vector_projection",
  "windDirectionFromDeg":round(direction,2),
  "windDirectionTowardDeg":round(wind_to,2),
  "windSpeed10mMps":round(mean,3),
  "windGust10mMps":round(gust,3),
  "gustForScreeningMps":round(gust_screen,3),
  "gustRaisedToMeanForScreening":gust_screen!=gust,
  "forecastHour":weather.get("forecastHour"),
  "weatherFreshness":freshness,
  "weatherAgeHours":weather.get("ageHours"),
  "segmentCount":len(segments),
  "segments":segments,
  "maxHeadwindMps":maximum("headwindMps"),
  "maxTailwindMps":maximum("tailwindMps"),
  "maxCrosswindMps":maximum("crosswindMps"),
  "maxRequiredAirspeedMps":maximum("requiredAirspeedMps"),
  "maxGustRequiredAirspeedMps":maximum("gustRequiredAirspeedMps"),
  "pathAdjustmentApplied":False,
  "flightUseAllowed":False,
  "flightApproved":False,
  "limitations":[
   "Wind is projected from one archived 10 m forecast grid point onto route bearings; it is not measured mountain or canopy-level wind.",
   "The entered cruise speed is treated as target ground speed for vector screening; actual DJI speed-control semantics and wind response are unverified.",
   "Terrain-induced acceleration, ridge lift, turbulence, gust timing, controller limits and battery effects are not modelled.",
   "This calculation does not alter route geometry or approve flight; stale forecasts are replay-only."
  ]
 }

def plan_fixed(corners,home,evidence,as_of,forecast_time,aircraft="DJI Air 3",camera_profile="AIR3_WIDE_12MP",
 height_m=60,speed_mps=5,side_target_pct=80,front_target_pct=70,planning_side_pct=96,
 planning_front_pct=90,canopy_m=None,altitude_mode="takeoff",max_waypoints=200,row_bearing_deg=90.0):
 if len(corners)!=4 or altitude_mode not in ("takeoff","agl"):raise ValueError("INVALID_INPUT")
 if not 2<=max_waypoints<=200:raise ValueError("INVALID_WAYPOINT_LIMIT")
 profile=CAMERA_PROFILES[camera_profile]
 if profile["aircraft"]!=aircraft:raise ValueError("AIRCRAFT_CAMERA_PROFILE_MISMATCH")
 if not 20<=height_m<=120 or not 2<=speed_mps<=12:raise ValueError("INVALID_FLIGHT_PROFILE")
 if canopy_m is None:raise ValueError("CANOPY_DATA_OR_EXPLICIT_SCENARIO_REQUIRED")
 if not 0<=canopy_m<height_m:raise ValueError("INVALID_CANOPY")
 if not side_target_pct<=planning_side_pct<=98 or not front_target_pct<=planning_front_pct<=93:raise ValueError("INVALID_PLANNING_OVERLAP")
 if type(row_bearing_deg) not in (int,float) or not math.isfinite(row_bearing_deg) or not 0<=row_bearing_deg<180:raise ValueError("INVALID_ROW_BEARING")
 origin=corners[0]
 theta=math.radians(90-row_bearing_deg);ct,st=math.cos(theta),math.sin(theta)
 def to_row(p):
  e,n=_xy(origin,p);return e*ct+n*st,-e*st+n*ct
 def from_row(x,y):
  return _ll(origin,x*ct-y*st,x*st+y*ct)
 poly=[to_row(p) for p in corners]
 turns=[(poly[(i+1)%4][0]-poly[i][0])*(poly[(i+2)%4][1]-poly[(i+1)%4][1])-(poly[(i+1)%4][1]-poly[i][1])*(poly[(i+2)%4][0]-poly[(i+1)%4][0]) for i in range(4)]
 if any(abs(x)<1e-5 or math.copysign(1,x)!=math.copysign(1,turns[0]) for x in turns):raise ValueError("INVALID_ORDERED_CONVEX_CORNERS")
 base=evidence.elevation(home["lat"],home["lng"]);xmin,xmax=min(x for x,y in poly),max(x for x,y in poly);ymin,ymax=min(y for x,y in poly),max(y for x,y in poly)
 dem=[];ny=max(1,math.ceil((ymax-ymin)/5))
 for j in range(ny+1):
  y=ymin+(ymax-ymin)*j/ny
  try:a,b=_hits(poly,y)
  except ValueError:continue
  nx=max(1,math.ceil((b-a)/5))
  for i in range(nx+1):
   ll=from_row(a+(b-a)*i/nx,y);dem.append(evidence.elevation(ll["lat"],ll["lng"]))
 if not dem:raise ValueError("DEM_NO_INTERIOR_SAMPLES")
 min_agl=(base+height_m-max(dem) if altitude_mode=="takeoff" else height_m)-canopy_m
 if min_agl<=0:raise ValueError("NONPOSITIVE_MIN_AGL")
 f=_fov(profile);across=2*min_agl*f["th"];along=2*min_agl*f["tv"]
 row_pitch=across*(1-planning_side_pct/100);photo_step=min(along*(1-planning_front_pct/100),speed_mps*2)
 if row_pitch<=0 or photo_step<4:raise ValueError("PLANNING_SPACING_INVALID")
 nrows=max(2,math.ceil((ymax-ymin)/row_pitch))
 if nrows>100:raise ValueError("WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED")
 pitch=(ymax-ymin)/nrows;pts=[];rows=[];point_rows=[]
 for ri in range(nrows):
  y=ymin+(ri+.5)*pitch
  try:a,b=_hits(poly,y)
  except ValueError:continue
  k0=math.ceil((a-xmin)/photo_step-1e-9);k1=math.floor((b-xmin)/photo_step+1e-9);xs=[xmin+k*photo_step for k in range(k0,k1+1)]
  if len(xs)<2:continue
  if ri%2:xs.reverse()
  first=len(pts)+1
  for seq,x in enumerate(xs,1):
   ll=from_row(x,y);pts.append({**ll,"index":len(pts)+1,"heightM":height_m,"speedMps":min(speed_mps,photo_step/2),"action":"none"})
   point_rows.append((len(rows)+1,seq))
  rows.append({"row":len(rows)+1,"firstIndex":first,"lastIndex":len(pts)})
 if len(pts)>max_waypoints or len(pts)>200:raise ValueError("WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED")
 if len(rows)<2 or len(pts)<4:raise ValueError("INSUFFICIENT_PHOTO_STATIONS")
 route=[]
 for i in range(1,len(pts)):
  same=point_rows[i-1][0]==point_rows[i][0]
  route.append({"fromIndex":i,"toIndex":i+1,"type":"survey_straight" if same else "turn_transition","captureDuringSegment":same,"speedMps":pts[i]["speedMps"]})
 events=[{"waypointIndex":p["index"],"row":r,"sequence":seq,"elapsedS":(seq-1)*2,"mode":"timed_straight_leg"} for p,(r,seq) in zip(pts,point_rows)]
 photo_rows=[{"row":r["row"],"waypointIndices":list(range(r["firstIndex"],r["lastIndex"]+1))} for r in rows]
 mission={"schema":"tsd.survey.simulation/1","simulationOnly":True,"aircraft":aircraft,"cameraProfile":camera_profile,"home":dict(home),
  "corners":[dict(p) for p in corners],
  "settings":{"altitudeMode":altitude_mode,"heightM":height_m,"speedMps":speed_mps,"sideOverlapPct":side_target_pct,"frontOverlapPct":front_target_pct,
   "planningSideOverlapPct":planning_side_pct,"planningFrontOverlapPct":planning_front_pct,"rowBearingModelDeg":row_bearing_deg,"photoIntervalS":2,"photoMP":profile["photoMP"],
   "gimbalPitchDeg":-90,"batteryLimitPct":60,"end":"home"},
  "waypoints":pts,"routeSegments":route,
  "photoPlan":{"triggerMode":"timed_straight_leg","intervalS":2,"events":events,"rows":photo_rows,
   "actualShutterIntervalVerified":False,"captureDuringTurns":False,"waypointPhotoCommands":0},
  "evidence":{"terrain":"model","weather":"model","batteryEstimatePct":None,"overlap":"pending","canopyAssumptionM":canopy_m,"canopyVerified":False}}
 terrain=review_terrain(mission,evidence,forecast_time,as_of)
 overlap=review_overlap(mission,{"simulationOnly":True,"waypointCount":len(pts),"homeTerrainM":terrain["homeTerrainM"],"vertices":terrain["vertices"]},
  rows,canopy_m=canopy_m,elevation_at=evidence.elevation,camera_profile=camera_profile)
 sections=terrain["sections"];total=sections["entry"]["distanceM"]+sections["survey"]["distanceM"]+sections["return"]["distanceM"]
 effective_speed=min(p["speedMps"] for p in pts);passed=overlap["frontBelowTarget"]==0 and overlap["sideBelowTarget"]==0
 mission["evidence"]["overlap"]="PASS_MODEL_ONLY_UNDER_CANOPY_ASSUMPTION" if passed else "FAIL_OVERLAP_TARGET_UNDER_CANOPY_ASSUMPTION"
 mission["evidence"]["weatherFreshness"]=terrain["weather"]["freshness"]
 mission["evidence"]["weatherAgeHours"]=terrain["weather"]["ageHours"]
 mission["evidence"]["demArchiveSha256"]=EXPECTED_SHA
 mission["evidence"]["demSampleCount"]=evidence.dem["sampleCount"]
 wind=review_wind(mission,terrain["weather"])
 area_m2,perimeter_m=G.polygon_area_perimeter([p["lng"] for p in corners],[p["lat"] for p in corners])
 return {"mission":mission,"terrain":terrain,"overlap":overlap,"rows":rows,"windReview":wind,
  "diagnostics":{"aoiAreaM2":round(abs(area_m2),2),"aoiPerimeterM":round(perimeter_m,2),
   "overlapModelPassUnderAssumption":passed,"canopyVerified":False,"canopyAssumptionM":canopy_m,"waypointCount":len(pts),"photoEventCount":len(events),"rowCount":len(rows),
   "turnTransitionCount":sum(x["type"]=="turn_transition" for x in route),"derivedFootprintAcrossM":across,
   "derivedFootprintAlongM":along,"minAGLAfterCanopyM":min_agl,"demMinM":min(dem),"demMaxM":max(dem),
   "planningSideOverlapPct":planning_side_pct,"planningFrontOverlapPct":planning_front_pct,
   "totalRouteDistanceM":round(total,3),"idealCruiseTimeS":round(total/effective_speed,2),
   "effectiveCruiseSpeedMps":effective_speed,"batteryEstimatePct":None,"flightApproved":False,
   "weatherFreshness":terrain["weather"]["freshness"],"terrainFollowDeficitSampleCount":terrain["terrainFollowDeficitSampleCount"],
   "maxHeadwindMps":wind["maxHeadwindMps"],"maxCrosswindMps":wind["maxCrosswindMps"],
   "maxRequiredAirspeedMps":wind["maxRequiredAirspeedMps"],"maxGustRequiredAirspeedMps":wind["maxGustRequiredAirspeedMps"]}}

def plan_adaptive(corners,home,evidence,as_of,forecast_time,aircraft="DJI Air 3",camera_profile="AIR3_WIDE_12MP",
 height_m=60,speed_mps=5,side_target_pct=80,front_target_pct=70,canopy_m=None,altitude_mode="takeoff",max_waypoints=200,row_bearing_deg=90.0):
 if canopy_m is None:raise ValueError("CANOPY_DATA_OR_EXPLICIT_SCENARIO_REQUIRED")
 area_m2,perimeter_m=G.polygon_area_perimeter([p["lng"] for p in corners],[p["lat"] for p in corners])
 original=evidence.elevation;cache={}
 def cached(lat,lng):
  key=(round(lat,7),round(lng,7))
  if key not in cache:cache[key]=original(*key)
  return cache[key]
 evidence.elevation=cached;attempts=[];passing=[]
 try:
  for sp in range(int(math.ceil(side_target_pct)),99,2):
   for fp in range(int(math.ceil(front_target_pct)),94,2):
    try:
     result=plan_fixed(corners,home,evidence,as_of,forecast_time,aircraft=aircraft,camera_profile=camera_profile,
      height_m=height_m,speed_mps=speed_mps,side_target_pct=side_target_pct,front_target_pct=front_target_pct,
      planning_side_pct=sp,planning_front_pct=fp,canopy_m=canopy_m,altitude_mode=altitude_mode,max_waypoints=max_waypoints,row_bearing_deg=row_bearing_deg)
    except ValueError as exc:
     attempts.append({"sidePlanningPct":sp,"frontPlanningPct":fp,"rejected":str(exc)});continue
    d,o=result["diagnostics"],result["overlap"]
    attempts.append({"sidePlanningPct":sp,"frontPlanningPct":fp,"waypoints":d["waypointCount"],
     "frontMinPct":o["frontMinPct"],"sideMinPct":o["sideMinPct"],"frontBelowTarget":o["frontBelowTarget"],
     "sideBelowTarget":o["sideBelowTarget"],"modelPass":d["overlapModelPassUnderAssumption"]})
    if d["overlapModelPassUnderAssumption"]:passing.append(result)
  if not passing:
   rejection_counts={}
   for item in attempts:
    reason=item.get("rejected")
    if reason:rejection_counts[reason]=rejection_counts.get(reason,0)+1
   split_required=rejection_counts.get("WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED",0)>0
   return {"error":"AREA_REQUIRES_MISSION_SPLIT" if split_required else "OVERLAP_TARGET_NOT_MET_WITHIN_200_WAYPOINTS",
    "splitRequired":split_required,"maxWaypoints":max_waypoints,"requestedAreaM2":round(abs(area_m2),2),
    "requestedPerimeterM":round(perimeter_m,2),"attemptsEvaluated":len(attempts),"rejectionCounts":rejection_counts,
    "attempts":attempts[-30:],"diagnostics":{"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}}
  passing.sort(key=lambda r:(r["diagnostics"]["waypointCount"],r["diagnostics"]["planningSideOverlapPct"]+r["diagnostics"]["planningFrontOverlapPct"]))
  chosen=passing[0]
  origin=corners[0];poly=[_xy(origin,p) for p in corners]
  xmin,xmax=min(x for x,y in poly),max(x for x,y in poly);ymin,ymax=min(y for x,y in poly),max(y for x,y in poly)
  grid_rows=[];grid_values=[];grid_n=17
  for gj in range(grid_n):
   y=ymin+(ymax-ymin)*(gj+.5)/grid_n
   a,b=_hits(poly,y);row=[]
   for gi in range(grid_n):
    x=a+(b-a)*gi/(grid_n-1);ll=_ll(origin,x,y);z=evidence.elevation(ll["lat"],ll["lng"])
    row.append({"lat":ll["lat"],"lng":ll["lng"],"xM":round(x,3),"yM":round(y,3),"elevationM":z});grid_values.append(z)
   grid_rows.append(row)
  terrain=chosen["terrain"]
  terrain["surfaceGrid"]={"sampling":"DEM_scanline_inside_polygon","rows":grid_rows,"rowCount":grid_n,"columnCount":grid_n,
   "sampleCount":len(grid_values),"minElevationM":min(grid_values),"maxElevationM":max(grid_values)}
  terrain["routeSurface"]=[]
  for p,z in zip(chosen["mission"]["waypoints"],terrain["vertices"]):
   x,y=_xy(origin,p)
   terrain["routeSurface"].append({"index":p["index"],"lat":p["lat"],"lng":p["lng"],"xM":round(x,3),"yM":round(y,3),
    "terrainM":z["terrainM"],"absoluteAltitudeM":z["modelAbsoluteAltitudeM"],"modelAGLM":z["modelAGLM"]})
  chosen["diagnostics"]["searchEvaluations"]=len(attempts)
  chosen["diagnostics"]["passingCandidates"]=len(passing)
  chosen["diagnostics"]["searchMode"]="adaptive_grid_search_under_explicit_canopy_assumption"
  return chosen
 finally:
  evidence.elevation=original

def _point_at_fraction(a,b,fraction):
 to_mercator=Transformer.from_crs("EPSG:4326","EPSG:3857",always_xy=True)
 from_mercator=Transformer.from_crs("EPSG:3857","EPSG:4326",always_xy=True)
 ax,ay=to_mercator.transform(a["lng"],a["lat"])
 bx,by=to_mercator.transform(b["lng"],b["lat"])
 lng,lat=from_mercator.transform(ax+(bx-ax)*fraction,ay+(by-ay)*fraction)
 return {"lat":lat,"lng":lng}

def split_quadrilateral(corners,overlap_m=25.0):
 """Bisect a convex ordered quadrilateral along its longer axis with a shared overlap strip."""
 if not isinstance(corners,list) or len(corners)!=4:raise ValueError("FOUR_ORDERED_CORNERS_REQUIRED")
 if type(overlap_m) not in (int,float) or not math.isfinite(overlap_m) or overlap_m<0:raise ValueError("INVALID_SPLIT_OVERLAP")
 p0,p1,p2,p3=corners
 width=(G.inv(p0["lng"],p0["lat"],p1["lng"],p1["lat"])[2]+G.inv(p3["lng"],p3["lat"],p2["lng"],p2["lat"])[2])/2
 height=(G.inv(p0["lng"],p0["lat"],p3["lng"],p3["lat"])[2]+G.inv(p1["lng"],p1["lat"],p2["lng"],p2["lat"])[2])/2
 if width>=height:
  if width<=max(40.0,overlap_m*2+10):raise ValueError("MINIMUM_SPLIT_DIMENSION_REACHED")
  delta=min(overlap_m/(2*width),0.2)
  left_bottom=_point_at_fraction(p0,p1,0.5+delta)
  right_bottom=_point_at_fraction(p0,p1,0.5-delta)
  left_top=_point_at_fraction(p3,p2,0.5+delta)
  right_top=_point_at_fraction(p3,p2,0.5-delta)
  parts=[[p0,left_bottom,left_top,p3],[right_bottom,p1,p2,right_top]]
  axis="width"
  actual_overlap=(G.inv(right_bottom["lng"],right_bottom["lat"],left_bottom["lng"],left_bottom["lat"])[2]+
   G.inv(right_top["lng"],right_top["lat"],left_top["lng"],left_top["lat"])[2])/2
 else:
  if height<=max(40.0,overlap_m*2+10):raise ValueError("MINIMUM_SPLIT_DIMENSION_REACHED")
  delta=min(overlap_m/(2*height),0.2)
  bottom_left=_point_at_fraction(p0,p3,0.5+delta)
  top_left=_point_at_fraction(p0,p3,0.5-delta)
  bottom_right=_point_at_fraction(p1,p2,0.5+delta)
  top_right=_point_at_fraction(p1,p2,0.5-delta)
  parts=[[p0,p1,bottom_right,bottom_left],[top_left,top_right,p2,p3]]
  axis="height"
  actual_overlap=(G.inv(bottom_left["lng"],bottom_left["lat"],top_left["lng"],top_left["lat"])[2]+
   G.inv(bottom_right["lng"],bottom_right["lat"],top_right["lng"],top_right["lat"])[2])/2
 return {"axis":axis,"overlapM":round(actual_overlap,3),"subareas":parts,"widthM":round(width,3),"heightM":round(height,3)}

def review_multi_sortie_coverage(corners,sorties,spacing_m=5.0,max_cells=100000):
 """Sample modeled 2-D coverage and shared-partition seams in one local metric frame."""
 if type(spacing_m) not in (int,float) or not math.isfinite(spacing_m) or spacing_m<=0:raise ValueError("INVALID_COVERAGE_SPACING")
 origin=corners[0]
 def polygon(points):
  if not isinstance(points,list) or len(points)<3:raise ValueError("INVALID_COVERAGE_POLYGON")
  xy=[_xy(origin,p) for p in points]
  if any(not all(map(math.isfinite,p)) for p in xy):raise ValueError("INVALID_COVERAGE_COORDINATE")
  return xy
 def inside(x,y,poly):
  hit=False
  for i,(ax,ay) in enumerate(poly):
   bx,by=poly[(i+1)%len(poly)]
   if (ay>y)!=(by>y) and x<ax+(y-ay)*(bx-ax)/(by-ay):hit=not hit
  return hit
 aoi=polygon(corners)
 xmin,xmax=min(x for x,y in aoi),max(x for x,y in aoi)
 ymin,ymax=min(y for x,y in aoi),max(y for x,y in aoi)
 nx=max(1,math.ceil((xmax-xmin)/spacing_m));ny=max(1,math.ceil((ymax-ymin)/spacing_m))
 if nx*ny>max_cells:raise ValueError("COVERAGE_GRID_LIMIT_EXCEEDED")
 def xy(i,j):return xmin+(i+.5)*spacing_m,ymin+(j+.5)*spacing_m
 active={(i,j) for j in range(ny) for i in range(nx) if inside(*xy(i,j),aoi)}
 if not active:raise ValueError("EMPTY_COVERAGE_SAMPLE_GRID")
 memberships={key:set() for key in active};captured={key:set() for key in active}
 def cells(poly):
  lo_x=max(0,math.floor((min(x for x,y in poly)-xmin)/spacing_m))
  hi_x=min(nx-1,math.floor((max(x for x,y in poly)-xmin)/spacing_m))
  lo_y=max(0,math.floor((min(y for x,y in poly)-ymin)/spacing_m))
  hi_y=min(ny-1,math.floor((max(y for x,y in poly)-ymin)/spacing_m))
  for j in range(lo_y,hi_y+1):
   for i in range(lo_x,hi_x+1):
    if (i,j) in active and inside(*xy(i,j),poly):yield (i,j)
 for s in sorties:
  sid=s["partitionId"]
  for key in cells(polygon(s["mission"]["corners"])):memberships[key].add(sid)
  footprints=s["overlap"]["footprints"]
  if len(footprints)!=len(s["mission"]["waypoints"]):raise ValueError("COVERAGE_FOOTPRINT_COUNT_MISMATCH")
  for fp in footprints:
   for key in cells(polygon(fp["modelCornersWgs84"])):captured[key].add(sid)
 seam=[key for key in active if len(memberships[key])>=2]
 seam_dual=sum(len(memberships[key]&captured[key])>=2 for key in seam)
 uncovered=sum(not captured[key] for key in active)
 unpartitioned=sum(not memberships[key] for key in active)
 own_missing=sum(bool(memberships[key]) and not (memberships[key]&captured[key]) for key in active)
 return {"method":"local_metric_sample_centers_dem_model_footprints",
  "spacingM":spacing_m,"sampleCount":len(active),"unpartitionedSampleCount":unpartitioned,
  "uncoveredSampleCount":uncovered,"ownPartitionUncoveredSampleCount":own_missing,
  "modeledCoveragePct":round(100*(len(active)-uncovered)/len(active),4),
  "sharedPartitionSampleCount":len(seam),"sharedPartitionDualCoveredSampleCount":seam_dual,
  "sharedPartitionDualCoveredPct":round(100*seam_dual/len(seam),4) if seam else None,
  "allSampledSeamsDualCovered":bool(seam) and seam_dual==len(seam),
  "crossMissionCameraOverlapVerified":False,"actualImageFootprintContinuityVerified":False,
  "flightApproved":False,
  "limitations":["Sample-center screening does not prove continuous coverage or cross-sortie 80/70 percent overlap.",
   "Footprints use modeled DEM corner projections, uniform canopy and assumed camera orientation; actual imagery and obstacles are not verified."]}

def plan_adaptive_missions(corners,home,evidence,as_of,forecast_time,aircraft="DJI Air 3",camera_profile="AIR3_WIDE_12MP",
 height_m=60,speed_mps=5,side_target_pct=80,front_target_pct=70,canopy_m=None,altitude_mode="takeoff",
 max_waypoints=200,max_missions=64,split_overlap_m=25.0,max_depth=8,row_bearing_deg=90.0,battery_split=False,battery_assumptions=None):
 """Create independently bounded simulation sorties; does not approve cross-sortie coverage or battery."""
 if canopy_m is None:raise ValueError("CANOPY_DATA_OR_EXPLICIT_SCENARIO_REQUIRED")
 if not isinstance(max_missions,int) or max_missions<1:raise ValueError("INVALID_MAX_MISSIONS")
 area_m2,perimeter_m=G.polygon_area_perimeter([p["lng"] for p in corners],[p["lat"] for p in corners])
 pending=[{"partitionId":"1","corners":corners,"depth":0}]
 completed=[];split_events=[]
 settings={"aircraft":aircraft,"camera_profile":camera_profile,"height_m":height_m,"speed_mps":speed_mps,
  "side_target_pct":side_target_pct,"front_target_pct":front_target_pct,"canopy_m":canopy_m,
  "altitude_mode":altitude_mode,"max_waypoints":max_waypoints,"row_bearing_deg":row_bearing_deg}
 while pending:
  current=pending.pop(0)
  result=plan_adaptive(current["corners"],home,evidence,as_of,forecast_time,**settings)
  split_reason="waypoint_limit"
  battery_parent_pct=None
  if "error" not in result:
   if battery_split:
    from forest_battery_scenario import screen_sortie
    budget=screen_sortie(result,battery_assumptions)
    if budget["status"]=="scenario_exceeds_limit":
     split_reason="battery_scenario_limit"
     battery_parent_pct=budget["scenarioConsumptionPct"]
     result={"error":"BATTERY_SCENARIO_LIMIT_EXCEEDED","splitRequired":True,
      "scenarioConsumptionPct":battery_parent_pct,"limitVerified":False,
      "diagnostics":{"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}}
    elif budget["status"]=="unsupported_aircraft_or_mode":
     return {"error":"BATTERY_SCENARIO_UNSUPPORTED_AIRCRAFT","flightApproved":False,
      "diagnostics":{"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}}
   if "error" not in result:
    completed.append({"partitionId":current["partitionId"],"depth":current["depth"],"result":result})
    continue
  if result.get("splitRequired") is not True:
   return {"error":"SUBAREA_PLAN_REJECTED","partitionId":current["partitionId"],"cause":result,
    "splitRequired":False,"diagnostics":{"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}}
  if current["depth"]>=max_depth or len(completed)+len(pending)+2>max_missions:
   return {"error":"MAX_MISSION_COUNT_OR_SPLIT_DEPTH_EXCEEDED","partitionId":current["partitionId"],
    "maxMissions":max_missions,"maxDepth":max_depth,"pendingCount":len(pending)+1,
    "cause":result,"diagnostics":{"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}}
  try:
   split=split_quadrilateral(current["corners"],split_overlap_m)
  except ValueError as exc:
   return {"error":str(exc),"partitionId":current["partitionId"],"cause":result,
    "diagnostics":{"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False}}
  split_events.append({"partitionId":current["partitionId"],"axis":split["axis"],"overlapM":split["overlapM"],
   "widthM":split["widthM"],"heightM":split["heightM"],"reason":split_reason,
   "parentBatteryScenarioPct":battery_parent_pct})
  children=[
   {"partitionId":current["partitionId"]+".1","corners":split["subareas"][0],"depth":current["depth"]+1},
   {"partitionId":current["partitionId"]+".2","corners":split["subareas"][1],"depth":current["depth"]+1}
  ]
  pending=children+pending
 completed.sort(key=lambda x:x["partitionId"])
 sorties=[];total_waypoints=0;total_survey_distance=0.0;total_transit_distance=0.0
 for index,item in enumerate(completed,1):
  result=item["result"];mission=result["mission"];wps=mission["waypoints"]
  first,last=wps[0],wps[-1]
  outbound=G.inv(home["lng"],home["lat"],first["lng"],first["lat"])[2]
  inbound=G.inv(last["lng"],last["lat"],home["lng"],home["lat"])[2]
  speed=max((p.get("speedMps",speed_mps) for p in wps),default=speed_mps)
  transit_time=(outbound+inbound)/max(speed,0.1)
  total_waypoints+=len(wps)
  total_survey_distance+=result["terrain"]["sections"]["survey"]["distanceM"]
  total_transit_distance+=outbound+inbound
  sorties.append({
   "sortieIndex":index,"partitionId":item["partitionId"],"splitDepth":item["depth"],
   "mission":mission,"terrain":result["terrain"],"overlap":result["overlap"],
   "diagnostics":result["diagnostics"],"windReview":result["windReview"],
   "homeTransit":{"outboundStraightLineDistanceM":round(outbound,2),
    "returnStraightLineDistanceM":round(inbound,2),"straightLineTransitTimeS":round(transit_time,1),
    "verified":False,"obstacleClearanceVerified":False}
  })
 try:
  coverage_review=review_multi_sortie_coverage(corners,sorties)
 except ValueError as exc:
  coverage_review={"error":str(exc),"crossMissionCameraOverlapVerified":False,"actualImageFootprintContinuityVerified":False,"flightApproved":False}
 output={
  "schema":"tsd.forest.multi-sortie-plan/1","simulationOnly":True,
  "requestedAreaM2":round(abs(area_m2),2),"requestedPerimeterM":round(perimeter_m,2),
  "missionCount":len(sorties),"totalWaypointCount":total_waypoints,"maxWaypointsPerMission":max_waypoints,
  "maxMissions":max_missions,"splitOverlapRequestedM":split_overlap_m,"splitEvents":split_events,"missions":sorties,
  "totals":{"surveyRouteDistanceM":round(total_survey_distance,2),
   "straightLineHomeTransitDistanceM":round(total_transit_distance,2)},
  "coverage":{"subareaPartitioned":True,"noGapBySplitConstruction":True,
   "crossMissionCameraOverlapVerified":False,"actualImageFootprintContinuityVerified":False},
  "modeledCoverageReview":coverage_review,
  "canopyVerified":False,"batteryEstimatePct":None,"flightApproved":False,
  "limitations":[
   "Each sortie is planned independently and limited to the configured waypoint cap; duplicated overlap strips increase total waypoints.",
   "Subarea polygons share a geometric overlap strip, but actual camera-footprint continuity between adjacent sorties is not verified.",
   "Home transit distances are straight-line estimates; terrain, obstacles, takeoff/landing and RTH routing are not included.",
   "Actual battery consumption and the 60 percent battery-use limit remain unverified.",
   "Canopy height remains an explicit uniform scenario, not measured current canopy data.",
   "No DJI KMZ, RC 2 upload package or flight approval is produced."
  ]
 }
 if battery_split:
  from forest_battery_scenario import screen_plan
  budget=screen_plan(output,battery_assumptions)
  if budget["scenarioExceedsLimitCount"] or budget["unsupportedCount"]:
   raise AssertionError("BATTERY_SPLIT_POSTCONDITION_FAILED")
  output["batteryScenario"]=budget
  output["batterySplitReview"]={"scenarioOnly":True,"limitVerified":False,"flightApproved":False,
   "batteryEstimatePct":None,"limitPct":60,"enabled":True,
   "splitCount":sum(e["reason"]=="battery_scenario_limit" for e in split_events),
   "allFinalSortiesWithinScenarioLimit":budget["scenarioWithinLimitCount"]==len(sorties)}
 return output

def _aware_datetime(value,key):
 if not isinstance(value,str):raise ValueError("INVALID_"+key.upper())
 try:t=datetime.fromisoformat(value.replace("Z","+00:00"))
 except ValueError as exc:raise ValueError("INVALID_"+key.upper()) from exc
 if t.tzinfo is None or t.utcoffset() is None:raise ValueError("TIMEZONE_REQUIRED_"+key.upper())
 return t

def load_planner_request(req):
 if not isinstance(req,dict) or req.get("schema")!="tsd.forest.adaptive-plan-request/1":raise ValueError("INVALID_REQUEST_SCHEMA")
 if req.get("simulationOnly") is not True or req.get("mode")!="archived_replay_only":raise ValueError("ARCHIVED_REPLAY_ONLY_REQUIRED")
 archive=req.get("archive") or {}
 if archive.get("artifactId")!=15126602915 or archive.get("runId")!=45838638016 or archive.get("sha256")!=EXPECTED_SHA:raise ValueError("ARCHIVE_EVIDENCE_MISMATCH")
 if archive.get("mode")!="archived_replay_only":raise ValueError("ARCHIVE_MUST_BE_REPLAY_ONLY")
 if not isinstance(req.get("corners"),list) or len(req["corners"])!=4:raise ValueError("FOUR_CORNERS_REQUIRED")
 if not isinstance(req.get("home"),dict):raise ValueError("HOME_REQUIRED")
 settings=req.get("settings")
 if not isinstance(settings,dict):raise ValueError("SETTINGS_REQUIRED")
 if "canopy_m" not in settings or settings["canopy_m"] is None:raise ValueError("CANOPY_DATA_OR_EXPLICIT_SCENARIO_REQUIRED")
 if not isinstance(settings.get("max_waypoints"),int) or not 2<=settings["max_waypoints"]<=200:raise ValueError("INVALID_WAYPOINT_LIMIT")
 as_of=_aware_datetime(req.get("as_of"),"as_of")
 forecast_time=_aware_datetime(req.get("forecast_time"),"forecast_time")
 return req,as_of,forecast_time

if __name__=="__main__":
 p=argparse.ArgumentParser();p.add_argument("archive");p.add_argument("request");p.add_argument("--as-of");p.add_argument("--forecast-time");p.add_argument("--multi-sortie",action="store_true",help="Generate independently bounded simulation sorties");p.add_argument("--wind-select",action="store_true",help="Select one of four row orientations using archived wind only");p.add_argument("--battery-split",action="store_true",help="Repartition over-budget simulated sorties; no real battery guarantee");a=p.parse_args()
 e=Evidence(a.archive,EXPECTED_SHA);req=json.load(open(a.request,encoding="utf-8"))
 req,req_as_of,req_forecast=load_planner_request(req)
 as_of=_aware_datetime(a.as_of,"as_of") if a.as_of else req_as_of
 forecast_time=_aware_datetime(a.forecast_time,"forecast_time") if a.forecast_time else req_forecast
 if a.battery_split and not a.multi_sortie:p.error("--battery-split requires --multi-sortie")
 settings=dict(req["settings"])
 if a.battery_split:settings["battery_split"]=True
 planner=plan_adaptive_missions if a.multi_sortie else plan_adaptive
 if a.wind_select:
  if not a.multi_sortie:p.error("--wind-select requires --multi-sortie")
  from forest_wind_geometry_review import compare_bearings
  out=compare_bearings(req["corners"],req["home"],e,as_of,forecast_time,return_selected_plan=True,**settings)
 else:
  out=planner(req["corners"],req["home"],e,as_of,forecast_time,**settings)
 if out.get("schema")=="tsd.forest.multi-sortie-plan/1" and not out.get("error"):
  from forest_battery_scenario import screen_plan
  if "batteryScenario" not in out:out["batteryScenario"]=screen_plan(out)
 print(json.dumps(out,ensure_ascii=False,indent=2))

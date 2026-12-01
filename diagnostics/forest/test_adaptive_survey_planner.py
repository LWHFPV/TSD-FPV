"""DEM-backed adaptive planner regression tests. All missions remain simulation-only."""
import os,unittest,math
from datetime import datetime
from pyproj import Transformer
from forest_evidence_adapter import Evidence,EXPECTED_SHA
from forest_adaptive_survey_planner import plan_fixed,plan_adaptive,plan_adaptive_missions,split_quadrilateral,review_multi_sortie_coverage,load_planner_request,review_wind

CORNERS=[
 {"lat":37.71170,"lng":127.07885},{"lat":37.71170,"lng":127.07945},
 {"lat":37.71215,"lng":127.07938},{"lat":37.71215,"lng":127.07882}]
HOME={"lat":37.71163,"lng":127.07878}
AS_OF=datetime.fromisoformat("2026-11-30T21:00:00+09:00")
FORECAST=datetime.fromisoformat("2026-12-01T12:00:00+09:00")

class CoverageContractTests(unittest.TestCase):
 def sample(self):
  return {"sampleCount":100,"spacingM":5.0,"unpartitionedSampleCount":0,
   "uncoveredSampleCount":0,"ownPartitionUncoveredSampleCount":0,
   "sharedPartitionSampleCount":20,"sharedPartitionDualCoveredSampleCount":20,
   "modeledCoveragePct":100.0,"sharedPartitionDualCoveredPct":100.0,
   "allSampledSeamsDualCovered":True,"flightApproved":False,
   "crossMissionCameraOverlapVerified":False,"actualImageFootprintContinuityVerified":False}
 def test_complete_sample_evidence_passes(self):
  from forest_wind_geometry_review import coverage_pass
  self.assertTrue(coverage_pass(self.sample()))
  self.assertTrue(coverage_pass(dict(self.sample(),sharedPartitionSampleCount=0,
   sharedPartitionDualCoveredSampleCount=0,sharedPartitionDualCoveredPct=None,allSampledSeamsDualCovered=False)))
 def test_missing_fields_never_pass(self):
  from forest_wind_geometry_review import coverage_pass
  self.assertFalse(coverage_pass({}))
  self.assertFalse(coverage_pass(None))
  for key in self.sample():
   data=self.sample();del data[key]
   with self.subTest(key=key):self.assertFalse(coverage_pass(data))
 def test_invalid_metrics_never_pass(self):
  from forest_wind_geometry_review import coverage_pass
  for key,value in [("sampleCount",0),("sampleCount",True),("sampleCount",100001),
   ("spacingM",0),("spacingM",float("nan")),("uncoveredSampleCount",False),
   ("unpartitionedSampleCount",-1),("ownPartitionUncoveredSampleCount",101),
   ("sharedPartitionSampleCount",101),("sharedPartitionDualCoveredSampleCount",21),
   ("modeledCoveragePct",99),("sharedPartitionDualCoveredPct",95),
   ("allSampledSeamsDualCovered",False),("flightApproved",True),
   ("actualImageFootprintContinuityVerified",True),("error","UNVERIFIED")]:
   with self.subTest(key=key,value=value):self.assertFalse(coverage_pass(dict(self.sample(),**{key:value})))
 def test_consistent_gaps_are_not_eligible(self):
  from forest_wind_geometry_review import coverage_pass
  for changes in [{"unpartitionedSampleCount":1},{"uncoveredSampleCount":1,"modeledCoveragePct":99},
   {"ownPartitionUncoveredSampleCount":1},{"sharedPartitionDualCoveredSampleCount":19,
   "sharedPartitionDualCoveredPct":95,"allSampledSeamsDualCovered":False}]:
   with self.subTest(changes=changes):self.assertFalse(coverage_pass(dict(self.sample(),**changes)))

class AdaptivePlannerTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  archive=os.environ.get("FOREST_DEM_ARCHIVE","/mnt/data/forest-real-dem-weather-evidence.zip")
  if not os.path.exists(archive):raise unittest.SkipTest("FOREST_DEM_ARCHIVE not supplied")
  cls.evidence=Evidence(archive,EXPECTED_SHA)
 def _pixel_elevation(self,gx,gy):
  tile=self.evidence.tiles[(gx//256,gy//256)]
  r,g,b,a=tile.getpixel((gx%256,gy%256))
  self.assertEqual(a,255)
  return r*256+g+b/256-32768
 def _latlng_at_pixel_position(self,u,v):
  n=self.evidence.n;half=math.pi*6378137
  x=(u+.5)/n*2*half-half;y=half-(v+.5)/n*2*half
  inverse=Transformer.from_crs("EPSG:3857","EPSG:4326",always_xy=True)
  lng,lat=inverse.transform(x,y)
  return lat,lng
 def test_bilinear_dem_at_pixel_center_matches_source_pixel(self):
  gx,gy=6987*256+100,3168*256+100
  lat,lng=self._latlng_at_pixel_position(gx,gy)
  expected=self._pixel_elevation(gx,gy)
  self.assertAlmostEqual(self.evidence.elevation(lat,lng),expected,places=2)
  self.assertAlmostEqual(self.evidence.elevation_nearest(lat,lng),expected,places=2)
 def test_bilinear_dem_interpolates_across_adjacent_tile_boundary(self):
  gx,gy=6987*256+255,3168*256+100
  lat,lng=self._latlng_at_pixel_position(gx+.5,gy+.25)
  z00=self._pixel_elevation(gx,gy);z10=self._pixel_elevation(gx+1,gy)
  z01=self._pixel_elevation(gx,gy+1);z11=self._pixel_elevation(gx+1,gy+1)
  expected=z00*.5*.75+z10*.5*.75+z01*.5*.25+z11*.5*.25
  actual=self.evidence.elevation(lat,lng)
  self.assertAlmostEqual(actual,expected,places=2)
  self.assertGreaterEqual(actual,min(z00,z10,z01,z11))
  self.assertLessEqual(actual,max(z00,z10,z01,z11))
 def test_nearest_pixel_audit_remains_exact_after_bilinear_sampling(self):
  audit=self.evidence.audit()
  self.assertEqual(audit["samples"],7225)
  self.assertEqual(audit["mismatches"],0)
 def test_2d_overlap_passes_under_200_waypoints(self):
  r=plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,planning_side_pct=96,planning_front_pct=90,canopy_m=0)
  d,o,t,m=r["diagnostics"],r["overlap"],r["terrain"],r["mission"]
  self.assertTrue(d["overlapModelPassUnderAssumption"]);self.assertFalse(d["canopyVerified"])
  self.assertEqual(d["waypointCount"],131)
  self.assertEqual(d["rowCount"],16)
  self.assertEqual(d["turnTransitionCount"],15)
  self.assertEqual(o["frontBelowTarget"],0)
  self.assertEqual(o["sideBelowTarget"],0)
  self.assertGreaterEqual(o["frontMinPct"],70)
  self.assertGreaterEqual(o["sideMinPct"],80)
  self.assertEqual(len(m["photoPlan"]["events"]),131)
  self.assertEqual(m["photoPlan"]["waypointPhotoCommands"],0)
  self.assertFalse(m["photoPlan"]["actualShutterIntervalVerified"])
  self.assertFalse(m["photoPlan"]["captureDuringTurns"])
  self.assertTrue(all(p["action"]=="none" for p in m["waypoints"]))
  self.assertEqual(t["weather"]["freshness"],"stale_replay_only")
  self.assertIsNone(d["batteryEstimatePct"])
  self.assertFalse(d["flightApproved"])
 def test_adaptive_search_selects_lowest_waypoint_passing_candidate(self):
  r=plan_adaptive(CORNERS,HOME,self.evidence,AS_OF,FORECAST,canopy_m=0)
  d,o=r["diagnostics"],r["overlap"]
  self.assertTrue(d["overlapModelPassUnderAssumption"]);self.assertGreater(d["waypointCount"],0);self.assertLessEqual(d["waypointCount"],200)
  self.assertEqual(d["searchEvaluations"],120);self.assertGreaterEqual(d["passingCandidates"],1)
  self.assertGreaterEqual(d["planningSideOverlapPct"],80);self.assertGreaterEqual(d["planningFrontOverlapPct"],70)
  self.assertAlmostEqual(d["aoiAreaM2"],2554.31,delta=25);self.assertAlmostEqual(d["aoiPerimeterM"],202.62,delta=3)
  self.assertGreaterEqual(o["frontMinPct"],70);self.assertGreaterEqual(o["sideMinPct"],80)
  self.assertEqual(r["terrain"]["surfaceGrid"]["rowCount"],17);self.assertEqual(r["terrain"]["surfaceGrid"]["columnCount"],17)
  self.assertEqual(r["terrain"]["surfaceGrid"]["sampleCount"],289);self.assertEqual(len(r["terrain"]["routeSurface"]),d["waypointCount"])
 def test_expanded_camera_profiles_actual_dem(self):
  from forest_overlap_review_v2 import CAMERA_PROFILES
  from forest_planner_review_server import PROFILES
  for aircraft,pid,fov in [
   ("DJI Air 3S","AIR3S_WIDE_12MP",84),("DJI Air 3S","AIR3S_MEDIUM_TELE_12MP",35),
   ("DJI Mini 4 Pro","MINI4PRO_WIDE_12MP",82.1),("DJI Mini 5 Pro","MINI5PRO_WIDE_12MP",84)]:
   with self.subTest(profile=pid):
    self.assertEqual(PROFILES[pid],aircraft)
    self.assertEqual(CAMERA_PROFILES[pid]["dfov"],fov)
    result=plan_adaptive(self._square_corners(40),HOME,self.evidence,AS_OF,FORECAST,
     aircraft=aircraft,camera_profile=pid,height_m=100,speed_mps=2,canopy_m=0)
    self.assertNotIn("error",result,str(result.get("rejectionCounts")))
    m,d,o=result["mission"],result["diagnostics"],result["overlap"]
    self.assertEqual(m["aircraft"],aircraft);self.assertEqual(m["cameraProfile"],pid)
    self.assertEqual(m["settings"]["photoIntervalS"],2);self.assertEqual(m["settings"]["photoMP"],12)
    self.assertLessEqual(d["waypointCount"],200)
    self.assertGreaterEqual(o["frontMinPct"],70);self.assertGreaterEqual(o["sideMinPct"],80)
    self.assertIsNone(d["batteryEstimatePct"]);self.assertFalse(d["flightApproved"])
    print("EXPANDED_PROFILE_ACTUAL_DEM",pid,d["waypointCount"],o["frontMinPct"],o["sideMinPct"])
 def test_enterprise_camera_profiles_actual_dem(self):
  from forest_overlap_review_v2 import CAMERA_PROFILES
  from forest_planner_review_server import PROFILES
  for aircraft,pid,mp,fov,size in [
   ("DJI Mavic 3E","M3E_WIDE_20MP",20,84,40),("DJI Mavic 3E","M3E_TELE_12MP",12,15,20),
   ("DJI Matrice 4E","M4E_WIDE_20MP",20,84,40),("DJI Matrice 4E","M4E_MEDIUM_TELE_12MP",12,35,40),
   ("DJI Matrice 4E","M4E_TELE_12MP",12,15,20)]:
   with self.subTest(profile=pid):
    self.assertEqual(PROFILES[pid],aircraft)
    profile=CAMERA_PROFILES[pid]
    self.assertEqual(profile["dfov"],fov)
    if mp==20:self.assertEqual(profile["aspect"],(5280,3956))
    result=plan_adaptive(self._square_corners(size),HOME,self.evidence,AS_OF,FORECAST,
     aircraft=aircraft,camera_profile=pid,height_m=100,speed_mps=2,canopy_m=0)
    self.assertNotIn("error",result,str(result.get("rejectionCounts")))
    m,d,o=result["mission"],result["diagnostics"],result["overlap"]
    self.assertEqual(m["aircraft"],aircraft);self.assertEqual(m["cameraProfile"],pid)
    self.assertEqual(m["settings"]["photoIntervalS"],2);self.assertEqual(m["settings"]["photoMP"],mp)
    self.assertLessEqual(d["waypointCount"],200)
    self.assertGreaterEqual(o["frontMinPct"],70);self.assertGreaterEqual(o["sideMinPct"],80)
    self.assertFalse(m["photoPlan"]["actualShutterIntervalVerified"])
    self.assertIsNone(d["batteryEstimatePct"]);self.assertFalse(d["flightApproved"])
    print("ENTERPRISE_PROFILE_ACTUAL_DEM",pid,mp,d["waypointCount"],o["frontMinPct"],o["sideMinPct"])
 def test_mavic_consumer_and_m3m_rgb_profiles_actual_dem(self):
  from forest_overlap_review_v2 import CAMERA_PROFILES
  from forest_planner_review_server import PROFILES
  expected={"DJI Mavic 3":2,"DJI Mavic 3 Cine":2,"DJI Mavic 3 Classic":1,
   "DJI Mavic 3 Pro":3,"DJI Mavic 3 Pro Cine":3,"DJI Mavic 3M":1}
  for aircraft,count in expected.items():
   profiles=[(pid,p) for pid,p in CAMERA_PROFILES.items() if p["aircraft"]==aircraft]
   self.assertEqual(len(profiles),count)
   for pid,p in profiles:
    with self.subTest(profile=pid):
     self.assertEqual(PROFILES[pid],aircraft)
     size=20 if p["dfov"]==15 else 40
     result=plan_adaptive(self._square_corners(size),HOME,self.evidence,AS_OF,FORECAST,
      aircraft=aircraft,camera_profile=pid,height_m=100,speed_mps=2,canopy_m=0)
     self.assertNotIn("error",result,str(result.get("rejectionCounts")))
     m,d,o=result["mission"],result["diagnostics"],result["overlap"]
     self.assertEqual(m["aircraft"],aircraft);self.assertEqual(m["cameraProfile"],pid)
     self.assertEqual(m["settings"]["photoMP"],p["photoMP"]);self.assertEqual(m["settings"]["photoIntervalS"],2)
     self.assertLessEqual(d["waypointCount"],200)
     self.assertGreaterEqual(o["frontMinPct"],70);self.assertGreaterEqual(o["sideMinPct"],80)
     self.assertFalse(m["photoPlan"]["actualShutterIntervalVerified"])
     self.assertFalse(d["flightApproved"]);self.assertIsNone(d["batteryEstimatePct"])
     print("MAVIC_PROFILE_ACTUAL_DEM",pid,d["waypointCount"],o["frontMinPct"],o["sideMinPct"])
 def _square_corners(self,size_m):
  lat=HOME["lat"];lng=HOME["lng"];half=size_m/2
  dlat=half/111132.0;dlng=half/(111320.0*math.cos(math.radians(lat)))
  return [{"lat":lat-dlat,"lng":lng-dlng},{"lat":lat-dlat,"lng":lng+dlng},
          {"lat":lat+dlat,"lng":lng+dlng},{"lat":lat+dlat,"lng":lng-dlng}]
 def _inside_xy(self,point,polygon):
  x,y=point;inside=False;j=len(polygon)-1
  for i,(xi,yi) in enumerate(polygon):
   xj,yj=polygon[j]
   if ((yi>y)!=(yj>y)) and x<(xj-xi)*(y-yi)/((yj-yi) or 1e-30)+xi:inside=not inside
   j=i
  return inside
 def test_split_quadrilateral_overlap_strip_covers_original_grid(self):
  corners=self._square_corners(300)
  split=split_quadrilateral(corners,25)
  forward=Transformer.from_crs("EPSG:4326","EPSG:3857",always_xy=True)
  original=[forward.transform(p["lng"],p["lat"]) for p in corners]
  parts=[[forward.transform(p["lng"],p["lat"]) for p in sub] for sub in split["subareas"]]
  minx=min(p[0] for p in original);maxx=max(p[0] for p in original)
  miny=min(p[1] for p in original);maxy=max(p[1] for p in original)
  covered=0;overlap=0
  for iy in range(31):
   y=miny+(maxy-miny)*iy/30
   for ix in range(31):
    x=minx+(maxx-minx)*ix/30
    if not self._inside_xy((x,y),original):continue
    in_parts=[self._inside_xy((x,y),part) for part in parts]
    self.assertTrue(any(in_parts))
    covered+=1
    if all(in_parts):overlap+=1
  self.assertGreater(covered,0);self.assertGreater(overlap,0)
  self.assertIn(split["axis"],("width","height"))
  self.assertAlmostEqual(split["overlapM"],25,delta=0.5)
 def test_modeled_seam_coverage_distinguishes_double_capture_from_single(self):
  area=self._square_corners(100)
  def sortie(sid,footprint):
   return {"partitionId":sid,"mission":{"corners":area,"waypoints":[{}]},
    "overlap":{"footprints":[{"modelCornersWgs84":footprint}]}}
  full=review_multi_sortie_coverage(area,[sortie("a",area),sortie("b",area)])
  self.assertEqual(full["uncoveredSampleCount"],0)
  self.assertEqual(full["sharedPartitionDualCoveredPct"],100)
  self.assertTrue(full["allSampledSeamsDualCovered"])
  partial=review_multi_sortie_coverage(area,[sortie("a",area),sortie("b",self._square_corners(40))])
  self.assertEqual(partial["uncoveredSampleCount"],0)
  self.assertGreater(partial["sharedPartitionDualCoveredPct"],0)
  self.assertLess(partial["sharedPartitionDualCoveredPct"],100)
  self.assertFalse(partial["allSampledSeamsDualCovered"])
  self.assertFalse(partial["crossMissionCameraOverlapVerified"])
  self.assertFalse(partial["flightApproved"])
 def test_modeled_coverage_reports_uncaptured_and_unpartitioned_samples(self):
  area=self._square_corners(100);small=self._square_corners(40)
  result=review_multi_sortie_coverage(area,[{"partitionId":"a","mission":{"corners":small,"waypoints":[{}]},
   "overlap":{"footprints":[{"modelCornersWgs84":small}]}}])
  self.assertGreater(result["uncoveredSampleCount"],0)
  self.assertEqual(result["uncoveredSampleCount"],result["unpartitionedSampleCount"])
  self.assertIsNone(result["sharedPartitionDualCoveredPct"])
  self.assertFalse(result["allSampledSeamsDualCovered"])
 def test_150m_multi_sortie_plan_keeps_each_mission_under_200(self):
  corners=self._square_corners(150)
  result=plan_adaptive_missions(corners,HOME,self.evidence,AS_OF,FORECAST,canopy_m=10,
   max_waypoints=200,max_missions=16,split_overlap_m=25)
  self.assertNotIn("error",result,result.get("error"))
  self.assertGreater(result["missionCount"],1);self.assertLessEqual(result["missionCount"],16)
  self.assertGreater(result["totalWaypointCount"],200)
  self.assertTrue(all(x["diagnostics"]["waypointCount"]<=200 for x in result["missions"]))
  self.assertTrue(all(x["homeTransit"]["verified"] is False for x in result["missions"]))
  self.assertTrue(result["coverage"]["noGapBySplitConstruction"])
  coverage=result["modeledCoverageReview"]
  self.assertNotIn("error",coverage)
  self.assertGreater(coverage["sampleCount"],0)
  self.assertGreater(coverage["sharedPartitionSampleCount"],0)
  self.assertEqual(coverage["unpartitionedSampleCount"],0)
  self.assertGreaterEqual(coverage["modeledCoveragePct"],0)
  self.assertLessEqual(coverage["modeledCoveragePct"],100)
  self.assertFalse(coverage["crossMissionCameraOverlapVerified"])
  self.assertAlmostEqual(result["totals"]["surveyRouteDistanceM"],sum(x["terrain"]["sections"]["survey"]["distanceM"] for x in result["missions"]),delta=.02)
  print("MULTI_SORTIE_COVERAGE",{"missions":result["missionCount"],"waypoints":[x["diagnostics"]["waypointCount"] for x in result["missions"]],"coverage":coverage,"totals":result["totals"]})
  self.assertFalse(result["coverage"]["crossMissionCameraOverlapVerified"])
  self.assertFalse(result["flightApproved"]);self.assertFalse(result["canopyVerified"])
  self.assertIsNone(result["batteryEstimatePct"])
 def test_300m_square_reports_mission_split_required(self):
  lat=HOME["lat"];lng=HOME["lng"];half=150.0
  dlat=half/111132.0;dlng=half/(111320.0*math.cos(math.radians(lat)))
  corners=[{"lat":lat-dlat,"lng":lng-dlng},{"lat":lat-dlat,"lng":lng+dlng},
           {"lat":lat+dlat,"lng":lng+dlng},{"lat":lat+dlat,"lng":lng-dlng}]
  r=plan_adaptive(corners,HOME,self.evidence,AS_OF,FORECAST,canopy_m=0)
  self.assertEqual(r["error"],"AREA_REQUIRES_MISSION_SPLIT")
  self.assertTrue(r["splitRequired"]);self.assertEqual(r["maxWaypoints"],200)
  self.assertGreater(r["requestedAreaM2"],80000)
  self.assertGreater(r["rejectionCounts"].get("WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED",0),0)
  self.assertFalse(r["diagnostics"]["flightApproved"])
 def test_adaptive_search_supports_10m_canopy_scenario_without_promoting_it(self):
  r=plan_adaptive(CORNERS,HOME,self.evidence,AS_OF,FORECAST,canopy_m=10)
  self.assertNotIn("error",r);self.assertTrue(r["diagnostics"]["overlapModelPassUnderAssumption"])
  self.assertEqual(r["diagnostics"]["canopyAssumptionM"],10);self.assertFalse(r["diagnostics"]["canopyVerified"])
  self.assertFalse(r["diagnostics"]["flightApproved"]);self.assertLessEqual(r["diagnostics"]["waypointCount"],200)
  self.assertGreaterEqual(r["overlap"]["frontMinPct"],70);self.assertGreaterEqual(r["overlap"]["sideMinPct"],80)
 def test_adaptive_search_supports_20m_canopy_scenario_without_promoting_it(self):
  r=plan_adaptive(CORNERS,HOME,self.evidence,AS_OF,FORECAST,canopy_m=20)
  self.assertNotIn("error",r);self.assertTrue(r["diagnostics"]["overlapModelPassUnderAssumption"])
  self.assertEqual(r["diagnostics"]["canopyAssumptionM"],20);self.assertFalse(r["diagnostics"]["canopyVerified"])
  self.assertFalse(r["diagnostics"]["flightApproved"]);self.assertLessEqual(r["diagnostics"]["waypointCount"],200)
  self.assertGreaterEqual(r["overlap"]["frontMinPct"],70);self.assertGreaterEqual(r["overlap"]["sideMinPct"],80)
 def test_10m_canopy_assumption_is_not_promoted(self):
  r=plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,planning_side_pct=96,planning_front_pct=90,canopy_m=10)
  self.assertEqual(r["diagnostics"]["canopyAssumptionM"],10)
  self.assertFalse(r["diagnostics"]["canopyVerified"])
  self.assertFalse(r["mission"]["evidence"]["canopyVerified"])
  self.assertFalse(r["diagnostics"]["flightApproved"])
 def test_20m_canopy_spacing_below_minimum_speed_is_rejected(self):
  with self.assertRaisesRegex(ValueError,"PLANNING_SPACING_INVALID"):
   plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,planning_side_pct=96,planning_front_pct=90,canopy_m=20)
 def test_200_waypoint_limit_is_enforced(self):
  with self.assertRaisesRegex(ValueError,"WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED"):
   plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,planning_side_pct=96,planning_front_pct=90,canopy_m=0,max_waypoints=120)
 def test_missing_canopy_evidence_requires_explicit_scenario(self):
  with self.assertRaisesRegex(ValueError,"CANOPY_DATA_OR_EXPLICIT_SCENARIO_REQUIRED"):
   plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,planning_side_pct=96,planning_front_pct=90)
 def test_ui_request_contract_accepts_archived_replay_and_timezone(self):
  req={"schema":"tsd.forest.adaptive-plan-request/1","simulationOnly":True,"mode":"archived_replay_only",
   "as_of":"2026-11-30T13:00:00.000Z","forecast_time":"2026-12-01T03:00:00.000Z",
   "archive":{"runId":45838638016,"artifactId":15126602915,"sha256":EXPECTED_SHA,"mode":"archived_replay_only"},
   "corners":CORNERS,"home":HOME,"settings":{"aircraft":"DJI Air 3","camera_profile":"AIR3_WIDE_12MP","height_m":60,"speed_mps":5,
    "side_target_pct":80,"front_target_pct":70,"canopy_m":0,"altitude_mode":"takeoff","max_waypoints":200}}
  loaded,as_of,forecast=load_planner_request(req)
  self.assertEqual(loaded["schema"],"tsd.forest.adaptive-plan-request/1")
  self.assertEqual(as_of.tzinfo is not None,True);self.assertEqual(forecast.tzinfo is not None,True)
 def test_ui_request_contract_rejects_live_weather_mode(self):
  req={"schema":"tsd.forest.adaptive-plan-request/1","simulationOnly":True,"mode":"live",
   "as_of":"2026-11-30T13:00:00Z","forecast_time":"2026-12-01T03:00:00Z",
   "archive":{"runId":45838638016,"artifactId":15126602915,"sha256":EXPECTED_SHA,"mode":"archived_replay_only"},
   "corners":CORNERS,"home":HOME,"settings":{"canopy_m":0,"max_waypoints":200}}
  with self.assertRaisesRegex(ValueError,"ARCHIVED_REPLAY_ONLY_REQUIRED"):load_planner_request(req)
 def test_ui_request_contract_rejects_wrong_archive_hash(self):
  req={"schema":"tsd.forest.adaptive-plan-request/1","simulationOnly":True,"mode":"archived_replay_only",
   "as_of":"2026-11-30T13:00:00Z","forecast_time":"2026-12-01T03:00:00Z",
   "archive":{"runId":45838638016,"artifactId":15126602915,"sha256":"bad","mode":"archived_replay_only"},
   "corners":CORNERS,"home":HOME,"settings":{"canopy_m":0,"max_waypoints":200}}
  with self.assertRaisesRegex(ValueError,"ARCHIVE_EVIDENCE_MISMATCH"):load_planner_request(req)
 def test_ui_request_contract_rejects_more_than_200_waypoints(self):
  req={"schema":"tsd.forest.adaptive-plan-request/1","simulationOnly":True,"mode":"archived_replay_only",
   "as_of":"2026-11-30T13:00:00Z","forecast_time":"2026-12-01T03:00:00Z",
   "archive":{"runId":45838638016,"artifactId":15126602915,"sha256":EXPECTED_SHA,"mode":"archived_replay_only"},
   "corners":CORNERS,"home":HOME,"settings":{"canopy_m":0,"max_waypoints":201}}
  with self.assertRaisesRegex(ValueError,"INVALID_WAYPOINT_LIMIT"):load_planner_request(req)
 def test_ui_request_contract_rejects_missing_canopy(self):
  req={"schema":"tsd.forest.adaptive-plan-request/1","simulationOnly":True,"mode":"archived_replay_only",
   "as_of":"2026-11-30T13:00:00Z","forecast_time":"2026-12-01T03:00:00Z",
   "archive":{"runId":45838638016,"artifactId":15126602915,"sha256":EXPECTED_SHA,"mode":"archived_replay_only"},
   "corners":CORNERS,"home":HOME,"settings":{"max_waypoints":200}}
  with self.assertRaisesRegex(ValueError,"CANOPY_DATA_OR_EXPLICIT_SCENARIO_REQUIRED"):load_planner_request(req)
 def test_aircraft_profile_mismatch_is_rejected(self):
  with self.assertRaisesRegex(ValueError,"AIRCRAFT_CAMERA_PROFILE_MISMATCH"):
   plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,aircraft="DJI Mavic 3T",camera_profile="AIR3_WIDE_12MP")

if __name__=="__main__":unittest.main(verbosity=2)


class WindVectorProjectionTests(unittest.TestCase):
 def setUp(self):
  self.mission={
   "simulationOnly":True,
   "waypoints":[
    {"index":1,"lat":37.0,"lng":127.0,"speedMps":5.0},
    {"index":2,"lat":37.0,"lng":127.001,"speedMps":5.0}
   ],
   "routeSegments":[{"fromIndex":1,"toIndex":2,"type":"survey_straight","speedMps":5.0,"captureDuringSegment":True}]
  }
 def weather(self,direction,speed=2.0,gust=4.0):
  return {"kind":"archived_model_forecast","freshness":"stale_replay_only","ageHours":110.0,
   "forecastHour":"2026-12-01T12:00:00+09:00",
   "values":{"wind_direction_10m":direction,"wind_speed_10m":speed,"wind_gusts_10m":gust}}
 def test_wind_from_west_is_tailwind_on_eastbound_leg(self):
  r=review_wind(self.mission,self.weather(270))
  s=r["segments"][0]
  self.assertAlmostEqual(s["tailwindMps"],2.0,places=2)
  self.assertAlmostEqual(s["headwindMps"],0.0,places=2)
  self.assertAlmostEqual(s["crosswindMps"],0.0,places=2)
  self.assertAlmostEqual(s["requiredAirspeedMps"],3.0,places=2)
 def test_wind_from_east_is_headwind_on_eastbound_leg(self):
  r=review_wind(self.mission,self.weather(90))
  s=r["segments"][0]
  self.assertAlmostEqual(s["headwindMps"],2.0,places=2)
  self.assertAlmostEqual(s["tailwindMps"],0.0,places=2)
  self.assertAlmostEqual(s["requiredAirspeedMps"],7.0,places=2)
 def test_wind_from_north_is_crosswind_on_eastbound_leg(self):
  r=review_wind(self.mission,self.weather(0))
  s=r["segments"][0]
  self.assertAlmostEqual(s["crosswindMps"],2.0,places=2)
  self.assertAlmostEqual(s["requiredAirspeedMps"],math.hypot(5.0,2.0),places=2)
 def test_gust_demand_uses_conservative_max_of_mean_and_gust(self):
  r=review_wind(self.mission,self.weather(90,speed=5.0,gust=3.0))
  self.assertTrue(r["gustRaisedToMeanForScreening"])
  self.assertEqual(r["gustForScreeningMps"],5.0)
  self.assertFalse(r["flightUseAllowed"])
  self.assertFalse(r["flightApproved"])
  self.assertEqual(r["weatherFreshness"],"stale_replay_only")
 def test_invalid_wind_direction_is_rejected(self):
  with self.assertRaisesRegex(ValueError,"WIND_VALUES_OUT_OF_RANGE"):
   review_wind(self.mission,self.weather(361))
 def test_non_simulation_mission_is_rejected(self):
  mission=dict(self.mission);mission["simulationOnly"]=False
  with self.assertRaisesRegex(ValueError,"SIMULATION_ONLY_REQUIRED"):
   review_wind(mission,self.weather(270))


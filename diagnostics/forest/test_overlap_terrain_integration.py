"""Regression tests for the simulation-only forest terrain/overlap review."""
import os
import unittest
from datetime import datetime
from forest_overlap_review import review_overlap, _overlap_pct, _camera_fov, CAMERA_PROFILES
from forest_mission_terrain_review import review as review_terrain
from forest_evidence_adapter import Evidence, EXPECTED_SHA, vertical_reference_review

def make_mission(evidence, mode="takeoff"):
 rowspec=[
  (37.71175625,127.07884598214285,127.07944125,7),
  (37.71186875,127.07942374999999,127.07883794642856,7),
  (37.71198125,127.07882991071428,127.07940624999999,7),
  (37.71209375,127.07938874999999,127.07882187499999,6)]
 pts=[];rows=[]
 for row_no,(lat,start,end,count) in enumerate(rowspec,1):
  first=len(pts)+1
  for i in range(count):
   pts.append({"lat":lat,"lng":start+(end-start)*i/(count-1),"index":len(pts)+1,"heightM":60,"speedMps":5,"action":"photo"})
  rows.append({"row":row_no,"firstIndex":first,"lastIndex":len(pts)})
 home={"lat":37.71163,"lng":127.07878};home_z=evidence.elevation(home["lat"],home["lng"]);vertices=[]
 for p in pts:
  z=evidence.elevation(p["lat"],p["lng"]);agl=home_z+60-z if mode=="takeoff" else 60
  vertices.append({"index":p["index"],"terrainM":z,"modelAGLM":agl})
 mission={"schema":"tsd.survey.simulation/1","simulationOnly":True,"aircraft":"DJI Air 3","cameraProfile":"AIR3_WIDE_12MP","home":home,
  "settings":{"altitudeMode":mode,"heightM":60,"speedMps":5,"sideOverlapPct":80,"frontOverlapPct":70,"photoIntervalS":2,"photoMP":12,"gimbalPitchDeg":-90,"batteryLimitPct":60,"end":"home"},"waypoints":pts}
 terrain={"simulationOnly":True,"waypointCount":len(pts),"homeTerrainM":home_z,"vertices":vertices}
 return mission,terrain,rows

class PolygonAndProfileTests(unittest.TestCase):
 def test_polygon_overlap_exact_85_percent(self):
  a=[(-50,-30),(50,-30),(50,30),(-50,30)];b=[(-50,-21),(50,-21),(50,39),(-50,39)]
  self.assertAlmostEqual(_overlap_pct(a,b),85.0,places=6)
 def test_nested_footprint_not_false_100_percent(self):
  a=[(-50,-50),(50,-50),(50,50),(-50,50)];b=[(-25,-25),(25,-25),(25,25),(-25,25)]
  self.assertAlmostEqual(_overlap_pct(a,b),25.0,places=6)
 def test_air3_wide_fov_derived_from_diagonal_and_aspect(self):
  f=_camera_fov(CAMERA_PROFILES["AIR3_WIDE_12MP"])
  self.assertAlmostEqual(f["horizontalDeg"],69.6317728,places=5);self.assertAlmostEqual(f["verticalDeg"],55.0905721,places=5)
 def test_m3t_profiles_are_separate(self):
  self.assertNotEqual(CAMERA_PROFILES["AIR3_WIDE_12MP"]["dfov"],CAMERA_PROFILES["M3T_WIDE_12MP"]["dfov"])
  self.assertNotEqual(CAMERA_PROFILES["M3T_WIDE_12MP"]["photoMP"],CAMERA_PROFILES["M3T_THERMAL_640X512"]["photoMP"])
 def test_m3t_requires_explicit_camera_profile(self):
  m={"schema":"tsd.survey.simulation/1","simulationOnly":True,"aircraft":"DJI Mavic 3T","settings":{"altitudeMode":"takeoff","gimbalPitchDeg":-90,"photoIntervalS":2,"photoMP":12,"frontOverlapPct":70,"sideOverlapPct":80},"waypoints":[{"index":i+1} for i in range(4)]}
  t={"simulationOnly":True,"waypointCount":4,"vertices":[{"index":i+1} for i in range(4)]};rows=[{"firstIndex":1,"lastIndex":2},{"firstIndex":3,"lastIndex":4}]
  with self.assertRaisesRegex(ValueError,"EXPLICIT_CAMERA_PROFILE_REQUIRED"):review_overlap(m,t,rows)
 def test_aircraft_camera_profile_mismatch_is_rejected(self):
  m={"schema":"tsd.survey.simulation/1","simulationOnly":True,"aircraft":"DJI Mavic 3T","cameraProfile":"AIR3_WIDE_12MP","settings":{"altitudeMode":"takeoff","gimbalPitchDeg":-90,"photoIntervalS":2,"photoMP":12,"frontOverlapPct":70,"sideOverlapPct":80},"waypoints":[{"index":i+1} for i in range(4)]}
  t={"simulationOnly":True,"waypointCount":4,"vertices":[{"index":i+1} for i in range(4)]};rows=[{"firstIndex":1,"lastIndex":2},{"firstIndex":3,"lastIndex":4}]
  with self.assertRaisesRegex(ValueError,"AIRCRAFT_CAMERA_PROFILE_MISMATCH"):review_overlap(m,t,rows)

class ArchivedDemIntegrationTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  archive=os.environ.get("FOREST_DEM_ARCHIVE","/mnt/data/forest-real-dem-weather-evidence.zip")
  if not os.path.exists(archive):raise unittest.SkipTest("FOREST_DEM_ARCHIVE not supplied; offline fixture tests only")
  cls.evidence=Evidence(archive,EXPECTED_SHA);cls.as_of=datetime.fromisoformat("2026-11-30T21:00:00+09:00")
 def test_dem_artifact_grid_audit(self):
  r=self.evidence.audit();self.assertEqual(r["samples"],7225);self.assertEqual(r["mismatches"],0);self.assertEqual(r["tiles"],4)
 def test_takeoff_relative_route_profile(self):
  m,_,_=make_mission(self.evidence,"takeoff");r=review_terrain(m,self.evidence,self.as_of,self.as_of)
  self.assertAlmostEqual(r["vertexAGLMinM"],58.1,delta=0.2);self.assertAlmostEqual(r["vertexAGLMaxM"],77.2,delta=0.2);self.assertAlmostEqual(r["routeAGLMinM"],58.1,delta=0.2);self.assertAlmostEqual(r["routeAGLMaxM"],77.2,delta=0.2);self.assertFalse(r["flightApproved"])
 def test_agl_mode_detects_intermediate_terrain_deficit(self):
  m,_,_=make_mission(self.evidence,"agl");r=review_terrain(m,self.evidence,self.as_of,self.as_of)
  self.assertAlmostEqual(r["vertexAGLMinM"],60.0,places=6);self.assertLess(r["routeAGLMinM"],60.0);self.assertGreater(r["terrainFollowDeficitSampleCount"],0);self.assertFalse(r["terrainFollowingContinuousModel"])
 def test_dem_corner_2d_overlap_does_not_hide_failure(self):
  m,t,rows=make_mission(self.evidence,"takeoff");r=review_overlap(m,t,rows,canopy_m=0,elevation_at=self.evidence.elevation)
  self.assertEqual(r["cameraProfile"],"AIR3_WIDE_12MP");self.assertEqual(r["surfaceSampling"],"DEM_footprint_corner_samples")
  self.assertGreater(r["frontBelowTarget"],0);self.assertGreater(r["sideBelowTarget"],0);self.assertFalse(r["coverageVerified"]);self.assertFalse(r["flightApproved"])
 def test_timed_photo_events_are_separate_from_waypoint_photo_commands(self):
  mission,terrain,rows=make_mission(self.evidence,"takeoff")
  for p in mission["waypoints"]:p["action"]="none"
  row_for={}
  for row in rows:
   for i in range(row["firstIndex"],row["lastIndex"]+1):row_for[i]=row["row"]
  mission["routeSegments"]=[
   {"fromIndex":i,"toIndex":i+1,
    "type":"survey_straight" if row_for[i]==row_for[i+1] else "turn_transition",
    "captureDuringSegment":row_for[i]==row_for[i+1]}
   for i in range(1,len(mission["waypoints"]))]
  mission["photoPlan"]={
   "triggerMode":"timed_straight_leg","intervalS":2,
   "actualShutterIntervalVerified":False,"captureDuringTurns":False,
   "waypointPhotoCommands":0,
   "events":[{"waypointIndex":i,"row":row_for[i],
    "sequence":i-rows[row_for[i]-1]["firstIndex"]+1,
    "elapsedS":2*(i-rows[row_for[i]-1]["firstIndex"]),
    "mode":"timed_straight_leg"} for i in range(1,len(mission["waypoints"])+1)]}
  result=review_overlap(mission,terrain,rows,canopy_m=0,elevation_at=self.evidence.elevation)
  self.assertEqual(result["waypointPhotoCommandCount"],0)
  self.assertEqual(result["photoTriggerMode"],"timed_straight_leg")
  self.assertFalse(result["flightApproved"])

 def test_archived_weather_is_stale_on_review_date(self):
  m,_,_=make_mission(self.evidence,"takeoff");r=review_terrain(m,self.evidence,self.as_of,self.as_of)
  self.assertEqual(r["weather"]["freshness"],"stale_replay_only");self.assertGreater(r["weather"]["ageHours"],90)

class VerticalReferenceEvidenceTests(unittest.TestCase):
 def test_terrarium_encoding_and_horizontal_crs_do_not_establish_vertical_datum(self):
  v=vertical_reference_review({"format":"Terrarium","crs":"EPSG:3857"})
  self.assertEqual(v["verticalReferenceStatus"],"unknown")
  self.assertTrue(v["horizontalTransformIsNotVerticalConversion"])
  self.assertFalse(v["absoluteWpmlAltitudeConversionAllowed"])
 def test_declared_vertical_datum_is_not_verified_transformation(self):
  v=vertical_reference_review({"verticalDatum":"EGM96","geoidModel":"EGM96"})
  self.assertEqual(v["verticalReferenceStatus"],"declared_unverified")
  self.assertEqual(v["demVerticalReferenceDeclarations"]["verticalDatum"],"EGM96")
  self.assertFalse(v["demVerticalDatumVerified"])
  self.assertFalse(v["geoidTransformationVerified"])
  self.assertFalse(v["absoluteWpmlAltitudeConversionAllowed"])
 def test_missing_or_invalid_metadata_keeps_absolute_export_blocked(self):
  for source in (None,{},{"verticalDatum":4326},{"verticalCRS":" "},[]):
   v=vertical_reference_review(source)
   self.assertEqual(v["verticalReferenceStatus"],"unknown")
   self.assertFalse(v["controllerTakeoffDatumVerified"])
   self.assertFalse(v["flightApproved"])

class ArchivedVerticalReferenceTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  ArchivedDemIntegrationTests.setUpClass()
  cls.evidence=ArchivedDemIntegrationTests.evidence
  cls.as_of=ArchivedDemIntegrationTests.as_of
 def test_archive_vertical_reference_consistent_with_terrain_review(self):
  from forest_mission_terrain_review_v2 import review
  m,_,_=make_mission(self.evidence,"takeoff")
  v=review(m,self.evidence,self.as_of,self.as_of)["verticalReferenceReview"]
  self.assertEqual(v,self.evidence.audit()["verticalReferenceReview"])
  self.assertFalse(v["absoluteWpmlAltitudeConversionAllowed"])
  self.assertTrue(v["sameDemRelativeArithmeticOnly"])

if __name__=="__main__":unittest.main(verbosity=2)

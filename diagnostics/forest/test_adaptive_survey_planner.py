"""DEM-backed adaptive planner regression tests. All missions remain simulation-only."""
import os,unittest
from datetime import datetime
from forest_evidence_adapter import Evidence,EXPECTED_SHA
from forest_adaptive_survey_planner import plan_fixed

CORNERS=[
 {"lat":37.71170,"lng":127.07885},{"lat":37.71170,"lng":127.07945},
 {"lat":37.71215,"lng":127.07938},{"lat":37.71215,"lng":127.07882}]
HOME={"lat":37.71163,"lng":127.07878}
AS_OF=datetime.fromisoformat("2026-11-30T21:00:00+09:00")
FORECAST=datetime.fromisoformat("2026-12-01T12:00:00+09:00")

class AdaptivePlannerTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  archive=os.environ.get("FOREST_DEM_ARCHIVE","/mnt/data/forest-real-dem-weather-evidence.zip")
  if not os.path.exists(archive):raise unittest.SkipTest("FOREST_DEM_ARCHIVE not supplied")
  cls.evidence=Evidence(archive,EXPECTED_SHA)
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
  self.assertEqual(len(m["corners"]),4);self.assertEqual(m["cameraProfile"],"AIR3_WIDE_12MP")
  self.assertEqual(m["evidence"]["weatherFreshness"],"stale_replay_only");self.assertEqual(m["evidence"]["demArchiveSha256"],EXPECTED_SHA);self.assertEqual(m["evidence"]["demSampleCount"],7225)
  self.assertEqual(len(m["routeSegments"]),130)
  self.assertEqual(len(m["photoPlan"]["events"]),131)
  self.assertEqual(m["photoPlan"]["waypointPhotoCommands"],0)
  self.assertFalse(m["photoPlan"]["actualShutterIntervalVerified"])
  self.assertFalse(m["photoPlan"]["captureDuringTurns"])
  self.assertTrue(all(p["action"]=="none" for p in m["waypoints"]))
  self.assertEqual(t["weather"]["freshness"],"stale_replay_only")
  self.assertIsNone(d["batteryEstimatePct"])
  self.assertFalse(d["flightApproved"])
 def test_10m_canopy_assumption_is_not_promoted(self):
  r=plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,planning_side_pct=96,planning_front_pct=90,canopy_m=10)
  self.assertFalse(r["diagnostics"]["overlapModelPassUnderAssumption"])
  self.assertGreater(r["overlap"]["sideBelowTarget"],0)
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
 def test_aircraft_profile_mismatch_is_rejected(self):
  with self.assertRaisesRegex(ValueError,"AIRCRAFT_CAMERA_PROFILE_MISMATCH"):
   plan_fixed(CORNERS,HOME,self.evidence,AS_OF,FORECAST,aircraft="DJI Mavic 3T",camera_profile="AIR3_WIDE_12MP")

if __name__=="__main__":unittest.main(verbosity=2)

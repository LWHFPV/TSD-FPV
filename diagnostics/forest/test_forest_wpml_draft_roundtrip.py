import unittest
from forest_wpml_draft_roundtrip import roundtrip_review
from test_forest_wpml_mapping_review import sample

class WpmlRoundtripReviewTests(unittest.TestCase):
    def test_air3_geometry_without_inventing_timed_command(self):
        r=roundtrip_review(sample())
        m=r["missions"][0]
        self.assertTrue(m["geometryMatches"])
        self.assertIsNone(m["timedDeclarationMatches"])
        self.assertEqual(m["declaredTwoSecondGroups"],0)
        self.assertEqual(m["missingTimedSegments"],2)
        self.assertFalse(r["operationalKmzWritten"])
    def test_documented_m3e_timed_declarations_exclude_turns(self):
        r=roundtrip_review(sample("M3E_WIDE_20MP"))
        m=r["missions"][0]
        self.assertTrue(m["geometryMatches"])
        self.assertTrue(m["timedDeclarationMatches"])
        self.assertEqual(m["declaredTwoSecondGroups"],2)
        self.assertEqual(m["timedNonSurveySegments"],0)
        self.assertFalse(m["actualShutterIntervalVerified"])
        self.assertFalse(r["operationalKmzWritten"])
    def test_agl_not_silently_serialized_as_relative(self):
        m=sample();m["settings"]["altitudeMode"]="agl"
        r=roundtrip_review(m)["missions"][0]
        self.assertEqual(r["status"],"height_reference_blocked")
        self.assertIsNone(r["geometryMatches"])
    def test_multi_sortie_counts_and_flags(self):
        a=sample();b=sample("M3E_WIDE_20MP")
        r=roundtrip_review({"schema":"tsd.forest.multi-sortie-plan/1","simulationOnly":True,"flightApproved":False,
           "canopyVerified":False,"batteryEstimatePct":None,"missionCount":2,"totalWaypointCount":8,
           "missions":[{"mission":a},{"mission":b}]})
        self.assertEqual((r["missionCount"],r["totalWaypointCount"]),(2,8))
        self.assertTrue(all(m["geometryMatches"] for m in r["missions"]))
        self.assertFalse(r["flightApproved"])

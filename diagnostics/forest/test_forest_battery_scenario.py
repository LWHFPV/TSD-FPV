"""Battery scenario tests; never assert actual battery endurance."""
import os
import unittest
from forest_battery_scenario import screen_plan, screen_sortie
from forest_evidence_adapter import Evidence, EXPECTED_SHA
from forest_adaptive_survey_planner import plan_adaptive_missions
from test_adaptive_survey_planner import HOME,CORNERS,AS_OF,FORECAST

class BatteryScenarioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        e=Evidence(os.environ["FOREST_DEM_ARCHIVE"],EXPECTED_SHA)
        cls.plan=plan_adaptive_missions(CORNERS,HOME,e,AS_OF,FORECAST,canopy_m=0)
        if cls.plan.get("error"):raise AssertionError(cls.plan["error"])
    def test_actual_dem_six_phase_scenario(self):
        r=screen_plan(self.plan); s=r["sorties"][0]
        self.assertFalse(r["limitVerified"]);self.assertIsNone(r["batteryEstimatePct"])
        self.assertFalse(r["flightApproved"]);self.assertTrue(s["scenarioOnly"])
        self.assertEqual(set(s["sections"]),{"takeoff","entry","survey","turn","return","landing"})
        self.assertAlmostEqual(sum(v["energyWh"] for v in s["sections"].values()),s["scenarioEnergyWh"],places=4)
        self.assertGreater(s["sections"]["takeoff"]["energyWh"],0)
        self.assertGreater(s["sections"]["landing"]["energyWh"],0)
        print("BATTERY_SCENARIO_ACTUAL_DEM",s["scenarioConsumptionPct"],s["scenarioEnergyWh"],s["scenarioDurationS"],s["status"])
    def test_new_aircraft_specific_battery_references_actual_dem(self):
        from forest_battery_scenario import AIRCRAFT_REFERENCES
        e=Evidence(os.environ["FOREST_DEM_ARCHIVE"],EXPECTED_SHA)
        for aircraft,pid,wh,hover in [
            ("DJI Air 3S","AIR3S_WIDE_12MP",62.5,41),
            ("DJI Mavic 3","M3_WIDE_20MP",77,40),
            ("DJI Mavic 3 Cine","M3CINE_WIDE_20MP",77,40)]:
            with self.subTest(aircraft=aircraft):
                reference=AIRCRAFT_REFERENCES[aircraft]
                self.assertEqual(reference["nominalWh"],wh)
                self.assertEqual(reference["referenceHoverMinutes"],hover)
                r=plan_adaptive_missions(CORNERS,HOME,e,AS_OF,FORECAST,aircraft=aircraft,
                    camera_profile=pid,canopy_m=0,battery_split=True)
                self.assertNotIn("error",r)
                self.assertTrue(r["batterySplitReview"]["allFinalSortiesWithinScenarioLimit"])
                for s in r["batteryScenario"]["sorties"]:
                    self.assertEqual(s["manufacturerReference"],reference)
                    self.assertAlmostEqual(s["scenarioCapacityWh"],wh*.85,places=4)
                    self.assertFalse(s["limitVerified"])
                    self.assertIsNone(s["batteryEstimatePct"])
                    self.assertLessEqual(s["scenarioConsumptionPct"],60)
                    print("BATTERY_AIRCRAFT_ACTUAL_DEM",aircraft,s["scenarioConsumptionPct"],s["scenarioEnergyWh"])
    def test_remaining_standard_battery_models_actual_dem(self):
        from forest_battery_scenario import AIRCRAFT_REFERENCES
        e=Evidence(os.environ["FOREST_DEM_ARCHIVE"],EXPECTED_SHA)
        self.assertEqual(len(AIRCRAFT_REFERENCES),12)
        self.assertNotIn("DJI Mini 5 Pro",AIRCRAFT_REFERENCES)
        for aircraft,pid,wh,hover in [
            ("DJI Mini 4 Pro","MINI4PRO_WIDE_12MP",18.96,30),
            ("DJI Mavic 3 Classic","M3CLASSIC_WIDE_20MP",77,40),
            ("DJI Mavic 3 Pro","M3PRO_WIDE_20MP",77,37),
            ("DJI Mavic 3 Pro Cine","M3PROCINE_WIDE_20MP",77,37),
            ("DJI Mavic 3E","M3E_WIDE_20MP",77,38),
            ("DJI Mavic 3T","M3T_WIDE_12MP",77,38),
            ("DJI Mavic 3M","M3M_WIDE_20MP",77,37),
            ("DJI Matrice 4E","M4E_WIDE_20MP",99.5,42),
        ]:
            with self.subTest(aircraft=aircraft):
                r=plan_adaptive_missions(CORNERS,HOME,e,AS_OF,FORECAST,aircraft=aircraft,camera_profile=pid,canopy_m=0,battery_split=True)
                self.assertNotIn("error",r)
                self.assertTrue(r["batterySplitReview"]["allFinalSortiesWithinScenarioLimit"])
                for s in r["batteryScenario"]["sorties"]:
                    self.assertEqual(s["manufacturerReference"]["nominalWh"],wh)
                    self.assertEqual(s["manufacturerReference"]["referenceHoverMinutes"],hover)
                    self.assertAlmostEqual(s["scenarioCapacityWh"],wh*.85,places=4)
                    self.assertLessEqual(s["scenarioConsumptionPct"],60)
                    self.assertFalse(s["limitVerified"])
                    self.assertIsNone(s["batteryEstimatePct"])
                    print("BATTERY_STANDARD_PROFILE_ACTUAL_DEM",aircraft,s["scenarioConsumptionPct"],s["scenarioEnergyWh"])
    def test_capacity_derating_increases_scenario_consumption(self):
        s=self.plan["missions"][0]
        a=screen_sortie(s,{"capacityFactor":1.0})
        b=screen_sortie(s,{"capacityFactor":0.5})
        self.assertAlmostEqual(b["scenarioConsumptionPct"],2*a["scenarioConsumptionPct"],places=3)
    def test_over_budget_is_explicit(self):
        s=screen_sortie(self.plan["missions"][0],{"capacityFactor":0.1})
        self.assertGreater(s["scenarioConsumptionPct"],60)
        self.assertEqual(s["status"],"scenario_exceeds_limit")
        self.assertFalse(s["limitVerified"])
    def test_invalid_assumption_rejected(self):
        for a in ({"capacityFactor":0},{"windPowerFactor":-1},{"basePowerFactor":float("nan")},{"extra":1}):
            with self.assertRaises(ValueError):screen_plan(self.plan,a)
    def test_other_aircraft_is_not_given_air3_model(self):
        import copy
        s=copy.deepcopy(self.plan["missions"][0]);s["mission"]["aircraft"]="DJI Mini 5 Pro"
        r=screen_sortie(s);self.assertEqual(r["status"],"unsupported_aircraft_or_mode")
        self.assertIsNone(r["batteryEstimatePct"])
    def test_real_approval_must_not_be_claimed(self):
        with self.assertRaises(ValueError):screen_plan({**self.plan,"flightApproved":True})
        with self.assertRaises(ValueError):screen_plan({**self.plan,"batteryEstimatePct":55})

    def test_actual_dem_over_budget_auto_split(self):
        from forest_adaptive_survey_planner import _ll
        e=Evidence(os.environ["FOREST_DEM_ARCHIVE"],EXPECTED_SHA)
        corners=[_ll(HOME,x,y) for x,y in ((-50,-50),(50,-50),(50,50),(-50,50))]
        settings={"canopy_m":0,"height_m":80,"speed_mps":5,"split_overlap_m":10.0}
        original=plan_adaptive_missions(corners,HOME,e,AS_OF,FORECAST,**settings)
        self.assertNotIn("error",original)
        self.assertEqual(original["missionCount"],1)
        baseline=screen_plan(original)["sorties"][0]["scenarioConsumptionPct"]
        # Controlled sensitivity: choose usable capacity giving the initial plan ~65%.
        assumptions={"capacityFactor":0.85*baseline/65}
        self.assertEqual(screen_plan(original,assumptions)["scenarioExceedsLimitCount"],1)
        revised=plan_adaptive_missions(corners,HOME,e,AS_OF,FORECAST,**settings,battery_split=True,battery_assumptions=assumptions)
        self.assertNotIn("error",revised)
        self.assertGreater(revised["missionCount"],1)
        self.assertGreater(revised["batterySplitReview"]["splitCount"],0)
        self.assertTrue(revised["batterySplitReview"]["allFinalSortiesWithinScenarioLimit"])
        self.assertEqual(revised["batteryScenario"]["scenarioExceedsLimitCount"],0)
        self.assertTrue(all(len(s["mission"]["waypoints"])<=200 and not s["overlap"]["frontBelowTarget"] and not s["overlap"]["sideBelowTarget"] for s in revised["missions"]))
        self.assertEqual(revised["modeledCoverageReview"]["unpartitionedSampleCount"],0)
        self.assertFalse(revised["flightApproved"])
        print("BATTERY_AUTO_SPLIT_ACTUAL_DEM",original["missionCount"],revised["missionCount"],assumptions,max(s["scenarioConsumptionPct"] for s in revised["batteryScenario"]["sorties"]),"coverage",revised["modeledCoverageReview"]["uncoveredSampleCount"])
    def test_over_budget_unsplittable_returns_rejection(self):
        e=Evidence(os.environ["FOREST_DEM_ARCHIVE"],EXPECTED_SHA)
        r=plan_adaptive_missions(CORNERS,HOME,e,AS_OF,FORECAST,canopy_m=0,battery_split=True,
            battery_assumptions={"capacityFactor":0.1},max_missions=1)
        self.assertEqual(r["error"],"MAX_MISSION_COUNT_OR_SPLIT_DEPTH_EXCEEDED")
        self.assertEqual(r["cause"]["error"],"BATTERY_SCENARIO_LIMIT_EXCEEDED")
        self.assertFalse(r["diagnostics"]["flightApproved"])
        self.assertNotIn("missions",r)
    def test_battery_split_unsupported_aircraft_is_rejected(self):
        from unittest.mock import patch
        e=Evidence(os.environ["FOREST_DEM_ARCHIVE"],EXPECTED_SHA)
        import copy
        result=copy.deepcopy(self.plan["missions"][0])
        result["mission"]["aircraft"]="DJI Mini 5 Pro"
        with patch("forest_adaptive_survey_planner.plan_adaptive",return_value=result):
            r=plan_adaptive_missions(CORNERS,HOME,e,AS_OF,FORECAST,canopy_m=0,battery_split=True)
        self.assertEqual(r["error"],"BATTERY_SCENARIO_UNSUPPORTED_AIRCRAFT")
        self.assertNotIn("missions",r)

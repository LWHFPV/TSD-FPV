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
        s=copy.deepcopy(self.plan["missions"][0]);s["mission"]["aircraft"]="DJI Mavic 3T"
        r=screen_sortie(s);self.assertEqual(r["status"],"unsupported_aircraft_or_mode")
        self.assertIsNone(r["batteryEstimatePct"])
    def test_real_approval_must_not_be_claimed(self):
        with self.assertRaises(ValueError):screen_plan({**self.plan,"flightApproved":True})
        with self.assertRaises(ValueError):screen_plan({**self.plan,"batteryEstimatePct":55})

import ast
import json
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROFILE_FILE = ROOT / "mission-planner" / "aircraft-profiles.json"
HTML_FILE = ROOT / "tsd-universal-mission-planner.html"
BRIDGE_FILE = ROOT / "tools" / "tsd-device-bridge.py"
MTP_FILE = ROOT / "tools" / "tsd-mtp-bridge.ps1"


class MissionPlannerProfileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(PROFILE_FILE.read_text(encoding="utf-8"))
        cls.aircraft = cls.data["aircraft"]

    def test_profile_ids_are_unique(self):
        ids = [item["id"] for item in self.aircraft]
        self.assertEqual(len(ids), len(set(ids)))

    def test_all_target_systems_exist(self):
        systems = {item["system"] for item in self.aircraft}
        self.assertTrue({"dji-fly", "dji-pilot2", "dji-litchi", "qgc-px4", "qgc-ardupilot", "betaflight-sitl"} <= systems)

    def test_dji_fly_profiles_use_consumer_namespace_and_enum(self):
        fly = [item for item in self.aircraft if item["system"] == "dji-fly"]
        self.assertGreaterEqual(len(fly), 8)
        for item in fly:
            self.assertEqual(item["namespace"], "http://www.uav.com/wpmz/1.0.2")
            self.assertIn("droneEnumValue", item)
            self.assertEqual(item["enumConfidence"], "consumer-sample-derived")

    def test_m3t_wpml_enum(self):
        m3t = next(item for item in self.aircraft if item["id"] == "m3t-pilot2")
        self.assertEqual((m3t["droneEnumValue"], m3t["droneSubEnumValue"], m3t["payloadEnumValue"]), (77, 1, 67))

    def test_m30t_wpml_enum(self):
        m30t = next(item for item in self.aircraft if item["id"] == "m30t-pilot2")
        self.assertEqual((m30t["droneEnumValue"], m30t["droneSubEnumValue"], m30t["payloadEnumValue"]), (67, 1, 53))

    def test_betaflight_is_sitl_only(self):
        bf = next(item for item in self.aircraft if item["system"] == "betaflight-sitl")
        self.assertEqual(bf["status"], "sitl-only")


class MissionPlannerSourceTests(unittest.TestCase):
    def test_html_has_core_controls_and_tsd_theme(self):
        html = HTML_FILE.read_text(encoding="utf-8")
        for token in ('data-tsd-common-header', 'data-tsd-common-hero', 'id="map"', 'id="exportPlanBtn"', 'id="exportKmzBtn"', 'id="checkBridgeBtn"'):
            self.assertIn(token, html)
        self.assertIn("./tsd-aero-common.css", html)
        self.assertIn("./assets/leaflet-1.9.4/leaflet.js", html)

    def test_inline_javascript_syntax(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node.js not installed")
        html = HTML_FILE.read_text(encoding="utf-8")
        scripts = [s for s in re.findall(r"<script(?:\s[^>]*)?>([\s\S]*?)</script>", html, re.I) if s.strip()]
        self.assertTrue(scripts, "inline application script not found")
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tmp:
            tmp.write(scripts[-1])
            script_path = tmp.name
        try:
            result = subprocess.run([node, "--check", script_path], capture_output=True, text=True, check=False)
            self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
        finally:
            Path(script_path).unlink(missing_ok=True)

    def test_bridge_python_parses(self):
        ast.parse(BRIDGE_FILE.read_text(encoding="utf-8"))

    def test_mtp_bridge_helper_exists(self):
        script = MTP_FILE.read_text(encoding="utf-8")
        self.assertIn("Shell.Application", script)
        self.assertIn("CopyHere", script)
        self.assertIn("DJI Fly waypoint", script)


    def test_dji_fly_templates_are_not_marked_transfer_verified(self):
        aircraft = json.loads(PROFILE_FILE.read_text(encoding="utf-8"))["aircraft"]
        fly = [item for item in aircraft if item["system"] == "dji-fly"]
        self.assertEqual(len(fly), 10)
        self.assertTrue(all(item.get("kmzTemplateVerified") is False for item in fly))

    def test_wpml_generator_contains_required_height_and_speed_fields(self):
        html = HTML_FILE.read_text(encoding="utf-8")
        for token in (
            "wpml:globalRTHHeight",
            "wpml:globalHeight",
            "wpml:ellipsoidHeight",
            "wpml:waypointSpeed",
            "takeoffEllipsoidHeight",
            "p.kmzTemplateVerified!==true",
        ):
            self.assertIn(token, html)

if __name__ == "__main__":
    unittest.main()

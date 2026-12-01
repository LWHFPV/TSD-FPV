import ast
import importlib.util
import threading
import urllib.request
import urllib.error
from unittest.mock import patch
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

    def test_current_enterprise_wpml_enums(self):
        expected = {
            "m3d": (91, 0, 80),
            "m3td": (91, 1, 81),
            "matrice-4e-pilot2": (99, 0, 88),
            "matrice-4t-pilot2": (99, 1, 89),
            "matrice-4d-pilot2": (100, 0, 98),
            "matrice-4td-pilot2": (100, 1, 99),
            "matrice-5td": (130, 0, 122),
            "m400-pilot2": (103, 0, None),
            "m3ta-pilot2": (77, 3, 129),
        }
        for profile_id, values in expected.items():
            item = next(entry for entry in self.aircraft if entry["id"] == profile_id)
            self.assertEqual(
                (item["droneEnumValue"], item["droneSubEnumValue"], item.get("payloadEnumValue")),
                values,
                profile_id,
            )
            self.assertEqual(item["enumConfidence"], "official-product-support")

    def test_m300_m350_and_m400_have_camera_payload_options(self):
        for profile_id in ("m300-pilot2", "m350-pilot2", "m400-pilot2"):
            item = next(entry for entry in self.aircraft if entry["id"] == profile_id)
            self.assertTrue(item["payloadRequired"])
            self.assertTrue(item["payloadOptions"])
            self.assertTrue(all("payloadEnumValue" in option for option in item["payloadOptions"]))
        m300 = next(entry for entry in self.aircraft if entry["id"] == "m300-pilot2")
        self.assertTrue(m300["payloadPositionSelectable"])
        self.assertEqual(
            {option["payloadEnumValue"] for option in m300["payloadOptions"]},
            {42, 43, 61, 82, 83},
        )

    def test_m350_gimbal_positions_follow_official_wpml_definition(self):
        m350 = next(item for item in self.aircraft if item["id"] == "m350-pilot2")
        self.assertTrue(m350["payloadPositionSelectable"])

    def test_m3m_wpml_enum_and_lens_profile(self):
        m3m = next(item for item in self.aircraft if item["id"] == "m3m-pilot2")
        self.assertEqual((m3m["droneEnumValue"], m3m["droneSubEnumValue"], m3m["payloadEnumValue"]), (77, 2, 68))
        self.assertEqual(m3m["payloadLensIndex"], "visible,narrow_band")

    def test_newer_dji_models_keep_adapter_pending_until_wpml_support_is_verified(self):
        pending = {"matrice-4e-pilot2", "matrice-4t-pilot2", "matrice-4d-pilot2", "matrice-4td-pilot2", "matrice-5td", "m400-pilot2", "m3ta-pilot2"}
        for profile_id in pending:
            item = next(entry for entry in self.aircraft if entry["id"] == profile_id)
            self.assertEqual(item["status"], "wpml-enum-documented-adapter-pending")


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
            "wpml:payloadParam",
            "wpml:imageFormat",
            "takeoffEllipsoidHeight",
            "flyTransferAuthorized(p)",
            "profile.kmzTemplateVerified===true",
            "row.transferAuthorized===true",
            "bridgeTransferEnabled=data.transferEnabled===true",
            "payloadProfile",
            "payloadPositionIndex",
            "payloadOptions",
            "routeMode",
            "MAV_CMD_NAV_SPLINE_WAYPOINT",
            "PX4의 MAV_CMD_NAV_SPLINE_WAYPOINT 지원은 이 프로파일에서 검증되지 않았습니다.",
            "MAV_CMD_DO_DIGICAM_CONTROL(203)",
            "command:203",
            "mappingFootprintWidth",
            "mappingFootprintLength",
            "mappingAglAltitude",
            "mappingFovHorizontal",
            "mappingFovVertical",
            "calculateFootprintFromFov",
            "mappingSideOverlap",
            "mappingFrontOverlap",
            "mappingWindDirection",
            "mappingWindSpeed",
            "mappingEndurance",
            "function buildMappingPlan",
            "air3-waypoint-only",
            "batteryLimitPct:60",
            "영역 맵핑 경로 생성",
            "undoAreaVertexBtn",
            "function undoAreaVertex",
            "wp-marker.last",
        ):
            self.assertIn(token, html)

class BridgeWriteLockTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("tsd_bridge_test", BRIDGE_FILE)
        cls.bridge = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.bridge)

    def setUp(self):
        self.server = self.bridge.ThreadingHTTPServer(("127.0.0.1", 0), self.bridge.Handler)
        self.server.adb_path = "mock-adb"
        self.server.powershell_path = "mock-powershell"
        self.worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.worker.start()
        self.addCleanup(self.stop_server)
        self.url = "http://127.0.0.1:" + str(self.server.server_port)

    def stop_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.worker.join(timeout=2)

    def request(self, path, data=None, headers=None):
        req = urllib.request.Request(self.url + path, data=data, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as exc:
            return exc.code, json.load(exc)

    def test_status_explicitly_advertises_server_write_lock(self):
        with patch.object(self.bridge, "discover_devices", return_value=([], "NONE", None)):
            status, body = self.request("/api/v1/status")
        self.assertEqual(status, 200)
        self.assertIs(body["transferEnabled"], False)
        self.assertEqual(body["transferPolicy"], "verification-required")

    def test_direct_http_post_cannot_bypass_lock_even_with_forged_approval(self):
        self.assertIs(self.bridge.TRANSFER_ENABLED, False)
        with patch.object(self.bridge, "run_mtp") as mtp, patch.object(self.bridge, "run_adb") as adb, patch.object(self.bridge.tempfile, "NamedTemporaryFile") as temp:
            for serial in ("mtp:synthetic", "synthetic-adb"):
                for origin in (None, "https://lwhfpv.github.io"):
                    payload = {"deviceId": serial, "platform": "dji-fly", "missionPath": "test/test.kmz",
                               "contentBase64": "UEsDBA==", "backup": True, "transferAuthorized": True,
                               "kmzTemplateVerified": True}
                    headers = {"Content-Type": "application/json", "X-TSD-Bridge-Client": "tsd-mission-planner"}
                    if origin:
                        headers["Origin"] = origin
                    status, body = self.request("/api/v1/transfer", json.dumps(payload).encode(), headers)
                    self.assertEqual(status, 403)
                    self.assertEqual(body["code"], "TRANSFER_LOCKED")
            mtp.assert_not_called()
            adb.assert_not_called()
            temp.assert_not_called()

    def test_read_only_mission_listing_remains_available(self):
        with patch.object(self.bridge, "run_mtp", return_value={"ok": True, "missions": []}) as mtp:
            status, body = self.request("/api/v1/missions?device_id=mtp%3Asynthetic&platform=dji-fly")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        mtp.assert_called_once_with("mock-powershell", "ListMissions", DeviceId="mtp:synthetic")

    def test_disallowed_origin_cannot_access_status_or_transfer(self):
        headers = {"Origin": "https://untrusted.invalid"}
        with patch.object(self.bridge, "discover_devices") as discover, patch.object(self.bridge, "run_mtp") as mtp:
            self.assertEqual(self.request("/api/v1/status", headers=headers)[0], 403)
            self.assertEqual(self.request("/api/v1/transfer", b"{}", headers)[0], 403)
            discover.assert_not_called()
            mtp.assert_not_called()


class AdbReadOnlyIntegrityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("tsd_adb_test", BRIDGE_FILE)
        cls.bridge = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.bridge)

    def test_adb_mission_path_accepts_only_expected_two_level_structure(self):
        root = self.bridge.DJI_FLY_WAYPOINT_ROOT
        for suffix in ("mission-01/mission-01.kmz", "mission_02/example.KMZ"):
            self.assertTrue(self.bridge.valid_adb_mission_path(root + "/" + suffix))
        for suffix in ("../other/file.kmz", "mission/../file.kmz", "mission/a b.kmz",
                       "mission/test;echo.kmz", "mission/$(echo).kmz",
                       "mission/file.tsd-backup-1.kmz", "mission/file.txt",
                       "mission/extra/file.kmz", "mission//file.kmz", "file.kmz"):
            with self.subTest(suffix=suffix):
                self.assertFalse(self.bridge.valid_adb_mission_path(root + "/" + suffix))
        self.assertFalse(self.bridge.valid_adb_mission_path(root + "-other/mission/file.kmz"))

    def test_adb_listing_never_passes_invalid_remote_paths_to_shell(self):
        root = self.bridge.DJI_FLY_WAYPOINT_ROOT
        valid = root + "/mission/mission.kmz"
        invalid = [root + "/mission/test;echo.kmz", root + "/mission/a b.kmz",
                   root + "/mission/test.tsd-backup-1.kmz"]
        calls = []
        def fake_adb(adb, args, timeout=20):
            calls.append(args)
            if "find" in args:
                return subprocess.CompletedProcess(args, 0, "\\n".join([valid, *invalid]), "")
            self.assertEqual(args, ["-s", "synthetic", "shell", "wc", "-c", valid])
            return subprocess.CompletedProcess(args, 0, "42 " + valid, "")
        with patch.object(self.bridge, "require_authorized_adb_device"), patch.object(self.bridge, "run_adb", side_effect=fake_adb):
            result = self.bridge.list_adb_missions("mock-adb", "synthetic")
        self.assertEqual(result, [{"path":valid, "name":"mission.kmz", "size":42}])
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][-1], "'*.kmz'")

    def test_adb_backup_digest_accepts_equal_copies(self):
        import hashlib
        with tempfile.TemporaryDirectory() as tmp:
            first, second = Path(tmp)/"first.kmz", Path(tmp)/"second.kmz"
            first.write_bytes(b"synthetic-data")
            second.write_bytes(b"synthetic-data")
            self.assertEqual(self.bridge.confirm_local_copies(first, second, 14), hashlib.sha256(b"synthetic-data").hexdigest())

    def test_adb_backup_digest_rejects_equal_size_corruption(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, second = Path(tmp)/"first.kmz", Path(tmp)/"second.kmz"
            first.write_bytes(b"abcd")
            second.write_bytes(b"abce")
            with self.assertRaisesRegex(self.bridge.BridgeError, "SHA256 mismatch"):
                self.bridge.confirm_local_copies(first, second, 4)

    def test_adb_backup_digest_rejects_truncation_missing_and_invalid_size(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, second = Path(tmp)/"first.kmz", Path(tmp)/"second.kmz"
            first.write_bytes(b"abcd")
            with self.assertRaisesRegex(self.bridge.BridgeError, "size mismatch"):
                self.bridge.confirm_local_copies(first, second, 4)
            second.write_bytes(b"abc")
            with self.assertRaisesRegex(self.bridge.BridgeError, "size mismatch"):
                self.bridge.confirm_local_copies(first, second, 4)
            for size in (0,-1,self.bridge.MAX_UPLOAD_BYTES+1):
                with self.assertRaisesRegex(self.bridge.BridgeError, "size unavailable"):
                    self.bridge.confirm_local_copies(first, second, size)

    def test_adb_write_command_is_not_present_in_development_bridge(self):
        self.assertIs(self.bridge.TRANSFER_ENABLED, False)
        tree = ast.parse(BRIDGE_FILE.read_text(encoding="utf-8"))
        self.assertFalse(any(isinstance(n, ast.Constant) and n.value == "push" for n in ast.walk(tree)))


if __name__ == "__main__":
    unittest.main()

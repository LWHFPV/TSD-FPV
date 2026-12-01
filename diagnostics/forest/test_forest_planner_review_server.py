"""Review bridge contract, actual archived planner and loopback access checks."""
import http.client
import json
import os
import threading
import unittest
from forest_evidence_adapter import EXPECTED_SHA
from forest_planner_review_server import ReviewServer
from test_adaptive_survey_planner import HOME, CORNERS

def request():
    return {"schema":"tsd.forest.adaptive-plan-request/1","simulationOnly":True,
        "mode":"archived_replay_only","as_of":"2026-12-01T00:00:00Z","forecast_time":"2026-12-01T03:00:00Z",
        "archive":{"artifactId":15126602915,"runId":45838638016,"sha256":EXPECTED_SHA,"mode":"archived_replay_only"},
        "home":HOME,"corners":CORNERS,
        "settings":{"aircraft":"DJI Air 3","camera_profile":"AIR3_WIDE_12MP","height_m":60,"speed_mps":5,
          "side_target_pct":80,"front_target_pct":70,"canopy_m":0,"altitude_mode":"takeoff","max_waypoints":200}}

class ReviewBridgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        archive=os.environ["FOREST_DEM_ARCHIVE"]
        cls.server=ReviewServer(0,archive)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True)
        cls.thread.start()
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
    def call(self,method,path,body=None,headers=None):
        conn=http.client.HTTPConnection("127.0.0.1",self.server.server_port,timeout=135)
        try:
            conn.request(method,path,body=body,headers=headers or {})
            r=conn.getresponse()
            return r.status,r.read(),dict(r.getheaders())
        finally:
            conn.close()
    def post(self,req=None,origin=None,extra=None,wind_select=None):
        payload={"request":request() if req is None else req,"multiSortie":True}
        if wind_select is not None: payload["windSelect"]=wind_select
        headers={"Content-Type":"application/json","Origin":origin or self.server.origin}
        headers.update(extra or {})
        status,body,_=self.call("POST","/api/forest-planner/plan",json.dumps(payload),headers)
        return status,json.loads(body)
    def test_loopback_health_and_static(self):
        code,body,headers=self.call("GET","/api/forest-planner/health")
        self.assertEqual(code,200)
        self.assertFalse(json.loads(body)["flightApproved"])
        self.assertNotIn("Access-Control-Allow-Origin",headers)
        self.assertEqual(self.call("GET","/forest-patrol-planning.html")[0],200)
        self.assertEqual(self.call("GET","/assets/leaflet-1.9.4/leaflet.js")[0],200)
        self.assertEqual(self.call("GET","/assets/leaflet-1.9.4/leaflet.css")[0],200)
    def test_no_arbitrary_file_access(self):
        for path in ("/.git/config","/diagnostics/forest/forest_planner_review_server.py","/../../etc/passwd"):
            self.assertEqual(self.call("GET",path)[0],404)
    def test_host_and_cross_origin_rejected(self):
        self.assertEqual(self.call("GET","/api/forest-planner/health",headers={"Host":"example.invalid"})[0],403)
        self.assertEqual(self.post(origin="https://example.invalid")[0],403)
        self.assertEqual(self.call("POST","/api/forest-planner/plan",body="{}",headers={"Content-Type":"application/json"})[0],403)
    def test_unexpected_settings_and_out_of_range_inputs(self):
        for key,value in (("max_waypoints",201),("speed_mps",11),("canopy_m",60),("extra","x")):
            req=request();req["settings"][key]=value
            self.assertEqual(self.post(req)[0],400)
    def test_outside_archive_has_specific_error(self):
        req=request()
        req["home"]={"lat":35.0,"lng":129.0}
        # Translate all corners together so the geometric preflight remains valid.
        dlat=35.0-request()["home"]["lat"]
        dlng=129.0-request()["home"]["lng"]
        req["corners"]=[{"lat":p["lat"]+dlat,"lng":p["lng"]+dlng} for p in request()["corners"]]
        status,result=self.post(req)
        self.assertEqual(status,422)
        self.assertEqual(result["error"],"DEM_OUTSIDE_ARCHIVE")
    def test_outside_forecast_has_specific_error(self):
        req=request()
        req["forecast_time"]="2027-01-01T03:00:00Z"
        status,result=self.post(req)
        self.assertEqual(status,422)
        self.assertEqual(result["error"],"WEATHER_OUTSIDE_FORECAST")
    def test_wrong_archive_rejected(self):
        req=request();req["archive"]["sha256"]="0"*64
        self.assertEqual(self.post(req)[0],400)
    def test_body_size_bound(self):
        code,_,_=self.call("POST","/api/forest-planner/plan","x"*32769,
            {"Content-Type":"application/json","Origin":self.server.origin})
        self.assertEqual(code,413)
    def test_actual_archived_dem_http_calculation(self):
        status,result=self.post()
        self.assertEqual(status,200)
        self.assertEqual(result["schema"],"tsd.forest.multi-sortie-plan/1")
        self.assertEqual(result["missionCount"],1)
        self.assertTrue(2<=result["totalWaypointCount"]<=200)
        self.assertFalse(result["flightApproved"])
        self.assertFalse(result["canopyVerified"])
        self.assertIsNone(result["batteryEstimatePct"])
        mapping=result["wpmlMappingReview"]
        self.assertEqual(mapping["schema"],"tsd.forest.wpml-mapping-review/1")
        self.assertNotIn("error",mapping)
        self.assertEqual(mapping["missionCount"],result["missionCount"])
        self.assertEqual(mapping["totalWaypointCount"],result["totalWaypointCount"])
        self.assertFalse(mapping["executableKmzGenerated"])
        self.assertFalse(mapping["flightApproved"])
        self.assertEqual(mapping["missions"][0]["captureContractReview"]["targetFamily"],"fly_consumer")
        print("ACTUAL_REVIEW_HTTP",result["missionCount"],result["totalWaypointCount"])
        print("ACTUAL_HTTP_MAPPING",mapping["missionCount"],mapping["totalWaypointCount"])

    def test_actual_archived_wind_selected_http_route(self):
        status,r=self.post(wind_select=True)
        self.assertEqual(status,200)
        self.assertFalse(r["flightApproved"])
        self.assertIsNone(r["batteryEstimatePct"])
        w=r["windGeometrySelection"]
        self.assertEqual(w["mode"],"archived_baseline_only")
        self.assertFalse(w["hypotheticalWindAppliedToReturnedRoute"])
        candidates=[v for v in w["comparison"]["candidates"] if v["status"]=="model_constraints_met"]
        self.assertEqual(len(w["comparison"]["candidates"]),4)
        self.assertTrue(candidates)
        best=min(candidates,key=lambda c:(c["baselineWind"]["maxGustRequiredAirspeedMps"],c["baselineWind"]["maxCrosswindMps"],c["totalWaypointCount"],c["bearingDeg"]!=90,c["bearingDeg"]))
        self.assertEqual(w["selectedBearingDeg"],best["bearingDeg"])
        self.assertEqual(r["totalWaypointCount"],best["totalWaypointCount"])
        self.assertTrue(all(s["mission"]["settings"]["rowBearingModelDeg"]==best["bearingDeg"] for s in r["missions"]))
        mapping=r["wpmlMappingReview"]
        self.assertNotIn("error",mapping)
        self.assertEqual(mapping["totalWaypointCount"],r["totalWaypointCount"])
        self.assertFalse(mapping["executableKmzGenerated"])
        self.assertFalse(mapping["flightApproved"])
        print("ACTUAL_WIND_SELECTED_HTTP",w["selectedBearingDeg"],r["totalWaypointCount"],w["eligibleCandidateCount"])
    def test_wind_select_flag_must_be_boolean(self):
        self.assertEqual(self.post(wind_select="true")[0],400)

if __name__=="__main__":
    unittest.main()

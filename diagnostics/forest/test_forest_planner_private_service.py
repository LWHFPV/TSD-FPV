import os
import json
import http.client
import threading
import unittest
from forest_planner_private_service import PrivateService
from test_forest_planner_review_server import request

class PrivateServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.token="test-only-"+"a"*40
        cls.server=PrivateService(0,os.environ["FOREST_DEM_ARCHIVE"],cls.token)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True)
        cls.thread.start()
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
    def call(self,method,path,token=None,origin=None,body=None):
        headers={"Content-Type":"application/json"}
        if token is not None:headers["Authorization"]="Bearer "+token
        if origin is not None:headers["Origin"]=origin
        conn=http.client.HTTPConnection("127.0.0.1",self.server.server_port,timeout=115)
        try:
            conn.request(method,path,body=body,headers=headers)
            r=conn.getresponse()
            return r.status,json.loads(r.read())
        finally:conn.close()
    def test_private_health_requires_service_auth(self):
        for token in (None,"invalid"):
            self.assertEqual(self.call("GET","/api/forest-planner/health",token)[0],401)
        self.assertEqual(self.call("GET","/api/forest-planner/health",self.token)[0],200)
    def test_static_and_browser_origin_not_exposed(self):
        self.assertEqual(self.call("GET","/",self.token)[0],404)
        self.assertEqual(self.call("POST","/api/forest-planner/plan",self.token,"https://example.invalid","{}")[0],403)
    def test_authenticated_actual_archived_dem(self):
        status,r=self.call("POST","/api/forest-planner/plan",self.token,body=json.dumps({"request":request(),"multiSortie":True}))
        self.assertEqual(status,200)
        self.assertEqual(r["schema"],"tsd.forest.multi-sortie-plan/1")
        self.assertFalse(r["flightApproved"])
        self.assertIsNone(r["batteryEstimatePct"])
        self.assertFalse(r["batterySplitReview"]["limitVerified"])
        print("PRIVATE_ORIGIN_ACTUAL_DEM",r["missionCount"],r["totalWaypointCount"])
    def test_invalid_service_secret_rejected(self):
        with self.assertRaises(ValueError):PrivateService(0,os.environ["FOREST_DEM_ARCHIVE"],"short")

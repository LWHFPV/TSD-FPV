"""Loopback-only archived-DEM review bridge; not a public service or flight planner."""
import argparse
import json
import math
import subprocess
import sys
import tempfile
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from forest_adaptive_survey_planner import load_planner_request, G
from forest_battery_scenario import AIRCRAFT_REFERENCES
from forest_wpml_mapping_review import build_review
from forest_evidence_adapter import Evidence, EXPECTED_SHA

ROOT = Path(__file__).resolve().parents[2]
PLANNER = Path(__file__).with_name("forest_adaptive_survey_planner.py")
MAX_REQUEST = 32 * 1024
MAX_RESULT = 5 * 1024 * 1024
MAX_RAW_RESULT = 24 * 1024 * 1024
STATIC = {
    "/": ("forest-patrol-planning.html", "text/html; charset=utf-8"),
    "/forest-patrol-planning.html": ("forest-patrol-planning.html", "text/html; charset=utf-8"),
    "/assets/leaflet-1.9.4/leaflet.css": ("assets/leaflet-1.9.4/leaflet.css", "text/css; charset=utf-8"),
    "/assets/leaflet-1.9.4/leaflet.js": ("assets/leaflet-1.9.4/leaflet.js", "text/javascript; charset=utf-8"),
    **{"/diagnostics/forest/" + name: ("diagnostics/forest/" + name, "text/javascript; charset=utf-8")
       for name in ("forest-patrol-planning-ui.mjs", "forest-adaptive-ui-contract-v1.mjs", "mission-exchange-v1.mjs")}
}
PROFILES = {
 "M3_WIDE_20MP":"DJI Mavic 3",
 "M3_TELE_12MP":"DJI Mavic 3",
 "M3CINE_WIDE_20MP":"DJI Mavic 3 Cine",
 "M3CINE_TELE_12MP":"DJI Mavic 3 Cine",
 "M3CLASSIC_WIDE_20MP":"DJI Mavic 3 Classic",
 "M3PRO_WIDE_20MP":"DJI Mavic 3 Pro",
 "M3PRO_MEDIUM_TELE_12MP":"DJI Mavic 3 Pro",
 "M3PRO_TELE_12MP":"DJI Mavic 3 Pro",
 "M3PROCINE_WIDE_20MP":"DJI Mavic 3 Pro Cine",
 "M3PROCINE_MEDIUM_TELE_12MP":"DJI Mavic 3 Pro Cine",
 "M3PROCINE_TELE_12MP":"DJI Mavic 3 Pro Cine",
 "M3M_WIDE_20MP":"DJI Mavic 3M",
 "M3E_WIDE_20MP":"DJI Mavic 3E",
 "M3E_TELE_12MP":"DJI Mavic 3E",
 "M4E_WIDE_20MP":"DJI Matrice 4E",
 "M4E_MEDIUM_TELE_12MP":"DJI Matrice 4E",
 "M4E_TELE_12MP":"DJI Matrice 4E",
 "AIR3S_WIDE_12MP":"DJI Air 3S",
 "AIR3S_MEDIUM_TELE_12MP":"DJI Air 3S",
 "MINI4PRO_WIDE_12MP":"DJI Mini 4 Pro",
 "MINI5PRO_WIDE_12MP":"DJI Mini 5 Pro",
 "AIR3_WIDE_12MP":"DJI Air 3", "AIR3_MEDIUM_TELE_12MP":"DJI Air 3",
            "M3T_WIDE_12MP":"DJI Mavic 3T", "M3T_TELE_12MP":"DJI Mavic 3T"}

def validate_request(req):
    req, _, _ = load_planner_request(req)
    s = req["settings"]
    ranges = {"height_m":(20,120), "speed_mps":(2,10), "side_target_pct":(50,95),
              "front_target_pct":(50,95), "canopy_m":(0,119)}
    if set(s) != set(ranges) | {"aircraft","camera_profile","altitude_mode","max_waypoints"}:
        raise ValueError("UNEXPECTED_SETTINGS")
    for key,(low,high) in ranges.items():
        v=s[key]
        if type(v) not in (int,float) or not math.isfinite(v) or not low <= v <= high:
            raise ValueError("INVALID_"+key.upper())
    if s["canopy_m"] >= s["height_m"] or s["altitude_mode"] not in ("agl","takeoff"):
        raise ValueError("INVALID_CANOPY_OR_ALTITUDE_MODE")
    if PROFILES.get(s["camera_profile"]) != s["aircraft"] or s["camera_profile"] not in PROFILES:
        raise ValueError("INVALID_CAMERA_PROFILE")
    if type(s["max_waypoints"]) is not int:
        raise ValueError("INVALID_WAYPOINT_LIMIT")
    for p in [req["home"], *req["corners"]]:
        if not isinstance(p,dict) or set(p) != {"lat","lng"}:
            raise ValueError("INVALID_COORDINATE")
        for key,low,high in (("lat",32,39.5),("lng",124,132)):
            if type(p[key]) not in (float,int) or not math.isfinite(p[key]) or not low <= p[key] <= high:
                raise ValueError("INVALID_COORDINATE")
    corners=req["corners"]
    origin={"lat":sum(p["lat"] for p in corners)/4,"lng":sum(p["lng"] for p in corners)/4}
    xy=[]
    for p in corners:
        az,_,d=G.inv(origin["lng"],origin["lat"],p["lng"],p["lat"])
        if d>1500: raise ValueError("POLYGON_RADIUS_EXCEEDS_1500M")
        xy.append((d*math.sin(math.radians(az)),d*math.cos(math.radians(az))))
    turns=[]
    for i,a in enumerate(xy):
        b,c=xy[(i+1)%4],xy[(i+2)%4]
        turns.append((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]))
    if any(abs(t)<.05 or t*turns[0]<=0 for t in turns):
        raise ValueError("INVALID_ORDERED_CONVEX_CORNERS")
    area,_=G.polygon_area_perimeter([p["lng"] for p in corners],[p["lat"] for p in corners])
    if abs(area)<25: raise ValueError("POLYGON_AREA_TOO_SMALL")
    _,_,home_dist=G.inv(origin["lng"],origin["lat"],req["home"]["lng"],req["home"]["lat"])
    if home_dist>3000: raise ValueError("HOME_OUTSIDE_REVIEW_RADIUS")
    return req

class ReviewServer(HTTPServer):
    def __init__(self, port, archive, timeout_s=120):
        super().__init__(("127.0.0.1",port),Handler)
        self.archive=Path(archive).resolve(strict=True)
        self.timeout_s=timeout_s
        self.origin="http://127.0.0.1:"+str(self.server_port)

class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)
    def reply(self, status, data, mime="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Frame-Options","DENY")
        self.end_headers()
        self.wfile.write(data)
    def error_json(self,status,code):
        self.reply(status,json.dumps({"error":code,"flightApproved":False}).encode())
    def trusted_host(self):
        return self.headers.get("Host") == self.server.origin.removeprefix("http://")
    def do_GET(self):
        if not self.trusted_host(): return self.error_json(403,"HOST_REJECTED")
        if self.path=="/api/forest-planner/health":
            return self.reply(200,b'{"schema":"tsd.forest.review-bridge/1","mode":"archived_replay_only","flightApproved":false}')
        if self.path not in STATIC: return self.error_json(404,"NOT_FOUND")
        filename,mime=STATIC[self.path]
        try: data=(ROOT/filename).read_bytes()
        except OSError: return self.error_json(404,"NOT_FOUND")
        self.reply(200,data,mime)
    def do_POST(self):
        if not self.trusted_host() or self.headers.get("Origin")!=self.server.origin:
            return self.error_json(403,"ORIGIN_REJECTED")
        if self.path!="/api/forest-planner/plan": return self.error_json(404,"NOT_FOUND")
        if self.headers.get_content_type()!="application/json" or self.headers.get("Transfer-Encoding"):
            return self.error_json(415,"JSON_REQUIRED")
        try:
            length=int(self.headers.get("Content-Length","0"))
            if not 0<length<=MAX_REQUEST: return self.error_json(413,"REQUEST_SIZE_LIMIT")
            envelope=json.loads(self.rfile.read(length))
            if not isinstance(envelope,dict) or set(envelope) not in ({"request","multiSortie"},{"request","multiSortie","windSelect"}) or type(envelope["multiSortie"]) is not bool or type(envelope.get("windSelect",False)) is not bool:
                raise ValueError("INVALID_REQUEST_ENVELOPE")
            if envelope.get("windSelect",False) and not envelope["multiSortie"]:
                raise ValueError("WIND_SELECT_REQUIRES_MULTI_SORTIE")
            req=validate_request(envelope["request"])
        except (ValueError,KeyError,TypeError,AttributeError,OverflowError,TimeoutError):
            return self.error_json(400,"INVALID_REVIEW_REQUEST")
        try:
            # Distinguish unavailable archived data from a broken calculation button.
            evidence=Evidence(self.server.archive,EXPECTED_SHA)
            _,as_of,forecast_time=load_planner_request(req)
            for point in [req["home"],*req["corners"]]:
                evidence.elevation(point["lat"],point["lng"])
            evidence.weather_at(forecast_time,as_of)
        except ValueError as exc:
            code=str(exc)
            if code in ("DEM_OUTSIDE_ARCHIVE","WEATHER_OUTSIDE_FORECAST","SNAPSHOT_FROM_FUTURE","INVALID_TIME_POLICY"):
                return self.error_json(422,code)
            return self.error_json(422,"ARCHIVED_PLANNER_REJECTED")
        except (OSError,KeyError,TypeError):
            return self.error_json(500,"REVIEW_CALCULATION_FAILED")
        try:
            with tempfile.TemporaryDirectory(prefix="tsd-forest-review-") as directory:
                request_path=Path(directory)/"request.json"
                request_path.write_text(json.dumps(req,allow_nan=False),encoding="utf-8")
                cmd=[sys.executable,str(PLANNER),str(self.server.archive),str(request_path)]
                if envelope["multiSortie"]: cmd.append("--multi-sortie")
                if envelope["multiSortie"] and req["settings"]["aircraft"] in AIRCRAFT_REFERENCES: cmd.append("--battery-split")
                if envelope.get("windSelect",False): cmd.append("--wind-select")
                with tempfile.TemporaryFile() as output:
                    run=subprocess.run(cmd,stdout=output,stderr=subprocess.DEVNULL,timeout=self.server.timeout_s,check=False)
                    if run.returncode: return self.error_json(422,"ARCHIVED_PLANNER_REJECTED")
                    if output.tell()>MAX_RAW_RESULT: return self.error_json(413,"RESULT_SIZE_LIMIT")
                    output.seek(0)
                    result=json.loads(output.read())
            if not isinstance(result,dict): return self.error_json(502,"INVALID_PLANNER_RESULT")
            # Attach the existing offline mapper's output to successful review
            # results. This never generates XML/KMZ or authorizes controller use.
            if "error" not in result:
                try:
                    result["wpmlMappingReview"]=build_review(result)
                except (ValueError,KeyError,TypeError,AttributeError):
                    result["wpmlMappingReview"]={"schema":"tsd.forest.wpml-mapping-review/1",
                        "error":"MAPPING_REVIEW_REJECTED","simulationReviewOnly":True,
                        "executableKmzGenerated":False,"controllerCompatibilityVerified":False,"flightApproved":False}
            data=json.dumps(result,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf-8")
            if len(data)>MAX_RESULT: return self.error_json(413,"RESULT_SIZE_LIMIT")
            return self.reply(200,data)
        except subprocess.TimeoutExpired:
            return self.error_json(504,"REVIEW_CALCULATION_TIMEOUT")
        except (OSError,ValueError,TypeError):
            return self.error_json(500,"REVIEW_CALCULATION_FAILED")

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive",help="Existing verified archived DEM/weather ZIP")
    parser.add_argument("--port",type=int,default=8765)
    args=parser.parse_args()
    with ReviewServer(args.port,args.archive) as server:
        print("Archived simulation review: "+server.origin,flush=True)
        server.serve_forever()

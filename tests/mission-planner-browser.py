"""Real-browser KMZ download test using the unmodified application and local assets.
Public map tiles are blocked: this validates serialization, not live map coverage.
No controller, MTP bridge or real aircraft is accessed.
"""
import argparse
import collections
import functools
import http.server
import json
import pathlib
import tempfile
import threading
import xml.etree.ElementTree as ET
import zipfile
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parents[1]
NS = {"k": "http://www.opengis.net/kml/2.2", "w": "http://www.uav.com/wpmz/1.0.2"}
PROJECT = {
    "name": "TSD-browser-survey", "waypoints": [],
    "target": {"system": "dji-fly", "aircraftId": "air-3"},
    "settings": {"takeoffEllipsoidHeightM": 100, "rthHeightM": 60, "takeoffSecurityHeightM": 20, "routeMode": "straight"},
    "mapping": {"area": [[37.0,127.0],[37.0,127.00045],[37.00036,127.00045],[37.00036,127.0]],
                "config": {"altitudeM":50,"aglAltitudeM":50,"speedMps":2,"footprintWidthM":20,
                           "footprintLengthM":20,"footprintSource":"manual","sideOverlapPct":80,
                           "frontOverlapPct":70,"windFromDeg":0,"windSpeedMps":0,
                           "orientation":"auto","batteryEnduranceMin":30,"batteryLimitPct":60}}
}


def audit_download(filename):
    with zipfile.ZipFile(filename) as z:
        assert set(z.namelist()) == {"wpmz/template.kml", "wpmz/waylines.wpml"}
        assert all(i.compress_type == zipfile.ZIP_DEFLATED for i in z.infolist())
        assert z.testzip() is None
        template = ET.fromstring(z.read("wpmz/template.kml"))
        waylines = ET.fromstring(z.read("wpmz/waylines.wpml"))
    assert template.find(".//k:Folder", NS) is None
    assert waylines.findtext(".//w:droneEnumValue", namespaces=NS) == "68"
    points = waylines.findall(".//k:Placemark", NS)
    assert len(points) == 120
    all_ids = []
    counts = collections.Counter()
    for i, p in enumerate(points):
        assert p.findtext("w:index", namespaces=NS) == str(i)
        assert p.findtext("w:useStraightLine", namespaces=NS) == "1"
        assert p.findtext("w:waypointTurnParam/w:waypointTurnMode", namespaces=NS) == "toPointAndStopWithDiscontinuityCurvature"
        local = collections.Counter()
        for group in p.findall("w:actionGroup", NS):
            assert group.findtext("w:actionGroupMode", namespaces=NS) == "parallel"
            assert group.findtext("w:actionTrigger/w:actionTriggerType", namespaces=NS) == "reachPoint"
            assert int(group.findtext("w:actionGroupStartIndex", namespaces=NS)) == i
            end = int(group.findtext("w:actionGroupEndIndex", namespaces=NS))
            assert i <= end < len(points)
            for a in group.findall("w:action", NS):
                func = a.findtext("w:actionActuatorFunc", namespaces=NS)
                all_ids.append(a.findtext("w:actionId", namespaces=NS))
                local[func] += 1
                if func in {"gimbalRotate", "gimbalEvenlyRotate"}:
                    assert a.findtext("w:actionActuatorFuncParam/w:gimbalPitchRotateAngle", namespaces=NS) == "-90"
                if func == "hover":
                    assert a.findtext("w:actionActuatorFuncParam/w:hoverTime", namespaces=NS) == "1"
        assert local["takePhoto"] == local["hover"] == int(i > 0)
        assert local["gimbalRotate"] == int(i == 0)
        assert local["gimbalEvenlyRotate"] == int(i < len(points)-1)
        counts.update(local)
    assert len(set(all_ids)) == len(all_ids) == 358
    assert counts == {"takePhoto":119,"hover":119,"gimbalRotate":1,"gimbalEvenlyRotate":119}
    return counts


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("engine", choices=["chromium","firefox","webkit"])
    args = parser.parse_args()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
            browser = getattr(p,args.engine).launch()
            print(f"ENGINE {args.engine} VERSION {browser.version}",flush=True)
            for width,height in [(1440,900),(390,844)]:
                context = browser.new_context(accept_downloads=True,viewport={"width":width,"height":height})
                context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
                page = context.new_page()
                errors = []
                page.on("pageerror",lambda exc: errors.append(str(exc)))
                page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
                expect(page.locator("#profileLoadChip")).to_contain_text("개 등록",timeout=15000)
                expect(page.locator("#map .leaflet-map-pane")).to_have_count(1)
                page.locator("#projectFile").set_input_files({"name":"survey.tsdmission.json","mimeType":"application/json","buffer":json.dumps(PROJECT).encode()})
                expect(page.locator("#generateMappingBtn")).to_be_enabled()
                page.locator("#generateMappingBtn").click()
                expect(page.locator("#mappingStatus")).to_contain_text("WP 120개")
                expect(page.locator("#mappingStatus")).to_contain_text("배터리 60% 한도 내")
                expect(page.locator("#transferBtn")).to_be_disabled()
                export=page.locator("#exportKmzBtn")
                expect(export).to_be_enabled()
                capability = page.evaluate("""async () => {
                    try {
                        const compressed = new Blob(['TSD']).stream().pipeThrough(new CompressionStream('deflate-raw'));
                        return (await new Response(compressed).arrayBuffer()).byteLength > 0;
                    } catch(e) { return false; }
                }""")
                if not capability:
                    raise AssertionError(f"{args.engine}: native raw DEFLATE unsupported")
                with page.expect_download(timeout=15000) as event:
                    export.click()
                download=event.value
                assert download.suggested_filename.endswith(".kmz")
                filename=pathlib.Path(tmp)/f"{args.engine}-{width}.kmz"
                download.save_as(str(filename))
                counts=audit_download(filename)
                print(f"PASS {args.engine} {width}x{height}: actual download, 120 points, 358 actions, CRC, DEFLATE; {dict(counts)}",flush=True)
                # Deliberately remove compression capability. The export must fail closed.
                page.evaluate("Object.defineProperty(window,'CompressionStream',{configurable:true,value:undefined})")
                unexpected=[]
                page.on("download",lambda item: unexpected.append(item.suggested_filename))
                export.click()
                expect(page.locator("#exportStatus")).to_contain_text("DJI KMZ 생성 중단")
                expect(page.locator("#exportStatus")).to_contain_text("DEFLATE")
                expect(page.locator("#transferBtn")).to_be_disabled()
                assert not unexpected,unexpected
                assert not errors,errors
                print(f"PASS {args.engine} {width}x{height}: missing compression fails closed, transfer locked",flush=True)
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

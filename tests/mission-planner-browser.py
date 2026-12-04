"""Real-browser KMZ download test using the unmodified application and local assets.
Public map tiles are blocked: this validates serialization, not live map coverage.
No controller, MTP bridge or real aircraft is accessed.
"""
import argparse
import collections
import functools
import hashlib
import os
import shutil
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
    parser.add_argument('--evidence-dir', type=pathlib.Path)
    args = parser.parse_args()
    evidence = []
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
            browser = getattr(p,args.engine).launch(**({"args":["--use-angle=swiftshader","--enable-unsafe-swiftshader"]} if args.engine=="chromium" else {}))
            print(f"ENGINE {args.engine} VERSION {browser.version}",flush=True)
            for width,height in [(1440,900),(390,844)]:
                context = browser.new_context(accept_downloads=True,viewport={"width":width,"height":height})
                context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
                page = context.new_page()
                errors = []
                page.on("pageerror",lambda exc: errors.append(str(exc)))
                page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
                expect(page.locator("#profileLoadChip")).to_contain_text("개 등록",timeout=15000)
                expect(page.locator("[data-tsd-common-header]")).to_have_count(1)
                expect(page.locator("[data-tsd-common-hero] h1")).to_have_text("TSD 공간정보 맵핑")
                expect(page.locator("[data-tsd-common-hero] p")).to_have_count(0)
                assert page.locator("[data-tsd-common-nav] a").all_text_contents()==["체험교육","시뮬레이터 체험","드론설계","비행안전정보"]
                expect(page.locator("[data-tsd-common-nav] a").nth(1)).to_have_attribute("href","./simulator.html#technology")
                expect(page.locator("[data-tsd-common-contact]")).to_have_text("문의")
                hero=page.locator("[data-tsd-common-hero]").bounding_box()
                assert hero and abs(hero["width"]-width)<=2 and hero["height"]<=76,hero
                print(f"PASS {args.engine} {width}x{height}: common header, single Korean title and compact full-width hero",flush=True)
                expect(page.locator("#map .leaflet-map-pane")).to_have_count(1)
                for field in ("missionName","systemFamily","platform","aircraft","missionType","regionProvince","regionDistrict","regionTown"):
                    expect(page.locator("#"+field)).to_have_value("")
                expect(page.locator("#missionName")).to_have_attribute("placeholder","임무 이름")
                expect(page.locator("#platform")).to_be_disabled()
                expect(page.locator("#aircraft")).to_be_disabled()
                expect(page.locator("#regionProvince option")).to_have_count(17)
                expect(page.locator("#regionMoveBtn")).to_be_disabled()
                expect(page.locator("#waypointBlind")).not_to_have_attribute("open","")
                if width>=1250:
                    boxes=[page.locator("#"+key).bounding_box() for key in ("regionProvince","regionDistrict","regionTown","missionName","systemFamily","platform","aircraft","missionType")]
                    assert max(b["y"] for b in boxes)-min(b["y"] for b in boxes)<=2,boxes
                    sides=[page.locator(x).bounding_box() for x in (".sidebar:not(.sidebar-right)",".map-panel",".sidebar-right")]
                    assert max(b["y"]+b["height"] for b in sides)-min(b["y"]+b["height"] for b in sides)<=2,sides
                expect(page.locator("#mapStatus")).to_be_visible()
                assert page.locator("#exportStatus").bounding_box()["y"] >= page.locator("#map").bounding_box()["y"]+page.locator("#map").bounding_box()["height"]-2
                page.locator("#missionName").fill("TSD test")
                page.locator("#missionName").fill("")
                page.locator("#systemFamily").select_option("dji")
                expect(page.locator("#platform option")).to_have_count(4)
                expect(page.locator("#platform")).to_have_value("")
                page.locator("#platform").select_option("dji-fly")
                expect(page.locator("#aircraft option")).to_have_count(11)
                expect(page.locator("#aircraft")).to_have_value("")
                page.locator("#aircraft").select_option("air-3")
                page.locator("#missionType").select_option("waypoint")
                expect(page.locator("#mappingPanel")).to_be_hidden()
                expect(page.locator("#addWaypointBtn")).to_be_visible()
                expect(page.locator("#drawAreaBtn")).to_be_hidden()
                assert page.locator("#missionType").bounding_box()["y"] < page.locator("#map").bounding_box()["y"]
                assert page.locator("#addWaypointBtn").bounding_box()["y"] < page.locator("#map").bounding_box()["y"]
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
                if width<=760:
                    assert page.locator("#addWaypointBtn").bounding_box()["height"] >= 44
                    assert page.locator("#mapStandardBtn").bounding_box()["height"] >= 44
                expect(page.locator("#exportPlanBtn")).to_be_hidden()
                expect(page.locator("#fcHardwareField")).to_be_hidden()
                page.locator("#fitRouteBtn").click()
                expect(page.locator("#exportStatus")).to_contain_text("기본 지도 범위")
                page.locator("#systemFamily").select_option("mavlink")
                expect(page.locator("#platform option")).to_have_count(4)
                expect(page.locator("#fcHardwareField")).to_be_visible()
                expect(page.locator("#connectionBox")).to_be_hidden()
                expect(page.locator("#exportKmzBtn")).to_be_hidden()
                expect(page.locator("#takeoffEllipsoidHeight")).to_be_hidden()
                page.locator("#platform").select_option("mp-ardupilot")
                expect(page.locator("#aircraft option")).to_have_count(2)
                page.locator("#aircraft").select_option("qgc-ardupilot-copter")
                expect(page.locator("#exportHint")).to_contain_text("WPL")
                page.locator("#fcHardware").select_option("cuav")
                expect(page.locator("#fcModel")).to_be_visible()
                expect(page.locator("#fcModel option[value=cuav-x7]")).to_have_count(1)
                expect(page.locator("#fcModel option[value=cuav-v6x-v2]")).to_have_count(1)
                page.locator("#fcModel").select_option("cuav-x7")
                expect(page.locator("#profileSummary")).to_contain_text("CUAV X7")
                page.locator("#fcHardware").select_option("pixhawk")
                expect(page.locator("#fcModel option[value=cuav-x7]")).to_have_count(0)
                expect(page.locator("#fcModel")).to_have_value("")
                page.locator("#systemFamily").select_option("dji")
                expect(page.locator("#fcModel")).to_be_hidden()
                page.locator("#platform").select_option("dji-fly")
                page.locator("#aircraft").select_option("air-3")
                expect(page.locator("#aircraft option")).to_have_count(11)
                expect(page.locator("#connectionBox")).to_be_visible()
                page.locator("#missionType").select_option("grid")
                expect(page.locator("#mappingPanel")).to_be_visible()
                expect(page.locator("#addWaypointBtn")).to_be_hidden()
                expect(page.locator("#drawAreaBtn")).to_be_visible()
                expect(page.locator("#finishAreaBtn")).to_be_visible()
                assert page.locator("#drawAreaBtn").bounding_box()["y"] < page.locator("#map").bounding_box()["y"]
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 2")
                page.locator("#missionType").select_option("waypoint")
                expect(page.locator("#mappingPanel")).to_be_hidden()
                expect(page.locator("#drawAreaBtn")).to_be_hidden()
                expect(page.locator("#addWaypointBtn")).to_be_visible()
                print(f"PASS {args.engine} {width}x{height}: pre-map mission selection, contextual map tools, no horizontal overflow",flush=True)
                print(f"PASS {args.engine} {width}x{height}: system isolation, aircraft models, mission panel and fit fallback",flush=True)
                page.locator("#projectFile").set_input_files({"name":"survey.tsdmission.json","mimeType":"application/json","buffer":json.dumps(PROJECT).encode()})
                expect(page.locator("#generateMappingBtn")).to_be_enabled()
                page.locator("#generateMappingBtn").click()
                expect(page.locator("#mappingStatus")).to_contain_text("WP 120개")
                expect(page.locator("#mappingStatus")).to_contain_text("배터리 60% 한도 내")
                expect(page.locator("#mappingStatus")).to_contain_text("2초 이동거리 기준")
                expect(page.locator("#mappingStatus")).to_contain_text("촬영점 정지 119초 합계")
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
                assert download.suggested_filename.endswith("-PREVIEW.kmz")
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
                evidence.append({"name":f"PREVIEW_ONLY-{args.engine}-{width}.kmz",
                                 "source":filename,"engine":args.engine,"version":browser.version,
                                 "viewport":[width,height],"sha256":hashlib.sha256(filename.read_bytes()).hexdigest(),
                                 "bytes":filename.stat().st_size,"waypoints":120,"actions":dict(counts),
                                 "crc32":"pass","compression":"DEFLATE","missing_compression_blocked":True,
                                 "direct_transfer_locked":True})
                # Exercise all ten Fly profiles using real DOM selection.
                ids = page.locator("#aircraft option").evaluate_all("(nodes)=>nodes.map(n=>n.value).filter(Boolean)")
                assert len(ids)==10 and "air-3" in ids
                for model in [m for m in ids if m!="air-3"]:
                    page.locator("#aircraft").select_option(model)
                    expect(page.locator("#profileSummary")).to_contain_text("TSD 소프트웨어: 기종별 미검증")
                    expect(page.locator("#profileSummary")).not_to_contain_text("브라우저·보관 파일 검증 완료")
                    expect(page.locator("#profileSummary")).to_contain_text("조종기 인식: 미검증")
                    expect(export).to_be_disabled()
                    expect(page.locator("#transferBtn")).to_be_disabled()
                page.locator("#aircraft").select_option("air-3")
                expect(page.locator("#profileSummary")).to_contain_text("브라우저·보관 파일 검증 완료 (후보)")
                expect(export).to_be_disabled()
                expect(page.locator("#transferBtn")).to_be_disabled()
                print(f"PASS {args.engine} {width}x{height}: all ten model selections; stale route and transfer locked",flush=True)
                page.locator("#mappingFootprintWidth").fill("8")
                page.locator("#mappingFootprintWidth").press("Tab")
                page.locator("#splitReviewBtn").click()
                expect(page.locator("#splitReviewPanel")).to_be_visible()
                expect(page.locator("#splitReviewStatus")).to_contain_text("실행용 파일 미생성")
                rows=page.locator("#splitReviewRows tr")
                assert rows.count()>1
                assert all(2<=int(v)<=200 for v in rows.evaluate_all("(nodes)=>nodes.map(n=>n.dataset.referenceCount)"))
                expect(rows.first.locator("td").nth(7)).to_have_text("미확인")
                page.locator("#splitClimbRate").fill("3")
                page.locator("#splitDescentRate").fill("2")
                page.locator("#splitTurnSeconds").fill("5")
                expect(rows.first.locator("td").nth(7)).not_to_have_text("미확인")
                page.locator("#splitClimbRate").fill("")
                expect(rows.first.locator("td").nth(7)).to_have_text("미확인")
                expect(rows.first.locator("td").nth(10)).to_have_text("미확인")
                expect(page.locator("#wpCount")).to_have_text("120 / 200")
                expect(export).to_be_disabled()
                page.locator("#generateMappingBtn").click()
                expect(page.locator("#exportStatus")).to_contain_text("200개를 초과")
                expect(page.locator("#wpCount")).to_have_text("120 / 200")
                expect(page.locator("#transferBtn")).to_be_disabled()
                expect(export).to_be_disabled()
                assert not unexpected,unexpected
                page.locator("#mappingEndurance").fill("25")
                page.locator("#mappingEndurance").press("Tab")
                expect(page.locator("#splitReviewPanel")).to_be_hidden()
                page.locator("#splitReviewBtn").click()
                expect(page.locator("#splitReviewPanel")).to_be_visible()
                expect(page.locator("#splitReviewStatus")).to_contain_text("실행용 파일 미생성")
                page.locator("#aircraft").select_option(next(m for m in ids if m!="air-3"))
                expect(page.locator("#splitReviewPanel")).to_be_hidden()
                expect(page.locator("#wpCount")).to_have_text("120 / 200")
                expect(export).to_be_disabled()
                expect(page.locator("#transferBtn")).to_be_disabled()
                assert not unexpected,unexpected
                expect(page.locator("#splitReviewDownloadBtn")).to_be_disabled()
                page.locator("#aircraft").select_option("air-3")
                page.locator("#splitReviewBtn").click()
                expect(page.locator("#splitReviewDownloadBtn")).to_be_enabled()
                with page.expect_download() as review_download:
                    page.locator("#splitReviewDownloadBtn").click()
                downloaded=review_download.value
                assert downloaded.suggested_filename.endswith("-SPLIT-DESIGN-REVIEW.json")
                record=json.loads(pathlib.Path(downloaded.path()).read_text(encoding="utf-8"))
                assert record["documentType"]=="TSD_SPLIT_DESIGN_REVIEW"
                assert not record["flightAuthorized"] and not record["missionExportAuthorized"] and not record["deviceWriteAuthorized"]
                assert record["referenceCount"]==sum(g["newCount"] for g in record["segments"])
                assert record["photoCount"]==sum(g["photoCount"] for g in record["segments"])
                assert all(2<=len(g["referencePoints"])<=200 for g in record["segments"])
                assert all(not g["referencePoints"][0]["plannedPhoto"] for g in record["segments"][1:])
                expect(export).to_be_disabled()
                expect(page.locator("#transferBtn")).to_be_disabled()
                assert not errors,errors
                print(f"PASS {args.engine} {width}x{height}: split review, locked mission output, stale clearing and reference-only JSON download",flush=True)
                context.close()
            # A missing evidence ledger must not inherit candidate status or enable direct transfer.
            context=browser.new_context(accept_downloads=True)
            context.route("**/*",lambda route: route.abort() if (not route.request.url.startswith(origin+"/") or route.request.url.endswith("/dji-fly-compatibility-evidence.json")) else route.continue_())
            page=context.new_page()
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            expect(page.locator("#profileLoadChip")).to_contain_text("개 등록",timeout=15000)
            page.locator("#systemFamily").select_option("dji")
            page.locator("#platform").select_option("dji-fly")
            page.locator("#aircraft").select_option("air-3")
            expect(page.locator("#flyEvidenceStatus")).to_contain_text("검증 원장 미확인")
            expect(page.locator("#transferBtn")).to_be_disabled()
            print(f"PASS {args.engine}: unavailable model evidence fails closed",flush=True)
            context.close()
            # Profile list remains usable when map script and remote JSON are unavailable.
            context=browser.new_context()
            context.route("**/*",lambda route: route.abort() if (not route.request.url.startswith(origin+"/") or route.request.url.endswith(("/leaflet.js","/aircraft-profiles.json","/dji-fly-compatibility-evidence.json"))) else route.continue_())
            page=context.new_page()
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            page.locator("#systemFamily").select_option("dji")
            page.locator("#platform").select_option("dji-fly")
            expect(page.locator("#aircraft option")).to_have_count(11)
            expect(page.locator("#profileLoadChip")).to_contain_text("내장 목록")
            expect(page.locator("#mapStatus")).to_contain_text("Leaflet 파일 누락")
            expect(page.locator("#transferBtn")).to_be_disabled()
            page.locator("#systemFamily").select_option("mavlink")
            page.locator("#platform").select_option("qgc-px4")
            expect(page.locator("#aircraft option")).to_have_count(2)
            print(f"PASS {args.engine}: profile fallback independent of Leaflet and JSON network",flush=True)
            context.close()
            # Real map clicks, no injected application API or physical controller.
            context=browser.new_context(accept_downloads=True,viewport={"width":1440,"height":900})
            context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
            page=context.new_page()
            page.on("dialog",lambda dialog: dialog.accept())
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            expect(page.locator("#map .leaflet-map-pane")).to_have_count(1)
            page.locator("#systemFamily").select_option("dji")
            page.locator("#platform").select_option("dji-fly")
            page.locator("#aircraft").select_option("air-3")
            page.locator("#missionType").select_option("waypoint")
            for _ in range(11):
                page.locator("#map .leaflet-control-zoom-in").click()
                page.wait_for_timeout(100)
            page.wait_for_timeout(400)
            # Tile errors must not affect geometry or local profile use.
            page.locator("#mapSatelliteBtn").click()
            page.locator("#mapStandardBtn").click()
            map_node=page.locator("#map")
            map_node.scroll_into_view_if_needed()
            def map_click(x,y):
                bounds=map_node.bounding_box()
                map_node.click(position={"x":int(bounds["width"]*x),"y":int(bounds["height"]*y)})
            page.locator("#addWaypointBtn").click()
            map_click(.44,.48)
            page.locator("#addWaypointBtn").click()
            map_click(.56,.52)
            expect(page.locator("#wpCount")).to_contain_text("2 /")
            # Insert around the current WP and between straight segments, then restore the original fixture.
            page.locator("#insertBeforeBtn").click()
            map_click(.50,.35)
            expect(page.locator("#wpCount")).to_have_text("3 / 200")
            expect(page.locator("#selectedTag")).to_have_text("WP2")
            page.locator("#insertAfterBtn").click()
            map_click(.65,.65)
            expect(page.locator("#wpCount")).to_have_text("4 / 200")
            expect(page.locator("#selectedTag")).to_have_text("WP3")
            page.locator("#insertSegmentBtn").click()
            page.locator('#map [title="WP1와 WP2 사이 삽입"]').click()
            expect(page.locator("#wpCount")).to_have_text("5 / 200")
            expect(page.locator("#selectedTag")).to_have_text("WP2")
            with page.expect_download(timeout=15000) as inserted_event:
                page.locator("#saveProjectBtn").click()
            inserted_file=pathlib.Path(tmp)/f"{args.engine}-inserted.json"
            inserted_event.value.save_as(str(inserted_file))
            inserted=json.loads(inserted_file.read_text())["waypoints"]
            assert [p["sequence"] for p in inserted]==list(range(1,6))
            assert inserted[0]["type"]=="TAKEOFF"
            assert all(p["type"]=="WAYPOINT" for p in inserted[1:])
            for _ in range(3):
                page.locator("#waypointBlindSummary").click()
                page.locator("#waypointList .wp-row").nth(1).click()
                page.locator("#deletePointBtn").click()
            expect(page.locator("#wpCount")).to_have_text("2 / 200")
            expect(page.locator("#insertBeforeBtn")).to_be_disabled()
            print(f"PASS {args.engine}: before/after/midpoint insertion, sequential export and takeoff guard",flush=True)
            page.locator("#waypointBlindSummary").click()
            expect(page.locator("#waypointList .wp-row")).to_have_count(2)
            page.locator("#waypointList .wp-row").nth(1).click()
            expect(page.locator("#waypointBlind")).not_to_have_attribute("open","")
            expect(page.locator("#selectedTag")).to_have_text("WP2")
            # Synthetic 100 m Terrarium DEM: all points are 50 m ATL/AGL and 150 m DEM AMSL.
            import struct
            import zlib
            def dem_chunk(kind,data):
                return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data)&0xffffffff)
            dem_png=(b"\x89PNG\r\n\x1a\n"+dem_chunk(b"IHDR",struct.pack(">IIBBBBB",256,256,8,2,0,0,0))
                     +dem_chunk(b"IDAT",zlib.compress((b"\x00"+b"\x80\x64\x00"*256)*256))+dem_chunk(b"IEND",b""))
            context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",lambda route: route.fulfill(status=200,content_type="image/png",body=dem_png,headers={"Access-Control-Allow-Origin":"*"}))
            page.locator("#elevationProfileBtn").click()
            expect(page.locator("#elevationStatus")).to_contain_text("최소 계획 지면 이격 50.0 m",timeout=20000)
            expect(page.locator("#elevationPlot polyline")).to_have_count(2)
            expect(page.locator("#elevationPlot [data-profile-wp]")).to_have_count(2)
            page.locator('#elevationPlot [data-profile-wp="0"]').click()
            expect(page.locator("#selectedTag")).to_have_text("WP1")
            page.locator('#elevationPlot [data-profile-wp="1"]').click()
            expect(page.locator("#selectedTag")).to_have_text("WP2")
            for mode in ["AGL","AMSL","ATL"]:
                page.locator("#elevationProfileMode").select_option(mode)
                expect(page.locator("#elevationPlot polyline")).to_have_count(2)
            page.locator("#pointAltitude").fill("60")
            page.locator("#pointAltitude").press("Tab")
            expect(page.locator("#elevationStatus")).to_contain_text("기존 DEM으로 고도 자동 갱신")
            expect(page.locator("#elevationPlot polyline")).to_have_count(2)
            expect(page.locator("#elevationPlot [data-profile-wp]")).to_have_count(2)
            expect(page.locator("#elevationSelected")).to_contain_text("WP2 · ATL 60.0 m · AGL 60.0 m")
            page.locator("#pointAltitude").fill("50")
            page.locator("#pointAltitude").press("Tab")
            page.locator("#elevationCloseBtn").click()
            print(f"PASS {args.engine}: synthetic DEM decoding, ATL/AGL/AMSL profile, selected WP and altitude-only auto-recalculation; live terrain unverified",flush=True)
            # Isolate the exact shared conversion used by profile and footprint, not an alternate implementation.
            height_source=(ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8")
            height_source=height_source[height_source.index("function relativeTerrainHeights("):height_source.index("function elevationSamples(")]
            height_results=page.evaluate("""src => {
              const f=new Function(src+'\\nreturn relativeTerrainHeights;')();
              return [[100,50,100],[100,50,130],[100,50,60],[-20,50,-5],[100,50,150],[100,50,180],[100,65,130],[null,50,100],[100,50,null]].map(args=>f(...args));
            }""",height_source)
            expected_heights=[(50,150,50,0),(50,150,20,30),(50,150,90,-40),(50,30,35,15),(50,150,0,50),(50,150,-30,80),(65,165,35,30)]
            for result,expected in zip(height_results,expected_heights):
                assert tuple(result[k] for k in ("atl","amsl","agl","groundAtl"))==expected
            assert height_results[-2:]==[None,None]
            print(f"PASS {args.engine}: independent signed ATL/AGL/DEM-AMSL conversion including uphill, downhill and ground intersection; vertical datum unverified",flush=True)
            # The geoid check is arithmetic-only and cannot alter the output elevation.
            source=(ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8")
            geoid_source=next(l for l in source.splitlines() if l.startswith("function geoidHeightReview("))
            g=page.evaluate("""src=>{const f=new Function(src+'\\nreturn geoidHeightReview;')();return [f(150,30),f(150,-30),f(150,null)];}""",geoid_source)
            assert [g[0]["orthometric"],g[1]["orthometric"],g[2]]==[120,180,None]
            print(f"PASS {args.engine}: signed manual geoid conversion; EGM96 model values and DEM datum unverified",flush=True)
            page.locator("#bulkSettings summary").click()
            page.locator("#bulkAltitudeOn").check()
            page.locator("#bulkAltitude").fill("65")
            page.locator("#bulkSpeedOn").check()
            page.locator("#bulkSpeed").fill("3")
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#pointAltitude")).to_have_value("65")
            expect(page.locator("#pointSpeed")).to_have_value("3")
            expect(page.locator("#exportStatus")).to_contain_text("1개 경유지")
            page.locator("#waypointBlindSummary").click()
            page.locator("#waypointList .wp-row").nth(0).click()
            expect(page.locator("#pointAltitude")).to_have_value("50")
            expect(page.locator("#pointSpeed")).to_have_value("5")
            page.locator("#waypointBlindSummary").click()
            page.locator("#waypointList .wp-row").nth(1).click()
            # Both heading menus must expose identical system-specific choices.
            def heading_choices(selector):
                return page.locator(selector+" option").evaluate_all("(nodes)=>nodes.map(n=>[n.value,n.textContent])")
            assert heading_choices("#bulkHeadingMode")==heading_choices("#pointHeadingMode")
            assert [p[0] for p in heading_choices("#bulkHeadingMode")]==["auto","fixed","poiDraft","rcDraft"]
            page.locator("#bulkAltitudeOn").uncheck()
            page.locator("#bulkSpeedOn").uncheck()
            page.locator("#bulkHeadingOn").check()
            page.locator("#bulkHeadingMode").select_option("fixed")
            expect(page.locator("#bulkHeading")).to_be_visible()
            page.locator("#bulkHeading").fill("")
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#exportStatus")).to_contain_text("방위각 범위")
            page.locator("#bulkHeading").fill("123")
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#pointHeadingMode")).to_have_value("fixed")
            expect(page.locator("#pointHeading")).to_have_value("123")
            page.locator("#bulkHeadingMode").select_option("rcDraft")
            expect(page.locator("#bulkHeading")).to_be_hidden()
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#pointHeadingMode")).to_have_value("rcDraft")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#bulkHeadingMode").select_option("poiDraft")
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#exportStatus")).to_contain_text("POI 좌표")
            expect(page.locator("#pointHeadingMode")).to_have_value("rcDraft")
            page.locator("#bulkHeadingMode").select_option("auto")
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#pointHeadingMode")).to_have_value("auto")
            page.locator("#bulkHeadingOn").uncheck()
            page.locator("#pointHeadingMode").select_option("poiDraft")
            expect(page.locator("#pointHeadingAngleField")).to_be_hidden()
            page.locator("#pointPoiBtn").click()
            map_click(.62,.44)
            expect(page.locator("#pointPoiText")).to_contain_text("POI ")
            expect(page.locator("#pointPoiText")).not_to_contain_text("미지정")
            page.locator("#bulkHeadingOn").check()
            page.locator("#bulkHeadingMode").select_option("poiDraft")
            page.locator("#applyBulkBtn").click()
            expect(page.locator("#pointHeadingMode")).to_have_value("poiDraft")
            expect(page.locator("#pointPoiText")).not_to_contain_text("미지정")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#bulkHeadingOn").uncheck()
            print(f"PASS {args.engine}: synchronized DJI heading menus, fixed yaw, POI guard, RC design lock",flush=True)
            page.locator("#extraActionType").select_option("takePhoto")
            page.locator("#addExtraActionBtn").click()
            page.locator("#extraActionType").select_option("gimbalDraft")
            page.locator("#addExtraActionBtn").click()
            expect(page.locator("#extraActionList .btn-row")).to_have_count(2)
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            with page.expect_download(timeout=15000) as event:
                page.locator("#saveProjectBtn").click()
            draft_file=pathlib.Path(tmp)/f"{args.engine}-approved-layout-project.json"
            event.value.save_as(str(draft_file))
            draft=json.loads(draft_file.read_text())
            assert draft["waypoints"][1]["headingMode"]=="poiDraft"
            assert draft["waypoints"][1]["poi"]["lat"] is not None
            assert draft["waypoints"][1]["extraActions"]==["takePhoto","gimbalDraft"]
            page.locator("#regionProvince").select_option(label="경기도")
            page.locator("#regionDistrict").select_option(label="의정부시")
            expect(page.locator("#regionTown")).to_be_enabled()
            page.locator("#regionMoveBtn").click()
            expect(page.locator("#regionStatus")).to_contain_text("경기도 의정부시")
            expect(page.locator("#wpCount")).to_have_text("2 / 200")
            page.locator("#extraActionList button").nth(1).click()
            page.locator("#extraActionList button").nth(0).click()
            page.locator("#pointHeadingMode").select_option("auto")
            print(f"PASS {args.engine}: approved waypoint blind, bulk settings exclude takeoff, POI draft, ordered action persistence and regional navigation",flush=True)
            page.locator("#fitRouteBtn").click()
            page.wait_for_timeout(400)
            page.locator("#systemFamily").select_option("mavlink")
            page.locator("#platform").select_option("qgc-ardupilot")
            page.locator("#aircraft").select_option("qgc-ardupilot-copter")
            assert heading_choices("#bulkHeadingMode")==heading_choices("#pointHeadingMode")
            assert [p[0] for p in heading_choices("#bulkHeadingMode")]==["auto","fixed","poiDraft"]
            expect(page.locator("#pointAction option[value=servoDraft]")).to_have_count(1)
            expect(page.locator("#pointAction option[value=relayDraft]")).to_have_count(1)
            page.locator("#pointAction").select_option("servoDraft")
            expect(page.locator("#actionDraftInfo")).to_be_visible()
            page.locator("#actionDevice").fill("synthetic output note")
            page.locator("#actionDevice").press("Tab")
            expect(page.locator("#actionDeviceLabel")).to_contain_text("서보")
            page.locator("#actionReview").select_option("bench-noted")
            expect(page.locator("#exportPlanBtn")).to_be_disabled()
            with page.expect_download(timeout=15000) as event:
                page.locator("#exportDeviceReviewBtn").click()
            review_file=pathlib.Path(tmp)/f"{args.engine}-device-review.json"
            event.value.save_as(str(review_file))
            review=json.loads(review_file.read_text())
            assert review["documentType"]=="TSD_DEVICE_DESIGN_REVIEW"
            assert review["deviceWriteAuthorized"] is False and review["flightAuthorized"] is False
            assert review["items"][0]["userRecordedReview"]=="bench-noted"
            assert review["items"][0]["missionExportAuthorized"] is False
            print(f"PASS {args.engine}: documentation-only device review export",flush=True)
            page.locator("#pointAction").select_option("relayDraft")
            expect(page.locator("#actionDeviceLabel")).to_contain_text("릴레이")
            expect(page.locator("#actionDevice")).to_have_value("")
            expect(page.locator("#actionReview")).to_have_value("pending")
            page.locator("#pointAction").select_option("servoDraft")
            expect(page.locator("#exportPlanBtn")).to_be_disabled()
            page.locator("#systemFamily").select_option("dji")
            page.locator("#platform").select_option("dji-fly")
            page.locator("#aircraft").select_option("air-3")
            expect(page.locator("#pointAction option[value=relayDraft]")).to_have_count(0)
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#clearRouteBtn").click()
            expect(page.locator("#wpCount")).to_contain_text("0 /")
            print(f"PASS {args.engine}: manual waypoint map clicks, firmware-specific actions, inherited draft lock",flush=True)
            # Mission Planner uses a separate text exporter, not QGC JSON.
            wpl_project={"name":"WPL-synthetic-preview","target":{"system":"qgc-ardupilot","groundStation":"mp-ardupilot","aircraftId":"qgc-ardupilot-copter","fcHardware":"cuav","fcModel":"cuav-x7"},
                         "settings":{"routeMode":"straight"},"waypoints":[
                            {"id":"a","lat":37.0,"lon":127.0,"type":"TAKEOFF","altitudeM":50,"speedMps":5,"headingDeg":None,"holdSeconds":0,"cameraAction":"none"},
                            {"id":"b","lat":37.0001,"lon":127.0001,"type":"WAYPOINT","altitudeM":60,"speedMps":7,"headingDeg":None,"holdSeconds":2,"cameraAction":"takePhoto"},
                            {"id":"c","lat":37.0,"lon":127.0,"type":"RTL","altitudeM":50,"speedMps":7,"headingDeg":None,"holdSeconds":0,"cameraAction":"none"}]}
            page.locator("#projectFile").set_input_files({"name":"wpl.json","mimeType":"application/json","buffer":json.dumps(wpl_project).encode()})
            expect(page.locator("#platform")).to_have_value("mp-ardupilot")
            expect(page.locator("#fcHardware")).to_have_value("cuav")
            expect(page.locator("#fcModel")).to_have_value("cuav-x7")
            expect(page.locator("#exportPlanBtn")).to_be_disabled()
            expect(page.locator("#mpHomeAmsl")).to_be_visible()
            page.locator("#mpHomeAmsl").fill("123.4")
            expect(page.locator("#exportPlanBtn")).to_be_enabled()
            # Keep input focused: first click must export even on WebKit.
            expect(page.locator("#mpHomeAmsl")).to_be_focused()
            with page.expect_download(timeout=15000) as event:
                page.locator("#exportPlanBtn").click()
                print(f"TRACE WPL {args.engine}: {page.locator('#exportStatus').inner_text()}",flush=True)
            wpl_file=pathlib.Path(tmp)/f"{args.engine}-preview.waypoints"
            assert event.value.suggested_filename.endswith("-PREVIEW.waypoints")
            event.value.save_as(str(wpl_file))
            rows=wpl_file.read_text().splitlines()
            assert rows[0]=="QGC WPL 110"
            values=[line.split("\t") for line in rows[1:]]
            assert all(len(row)==12 for row in values)
            assert [int(row[3]) for row in values]==[16,22,178,178,16,203,20]
            assert float(values[0][10])==123.4
            assert float(values[4][10])==60.0
            print(f"PASS {args.engine}: actual Mission Planner WPL 110 download, home AMSL gate, relative navigation and command sequence",flush=True)
            page.locator("#platform").select_option("qgc-ardupilot")
            page.locator("#aircraft").select_option("qgc-ardupilot-copter")
            expect(page.locator("#exportPlanBtn")).to_have_text("QGC .plan 생성")
            expect(page.locator("#mpHomeAmsl")).to_be_visible()
            page.locator("#mpHomeAmsl").fill("")
            expect(page.locator("#exportPlanBtn")).to_be_disabled()
            page.locator("#mpHomeAmsl").fill("123.4")
            expect(page.locator("#exportPlanBtn")).to_be_enabled()
            with page.expect_download(timeout=15000) as event:
                page.locator("#exportPlanBtn").click()
            plan_file=pathlib.Path(tmp)/f"{args.engine}-ardupilot.plan"
            assert event.value.suggested_filename.endswith(".plan")
            event.value.save_as(str(plan_file))
            plan=json.loads(plan_file.read_text())
            assert plan["fileType"]=="Plan" and plan["mission"]["firmwareType"]==3
            assert plan["mission"]["plannedHomePosition"][2]==123.4
            assert plan["mission"]["items"][0]["params"][6]==50
            assert [item["command"] for item in plan["mission"]["items"]]==[22,178,16,203,20]
            page.locator("#platform").select_option("qgc-px4")
            page.locator("#aircraft").select_option("qgc-px4-mc")
            page.locator("#mpHomeAmsl").fill("123.4")
            page.locator("#exportPlanBtn").click()
            expect(page.locator("#exportStatus")).to_contain_text("사진 촬영 명령")
            px4_project=json.loads(json.dumps(wpl_project))
            px4_project["target"]={"system":"qgc-px4","aircraftId":"qgc-px4-mc"}
            px4_project["waypoints"][1]["cameraAction"]="none"
            page.locator("#projectFile").set_input_files({"name":"px4.json","mimeType":"application/json","buffer":json.dumps(px4_project).encode()})
            expect(page.locator("#platform")).to_have_value("qgc-px4")
            expect(page.locator("#exportPlanBtn")).to_be_disabled()
            page.locator("#mpHomeAmsl").fill("123.4")
            with page.expect_download(timeout=15000) as event:
                page.locator("#exportPlanBtn").click()
            plan_file=pathlib.Path(tmp)/f"{args.engine}-px4.plan"
            event.value.save_as(str(plan_file))
            plan=json.loads(plan_file.read_text())
            assert plan["mission"]["firmwareType"]==12
            assert plan["mission"]["plannedHomePosition"][2]==123.4
            assert plan["mission"]["items"][0]["params"][6]==50
            assert [item["command"] for item in plan["mission"]["items"]]==[22,178,16,20]
            print(f"PASS {args.engine}: actual QGC ArduPilot and PX4 plan downloads; unsupported PX4 camera blocked",flush=True)
            page.locator("#clearRouteBtn").click()
            page.locator("#systemFamily").select_option("dji")
            page.locator("#platform").select_option("dji-fly")
            page.locator("#aircraft").select_option("air-3")

            for mode,coords,count in [
                ("grid",[(.45,.45),(.55,.55)],4),
                ("polygon",[(.45,.45),(.55,.45),(.555,.55),(.45,.555)],4),
                ("circle",[(.50,.50),(.54,.50)],48)]:
                # Reset the map scale before each survey; fitRoute can select different
                # zoom levels depending on browser layout and the previous route.
                page.locator("#fitRouteBtn").click()
                page.wait_for_timeout(650)
                # Wait for Leaflet's own max-zoom disabled state; a fixed number
                # of rapid clicks is not a reliable zoom level during animation.
                zoom_in=page.locator("#map .leaflet-control-zoom-in")
                for _ in range(30):
                    if "leaflet-disabled" in (zoom_in.get_attribute("class") or ""):
                        break
                    zoom_in.click()
                    page.wait_for_timeout(380)
                expect(zoom_in).to_have_class(__import__("re").compile(r"leaflet-disabled"))
                page.wait_for_timeout(400)
                page.locator("#missionType").select_option(mode)
                page.locator("#drawAreaBtn").click()
                for x,y in coords:
                    map_click(x,y)
                expect(page.locator("#finishAreaBtn")).to_be_enabled()
                page.locator("#finishAreaBtn").click()
                expect(page.locator("#mappingDrawHint")).to_contain_text(f"영역 경계 {count}개 확정")
                page.locator("#mappingFootprintWidth").fill("20")
                page.locator("#mappingFootprintLength").fill("20")
                page.locator("#mappingSpeed").fill("2")
                page.locator("#mappingEndurance").fill("30")
                page.locator("#generateMappingBtn").click()
                print(f"TRACE {args.engine} {mode}: {page.locator('#exportStatus').inner_text()} | {page.locator('#mappingStatus').inner_text()} | {page.locator('#wpCount').inner_text()}",flush=True)
                expect(page.locator("#mappingStatus")).to_contain_text("배터리 60% 한도 내")
                count_text=page.locator("#wpCount").inner_text()
                assert 0 < int(count_text.split("/")[0].strip()) <= 200,count_text
                if mode=="grid":
                    expect(page.locator("#mappingCaptureMode")).to_have_value("ortho2d")
                    expect(page.locator("#mappingObliqueField")).to_be_hidden()
                    page.locator("#mappingCaptureMode").select_option("model3d")
                    expect(page.locator("#mappingObliqueField")).to_be_visible()
                    expect(page.locator("#generateMappingBtn")).to_contain_text("3D 설계")
                    expect(page.locator("#mappingStatus")).to_contain_text("경로 재생성 필요")
                    page.locator("#mappingObliquePitch").fill("-55")
                    page.locator("#mappingObliquePitch").press("Tab")
                    page.locator("#generateMappingBtn").click()
                    expect(page.locator("#mappingStatus")).to_contain_text("3D 설계 기준 경로")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    with page.expect_download(timeout=15000) as evt:
                        page.locator("#saveProjectBtn").click()
                    model_path=pathlib.Path(tmp)/f"{args.engine}-3d-design.json"
                    evt.value.save_as(str(model_path))
                    design=json.loads(model_path.read_text())
                    assert design["mapping"]["config"]["captureMode"]=="model3d"
                    assert design["mapping"]["config"]["obliquePitchDeg"]==-55
                    page.locator("#projectFile").set_input_files(str(model_path))
                    expect(page.locator("#mappingCaptureMode")).to_have_value("model3d")
                    expect(page.locator("#mappingObliquePitch")).to_have_value("-55")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    page.locator("#mappingCaptureMode").select_option("ortho2d")
                    expect(page.locator("#mappingObliqueField")).to_be_hidden()
                    expect(page.locator("#generateMappingBtn")).to_have_text("영역 맵핑 경로 생성")
                    print(f"PASS {args.engine}: separate 2D/3D capture design, pitch project round-trip and export lock; oblique passes unimplemented",flush=True)
                    page.locator("#mappingCrosshatch").check()
                    expect(page.locator("#mappingPassStatus")).to_contain_text("설계 패스 2개")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    page.locator("#mappingCrosshatch").uncheck()
                    page.locator("#mappingCaptureMode").select_option("model3d")
                    expect(page.locator("#mappingPassFields")).to_be_visible()
                    for count in ["1","2","4"]:
                        page.locator("#mappingObliquePassCount").select_option(count)
                        expect(page.locator("#mappingPassStatus")).to_contain_text(f"설계 패스 {int(count)+1}개")
                    page.locator("#mappingNadirPass").uncheck()
                    expect(page.locator("#mappingPassStatus")).to_contain_text("설계 패스 4개")
                    page.locator("#mappingNadirPass").check()
                    page.locator("#generateMappingBtn").click()
                    expect(page.locator("#mappingStatus")).to_contain_text("3D 설계 기준 경로")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    with page.expect_download(timeout=15000) as evt:
                        page.locator("#saveProjectBtn").click()
                    passes_file=pathlib.Path(tmp)/f"{args.engine}-pass-design.json"
                    evt.value.save_as(str(passes_file))
                    passes=json.loads(passes_file.read_text())["mapping"]
                    assert passes["config"]["obliquePassCount"]==4
                    assert passes["config"]["nadirPass"] is True
                    assert [p["offset"] for p in passes["plan"]["passDesign"]]==[0,90,180,270,0]
                    assert passes["plan"]["passDesign"][-1]["pitch"]==-90
                    previews=passes["plan"]["passPreview"]
                    # Independently calculate selected reference-line statistics from exported geometry.
                    import math
                    def reference_distance(a,b):
                        lat1,lon1=map(math.radians,a)
                        lat2,lon2=map(math.radians,b)
                        h=math.sin((lat2-lat1)/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
                        return 6371000*2*math.asin(math.sqrt(h))
                    expect(page.locator("#passStatsRows tr")).to_have_count(5)
                    expect(page.locator("#passStatsArea")).to_contain_text("선택 패스 5 / 5")
                    config=passes["plan"]["config"]
                    step=config["footprintLengthM"]*(1-config["frontOverlapPct"]/100)
                    all_distance=0
                    all_count=0
                    for p in previews:
                        lengths=[reference_distance(*seg) for seg in p["segments"]]
                        d=sum(lengths)
                        n=sum(max(1,math.ceil(v/step)) for v in lengths)
                        all_distance+=d
                        all_count+=n
                        cells=page.locator(f"#passStatsRows tr[data-pass-id='{p['id']}'] td").all_text_contents()
                        assert int(cells[0])==len(lengths)
                        assert abs(float(cells[1])-d)<=0.051
                        assert abs(float(cells[2])-d/config["speedMps"])<=0.051
                        assert int(cells[3])==n
                    totals=page.locator("#passStatsTotal td").all_text_contents()
                    assert abs(float(totals[1])-all_distance)<=0.051
                    assert int(totals[3])==all_count
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    expect(page.locator("#passStatsRows tr")).to_have_count(1)
                    expect(page.locator("#passStatsArea")).to_contain_text("선택 패스 1 / 5")
                    page.locator("#passPreviewFilter").select_option("all")
                    print(f"PASS {args.engine}: independent reference-line pass statistics and selected totals; not flight duration or photo count",flush=True)
                    # Independently check every connector against the small convex test area.
                    area=passes["area"]
                    def inside(q):
                        signs=[(b[1]-a[1])*(q[0]-a[0])-(b[0]-a[0])*(q[1]-a[1]) for a,b in zip(area,area[1:]+area[:1])]
                        return min(signs)>=-1e-12 or max(signs)<=1e-12
                    for p in previews:
                        conn=p["connection"]
                        assert conn["valid"],conn
                        assert len(conn["connectors"])==len(p["segments"])-1
                        total=sum(reference_distance(a,b) for line in conn["connectors"] for a,b in zip(line,line[1:]))
                        assert abs(total-conn["distanceM"])<0.001
                        for line in conn["connectors"]:
                            assert all(inside(q) for q in line)
                            assert all(inside([(a[0]+b[0])/2,(a[1]+b[1])/2]) for a,b in zip(line,line[1:]))
                    page.locator("#passConnectorToggle").check()
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    expect(page.locator("#map .pass-connector-preview")).to_have_count(len(previews[1]["connection"]["connectors"]))
                    expect(page.locator("#passConnectionStatus")).to_contain_text(f'패스 내부 연결 {previews[1]["connection"]["distanceM"]:.1f} m')
                    page.locator("#passPreviewFilter").select_option("all")
                    expect(page.locator("#map .pass-connector-preview")).to_have_count(sum(len(p["connection"]["connectors"]) for p in previews))
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    print(f"PASS {args.engine}: alternating within-pass review connectors, independent distance and convex boundary checks; flight safety unverified",flush=True)
                    # Independently verify all four transitions, endpoints, and whole-design totals.
                    inter=passes["plan"]["interPassPreview"]
                    assert inter["valid"],inter
                    assert len(inter["transfers"])==len(previews)-1
                    inter_total=0
                    for i,t in enumerate(inter["transfers"]):
                        prev,nxt=previews[i:i+2]
                        assert t["from"]==prev["id"] and t["to"]==nxt["id"]
                        assert t["line"][0]==prev["connection"]["end"]
                        assert t["line"][-1]==nxt["connection"]["start"]
                        assert min(reference_distance(t["line"][0],q) for q in prev["segments"][-1])<0.001
                        assert reference_distance(t["line"][-1],nxt["segments"][0][0])<0.001
                        assert all(inside(q) for q in t["line"])
                        assert all(inside([(a[0]+b[0])/2,(a[1]+b[1])/2]) for a,b in zip(t["line"],t["line"][1:]))
                        d=sum(reference_distance(a,b) for a,b in zip(t["line"],t["line"][1:]))
                        assert abs(d-t["distanceM"])<0.001
                        inter_total+=d
                    assert abs(inter_total-inter["distanceM"])<0.001
                    design_total=all_distance+sum(p["connection"]["distanceM"] for p in previews)+inter_total
                    expect(page.locator("#passTransitionStatus")).to_contain_text(f"전체 설계 경로 {design_total:.1f} m")
                    expect(page.locator("#map .pass-transition-preview")).to_have_count(len(inter["transfers"]))
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    expect(page.locator("#map .pass-transition-preview")).to_have_count(0)
                    expect(page.locator("#passTransitionStatus")).to_contain_text("전체 패스 선택 시")
                    page.locator("#passPreviewFilter").select_option("all")
                    expect(page.locator("#map .pass-transition-preview")).to_have_count(len(inter["transfers"]))
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    print(f"PASS {args.engine}: ordered inter-pass review transfers, independent distance and selected-filter isolation; operational flight unverified",flush=True)
                    expect(page.locator("#passTimeStatus")).to_contain_text("산출 보류")
                    page.locator("#passClimbRate").fill("2")
                    page.locator("#passDescentRate").fill("1")
                    page.locator("#passTurnSeconds").fill("0")
                    expect(page.locator("#passTimeStatus")).to_contain_text(f'상승 {config["altitudeM"]/2:.1f}초')
                    expect(page.locator("#passTimeStatus")).to_contain_text(f'하강 {config["altitudeM"]:.1f}초')
                    expect(page.locator("#passTimeStatus")).to_contain_text("검토용 추정")
                    page.locator("#passTurnSeconds").fill("2")
                    expect(page.locator("#passTimeStatus")).to_contain_text("방향 변경")
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    expect(page.locator("#passTimeStatus")).to_contain_text("전체 패스 선택 시")
                    page.locator("#passPreviewFilter").select_option("all")
                    expect(page.locator("#passTimeStatus")).to_contain_text("검토용 추정")
                    expect(page.locator("#passPhotoStatus")).to_contain_text("산출 보류")
                    page.locator("#passPhotoSpacing").fill("10")
                    page.locator("#passPhotoDwell").fill("1")
                    counts=[sum(math.ceil(reference_distance(*seg)/10)+1 for seg in p["segments"]) for p in previews]
                    expect(page.locator("#passPhotoStatus")).to_contain_text(f"계획 촬영 {sum(counts)}장")
                    expect(page.locator("#passPhotoStatus")).to_contain_text(f"정지 {sum(counts):.1f}초")
                    expect(page.locator("#passBatteryStatus")).to_contain_text("촬영 정지 포함")
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    expect(page.locator("#passPhotoStatus")).to_contain_text(f"계획 촬영 {counts[1]}장")
                    expect(page.locator("#passBatteryStatus")).to_contain_text("전체 패스 선택 시")
                    page.locator("#passPreviewFilter").select_option("all")
                    page.locator("#passPhotoDwell").fill("0")
                    expect(page.locator("#passPhotoStatus")).to_contain_text("정지 0.0초")
                    # Isolated exact production helper: independent 60% threshold including dwell.
                    source=(ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8")
                    helper_lines=[line for line in source.splitlines() if line.startswith(("function distanceMeters(","function calculateReviewPhotoBudget("))]
                    assert len(helper_lines)==2
                    budget=page.evaluate("""src => {
                      const calculate=new Function(src+'\\nreturn calculateReviewPhotoBudget;')();
                      const p=[{id:'a',segments:[[[37,127],[37.0001,127]]]}], c={batteryEnduranceMin:10};
                      return {equal:calculate(p,{valid:true,totalSeconds:357},c,10,1),
                      over:calculate(p,{valid:true,totalSeconds:358},c,10,1),
                      missing:calculate(p,{valid:true,totalSeconds:100},{batteryEnduranceMin:null},10,0),
                      invalid:calculate(p,{valid:true,totalSeconds:100},c,0,0)};
                    }""","\n".join(helper_lines))
                    assert budget["equal"]["count"]==3 and budget["equal"]["totalSeconds"]==360
                    assert budget["equal"]["batteryStatus"]=="within-limit" and budget["equal"]["ratioPct"]==60
                    assert budget["over"]["batteryStatus"]=="over-limit"
                    assert budget["missing"]["batteryStatus"]=="unverified" and not budget["invalid"]["valid"]
                    print(f"PASS {args.engine}: independent planned photo counts, dwell and inclusive 60-percent time-budget threshold; battery consumption unverified",flush=True)
                    # Final independent cross-check of the complete review chain, using the
                    # actual saved pass order and a separate Python spherical/wind calculation.
                    source=(ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8")
                    geometry_source=source[source.index("function localMappingArea("):source.index("function principalAxisBearing(")]
                    time_source=source[source.index("function calculateReviewTime("):source.index("function renderReviewPhotoBudget(")]
                    distance_source=next(line for line in source.splitlines() if line.startswith("function distanceMeters("))
                    legs=[]
                    for i,p in enumerate(previews):
                        if i:
                            legs.append(("transition",inter["transfers"][i-1]["line"]))
                        for j,line in enumerate(p["connection"]["orderedSegments"]):
                            if j:
                                legs.append(("connector",p["connection"]["connectors"][j-1]))
                            legs.append(("reference",line))
                    # The fixture is convex, so the independently expected return is direct.
                    legs.append(("return",[previews[-1]["connection"]["end"],previews[0]["connection"]["start"]]))
                    def initial_bearing(a,b):
                        lat1,lon1=map(math.radians,a)
                        lat2,lon2=map(math.radians,b)
                        return math.atan2(math.sin(lon2-lon1)*math.cos(lat2),math.cos(lat1)*math.sin(lat2)-math.sin(lat1)*math.cos(lat2)*math.cos(lon2-lon1))
                    payload={"passes":previews,"inter":inter,"area":area,"config":config}
                    integrated=page.evaluate("""({src,data}) => {
                      const helpers=new Function(src+'\\nreturn {calculateReviewTime,calculateReviewPhotoBudget};')();
                      const c={...data.config,speedMps:5,altitudeM:50,batteryEnduranceMin:30};
                      const assumptions={climbRate:2,descentRate:1,turnSeconds:2};
                      const evaluate=(wind,from)=>helpers.calculateReviewTime(data.passes,data.inter,data.area,{...c,windSpeedMps:wind,windFromDeg:from},assumptions);
                      const calm=evaluate(0,0),wind=evaluate(2,90);
                      return {calm,wind,blocked:evaluate(50,90),budget:helpers.calculateReviewPhotoBudget(data.passes,wind,c,10,1),blockedBudget:helpers.calculateReviewPhotoBudget(data.passes,evaluate(50,90),c,10,1)};
                    }""",{"src":"\n".join([geometry_source,distance_source,time_source]),"data":payload})
                    for key,wind,from_deg in [("calm",0,0),("wind",2,90)]:
                        expected_seconds={k:0.0 for k in ("reference","connector","transition","return")}
                        expected_meters=expected_seconds.copy()
                        last_heading=None
                        turns=0
                        for kind,line in legs:
                            for a,b in zip(line,line[1:]):
                                d=reference_distance(a,b)
                                if d<1e-6:
                                    continue
                                heading=initial_bearing(a,b)
                                delta=math.radians(from_deg+180)-heading
                                gs=math.sqrt(25-(wind*math.sin(delta))**2)+wind*math.cos(delta)
                                expected_seconds[kind]+=d/gs
                                expected_meters[kind]+=d
                                if last_heading is not None and abs(math.atan2(math.sin(heading-last_heading),math.cos(heading-last_heading)))>math.radians(1):
                                    turns+=1
                                last_heading=heading
                        observed=integrated[key]
                        assert observed["valid"],observed
                        assert observed["turnCount"]==turns
                        for kind in expected_seconds:
                            assert abs(observed["seconds"][kind]-expected_seconds[kind])<.001
                            assert abs(observed["meters"][kind]-expected_meters[kind])<.001
                        assert abs(observed["totalSeconds"]-(sum(expected_seconds.values())+75+2*turns))<.001
                    assert not integrated["blocked"]["valid"]
                    assert integrated["blockedBudget"]["batteryStatus"]=="unverified"
                    assert integrated["blockedBudget"]["totalSeconds"] is None
                    expected_total=integrated["wind"]["totalSeconds"]+sum(counts)
                    assert abs(integrated["budget"]["totalSeconds"]-expected_total)<.001
                    assert abs(integrated["budget"]["ratioPct"]-expected_total/18)<.001
                    assert integrated["budget"]["batteryStatus"]==("within-limit" if expected_total<=1080 else "over-limit")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    print(f"PASS {args.engine}: end-to-end independent multipass geometry, wind, turn, return, photos and time-budget audit; real flight unverified",flush=True)
                    page.locator("#passClimbRate").fill("")
                    expect(page.locator("#passTimeStatus")).to_contain_text("산출 보류")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    print(f"PASS {args.engine}: review time input gates, vertical duration and filter isolation; actual flight unverified",flush=True)
                    assert len(previews)==5
                    assert all(p["segments"] and len(p["segments"])<=400 for p in previews)
                    assert all(len(segment)==2 and all(len(ll)==2 for ll in segment) for p in previews for segment in p["segments"])
                    expect(page.locator("#passPreviewControls")).to_be_visible()
                    assert page.locator("#map .pass-preview-line").count()>0
                    before=page.locator("#wpCount").inner_text()
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    expect(page.locator("#passPreviewNote")).to_contain_text(f"기준선 {len(previews[1]['segments'])}구간")
                    expect(page.locator("#wpCount")).to_have_text(before)
                    page.locator("#passPreviewFilter").select_option("all")
                    page.locator("#mappingObliquePitch").fill("-61")
                    page.locator("#mappingObliquePitch").press("Tab")
                    expect(page.locator("#passPreviewControls")).to_be_hidden()
                    expect(page.locator("#map .pass-preview-line")).to_have_count(0)
                    expect(page.locator("#map .pass-connector-preview")).to_have_count(0)
                    expect(page.locator("#passStatsRows tr")).to_have_count(0)
                    expect(page.locator("#passConnectionStatus")).to_have_text("")
                    expect(page.locator("#passTransitionStatus")).to_have_text("")
                    expect(page.locator("#passTimeStatus")).to_have_text("")
                    expect(page.locator("#passPhotoStatus")).to_have_text("")
                    expect(page.locator("#passBatteryStatus")).to_have_text("")
                    expect(page.locator("#map .pass-transition-preview")).to_have_count(0)
                    page.locator("#passConnectorToggle").evaluate("(node)=>{node.checked=false}")
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    print(f"PASS {args.engine}: clipped pass reference overlays, filter, unchanged WP count and stale clearing; actual oblique coverage unverified",flush=True)
                    # Exercise the exact checked-out polygon helpers on concave and narrow vertex-touch cases.
                    source=(ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8")
                    geometry_source=source[source.index("function localMappingArea("):source.index("function principalAxisBearing(")]
                    concave=page.evaluate("""src => {
                      const run=new Function(src + '\\nreturn {segmentInsidePolygon,shortestInsidePath};')();
                      const poly=coords=>coords.map(([x,y])=>({x,y}));
                      const narrow=poly([[0,0],[100,0],[100,10],[52,10],[52,5],[51,4],[50,5],[50,10],[0,10]]);
                      const tiny=poly([[0,0],[2,0],[2,2],[1.1,2],[1.1,1],[0.9,1],[0.9,2],[0,2]]);
                      const u=poly([[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10]]);
                      const p=(x,y)=>({x,y}),check=(a,b,area)=>run.segmentInsidePolygon(a,b,area);
                      return {narrow:check(p(0,5),p(100,5),narrow),tiny:check(p(.9,1.5),p(1.1,1.5),tiny),
                        tinyPath:run.shortestInsidePath(p(.9,1.5),p(1.1,1.5),tiny),
                        across:check(p(3,8),p(7,8),u),inside:check(p(0,2),p(10,2),u),
                        boundary:check(p(3,3),p(7,3),u),outside:check(p(-.1,2),p(10,2),u),
                        reversed:check(p(7,8),p(3,8),u.slice().reverse()),
                        path:run.shortestInsidePath(p(3,8),p(7,8),u)};
                    }""",geometry_source)
                    assert not concave["narrow"] and not concave["tiny"] and not concave["across"] and not concave["outside"] and not concave["reversed"]
                    assert concave["inside"] and concave["boundary"]
                    for key,lo,hi,depth in [("path",3,7,3),("tinyPath",.9,1.1,1)]:
                        path=concave[key]
                        assert len(path)>=3
                        for a,b in zip(path,path[1:]):
                            for j in range(101):
                                f=j/100
                                x=a["x"]+(b["x"]-a["x"])*f
                                y=a["y"]+(b["y"]-a["y"])*f
                                assert not (lo+1e-8<x<hi-1e-8 and y>depth+1e-8)
                    print(f"PASS {args.engine}: concave boundary intervals, vertex-touch notch, short connector and reversed winding; geometric review only",flush=True)
                    # Independent flat-plane geometry: nadir 90x90 at 50m is 100x100m.
                    # Evaluate the exact pure function from the checked-out source in isolation;
                    # the application's private IIFE must not be exposed for the test.
                    footprint_functions=[line for line in (ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8").splitlines() if line.startswith("function flatCameraFootprint(")]
                    assert len(footprint_functions)==1
                    geometry=page.evaluate("(source) => { const calculate = new Function('return ('+source+')')(); const n=calculate(50,90,90,-90),o=calculate(50,60,40,-60); return {n,o,horizon:calculate(50,60,80,-30),missing:calculate(50,NaN,40,-60)}; }",footprint_functions[0])
                    assert all(abs(abs(v)-50)<1e-7 for p in geometry["n"] for v in p)
                    assert geometry["o"] and min(p[1] for p in geometry["o"])>0
                    assert geometry["horizon"] is None and geometry["missing"] is None
                    page.locator("#mappingFovHorizontal").fill("60")
                    page.locator("#mappingFovVertical").fill("40")
                    page.locator("#mappingFovVertical").press("Tab")
                    page.locator("#generateMappingBtn").click()
                    expect(page.locator("#passPreviewControls")).to_be_visible()
                    page.locator("#passPreviewFilter").select_option("oblique-2")
                    page.locator("#passFootprintToggle").check()
                    expect(page.locator("#passFootprintNote")).to_contain_text("평면 투영 예시 1개")
                    assert page.locator("#map .pass-footprint-sample").count()==1
                    page.locator("#passPreviewFilter").select_option("all")
                    expect(page.locator("#passFootprintNote")).to_contain_text("평면 투영 예시 5개")
                    # Exercise the actual page guard for a horizon-crossing camera view.
                    page.locator("#mappingObliquePitch").fill("-30")
                    page.locator("#mappingFovVertical").fill("80")
                    page.locator("#mappingFovVertical").press("Tab")
                    page.locator("#generateMappingBtn").click()
                    expect(page.locator("#passPreviewControls")).to_be_visible()
                    expect(page.locator("#passFootprintNote")).to_contain_text("평면 투영 1/5개")
                    expect(page.locator("#map .pass-footprint-sample")).to_have_count(1)
                    page.locator("#passFootprintToggle").uncheck()
                    expect(page.locator("#map .pass-footprint-sample")).to_have_count(0)
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    print(f"PASS {args.engine}: flat camera ray projection, horizon rejection, sample visibility and export lock; terrain coverage unverified",flush=True)
                    page.locator("#projectFile").set_input_files(str(passes_file))
                    expect(page.locator("#mappingObliquePassCount")).to_have_value("4")
                    expect(page.locator("#mappingNadirPass")).to_be_checked()
                    expect(page.locator("#exportKmzBtn")).to_be_disabled()
                    page.locator("#mappingCaptureMode").select_option("ortho2d")
                    print(f"PASS {args.engine}: review-only crosshatch/oblique/nadir descriptors and project round-trip; geometry and camera actions unverified",flush=True)
                page.locator("#clearRouteBtn").click()
                page.locator("#clearAreaBtn").click()
                print(f"PASS {args.engine}: {mode} map clicks, {count} vertices, generated route",flush=True)
            context.close()
            # Independently exercise the industrial Pilot 2 file adapter, not the Fly dialect.
            context=browser.new_context(accept_downloads=True,viewport={"width":1440,"height":900})
            context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
            page=context.new_page()
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            expect(page.locator("#profileLoadChip")).to_contain_text("개 등록")
            enterprise={"name":"Pilot2-synthetic-preview","target":{"system":"dji-pilot2","aircraftId":"m3t-pilot2"},"settings":{"routeMode":"straight","takeoffEllipsoidHeightM":100,"rthHeightM":60,"takeoffSecurityHeightM":20},"waypoints":[
                {"id":"a","lat":37.0,"lon":127.0,"type":"TAKEOFF","altitudeM":50,"speedMps":5,"headingDeg":None,"holdSeconds":0,"cameraAction":"none"},
                {"id":"b","lat":37.0001,"lon":127.0001,"type":"WAYPOINT","altitudeM":60,"speedMps":7,"headingDeg":None,"holdSeconds":2,"cameraAction":"takePhoto"}]}
            page.locator("#projectFile").set_input_files({"name":"pilot2.json","mimeType":"application/json","buffer":json.dumps(enterprise).encode()})
            expect(page.locator("#platform")).to_have_value("dji-pilot2")
            expect(page.locator("#aircraft")).to_have_value("m3t-pilot2")
            expect(page.locator("#connectionBox")).to_be_hidden()
            expect(page.locator("#fcHardwareField")).to_be_hidden()
            ns={"k":"http://www.opengis.net/kml/2.2","w":"http://www.dji.com/wpmz/1.0.2"}
            for model,drone,sub,payload,lens,option in [
                ("m3t-pilot2",77,1,67,"wide,ir",None),
                ("m3e-pilot2",77,0,66,"wide",None),
                ("m3m-pilot2",77,2,68,"visible,narrow_band",None),
                ("m350-pilot2",89,0,43,"wide,ir","h20t")]:
                page.locator("#aircraft").select_option(model)
                if option:
                    page.locator("#payloadProfile").select_option(option)
                    expect(page.locator("#payloadProfile")).to_have_value(option)
                expect(page.locator("#exportKmzBtn")).to_be_enabled()
                with page.expect_download(timeout=15000) as event:
                    page.locator("#exportKmzBtn").click()
                dest=pathlib.Path(tmp)/f"{args.engine}-{model}.kmz"
                event.value.save_as(str(dest))
                with zipfile.ZipFile(dest) as z:
                    assert z.testzip() is None
                    assert set(z.namelist())=={"wpmz/template.kml","wpmz/waylines.wpml"}
                    template=ET.fromstring(z.read("wpmz/template.kml"))
                    waylines=ET.fromstring(z.read("wpmz/waylines.wpml"))
                for root in (template,waylines):
                    assert root.findtext(".//w:droneEnumValue",namespaces=ns)==str(drone)
                    assert root.findtext(".//w:droneSubEnumValue",namespaces=ns)==str(sub)
                    assert root.findtext(".//w:payloadEnumValue",namespaces=ns)==str(payload)
                    assert len(root.findall(".//k:Placemark",ns))==2
                assert template.findtext(".//w:imageFormat",namespaces=ns)==lens
                assert [float(p.findtext("w:ellipsoidHeight",namespaces=ns)) for p in template.findall(".//k:Placemark",ns)]==[150,160]
                assert [float(p.findtext("w:executeHeight",namespaces=ns)) for p in waylines.findall(".//k:Placemark",ns)]==[50,60]
                assert waylines.findtext(".//w:executeHeightMode",namespaces=ns)=="relativeToStartPoint"
                assert waylines.findtext(".//w:payloadLensIndex",namespaces=ns)==lens
                assert [a.text for a in waylines.findall(".//w:actionActuatorFunc",ns)]==["hover","takePhoto"]
                print(f"PASS {args.engine}: Pilot 2 {model} actual archive; configured enum, payload, lenses, heights and CRC",flush=True)
            page.locator("#aircraft").select_option("matrice-4t-pilot2")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            print(f"PASS {args.engine}: unverified industrial adapter blocked",flush=True)
            page.on("dialog",lambda dialog: dialog.accept())
            survey=json.loads(json.dumps(PROJECT))
            survey["target"]={"system":"dji-pilot2","aircraftId":"m350-pilot2","payloadOptionId":"h20t","payloadPositionIndex":0}
            page.locator("#projectFile").set_input_files({"name":"enterprise-survey.json","mimeType":"application/json","buffer":json.dumps(survey).encode()})
            expect(page.locator("#aircraft")).to_have_value("m350-pilot2")
            expect(page.locator("#payloadProfile")).to_have_value("h20t")
            page.locator("#generateMappingBtn").click()
            expect(page.locator("#mappingStatus")).to_contain_text("배터리 60% 한도 내")
            expect(page.locator("#exportKmzBtn")).to_be_enabled()
            page.locator("#payloadProfile").select_option("h20")
            expect(page.locator("#mappingStatus")).to_contain_text("경로 재생성 필요")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#generateMappingBtn").click()
            expect(page.locator("#exportKmzBtn")).to_be_enabled()
            page.locator("#payloadPositionIndex").select_option("1")
            expect(page.locator("#mappingStatus")).to_contain_text("경로 재생성 필요")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#generateMappingBtn").click()
            expect(page.locator("#exportKmzBtn")).to_be_enabled()
            page.locator("#mappingEndurance").fill("1")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#generateMappingBtn").click()
            expect(page.locator("#mappingStatus")).to_contain_text("배터리 60% 한도 초과")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            print(f"PASS {args.engine}: enterprise payload identity, mounting position and battery invalidation",flush=True)
            # Round-trip a real saved project, then reject corrupt/mismatched imports
            # without changing the current route or target.
            with page.expect_download(timeout=15000) as event:
                page.locator("#saveProjectBtn").click()
            saved_file=pathlib.Path(tmp)/f"{args.engine}-roundtrip.tsdmission.json"
            event.value.save_as(str(saved_file))
            saved=json.loads(saved_file.read_text())
            assert saved["target"]["aircraftId"]=="m350-pilot2"
            assert saved["target"]["payloadOptionId"]=="h20"
            assert saved["target"]["payloadPositionIndex"]==1
            assert saved["mapping"]["config"]["batteryEnduranceMin"]==1
            page.locator("#systemFamily").select_option("mavlink")
            page.locator("#projectFile").set_input_files(str(saved_file))
            expect(page.locator("#platform")).to_have_value("dji-pilot2")
            expect(page.locator("#aircraft")).to_have_value("m350-pilot2")
            expect(page.locator("#payloadProfile")).to_have_value("h20")
            expect(page.locator("#payloadPositionIndex")).to_have_value("1")
            expect(page.locator("#mappingEndurance")).to_have_value("1")
            expect(page.locator("#mappingStatus")).to_contain_text("경로 재생성 필요")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            current_count=page.locator("#wpCount").inner_text()
            current_name=page.locator("#missionName").input_value()
            for bad in (
                {**saved,"name":"INVALID TARGET","target":{**saved["target"],"aircraftId":"air-3"}},
                {**saved,"name":"INVALID COORD","waypoints":[{**saved["waypoints"][0],"lat":None}]},
                {**saved,"name":"INVALID ACTION","waypoints":[{**saved["waypoints"][0],"cameraAction":"unknown"}]}
            ):
                page.locator("#projectFile").set_input_files({"name":"invalid.json","mimeType":"application/json","buffer":json.dumps(bad).encode()})
                expect(page.locator("#exportStatus")).to_contain_text("프로젝트 불러오기 실패")
                expect(page.locator("#aircraft")).to_have_value("m350-pilot2")
                expect(page.locator("#missionName")).to_have_value(current_name)
                expect(page.locator("#wpCount")).to_have_text(current_count)
            print(f"PASS {args.engine}: real project save/restore, stale lock, invalid imports preserve active mission",flush=True)
            context.close()
            # Controlled tile fixtures: never imply actual external map coverage.
            # Construct a valid RGB PNG with independently generated chunk CRCs.
            # The previous static PNG was rejected by Firefox's image decoder.
            import struct
            import zlib
            def png_chunk(kind,data):
                return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data)&0xffffffff)
            pixel=(b"\x89PNG\r\n\x1a\n"+png_chunk(b"IHDR",struct.pack(">IIBBBBB",1,1,8,2,0,0,0))
                   +png_chunk(b"IDAT",zlib.compress(b"\x00\xc5\xe2\xfa"))+png_chunk(b"IEND",b""))
            context=browser.new_context(viewport={"width":1000,"height":720})
            tile_fixture={"mixed":False,"requests":0,"block_3d":False}
            def tiles(route):
                url=route.request.url
                if tile_fixture["block_3d"] and url==origin+"/assets/maplibre-5.6.2/maplibre-gl-csp.js":
                    route.abort()
                elif url.startswith(origin+"/"):
                    route.continue_()
                elif "tile.openstreetmap.org/" in url:
                    tile_fixture["requests"]+=1
                    if tile_fixture["mixed"] and tile_fixture["requests"]%2==0:
                        route.abort()
                    else:
                        route.fulfill(status=200,content_type="image/png",body=pixel,headers={"Cache-Control":"no-store"})
                else:
                    route.abort()
            context.route("**/*",tiles)
            page=context.new_page()
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            expect(page.locator("#mapStatus")).to_contain_text("일반지도 · 타일 수신 완료",timeout=15000)
            expect(page.locator("#mapStatus")).to_have_attribute("data-failed","0")
            page.locator("#mapSatelliteBtn").click()
            expect(page.locator("#mapStatus")).to_contain_text("위성지도 · 지도 타일 수신 실패",timeout=15000)
            expect(page.locator("#mapStatus")).to_have_attribute("data-error","true")
            page.locator("#mapStandardBtn").click()
            expect(page.locator("#mapStatus")).to_contain_text("일반지도 · 타일 수신 완료",timeout=15000)
            expect(page.locator("#mapStatus")).to_have_attribute("data-error","false")
            # A new isolated browser context guarantees that no decoded tiles from
            # the previous successful case can satisfy the mixed-failure requests.
            context.close()
            tile_fixture["mixed"]=True
            tile_fixture["requests"]=0
            context=browser.new_context(viewport={"width":1000,"height":720})
            context.route("**/*",tiles)
            page=context.new_page()
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            expect(page.locator("#mapStatus")).to_contain_text("일반지도 · 일부 타일 수신 실패",timeout=15000)
            expect(page.locator("#mapStatus")).to_have_attribute("data-error","true")
            assert int(page.locator("#mapStatus").get_attribute("data-received"))>0
            assert int(page.locator("#mapStatus").get_attribute("data-failed"))>0
            tile_fixture["mixed"]=False
            # A different map zoom requests new URLs rather than cached images.
            page.locator("#map .leaflet-control-zoom-in").click()
            expect(page.locator("#mapStatus")).to_contain_text("일반지도 · 타일 수신 완료",timeout=15000)
            expect(page.locator("#mapStatus")).to_have_attribute("data-error","false")
            print(f"PASS {args.engine}: synthetic map tile success/failure/partial/recovery diagnostic; public map coverage unverified",flush=True)
            # Block the actual pinned same-origin engine asset: failure must preserve the 2D mission.
            tile_fixture["block_3d"]=True
            before_count=page.locator("#wpCount").inner_text()
            page.locator("#map3dBtn").click()
            expect(page.locator("#exportStatus")).to_contain_text("3D 지형 오류",timeout=15000)
            expect(page.locator("#map")).to_be_visible()
            expect(page.locator("#terrainView")).to_be_hidden()
            expect(page.locator("#map3dBtn")).to_have_attribute("aria-pressed","false")
            expect(page.locator("#map3dBtn")).to_be_enabled()
            expect(page.locator("#wpCount")).to_have_text(before_count)
            page.locator("#mapStandardBtn").click()
            expect(page.locator("#mapStatus")).to_contain_text("일반지도 · 타일 수신 완료",timeout=15000)
            print(f"PASS {args.engine}: blocked 3D dependency preserves 2D mission; live terrain unverified",flush=True)
            context.close()
            # Test adapter state only; this is intentionally NOT a WebGL rendering test.
            context=browser.new_context(viewport={"width":1440,"height":900})
            context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
            adapter_script="""window.maplibregl={
              setWorkerUrl(url){if(!url.endsWith("/assets/maplibre-5.6.2/maplibre-gl-csp-worker.js"))throw Error("unexpected worker URL");window.__terrainWorkerUrl=url},
              NavigationControl:class {},
              MercatorCoordinate:{fromLngLat(ll,h){return {x:ll[0]/360,y:ll[1]/360,z:h/40000000}}},
              LngLatBounds:class {constructor(){this.coords=[]}extend(c){this.coords.push(c);return this}},
              Map:class {
                constructor(o){this.options=o;this.center={lng:o.center[0],lat:o.center[1]};this.zoom=o.zoom;this.sources={};this.events={};window.__terrainTest=this}
                addControl(){} setTerrain(){} addLayer(l){if(l.type==='custom')this.flightLayer=l} resize(){} triggerRepaint(){}
                on(name,a,b){const fn=b||a;this.events[name+(b?':'+a:'')]=fn;if(name==='load')setTimeout(fn,0);return this}
                addSource(id,o){this.sources[id]={data:o.data,setData(d){this.data=d}}}
                getSource(id){return this.sources[id]} getCenter(){return this.center} getZoom(){return this.zoom}
                jumpTo(o){this.lastJump=o;this.jumpCount=(this.jumpCount||0)+1;if(o.center)this.center={lng:o.center[0],lat:o.center[1]};if(o.zoom!==undefined)this.zoom=o.zoom}
                calculateCameraOptionsFromCameraLngLatAltRotation(ll,alt,bearing,pitch,roll){this.lastCamera={ll,alt,bearing,pitch,roll};return {center:ll,zoom:16,bearing,pitch,roll}}
                fitBounds(b){this.lastBounds=b.coords} queryTerrainElevation(){return null} remove(){}
              }
            };"""
            context.route(origin+"/assets/maplibre-5.6.2/maplibre-gl-csp.js",lambda route: route.fulfill(status=200,body=adapter_script,content_type="application/javascript"))
            page=context.new_page()
            page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
            page.locator("#systemFamily").select_option("dji")
            page.locator("#platform").select_option("dji-fly")
            page.locator("#aircraft").select_option("air-3")
            page.locator("#missionType").select_option("waypoint")
            for x,y in [(0.42,0.43),(0.58,0.57)]:
                page.locator("#addWaypointBtn").click()
                box=page.locator("#map").bounding_box()
                page.locator("#map").click(position={"x":int(box["width"]*x),"y":int(box["height"]*y)})
            page.locator("#map3dBtn").click()
            expect(page.locator("#terrainView")).to_be_visible()
            expect(page.locator("#map")).to_be_hidden()
            page.wait_for_function("window.__terrainTest?.sources?.mission?.data?.features?.length===3")
            assert page.evaluate("window.__terrainWorkerUrl")==origin+"/assets/maplibre-5.6.2/maplibre-gl-csp-worker.js"
            assert page.evaluate("window.__terrainTest.options.zoom")==6
            page.evaluate("""() => {const m=window.__terrainTest;const wp=m.sources.mission.data.features.find(f=>f.properties.sequence===1);m.events['click:mission-wp']({features:[wp]})}""")
            expect(page.locator("#selectedTag")).to_have_text("WP1")
            assert page.evaluate("window.__terrainTest.sources.mission.data.features.find(f=>f.properties.sequence===1).properties.selected") is True
            page.locator("#fitRouteBtn").click()
            assert page.evaluate("window.__terrainTest.lastBounds.length")==2
            page.evaluate("window.__terrainTest.jumpTo({center:[127.1,37.2],zoom:11})")
            page.locator("#map3dBtn").click()
            expect(page.locator("#map")).to_be_visible()
            page.locator("#map3dBtn").click()
            page.wait_for_function("window.__terrainTest?.sources?.mission")
            assert page.evaluate("Math.abs(window.__terrainTest.options.center[0]-127.1)<0.0001")
            assert page.evaluate("Math.abs(window.__terrainTest.options.center[1]-37.2)<0.0001")
            assert page.evaluate("window.__terrainTest.options.zoom")==11
            expect(page.locator("#wpCount")).to_have_text("2 / 200")
            print(f"PASS {args.engine}: synthetic 3D adapter camera/selection/route synchronization; WebGL unverified",flush=True)
            # Use the same independently generated 100 m DEM fixture in both map modes.
            dem_requests=[]
            def hover_tile(route):
                dem_requests.append(route.request.url)
                route.fulfill(status=200,content_type="image/png",body=dem_png,headers={"Access-Control-Allow-Origin":"*"})
            context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",hover_tile)
            page.evaluate("window.__terrainTest.events.mousemove({lngLat:{lat:37.2,lng:127.1}})")
            expect(page.locator("#terrainReadout")).to_contain_text("지형 표고 100.0 m",timeout=15000)
            page.evaluate("window.__terrainTest.events.mousemove({lngLat:{lat:37.200001,lng:127.100001}})")
            expect(page.locator("#terrainReadout")).to_contain_text("지형 표고 100.0 m",timeout=15000)
            assert len(dem_requests)==1
            page.evaluate("window.__terrainTest.events.mouseout()")
            expect(page.locator("#terrainReadout")).to_have_text("지형 표고 · 지도 위에서 확인")
            page.locator("#map3dBtn").click()
            for btn in ["#mapStandardBtn","#mapSatelliteBtn"]:
                page.locator(btn).click()
                box=page.locator("#map").bounding_box()
                page.mouse.move(box["x"]+box["width"]*.55,box["y"]+box["height"]*.55)
                expect(page.locator("#mapElevationReadout")).to_contain_text("지형 표고 100.0 m",timeout=15000)
                page.locator("#map3dBtn").hover()
                expect(page.locator("#mapElevationReadout")).to_have_text("지형 표고 · 지도 위에서 확인")
            page.locator("#map3dBtn").click()
            page.wait_for_function("window.__terrainTest?.sources?.mission")
            context.unroute("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",hover_tile)
            page.evaluate("window.__terrainTest.events.mousemove({lngLat:{lat:40.0,lng:125.0}})")
            expect(page.locator("#terrainReadout")).to_contain_text("지형 표고 미수신",timeout=15000)
            page.evaluate("window.__terrainTest.events.mouseout()")
            expect(page.locator("#terrainReadout")).to_have_text("지형 표고 · 지도 위에서 확인")
            print(f"PASS {args.engine}: synthetic cursor DEM in standard/satellite/3D adapter, cache and missing-data handling; public DEM unverified",flush=True)
            # Plan playback must never modify route data or imply actual flight.
            page.locator("#simulationBtn").click()
            expect(page.locator("#simulationPanel")).to_be_visible()
            expect(page.locator("#simulationStatus")).to_contain_text("ATL 50.0 m")
            expect(page.locator("#simulationPlay")).to_be_enabled()
            page.locator("#simulationCameraMode").select_option("follow")
            expect(page.locator("#simulationCameraStatus")).to_contain_text("경로 추적")
            assert page.evaluate("window.__terrainTest.lastJump.pitch")==55
            page.locator("#simulationCameraMode").select_option("first")
            expect(page.locator("#simulationCameraStatus")).to_contain_text("DEM 고도 프로필 필요")
            # Use known 100 m DEM fixture and the actual elevation profile UI.
            context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",hover_tile)
            page.locator("#elevationProfileBtn").click()
            expect(page.locator("#elevationStatus")).to_contain_text("최소 계획 지면 이격",timeout=20000)
            expect(page.locator("#simulationCameraStatus")).to_contain_text("카메라 높이 150.0 m")
            for datum in ["ATL","AGL","AMSL"]:
                page.locator("#elevationProfileMode").select_option(datum)
                assert page.evaluate("window.__terrainTest.lastCamera.alt")==150
            assert page.evaluate("window.__terrainTest.lastCamera.alt")==150
            assert page.evaluate("window.__terrainTest.lastCamera.pitch")==70
            # Exercise the actual custom-layer lifecycle using a recording GL adapter.
            # This checks calls, buffer coordinates and error isolation, not GPU pixels.
            calls=page.evaluate("""() => {
              const layer=window.__terrainTest.flightLayer, log={draws:[],uploads:0,deleted:0};
              const gl={VERTEX_SHADER:1,FRAGMENT_SHADER:2,COMPILE_STATUS:3,LINK_STATUS:4,ARRAY_BUFFER:5,STATIC_DRAW:6,FLOAT:7,LINES:8,VERTEX_ARRAY_BINDING:9,ARRAY_BUFFER_BINDING:10,CURRENT_PROGRAM:11,
                createVertexArray:()=>({}),deleteVertexArray(){log.deleted++},bindVertexArray(){},getParameter:()=>null,
                createShader:()=>({}),shaderSource(){},compileShader(){},getShaderParameter:()=>true,deleteShader(){log.deleted++},
                createProgram:()=>({}),attachShader(){},linkProgram(){},getProgramParameter:()=>true,deleteProgram(){log.deleted++},
                createBuffer:()=>({}),deleteBuffer(){log.deleted++},getAttribLocation:()=>0,getUniformLocation:(_,v)=>v,
                bindBuffer(){},bufferData(_,v){log.uploads++;log.vertices=Array.from(v)},useProgram(){},enableVertexAttribArray(){},
                vertexAttribPointer(){},uniformMatrix4fv(){},uniform4f(_, ...rgba){log.rgba=rgba},
                drawArrays(mode,start,count){log.draws.push({mode,start,count,rgba:log.rgba})},disableVertexAttribArray(){}};
              window.__flightTest={layer,gl,log,projection:{defaultProjectionData:{mainMatrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}}};
              layer.onAdd(null,gl);layer.render(gl,{});log.noProjectionDraws=log.draws.length;
              layer.render(gl,window.__flightTest.projection);return log;
            }""")
            assert calls["noProjectionDraws"]==0 and calls["uploads"]==1
            assert len(calls["draws"])==3 and all(d["mode"]==8 and d["count"]%2==0 for d in calls["draws"])
            assert any(abs(z)>0 for z in calls["vertices"][2::3])
            expect(page.locator("#terrainNotice")).to_contain_text("렌더 호출 완료")
            page.locator('#elevationPlot [data-profile-wp="1"]').click()
            page.evaluate("()=>{const t=window.__flightTest;t.layer.render(t.gl,t.projection)}")
            assert page.evaluate("window.__flightTest.log.uploads")==2
            page.locator('#elevationPlot [data-profile-wp="0"]').click()
            page.evaluate("()=>{const t=window.__flightTest;t.layer.render(t.gl,t.projection)}")
            assert page.evaluate("window.__flightTest.log.uploads")==3
            expect(page.locator("#simulationCameraMode")).to_have_value("first")
            print(f"PASS {args.engine}: actual elevated custom layer calls, projection guard, selected WP buffer refresh; recording GL only",flush=True)
            # Actual browser WebGL2 offscreen pixels: same production layer, synthetic projection.
            # This is not a live MapLibre terrain or a physical GPU test.
            if args.engine=="chromium":
                real_gl=page.evaluate("""() => {
                  const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;
                  const gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false});
                  if(!gl)return {available:false};
                  const layer=window.__terrainTest.flightLayer;
                  // The previous recording adapter owns this layer's handles, so create a fresh
                  // instance by using the exact production factory in the page lexical scope.
                  const factory=window.__flightRealFactory;
                  return {available:true,hasFactory:typeof factory==='function'};
                }""")
                assert real_gl["available"], "Chromium software WebGL2 context unavailable"
                # Extract the unchanged production factory and geometry helper; inject only
                # synthetic inputs to avoid altering the active map or mission.
                src=(ROOT/"tsd-universal-mission-planner.html").read_text(encoding="utf-8")
                geom=src[src.index("function elevatedReviewGeometry("):src.index("function updateElevatedReviewNotice(")]
                # The production layer now also resolves the camera frustum. Include its
                # exact dependencies, and explicitly select the camera-inactive fixture.
                # Keep the existing pixel, danger-line and GL-state assertions unchanged.
                optics=src[src.index("function sightRay("):src.index("async function traceTerrainSightRay(")]
                factory=optics+src[src.index("function cameraFrustumLines("):src.index("let simulation=null")]
                result=page.evaluate("""({geom,factory})=>{
                  const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;
                  const gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false});
                  const run=new Function('gl',geom+factory+`
                    let elevationData=[{lat:-.5,lon:-.6,amsl:.5,ground:-.4,agl:.9,wp:0},{lat:.5,lon:.6,amsl:.5,ground:.7,agl:-.2,wp:1}];
                    let points=[{id:'a'},{id:'b'}],selectedId='a',elevationKey='valid',terrainFailed=false,elevatedRenderState='waiting';
                    const routeElevationKey=()=> 'valid',updateElevatedReviewNotice=()=>{};
                    const virtualCameraActive=false,activeTerrainSight=()=>null;
                    const lib={MercatorCoordinate:{fromLngLat(ll,h){return {x:ll[0],y:h,z:ll[1]};}}};
                    const layer=elevatedMissionLayer(lib);
                    const vao=gl.createVertexArray(),buffer=gl.createBuffer();
                    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
                    layer.onAdd(null,gl);
                    gl.viewport(0,0,128,128);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
                    layer.render(gl,{defaultProjectionData:{mainMatrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}});
                    const restored=gl.getParameter(gl.VERTEX_ARRAY_BINDING)===vao&&gl.getParameter(gl.ARRAY_BUFFER_BINDING)===buffer&&gl.getParameter(gl.CURRENT_PROGRAM)===null;
                    const px=new Uint8Array(128*128*4);gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,px);
                    let colored=0,red=0;for(let i=0;i<px.length;i+=4){if(px[i]||px[i+1]||px[i+2])colored++;if(px[i]>200&&px[i+1]<80&&px[i+2]<80)red++;}
                    const error=gl.getError(),state=elevatedRenderState;
                    layer.onRemove(null,gl);gl.deleteVertexArray(vao);gl.deleteBuffer(buffer);
                    return {colored,red,restored,error,state};
                  `);
                  return run(gl);
                }""",{"geom":geom,"factory":factory})
                assert result["colored"]>0 and result["red"]>0 and result["restored"] and result["error"]==0 and result["state"]=="drawn",result
                print(f"PASS {args.engine}: production custom-layer shader and offscreen WebGL2 pixel readback; synthetic projection, not live terrain",flush=True)
            page.locator("#simulationSeek").evaluate("(node)=>{node.value=Number(node.max)/2;node.dispatchEvent(new Event('input'))}")
            assert page.evaluate("window.__terrainTest.lastCamera.ll.join(',')===window.__terrainTest.sources.simulation.data.features[0].geometry.coordinates.join(',')")
            page.locator("#simulationCameraMode").select_option("free")
            page.locator('#elevationPlot [data-profile-wp="1"]').click()
            assert page.evaluate("window.__terrainTest.lastJump.center.join(',')===window.__terrainTest.sources.mission.data.features.find(f=>f.properties.sequence===2).geometry.coordinates.join(',')")
            page.locator('#elevationPlot [data-profile-wp="0"]').click()
            page.locator("#simulationCameraMode").select_option("first")
            print(f"PASS {args.engine}: profile selection preserves active camera and focuses waypoint only in free mode",flush=True)
            page.evaluate("window.__terrainTest.calculateCameraOptionsFromCameraLngLatAltRotation=undefined")
            page.locator("#simulationCameraMode").select_option("follow")
            page.locator("#simulationCameraMode").select_option("first")
            expect(page.locator("#simulationCameraStatus")).to_contain_text("API 미지원")
            page.evaluate("delete window.__terrainTest.calculateCameraOptionsFromCameraLngLatAltRotation")
            # A nonpositive clearance sample must not be treated as a valid first-person camera.
            page.locator("#pointAltitude").fill("0")
            page.locator("#pointAltitude").press("Tab")
            expect(page.locator("#simulationCameraMode")).to_have_value("free")
            page.locator("#simulationReset").click()
            page.locator("#simulationCameraMode").select_option("first")
            expect(page.locator("#simulationCameraStatus")).to_contain_text("지면 이하 계획 고도")
            expect(page.locator("#elevationStatus")).to_contain_text("기존 DEM으로 고도 자동 갱신")
            expect(page.locator("#elevationStatus")).to_contain_text("최소 계획 지면 이격 0.0 m",timeout=20000)
            expect(page.locator("#elevationStatus")).to_contain_text("경고: 지면 이하 계획 고도 포함")
            red=page.evaluate("""()=>{const t=window.__flightTest;t.log.draws=[];t.layer.render(t.gl,t.projection);return t.log.draws.some(d=>d.rgba[0]===1&&d.rgba[1]===.15)}""")
            assert red
            expect(page.locator("#simulationCameraStatus")).to_contain_text("지면 이하 계획 고도")
            page.locator("#pointAltitude").fill("50")
            page.locator("#pointAltitude").press("Tab")
            page.locator("#simulationReset").click()
            page.locator("#simulationCameraMode").select_option("first")
            page.locator("#elevationRefreshBtn").click()
            expect(page.locator("#simulationCameraStatus")).to_contain_text("카메라 높이 150.0 m",timeout=20000)
            expect(page.locator("#wpCount")).to_have_text("2 / 200")
            print(f"PASS {args.engine}: first-person seek, unsupported API rejection, nonpositive DEM clearance guard and recovery; synthetic terrain only",flush=True)
            page.evaluate("""()=>{const t=window.__flightTest;t.gl.drawArrays=()=>{throw Error('synthetic GL failure')};t.layer.render(t.gl,t.projection)}""")
            expect(page.locator("#terrainNotice")).to_contain_text("공중 경로 렌더링 실패")
            expect(page.locator("#terrainView")).to_be_visible()
            expect(page.locator("#elevationPlot polyline")).to_have_count(2)
            page.evaluate("()=>{const t=window.__flightTest;t.layer.onRemove(null,t.gl)}")
            assert page.evaluate("window.__flightTest.log.deleted")>=4
            print(f"PASS {args.engine}: elevated render failure isolation and GPU resource release calls; no live GPU verification",flush=True)
            page.locator("#elevationCloseBtn").click()
            context.unroute("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",hover_tile)
            page.locator("#simulationCameraMode").select_option("free")
            assert page.evaluate("window.__terrainTest.lastJump") is not None
            free_jumps=page.evaluate("window.__terrainTest.jumpCount")
            page.locator("#simulationSeek").evaluate("(node)=>{node.value=Number(node.max)/3;node.dispatchEvent(new Event('input'))}")
            assert page.evaluate("window.__terrainTest.jumpCount")==free_jumps
            page.locator("#simulationReset").click()
            expect(page.locator("#simulationCameraMode")).to_have_value("free")
            print(f"PASS {args.engine}: free/follow/DEM-gated planned first-person camera adapter, altitude and free-camera isolation; live WebGL unverified",flush=True)
            page.locator("#simulationCameraMode").select_option("follow")
            page.locator("#simulationSeek").evaluate("(node)=>{node.value=Number(node.max)/4;node.dispatchEvent(new Event('input'))}")
            assert page.evaluate("window.__terrainTest.lastJump.center.join(',')===window.__terrainTest.sources.simulation.data.features[0].geometry.coordinates.join(',')")
            page.locator("#simulationRate").select_option("10")
            camera_jumps=page.evaluate("window.__terrainTest.jumpCount")
            page.locator("#simulationPlay").click()
            page.wait_for_function("(n)=>window.__terrainTest.jumpCount>n",arg=camera_jumps,timeout=5000)
            page.locator("#simulationPause").click()
            paused_jumps=page.evaluate("window.__terrainTest.jumpCount")
            page.wait_for_timeout(250)
            assert page.evaluate("window.__terrainTest.jumpCount")==paused_jumps
            for gesture in ["dragstart","zoomstart","rotatestart","pitchstart"]:
                page.locator("#simulationCameraMode").select_option("follow")
                page.evaluate("(event)=>window.__terrainTest.events[event]({originalEvent:{type:event}})",gesture)
                expect(page.locator("#simulationCameraMode")).to_have_value("free")
            page.locator("#simulationReset").click()
            print(f"PASS {args.engine}: follow camera seek/play/pause and manual gesture release; synthetic adapter only",flush=True)
            page.wait_for_function("window.__terrainTest.sources.simulation.data.features.length===1")
            start=page.evaluate("window.__terrainTest.sources.simulation.data.features[0].geometry.coordinates")
            total=float(page.locator("#simulationSeek").get_attribute("max"))
            assert total>0
            page.locator("#simulationSeek").evaluate("(node,t)=>{node.value=t;node.dispatchEvent(new Event('input'))}",total/2)
            middle=page.evaluate("window.__terrainTest.sources.simulation.data.features[0].geometry.coordinates")
            assert middle!=start
            page.locator("#simulationRate").select_option("10")
            page.locator("#simulationPlay").click()
            page.wait_for_function("(t)=>Number(document.querySelector('#simulationSeek').value)>t",arg=total/2,timeout=5000)
            page.locator("#simulationPause").click()
            paused=page.locator("#simulationSeek").input_value()
            page.wait_for_timeout(250)
            assert page.locator("#simulationSeek").input_value()==paused
            page.locator("#simulationReset").click()
            expect(page.locator("#simulationSeek")).to_have_value("0")
            page.locator("#simulationCameraMode").select_option("follow")
            page.locator("#pointAltitude").fill("60")
            page.locator("#pointAltitude").press("Tab")
            expect(page.locator("#simulationStatus")).to_contain_text("경로 변경")
            expect(page.locator("#simulationPlay")).to_be_disabled()
            expect(page.locator("#simulationCameraMode")).to_have_value("free")
            assert page.evaluate("window.__terrainTest.sources.simulation.data.features.length")==0
            page.locator("#simulationClose").click()
            expect(page.locator("#simulationPanel")).to_be_hidden()
            expect(page.locator("#wpCount")).to_have_text("2 / 200")
            print(f"PASS {args.engine}: plan playback seek/rate/pause/reset and stale-route isolation; actual flight and 3D altitude marker unverified",flush=True)
            page.locator("#map3dBtn").click()
            page.locator("#missionType").select_option("grid")
            page.locator("#gsdCamera").select_option("air3-wide48")
            expect(page.locator("#gsdImageWidth")).to_have_value("8064")
            expect(page.locator("#gsdImageHeight")).to_have_value("6048")
            page.locator("#mappingAglAltitude").fill("80")
            page.locator("#mappingAglAltitude").press("Tab")
            expect(page.locator("#gsdStatus")).to_contain_text("AGL 80.00 m")
            first_gsd=float(page.locator("#gsdTarget").input_value())
            page.locator("#gsdTarget").fill(str(first_gsd/2))
            page.locator("#gsdTarget").press("Tab")
            assert abs(float(page.locator("#mappingAglAltitude").input_value())-40)<0.01
            page.locator("#mappingFootprintWidth").fill("100")
            page.locator("#mappingFootprintWidth").press("Tab")
            assert abs(float(page.locator("#gsdTarget").input_value())-10000/8064)<0.001
            expect(page.locator("#mappingAltitude")).to_have_value("50")
            page.locator("#gsdTarget").fill("0")
            page.locator("#gsdTarget").press("Tab")
            expect(page.locator("#gsdStatus")).to_contain_text("계산 중단")
            page.locator("#aircraft").select_option("air-3s")
            expect(page.locator("#gsdImageWidth")).to_have_value("")
            expect(page.locator("#gsdTarget")).to_have_value("")
            print(f"PASS {args.engine}: bidirectional GSD/AGL/footprint, model switch and unchanged ATL; optics calibration unverified",flush=True)
            # Exercise the existing application against the synthetic 3D adapter with a compact survey.
            design=json.loads(json.dumps(PROJECT))
            design["mapping"]["missionType"]="grid"
            design["mapping"]["config"].update({"captureMode":"model3d","obliquePitchDeg":-60,"obliquePassCount":4,"nadirPass":True,"fovHorizontalDeg":60,"fovVerticalDeg":40})
            page.locator("#projectFile").set_input_files({"name":"pass-adapter.json","mimeType":"application/json","buffer":json.dumps(design).encode()})
            expect(page.locator("#mappingCaptureMode")).to_have_value("model3d")
            page.locator("#generateMappingBtn").click()
            expect(page.locator("#passPreviewControls")).to_be_visible()
            page.locator("#passFootprintToggle").check()
            expect(page.locator("#passFootprintNote")).to_contain_text("평면 투영 예시 5개")
            page.locator("#passPreviewFilter").select_option("oblique-2")
            expect(page.locator("#map .pass-footprint-sample")).to_have_count(1)
            route_count=page.locator("#wpCount").inner_text()
            page.locator("#map3dBtn").click()
            page.wait_for_function("window.__terrainTest?.sources?.mission?.data?.features?.some(f=>f.properties.kind==='pass-footprint')")
            data=page.evaluate("window.__terrainTest.sources.mission.data.features")
            assert len([f for f in data if f["properties"]["kind"]=="pass-footprint"])==1
            assert {f["properties"]["passId"] for f in data if f["properties"]["kind"] in ("pass-footprint","pass-preview")}=={"oblique-2"}
            page.locator("#passPreviewFilter").select_option("all")
            data=page.evaluate("window.__terrainTest.sources.mission.data.features")
            assert len([f for f in data if f["properties"]["kind"]=="pass-footprint"])==5
            assert all(f["geometry"]["coordinates"][0][0]==f["geometry"]["coordinates"][0][-1] for f in data if f["properties"]["kind"]=="pass-footprint")
            expect(page.locator("#wpCount")).to_have_text(route_count)
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            page.locator("#mappingObliquePitch").fill("-65")
            page.locator("#mappingObliquePitch").press("Tab")
            expect(page.locator("#passPreviewControls")).to_be_hidden()
            assert page.evaluate("window.__terrainTest.sources.mission.data.features.every(f=>!['pass-footprint','pass-preview'].includes(f.properties.kind))")
            page.locator("#map3dBtn").click()
            expect(page.locator("#map .pass-footprint-sample")).to_have_count(0)
            # Replacing a nonempty mission requires explicit confirmation.
            # First verify that cancellation does not recreate stale overlays.
            rejected=[]
            def reject_replacement(dialog):
                rejected.append((dialog.type,dialog.message))
                dialog.dismiss()
            page.once("dialog",reject_replacement)
            page.locator("#generateMappingBtn").click()
            assert len(rejected)==1 and rejected[0][0]=="confirm" and "교체합니까?" in rejected[0][1],rejected
            expect(page.locator("#passPreviewControls")).to_be_hidden()
            expect(page.locator("#wpCount")).to_have_text(route_count)
            accepted=[]
            def accept_replacement(dialog):
                accepted.append((dialog.type,dialog.message))
                dialog.accept()
            page.once("dialog",accept_replacement)
            page.locator("#generateMappingBtn").click()
            assert len(accepted)==1 and accepted[0][0]=="confirm" and "교체합니까?" in accepted[0][1],accepted
            print(f"TRACE {args.engine}: confirmed pass regeneration | {page.locator('#exportStatus').inner_text()} | {page.locator('#mappingStatus').inner_text()}",flush=True)
            expect(page.locator("#passPreviewControls")).to_be_visible()
            expect(page.locator("#passPreviewFilter option[value='oblique-2']")).to_contain_text("-65°")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            print(f"PASS {args.engine}: pass and footprint identity across 2D/synthetic 3D, stale isolation and updated pitch labels; WebGL and terrain coverage unverified",flush=True)
            # Dense footprint samples remain a review overlay, not flight waypoints.
            page.locator("#passPreviewFilter").select_option("oblique-2")
            page.locator("#passFootprintMode").select_option("sampled")
            expect(page.locator("#passFootprintNote")).to_contain_text("기준선 간격 샘플")
            dense_count=page.locator("#map .pass-footprint-sample").count()
            assert 1<dense_count<=400,dense_count
            expect(page.locator("#wpCount")).to_have_text(route_count)
            page.locator("#map3dBtn").click()
            page.wait_for_function("(n)=>window.__terrainTest?.sources?.mission?.data?.features?.filter(f=>f.properties.kind==='pass-footprint').length===n",arg=dense_count)
            data=page.evaluate("window.__terrainTest.sources.mission.data.features")
            assert {f["properties"]["passId"] for f in data if f["properties"]["kind"]=="pass-footprint"}=={"oblique-2"}
            page.locator("#passFootprintMode").select_option("first")
            expect(page.locator("#passFootprintNote")).to_contain_text("평면 투영 예시 1개")
            page.wait_for_function("window.__terrainTest.sources.mission.data.features.filter(f=>f.properties.kind==='pass-footprint').length===1")
            page.locator("#passFootprintToggle").uncheck()
            assert page.evaluate("window.__terrainTest.sources.mission.data.features.every(f=>f.properties.kind!=='pass-footprint')")
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            print(f"PASS {args.engine}: bounded dense footprint review sampling, 2D/synthetic 3D counts and unchanged mission; full terrain coverage unverified",flush=True)
            # The existing 100 m DEM fixture yields 50 m AGL for a 50 m ATL plan.
            context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",hover_tile)
            page.evaluate("""() => {const m=window.__terrainTest;const wp=m.sources.mission.data.features.find(f=>f.properties.sequence===2);m.events['click:mission-wp']({features:[wp]})}""")
            expect(page.locator("#selectedTag")).to_have_text("WP2")
            expect(page.locator("#pointAction")).to_have_value("takePhoto")
            page.locator("#wpFootprintBtn").click()
            expect(page.locator("#wpFootprintStatus")).to_contain_text("DEM 추정 AGL 50.0 m",timeout=15000)
            page.wait_for_function("window.__terrainTest.sources.mission.data.features.filter(f=>f.properties.kind==='wp-footprint').length===1")
            expect(page.locator("#pointAltitude")).to_have_value("50")
            expect(page.locator("#wpCount")).to_have_text(route_count)
            page.locator("#map3dBtn").click()
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(1)
            page.locator("#wpPreviewPitch").fill("-60")
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(0)
            expect(page.locator("#wpFootprintStatus")).to_contain_text("다시 조회")
            page.locator("#wpFootprintBtn").click()
            expect(page.locator("#wpFootprintStatus")).to_contain_text("DEM 추정 AGL 50.0 m",timeout=15000)
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(1)
            page.locator("#pointAltitude").fill("60")
            page.locator("#pointAltitude").press("Tab")
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(0)
            page.locator("#wpFootprintBtn").click()
            expect(page.locator("#wpFootprintStatus")).to_contain_text("DEM 추정 AGL 60.0 m",timeout=15000)
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(1)
            expect(page.locator("#exportKmzBtn")).to_be_disabled()
            print(f"PASS {args.engine}: selected photo waypoint DEM AGL, footprint overlay, invalidation and independent preview angles; synthetic DEM only",flush=True)
            # Verify no old preview survives when importing a new project, even with reused IDs.
            missing=json.loads(json.dumps(PROJECT))
            missing["mapping"]["missionType"]="waypoint"
            missing["mapping"]["area"]=[]
            missing["mapping"]["config"].update({"fovHorizontalDeg":60,"fovVerticalDeg":40})
            missing["waypoints"]=[
                {"id":"map-wp-1","lat":35.0,"lon":129.0,"type":"TAKEOFF","altitudeM":50,"speedMps":2,"cameraAction":"none"},
                {"id":"map-wp-2","lat":35.01,"lon":129.01,"type":"WAYPOINT","altitudeM":60,"speedMps":2,"cameraAction":"takePhoto"}]
            context.unroute("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",hover_tile)
            page.locator("#projectFile").set_input_files({"name":"missing-dem.json","mimeType":"application/json","buffer":json.dumps(missing).encode()})
            expect(page.locator("#wpCount")).to_have_text("2 / 200")
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(0)
            page.locator("#map3dBtn").click()
            page.wait_for_function("window.__terrainTest?.sources?.mission?.data?.features?.some(f=>f.properties.sequence===2)")
            page.evaluate("""() => {const m=window.__terrainTest;const wp=m.sources.mission.data.features.find(f=>f.properties.sequence===2);m.events['click:mission-wp']({features:[wp]})}""")
            expect(page.locator("#selectedTag")).to_have_text("WP2")
            page.locator("#wpFootprintBtn").click()
            expect(page.locator("#wpFootprintStatus")).to_contain_text("DEM 표고 미수신",timeout=15000)
            assert page.evaluate("window.__terrainTest.sources.mission.data.features.every(f=>f.properties.kind!=='wp-footprint')")
            expect(page.locator("#pointAltitude")).to_have_value("60")
            page.locator("#map3dBtn").click()
            expect(page.locator("#map .wp-footprint-sample")).to_have_count(0)
            print(f"PASS {args.engine}: selected footprint project isolation, missing DEM rejection and unchanged waypoint altitude; live terrain unverified",flush=True)
            context.close()
            if args.engine=="chromium" and os.environ.get("TSD_MAPLIBRE_TEST_DIST"):
                # Real pinned MapLibre + WebGL2, with isolated imagery and DEM fixtures.
                # No public tile requests, physical GPU, or surveyed elevations.
                dist=pathlib.Path(os.environ["TSD_MAPLIBRE_TEST_DIST"])
                context=browser.new_context(viewport={"width":1440,"height":900})
                context.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
                # Exercise the actual checked-in CSP files, not the obsolete CDN fixture.
                import hashlib
                vendor=pathlib.Path("assets/maplibre-5.6.2")
                manifest=json.loads((vendor/"SOURCE.json").read_text())
                assert manifest["version"]=="5.6.2"
                for asset,digest in manifest["sha256"].items():
                    assert hashlib.sha256((vendor/asset).read_bytes()).hexdigest()==digest,asset
                context.route("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**",lambda route: route.fulfill(status=200,body=dem_png,content_type="image/png",headers={"Access-Control-Allow-Origin":"*"}))
                context.route("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/**",lambda route: route.fulfill(status=200,body=dem_png,content_type="image/png",headers={"Access-Control-Allow-Origin":"*"}))
                page=context.new_page()
                diagnostics=[]
                engine_assets=set()
                page.on("response",lambda res: engine_assets.add(res.url.removeprefix(origin+"/assets/maplibre-5.6.2/")) if res.status==200 and res.url.startswith(origin+"/assets/maplibre-5.6.2/") else None)
                page.on("pageerror",lambda error: diagnostics.append("pageerror: "+str(error)))
                page.on("console",lambda msg: diagnostics.append("console "+msg.type+": "+msg.text) if msg.type in ("warning","error") else None)
                page.on("requestfailed",lambda req: diagnostics.append("requestfailed: "+req.url+" "+str(req.failure)))
                page.goto(origin+"/tsd-universal-mission-planner.html",wait_until="domcontentloaded")
                project=json.loads(json.dumps(PROJECT))
                project["mapping"]["missionType"]="waypoint"
                project["mapping"]["area"]=[]
                project["waypoints"]=[
                    {"id":"real-engine-1","lat":37.2,"lon":127.1,"type":"TAKEOFF","altitudeM":50,"speedMps":2,"cameraAction":"none"},
                    {"id":"real-engine-2","lat":37.2007,"lon":127.101,"type":"WAYPOINT","altitudeM":60,"speedMps":2,"cameraAction":"none"}]
                page.locator("#projectFile").set_input_files({"name":"synthetic-maplibre-review.json","mimeType":"application/json","buffer":json.dumps(project).encode()})
                expect(page.locator("#wpCount")).to_have_text("2 / 200")
                page.locator("#fitRouteBtn").click()
                page.locator("#map3dBtn").click()
                try:
                    expect(page.locator("#terrainView")).to_be_visible(timeout=30000)
                    expect(page.locator("#terrainNotice")).to_contain_text("렌더 호출 완료",timeout=45000)
                except Exception:
                    status={k:page.locator("#"+k).inner_text() for k in ("mapStatus","exportStatus","terrainNotice","elevationStatus")}
                    status["library"]=page.evaluate("typeof window.maplibregl")
                    status["webgl2"]=page.evaluate("!!document.createElement('canvas').getContext('webgl2')")
                    print("MAPLIBRE INIT DIAGNOSTIC "+json.dumps(status,ensure_ascii=False),flush=True)
                    print("MAPLIBRE EVENTS "+json.dumps(diagnostics[-30:],ensure_ascii=False),flush=True)
                    page.screenshot(path="maplibre-failure.png")
                    raise
                expect(page.locator("#elevationStatus")).to_contain_text("최소 계획 지면 이격 50.0 m")
                page.locator("#elevationProfileBtn").click()
                page.locator('#elevationPlot [data-profile-wp="1"]').click()
                expect(page.locator("#selectedTag")).to_have_text("WP2")
                expect(page.locator("#elevationSelected")).to_contain_text("ATL 60.0 m · AGL 60.0 m")
                expect(page.locator("#terrainMap canvas.maplibregl-canvas")).to_be_visible()
                assert {"maplibre-gl-csp.js","maplibre-gl-csp-worker.js","maplibre-gl.css"}<=engine_assets,engine_assets
                page.locator("#pointAltitude").fill("70")
                page.locator("#pointAltitude").press("Tab")
                expect(page.locator("#elevationSelected")).to_contain_text("ATL 70.0 m · AGL 70.0 m")
                expect(page.locator("#terrainNotice")).to_contain_text("렌더 호출 완료",timeout=20000)
                page.screenshot(path="maplibre-review.png")
                page.locator("#map3dBtn").click()
                expect(page.locator("#map")).to_be_visible()
                expect(page.locator("#wpCount")).to_have_text("2 / 200")
                print("PASS chromium: pinned real MapLibre WebGL2 terrain, automatic DEM profile, WP selection and altitude redraw; synthetic tiles only",flush=True)
                context.close()
            browser.close()
            if args.evidence_dir:
                out = args.evidence_dir
                out.mkdir(parents=True,exist_ok=True)
                for item in evidence:
                    shutil.copyfile(item.pop("source"),out/item["name"])
                manifest = {"tested_checkout":os.environ.get("GITHUB_SHA","local"),
                            "purpose":"Synthetic coordinates; controller import/preview only. DO NOT FLY.",
                            "controller_recognition":"unverified","flight":"unverified",
                            "cases":evidence}
                (out/"manifest.json").write_text(json.dumps(manifest,indent=2),encoding="utf-8")
                (out/"README.txt").write_text(
                    "TSD RC2 preview-only test. Synthetic coordinates and unverified ellipsoid height.\n"
                    "DO NOT ARM OR FLY. Only inspect import/preview with aircraft disconnected.\n"
                    "Keep existing missions intact; do not overwrite originals without a verified backup.\n"
                    "The 68/0 aircraft enum is sample-derived, not independently confirmed for Air 3.\n"
                    "Browser download and file structure passed. Controller and flight remain unverified.\n",
                    encoding="utf-8")
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

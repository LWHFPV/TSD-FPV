"""Build and smoke-test a standalone, read-only mapping review ZIP.
Run only against the checked-out source and CI-revalidated browser artifacts.
No external dependencies or physical controller required.
"""
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
FILES = [
    "tsd-universal-mission-planner.html", "tsd-aero-common.css",
    "mission-planner/aircraft-profiles.json",
    "mission-planner/dji-fly-compatibility-evidence.json",
    "mission-planner/README.md",
    "tools/tsd-device-bridge.py", "tools/tsd-mtp-bridge.ps1",
    "assets/leaflet-1.9.4/leaflet.css", "assets/leaflet-1.9.4/leaflet.js",
    "assets/leaflet-1.9.4/LICENSE",
    # The page uses L.divIcon and its own layer buttons, not default PNG markers.
    # Include vendored optional images if present; never fetch external assets.
    *[p.relative_to(ROOT).as_posix() for p in sorted((ROOT/"assets/leaflet-1.9.4/images").glob("*.png")) if p.is_file()],
]
BAT = """@echo off
setlocal
cd /d "%~dp0"
py -3 "%~dp0review-launcher.py"
if errorlevel 1 pause
"""
README = """TSD 공간정보 맵핑 통합 사용자 검토본 (READ-ONLY REVIEW)

Windows 10/11, Python 3.10 이상, 최신 Chrome/Edge/Firefox.
ZIP 전체 압축 해제 후 START-REVIEW.bat 실행.
Python 3 설치 및 py 실행기가 필요합니다. 추가 Python 패키지는 필요 없습니다.
브라우저 주소: http://127.0.0.1:8765/tsd-universal-mission-planner.html
창 종료: 콘솔 Ctrl+C. 기존 실행 중인 동일 버전 브리지는 종료하지 않습니다.
포트 8765 또는 17384 충돌 시 기존 프로그램을 확인하십시오.

지도 타일은 인터넷 연결이 필요합니다. TSD 본 홈페이지 메뉴는 이 독립 패키지에 포함하지 않았습니다.
RC2 조회: 기체를 연결하지 않고 RC2를 USB 데이터 케이블로 연결, 잠금 해제, 파일 전송(MTP) 선택.
화면의 연결 확인을 누릅니다. 임무 목록 조회만 허용됩니다.
조종기 직접 파일 쓰기는 웹/HTTP/PowerShell에서 잠겨 있습니다.
PREVIEW-EVIDENCE 파일은 합성 좌표와 미검증 타원체고를 사용합니다. 실제 비행 금지.
기종별 원본 및 RC2 인식, 실제 비행, 실제 MTP/ADB 복구, 운영 배포 미승인.
"""

def build(output, evidence):
    payload = {name:(ROOT/name).read_bytes() for name in FILES}
    payload["review-launcher.py"] = (ROOT/"mission-planner/review-launcher.py").read_bytes()
    payload["START-REVIEW.bat"] = BAT.replace("\n","\r\n").encode("ascii")
    payload["READ-ME.txt"] = README.encode("utf-8-sig")
    for engine in ("chromium","firefox","webkit"):
        folder = evidence / ("PREVIEW-ONLY-KMZ-"+engine)
        for name in ("manifest.json","README.txt",f"PREVIEW_ONLY-{engine}-1440.kmz",f"PREVIEW_ONLY-{engine}-390.kmz"):
            payload[f"PREVIEW-EVIDENCE/{engine}/{name}"] = (folder/name).read_bytes()
    manifest = {"checkout":os.environ["GITHUB_SHA"],"bridge":"0.2.2",
                "scope":"review only; no aircraft flight or controller write approval",
                "files":{name:hashlib.sha256(data).hexdigest() for name,data in payload.items()}}
    payload["PACKAGE-MANIFEST.json"] = json.dumps(manifest,indent=2).encode()
    output.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(output,"w",zipfile.ZIP_DEFLATED) as z:
        for name,data in sorted(payload.items()):
            z.writestr(name,data)
    return manifest

def request(url, headers=None, data=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers=headers or {},data=data),timeout=5) as reply:
            return reply.status,reply.read(),dict(reply.headers)
    except urllib.error.HTTPError as exc:
        return exc.code,exc.read(),dict(exc.headers)

def smoke(output,manifest):
    with tempfile.TemporaryDirectory(prefix="tsd-review-") as tmp:
        with zipfile.ZipFile(output) as z:
            assert z.testzip() is None
            assert len(z.namelist()) == len(manifest["files"])+1
            for name,digest in manifest["files"].items():
                assert hashlib.sha256(z.read(name)).hexdigest()==digest,name
            z.extractall(tmp)
        root=pathlib.Path(tmp)
        proc=subprocess.Popen([sys.executable,str(root/"review-launcher.py"),"--no-browser"],cwd=root)
        base="http://127.0.0.1:8765"
        try:
            for _ in range(60):
                if proc.poll() is not None:
                    raise RuntimeError("Review launcher stopped")
                try:
                    status,body,headers=request(base+"/tsd-universal-mission-planner.html")
                    if status==200:
                        break
                except urllib.error.URLError:
                    pass
                time.sleep(0.25)
            else:
                raise RuntimeError("Review page unavailable")
            assert '<h1 id="mappingPageTitle">TSD 공간정보 맵핑</h1>'.encode("utf-8") in body
            assert '시뮬레이터 체험</a>'.encode("utf-8") in body
            for path in ("tsd-aero-common.css","assets/leaflet-1.9.4/leaflet.js","assets/leaflet-1.9.4/leaflet.css","mission-planner/aircraft-profiles.json","mission-planner/dji-fly-compatibility-evidence.json"):
                assert request(base+"/"+path)[0]==200,path
            assert request(base+"/tools/tsd-device-bridge.py")[0]==404
            assert request(base+"/PACKAGE-MANIFEST.json")[0]==404
            assert request(base+"/tsd-universal-mission-planner.html",{"Host":"untrusted.invalid"})[0]==403
            for _ in range(60):
                if proc.poll() is not None:
                    raise RuntimeError("Review bridge stopped")
                try:
                    status,body,headers=request("http://127.0.0.1:17384/api/v1/status",{"Origin":base})
                    if status==200:
                        break
                except urllib.error.URLError:
                    pass
                time.sleep(0.25)
            else:
                raise RuntimeError("Review bridge unavailable")
            data=json.loads(body)
            assert data["version"]=="0.2.2" and data["transferEnabled"] is False
            assert headers["Access-Control-Allow-Origin"]==base
            status,body,_=request("http://127.0.0.1:17384/api/v1/transfer",{"Origin":base,"Content-Type":"application/json","X-TSD-Bridge-Client":"tsd-mission-planner"},b"{}")
            assert status==403 and json.loads(body)["code"]=="TRANSFER_LOCKED"
            print("PASS extracted review ZIP: local assets, path isolation, exact CORS, bridge version, write lock",flush=True)
        finally:
            # Linux CI uses SIGINT so launcher can stop its child normally.
            import signal
            if proc.poll() is None:
                proc.send_signal(signal.SIGINT)
                try: proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
    print("PASS package CRC and all SHA256 digests",flush=True)

if __name__=="__main__":
    output=pathlib.Path(sys.argv[1])
    manifest=build(output,pathlib.Path(sys.argv[2]))
    smoke(output,manifest)

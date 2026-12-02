#!/usr/bin/env python3
"""Local read-only TSD mapping review. Standard library only."""
import functools
import http.server
import pathlib
import subprocess
import sys
import threading
import urllib.request
import urllib.error
import json
import time
import webbrowser

ROOT = pathlib.Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8765
PAGE = f"http://{HOST}:{PORT}/tsd-universal-mission-planner.html"
BRIDGE = "http://127.0.0.1:17384/api/v1/status"
PUBLIC = {
    "/tsd-universal-mission-planner.html", "/tsd-aero-common.css",
    "/mission-planner/aircraft-profiles.json",
    "/mission-planner/dji-fly-compatibility-evidence.json",
    "/assets/leaflet-1.9.4/leaflet.css", "/assets/leaflet-1.9.4/leaflet.js",
    "/assets/leaflet-1.9.4/images/layers.png",
    "/assets/leaflet-1.9.4/images/layers-2x.png",
    "/assets/leaflet-1.9.4/images/marker-icon.png",
    "/assets/leaflet-1.9.4/images/marker-icon-2x.png",
    "/assets/leaflet-1.9.4/images/marker-shadow.png",
}


class ReviewHandler(http.server.SimpleHTTPRequestHandler):
    def _allowed(self):
        if self.headers.get("Host") != f"{HOST}:{PORT}":
            self.send_error(403)
            return False
        if self.path not in PUBLIC:
            self.send_error(404)
            return False
        return True

    def do_GET(self):
        if self._allowed():
            super().do_GET()

    def do_HEAD(self):
        if self._allowed():
            super().do_HEAD()


def check_bridge():
    request = urllib.request.Request(BRIDGE, headers={"Origin":f"http://{HOST}:{PORT}"})
    with urllib.request.urlopen(request, timeout=50) as reply:
        data = json.load(reply)
        if (data.get("service") != "tsd-device-bridge"
                or data.get("version") != "0.2.2"
                or data.get("transferEnabled") is not False
                or reply.headers.get("Access-Control-Allow-Origin") != f"http://{HOST}:{PORT}"):
            raise RuntimeError("Existing bridge is not the verified read-only review version. Close it first.")
        return data


def main():
    if sys.version_info < (3,10):
        raise SystemExit("Python 3.10 or newer is required.")
    server = http.server.ThreadingHTTPServer((HOST, PORT), functools.partial(ReviewHandler,directory=str(ROOT)))
    worker = threading.Thread(target=server.serve_forever,daemon=True)
    worker.start()
    bridge = None
    try:
        try:
            check_bridge()
        except urllib.error.URLError as exc:
            if not isinstance(exc.reason, ConnectionRefusedError):
                raise
            bridge = subprocess.Popen([sys.executable,str(ROOT/"tools"/"tsd-device-bridge.py")],cwd=ROOT)
            for _ in range(30):
                if bridge.poll() is not None:
                    raise RuntimeError("Read-only bridge failed to start.")
                try:
                    check_bridge()
                    break
                except urllib.error.URLError as exc:
                    if not isinstance(exc.reason, ConnectionRefusedError):
                        raise
                    time.sleep(0.2)
            else:
                raise RuntimeError("Read-only bridge did not respond.")
        print("TSD Mapping REVIEW — read-only controller access; no flight approval.",flush=True)
        print(PAGE,flush=True)
        print("Keep this window open. Ctrl+C to stop.",flush=True)
        if "--no-browser" not in sys.argv:
            webbrowser.open(PAGE)
        while True:
            if bridge is not None and bridge.poll() is not None:
                raise RuntimeError("Review bridge stopped.")
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        if bridge is not None and bridge.poll() is None:
            bridge.terminate()
            try:
                bridge.wait(timeout=5)
            except subprocess.TimeoutExpired:
                bridge.kill()
                bridge.wait()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""TSD Device Bridge MVP.

Local-only bridge for Android DJI Fly controllers reachable through an
ADB-authorized USB connection. It intentionally does not use MTP or attempt
to bypass Android storage permissions. If the controller does not expose the
DJI Fly waypoint directory through ADB, the bridge reports that limitation.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"
PORT = 17384
SERVICE = "tsd-device-bridge"
VERSION = "0.1.0"
DJI_FLY_WAYPOINT_ROOT = "/sdcard/Android/data/dji.go.v5/files/waypoint"
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
ALLOWED_ORIGINS = {
    "https://lwhfpv.github.io",
    "http://localhost",
    "http://127.0.0.1",
}

BASE_DIR = Path(__file__).resolve().parent
BACKUP_DIR = BASE_DIR / "backups"


class BridgeError(Exception):
    pass


def run_adb(adb: str, args: list[str], timeout: int = 20) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            [adb, *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            encoding="utf-8",
            errors="replace",
        )
    except subprocess.TimeoutExpired as exc:
        raise BridgeError("ADB 명령 시간 초과") from exc
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "ADB 명령 실패").strip()
        raise BridgeError(detail[-900:])
    return result


def find_adb(configured: str | None) -> str | None:
    if configured:
        candidate = Path(configured).expanduser()
        if candidate.is_file():
            return str(candidate)
        return shutil.which(configured)
    env_path = os.environ.get("TSD_ADB_PATH")
    if env_path:
        candidate = Path(env_path).expanduser()
        if candidate.is_file():
            return str(candidate)
    return shutil.which("adb")


def list_devices(adb: str) -> list[dict]:
    result = run_adb(adb, ["devices", "-l"])
    devices: list[dict] = []
    for line in result.stdout.splitlines()[1:]:
        line = line.strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        serial, state = parts[0], parts[1]
        props = {}
        for token in parts[2:]:
            if ":" in token:
                key, value = token.split(":", 1)
                props[key] = value
        model = props.get("model", "Android device").replace("_", " ")
        product = props.get("product", "")
        if state == "device":
            try:
                model_result = run_adb(adb, ["-s", serial, "shell", "getprop", "ro.product.model"], timeout=8)
                model = model_result.stdout.strip() or model
            except BridgeError:
                pass
        devices.append({
            "serial": serial,
            "state": state,
            "model": model,
            "product": product,
            "transport": "USB/ADB",
        })
    return devices


def require_authorized_device(adb: str, serial: str) -> dict:
    for device in list_devices(adb):
        if device["serial"] == serial:
            if device["state"] != "device":
                raise BridgeError("기기가 ADB 인증 상태가 아닙니다: " + device["state"])
            return device
    raise BridgeError("요청한 기기가 현재 ADB 목록에 없습니다.")


def list_missions(adb: str, serial: str) -> list[dict]:
    require_authorized_device(adb, serial)
    result = run_adb(adb, [
        "-s", serial, "shell", "find", DJI_FLY_WAYPOINT_ROOT,
        "-type", "f", "-iname", "*.kmz"
    ], timeout=25)
    missions: list[dict] = []
    for raw in result.stdout.splitlines():
        remote = raw.strip()
        if not remote.startswith(DJI_FLY_WAYPOINT_ROOT + "/") or ".." in Path(remote).parts:
            continue
        if not remote.lower().endswith(".kmz"):
            continue
        size = 0
        try:
            stat = run_adb(adb, ["-s", serial, "shell", "wc", "-c", remote], timeout=8)
            first = stat.stdout.strip().split()
            if first:
                size = int(first[0])
        except (BridgeError, ValueError):
            pass
        missions.append({
            "path": remote,
            "name": Path(remote).name,
            "size": size,
        })
    return missions


class Handler(BaseHTTPRequestHandler):
    server_version = "TSDDeviceBridge/" + VERSION

    @property
    def adb(self) -> str | None:
        return self.server.adb_path  # type: ignore[attr-defined]

    def _origin_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        return not origin or origin in ALLOWED_ORIGINS

    def _cors(self) -> bool:
        origin = self.headers.get("Origin")
        if origin and origin not in ALLOWED_ORIGINS:
            self._json(403, {"ok": False, "error": "허용되지 않은 Origin"})
            return False
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-TSD-Bridge-Client")
        self.send_header("Access-Control-Max-Age", "600")
        return True

    def _json(self, status: int, data: dict) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:
        if not self._origin_allowed():
            self._json(403, {"ok": False, "error": "허용되지 않은 Origin"})
            return
        parsed = urlparse(self.path)
        if parsed.path == "/api/v1/status":
            if not self.adb:
                self._json(200, {
                    "service": SERVICE,
                    "version": VERSION,
                    "adbAvailable": False,
                    "devices": [],
                    "ready": False,
                    "message": "Android Platform-Tools adb가 PATH에 없습니다.",
                })
                return
            try:
                version = run_adb(self.adb, ["version"], timeout=8).stdout.splitlines()[0]
                devices = list_devices(self.adb)
                self._json(200, {
                    "service": SERVICE,
                    "version": VERSION,
                    "adbAvailable": True,
                    "adbVersion": version,
                    "devices": devices,
                    "ready": True,
                })
            except BridgeError as exc:
                self._json(200, {
                    "service": SERVICE,
                    "version": VERSION,
                    "adbAvailable": True,
                    "devices": [],
                    "ready": False,
                    "message": str(exc),
                })
            return
        if parsed.path == "/api/v1/missions":
            if not self.adb:
                self._json(503, {"ok": False, "error": "ADB가 설치되지 않았습니다."})
                return
            query = parse_qs(parsed.query)
            serial = (query.get("device_id") or [""])[0]
            platform = (query.get("platform") or [""])[0]
            if platform != "dji-fly":
                self._json(400, {"ok": False, "error": "현재 브리지는 DJI Fly Android 저장소만 지원합니다."})
                return
            if not serial:
                self._json(400, {"ok": False, "error": "device_id가 필요합니다."})
                return
            try:
                missions = list_missions(self.adb, serial)
                self._json(200, {"ok": True, "missions": missions, "root": DJI_FLY_WAYPOINT_ROOT})
            except BridgeError as exc:
                self._json(409, {"ok": False, "error": str(exc), "missions": []})
            return
        self._json(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:
        if not self._origin_allowed():
            self._json(403, {"ok": False, "error": "허용되지 않은 Origin"})
            return
        if urlparse(self.path).path != "/api/v1/transfer":
            self._json(404, {"ok": False, "error": "Not found"})
            return
        if self.headers.get("X-TSD-Bridge-Client") != "tsd-mission-planner":
            self._json(403, {"ok": False, "error": "TSD Mission Planner client header가 필요합니다."})
            return
        if not self.adb:
            self._json(503, {"ok": False, "error": "Android Platform-Tools adb가 설치되지 않았습니다."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 40 * 1024 * 1024:
            self._json(413, {"ok": False, "error": "요청 크기가 유효하지 않습니다."})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            serial = str(payload.get("deviceId", ""))
            platform = str(payload.get("platform", ""))
            remote = str(payload.get("missionPath", ""))
            encoded = str(payload.get("contentBase64", ""))
            backup = bool(payload.get("backup", True))
            if platform != "dji-fly":
                raise BridgeError("현재 직접 전송은 DJI Fly KMZ만 지원합니다.")
            if not re.fullmatch(r"[A-Za-z0-9._:-]{3,160}", serial):
                raise BridgeError("기기 일련번호 형식이 올바르지 않습니다.")
            if not remote.startswith(DJI_FLY_WAYPOINT_ROOT + "/") or ".." in Path(remote).parts or not remote.lower().endswith(".kmz"):
                raise BridgeError("허용된 DJI Fly waypoint 폴더의 KMZ 파일만 교체할 수 있습니다.")
            require_authorized_device(self.adb, serial)
            existing = list_missions(self.adb, serial)
            if remote not in {m["path"] for m in existing}:
                raise BridgeError("대상 KMZ가 기기에서 발견되지 않았습니다. DJI Fly에서 임시 웨이포인트 임무를 먼저 저장하십시오.")
            try:
                content = base64.b64decode(encoded, validate=True)
            except Exception as exc:
                raise BridgeError("KMZ Base64 데이터가 올바르지 않습니다.") from exc
            if not content or len(content) > MAX_UPLOAD_BYTES:
                raise BridgeError("KMZ 파일 크기는 1 byte 이상 25 MB 이하여야 합니다.")
            backup_path = None
            safe_serial = re.sub(r"[^A-Za-z0-9._-]", "_", serial)
            if backup:
                folder = BACKUP_DIR / safe_serial
                folder.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                backup_file = folder / (stamp + "_" + Path(remote).name)
                pulled = subprocess.run(
                    [self.adb, "-s", serial, "pull", remote, str(backup_file)],
                    capture_output=True, text=True, timeout=30, check=False,
                    encoding="utf-8", errors="replace",
                )
                if pulled.returncode != 0:
                    raise BridgeError("기존 임무 백업에 실패하여 덮어쓰기를 중단했습니다: " + (pulled.stderr or pulled.stdout)[-500:])
                backup_path = str(backup_file.relative_to(BASE_DIR))
            with tempfile.NamedTemporaryFile(prefix="tsd-mission-", suffix=".kmz", delete=False) as tmp:
                tmp.write(content)
                local_path = tmp.name
            try:
                run_adb(self.adb, ["-s", serial, "push", local_path, remote], timeout=45)
            finally:
                try:
                    os.unlink(local_path)
                except OSError:
                    pass
            verify = run_adb(self.adb, ["-s", serial, "shell", "wc", "-c", remote], timeout=10)
            remote_size = int(verify.stdout.strip().split()[0])
            if remote_size != len(content):
                raise BridgeError("전송 후 크기 검증 불일치: local=" + str(len(content)) + ", remote=" + str(remote_size))
            self._json(200, {
                "ok": True,
                "remotePath": remote,
                "remoteBytes": remote_size,
                "backupPath": backup_path,
                "verified": True,
                "message": "파일 전송 및 크기 확인 완료. DJI Fly에서 임무를 열어 경로를 다시 검토해야 합니다.",
            })
        except (BridgeError, ValueError, json.JSONDecodeError) as exc:
            self._json(409, {"ok": False, "error": str(exc)})
        except Exception as exc:
            self._json(500, {"ok": False, "error": "브리지 내부 오류: " + str(exc)})

    def log_message(self, fmt: str, *args) -> None:
        print("[TSD Bridge] " + (fmt % args))


def main() -> int:
    parser = argparse.ArgumentParser(description="TSD DJI Fly USB/ADB Device Bridge")
    parser.add_argument("--adb", help="adb executable path (default: search PATH or TSD_ADB_PATH)")
    parser.add_argument("--host", default=HOST, help="bind host; only loopback is permitted")
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args()
    if args.host not in ("127.0.0.1", "localhost"):
        parser.error("보안을 위해 127.0.0.1 또는 localhost에만 바인딩할 수 있습니다.")
    adb = find_adb(args.adb)
    print("TSD Device Bridge " + VERSION)
    print("Local endpoint: http://127.0.0.1:" + str(args.port))
    print("ADB: " + (adb or "NOT FOUND"))
    print("DJI Fly waypoint root: " + DJI_FLY_WAYPOINT_ROOT)
    print("주의: USB ADB 인증이 필요합니다. MTP 및 DJI Pilot 2 MSDK 전송은 아직 구현되지 않았습니다.")
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.adb_path = adb  # type: ignore[attr-defined]
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nTSD Device Bridge 종료")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

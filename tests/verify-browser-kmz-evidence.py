"""Re-open all six uploaded browser KMZs and verify manifest integrity and equivalence.

Only createTime/updateTime are ignored when comparing XML. ZIP metadata and
compression bytes may legitimately differ between browser engines.
No device or flight compatibility is inferred.
"""
import hashlib
import json
import os
import pathlib
import sys
import xml.etree.ElementTree as ET
import zipfile

ENGINES = ("chromium", "firefox", "webkit")
VIEWPORTS = {(1440, 900), (390, 844)}
NAMES = {"wpmz/template.kml", "wpmz/waylines.wpml"}
NS = {"w": "http://www.uav.com/wpmz/1.0.2"}
EXPECTED_ACTIONS = {"gimbalRotate": 1, "gimbalEvenlyRotate": 119, "takePhoto": 119, "hover": 119}


def canonical_xml(data):
    root = ET.fromstring(data)
    for field in ("createTime", "updateTime"):
        for node in root.findall(".//w:" + field, NS):
            assert node.text and node.text.isdigit(), f"Invalid timestamp: {field}"
            node.text = "TIMESTAMP"
    return ET.canonicalize(ET.tostring(root, encoding="unicode"), strip_text=True)


def verify(root, expected_checkout):
    baseline = None
    cases = 0
    for engine in ENGINES:
        folder = root / ("PREVIEW-ONLY-KMZ-" + engine)
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        assert manifest["tested_checkout"] == expected_checkout, "Wrong checkout"
        assert manifest["controller_recognition"] == manifest["flight"] == "unverified"
        assert "DO NOT FLY" in manifest["purpose"]
        assert len(manifest["cases"]) == 2
        assert {tuple(c["viewport"]) for c in manifest["cases"]} == VIEWPORTS
        for case in manifest["cases"]:
            assert case["engine"] == engine and case["version"]
            name = "PREVIEW_ONLY-" + engine + "-" + str(case["viewport"][0]) + ".kmz"
            assert case["name"] == name
            data = (folder / name).read_bytes()
            assert len(data) == case["bytes"]
            assert hashlib.sha256(data).hexdigest() == case["sha256"], f"SHA256 mismatch: {name}"
            assert case["waypoints"] == 120 and case["actions"] == EXPECTED_ACTIONS
            assert case["crc32"] == "pass" and case["compression"] == "DEFLATE"
            assert case["missing_compression_blocked"] is True and case["direct_transfer_locked"] is True
            with zipfile.ZipFile(folder / name) as archive:
                assert len(archive.infolist()) == 2 and set(archive.namelist()) == NAMES
                assert archive.testzip() is None
                assert all(info.compress_type == zipfile.ZIP_DEFLATED for info in archive.infolist())
                normalized = {n: canonical_xml(archive.read(n)) for n in NAMES}
            if baseline is None:
                baseline = normalized
            else:
                assert normalized == baseline, f"Cross-browser XML mismatch: {name}"
            cases += 1
            print(f"PASS {name}: SHA256, ZIP CRC, raw DEFLATE, normalized XML equivalence")
    assert cases == 6
    print("6/6 artifact files independently revalidated; device recognition and flight remain unverified")


if __name__ == "__main__":
    verify(pathlib.Path(sys.argv[1]), os.environ["GITHUB_SHA"])

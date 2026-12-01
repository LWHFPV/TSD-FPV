"""Run the archived simulation review on this computer only."""
import argparse
import hashlib
import json
import sys
import webbrowser
from pathlib import Path

ROOT=Path(__file__).resolve().parent
def verify():
    manifest=json.loads((ROOT/"local-manifest.json").read_text(encoding="utf-8"))
    if manifest.get("schema")!="tsd.forest.local-review/1" or manifest.get("flightApproved") is not False:
        raise ValueError("INVALID_LOCAL_MANIFEST")
    names=set()
    for entry in manifest["files"]:
        name=entry["path"]
        rel=Path(name)
        if rel.is_absolute() or ".." in rel.parts or name in names:
            raise ValueError("INVALID_MANIFEST_PATH")
        names.add(name)
        file=ROOT/rel
        if file.is_symlink() or not file.is_file() or not file.resolve().is_relative_to(ROOT):
            raise ValueError("MISSING_OR_INVALID_FILE: "+name)
        data=file.read_bytes()
        if len(data)!=entry["bytes"] or hashlib.sha256(data).hexdigest()!=entry["sha256"]:
            raise ValueError("FILE_HASH_MISMATCH: "+name)
    required={"forest-patrol-planning.html","diagnostics/forest/forest-patrol-planning-ui.mjs",
        "diagnostics/forest/forest-adaptive-ui-contract-v1.mjs","diagnostics/forest/mission-exchange-v1.mjs",
        "diagnostics/forest/forest_planner_review_server.py","forest-real-dem-weather-evidence.zip",
        "launch-local-review.py","START_TSD.cmd"}
    if not required.issubset(names):
        raise ValueError("MISSING_REQUIRED_PACKAGE_FILE")
    return manifest

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=8765)
    parser.add_argument("--no-browser",action="store_true")
    parser.add_argument("--verify-only",action="store_true")
    args=parser.parse_args()
    verify()
    if not 0<=args.port<=65535:raise ValueError("INVALID_PORT")
    sys.path.insert(0,str(ROOT/"diagnostics/forest"))
    from forest_evidence_adapter import Evidence, EXPECTED_SHA
    archive=ROOT/"forest-real-dem-weather-evidence.zip"
    audit=Evidence(archive,EXPECTED_SHA).audit()
    if audit["mismatches"]!=0 or audit["samples"]<=0:
        raise ValueError("ARCHIVE_AUDIT_FAILED")
    print("LOCAL_REVIEW_VERIFIED "+str(audit["samples"])+" DEM samples; archived simulation only",flush=True)
    if args.verify_only:return
    from forest_planner_review_server import ReviewServer
    with ReviewServer(args.port,archive) as server:
        url=server.origin+"/forest-patrol-planning.html"
        print("TSD_LOCAL_REVIEW "+url,flush=True)
        if not args.no_browser:webbrowser.open(url,new=2)
        try:server.serve_forever()
        except KeyboardInterrupt:pass

if __name__=="__main__":
    try:main()
    except Exception as exc:
        print("LOCAL_REVIEW_START_FAILED: "+str(exc),file=sys.stderr,flush=True)
        sys.exit(1)

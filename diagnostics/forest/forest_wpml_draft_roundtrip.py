"""Internal XML/ZIP round-trip fixture, never an operational controller export.

No aircraft identity, native namespace selection, missionConfig, RTH, or camera
payload commands are supplied. The archive is in memory only and deliberately
incomplete. Fly geometry is checked without synthesizing interval actions.
"""
import argparse
import io
import json
import zipfile
from pathlib import Path
import xml.etree.ElementTree as ET
from forest_kmz_review import audit_kmz, KML
from forest_wpml_mapping_review import build_review

# A generic test namespace, not a selected output profile.
WPML="{http://www.dji.com/wpmz/1.0.2}"
TIMED_DOCUMENTED={"DJI Mavic 3E","DJI Mavic 3T","DJI Mavic 3M"}

def element(parent,tag,value=None):
    e=ET.SubElement(parent,tag)
    if value is not None:e.text=str(value)
    return e

def fixture_bytes(mission,mapping):
    if mission["settings"]["altitudeMode"]!="takeoff":
        raise ValueError("ROUNDTRIP_RELATIVE_HEIGHT_REQUIRED")
    # Explicitly not a complete WPML template or native controller file.
    t=ET.Element(KML+"kml")
    element(t,KML+"Document")
    root=ET.Element(KML+"kml")
    folder=element(element(root,KML+"Document"),KML+"Folder")
    element(folder,WPML+"executeHeightMode","relativeToStartPoint")
    timed=mission["aircraft"] in TIMED_DOCUMENTED
    groups={g["candidateWpmlStartIndex"]:(i,g) for i,g in enumerate(mapping["rowMapping"])} if timed else {}
    for i,p in enumerate(mission["waypoints"]):
        pm=element(folder,KML+"Placemark")
        element(element(pm,KML+"Point"),KML+"coordinates",f'{p["lng"]},{p["lat"]}')
        element(pm,WPML+"index",i)
        element(pm,WPML+"executeHeight",p["heightM"])
        element(pm,WPML+"waypointSpeed",p["speedMps"])
        if i in groups:
            gid,g=groups[i]
            group=element(pm,WPML+"actionGroup")
            for key,val in (("actionGroupId",gid),("actionGroupStartIndex",g["candidateWpmlStartIndex"]),
                            ("actionGroupEndIndex",g["candidateWpmlEndIndex"]),("actionGroupMode","sequence")):
                element(group,WPML+key,val)
            trigger=element(group,WPML+"actionTrigger")
            element(trigger,WPML+"actionTriggerType","multipleTiming")
            element(trigger,WPML+"actionTriggerParam",2)
            action=element(group,WPML+"action")
            element(action,WPML+"actionActuatorFunc","takePhoto")
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("wpmz/template.kml",ET.tostring(t,encoding="utf-8",xml_declaration=True))
        z.writestr("wpmz/waylines.wpml",ET.tostring(root,encoding="utf-8",xml_declaration=True))
    return buf.getvalue()

def roundtrip_review(reference):
    mapping=build_review(reference)
    plans=[s["mission"] for s in reference["missions"]] if reference.get("schema")=="tsd.forest.multi-sortie-plan/1" else [reference.get("mission",reference)]
    rows=[]
    for mission,m in zip(plans,mapping["missions"]):
        base={"aircraft":mission["aircraft"],"waypointCount":m["waypointCount"],
              "targetNamespaceVerified":False,"controllerCompatibilityVerified":False,
              "actualShutterIntervalVerified":False,"flightApproved":False}
        if mission["settings"]["altitudeMode"]!="takeoff":
            rows.append(dict(base,status="height_reference_blocked",geometryMatches=None,timedDeclarationMatches=None))
            continue
        data=fixture_bytes(mission,m)
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if z.testzip() is not None:raise ValueError("ROUNDTRIP_CRC")
        a=audit_kmz(data,mission)
        route=a["routes"][0];c=route["referenceComparison"]
        geometry=all(c[k] for k in ("waypointCountMatches","coordinatesMatch","relativeHeightValuesMatch","speedValuesMatch"))
        timed=mission["aircraft"] in TIMED_DOCUMENTED
        timing=c["declarationMatchesReference"] if timed else None
        if not geometry or (timed and not timing):raise ValueError("ROUNDTRIP_DECLARATION_MISMATCH")
        if not timed and route["actions"]:raise ValueError("UNSUPPORTED_TIMED_ACTION_SYNTHESIZED")
        rows.append(dict(base,status="internal_fixture_matched",geometryMatches=geometry,timedDeclarationMatches=timing,
                         fixtureBytes=len(data),fixtureSha256=a["sha256"],declaredTwoSecondGroups=route["declaredTwoSecondPhotoGroups"],
                         missingTimedSegments=c["missingTimedSegments"],timedNonSurveySegments=c["timedNonSurveySegments"],
                         captureStatus="documented_enterprise_test_declaration" if timed else "target_timed_command_not_established"))
    return {"schema":"tsd.forest.wpml-roundtrip-review/1","simulationReviewOnly":True,"missionCount":len(rows),
            "totalWaypointCount":sum(r["waypointCount"] for r in rows),"missions":rows,
            "operationalKmzWritten":False,"controllerCompatibilityVerified":False,"flightApproved":False}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("reference",type=Path)
    a=p.parse_args()
    if a.reference.stat().st_size>24*1024*1024:p.error("REFERENCE_SIZE")
    print(json.dumps(roundtrip_review(json.loads(a.reference.read_text(encoding="utf-8"))),ensure_ascii=False,indent=2))

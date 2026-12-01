"""Read-only DJI KMZ structure audit. Does not write or execute a flight mission."""
import argparse
from collections import Counter
import hashlib
import io
import json
import math
from pathlib import Path, PurePosixPath
import re
import stat
import xml.etree.ElementTree as ET
import zipfile

KML="{http://www.opengis.net/kml/2.2}"
REQUIRED=("wpmz/template.kml","wpmz/waylines.wpml")
MAX_ARCHIVE=16*1024*1024
MAX_XML=8*1024*1024
MAX_TOTAL=32*1024*1024
MAX_MEMBERS=256

def audit_kmz(data):
    if not isinstance(data,bytes) or not 0<len(data)<=MAX_ARCHIVE:
        raise ValueError("KMZ_ARCHIVE_SIZE")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        members=z.infolist()
        if len(members)>MAX_MEMBERS or sum(i.file_size for i in members)>MAX_TOTAL:
            raise ValueError("KMZ_EXPANSION_LIMIT")
        names=set()
        for i in members:
            p=PurePosixPath(i.filename)
            if p.is_absolute() or ".." in p.parts or "\\" in i.filename or ":" in i.filename or i.filename in names or stat.S_ISLNK(i.external_attr>>16) or i.flag_bits&1:
                raise ValueError("KMZ_UNSAFE_MEMBER")
            names.add(i.filename)
        if not set(REQUIRED)<=names:
            raise ValueError("KMZ_REQUIRED_MEMBERS_MISSING")
        roots=[]
        for n in REQUIRED:
            if z.getinfo(n).file_size>MAX_XML:raise ValueError("KMZ_XML_SIZE")
            raw=z.read(n)
            # Restrict to UTF-8, forbid declarations capable of entity expansion.
            try:xml=raw.decode("utf-8-sig")
            except UnicodeError as exc:raise ValueError("KMZ_XML_ENCODING") from exc
            if re.search(r"<!\s*(?:DOCTYPE|ENTITY)",xml,re.I):raise ValueError("KMZ_XML_DECLARATION")
            root=ET.fromstring(xml)
            if root.tag!=KML+"kml":raise ValueError("KMZ_KML_ROOT")
            roots.append(root)
    template,execution=roots
    namespaces={e.tag.split("}")[0][1:] for root in roots for e in root.iter() if e.tag.startswith(("{http://www.dji.com/wpmz/","{http://www.uav.com/wpmz/"))}
    if len(namespaces)!=1:raise ValueError("KMZ_WPML_NAMESPACE")
    ns="{"+next(iter(namespaces))+"}"
    def values(root,key):
        return [e.text for e in root.iter(ns+key)]
    folders=[f for f in execution.iter(KML+"Folder") if f.findall(KML+"Placemark")]
    if not folders:raise ValueError("KMZ_EMPTY_EXECUTION")
    routes=[]
    for folder in folders:
        placemarks=folder.findall(KML+"Placemark")
        indices=[]
        heights=[];speeds=[]
        for p in placemarks:
            idx=p.findtext(ns+"index")
            coord=p.findtext(KML+"Point/"+KML+"coordinates")
            if idx is None or not re.fullmatch(r"[0-9]+",idx) or coord is None:raise ValueError("KMZ_POINT_REQUIRED")
            indices.append(int(idx))
            for key,out in (("executeHeight",heights),("waypointSpeed",speeds)):
                try:v=float(p.findtext(ns+key,"nan"))
                except ValueError as exc:raise ValueError("KMZ_INVALID_"+key) from exc
                if not math.isfinite(v):raise ValueError("KMZ_INVALID_"+key)
                out.append(v)
            try:
                xyz=[float(v) for v in coord.strip().split(",")]
                if len(xyz) not in (2,3) or not all(map(math.isfinite,xyz)) or not -180<=xyz[0]<=180 or not -90<=xyz[1]<=90:raise ValueError()
            except ValueError as exc:raise ValueError("KMZ_POINT_INVALID") from exc
        if indices!=list(range(len(placemarks))):raise ValueError("KMZ_POINT_INDEX_SEQUENCE")
        actions=Counter(values(folder,"actionActuatorFunc"))
        triggers=Counter(values(folder,"actionTriggerType"))
        # Structural evidence only: timed trigger declaration is NOT measured shutter cadence.
        timed=0
        for group in folder.iter(ns+"actionGroup"):
            trigger=group.find(ns+"actionTrigger")
            if trigger is None:continue
            if trigger.findtext(ns+"actionTriggerType")!="multipleTiming" or "takePhoto" not in values(group,"actionActuatorFunc"):continue
            try:interval=float(trigger.findtext(ns+"actionTriggerParam","nan"))
            except ValueError:continue
            if interval==2.0:timed+=1
        routes.append({"waypointCount":len(placemarks),"withinTsdWaypointCap":2<=len(placemarks)<=200,
            "actions":dict(actions),"triggers":dict(triggers),"declaredTwoSecondPhotoGroups":timed,
            "heightModes":values(folder,"executeHeightMode"),
            "executeHeightRangeM":[min(heights),max(heights)],"outsideTsdModelHeightCount":sum(not 20<=v<=120 for v in heights),
            "waypointSpeedRangeMps":[min(speeds),max(speeds)],"outsideTsdModelSpeedCount":sum(not 2<=v<=10 for v in speeds)})
    return {"schema":"tsd.forest.kmz-read-only-audit/1","sha256":hashlib.sha256(data).hexdigest(),
        "members":list(REQUIRED),"wpmlNamespace":next(iter(namespaces)),"routes":routes,
        "totalWaypoints":sum(r["waypointCount"] for r in routes),
        "allRoutesWithinTsdCap":all(r["withinTsdWaypointCap"] for r in routes),
        "droneEnumValues":values(execution,"droneEnumValue"),
        "finishActions":values(execution,"finishAction"),
        "actualShutterIntervalVerified":False,"controllerCompatibilityVerified":False,
        "flightApproved":False,"simulationReviewOnly":True,
        "limitations":["Structural inspection only, not comprehensive DJI WPML schema validation.",
            "A declared trigger does not prove real camera timing, turn suppression, aircraft compatibility or obstacle clearance."]}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("file",type=Path)
    a=p.parse_args()
    if a.file.stat().st_size>MAX_ARCHIVE:p.error("KMZ_ARCHIVE_SIZE")
    print(json.dumps(audit_kmz(a.file.read_bytes()),ensure_ascii=False,indent=2))

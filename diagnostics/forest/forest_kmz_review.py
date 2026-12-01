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
    global_group_ids=Counter()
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
        # Inspect declarations, without treating a vendor-specific or legacy group as executable.
        timed=0
        issues=Counter()
        modes=Counter()
        valid_timed_segments=Counter()
        groups=0
        point_photos=0
        photo_groups=0
        def integer(element,key):
            v=element.findtext(ns+key)
            if v is None or not re.fullmatch(r"[0-9]{1,5}",v):return None
            n=int(v)
            return n if n<=65535 else None
        for index,placemark in enumerate(placemarks):
            for group in placemark.findall(ns+"actionGroup"):
                groups+=1
                gid=integer(group,"actionGroupId")
                start=integer(group,"actionGroupStartIndex")
                end=integer(group,"actionGroupEndIndex")
                mode=group.findtext(ns+"actionGroupMode")
                modes[mode or "missing"]+=1
                if gid is None:issues["missingOrInvalidGroupId"]+=1
                else:global_group_ids[gid]+=1
                valid_range=start is not None and end is not None and index==start and 0<=start<=end<len(placemarks)
                if not valid_range:issues["invalidGroupRangeOrPlacement"]+=1
                if mode!="sequence":issues["nonSequenceGroupMode"]+=1
                acts=values(group,"actionActuatorFunc")
                trigger=group.find(ns+"actionTrigger")
                kind=trigger.findtext(ns+"actionTriggerType") if trigger is not None else None
                if kind not in ("reachPoint","betweenAdjacentPoints","multipleTiming","multipleDistance"):
                    issues["unknownOrMissingTrigger"]+=1
                if "takePhoto" not in acts:continue
                photo_groups+=1
                if kind=="reachPoint":point_photos+=1
                if kind!="multipleTiming":continue
                try:interval=float(trigger.findtext(ns+"actionTriggerParam","nan"))
                except (ValueError,TypeError):interval=float("nan")
                if not math.isfinite(interval) or interval<=0:
                    issues["invalidTimedInterval"]+=1
                    continue
                if interval!=2:continue
                timed+=1
                if not valid_range or start==end:
                    issues["invalidTimedSegmentRange"]+=1
                    continue
                if acts!=["takePhoto"] or mode!="sequence" or gid is None:
                    issues["ambiguousTimedPhotoGroup"]+=1
                    continue
                for seg in range(start,end):valid_timed_segments[seg]+=1
        if groups!=sum(1 for _ in folder.iter(ns+"actionGroup")):
            issues["groupsOutsideWaypointPlacemark"]+=1
        overlapping=sum(n>1 for n in valid_timed_segments.values())
        if overlapping:issues["overlappingTimedPhotoSegments"]=overlapping
        segment_report={"totalActionGroups":groups,"groupModes":dict(modes),"photoGroups":photo_groups,
            "arrivalPhotoGroups":point_photos,"declaredTimedSegmentCount":len(valid_timed_segments),
            "declaredTimedSegmentIndices":sorted(valid_timed_segments),"overlappingTimedSegmentCount":overlapping,
            "issues":dict(issues),"turnSuppressionVerified":False}
        routes.append({"waypointCount":len(placemarks),"withinTsdWaypointCap":2<=len(placemarks)<=200,
            "actions":dict(actions),"triggers":dict(triggers),"declaredTwoSecondPhotoGroups":timed,"actionGroupReview":segment_report,
            "heightModes":values(folder,"executeHeightMode"),
            "executeHeightRangeM":[min(heights),max(heights)],"outsideTsdModelHeightCount":sum(not 20<=v<=120 for v in heights),
            "waypointSpeedRangeMps":[min(speeds),max(speeds)],"outsideTsdModelSpeedCount":sum(not 2<=v<=10 for v in speeds)})
    return {"schema":"tsd.forest.kmz-read-only-audit/1","sha256":hashlib.sha256(data).hexdigest(),
        "members":list(REQUIRED),"wpmlNamespace":next(iter(namespaces)),"routes":routes,
        "totalWaypoints":sum(r["waypointCount"] for r in routes),
        "allRoutesWithinTsdCap":all(r["withinTsdWaypointCap"] for r in routes),
        "actionGroupIdReview":{"distinctIds":len(global_group_ids),"repeatedIdOccurrences":sum(n-1 for n in global_group_ids.values() if n>1)},
        "modernActionGroupStructureMatches":all(not r["actionGroupReview"]["issues"] for r in routes) and all(n==1 for n in global_group_ids.values()),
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

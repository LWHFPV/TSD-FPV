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

def audit_kmz(data,reference=None):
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
    # Keep declarations distinct by file, parent element and action type.
    # Missing fields remain empty; neither template settings nor zoom storage prove optical selection.
    def camera_declarations(root):
        def scoped(key,fields):
            return [{f:values(e,f) for f in fields} for e in root.iter(ns+key)]
        ids=("droneEnumValue","droneSubEnumValue")
        payload=("payloadEnumValue","payloadPositionIndex")
        params=("payloadPositionIndex","imageFormat","focusMode","meteringMode")
        photos=Counter()
        for action in root.iter(ns+"action"):
            if action.findtext(ns+"actionActuatorFunc")!="takePhoto":continue
            fields=action.findall(ns+"actionActuatorFuncParam")
            lens=tuple(v for e in fields for v in values(e,"payloadLensIndex"))
            pos=tuple(v for e in fields for v in values(e,"payloadPositionIndex"))
            use_global=tuple(v for e in fields for v in values(e,"useGlobalPayloadLensIndex"))
            photos[(lens,pos,use_global)]+=1
        return {"droneInfo":scoped("droneInfo",ids),
            "payloadInfo":scoped("payloadInfo",payload),
            "payloadParam":scoped("payloadParam",params),
            "takePhotoDeclarations":[{"payloadLensIndex":list(lens),"payloadPositionIndex":list(pos),
                "useGlobalPayloadLensIndex":list(global_index),"count":n}
                for (lens,pos,global_index),n in photos.items()]}
    camera_review={"template":camera_declarations(template),"waylines":camera_declarations(execution),
        "nativeControllerProvenanceVerified":False,"exactOpticalLensVerified":False,
        "actualImageResolutionVerified":False,"actualShutterIntervalVerified":False}
    # Compare declarations only; do not choose operational defaults or certify RTH.
    config_keys=("flyToWaylineMode","finishAction","exitOnRCLost","executeRCLostAction",
        "takeOffSecurityHeight","globalTransitionalSpeed","globalRTHHeight")
    def config_declarations(root):
        return [{key:[e.text for e in cfg.findall(ns+key)] for key in config_keys}
            for cfg in root.iter(ns+"missionConfig")]
    configs={part:config_declarations(root) for part,root in (("template",template),("waylines",execution))}
    def config_compare(key):
        if any(len(configs[part])!=1 for part in configs):return "missing_or_ambiguous_config"
        a,b=(configs[part][0][key] for part in ("template","waylines"))
        if len(a)!=1 or len(b)!=1 or a[0] is None or b[0] is None:return "missing_or_ambiguous_field"
        if key in ("takeOffSecurityHeight","globalTransitionalSpeed","globalRTHHeight"):
            try:x,y=float(a[0]),float(b[0])
            except (ValueError,TypeError):return "invalid_number"
            if not math.isfinite(x) or not math.isfinite(y):return "invalid_number"
            return "equal" if x==y else "different"
        return "equal" if a==b else "different"
    def identity_compare(key,fields):
        a,b=(camera_review[part][key] for part in ("template","waylines"))
        if not a or not b:return "missing"
        if any(len(entry[f])!=1 or entry[f][0] is None for entry in a+b for f in fields):return "missing_or_ambiguous_field"
        x,y=(Counter(tuple(entry[f][0] for f in fields) for entry in v) for v in (a,b))
        if any(n>1 for n in x.values()) or any(n>1 for n in y.values()):return "duplicate"
        return "equal" if x==y else "different"
    mission_config_review={"declarations":configs,
        "fieldComparison":{key:config_compare(key) for key in config_keys},
        "droneIdentityComparison":identity_compare("droneInfo",("droneEnumValue","droneSubEnumValue")),
        "payloadIdentityComparison":identity_compare("payloadInfo",("payloadEnumValue","payloadPositionIndex")),
        "rthTerrainClearanceVerified":False,"lossOfLinkBehaviorVerified":False,
        "nativeControllerCompatibilityVerified":False}
    # Official real-time surface support is limited to M3E/M3T/M3M.
    # A matching declaration is not proof of native firmware or clearance.
    declared_devices=[]
    for part in ("template","waylines"):
        for info in camera_review[part]["droneInfo"]:
            enums=info["droneEnumValue"]; subs=info["droneSubEnumValue"]
            declared_devices.append((enums[0],subs[0]) if len(enums)==len(subs)==1 else None)
    consistent_device=declared_devices[0] if declared_devices and all(v==declared_devices[0] for v in declared_devices) else None
    # Device-specific declaration warning, not a controller compatibility verdict.
    m3t_identified=(ns.startswith("{http://www.dji.com/wpmz/") and consistent_device==("77","1")
        and all(camera_review[part]["droneInfo"] for part in ("template","waylines")))
    device_lens_review={"consistentDeclaredM3T":m3t_identified,
        "takePhotoPayloadLensIndexDocumentedSupported":False if m3t_identified else None,
        "source":"https://github.com/dji-sdk/Mobile-SDK-Android-V5/issues/635" if m3t_identified else None,
        "unsupportedActionLensDeclarationCounts":None,"templateImageFormatTokens":None,
        "exactStorageTokenVerified":False,"actualOpticalLensVerified":False}
    if m3t_identified:
        device_lens_review["unsupportedActionLensDeclarationCounts"]={
            part:sum(v["count"] for v in camera_review[part]["takePhotoDeclarations"] if v["payloadLensIndex"])
            for part in ("template","waylines")}
        device_lens_review["templateImageFormatTokens"]=[
            v for param in camera_review["template"]["payloadParam"] for v in param["imageFormat"]]
    camera_review["deviceSpecificLensReview"]=device_lens_review
    documented_surface_support=None
    if ns.startswith("{http://www.dji.com/wpmz/") and consistent_device is not None:
        if consistent_device in (("77","0"),("77","1"),("77","2")):
            documented_surface_support=True
        elif consistent_device==("99","0"):
            documented_surface_support=False
    height_documentation={
        "templateSource":"https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/template-kml.html",
        "executionSource":"https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/waylines-wpml.html",
        "templateCoordinateDeclarations":[{key:values(e,key) for key in ("coordinateMode","heightMode","surfaceRelativeHeight")}
            for e in template.iter(ns+"waylineCoordinateSysParam")],
        "consistentDeclaredDevice":list(consistent_device) if consistent_device else None,
        "documentedRealTimeSurfaceSupport":documented_surface_support,
        "templateAglEditorDocumentedFor":"FlightHub 2",
        "geoidConversionVerified":False,"terrainDatumVerified":False,"nativeControllerProvenanceVerified":False}
    folders=[f for f in execution.iter(KML+"Folder") if f.findall(KML+"Placemark")]
    # Inspect only direct Folder declarations; do not infer IDs from order.
    def folder_id(folder,key):
        fields=folder.findall(ns+key)
        if len(fields)!=1:return None
        value=fields[0].text
        if value is None or not re.fullmatch(r"[0-9]{1,5}",value):return None
        value=int(value)
        return value if value<=65535 else None
    template_folders=[f for f in template.iter(KML+"Folder") if f.findall(ns+"templateId") or f.findall(ns+"templateType") or f.findall(KML+"Placemark")]
    template_ids=[folder_id(f,"templateId") for f in template_folders]
    execution_template_ids=[folder_id(f,"templateId") for f in folders]
    wayline_ids=[folder_id(f,"waylineId") for f in folders]
    template_counts=Counter(v for v in template_ids if v is not None)
    wayline_counts=Counter(v for v in wayline_ids if v is not None)
    link_issues={}
    if not template_folders:link_issues["noTemplateFolders"]=1
    if any(v is None for v in template_ids):link_issues["invalidTemplateIds"]=template_ids.count(None)
    if any(v is None for v in execution_template_ids):link_issues["invalidExecutionTemplateIds"]=execution_template_ids.count(None)
    if any(v is None for v in wayline_ids):link_issues["invalidWaylineIds"]=wayline_ids.count(None)
    duplicates=sum(n-1 for n in template_counts.values() if n>1)
    if duplicates:link_issues["duplicateTemplateIds"]=duplicates
    duplicates=sum(n-1 for n in wayline_counts.values() if n>1)
    if duplicates:link_issues["duplicateWaylineIds"]=duplicates
    unmatched=sum(v is not None and template_counts[v]!=1 for v in execution_template_ids)
    if unmatched:link_issues["unresolvedTemplateReferences"]=unmatched
    link_review={"templateIds":template_ids,"executionTemplateIds":execution_template_ids,
        "waylineIds":wayline_ids,"issues":link_issues,
        "documentedLinkageMatches":bool(folders and not link_issues and ns.startswith("{http://www.dji.com/wpmz/")),
        "nativeControllerCompatibilityVerified":False,
        "source":"https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/waylines-wpml.html"}
    if not folders:raise ValueError("KMZ_EMPTY_EXECUTION")
    routes=[]
    reference_missions=None
    if reference is not None:
        if not isinstance(reference,dict):raise ValueError("REFERENCE_OBJECT_REQUIRED")
        reference_missions=[s.get("mission") for s in reference.get("missions",[])] if reference.get("schema")=="tsd.forest.multi-sortie-plan/1" else [reference.get("mission",reference)]
        if len(reference_missions)!=len(folders):raise ValueError("REFERENCE_ROUTE_COUNT_MISMATCH")
        for mission in reference_missions:
            if not isinstance(mission,dict) or mission.get("schema")!="tsd.survey.simulation/1" or mission.get("simulationOnly") is not True:raise ValueError("REFERENCE_SIMULATION_REQUIRED")
    global_group_ids=Counter()
    for folder in folders:
        placemarks=folder.findall(KML+"Placemark")
        indices=[]
        heights=[];speeds=[];coordinates=[]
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
            coordinates.append(xyz[:2])
        if indices!=list(range(len(placemarks))):raise ValueError("KMZ_POINT_INDEX_SEQUENCE")
        actions=Counter(values(folder,"actionActuatorFunc"))
        triggers=Counter(values(folder,"actionTriggerType"))
        # Inspect declarations, without treating a vendor-specific or legacy group as executable.
        timed=0
        issues=Counter()
        modes=Counter()
        valid_timed_segments=Counter()
        groups=0
        within_waypoint_id_repeats=0
        point_photos=0
        photo_groups=0
        def integer(element,key):
            v=element.findtext(ns+key)
            if v is None or not re.fullmatch(r"[0-9]{1,5}",v):return None
            n=int(v)
            return n if n<=65535 else None
        for index,placemark in enumerate(placemarks):
            local_group_ids=Counter()
            for group in placemark.findall(ns+"actionGroup"):
                groups+=1
                gid=integer(group,"actionGroupId")
                start=integer(group,"actionGroupStartIndex")
                end=integer(group,"actionGroupEndIndex")
                mode=group.findtext(ns+"actionGroupMode")
                modes[mode or "missing"]+=1
                if gid is None:issues["missingOrInvalidGroupId"]+=1
                else:
                    global_group_ids[gid]+=1
                    if local_group_ids[gid]:within_waypoint_id_repeats+=1
                    local_group_ids[gid]+=1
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
            "withinWaypointRepeatedGroupIdOccurrences":within_waypoint_id_repeats,
            "arrivalPhotoGroups":point_photos,"declaredTimedSegmentCount":len(valid_timed_segments),
            "declaredTimedSegmentIndices":sorted(valid_timed_segments),"overlappingTimedSegmentCount":overlapping,
            "issues":dict(issues),"turnSuppressionVerified":False}
        declared_modes=[e.text for e in folder.findall(ns+"executeHeightMode")]
        mode=declared_modes[0] if len(declared_modes)==1 else None
        recognized=mode in ("WGS84","relativeToStartPoint","realTimeFollowSurface")
        relative=mode=="relativeToStartPoint"
        height_review={"declaredModes":declared_modes,"recognizedUniqueExecutionMode":recognized,
            "referencePlane":{"WGS84":"ellipsoid","relativeToStartPoint":"takeoff","realTimeFollowSurface":"real_time_surface"}.get(mode),
            "relativeModelBoundsApplicable":relative,
            "relativeModelOutsideCount":sum(not 20<=v<=120 for v in heights) if relative else None,
            "documentedDeviceModeSupport":documented_surface_support if mode=="realTimeFollowSurface" else None,
            "deviceHeightReferenceVerified":False,"actualGroundClearanceVerified":False}
        # Compare explicit local waypoint declarations only. No datum conversion or
        # flight-height certification is performed. Mapping polygons are not waypoint templates.
        tid=folder_id(folder,"templateId")
        matches=[f for f in template_folders if tid is not None and folder_id(f,"templateId")==tid]
        local_height_review={"status":"unresolved_template","comparedPoints":0,
            "coordinateMismatchCount":0,"heightMismatchCount":0,"unresolvedPointCount":0,
            "globalHeightComparedPoints":0,"localHeightComparedPoints":0,
            "unresolvedReasons":{},"globalHeightScopeCounts":{},
            "datumConversionVerified":False,"actualGroundClearanceVerified":False}
        def unique_text(element,key):
            found=element.findall(ns+key)
            return found[0].text if len(found)==1 else None
        def finite_number(value):
            try:n=float(value)
            except (ValueError,TypeError):return None
            return n if math.isfinite(n) else None
        def record_unresolved(reason):
            local_height_review["unresolvedPointCount"]+=1
            reasons=local_height_review["unresolvedReasons"]
            reasons[reason]=reasons.get(reason,0)+1
        if len(matches)==1:
            tf=matches[0]
            tp=tf.findall(KML+"Placemark")
            coordinate_params=tf.findall(ns+"waylineCoordinateSysParam")
            template_mode=unique_text(coordinate_params[0],"heightMode") if len(coordinate_params)==1 else None
            coordinate_mode=unique_text(coordinate_params[0],"coordinateMode") if len(coordinate_params)==1 else None
            local_height_review["templateHeightMode"]=template_mode
            if unique_text(tf,"templateType")!="waypoint":
                local_height_review["status"]="non_waypoint_template"
            elif coordinate_mode!="WGS84" or mode not in ("relativeToStartPoint","WGS84"):
                local_height_review["status"]="unsupported_or_ambiguous_reference"
            elif mode=="relativeToStartPoint" and template_mode!="relativeToStartPoint":
                local_height_review["status"]="different_height_reference"
            elif mode=="WGS84" and template_mode not in ("EGM96","relativeToStartPoint","aboveGroundLevel"):
                local_height_review["status"]="unsupported_or_ambiguous_reference"
            elif len(tp)!=len(placemarks) or [folder_id(q,"index") for q in tp]!=indices:
                local_height_review["status"]="point_count_or_index_mismatch"
            else:
                for i,q in enumerate(tp):
                    xy=q.findtext(KML+"Point/"+KML+"coordinates")
                    try:
                        xyz=[float(v) for v in xy.strip().split(",")]
                        valid_xy=len(xyz) in (2,3) and all(map(math.isfinite,xyz)) and -180<=xyz[0]<=180 and -90<=xyz[1]<=90
                    except (ValueError,AttributeError):valid_xy=False
                    if not valid_xy or any(abs(v-w)>1e-7 for v,w in zip(xyz[:2],coordinates[i])):
                        local_height_review["coordinateMismatchCount"]+=1
                        continue
                    flag=unique_text(q,"useGlobalHeight")
                    if flag=="1":
                        # Global height is documented relative to takeoff. Do not derive
                        # ellipsoid or AGL elevations or use stale point-local declarations.
                        global_fields=tf.findall(ns+"globalHeight")
                        all_globals=list(tf.iter(ns+"globalHeight"))
                        nested=coordinate_params[0].findall(ns+"globalHeight")
                        # Exact namespace and scope observed in the official SDK 1.0.0
                        # sample. This is read-only numeric comparison, not a format upgrade.
                        legacy_scope=ns=="{http://www.dji.com/wpmz/1.0.0}" and not global_fields and len(nested)==len(all_globals)==1
                        scope="legacy_coordinate_system" if legacy_scope else "direct_folder"
                        expected=None
                        if not relative or template_mode!="relativeToStartPoint":
                            reason="global_height_reference_not_comparable"
                        elif len(global_fields)>1:
                            reason="global_height_duplicate_direct_folder_fields"
                        elif len(all_globals)>1:
                            reason="global_height_ambiguous_scope"
                        elif legacy_scope:
                            expected=finite_number(nested[0].text)
                            reason="global_height_invalid_numeric_value"
                        elif len(global_fields)==1:
                            expected=finite_number(global_fields[0].text)
                            reason="global_height_invalid_numeric_value"
                        else:
                            reason="global_height_missing_direct_folder_field"
                        if expected is None:
                            record_unresolved(reason)
                            continue
                        local_height_review["globalHeightComparedPoints"]+=1
                        scopes=local_height_review["globalHeightScopeCounts"]
                        scopes[scope]=scopes.get(scope,0)+1
                    elif flag=="0":
                        h=finite_number(unique_text(q,"height"))
                        e=finite_number(unique_text(q,"ellipsoidHeight"))
                        if h is None or e is None:
                            record_unresolved("local_height_or_ellipsoid_missing_ambiguous_or_invalid")
                            continue
                        expected=h if relative else e
                        local_height_review["localHeightComparedPoints"]+=1
                    else:
                        record_unresolved("use_global_height_missing_ambiguous_or_invalid")
                        continue
                    local_height_review["comparedPoints"]+=1
                    if abs(expected-heights[i])>.01:
                        local_height_review["heightMismatchCount"]+=1
                if local_height_review["comparedPoints"]==len(placemarks) and not local_height_review["heightMismatchCount"]:
                    local_height_review["status"]="explicit_effective_values_match" if local_height_review["globalHeightComparedPoints"] else "explicit_local_values_match"
                else:
                    local_height_review["status"]="mismatch_or_unresolved"
        comparison=None
        if reference_missions is not None:
            mission=reference_missions[len(routes)]
            points=mission.get("waypoints")
            segments=mission.get("routeSegments")
            if not isinstance(points,list) or not 2<=len(points)<=200 or not isinstance(segments,list) or len(segments)!=len(points)-1:
                raise ValueError("REFERENCE_INVALID_WAYPOINTS_OR_SEGMENTS")
            expected=set()
            for i,seg in enumerate(segments):
                if not isinstance(seg,dict) or seg.get("fromIndex")!=i+1 or seg.get("toIndex")!=i+2 or seg.get("type") not in ("survey_straight","turn_transition"):
                    raise ValueError("REFERENCE_INVALID_SEGMENT")
                if seg.get("captureDuringSegment") is not (seg["type"]=="survey_straight"):raise ValueError("REFERENCE_CAPTURE_POLICY_MISMATCH")
                if seg["type"]=="survey_straight":expected.add(i)
            for i,p in enumerate(points):
                if not isinstance(p,dict) or p.get("index")!=i+1 or any(type(p.get(k)) not in (int,float) or not math.isfinite(p[k]) for k in ("lng","lat","heightM","speedMps")):
                    raise ValueError("REFERENCE_INVALID_POINT")
            count_match=len(points)==len(coordinates)
            coordinate_match=count_match and all(abs(p["lng"]-xy[0])<=1e-7 and abs(p["lat"]-xy[1])<=1e-7 for p,xy in zip(points,coordinates))
            height_match=count_match and mission.get("settings",{}).get("altitudeMode")=="takeoff" and relative and all(abs(p["heightM"]-h)<=.01 for p,h in zip(points,heights))
            speed_match=count_match and all(abs(p["speedMps"]-s)<=.001 for p,s in zip(points,speeds))
            actual=set(valid_timed_segments)
            comparison={"referenceWaypointCount":len(points),"waypointCountMatches":count_match,
                "coordinatesMatch":coordinate_match,"relativeHeightValuesMatch":height_match,"speedValuesMatch":speed_match,
                "expectedSurveySegments":len(expected),"missingTimedSegments":len(expected-actual),
                "timedNonSurveySegments":len(actual-expected),"declaredSegmentSetMatches":actual==expected,
                "declarationMatchesReference":bool(coordinate_match and height_match and speed_match and actual==expected and not issues and point_photos==0 and timed>0 and photo_groups==timed and ns.startswith("{http://www.dji.com/wpmz/")),
                "actualShutterIntervalVerified":False,"turnSuppressionVerified":False}
        routes.append({"waypointCount":len(placemarks),"withinTsdWaypointCap":2<=len(placemarks)<=200,
            "actions":dict(actions),"triggers":dict(triggers),"declaredTwoSecondPhotoGroups":timed,"actionGroupReview":segment_report,"referenceComparison":comparison,
            "heightModes":declared_modes,"heightReferenceReview":height_review,
            "templateLocalHeightReview":local_height_review,
            "executeHeightRangeM":[min(heights),max(heights)],"outsideTsdModelHeightCount":height_review["relativeModelOutsideCount"],
            "waypointSpeedRangeMps":[min(speeds),max(speeds)],"outsideTsdModelSpeedCount":sum(not 2<=v<=10 for v in speeds)})
    if any(n>1 for n in global_group_ids.values()):
        for route in routes:
            if route["referenceComparison"] is not None:route["referenceComparison"]["declarationMatchesReference"]=False
    # Classify the observed Fly-style declaration family separately from Pilot 2.
    # Author and enum declarations are file metadata, not proof of aircraft provenance.
    fly_family=(ns=="{http://www.uav.com/wpmz/1.0.2}" and values(template,"author")==["fly"]
        and consistent_device==("68","0") and all(camera_review[part]["droneInfo"] for part in ("template","waylines")))
    fly_review={"observedFlyDeclarationFamily":fly_family,
        "templateWaypointCount":sum(1 for _ in template.iter(KML+"Placemark")),
        "arrivalPhotoGroupCount":sum(r["actionGroupReview"]["arrivalPhotoGroups"] for r in routes),
        "parallelGroupCount":sum(r["actionGroupReview"]["groupModes"].get("parallel",0) for r in routes),
        "twoSecondTimedPhotoGroupCount":sum(r["declaredTwoSecondPhotoGroups"] for r in routes),
        "groupIdScopeReview":{"withinWaypointRepeatedOccurrences":sum(r["actionGroupReview"]["withinWaypointRepeatedGroupIdOccurrences"] for r in routes),
            "fileWideRepeatedOccurrences":sum(n-1 for n in global_group_ids.values() if n>1),
            "nativeGroupIdScopeVerified":False},
        "sourceDeviceModelVerified":False,"arrivalCaptureEquivalentToTimedCaptureVerified":False,
        "parallelActionEquivalentToSequenceVerified":False,"pilot2CompatibilityVerified":False}
    return {"schema":"tsd.forest.kmz-read-only-audit/1","sha256":hashlib.sha256(data).hexdigest(),
        "members":list(REQUIRED),"wpmlNamespace":next(iter(namespaces)),"routes":routes,
        "totalWaypoints":sum(r["waypointCount"] for r in routes),
        "allRoutesWithinTsdCap":all(r["withinTsdWaypointCap"] for r in routes),
        "actionGroupIdReview":{"distinctIds":len(global_group_ids),"repeatedIdOccurrences":sum(n-1 for n in global_group_ids.values() if n>1)},
        "modernActionGroupStructureMatches":ns.startswith("{http://www.dji.com/wpmz/") and all(not r["actionGroupReview"]["issues"] for r in routes) and all(n==1 for n in global_group_ids.values()),
        "legacyFlyDeclarationReview":fly_review,
        "cameraDeclarationReview":camera_review,"heightReferenceDocumentation":height_documentation,
        "templateWaylineLinkageReview":link_review,"missionConfigDeclarationReview":mission_config_review,
        "droneEnumValues":values(execution,"droneEnumValue"),
        "finishActions":values(execution,"finishAction"),
        "actualShutterIntervalVerified":False,"controllerCompatibilityVerified":False,
        "flightApproved":False,"simulationReviewOnly":True,
        "limitations":["Structural inspection only, not comprehensive DJI WPML schema validation.",
            "A declared trigger does not prove real camera timing, turn suppression, aircraft compatibility or obstacle clearance."]}

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("file",type=Path)
    p.add_argument("--reference",type=Path,help="Optional simulation JSON for read-only declaration comparison")
    a=p.parse_args()
    if a.file.stat().st_size>MAX_ARCHIVE:p.error("KMZ_ARCHIVE_SIZE")
    if a.reference and a.reference.stat().st_size>MAX_XML:p.error("REFERENCE_SIZE")
    reference=json.loads(a.reference.read_text(encoding="utf-8")) if a.reference else None
    print(json.dumps(audit_kmz(a.file.read_bytes(),reference),ensure_ascii=False,indent=2))

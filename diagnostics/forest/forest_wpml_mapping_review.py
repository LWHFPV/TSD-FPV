"""Offline WPML field mapping review; emits JSON, never an executable KMZ."""
import argparse
import json
import math
from pathlib import Path
from forest_overlap_review_v2 import CAMERA_PROFILES

PILOT2={"DJI Mavic 3E","DJI Mavic 3T","DJI Mavic 3M","DJI Matrice 4E"}
SOURCE="https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/common-element.html"
FLY_SOURCE="https://support.dji.com/help/content?customId=en-us03400007343&lang=en&re=US&spaceId=34"
DEVICE_SOURCE="https://developer.dji.com/doc/cloud-api-tutorial/cn/overview/product-support.html"
DEVICE_SOURCE_DATE="2026-10-14"
M3M_DEVICE_SOURCE="https://github.com/dji-sdk/Cloud-API-Doc/blob/master/docs/en/60.api-reference/00.dji-wpml/40.common-element.md"
# Documented identifiers only; no inference from product names or other SDK enums.
DOCUMENTED_DEVICES={
    "DJI Mavic 3E":(77,0,66,0),
    "DJI Mavic 3T":(77,1,67,0),
    "DJI Mavic 3M":(77,2,68,0),
    "DJI Matrice 4E":(99,0,88,0),
}
DEVICE_KEYS=("droneEnumValue","droneSubEnumValue","payloadEnumValue","payloadPositionIndex")
TEMPLATE_SOURCE="https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/template-kml.html"
# Official camera specifications, not a device-native WPML command mapping.
# lens, equivalent focal length (mm), selected still mode (MP), candidate template storage.
ENTERPRISE_RGB_SPECS={
    "M3E_WIDE_20MP":("wide",24,20,"wide"),
    "M3E_TELE_12MP":("tele",162,12,"zoom"),
    "M3T_WIDE_12MP":("wide",24,12,None),
    "M3T_TELE_12MP":("tele",162,12,None),
    "M3M_WIDE_20MP":("rgb",24,20,"visible"),
    "M4E_WIDE_20MP":("wide",24,20,"wide"),
    "M4E_MEDIUM_TELE_12MP":("medium_tele",70,12,"zoom"),
    "M4E_TELE_12MP":("tele",168,12,"zoom"),
}

# Manufacturer still-photo interval specifications, not verified WPML action timing.
# JPEG minimum seconds, JPEG+RAW minimum seconds (None = JPEG-only per product specs).
STILL_INTERVAL_SPECS={
    "M3E_WIDE_20MP":(0.7,3),"M3E_TELE_12MP":(0.7,None),
    "M3T_WIDE_12MP":(2,None),"M3T_TELE_12MP":(2,None),
    "M3M_WIDE_20MP":(0.7,3),
    "M4E_WIDE_20MP":(0.5,2),"M4E_MEDIUM_TELE_12MP":(0.5,None),
    "M4E_TELE_12MP":(0.5,None),
}

def lens_spec_review(pid, camera):
    spec=ENTERPRISE_RGB_SPECS.get(pid)
    if not spec:
        return None
    lens,focal,mp,storage=spec
    if camera["photoMP"]!=mp:
        raise ValueError("DOCUMENTED_CAMERA_MODE_MISMATCH")
    jpeg_min,raw_min=STILL_INTERVAL_SPECS[pid]
    m4e=camera["aircraft"]=="DJI Matrice 4E"
    m3t=camera["aircraft"]=="DJI Mavic 3T"
    return {"physicalLens":lens,"equivalentFocalLengthMm":focal,
        "documentedStillModeMP":mp,"documentedJpegInterval2s":jpeg_min<=2,
        "stillIntervalSpecification":{"jpegMinimumIntervalS":jpeg_min,"jpegPlusRawMinimumIntervalS":raw_min,
          "jpegPlusRawInterval2sDocumented":raw_min is not None and raw_min<=2,
          "documentedPhotoFormats":["JPEG","DNG"] if raw_min is not None else ["JPEG"],
          "jpegPlusRawModeDocumented":raw_min is not None,
          "jpegPlusRawIntervalStatus":"supported_at_2s" if raw_min is not None and raw_min<=2 else "minimum_exceeds_2s" if raw_min is not None else "jpeg_only",
          "selectedImageFileFormatVerified":False,"actualWaypointTimingVerified":False,
          "sourceType":"manufacturer_still_photography_specification"},
        "specificationSource":camera["source"],
        "templateImageFormatCandidate":storage,"templateFieldSource":TEMPLATE_SOURCE,
        "takePhotoActionLensFieldDocumentedForAircraft":m4e,
        "actionFieldSource":SOURCE,"opticalSelectionCommandVerified":False,
        "deviceSpecificStorageReview":{"source":"https://github.com/dji-sdk/Mobile-SDK-Android-V5/issues/635","supportReportedImageFormatTokens":["visable","ir"],"documentedVisibleTokenSpellingConflict":True,"waypointPayloadLensIndexSupported":False,"exactStorageTokenVerified":False} if m3t else None,
        "actualTimedCaptureVerified":False,"rgbOnlyCaptureVerified":False}


def number(v,lo,hi):
    return type(v) in (int,float) and math.isfinite(v) and lo<=v<=hi

def map_mission(m, terrain=None):
    if not isinstance(m,dict) or m.get("schema")!="tsd.survey.simulation/1" or m.get("simulationOnly") is not True:
        raise ValueError("SIMULATION_REFERENCE_REQUIRED")
    aircraft=m.get("aircraft")
    camera=CAMERA_PROFILES.get(m.get("cameraProfile"))
    if not camera or camera["aircraft"]!=aircraft or camera["photoMP"] not in (12,20):
        raise ValueError("RGB_CAMERA_PROFILE_MISMATCH")
    s=m["settings"]; p=m["photoPlan"]; evidence=m["evidence"]
    if s.get("photoMP")!=camera["photoMP"] or s.get("photoIntervalS")!=2 or s.get("gimbalPitchDeg")!=-90 or s.get("batteryLimitPct")!=60 or s.get("end")!="home":
        raise ValueError("SIMULATION_SETTINGS_MISMATCH")
    if evidence.get("canopyVerified") is not False or "batteryEstimatePct" not in evidence or evidence["batteryEstimatePct"] is not None:
        raise ValueError("UNVERIFIED_EVIDENCE_REQUIRED")
    if p.get("triggerMode")!="timed_straight_leg" or p.get("intervalS")!=2 or p.get("actualShutterIntervalVerified") is not False or p.get("captureDuringTurns") is not False or p.get("waypointPhotoCommands")!=0:
        raise ValueError("TIMED_PHOTO_POLICY_MISMATCH")
    wp=m["waypoints"]; seg=m["routeSegments"]
    if not isinstance(wp,list) or not 2<=len(wp)<=200 or len(seg)!=len(wp)-1:raise ValueError("WAYPOINT_COUNT_MISMATCH")
    if s.get("altitudeMode") not in ("takeoff","agl"):raise ValueError("UNKNOWN_HEIGHT_REFERENCE")
    for i,w in enumerate(wp):
        if w.get("index")!=i+1 or w.get("action")!="none" or not all(number(w.get(k),lo,hi) for k,lo,hi in (("lat",-90,90),("lng",-180,180),("heightM",20,120),("speedMps",2,10))):
            raise ValueError("INVALID_REFERENCE_WAYPOINT")
    expected=set()
    for i,x in enumerate(seg):
        if x.get("fromIndex")!=i+1 or x.get("toIndex")!=i+2 or x.get("type") not in ("survey_straight","turn_transition") or x.get("captureDuringSegment") is not (x["type"]=="survey_straight"):
            raise ValueError("INVALID_REFERENCE_SEGMENT")
        if not number(x.get("speedMps"),2,10) or abs(x["speedMps"]-wp[i+1]["speedMps"])>1e-6:raise ValueError("SEGMENT_SPEED_MISMATCH")
        if x["type"]=="survey_straight":expected.add(i)
    rows=p["rows"]; events=p["events"]
    if not isinstance(rows,list) or not rows or not isinstance(events,list) or len(events)!=len(wp):
        raise ValueError("INVALID_PHOTO_ROWS")
    groups=[]; seen=[]; covered=set()
    for i,row in enumerate(rows):
        indices=row.get("waypointIndices")
        if row.get("row")!=i+1 or not isinstance(indices,list) or len(indices)<2 or any(type(v) is not int for v in indices) or indices!=list(range(indices[0],indices[-1]+1)) or not 1<=indices[0]<=indices[-1]<=len(wp):
            raise ValueError("INVALID_PHOTO_ROW")
        for j,n in enumerate(indices):
            ev=events[n-1]
            if ev.get("waypointIndex")!=n or ev.get("row")!=i+1 or ev.get("sequence")!=j+1 or ev.get("elapsedS")!=j*2 or ev.get("mode")!="timed_straight_leg":
                raise ValueError("INVALID_PHOTO_EVENT")
        seen.extend(indices)
        covered.update(range(indices[0]-1,indices[-1]-1))
        groups.append({"row":i+1,"referenceStartIndex":indices[0],"referenceEndIndex":indices[-1],
          "candidateWpmlStartIndex":indices[0]-1,"candidateWpmlEndIndex":indices[-1]-1,
          "modeledIntervalS":2,"modelEventCount":len(indices)})
    if seen!=list(range(1,len(wp)+1)) or covered!=expected:raise ValueError("PHOTO_ROW_SEGMENT_MISMATCH")
    enterprise=aircraft in PILOT2
    blockers=["ACTUAL_CONTROLLER_IMPORT_UNVERIFIED","ACTUAL_SHUTTER_AND_TURN_BEHAVIOR_UNVERIFIED",
        "TAKEOFF_TRANSIT_RTH_AND_OBSTACLE_CLEARANCE_UNVERIFIED","ACTUAL_BATTERY_LIMIT_UNVERIFIED",
        "CURRENT_AIRSPACE_AND_WEATHER_UNVERIFIED","DEVICE_NATIVE_TEMPLATE_AND_FIRMWARE_UNVERIFIED",
        "CAMERA_LENS_MAPPING_UNVERIFIED"]
    documented=DOCUMENTED_DEVICES.get(aircraft)
    device_review={"documentedIdentifiers":dict(zip(DEVICE_KEYS,documented)) if documented else None,
        "source":M3M_DEVICE_SOURCE if aircraft=="DJI Mavic 3M" else DEVICE_SOURCE if documented else None,
        "sourcePublicationDate":DEVICE_SOURCE_DATE if documented and aircraft!="DJI Mavic 3M" else None,
        "nativeTemplateMatched":False,"firmwareMatched":False}
    if not documented:blockers.append("OFFICIAL_DEVICE_IDENTIFIERS_NOT_ESTABLISHED")
    if not enterprise:
        blockers.append("DJI_FLY_EXTERNAL_ROUTE_IMPORT_NOT_OFFICIALLY_SUPPORTED")
        blockers.append("FLY_ARRIVAL_CAPTURE_NOT_EQUIVALENT_TO_TIMED_STRAIGHT_LEG")
        blockers.append("FLY_PARALLEL_ACTION_SEMANTICS_UNVERIFIED")
        blockers.append("FLY_MODEL_IDENTITY_NOT_ESTABLISHED_BY_ENUM_PAIR_OR_NAMESPACE")
    # Historical Rev67/68 records are independent sample observations, not
    # authenticated exports. Do not infer the selected aircraft from enum 68/0
    # or choose its output namespace on the basis of those records.
    if not enterprise:
        device_review["consumerProfileEvidence"]={
            "observedEnumPair":[68,0],
            "userSampleNamespace":"http://www.uav.com/wpmz/1.0.2",
            "historicalPublicSampleClaims":[
                {"claimedModel":"DJI Air 3","namespace":"http://www.dji.com/wpmz/1.0.2",
                 "source":"https://github.com/VeronicaTollenaar/UAV_grid",
                 "sourceSha256":"29a6e490023cb1f08ea2794a5d22a5130b28d71b947220c9b834c09db1809079",
                 "record":"TSD Rev68","nativeOriginVerified":False},
                {"claimedModel":"DJI Mini 5 Pro","namespace":"http://www.uav.com/wpmz/1.0.2",
                 "source":"https://github.com/jedrula/dji-waypoints",
                 "sourceSha256":"c30272f39535e2bbe81a784f18e50a06183bb22d97029fef8e492b35698aff18",
                 "record":"TSD Rev67","nativeOriginVerified":False}],
            "enumPairUniquelyIdentifiesTarget":False,
            "targetOutputNamespaceVerified":False,
            "targetOutputNamespace":None,"selectedAircraftIdentityVerified":False}
    capture_contract={
        "targetFamily":"pilot2_enterprise" if enterprise else "fly_consumer",
        "requiredModel":{"triggerMode":"timed_straight_leg","intervalS":2,"captureDuringTurns":False},
        "candidateWpmlRowIndicesAreNativeCommands":False,
        "referenceEvidence":"official_wpml_documentation" if enterprise else "two_user_supplied_fly_style_archives",
        "observedFlySource":{"namespace":"http://www.uav.com/wpmz/1.0.2",
            "archiveCount":2,"waypointCount":284,"arrivalPhotoActions":284,
            "parallelReachPointGroups":566,"intervalTriggerCount":0,
            "templateWaypointCount":0,"sourceDeviceModelVerified":False,
            "sourceFirmwareVerified":False} if not enterprise else None,
        "captureModeEquivalent":False,"targetCommandMappingVerified":False,
        "actualShutterIntervalVerified":False,"actualTurnSuppressionVerified":False,
        "executableExportAllowed":False}
    # Storage selection does not establish optical focal length or physical lens switching.
    lens_category=None
    if documented and aircraft not in ("DJI Mavic 3M","DJI Mavic 3T"):
        lens_category="wide" if "_WIDE_" in m["cameraProfile"] else "zoom" if "_TELE_" in m["cameraProfile"] else None
    lens_review={"documentedStorageCategory":lens_category,"storageCategorySource":SOURCE if lens_category else None,
        "exactOpticalLensVerified":False,"actualImageResolutionVerified":False,"multiSpectralMappingVerified":False}
    lens_review["manufacturerSpecification"]=lens_spec_review(m["cameraProfile"],camera)
    if aircraft=="DJI Mavic 3M":blockers.append("MULTISPECTRAL_RGB_NATIVE_TEMPLATE_REQUIRED")
    if aircraft=="DJI Mavic 3T":blockers.append("M3T_VISIBLE_STORAGE_AND_PHYSICAL_LENS_NATIVE_TEMPLATE_REQUIRED")
    if aircraft=="DJI Matrice 4E" and lens_category=="zoom":
        blockers.append("ZOOM_STORAGE_DOES_NOT_DISTINGUISH_MEDIUM_TELE_AND_TELE")
    if s["altitudeMode"]=="agl":blockers.append("AGL_TO_DEVICE_HEIGHT_REFERENCE_UNVERIFIED")
    # No incoming review field can authorize operational altitude conversion.
    raw=terrain.get("verticalReferenceReview") if isinstance(terrain,dict) else None
    declarations=raw.get("demVerticalReferenceDeclarations") if isinstance(raw,dict) else None
    declarations={k:v for k,v in declarations.items() if k in ("verticalDatum","verticalCRS","verticalCrs","verticalReference","geoidModel","elevationDatum") and isinstance(v,str) and v.strip()} if isinstance(declarations,dict) else {}
    altitude_review={"referenceEvidencePresent":isinstance(raw,dict),
        "demVerticalReferenceDeclarations":declarations,
        "verticalReferenceStatus":"declared_unverified" if declarations else "unknown",
        "absoluteWpmlAltitudeConversionAllowed":False,
        "geoidTransformationVerified":False,"controllerTakeoffDatumVerified":False,
        "relativeHeightCandidateOnly":s["altitudeMode"]=="takeoff"}
    blockers.append("ABSOLUTE_ALTITUDE_DATUM_CONVERSION_UNVERIFIED")
    return {"aircraft":aircraft,"cameraProfile":m["cameraProfile"],"photoMP":camera["photoMP"],
        "targetApplication":"DJI Pilot 2" if enterprise else "DJI Fly",
        "officialEnterpriseWpmlDocumented":enterprise,
        "officialSource":SOURCE if enterprise else FLY_SOURCE,
        "waypointCount":len(wp),"surveySegmentCount":len(expected),"turnSegmentCount":len(seg)-len(expected),
        "modeledPhotoEventCount":len(events),"rowMapping":groups,
        "candidateHeightMode":"relativeToStartPoint" if s["altitudeMode"]=="takeoff" else None,
        "indexMappingVerified":True,"photoRowMappingVerified":True,"blockers":blockers,
        "deviceIdentifierReview":device_review,"lensStorageReview":lens_review,
        "captureContractReview":capture_contract,
        "altitudeReferenceReview":altitude_review,
        "documentedDeviceIdentifiersAvailable":documented is not None,
        "deviceEnumMappingVerified":False,"lensMappingVerified":False,
        "actualShutterIntervalVerified":False,"controllerCompatibilityVerified":False,"flightApproved":False,
        "executableKmzGenerated":False}

def build_review(reference):
    if not isinstance(reference,dict):raise ValueError("REFERENCE_OBJECT_REQUIRED")
    if reference.get("schema")=="tsd.forest.multi-sortie-plan/1":
        if reference.get("simulationOnly") is not True or reference.get("flightApproved") is not False or reference.get("batteryEstimatePct","missing") is not None or reference.get("canopyVerified") is not False:
            raise ValueError("MULTI_SORTIE_SAFETY_CONTRACT")
        missions=reference.get("missions")
        if not isinstance(missions,list) or not 1<=len(missions)<=64 or reference.get("missionCount")!=len(missions):
            raise ValueError("MULTI_SORTIE_COUNT_MISMATCH")
        mapped=[map_mission(s["mission"],s.get("terrain")) for s in missions]
        if reference.get("totalWaypointCount")!=sum(s["waypointCount"] for s in mapped):raise ValueError("MULTI_SORTIE_WAYPOINT_COUNT_MISMATCH")
    else:
        mapped=[map_mission(reference.get("mission",reference),reference.get("terrain") if "mission" in reference else None)]
    return {"schema":"tsd.forest.wpml-mapping-review/1","simulationReviewOnly":True,
        "missionCount":len(mapped),"totalWaypointCount":sum(s["waypointCount"] for s in mapped),
        "missions":mapped,"executableKmzGenerated":False,"controllerCompatibilityVerified":False,"flightApproved":False,
        "limitations":["Offline index and photo-row mapping only; no executable WPML or controller file is produced.",
            "Manufacturer identifier documentation is not a device-native compatibility test; actual camera timing, row endpoints, optical lens selection and RTH configuration remain unverified.",
            "Consumer DJI Fly files must not be treated as interchangeable with official enterprise WPML."]}

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference",type=Path)
    args=parser.parse_args()
    if args.reference.stat().st_size>24*1024*1024:parser.error("REFERENCE_SIZE")
    print(json.dumps(build_review(json.loads(args.reference.read_text(encoding="utf-8"))),ensure_ascii=False,indent=2))

import copy
import unittest
from forest_wpml_mapping_review import build_review
from forest_overlap_review_v2 import CAMERA_PROFILES

def sample(pid="AIR3_WIDE_12MP"):
    cam=CAMERA_PROFILES[pid]
    return {"schema":"tsd.survey.simulation/1","simulationOnly":True,"aircraft":cam["aircraft"],"cameraProfile":pid,
        "settings":{"photoMP":cam["photoMP"],"photoIntervalS":2,"gimbalPitchDeg":-90,"batteryLimitPct":60,"end":"home","altitudeMode":"takeoff"},
        "evidence":{"canopyVerified":False,"batteryEstimatePct":None},
        "waypoints":[{"index":i+1,"lat":37,"lng":127+i*.0001,"heightM":60,"speedMps":5,"action":"none"} for i in range(4)],
        "routeSegments":[{"fromIndex":i+1,"toIndex":i+2,"speedMps":5,"type":"turn_transition" if i==1 else "survey_straight","captureDuringSegment":i!=1} for i in range(3)],
        "photoPlan":{"triggerMode":"timed_straight_leg","intervalS":2,"actualShutterIntervalVerified":False,"captureDuringTurns":False,"waypointPhotoCommands":0,
          "events":[{"waypointIndex":i+1,"row":i//2+1,"sequence":i%2+1,"elapsedS":i%2*2,"mode":"timed_straight_leg"} for i in range(4)],
          "rows":[{"row":1,"waypointIndices":[1,2]},{"row":2,"waypointIndices":[3,4]}]}}

class WpmlMappingTests(unittest.TestCase):
    def test_all_rgb_profiles(self):
        profiles=[k for k,p in CAMERA_PROFILES.items() if p["photoMP"] in (12,20)]
        self.assertEqual(len(profiles),25)
        for pid in profiles:
            with self.subTest(profile=pid):
                r=build_review(sample(pid));m=r["missions"][0]
                self.assertFalse(r["executableKmzGenerated"])
                self.assertFalse(r["flightApproved"])
                self.assertEqual(m["surveySegmentCount"],2)
                self.assertEqual(m["turnSegmentCount"],1)
                self.assertEqual([(g["candidateWpmlStartIndex"],g["candidateWpmlEndIndex"]) for g in m["rowMapping"]],[(0,1),(2,3)])
                self.assertEqual(m["modeledPhotoEventCount"],4)
    def test_fly_separated_from_pilot2(self):
        a=build_review(sample())["missions"][0];b=build_review(sample("M3E_WIDE_20MP"))["missions"][0]
        self.assertEqual(a["targetApplication"],"DJI Fly")
        self.assertIn("DJI_FLY_EXTERNAL_ROUTE_IMPORT_NOT_OFFICIALLY_SUPPORTED",a["blockers"])
        self.assertEqual(b["targetApplication"],"DJI Pilot 2")
        self.assertTrue(b["officialEnterpriseWpmlDocumented"])
        self.assertFalse(b["deviceEnumMappingVerified"])
    def test_documented_device_identifiers_are_not_native_compatibility(self):
        for pid,expected in [
            ("M3E_WIDE_20MP",(77,0,66,0)),
            ("M3T_WIDE_12MP",(77,1,67,0)),
            ("M4E_WIDE_20MP",(99,0,88,0))]:
            with self.subTest(profile=pid):
                r=build_review(sample(pid))["missions"][0]
                self.assertTrue(r["documentedDeviceIdentifiersAvailable"])
                d=r["deviceIdentifierReview"]
                self.assertEqual(tuple(d["documentedIdentifiers"][k] for k in ("droneEnumValue","droneSubEnumValue","payloadEnumValue","payloadPositionIndex")),expected)
                self.assertEqual(d["sourcePublicationDate"],"2026-10-14")
                self.assertFalse(d["nativeTemplateMatched"])
                self.assertFalse(d["firmwareMatched"])
                self.assertFalse(r["deviceEnumMappingVerified"])
                self.assertFalse(r["flightApproved"])
    def test_m3m_documented_identifiers_do_not_approve_native_lens_or_import(self):
        r=build_review(sample("M3M_WIDE_20MP"))["missions"][0]
        d=r["deviceIdentifierReview"]
        self.assertEqual(tuple(d["documentedIdentifiers"][k] for k in ("droneEnumValue","droneSubEnumValue","payloadEnumValue","payloadPositionIndex")),(77,2,68,0))
        self.assertIn("dji-sdk/Cloud-API-Doc",d["source"])
        self.assertIsNone(d["sourcePublicationDate"])
        self.assertTrue(r["documentedDeviceIdentifiersAvailable"])
        self.assertNotIn("OFFICIAL_DEVICE_IDENTIFIERS_NOT_ESTABLISHED",r["blockers"])
        self.assertIn("MULTISPECTRAL_RGB_NATIVE_TEMPLATE_REQUIRED",r["blockers"])
        self.assertIsNone(r["lensStorageReview"]["documentedStorageCategory"])
        for key in ("deviceEnumMappingVerified","lensMappingVerified","controllerCompatibilityVerified","executableKmzGenerated","flightApproved"):
            self.assertFalse(r[key])
    def test_missing_fly_identifiers_remain_null(self):
        for pid in ("AIR3_WIDE_12MP","M3PRO_WIDE_20MP"):
            with self.subTest(profile=pid):
                r=build_review(sample(pid))["missions"][0]
                self.assertIsNone(r["deviceIdentifierReview"]["documentedIdentifiers"])
                self.assertFalse(r["documentedDeviceIdentifiersAvailable"])
                self.assertIn("OFFICIAL_DEVICE_IDENTIFIERS_NOT_ESTABLISHED",r["blockers"])
    def test_storage_category_does_not_verify_optical_lens(self):
        for pid,category in [("M3E_WIDE_20MP","wide"),("M3E_TELE_12MP","zoom"),("M4E_MEDIUM_TELE_12MP","zoom"),("M4E_TELE_12MP","zoom"),("M3M_WIDE_20MP",None)]:
            with self.subTest(profile=pid):
                r=build_review(sample(pid))["missions"][0]
                self.assertEqual(r["lensStorageReview"]["documentedStorageCategory"],category)
                self.assertFalse(r["lensStorageReview"]["exactOpticalLensVerified"])
                self.assertFalse(r["lensStorageReview"]["actualImageResolutionVerified"])
                self.assertFalse(r["lensMappingVerified"])
    def test_enterprise_rgb_camera_specification_evidence(self):
        for pid,lens,focal,mp,storage in (
            ("M3E_WIDE_20MP","wide",24,20,"wide"),("M3E_TELE_12MP","tele",162,12,"zoom"),
            ("M3T_WIDE_12MP","wide",24,12,None),("M3T_TELE_12MP","tele",162,12,None),
            ("M3M_WIDE_20MP","rgb",24,20,"visible"),
            ("M4E_WIDE_20MP","wide",24,20,"wide"),
            ("M4E_MEDIUM_TELE_12MP","medium_tele",70,12,"zoom"),("M4E_TELE_12MP","tele",168,12,"zoom")):
            with self.subTest(profile=pid):
                r=build_review(sample(pid))["missions"][0]
                s=r["lensStorageReview"]["manufacturerSpecification"]
                self.assertEqual((s["physicalLens"],s["equivalentFocalLengthMm"],s["documentedStillModeMP"],s["templateImageFormatCandidate"]),(lens,focal,mp,storage))
                self.assertTrue(s["documentedJpegInterval2s"])
                self.assertEqual(s["takePhotoActionLensFieldDocumentedForAircraft"],pid.startswith("M4E_"))
                self.assertEqual(s["specificationSource"],CAMERA_PROFILES[pid]["source"])
                for k in ("opticalSelectionCommandVerified","actualTimedCaptureVerified","rgbOnlyCaptureVerified"):
                    self.assertFalse(s[k])
                self.assertFalse(r["lensMappingVerified"])
    def test_zoom_storage_does_not_distinguish_m4e_lenses(self):
        a,b=[build_review(sample(pid))["missions"][0] for pid in ("M4E_MEDIUM_TELE_12MP","M4E_TELE_12MP")]
        for r in (a,b):
            self.assertIn("ZOOM_STORAGE_DOES_NOT_DISTINGUISH_MEDIUM_TELE_AND_TELE",r["blockers"])
            self.assertEqual(r["lensStorageReview"]["documentedStorageCategory"],"zoom")
            self.assertFalse(r["lensMappingVerified"])
        self.assertNotEqual(a["lensStorageReview"]["manufacturerSpecification"]["equivalentFocalLengthMm"],b["lensStorageReview"]["manufacturerSpecification"]["equivalentFocalLengthMm"])
    def test_consumer_camera_never_assigned_enterprise_action_evidence(self):
        r=build_review(sample("AIR3_WIDE_12MP"))["missions"][0]
        self.assertIsNone(r["lensStorageReview"]["manufacturerSpecification"])
        self.assertFalse(r["controllerCompatibilityVerified"])
    def test_agl_not_mapped_implicitly(self):
        m=sample();m["settings"]["altitudeMode"]="agl"
        r=build_review(m)["missions"][0]
        self.assertIsNone(r["candidateHeightMode"])
        self.assertIn("AGL_TO_DEVICE_HEIGHT_REFERENCE_UNVERIFIED",r["blockers"])
    def test_reject_capture_on_turn(self):
        m=sample();m["routeSegments"][1]["captureDuringSegment"]=True
        with self.assertRaisesRegex(ValueError,"INVALID_REFERENCE_SEGMENT"):build_review(m)
    def test_reject_row_crossing_turn(self):
        m=sample();m["photoPlan"]["rows"]=[{"row":1,"waypointIndices":[1,2,3,4]}]
        for i,e in enumerate(m["photoPlan"]["events"]):e.update(row=1,sequence=i+1,elapsedS=i*2)
        with self.assertRaisesRegex(ValueError,"PHOTO_ROW_SEGMENT_MISMATCH"):build_review(m)
    def test_reject_missing_event(self):
        m=sample();m["photoPlan"]["events"].pop()
        with self.assertRaisesRegex(ValueError,"INVALID_PHOTO_ROWS"):build_review(m)
    def test_reject_wrong_camera(self):
        m=sample();m["aircraft"]="DJI Mavic 3E"
        with self.assertRaisesRegex(ValueError,"RGB_CAMERA_PROFILE_MISMATCH"):build_review(m)
    def test_reject_operational_reference(self):
        m=sample();m["simulationOnly"]=False
        with self.assertRaisesRegex(ValueError,"SIMULATION_REFERENCE_REQUIRED"):build_review(m)
    def test_reject_nonnull_battery(self):
        m=sample();m["evidence"]["batteryEstimatePct"]=20
        with self.assertRaisesRegex(ValueError,"UNVERIFIED_EVIDENCE_REQUIRED"):build_review(m)
    def test_multi_sortie_separation(self):
        r=build_review({"schema":"tsd.forest.multi-sortie-plan/1","simulationOnly":True,"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False,"missionCount":2,"totalWaypointCount":8,"missions":[{"mission":sample()},{"mission":sample()}]})
        self.assertEqual(r["missionCount"],2)
        self.assertEqual(r["totalWaypointCount"],8)
        self.assertFalse(r["executableKmzGenerated"])

    def test_missing_vertical_evidence_does_not_enable_absolute_export(self):
        r=build_review(sample())["missions"][0]
        v=r["altitudeReferenceReview"]
        self.assertFalse(v["referenceEvidencePresent"])
        self.assertEqual(v["verticalReferenceStatus"],"unknown")
        self.assertTrue(v["relativeHeightCandidateOnly"])
        self.assertFalse(v["absoluteWpmlAltitudeConversionAllowed"])
        self.assertIn("ABSOLUTE_ALTITUDE_DATUM_CONVERSION_UNVERIFIED",r["blockers"])
    def test_declared_or_forged_vertical_evidence_is_not_operational_approval(self):
        for raw in ({"demVerticalReferenceDeclarations":{"verticalDatum":"EGM96"}},{"demVerticalReferenceDeclarations":{"verticalDatum":"EGM96"},"geoidTransformationVerified":True,"controllerTakeoffDatumVerified":True,"absoluteWpmlAltitudeConversionAllowed":True}):
            r=build_review({"mission":sample("M3E_WIDE_20MP"),"terrain":{"verticalReferenceReview":raw}})["missions"][0]
            v=r["altitudeReferenceReview"]
            self.assertTrue(v["referenceEvidencePresent"])
            self.assertEqual(v["verticalReferenceStatus"],"declared_unverified")
            self.assertEqual(v["demVerticalReferenceDeclarations"],{"verticalDatum":"EGM96"})
            for key in ("absoluteWpmlAltitudeConversionAllowed","geoidTransformationVerified","controllerTakeoffDatumVerified"):
                self.assertFalse(v[key])
            self.assertFalse(r["flightApproved"])
    def test_multi_sortie_vertical_evidence_remains_per_mission(self):
        a=sample();b=sample();b["settings"]["altitudeMode"]="agl"
        r=build_review({"schema":"tsd.forest.multi-sortie-plan/1","simulationOnly":True,"flightApproved":False,"batteryEstimatePct":None,"canopyVerified":False,"missionCount":2,"totalWaypointCount":8,"missions":[{"mission":a,"terrain":{"verticalReferenceReview":{"demVerticalReferenceDeclarations":{}}}},{"mission":b}]})
        v,w=[m["altitudeReferenceReview"] for m in r["missions"]]
        self.assertTrue(v["referenceEvidencePresent"])
        self.assertFalse(w["referenceEvidencePresent"])
        self.assertFalse(w["relativeHeightCandidateOnly"])
        self.assertFalse(w["absoluteWpmlAltitudeConversionAllowed"])

    def test_m3t_support_response_does_not_promote_visible_storage_to_optical_lens_selection(self):
        for pid in ("M3T_WIDE_12MP","M3T_TELE_12MP"):
            r=build_review(sample(pid))["missions"][0]
            lens=r["lensStorageReview"]
            s=lens["manufacturerSpecification"]
            v=s["deviceSpecificStorageReview"]
            self.assertIsNone(lens["documentedStorageCategory"])
            self.assertIsNone(s["templateImageFormatCandidate"])
            self.assertFalse(v["waypointPayloadLensIndexSupported"])
            self.assertEqual(v["supportReportedImageFormatTokens"],["visable","ir"])
            self.assertTrue(v["documentedVisibleTokenSpellingConflict"])
            self.assertFalse(v["exactStorageTokenVerified"])
            self.assertIn("M3T_VISIBLE_STORAGE_AND_PHYSICAL_LENS_NATIVE_TEMPLATE_REQUIRED",r["blockers"])
            self.assertFalse(r["lensMappingVerified"])
            self.assertFalse(r["flightApproved"])

    def test_manufacturer_two_second_interval_depends_on_file_format(self):
        expected={"M3E_WIDE_20MP":(0.7,3,False),"M3E_TELE_12MP":(0.7,None,False),
            "M3T_WIDE_12MP":(2,None,False),"M3T_TELE_12MP":(2,None,False),
            "M3M_WIDE_20MP":(0.7,3,False),"M4E_WIDE_20MP":(0.5,2,True),
            "M4E_MEDIUM_TELE_12MP":(0.5,None,False),"M4E_TELE_12MP":(0.5,None,False)}
        for pid,(jpeg,raw,supported) in expected.items():
            with self.subTest(profile=pid):
                m=build_review(sample(pid))["missions"][0]
                s=m["lensStorageReview"]["manufacturerSpecification"]
                v=s["stillIntervalSpecification"]
                self.assertEqual((v["jpegMinimumIntervalS"],v["jpegPlusRawMinimumIntervalS"],v["jpegPlusRawInterval2sDocumented"]),(jpeg,raw,supported))
                self.assertEqual(v["documentedPhotoFormats"],["JPEG","DNG"] if raw is not None else ["JPEG"])
                self.assertEqual(v["jpegPlusRawModeDocumented"],raw is not None)
                self.assertEqual(v["jpegPlusRawIntervalStatus"],"supported_at_2s" if supported else "minimum_exceeds_2s" if raw is not None else "jpeg_only")
                self.assertTrue(s["documentedJpegInterval2s"])
                self.assertFalse(v["selectedImageFileFormatVerified"])
                self.assertFalse(v["actualWaypointTimingVerified"])
                self.assertFalse(m["actualShutterIntervalVerified"])
                self.assertFalse(m["flightApproved"])

    def test_target_capture_contract_distinguishes_user_fly_evidence_from_enterprise(self):
        for pid in ("AIR3_WIDE_12MP","M3E_WIDE_20MP"):
            with self.subTest(profile=pid):
                m=build_review(sample(pid))["missions"][0]
                v=m["captureContractReview"]
                self.assertEqual(v["requiredModel"],{"triggerMode":"timed_straight_leg","intervalS":2,"captureDuringTurns":False})
                for k in ("candidateWpmlRowIndicesAreNativeCommands","captureModeEquivalent","targetCommandMappingVerified","actualShutterIntervalVerified","actualTurnSuppressionVerified","executableExportAllowed"):
                    self.assertFalse(v[k])
                if pid.startswith("AIR3"):
                    self.assertEqual(v["targetFamily"],"fly_consumer")
                    self.assertEqual(v["observedFlySource"]["arrivalPhotoActions"],284)
                    self.assertEqual(v["observedFlySource"]["intervalTriggerCount"],0)
                    self.assertFalse(v["observedFlySource"]["sourceDeviceModelVerified"])
                    self.assertIn("FLY_ARRIVAL_CAPTURE_NOT_EQUIVALENT_TO_TIMED_STRAIGHT_LEG",m["blockers"])
                else:
                    self.assertEqual(v["targetFamily"],"pilot2_enterprise")
                    self.assertIsNone(v["observedFlySource"])
                self.assertFalse(m["flightApproved"])

    def test_consumer_enum_pair_does_not_establish_aircraft_or_output_namespace(self):
        for pid,cam in CAMERA_PROFILES.items():
            if cam["photoMP"] not in (12,20):continue
            with self.subTest(profile=pid):
                m=build_review(sample(pid))["missions"][0]
                dev=m["deviceIdentifierReview"]
                if m["targetApplication"]=="DJI Fly":
                    v=dev["consumerProfileEvidence"]
                    self.assertEqual(v["observedEnumPair"],[68,0])
                    self.assertEqual({p["claimedModel"] for p in v["historicalPublicSampleClaims"]},{"DJI Air 3","DJI Mini 5 Pro"})
                    self.assertEqual(len({p["namespace"] for p in v["historicalPublicSampleClaims"]}),2)
                    self.assertTrue(all(p["nativeOriginVerified"] is False for p in v["historicalPublicSampleClaims"]))
                    self.assertIsNone(v["targetOutputNamespace"])
                    self.assertIsNone(dev["documentedIdentifiers"])
                    self.assertFalse(v["selectedAircraftIdentityVerified"])
                    self.assertFalse(v["targetOutputNamespaceVerified"])
                    self.assertFalse(v["enumPairUniquelyIdentifiesTarget"])
                    self.assertIn("FLY_MODEL_IDENTITY_NOT_ESTABLISHED_BY_ENUM_PAIR_OR_NAMESPACE",m["blockers"])
                else:
                    self.assertNotIn("consumerProfileEvidence",dev)
                self.assertFalse(m["executableKmzGenerated"])

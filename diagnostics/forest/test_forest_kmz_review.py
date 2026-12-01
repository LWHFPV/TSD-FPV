import io
import unittest
import zipfile
from forest_kmz_review import audit_kmz

def sample(count=2,namespace="http://www.dji.com/wpmz/1.0.2",interval=None,height=60,indices=None,extra=None,doctype=False,missing=False):
    header=f'<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="{namespace}"><Document>'
    footer="</Document></kml>"
    config="<wpml:missionConfig><wpml:droneInfo><wpml:droneEnumValue>68</wpml:droneEnumValue></wpml:droneInfo><wpml:finishAction>goHome</wpml:finishAction></wpml:missionConfig>"
    template=header+config+footer
    trigger="<wpml:actionTriggerType>reachPoint</wpml:actionTriggerType>" if interval is None else f"<wpml:actionTriggerType>multipleTiming</wpml:actionTriggerType><wpml:actionTriggerParam>{interval}</wpml:actionTriggerParam>"
    action=f"<wpml:actionGroup><wpml:actionTrigger>{trigger}</wpml:actionTrigger><wpml:action><wpml:actionActuatorFunc>takePhoto</wpml:actionActuatorFunc></wpml:action></wpml:actionGroup>"
    points="".join(f"<Placemark><Point><coordinates>127,37</coordinates></Point><wpml:index>{i if indices is None else indices[i]}</wpml:index><wpml:executeHeight>{height}</wpml:executeHeight><wpml:waypointSpeed>5</wpml:waypointSpeed>{action}</Placemark>" for i in range(count))
    execution=header+config+"<Folder><wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>"+points+"</Folder>"+footer
    if doctype:execution='<!DOCTYPE kml [<!ENTITY e "bad">]>'+execution
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("wpmz/template.kml",template)
        if not missing:z.writestr("wpmz/waylines.wpml",execution)
        if extra:z.writestr(extra,"x")
    return buf.getvalue()

class KmzAuditTests(unittest.TestCase):
    def test_waypoint_capture_not_timed_capture(self):
        r=audit_kmz(sample())
        self.assertEqual(r["totalWaypoints"],2)
        self.assertEqual(r["routes"][0]["declaredTwoSecondPhotoGroups"],0)
        self.assertEqual(r["routes"][0]["triggers"],{"reachPoint":2})
        self.assertFalse(r["controllerCompatibilityVerified"])
    def test_declared_interval_not_verified(self):
        r=audit_kmz(sample(interval=2))
        self.assertEqual(r["routes"][0]["declaredTwoSecondPhotoGroups"],2)
        self.assertFalse(r["actualShutterIntervalVerified"])
        self.assertFalse(r["flightApproved"])
    def test_wrong_interval(self):
        self.assertEqual(audit_kmz(sample(interval=3))["routes"][0]["declaredTwoSecondPhotoGroups"],0)
    def test_legacy_namespace_read_only(self):
        r=audit_kmz(sample(namespace="http://www.uav.com/wpmz/1.0.2",height=200))
        self.assertEqual(r["routes"][0]["outsideTsdModelHeightCount"],2)
        self.assertFalse(r["controllerCompatibilityVerified"])
    def test_waypoint_cap(self):
        self.assertTrue(audit_kmz(sample(count=200))["allRoutesWithinTsdCap"])
        self.assertFalse(audit_kmz(sample(count=201))["allRoutesWithinTsdCap"])
    def test_duplicate_index(self):
        with self.assertRaisesRegex(ValueError,"KMZ_POINT_INDEX_SEQUENCE"):audit_kmz(sample(indices=[0,0]))
    def test_missing_execution(self):
        with self.assertRaisesRegex(ValueError,"KMZ_REQUIRED_MEMBERS_MISSING"):audit_kmz(sample(missing=True))
    def test_unsafe_archive_path(self):
        with self.assertRaisesRegex(ValueError,"KMZ_UNSAFE_MEMBER"):audit_kmz(sample(extra="../escape.xml"))
    def test_xml_entity_declaration(self):
        with self.assertRaisesRegex(ValueError,"KMZ_XML_DECLARATION"):audit_kmz(sample(doctype=True))
    def test_bad_height(self):
        with self.assertRaisesRegex(ValueError,"KMZ_INVALID_executeHeight"):audit_kmz(sample(height="NaN"))


def segmented_sample(groups,namespace="http://www.dji.com/wpmz/1.0.2",height=60,speed=5):
    header=f'<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="{namespace}"><Document>'
    template=header+"<wpml:missionConfig/><wpml:finishAction>goHome</wpml:finishAction></Document></kml>"
    points=[]
    for i in range(4):
        actions=[]
        for placement,gid,start,end,mode,kind,interval in groups:
            if placement!=i:continue
            actions.append(f"<wpml:actionGroup><wpml:actionGroupId>{gid}</wpml:actionGroupId><wpml:actionGroupStartIndex>{start}</wpml:actionGroupStartIndex><wpml:actionGroupEndIndex>{end}</wpml:actionGroupEndIndex><wpml:actionGroupMode>{mode}</wpml:actionGroupMode><wpml:actionTrigger><wpml:actionTriggerType>{kind}</wpml:actionTriggerType><wpml:actionTriggerParam>{interval}</wpml:actionTriggerParam></wpml:actionTrigger><wpml:action><wpml:actionActuatorFunc>takePhoto</wpml:actionActuatorFunc></wpml:action></wpml:actionGroup>")
        points.append(f"<Placemark><Point><coordinates>{127+i*.00001},37</coordinates></Point><wpml:index>{i}</wpml:index><wpml:executeHeight>{height}</wpml:executeHeight><wpml:waypointSpeed>{speed}</wpml:waypointSpeed>{''.join(actions)}</Placemark>")
    execution=header+"<Folder><wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>"+"".join(points)+"</Folder></Document></kml>"
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("wpmz/template.kml",template)
        z.writestr("wpmz/waylines.wpml",execution)
    return buf.getvalue()

def reference_mission():
    return {"schema":"tsd.survey.simulation/1","simulationOnly":True,"settings":{"altitudeMode":"takeoff"},
      "waypoints":[{"index":i+1,"lng":127+i*.00001,"lat":37,"heightM":60,"speedMps":5} for i in range(4)],
      "routeSegments":[{"fromIndex":i+1,"toIndex":i+2,"type":"turn_transition" if i==1 else "survey_straight","captureDuringSegment":i!=1} for i in range(3)]}

class KmzReferenceTests(unittest.TestCase):
    good=[(0,0,0,1,"sequence","multipleTiming",2),(2,1,2,3,"sequence","multipleTiming",2)]
    def compare(self,groups=None,**kwargs):
        return audit_kmz(segmented_sample(self.good if groups is None else groups,**kwargs),reference_mission())
    def test_exact_declared_segments(self):
        r=self.compare()
        self.assertTrue(r["modernActionGroupStructureMatches"])
        self.assertTrue(r["routes"][0]["referenceComparison"]["declarationMatchesReference"])
        self.assertFalse(r["flightApproved"])
        self.assertFalse(r["routes"][0]["referenceComparison"]["turnSuppressionVerified"])
    def test_missing_survey_segment(self):
        c=self.compare(self.good[:1])["routes"][0]["referenceComparison"]
        self.assertEqual(c["missingTimedSegments"],1)
        self.assertFalse(c["declarationMatchesReference"])
    def test_timed_group_on_turn(self):
        c=self.compare([(0,0,0,3,"sequence","multipleTiming",2)])["routes"][0]["referenceComparison"]
        self.assertEqual(c["timedNonSurveySegments"],1)
        self.assertFalse(c["declarationMatchesReference"])
    def test_overlapping_timed_ranges(self):
        r=self.compare(self.good+[(0,2,0,1,"sequence","multipleTiming",2)])
        self.assertEqual(r["routes"][0]["actionGroupReview"]["overlappingTimedSegmentCount"],1)
        self.assertFalse(r["routes"][0]["referenceComparison"]["declarationMatchesReference"])
    def test_bad_group_index_or_placement(self):
        for g in [(0,0,0,4,"sequence","multipleTiming",2),(0,0,1,2,"sequence","multipleTiming",2),(0,0,0,0,"sequence","multipleTiming",2)]:
            with self.subTest(g=g):
                r=self.compare([g])
                self.assertFalse(r["modernActionGroupStructureMatches"])
                self.assertFalse(r["routes"][0]["referenceComparison"]["declarationMatchesReference"])
    def test_duplicate_group_id(self):
        r=self.compare([self.good[0],(2,0,2,3,"sequence","multipleTiming",2)])
        self.assertEqual(r["actionGroupIdReview"]["repeatedIdOccurrences"],1)
        self.assertFalse(r["modernActionGroupStructureMatches"])
        self.assertFalse(r["routes"][0]["referenceComparison"]["declarationMatchesReference"])
    def test_legacy_parallel_mode(self):
        r=self.compare([(0,0,0,1,"parallel","multipleTiming",2),self.good[1]],namespace="http://www.uav.com/wpmz/1.0.2")
        self.assertFalse(r["modernActionGroupStructureMatches"])
        self.assertFalse(r["routes"][0]["referenceComparison"]["declarationMatchesReference"])
    def test_wrong_height_or_speed(self):
        for kw in [{"height":61},{"speed":6}]:
            with self.subTest(kw=kw):
                self.assertFalse(self.compare(**kw)["routes"][0]["referenceComparison"]["declarationMatchesReference"])
    def test_extra_nonmatching_photo_trigger(self):
        for kind,interval in [("reachPoint",2),("multipleDistance",2),("multipleTiming",3)]:
            with self.subTest(kind=kind,interval=interval):
                self.assertFalse(self.compare(self.good+[(1,2,1,2,"sequence",kind,interval)])["routes"][0]["referenceComparison"]["declarationMatchesReference"])
    def test_non_simulation_reference_rejected(self):
        m=reference_mission();m["simulationOnly"]=False
        with self.assertRaisesRegex(ValueError,"REFERENCE_SIMULATION_REQUIRED"):audit_kmz(segmented_sample(self.good),m)

def camera_sample(template_fields, action_fields):
    buf=io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(sample()),"r") as source, zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
        for name in source.namelist():
            xml=source.read(name).decode("utf-8")
            if name=="wpmz/template.kml":
                xml=xml.replace("</Document>",template_fields+"</Document>")
            else:
                xml=xml.replace("</wpml:action>",action_fields+"</wpml:action>")
            dest.writestr(name,xml)
    return buf.getvalue()

class KmzCameraDeclarationTests(unittest.TestCase):
    def test_template_and_action_storage_are_separate(self):
        data=camera_sample("<wpml:payloadParam><wpml:payloadPositionIndex>0</wpml:payloadPositionIndex><wpml:imageFormat>wide,ir</wpml:imageFormat></wpml:payloadParam>",
            "<wpml:actionActuatorFuncParam><wpml:payloadLensIndex>zoom</wpml:payloadLensIndex><wpml:payloadPositionIndex>0</wpml:payloadPositionIndex><wpml:useGlobalPayloadLensIndex>0</wpml:useGlobalPayloadLensIndex></wpml:actionActuatorFuncParam>")
        r=audit_kmz(data);v=r["cameraDeclarationReview"]
        self.assertEqual(v["template"]["payloadParam"][0]["imageFormat"],["wide,ir"])
        self.assertEqual(v["waylines"]["takePhotoDeclarations"],[{"payloadLensIndex":["zoom"],"payloadPositionIndex":["0"],"useGlobalPayloadLensIndex":["0"],"count":2}])
        self.assertEqual(v["template"]["takePhotoDeclarations"],[])
        self.assertFalse(v["exactOpticalLensVerified"])
        self.assertFalse(r["flightApproved"])
    def test_absent_action_lens_is_not_inferred(self):
        v=audit_kmz(camera_sample("<wpml:payloadParam><wpml:imageFormat>visible</wpml:imageFormat></wpml:payloadParam>",""))["cameraDeclarationReview"]
        self.assertEqual(v["template"]["payloadParam"][0]["imageFormat"],["visible"])
        self.assertEqual(v["waylines"]["takePhotoDeclarations"][0]["payloadLensIndex"],[])
        self.assertFalse(v["nativeControllerProvenanceVerified"])
    def test_payload_and_drone_identifiers_preserved_without_approval(self):
        v=audit_kmz(camera_sample("<wpml:missionConfig><wpml:droneInfo><wpml:droneEnumValue>77</wpml:droneEnumValue><wpml:droneSubEnumValue>2</wpml:droneSubEnumValue></wpml:droneInfo><wpml:payloadInfo><wpml:payloadEnumValue>68</wpml:payloadEnumValue><wpml:payloadPositionIndex>0</wpml:payloadPositionIndex></wpml:payloadInfo></wpml:missionConfig>",""))["cameraDeclarationReview"]
        self.assertEqual(v["template"]["droneInfo"][-1],{"droneEnumValue":["77"],"droneSubEnumValue":["2"]})
        self.assertEqual(v["template"]["payloadInfo"],[{"payloadEnumValue":["68"],"payloadPositionIndex":["0"]}])
        self.assertFalse(v["actualImageResolutionVerified"])
        self.assertFalse(v["actualShutterIntervalVerified"])

def with_height_declarations(data, template_extra="", execution_modes=("relativeToStartPoint",)):
    buf=io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data),"r") as source, zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
        for name in source.namelist():
            xml=source.read(name).decode("utf-8")
            if name=="wpmz/template.kml":
                xml=xml.replace("</Document>",template_extra+"</Document>")
            else:
                xml=xml.replace("<wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>","".join(
                    f"<wpml:executeHeightMode>{mode}</wpml:executeHeightMode>" for mode in execution_modes))
            dest.writestr(name,xml)
    return buf.getvalue()

class KmzHeightReferenceTests(unittest.TestCase):
    def test_ellipsoid_height_not_subject_to_takeoff_model_bounds(self):
        r=audit_kmz(with_height_declarations(sample(height=500),execution_modes=("WGS84",)))
        route=r["routes"][0];v=route["heightReferenceReview"]
        self.assertEqual(v["referencePlane"],"ellipsoid")
        self.assertFalse(v["relativeModelBoundsApplicable"])
        self.assertIsNone(route["outsideTsdModelHeightCount"])
        self.assertFalse(v["actualGroundClearanceVerified"])
    def test_relative_height_bounds_retained(self):
        v=audit_kmz(sample(height=200))["routes"][0]["heightReferenceReview"]
        self.assertEqual(v["referencePlane"],"takeoff")
        self.assertEqual(v["relativeModelOutsideCount"],2)
    def test_missing_duplicate_unknown_modes_are_not_inferred(self):
        for modes in ((),("relativeToStartPoint","relativeToStartPoint"),("EGM96",),("aboveGroundLevel",)):
            with self.subTest(modes=modes):
                r=audit_kmz(with_height_declarations(segmented_sample(KmzReferenceTests.good),execution_modes=modes),reference_mission())
                route=r["routes"][0]
                self.assertFalse(route["heightReferenceReview"]["recognizedUniqueExecutionMode"])
                self.assertIsNone(route["outsideTsdModelHeightCount"])
                self.assertFalse(route["referenceComparison"]["relativeHeightValuesMatch"])
    def test_template_agl_not_same_as_execution_surface(self):
        template="<wpml:waylineCoordinateSysParam><wpml:coordinateMode>WGS84</wpml:coordinateMode><wpml:heightMode>aboveGroundLevel</wpml:heightMode></wpml:waylineCoordinateSysParam>"
        r=audit_kmz(with_height_declarations(sample(),template,("realTimeFollowSurface",)))
        doc=r["heightReferenceDocumentation"]
        self.assertEqual(doc["templateCoordinateDeclarations"][0]["heightMode"],["aboveGroundLevel"])
        self.assertEqual(r["routes"][0]["heightReferenceReview"]["referencePlane"],"real_time_surface")
        self.assertFalse(doc["geoidConversionVerified"])
        self.assertFalse(r["controllerCompatibilityVerified"])
        self.assertFalse(r["flightApproved"])

class KmzSurfaceSupportTests(unittest.TestCase):
    def surface_sample(self, enum, sub, execution_sub=None, namespace="http://www.dji.com/wpmz/1.0.2"):
        data=with_height_declarations(sample(namespace=namespace),execution_modes=("realTimeFollowSurface",))
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data),"r") as source, zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
            for name in source.namelist():
                xml=source.read(name).decode("utf-8")
                s=sub if name=="wpmz/template.kml" or execution_sub is None else execution_sub
                replacement=f"<wpml:droneEnumValue>{enum}</wpml:droneEnumValue>"+(f"<wpml:droneSubEnumValue>{s}</wpml:droneSubEnumValue>" if s is not None else "")
                xml=xml.replace("<wpml:droneEnumValue>68</wpml:droneEnumValue>",replacement)
                dest.writestr(name,xml)
        return buf.getvalue()
    def test_documented_surface_support_mavic_enterprise_only(self):
        for sub in (0,1,2):
            r=audit_kmz(self.surface_sample(77,sub))
            self.assertIs(r["routes"][0]["heightReferenceReview"]["documentedDeviceModeSupport"],True)
            self.assertFalse(r["routes"][0]["heightReferenceReview"]["deviceHeightReferenceVerified"])
            self.assertFalse(r["flightApproved"])
        r=audit_kmz(self.surface_sample(99,0))
        self.assertIs(r["routes"][0]["heightReferenceReview"]["documentedDeviceModeSupport"],False)
    def test_conflicting_legacy_or_missing_device_stays_unknown(self):
        for data in (self.surface_sample(77,0,execution_sub=1),self.surface_sample(77,None),
                     self.surface_sample(77,0,namespace="http://www.uav.com/wpmz/1.0.2"),self.surface_sample(68,0)):
            self.assertIsNone(audit_kmz(data)["routes"][0]["heightReferenceReview"]["documentedDeviceModeSupport"])

class KmzTemplateLinkageTests(unittest.TestCase):
    def linked_sample(self,template_ids=(0,),execution_ids=(0,),wayline_ids=(0,),namespace="http://www.dji.com/wpmz/1.0.2"):
        data=sample(namespace=namespace)
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data),"r") as source, zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
            for name in source.namelist():
                xml=source.read(name).decode("utf-8")
                if name=="wpmz/template.kml":
                    folders="".join("<Folder><wpml:templateType>waypoint</wpml:templateType>"+(f"<wpml:templateId>{v}</wpml:templateId>" if v is not None else "")+"</Folder>" for v in template_ids)
                    xml=xml.replace("</Document>",folders+"</Document>")
                else:
                    start=xml.index("<Folder>");end=xml.index("</Folder>")+len("</Folder>")
                    base=xml[start:end]
                    folders=[]
                    for tid,wid in zip(execution_ids,wayline_ids):
                        fields=(f"<wpml:templateId>{tid}</wpml:templateId>" if tid is not None else "")+(f"<wpml:waylineId>{wid}</wpml:waylineId>" if wid is not None else "")
                        folders.append(base.replace("<Folder>","<Folder>"+fields,1))
                    xml=xml[:start]+"".join(folders)+xml[end:]
                dest.writestr(name,xml)
        return buf.getvalue()
    def test_matching_template_and_multiple_waylines(self):
        for tids,eids,wids in (((0,),(0,),(0,)),((2,),(2,2),(4,5)),((0,7),(7,0),(1,2))):
            r=audit_kmz(self.linked_sample(tids,eids,wids))
            v=r["templateWaylineLinkageReview"]
            self.assertTrue(v["documentedLinkageMatches"])
            self.assertFalse(v["nativeControllerCompatibilityVerified"])
            self.assertFalse(r["flightApproved"])
    def test_missing_or_unresolved_template_reference(self):
        for tids,eids,key in (((),(0,),"noTemplateFolders"),((None,),(0,),"invalidTemplateIds"),((0,),(None,),"invalidExecutionTemplateIds"),((0,),(1,),"unresolvedTemplateReferences")):
            v=audit_kmz(self.linked_sample(tids,eids))["templateWaylineLinkageReview"]
            self.assertIn(key,v["issues"])
            self.assertFalse(v["documentedLinkageMatches"])
    def test_duplicate_or_out_of_range_ids(self):
        for tids,eids,wids,key in (((0,0),(0,),(0,),"duplicateTemplateIds"),((0,),(0,0),(0,0),"duplicateWaylineIds"),((65536,),(0,),(0,),"invalidTemplateIds"),((0,),(0,),(-1,),"invalidWaylineIds")):
            v=audit_kmz(self.linked_sample(tids,eids,wids))["templateWaylineLinkageReview"]
            self.assertIn(key,v["issues"])
            self.assertFalse(v["documentedLinkageMatches"])
    def test_legacy_namespace_linkage_never_approved(self):
        r=audit_kmz(self.linked_sample(namespace="http://www.uav.com/wpmz/1.0.2"))
        self.assertFalse(r["templateWaylineLinkageReview"]["documentedLinkageMatches"])
        self.assertFalse(r["controllerCompatibilityVerified"])

class KmzMissionConfigTests(unittest.TestCase):
    def config_sample(self,template,execution):
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(sample()),"r") as source, zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
            for name in source.namelist():
                xml=source.read(name).decode("utf-8")
                start=xml.index("<wpml:missionConfig>");end=xml.index("</wpml:missionConfig>")+len("</wpml:missionConfig>")
                xml=xml[:start]+(template if name=="wpmz/template.kml" else execution)+xml[end:]
                dest.writestr(name,xml)
        return buf.getvalue()
    def cfg(self,finish="goHome",height="60",drone="77",sub="0",payload="66"):
        return ("<wpml:missionConfig><wpml:finishAction>"+finish+"</wpml:finishAction><wpml:globalRTHHeight>"+height+"</wpml:globalRTHHeight>"
            "<wpml:droneInfo><wpml:droneEnumValue>"+drone+"</wpml:droneEnumValue><wpml:droneSubEnumValue>"+sub+"</wpml:droneSubEnumValue></wpml:droneInfo>"
            "<wpml:payloadInfo><wpml:payloadEnumValue>"+payload+"</wpml:payloadEnumValue><wpml:payloadPositionIndex>0</wpml:payloadPositionIndex></wpml:payloadInfo></wpml:missionConfig>")
    def test_matching_config_does_not_approve_flight(self):
        r=audit_kmz(self.config_sample(self.cfg(),self.cfg(height="60.0")))
        v=r["missionConfigDeclarationReview"]
        self.assertEqual(v["fieldComparison"]["finishAction"],"equal")
        self.assertEqual(v["fieldComparison"]["globalRTHHeight"],"equal")
        self.assertEqual(v["droneIdentityComparison"],"equal")
        self.assertEqual(v["payloadIdentityComparison"],"equal")
        self.assertFalse(v["rthTerrainClearanceVerified"])
        self.assertFalse(r["flightApproved"])
    def test_conflicting_finish_height_and_device(self):
        v=audit_kmz(self.config_sample(self.cfg(),self.cfg(finish="noAction",height="70",sub="1",payload="67")))["missionConfigDeclarationReview"]
        self.assertEqual(v["fieldComparison"]["finishAction"],"different")
        self.assertEqual(v["fieldComparison"]["globalRTHHeight"],"different")
        self.assertEqual(v["droneIdentityComparison"],"different")
        self.assertEqual(v["payloadIdentityComparison"],"different")
    def test_missing_duplicate_and_nonfinite_declarations(self):
        v=audit_kmz(self.config_sample(self.cfg(),self.cfg(height="NaN")))["missionConfigDeclarationReview"]
        self.assertEqual(v["fieldComparison"]["globalRTHHeight"],"invalid_number")
        self.assertEqual(v["fieldComparison"]["exitOnRCLost"],"missing_or_ambiguous_field")
        v=audit_kmz(self.config_sample(self.cfg(),self.cfg()+self.cfg()))["missionConfigDeclarationReview"]
        self.assertEqual(v["fieldComparison"]["finishAction"],"missing_or_ambiguous_config")
        self.assertEqual(v["droneIdentityComparison"],"duplicate")
        self.assertFalse(v["lossOfLinkBehaviorVerified"])

class KmzLocalHeightComparisonTests(unittest.TestCase):
    def fixture(self,template_mode="relativeToStartPoint",execution_mode="relativeToStartPoint",local="60",ellipsoid="500",global_flag="0",coordinate="127,37"):
        data=KmzTemplateLinkageTests().linked_sample()
        data=with_height_declarations(data,execution_modes=(execution_mode,))
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data),"r") as source,zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
            for name in source.namelist():
                xml=source.read(name).decode("utf-8")
                if name=="wpmz/template.kml":
                    params=f"<wpml:waylineCoordinateSysParam><wpml:coordinateMode>WGS84</wpml:coordinateMode><wpml:heightMode>{template_mode}</wpml:heightMode></wpml:waylineCoordinateSysParam>"
                    points="".join(f"<Placemark><Point><coordinates>{coordinate}</coordinates></Point><wpml:index>{i}</wpml:index><wpml:useGlobalHeight>{global_flag}</wpml:useGlobalHeight><wpml:height>{local}</wpml:height><wpml:ellipsoidHeight>{ellipsoid}</wpml:ellipsoidHeight></Placemark>" for i in range(2))
                    xml=xml.replace("</Folder>",params+points+"</Folder>")
                elif execution_mode=="WGS84":
                    xml=xml.replace("<wpml:executeHeight>60</wpml:executeHeight>","<wpml:executeHeight>500</wpml:executeHeight>")
                dest.writestr(name,xml)
        return buf.getvalue()
    def inspect(self,**kwargs):
        r=audit_kmz(self.fixture(**kwargs))
        self.assertFalse(r["flightApproved"])
        return r["routes"][0]["templateLocalHeightReview"]
    def test_relative_explicit_height_matches(self):
        v=self.inspect()
        self.assertEqual(v["status"],"explicit_local_values_match")
        self.assertEqual(v["comparedPoints"],2)
        self.assertFalse(v["datumConversionVerified"])
    def test_ellipsoid_explicit_height_matches_without_conversion(self):
        v=self.inspect(template_mode="EGM96",execution_mode="WGS84")
        self.assertEqual(v["status"],"explicit_local_values_match")
        self.assertFalse(v["actualGroundClearanceVerified"])
    def test_different_reference_not_compared(self):
        self.assertEqual(self.inspect(template_mode="EGM96")["status"],"different_height_reference")
    def test_local_height_mismatch_and_global_or_nonfinite_unresolved(self):
        self.assertEqual(self.inspect(local="61")["heightMismatchCount"],2)
        for kwargs in ({"global_flag":"1"},{"ellipsoid":"NaN"}):
            v=self.inspect(**kwargs)
            self.assertEqual(v["unresolvedPointCount"],2)
            self.assertEqual(v["status"],"mismatch_or_unresolved")
    def test_coordinate_mismatch_prevents_height_match(self):
        v=self.inspect(coordinate="127.1,37")
        self.assertEqual(v["coordinateMismatchCount"],2)
        self.assertEqual(v["comparedPoints"],0)

class KmzGlobalHeightComparisonTests(unittest.TestCase):
    def inspect(self,global_fields,execution_mode="relativeToStartPoint",template_mode="relativeToStartPoint",mixed=False):
        data=KmzLocalHeightComparisonTests().fixture(template_mode=template_mode,execution_mode=execution_mode,global_flag="1",local="99")
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data),"r") as source,zipfile.ZipFile(buf,"w",compression=zipfile.ZIP_DEFLATED) as dest:
            for name in source.namelist():
                xml=source.read(name).decode("utf-8")
                if name=="wpmz/template.kml":
                    xml=xml.replace("</Folder>",global_fields+"</Folder>")
                    if mixed:
                        xml=xml.replace("<wpml:useGlobalHeight>1</wpml:useGlobalHeight>","<wpml:useGlobalHeight>0</wpml:useGlobalHeight>",1).replace("<wpml:height>99</wpml:height>","<wpml:height>60</wpml:height>",1)
                dest.writestr(name,xml)
        r=audit_kmz(buf.getvalue())
        self.assertFalse(r["flightApproved"])
        return r["routes"][0]["templateLocalHeightReview"]
    def test_global_height_overrides_stale_local_height(self):
        v=self.inspect("<wpml:globalHeight>60</wpml:globalHeight>")
        self.assertEqual(v["status"],"explicit_effective_values_match")
        self.assertEqual(v["globalHeightComparedPoints"],2)
        self.assertFalse(v["datumConversionVerified"])
    def test_mixed_local_and_global_height(self):
        v=self.inspect("<wpml:globalHeight>60</wpml:globalHeight>",mixed=True)
        self.assertEqual(v["globalHeightComparedPoints"],1)
        self.assertEqual(v["localHeightComparedPoints"],1)
        self.assertEqual(v["status"],"explicit_effective_values_match")
    def test_global_mismatch_and_missing_or_duplicate_values(self):
        self.assertEqual(self.inspect("<wpml:globalHeight>61</wpml:globalHeight>")["heightMismatchCount"],2)
        for fields in ("","<wpml:globalHeight>NaN</wpml:globalHeight>","<wpml:globalHeight>60</wpml:globalHeight>"*2):
            self.assertEqual(self.inspect(fields)["unresolvedPointCount"],2)
    def test_global_height_unresolved_reason_is_specific(self):
        cases=(("","global_height_missing_direct_folder_field"),("<wpml:globalHeight>NaN</wpml:globalHeight>","global_height_invalid_numeric_value"),("<wpml:globalHeight>60</wpml:globalHeight>"*2,"global_height_duplicate_direct_folder_fields"))
        for fields,reason in cases:
            with self.subTest(reason=reason):
                self.assertEqual(self.inspect(fields)["unresolvedReasons"],{reason:2})
        self.assertEqual(self.inspect("<wpml:globalHeight>60</wpml:globalHeight>",execution_mode="WGS84",template_mode="EGM96")["unresolvedReasons"],{"global_height_reference_not_comparable":2})
    def test_global_relative_height_not_inferred_as_ellipsoid(self):
        v=self.inspect("<wpml:globalHeight>60</wpml:globalHeight>",execution_mode="WGS84",template_mode="EGM96")
        self.assertEqual(v["unresolvedPointCount"],2)
        self.assertFalse(v["datumConversionVerified"])

class KmzM3TDeviceSpecificLensTests(unittest.TestCase):
    def device_sample(self, sub=1, execution_sub=None, namespace="http://www.dji.com/wpmz/1.0.6", lens=True):
        data=camera_sample("<wpml:payloadParam><wpml:imageFormat>visable</wpml:imageFormat></wpml:payloadParam>",
            "<wpml:actionActuatorFuncParam><wpml:payloadLensIndex>zoom</wpml:payloadLensIndex></wpml:actionActuatorFuncParam>" if lens else "")
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data)) as src, zipfile.ZipFile(buf,"w") as dst:
            for name in src.namelist():
                v=sub if name=="wpmz/template.kml" or execution_sub is None else execution_sub
                xml=src.read(name).decode().replace("http://www.dji.com/wpmz/1.0.2",namespace)
                xml=xml.replace("<wpml:droneEnumValue>68</wpml:droneEnumValue>",f"<wpml:droneEnumValue>77</wpml:droneEnumValue><wpml:droneSubEnumValue>{v}</wpml:droneSubEnumValue>")
                dst.writestr(name,xml)
        return buf.getvalue()
    def test_m3t_unsupported_takephoto_lens_declarations_reported(self):
        r=audit_kmz(self.device_sample())
        v=r["cameraDeclarationReview"]["deviceSpecificLensReview"]
        self.assertTrue(v["consistentDeclaredM3T"])
        self.assertIs(v["takePhotoPayloadLensIndexDocumentedSupported"],False)
        self.assertEqual(v["unsupportedActionLensDeclarationCounts"],{"template":0,"waylines":2})
        self.assertEqual(v["templateImageFormatTokens"],["visable"])
        self.assertFalse(v["exactStorageTokenVerified"])
        self.assertFalse(r["flightApproved"])
    def test_missing_action_lens_does_not_confirm_storage_or_optics(self):
        v=audit_kmz(self.device_sample(lens=False))["cameraDeclarationReview"]["deviceSpecificLensReview"]
        self.assertEqual(v["unsupportedActionLensDeclarationCounts"],{"template":0,"waylines":0})
        self.assertFalse(v["actualOpticalLensVerified"])
        self.assertFalse(v["exactStorageTokenVerified"])
    def test_other_conflicting_or_legacy_identity_not_classified_as_m3t(self):
        for data in (self.device_sample(sub=2),self.device_sample(execution_sub=0),self.device_sample(namespace="http://www.uav.com/wpmz/1.0.6")):
            v=audit_kmz(data)["cameraDeclarationReview"]["deviceSpecificLensReview"]
            self.assertFalse(v["consistentDeclaredM3T"])
            self.assertIsNone(v["takePhotoPayloadLensIndexDocumentedSupported"])
            self.assertIsNone(v["unsupportedActionLensDeclarationCounts"])

class KmzLegacyGlobalHeightScopeTests(unittest.TestCase):
    def review(self,namespace="http://www.dji.com/wpmz/1.0.0",nested="60",direct=None,duplicate=False,execution_mode="relativeToStartPoint",template_mode="relativeToStartPoint"):
        data=KmzLocalHeightComparisonTests().fixture(template_mode=template_mode,execution_mode=execution_mode,global_flag="1",local="99")
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data)) as src,zipfile.ZipFile(buf,"w") as dst:
            for name in src.namelist():
                xml=src.read(name).decode().replace("http://www.dji.com/wpmz/1.0.2",namespace)
                if name=="wpmz/template.kml":
                    field=f"<wpml:globalHeight>{nested}</wpml:globalHeight>"
                    xml=xml.replace("</wpml:waylineCoordinateSysParam>",field*(2 if duplicate else 1)+"</wpml:waylineCoordinateSysParam>")
                    if direct is not None:
                        xml=xml.replace("</Folder>",f"<wpml:globalHeight>{direct}</wpml:globalHeight></Folder>")
                dst.writestr(name,xml)
        r=audit_kmz(buf.getvalue())
        self.assertFalse(r["flightApproved"])
        self.assertFalse(r["controllerCompatibilityVerified"])
        return r["routes"][0]["templateLocalHeightReview"]
    def test_exact_legacy_scope_matches(self):
        v=self.review()
        self.assertEqual(v["status"],"explicit_effective_values_match")
        self.assertEqual(v["globalHeightScopeCounts"],{"legacy_coordinate_system":2})
        self.assertFalse(v["datumConversionVerified"])
    def test_nested_height_mismatch_or_invalid(self):
        self.assertEqual(self.review(nested="61")["heightMismatchCount"],2)
        self.assertEqual(self.review(nested="NaN")["unresolvedReasons"],{"global_height_invalid_numeric_value":2})
    def test_ambiguous_height_scope_blocked(self):
        for kwargs in ({"direct":"60"},{"duplicate":True}):
            self.assertEqual(self.review(**kwargs)["unresolvedReasons"],{"global_height_ambiguous_scope":2})
    def test_newer_or_other_namespace_not_aliased(self):
        for ns in ("http://www.dji.com/wpmz/1.0.6","http://www.uav.com/wpmz/1.0.0"):
            self.assertEqual(self.review(namespace=ns)["unresolvedPointCount"],2)
    def test_legacy_relative_not_applied_to_ellipsoid(self):
        self.assertEqual(self.review(execution_mode="WGS84",template_mode="EGM96")["unresolvedReasons"],{"global_height_reference_not_comparable":2})

class KmzFlyDeclarationFamilyTests(unittest.TestCase):
    def fixture(self,namespace="http://www.uav.com/wpmz/1.0.2",author="fly"):
        data=sample(namespace=namespace)
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data)) as src,zipfile.ZipFile(buf,"w") as dst:
            for name in src.namelist():
                xml=src.read(name).decode().replace("<wpml:droneEnumValue>68</wpml:droneEnumValue>","<wpml:droneEnumValue>68</wpml:droneEnumValue><wpml:droneSubEnumValue>0</wpml:droneSubEnumValue>")
                if name=="wpmz/template.kml":
                    xml=xml.replace("<Document>",f"<Document><wpml:author>{author}</wpml:author>")
                else:
                    xml=xml.replace("<wpml:actionGroup>","<wpml:actionGroup><wpml:actionGroupMode>parallel</wpml:actionGroupMode>")
                dst.writestr(name,xml)
        return buf.getvalue()
    def test_fly_arrival_actions_are_not_timed_capture_or_pilot2_equivalent(self):
        r=audit_kmz(self.fixture())
        v=r["legacyFlyDeclarationReview"]
        self.assertTrue(v["observedFlyDeclarationFamily"])
        self.assertEqual((v["templateWaypointCount"],v["arrivalPhotoGroupCount"],v["parallelGroupCount"],v["twoSecondTimedPhotoGroupCount"]),(0,2,2,0))
        for key in ("sourceDeviceModelVerified","arrivalCaptureEquivalentToTimedCaptureVerified","parallelActionEquivalentToSequenceVerified","pilot2CompatibilityVerified"):
            self.assertFalse(v[key])
        self.assertFalse(r["flightApproved"])
    def test_namespace_and_author_required_for_family_classification(self):
        for data in (self.fixture(author="other"),self.fixture(namespace="http://www.dji.com/wpmz/1.0.2")):
            self.assertFalse(audit_kmz(data)["legacyFlyDeclarationReview"]["observedFlyDeclarationFamily"])

class KmzGroupIdScopeTests(unittest.TestCase):
    def review(self,repeat_inside=False):
        data=KmzFlyDeclarationFamilyTests().fixture()
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(data)) as src,zipfile.ZipFile(buf,"w") as dst:
            for name in src.namelist():
                xml=src.read(name).decode()
                if name=="wpmz/waylines.wpml":
                    import re
                    xml=re.sub(r"(<wpml:actionGroup>)",r"\1<wpml:actionGroupId>1</wpml:actionGroupId>",xml)
                    if repeat_inside:
                        start=xml.index("<wpml:actionGroup>")
                        end=xml.index("</wpml:actionGroup>",start)+len("</wpml:actionGroup>")
                        xml=xml[:end]+xml[start:end]+xml[end:]
                dst.writestr(name,xml)
        return audit_kmz(buf.getvalue())
    def test_file_wide_repeat_is_distinguished_from_local_duplicate(self):
        r=self.review()
        v=r["legacyFlyDeclarationReview"]["groupIdScopeReview"]
        self.assertEqual(v["withinWaypointRepeatedOccurrences"],0)
        self.assertEqual(v["fileWideRepeatedOccurrences"],1)
        self.assertFalse(v["nativeGroupIdScopeVerified"])
        self.assertFalse(r["modernActionGroupStructureMatches"])
        self.assertFalse(r["flightApproved"])
    def test_local_repeat_remains_visible(self):
        r=self.review(repeat_inside=True)
        v=r["legacyFlyDeclarationReview"]["groupIdScopeReview"]
        self.assertEqual(v["withinWaypointRepeatedOccurrences"],1)
        self.assertEqual(v["fileWideRepeatedOccurrences"],2)
        self.assertFalse(v["nativeGroupIdScopeVerified"])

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

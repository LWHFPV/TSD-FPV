"""Audit the observed DJI Fly enum 68/0 nadir survey action pattern.

Usage: python tests/audit-dji-fly-reference.py original.kmz [candidate.kmz ...]
This is a strict reference-pattern audit, not a general DJI Fly validator.
Use --straight-candidate to additionally check TSD's straight-route heading/turn policy.
Does not store coordinates or establish device compatibility.
"""
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {"w": "http://www.uav.com/wpmz/1.0.2", "k": "http://www.opengis.net/kml/2.2"}


def value(node, path):
    return node.findtext(path, namespaces=NS)


def audit(path, straight_candidate=False):
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError("CRC failure")
        root = ET.fromstring(archive.read("wpmz/waylines.wpml"))
    if (value(root, ".//w:droneEnumValue"), value(root, ".//w:droneSubEnumValue")) != ("68", "0"):
        raise ValueError("Outside observed reference profile 68/0")
    points = root.findall(".//k:Placemark", NS)
    if len(points) < 2:
        raise ValueError("At least two reference waypoints required")
    errors = []
    pitch = {"gimbalPitchRotateAngle": "-90", "gimbalRollRotateAngle": "0", "payloadPositionIndex": "0"}
    initial = dict(pitch, gimbalHeadingYawBase="aircraft", gimbalRotateMode="absoluteAngle",
                   gimbalPitchRotateEnable="1", gimbalRollRotateEnable="0",
                   gimbalYawRotateEnable="0", gimbalYawRotateAngle="0",
                   gimbalRotateTimeEnable="0", gimbalRotateTime="0")
    for i, point in enumerate(points):
        expected = [("1", str(i), str(i), [(str(3*i+1), "takePhoto",
                    {"payloadPositionIndex": "0", "useGlobalPayloadLensIndex": "0"})]
                    + ([("2", "gimbalRotate", initial)] if i == 0 else [])
                    + [(str(3*i+3), "hover", {"hoverTime": "1"})])]
        if i < len(points)-1:
            expected.append(("2", str(i), str(i+1), [(str(3*i+5), "gimbalEvenlyRotate", pitch)]))
        actual = []
        for group in point.findall("w:actionGroup", NS):
            actions = []
            for action in group.findall("w:action", NS):
                params = action.find("w:actionActuatorFuncParam", NS)
                fields = {} if params is None else {p.tag.split("}")[-1]: p.text for p in params}
                actions.append((value(action, "w:actionId"), value(action, "w:actionActuatorFunc"), fields))
            actual.append((value(group, "w:actionGroupId"), value(group, "w:actionGroupStartIndex"),
                           value(group, "w:actionGroupEndIndex"), actions))
            if value(group, "w:actionGroupMode") != "parallel" or value(group, "w:actionTrigger/w:actionTriggerType") != "reachPoint":
                errors.append(f"WP{i}: group mode/trigger")
        if straight_candidate:
            heading = point.find("w:waypointHeadingParam", NS)
            turn = point.find("w:waypointTurnParam", NS)
            if heading is None or turn is None:
                errors.append(f"WP{i}: missing heading/turn")
            else:
                mode = value(heading, "w:waypointHeadingMode")
                enabled = value(heading, "w:waypointHeadingAngleEnable")
                angle = value(heading, "w:waypointHeadingAngle")
                try:
                    valid_angle = -180 <= float(angle) <= 180
                except (TypeError, ValueError):
                    valid_angle = False
                if (mode, enabled) not in {("followWayline", "0"), ("smoothTransition", "1")} or not valid_angle:
                    errors.append(f"WP{i}: invalid heading mode/enable/angle")
                if (value(heading, "w:waypointPoiPoint") != "0.000000,0.000000,0.000000"
                        or value(heading, "w:waypointHeadingPoiIndex") != "0"
                        or value(heading, "w:waypointHeadingPathMode") != "followBadArc"):
                    errors.append(f"WP{i}: heading metadata")
                if (value(turn, "w:waypointTurnMode") != "toPointAndStopWithDiscontinuityCurvature"
                        or value(turn, "w:waypointTurnDampingDist") != "0"
                        or value(point, "w:useStraightLine") != "1"):
                    errors.append(f"WP{i}: straight-turn intent")
            if point.find("w:waypointGimbalHeadingParam", NS) is not None:
                errors.append(f"WP{i}: unverified secondary gimbal control")
        if actual != expected or value(point, "w:index") != str(i):
            errors.append(f"WP{i}: action structure/index/parameters")
    print(f"{path}: {len(points)} waypoints; {len(errors)} mismatches")
    for error in errors[:20]:
        print(error)
    return not errors


if __name__ == "__main__":
    args = sys.argv[1:]
    straight_candidate = "--straight-candidate" in args
    filenames = [arg for arg in args if arg != "--straight-candidate"]
    if not filenames:
        raise SystemExit("Supply reference/candidate KMZ paths")
    results = []
    for filename in filenames:
        try:
            results.append(audit(filename, straight_candidate))
        except (ValueError, KeyError, OSError, zipfile.BadZipFile, ET.ParseError) as exc:
            print(f"{filename}: {exc}")
            results.append(False)
    raise SystemExit(0 if all(results) else 1)

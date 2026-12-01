#!/usr/bin/env python3
"""Read-only QR request comparison; does not deploy or contact the relay.
Run from repository root with both recorded Git blobs present.
"""
import subprocess
import re

OLD = "a6bcee46f925f1720dc2f4c96a145cdac9ec1a7b"
PROD = "78c8481a4ab9ec119efb49ee294f4f71480da5c8"

def read_blob(sha):
    return subprocess.check_output(["git", "cat-file", "blob", sha]).decode("utf-8")

def fragment(src, pattern):
    matches = re.findall(pattern, src, re.S | re.M)
    if len(matches) != 1:
        raise AssertionError(f"Expected one fragment: {pattern}; got {len(matches)}")
    return matches[0]

patterns = {
    "relay_origin": r'^const relayOrigin="[^"]+";',
    "api_transport": r'^async function api\(action, data = \{\}\) \{.*?^\}',
    "create_payload": r'^  passwordForm\.addEventListener\("submit", async event => \{.*?^  \}\);',
    "display_qr": r'^  function displayQr\(ticket\) \{.*?^  \}',
    "camera_provider": r'^  camera\(\) \{.*?^  \},',
    "lens_profiles": r'^const lensProfiles=\{.*?^\};\nconst lensZoom=\{[^\n]+\};',
    "zoom_limit": r'^function sensorZoomLimit\(profile\) \{.*?^\}',
    "default_channels": r'^const defaultChannels = \[[^\n]+\];',
    "channel_config": r'^function channelConfig\(\) \{.*?^\}',
}
old, prod = map(read_blob, (OLD, PROD))
failed = []
for name, pattern in patterns.items():
    same = fragment(old, pattern) == fragment(prod, pattern)
    print(("PASS" if same else "DIFFERENT") + ": " + name)
    if not same:
        failed.append(name)
print("Static source comparison only; runtime camera data, server authentication and mobile connectivity are NOT verified.")
if failed:
    raise SystemExit("Changed source blocks: " + ", ".join(failed))

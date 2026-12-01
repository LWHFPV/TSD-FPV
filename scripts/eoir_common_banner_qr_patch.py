#!/usr/bin/env python3
"""Apply EO/IR header and QR transport patch to the production-format HTML.
Run only on the isolated review branch; fail if the expected source changes.
"""
from pathlib import Path
import re
import collections
from html.parser import HTMLParser

target = Path("TSD_EOIR_V24_Mission.html")
reference = Path("fpv-flight-lab.html")
original = target.read_bytes().decode("utf-8")
ref = reference.read_bytes().decode("utf-8")
s = original
changes = []

def extract(pattern, text):
    m = re.search(pattern, text, re.S)
    if not m:
        raise SystemExit("Expected source fragment absent: " + pattern)
    return m.group(0)

def patch(old, new, label):
    global s
    if s.count(old) != 1:
        raise SystemExit("Unexpected source count: " + label)
    s = s.replace(old, new, 1)
    changes.append(label)

common = extract(r'<style data-tsd-common-inline>.*?</style>', ref)
compact = extract(r'<style id="tsd-compact-ui-20261127">.*?</style>', ref)
header = extract(r'<header data-tsd-common-header.*?</header>', ref)
hero = extract(r'<section data-tsd-common-hero.*?</section>', ref)
assert hero.count("<h1>PID 비행 실습</h1>") == 1
hero = hero.replace("<h1>PID 비행 실습</h1>", "<h1>EO·IR 수색 훈련</h1>")
patch(extract(r'<style>\.tsdEoirHero.*?</style>', original), common + "\n" + compact, "Exact common CSS")
patch(extract(r'<header data-tsd-common-header.*?</header>', original), header, "Exact header markup")
patch(extract(r'<section data-tsd-common-hero.*?</section>', original), hero, "Single title")
patch('<strong>EO·IR 수색 훈련 <span>V24.11.5</span></strong><span>훈련 통제</span>',
      '<strong>훈련 통제 <span>V24.11.5</span></strong><span class="spacer" aria-hidden="true"></span>',
      "Remove duplicate title from control row")
patch('action === "poll" ? 1500 : 4000',
      'action === "poll" ? 1500 : action === "create" ? 12000 : 4000',
      "Allow QR session creation more time")
patch('headers: { "Content-Type": action === "poll" ? "text/plain;charset=UTF-8" : "application/json" },',
      '// Keep JSON body; use the CORS-safelisted media type already used by poll.\n      headers: { "Content-Type": "text/plain;charset=UTF-8" },',
      "Avoid JSON preflight where browser permits simple requests")
patch('    return body;\n  } finally {\n    clearTimeout(timer);\n  }\n}\n\nfunction setupLink()',
      '    return body;\n  } catch (failure) {\n    if (failure?.name === "AbortError") throw new Error("QR 연결 서버 응답 시간이 초과되었습니다. 잠시 후 다시 시도하세요.");\n    if (failure instanceof TypeError) throw new Error("QR 연결 서버에 도달하지 못했습니다. 인터넷 연결 및 서버의 CORS/HTTPS 설정을 확인하세요.");\n    throw failure;\n  } finally {\n    clearTimeout(timer);\n  }\n}\n\nfunction setupLink()',
      "Classify network and timeout failures")
# Preserve every existing DOM id and all non-targeted script bodies.
def ids(text):
    return collections.Counter(re.findall(r'\bid="([^"]+)"', text))
assert ids(s) == ids(original) + collections.Counter({"tsd-compact-ui-20261127": 1})
assert common in s and compact in s and header in s and hero in s
assert "광학·열화상 카메라 및 비행 실습" not in hero
assert s.count('<h1>EO·IR 수색 훈련</h1>') == 1
assert s.count('const relayOrigin="https://tsd-eoir-qr-link.amiablecoati.chatgpt.site";') == 1
assert s.count('credentials: "omit"') == original.count('credentials: "omit"')
assert s.count('hostDocument: hostPageId(), password') == original.count('hostDocument: hostPageId(), password')
assert s.count('if (requiresSiteSignIn(result))') == original.count('if (requiresSiteSignIn(result))')
# Only the relay API script may change; every other inline script is byte-identical.
scripts = lambda text: re.findall(r'<script\b[^>]*>.*?</script>', text, re.S | re.I)
before, after = scripts(original), scripts(s)
assert len(before) == len(after)
assert sum(a != b for a, b in zip(before, after)) == 1
assert all(a == b or ('async function api(action, data = {})' in a and 'async function api(action, data = {})' in b)
           for a, b in zip(before, after))
target.write_bytes(s.encode("utf-8"))
print("\n".join("PASS: " + label for label in changes))
print("PASS: DOM IDs, all non-relay scripts, authentication and relay origin preserved")
print("NOTE: QR server compatibility and real phone connection require live testing.")

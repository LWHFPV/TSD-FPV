# QGC physical smartphone QR acceptance test

## Scope and safety boundary

This test validates the physical smartphone as a remote input device for the **TSD QGC web simulator**. It does not validate or authorize control of a real aircraft, flight controller, PX4, or ArduPilot.

- Use only the browser-based virtual aircraft in the QGC Mission Lab.
- Do not connect a flight controller or real aircraft during this test.
- Do not press any control that is connected to a real vehicle.
- Never publish or send the QR image, invite URL, operator password, session ID, host key, or mobile token.
- If the page shows a live aircraft/FC connection instead of the virtual simulator, stop the test.

## Preconditions

1. Use a separately approved and identified QGC Mission Lab review or deployed build. Record its exact commit and mobile HTML SHA-256. The existing production GitHub Pages URL is not evidence of the latest PR candidate. Do not overwrite production merely to run this test.
2. The Worker health endpoint returns HTTP 200 and the expected `tsd-qgc-relay` protocol.
3. A desktop browser and a physical smartphone are available.
4. Both devices have a stable network connection. Keep the phone screen awake during the control test.
5. The desktop session is in the virtual flight view. The virtual flight state must satisfy the manual-stick readiness gate (connected, setup complete, armed, valid virtual GPS/RC/link, training flight supported, and at least 5 m above the virtual home altitude).

## Test procedure

| ID | Action | Expected result | Evidence |
|---|---|---|---|
| MQR-01 | On desktop, open the QGC Mission Lab and select **휴대폰 연동**. | Relay health is checked; the operator password and QR creation form become available only when the service is ready. | Desktop screenshot with secrets hidden; health JSON |
| MQR-02 | Enter the operator password locally and create a new QR. | A new session is created and a QR image/invite link is displayed. The password field is cleared. | Screenshot with QR and invite redacted |
| MQR-03 | Use the physical phone camera to scan the QR. | The invite opens the Worker mobile page over HTTPS and performs automatic one-time login. | Phone screenshot with URL/query and QR redacted |
| MQR-04 | Observe the desktop session status. | Desktop reports that the phone is connected and awaits PC approval; the approval button becomes enabled. | Desktop screenshot |
| MQR-05 | In the virtual simulator only, complete setup, arm the virtual aircraft, reach the manual-stick readiness state, and enable the virtual manual-stick panel. | The manual-stick readiness gate is satisfied. No physical aircraft is connected. | Simulator status screenshot |
| MQR-06 | On desktop, select **휴대폰 조종 허용**. | The desktop grants the phone session; the mobile page changes to the authorized state. | Desktop and phone screenshots |
| MQR-07 | Move one phone virtual stick a small amount, then release it. Repeat with the other stick. | The desktop virtual aircraft responds on the correct axes; releasing a stick returns the axis to neutral. | Short screen recording; axis telemetry |
| MQR-08 | Leave the phone untouched for at least 2 seconds. | Stale input is neutralized; the desktop does not retain the last non-zero stick command. | Telemetry/log excerpt |
| MQR-09 | Lock the phone screen or switch the browser to the background. | The mobile client sends neutral input/loses freshness; desktop control is stopped or neutralized. | Time-stamped recording/log |
| MQR-10 | Restore the phone page and reconnect if needed. | Stale non-zero input must not resume automatically. Record whether a valid short reconnect preserves an existing grant. After explicit revocation or logout, require a new valid session and explicit PC grant. | Desktop/phone status |
| MQR-11 | Select **연결 종료** on the phone, then **연결 종료** on the desktop if the session remains. | Mobile input is neutralized, the WebSocket closes, and the session is revoked. | Status screenshots |
| MQR-12 | Attempt to reuse the same QR/invite after logout or revocation. | Reuse is rejected; a new QR must be generated. | Redacted error/status screenshot |

## Pass criteria

- MQR-01 through MQR-12 each have direct evidence.
- The physical phone, not browser emulation, performs the QR scan and stick gestures.
- Both stick axes are mapped correctly and return to neutral on release.
- Backgrounding, connection loss, stale packets, and session revocation cannot leave a non-zero input active.
- No real aircraft or FC is connected or controlled.
- QR/invite/token/password values are redacted from every saved artifact.

## Current status

| Area | Status |
|---|---|
| Worker HTTPS health / protocol | Automated CI pass |
| PC client API and host WebSocket contract | Automated CI pass |
| Mobile page HTTP / login / input / WebSocket contract | Automated CI pass |
| Allowed WebSocket origins / rejected unknown origin | Automated CI pass |
| Browser-emulated mobile preview and layout | Chromium and WebKit passed on review HEAD c6aae526 / run #161; physical device not tested |
| Whole-document mocked mobile session races | Chromium 5/5 and WebKit 5/5 on #161; includes baseline defect reproduction; not live authentication |
| Integrated candidate | Review-only; not deployed. Candidate hash matches both browser jobs and prior isolated Worker audit; complete deployed asset/configuration and physical phone acceptance remain open |
| Physical smartphone QR scan | **Not tested** |
| Physical smartphone authenticated control | **Not tested** |
| Physical smartphone disconnect/background safety | **Not tested** |
| Real FC / PX4 / ArduPilot / SITL | **Not tested; outside this QR acceptance scope** |

## Evidence record

For each test, record:
- Date/time (KST)
- Desktop browser and version
- Phone model, OS, and browser
- Test ID and pass/fail
- Relevant GitHub commit and Actions run
- Redacted screenshot or recording reference
- Any error message and exact reproduction steps

Do not mark an item passed based on the automated browser-emulation job. Physical-device tests require physical-device evidence.

## Review deployment preflight (2026-12-01 KST)

Evidence baseline: review commit `c6aae526245fdaf4a28d6b5847cf915596ab032e`; [regression #161](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359558), [live map #57](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359551), [public relay audit](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359558/job/142416445437). Public root HTML and Rev.AJ HTML matched historical hashes; this is not a complete asset manifest.

| Item | Required verification before review upload | Status |
|---|---|---|
| Production version | Exact active version ID and traffic allocation; retain rollback reference privately | Open |
| Worker bundle | Export and compare against the audited original; do not publish server source or secrets | Open for deployed version provenance |
| Static assets | Complete path manifest and hashes, asset routing and HTML handling options; preserve all unrelated files | Open |
| Runtime | Compatibility date, flags, migrations, binding names/types and routing rules | Open |
| Isolated review | Separate session storage, test-only authentication, explicit permitted review origin; verify no production state sharing | Open |
| Candidate | 190323 bytes; SHA-256 `1b8205459f9b3330f2abd8fdf0d349668377c3463fc4c49115c0ed9b494472f6` | Verified in CI and prior isolated audit |
| Public baseline | Root HTML 189246 bytes; SHA-256 `61a1623c2496b6c32d07d3fae15b961747b9df346d05c0d6a217862533ecd6b0` | Historical match at 14:13 KST; recheck before upload |

Abort upload on baseline mismatch, missing manifest, ambiguous routing/binding, or review isolation failure. After approved review upload, verify served candidate hash, health, allowed/denied origin policy, and all MQR-01 through MQR-12 tests using a physical phone and virtual simulator only. Never reuse production credentials or publish tokens. No production traffic changes or main merge authorized by this document.

[Chromium evidence](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359558/job/142416445302) · [WebKit evidence](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359558/job/142416445023) · [Deployment gate record](https://github.com/LWHFPV/TSD-FPV/pull/9#issuecomment-7302641701).

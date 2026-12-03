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
| MQR-07 | At a stable virtual hover, move each Mode 2 axis separately in both directions: left vertical throttle, left horizontal yaw, right vertical pitch, right horizontal roll. Release and return to neutral after each input. | The virtual altitude, heading and horizontal movement respond to the corresponding axis; all four axes return to neutral on release. Verify eight direction inputs individually. | Redacted simultaneous recordings of both devices, before/after telemetry and neutral state |
| MQR-08 | Leave the phone untouched for at least 2 seconds. | Stale input is neutralized; the desktop does not retain the last non-zero stick command. | Telemetry/log excerpt |
| MQR-09 | Lock the phone screen or switch the browser to the background. | The mobile client sends neutral input/loses freshness; desktop control is stopped or neutralized. | Time-stamped recording/log |
| MQR-10 | Restore the phone page and reconnect if needed. | Stale non-zero input must not resume automatically. Record whether a valid short reconnect preserves an existing grant. After explicit revocation or logout, require a new valid session and explicit PC grant. | Desktop/phone status |
| MQR-11 | Select **연결 종료** on the phone, then **연결 종료** on the desktop if the session remains. | Mobile input is neutralized, the WebSocket closes, and the session is revoked. | Status screenshots |
| MQR-12 | Attempt to reuse the same QR/invite after logout or revocation. | Reuse is rejected; a new QR must be generated. | Redacted error/status screenshot |
| MQR-13 | Before PC approval, attempt map pan/zoom on the physical phone; after approval, pan/zoom and use fit/center controls from the phone, then inspect both displays. Pan/zoom on the PC and inspect the phone. | Before grant, remote map commands cannot alter the PC map. After grant, the shared map position/zoom and vehicle location synchronize; fit/center works without mutating the mission route. Record only operations available in the verified mobile build, and report any missing required controls as unverified. | Redacted before/after map viewport and route evidence |
| MQR-14 | After explicit revocation, attempt a phone map operation and stick input. Create a new QR, scan on the phone, and grant again on PC. | Old session cannot change the map or move the virtual aircraft; the new session requires explicit approval and resumes only fresh input. | Redacted status and viewport/axis evidence |

## Pass criteria

- MQR-01 through MQR-14 each have direct evidence.
- The physical phone, not browser emulation, performs the QR scan and stick gestures.
- All four Mode 2 axes (eight directions) are mapped correctly and return to neutral on release. Map commands are grant-gated and the PC/phone viewport synchronizes without changing the mission plan.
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

Abort upload on baseline mismatch, missing manifest, ambiguous routing/binding, or review isolation failure. After approved review upload, verify served candidate hash, health, allowed/denied origin policy, and all MQR-01 through MQR-14 tests using a physical phone and virtual simulator only. Never reuse production credentials or publish tokens. No production traffic changes or main merge authorized by this document.

[Chromium evidence](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359558/job/142416445302) · [WebKit evidence](https://github.com/LWHFPV/TSD-FPV/actions/runs/46581359558/job/142416445023) · [Deployment gate record](https://github.com/LWHFPV/TSD-FPV/pull/9#issuecomment-7302641701).


## Latest review baseline and physical-device gate (2026-12-04 KST)

This section supersedes the historical status/commit references above, not the scope or the deployment safety restrictions. The historical records are retained for audit.

- Review PR [#22](https://github.com/LWHFPV/TSD-FPV/pull/22), baseline commit `0572635982dae2ad3f6c9cb15d596a7d302a3da5`, unchanged audited PC HTML Git blob `d831394a1e3207913d3f71b9442daf11074bbed0`.
- [Regression #211](https://github.com/LWHFPV/TSD-FPV/actions/runs/47130314777), attempt 2: all 80 jobs succeeded, including both 12-waypoint mission rounds at 2.2 km and 4.8 km radius, complete-course and independent-unit suites, mobile browser preview and relay contract. These are automated browser tests, not physical-phone acceptance.
- [Live map #107](https://github.com/LWHFPV/TSD-FPV/actions/runs/47130314659) and [review isolation #45](https://github.com/LWHFPV/TSD-FPV/actions/runs/47130314711): success.
- [Separate 20 km acceptance](https://github.com/LWHFPV/TSD-FPV/actions/runs/47131109267), commit `10793663bdef2ca67e637b39a5fc3a0543e568ed`: three browser jobs, nine viewport runs succeeded; 20 km limit is **test-only**, not part of this review PC HTML or deployed production.

### Required operator-provided deployment inputs (private)

1. Confirm an explicitly approved separate HTTPS review Worker origin matching the existing builder's naming convention. It must not be the production origin. Do not provision or deploy from this checklist without approval.
2. In the Cloudflare account, identify the active QGC relay Worker version and its traffic allocation. Supply the redacted version metadata, compatibility date/flags, Durable Object class/migrations/binding type and static asset routing options. Obtain the exact active source bundle and complete static asset manifest privately. Do not upload raw credentials or session records to GitHub or chat.
3. Verify the active source against the pinned Worker source SHA-256 in `tools/qgc-build-review-worker.cjs`. If the source differs, re-audit the actual source and routing anchors before any review build. A historical source hash alone is not proof of current deployment.
4. Use the existing builders only against verified source inputs and the approved origin. Keep the review Worker source and generated private assets outside the repository; create an independent Durable Object namespace for `QGC_REVIEW_RELAY` and a fresh review-only `QGC_REVIEW_OPERATOR_PASSWORD` through authorized account controls. Do not share the production binding, secret, or storage. Verify asset hashes and same-origin routing before any QR session.
5. On the separately approved review endpoint, complete all 14 physical test cases with a real smartphone and the virtual aircraft only. Record a pass/fail/not-tested result and redacted evidence per case. If the required account access or device operation is absent, keep these gates open; do not infer physical success from automated tests.

Current gate: **blocked pending authorized Cloudflare configuration/source access and explicit review origin approval; physical device acceptance not started.** No new deployment, production change, credential access or physical-device result is implied by this document update.

# EOIR 8-07-06-06 — physical-device acceptance gate

Status: PRODUCTION BASELINE — 8/8 user-reported physical-device checks passed on 2026-12-01 KST. ISOLATED CANDIDATE — NOT RUN on physical devices. Automated success must not be treated as physical-device acceptance.

## Evidence and target identity

- Isolated candidate: run [46633168762](https://github.com/LWHFPV/TSD-FPV/actions/runs/46633168762), commit `71928656acaef255cea717625300a9b38ed84a38`, artifact [15480406636](https://github.com/LWHFPV/TSD-FPV/actions/runs/46633168762/artifacts/15480406636).
- Candidate archive digest reported by GitHub: `sha256:22e582369b16ec01c47ac20716599581ff362efeda0f8794b65a78ce40426c04`.
- Candidate was built from baseline `bb657d2ed44123274b66cf8d38c293ff7805de1f`; candidate manifest contains the HTML SHA-256.
- Production browser read-only transport: [46634467425](https://github.com/LWHFPV/TSD-FPV/actions/runs/46634467425), 3/3, not authenticated or physical-device evidence.
- PR #11 remains separate; no deployment is authorized by this document.

## Physical-device test procedure

1. Record host URL, exact served HTML revision/hash, date, desktop browser/version, physical phone OS/browser/version and network type. A baseline run is useful to reproduce the fault but is not candidate acceptance. A file:// copy is not an equivalent HTTPS deployment origin.
2. Open QR connection form; enter the authorized password directly in the application, never in this document, chat, console, URL or test log. Record only success/failure and sanitized error.
3. Confirm QR generation and scan with the physical phone. Record whether the controller page loads and session joins, without storing the QR URL or session identifier.
4. Confirm MODE 2 joystick input changes the simulated aircraft state. Check both camera panes for actual changing frames, not a cached still. Toggle EO/IR and dual view; repeat recording if applicable.
5. Keep continuous changing imagery for 60 seconds; record any freezes, approximate duration and recovery. This duration is a proposed acceptance window, not a previously approved product requirement.
6. Disconnect phone network for 5 seconds, restore it, observe whether control and imagery resume. Record recovery time and whether manual reconnection was needed. Repeat once. No real aircraft is involved.
7. End the session, confirm control stops, reconnect using a new QR and confirm both controls and imagery again.
8. Repeat on an additional real OS/device if available; otherwise mark that platform NOT RUN.

## Evidence fields (production results reported by operator)

Operator submitted all eight checks as PASS for the actual deployed production page (`https://lwhfpv.github.io/TSD-FPV/TSD_EOIR_V24_Mission.html`). Exact served revision/hash, device/browser versions, network type, recovery duration, number of repetitions and independent logs were not supplied. No candidate deployment or candidate physical-device acceptance is inferred. No credentials or session identifiers were collected.

| ID | Check | Baseline | Candidate | Sanitized evidence |
|---|---|---|---|---|
| P01 | Valid authentication | PASS (operator) | NOT RUN | Authentication successful |
| P02 | QR generated | PASS (operator) | NOT RUN | QR generated normally |
| P03 | Physical phone joins | PASS (operator) | NOT RUN | Physical phone QR connection successful |
| P04 | MODE 2 control | PASS (operator) | NOT RUN | MODE 2 control signal delivered |
| P05 | EO/IR live panes | PASS (operator) | NOT RUN | EO/IR simultaneous video received |
| P06 | Continuous changing video and view changes | PASS (operator) | NOT RUN | 60-second continuous video received; separate view-toggle detail not reported |
| P07 | Network loss/recovery | PASS (operator) | NOT RUN | Recovery after communication loss reported; interval and recovery time not reported |
| P08 | End and reconnect | PASS (operator) | NOT RUN | Session termination and reconnection successful |

No passwords, cookies, tokens, host keys, QR URLs, full network dumps, or personal identifiers should be included in evidence. Screenshots must be redacted. Failure or missing evidence holds the gate open. Candidate test requires an authorized HTTPS preview with matching relay origin permissions; the artifact alone is not a hosted preview. Do not deploy production solely to collect this evidence.

## Disposition

Production baseline physical-device checklist: 8/8 operator-reported passes. No current failure reproduced in the reported run. Retain the isolated video-continuity candidate as an undeployed contingency; do not replace the working production page solely on the basis of isolated automation. Candidate physical acceptance and any release authorization remain open.

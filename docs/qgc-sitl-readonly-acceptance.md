# QGC independent SITL acceptance — read-only

Status: plan only; PX4 and ArduPilot execution unverified. Separate from physical-phone QR acceptance and EO/IR. Baseline HEAD `35931583a18f0656ae551af875a7c58e2642add8`; regression run 46593067900 (30/30 jobs), live-map 46593067907 (1/1), review isolation 46593067995 (1/1). These are browser/CI evidence, not SITL evidence.

## Isolation prerequisites

Use separate local disposable simulator environments for PX4 and ArduPilot, one at a time. Record exact upstream release/commit, OS, simulator and MAVLink decoder versions. No physical FC, serial device, production Relay, phone credentials or public ingress. Bind the receiver locally; enforce a receive-only application boundary and deny outbound vehicle traffic. No arming, mode change, mission upload, parameter writes or other flight commands. If telemetry requires an outbound request, stop and record the blocker rather than enabling it. Do not modify production or deploy a Worker.

## Acceptance matrix (run independently for each autopilot)

| ID | Check | Required evidence |
|---|---|---|
| S01 | Simulator starts in isolated environment | Process log, version and isolation configuration |
| S02 | Passive HEARTBEAT decoding | Redacted timestamped capture and decoded system/component identity |
| S03 | Passive position, altitude and attitude decoding | Compare recorded messages to UI; explicitly distinguish units, altitude datum and unavailable values |
| S04 | Missing or invalid telemetry | UI indicates unavailable, never fabricates valid position |
| S05 | Receive interruption | UI indicates stale/disconnected within documented threshold; no control enabled |
| S06 | Receive restoration | Fresh data replaces stale data; no previous-session state reuse |
| S07 | Read-only enforcement | Network capture and application audit show zero outbound vehicle commands |
| S08 | Shutdown and cleanup | Processes stopped, local endpoints closed, no production changes |

Use recorded telemetry fixtures for decoder development only; fixtures cannot satisfy live SITL acceptance. If a browser adapter is missing, document that interface gap before implementation. Keep PX4 and ArduPilot results separate (0/8 each until executed). Record commit, UTC/KST timestamp, exact environment, test ID, pass/fail/blocked, logs and artifact hashes. Do not infer success from browser regression or Relay health.

## Approval boundary

This document authorizes no deployment, main merge, secret change or command transmission. Physical QR scan and authenticated smartphone control remain unverified; follow the separate physical acceptance document only in an explicitly approved isolated review environment. Actual FC remains outside this plan. Next step: provision an isolated receive-only SITL environment and verify the isolation before starting either simulator.

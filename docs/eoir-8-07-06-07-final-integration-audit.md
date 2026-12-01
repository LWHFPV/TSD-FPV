# EOIR 8-07-06-06-07 — final integration audit

Date: 2026-12-01 KST

## Production continuity disposition

- Current main HEAD observed: `a0c90a8abe7c70ded81382cb88b7dba15bbe330b`.
- Main EOIR HTML Git blob `78c8481a4ab9ec119efb49ee294f4f71480da5c8` equals the approved UI80 baseline file at `bb657d2ed44123274b66cf8d38c293ff7805de1f`. This compares repository objects, not a freshly downloaded served response.
- Operator reported 8/8 actual production PC/phone checks passed; details and limitations in [device acceptance](eoir-8-07-06-06-device-acceptance.md).
- [Production transport run 46634467425](https://github.com/LWHFPV/TSD-FPV/actions/runs/46634467425): 3/3 diagnostic requests; no authenticated session tested by CI.
- [Isolated candidate run 46633168762](https://github.com/LWHFPV/TSD-FPV/actions/runs/46633168762): 20 inline syntax checks + 6 teardown + 6 freshness + 30 browser native + 12 loopback + 9 CORS = 83/83. Candidate not deployed or physically accepted.
- No change to production HTML or release requested by this audit. Operational connection recovery is supported by operator evidence; the underlying historical fault mechanism is not conclusively established.

## Separate candidate and PR integration blockers

- QR patch branch HTML blob `cb6e92614a62517e5761df84f8f03f5ad6d88447` differs from main.
- PR #11 head `60b80bc8792fec5fc04324a283037da90397cc39`, HTML blob `a6bcee46f925f1720dc2f4c96a145cdac9ec1a7b`, not merged.
- Latest PR runs [46592269361](https://github.com/LWHFPV/TSD-FPV/actions/runs/46592269361) and [46592262686](https://github.com/LWHFPV/TSD-FPV/actions/runs/46592262686) failed offline UI smoke and targeted AR/gimbal steps.
- Job 142452755332 contains three named failed assertions: tutorial guided lesson launch and exit (#tutorialLocate outside viewport); tutorial drag stays within viewport (#tutorialDialog hidden, possibly downstream of first failure); reached waypoint advances projected next marker (15-second wait timeout; cause not yet isolated).
- First waypoint route and following waypoint guidance render passed in that same job. Do not label the entire AR feature as failed or pass.
- Next diagnostic: isolate tutorial panel layout and dialog launch before drag; independently capture actual waypoint progression/state and marker projection rather than increasing timeouts or bypassing assertions.
- Keep operational QR baseline unchanged; hold PR #11 merge and candidate release until corresponding gates pass. Do not count the physical production checklist as candidate acceptance.

## Gate status

Production operator-reported QR connection: PASS (8/8 in reported run).
Final cross-candidate integration / release: OPEN. No additional browser execution performed by this audit.

# EO/IR homepage — 02-04

Date: 2026-12-04 KST. Scope: homepage EO/IR only; no deployment.

Baseline: main / TSD_EOIR_V24_Mission.html, blob 915c5168b20f368821a6b7d46083b5e898f5647f.

Verified source evidence:
- Embedded MapLibre GL JS 5.15.0, line 1550: Marker.setOpacity resets normal opacity to "1" and covered opacity to "0.2"; _updateOpacity writes the inline style using isLocationOccluded and terrain depth checks.
- renderMissionNodes, line 4007: marker created with element and draggable only; no explicit opacity override. Selection handler changes selected class. CSS selected class changes background only.
- Insertion marker line 4034 and POI line 4040 are separate; no change proposed for these without evidence.

Candidate (not applied): explicitly set waypoint marker opacity using marker.setOpacity('1','1') for the mission node path only, subject to browser A/B testing. Do not override global marker behavior or remove terrain depth testing globally.

Next: reproduce actual mobile/tablet click on the original app and compare computed opacity, inline style, occlusion status, terrain depth and selection. Then apply a narrowly scoped candidate and run Chromium/WebKit/Firefox regression incl. point addition, selection, drag and mission execution. Prior reported isolated 8/8 is not a browser test; no new browser test executed. Production source unchanged.

## 02-04-02 browser candidate verification — 2026-12-04

- Run 47261743597: isolated real embedded MapLibre A/B controlled-occlusion test 12/12; original covered opacity 0.2, candidate 1.
- Run 47272884713: full application 0/12; eight tap interception failures, four Firefox initialization timeouts.
- Run 47291547683: 6/12; all tablet profiles passed; mobile had no exposed canvas point with 70px clearance. Firefox Xvfb/software-rendering retry passed on tablet.
- Run 47299095557, candidate commit f0abbf09275fd381633c39470c2ed8d46ce5e307: isolated 12/12 and full HTML interaction 12/12, three engines, mobile 390x844 and tablet 768x1024, two repetitions each; three waypoints created, previously unselected waypoint tapped, selected opacity 1, no page errors. Mobile-only <=600px panel placed at bottom with 38dvh maximum height. Full HTML test uses actual browser touchscreen events, not a physical phone/tablet. No flight execution tested. Candidate remains an Actions artifact; no deployment or main write.
- Main source blob checked this round: 915c5168b20f368821a6b7d46083b5e898f5647f.
- Next: full automatic mission flight integration, including plan preparation, upload, start, progression, pause/resume and completion. Physical device confirmation remains separate.

## Final scope correction — user instruction

Retain ONLY the one-line waypoint opacity candidate, artifact 15806811821 of run 47261743597. The exact patch preserves all other bytes; isolated A/B tests 12/12. Do not include the subsequent mobile panel layout candidate or any automatic mission changes. User reports existing automatic flight works. The later automated UI failures do not establish production defects. Automatic regression push triggers removed; no new scope expansion. The opacity-only candidate has not independently passed the later full-app touch suite (which included the layout patch). Production source unchanged; no deployment authorized.

## Final acceptance evidence

Run 47322798451 succeeded. Opacity-only exact one-line patch, original layout and flight logic preserved. Chromium mobile 390x844 and tablet 768x1024, twice each, 4/4 passed; 3 markers at opacity 1 in every case. Synthetic map events, real browser screenshots, not physical-device tests. Artifact 15834836487 contains final candidate HTML, four screenshots and results. Main source blob at final check: 915c5168b20f368821a6b7d46083b5e898f5647f. No new functional scope; pending deployment approval only.

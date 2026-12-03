# EO/IR homepage — 02-04

Date: 2026-12-04 KST. Scope: homepage EO/IR only; no deployment.

Baseline: main / TSD_EOIR_V24_Mission.html, blob 915c5168b20f368821a6b7d46083b5e898f5647f.

Verified source evidence:
- Embedded MapLibre GL JS 5.15.0, line 1550: Marker.setOpacity resets normal opacity to "1" and covered opacity to "0.2"; _updateOpacity writes the inline style using isLocationOccluded and terrain depth checks.
- renderMissionNodes, line 4007: marker created with element and draggable only; no explicit opacity override. Selection handler changes selected class. CSS selected class changes background only.
- Insertion marker line 4034 and POI line 4040 are separate; no change proposed for these without evidence.

Candidate (not applied): explicitly set waypoint marker opacity using marker.setOpacity('1','1') for the mission node path only, subject to browser A/B testing. Do not override global marker behavior or remove terrain depth testing globally.

Next: reproduce actual mobile/tablet click on the original app and compare computed opacity, inline style, occlusion status, terrain depth and selection. Then apply a narrowly scoped candidate and run Chromium/WebKit/Firefox regression incl. point addition, selection, drag and mission execution. Prior reported isolated 8/8 is not a browser test; no new browser test executed. Production source unchanged.

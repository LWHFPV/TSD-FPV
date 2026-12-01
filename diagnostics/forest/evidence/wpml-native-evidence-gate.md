# 8-5-5 / 8-5-6 evidence gate

Review-only. Not a flight approval, executable route, or claim of device compatibility.

## Accepted software evidence

- 142 Python tests, 20 WPML mapping tests included, 67 UI data-contract tests.
- All seven jobs passed on commit fad7130968e6f4aa36e878157c3cc9a9e0f0c734: https://github.com/LWHFPV/TSD-FPV/actions/runs/46630022336
- Archived DEM single and multi-sortie mapping fixtures: 64 and 1067 waypoints, respectively.
- Actual archive vertical-reference declarations were empty, status unknown; absolute WPML conversion remains disallowed.
- Existing result artifact: https://github.com/LWHFPV/TSD-FPV/actions/runs/46630022336/artifacts/15476784176

## Source distinction

DJI's public WPML examples describe format syntax; they are not device-exported evidence. A DJI Fly file cannot establish Pilot 2 compatibility. Terrarium elevation encoding and EPSG:3857 establish neither a vertical datum nor geoid transformation accuracy. No conversion from the archived DEM to executable WPML altitude is accepted without traceable vertical-reference metadata and independent control-point evidence.

References:
- https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/template-kml.html
- https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/waylines-wpml.html
- https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/overview.html

## Native evidence still missing

For each relevant aircraft/controller/firmware combination, retain the unchanged device-exported KMZ, its SHA-256, controller model, Pilot 2 (or Fly) version, aircraft firmware, selected camera, and height reference. Compare its declarations with the read-only auditor. Do not substitute synthetic fixtures or public examples for native provenance. Native import/preview and physical capture verification remain separate evidence gates. The DEM archive's vertical metadata and actual conversion control points are also outstanding.

The regression workflow writes dem-vertical-reference-review.json into the existing forest-adaptive-plan-fixture artifact. This file records archive identity and declared metadata without inventing a datum. It never authorizes absolute-height export or flight.

## DEM source trace

The original collection run (https://github.com/LWHFPV/TSD-FPV/actions/runs/45838638016, job 139974088423) records the Mapzen/AWS tile URL, SHA-256, X-Imagery-Sources and ETag per tile in dem-provenance.json. The regression artifact now retains those existing declarations without a new download. A missing header must remain null. Even a populated header establishes contributor lineage, not the source of every pixel or a certified vertical transformation.

Provider references:
- https://github.com/tilezen/joerd/blob/master/docs/data-sources.md
- https://www.mapzen.com/blog/terrain-tile-service/
- https://aws.amazon.com/blogs/publicsector/announcing-terrain-tiles-on-aws-a-qa-with-mapzen/

Do not change the pinned archive or its SHA-256. No new flight export or controller approval is enabled. Software review is complete at the pinned evidence commit; native and vertical-reference field verification remain open. Next: inspect the retained tile-source declarations, obtain independently documented elevation control points and the original controller files. Do not indefinitely add synthetic tests as a substitute for these inputs.

## Independent DEM review conclusion (2026-12-01)

All 7,225 archived sample locations and 1,131 waypoint occurrences (one single and eight split simulation missions) were compared to hash-pinned Copernicus GLO-30 DSM. The original four tile source headers were null. Raw grid RMSE is 6.03 m; maximum absolute grid difference is 36.40 m. Home-relative terrain differences at mission vertices reach 20.26 m for the single simulation and 39.37 m for the split simulations. These are paired model differences, not verified terrain errors or flight clearance margins.

The evidence is preserved in independent-dem-final-evidence-20261201.json. Independent run 46633527256 and seven-job regression 46633527735 passed on 9ac8cbf58531bfd3bbe5c9f09f3f29839c8deb15; 142 Python tests (including 20 WPML mapping tests) and 67 UI contracts passed. The archived DEM datum remains unknown. Copernicus product documentation specifies EGM2008, but no vertical transform or independent surveyed control-point comparison has been verified. A native device-exported KMZ and controller/firmware provenance are still missing. 8-5-6 software and model comparison are complete; physical evidence gate remains open. 8-5-7 executable export remains blocked. No further synthetic regression can establish those missing facts.

## Official SDK and public KMZ structural comparison closure (2026-12-01)

Evidence: wpml-legacy-scope-final-20261201.json, source commit 2be8b58cb2c4e5e8d6e38b5707fc531701a01f30, public audit run 46646944648, full regression 46646944752. The read-only auditor now compares the exact DJI 1.0.0 nested globalHeight declaration scope observed in the official SDK example: 4/4 values match; the separate public Mavic 3M DJI 1.0.6 direct Folder declaration remains 2/2. No unresolved height declarations among these six recognized sample points. The official SDK Flight Task example uses a distinct corp namespace and remains explicitly rejected; it is not silently aliased to DJI WPML. 153 Python tests, 67 UI contracts, and seven regression jobs passed. The SDK and third-party samples are not verified user-controller native exports and contain no proof of actual 2-second capture. 8-5-6 read-only software comparison is complete within available evidence; native controller/firmware provenance, vertical datum and physical validation remain unresolved. 8-5-7 executable export remains blocked; no operational deployment or flight authorization.

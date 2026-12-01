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

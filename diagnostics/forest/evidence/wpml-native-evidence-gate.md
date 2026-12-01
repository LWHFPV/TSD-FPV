# 8-5-5 / 8-5-6 evidence gate

Review-only. Not a flight approval, executable route, or claim of device compatibility.

## Accepted software evidence

- 139 Python tests (run 46626439866, simulation-regression job 142569298278), including 4 vertical-reference evidence tests.
- 67 UI data-contract tests.
- Archived DEM single and multi-sortie mapping fixtures: 64 and 1067 waypoints, respectively.
- Prior full seven-job regression passed on commit 465f958de896b7c215e0d6dc741b58f84a41fd1d (run 46625210469).
- Current full browser/package run was not yet complete at time of this note.

## Source distinction

DJI's public WPML examples describe format syntax; they are not device-exported evidence. A DJI Fly file cannot establish Pilot 2 compatibility. Terrarium elevation encoding and EPSG:3857 establish neither a vertical datum nor geoid transformation accuracy. No conversion from the archived DEM to executable WPML altitude is accepted without traceable vertical-reference metadata and independent control-point evidence.

References:
- https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/template-kml.html
- https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/waylines-wpml.html
- https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/overview.html

## Native evidence still missing

For each relevant aircraft/controller/firmware combination, retain the unchanged device-exported KMZ, its SHA-256, controller model, Pilot 2 (or Fly) version, aircraft firmware, selected camera, and height reference. Compare its declarations with the read-only auditor. Do not substitute synthetic fixtures or public examples for native provenance. Native import/preview and physical capture verification remain separate evidence gates. The DEM archive's vertical metadata and actual conversion control points are also outstanding.

The regression workflow writes dem-vertical-reference-review.json into the existing forest-adaptive-plan-fixture artifact. This file records archive identity and declared metadata without inventing a datum. It never authorizes absolute-height export or flight.

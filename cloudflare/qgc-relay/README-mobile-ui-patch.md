# QGC Relay mobile sidebar patch

This is an additive CSS patch for the existing Worker-hosted mobile controller page.

## What it changes
- Uses 44 px left/right sidebar columns on viewports wider than 380 px.
- Uses 42 px columns at 380 px and below.
- Sets sidebar buttons to a consistent 32 px height.
- Keeps Korean words intact with `word-break: keep-all`, allowing line breaks at spaces.

## Verification
The exact CSS file is loaded by `tests/qgc-mobile-smoke.cjs` and previewed against the deployed Worker page in portrait compact (360 px), portrait (390 px), and landscape (844 px) browser contexts.

## Deployment restriction
This file is a previewable patch, not a deployment package. The current Cloudflare Worker source is not versioned in this repository, and the available historical Rev.AP archive is not proof of the currently deployed `public/index.html`. Before deployment:
1. Export and back up the current Worker project.
2. Confirm the deployed `public/index.html` is the same source revision being edited.
3. Apply this CSS after the existing page styles without replacing unrelated HTML or JavaScript.
4. Re-run the mobile smoke job and inspect all three screenshots.
5. Obtain explicit approval before publishing to Cloudflare.

No Worker code, credentials, QR authentication, HTTP API, or WebSocket protocol is changed by this patch.

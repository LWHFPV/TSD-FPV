# EOIR 8-06-03-C relay recovery handover
Status: BLOCKED — backend owner/deployment access not established. Do not merge or deploy the client as a QR fix.
## Observed evidence
2026-12-01 16:52 KST, run 46601960499, job 142485173401, commit 21abc7d78d284ff6910a11b91837a2ad046e5492:
OPTIONS, POST JSON, POST text all HTTP 403; CORS origin not allowed; POST JSON problem fields detail/status/title/type, policy category; CF-Ray present. Denial layer unconfirmed. Valid credentials were not tested.
## Client contract recovered from rev16/part-23.txt and part-24.txt
Relay origin https://tsd-eoir-qr-link.amiablecoati.chatgpt.site; allowed production browser origin https://lwhfpv.github.io.
POST /api/link actions observed: create, invite, poll, configure, direct, disconnect, reset-flight, depart.
Create accepts config, hostDocument, password; client consumes id, hostKey, invite, qr. Invite must point to same relay origin /controller/<session-id>/...; qr is SVG string. Poll uses text/plain; other actions application/json. Host client expects sender, packet, age for fresh control input. Session identifiers/host keys must retain existing validation. POST /api/eoir-view publish accepts id, key, image, state; JPEG fallback and direct video must remain compatible.
This is a client-derived subset, not a complete server contract. Obtain actual server source and mobile controller implementation before replacement.
## Required recovery
1. Locate the original hosting project and identify which access policy returns 403. Inspect deployment logs and access rules; do not disable authentication.
2. Permit only the intended browser origin for the cross-origin API. OPTIONS must return successful preflight with POST and content-type allowed; ensure CORS headers also on controlled rejection and successful responses. Do not expose secrets or allow arbitrary session access.
3. Re-run existing workflow. Verify readable rejection, then authorized create with a secret supplied through an approved secure path; confirm invite/QR and actual mobile connection, control and video. No pass based on mocks alone.
4. Preserve PR #11, main and deployed page until acceptance. Do not modify tsd-qgc-relay or unrelated Workers.

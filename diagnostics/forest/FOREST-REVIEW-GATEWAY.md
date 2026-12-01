# TSD Forest Review API — deployment candidate (not deployed)

## Boundary

The existing TSD airspace/weather Worker is unchanged. This is a separate authenticated, archived-replay-only service. It is not an operational mission planner, a live nationwide DEM API, or DJI flight approval.

- Browser -> authenticated HTTPS review gateway -> authenticated private Python origin -> pinned DEM/weather archive.
- The Python origin listens only on 127.0.0.1:8766, rejects direct browser Origin headers, serves only health/plan, and has a single calculation worker with bounded request/result sizes and calculation timeout.
- Gateway validates the Cloudflare Access JWT signature against the configured team's JWKS, verifies audience, issuer, time and subject, limits requests, requires the exact browser origin for POST, disallows redirect, and never returns the service token to the browser.
- Rate limits are per Cloudflare location, not a globally consistent concurrency guarantee. Additional ingress/queue protection, load testing and monitoring remain necessary before release.

## Deployment prerequisites — not yet configured

1. Provision an approved persistent Python host with Python 3.12, Pillow 11.3.0 and pyproj 3.7.1. Restore original archive artifact 15126602915 from run 45838638016 and verify SHA256 89469a00f528920d3d7d02fe21b82f80cc1a01cceeb1f9bcde8757b607b1d903.
2. Set a generated random FOREST_SERVICE_TOKEN through the host secret manager. Run python diagnostics/forest/forest_planner_private_service.py <verified-archive> --port 8766. Never commit the secret or place it in JS.
3. Configure a managed HTTPS origin tunnel restricted to the review gateway; set HTTP Host header to 127.0.0.1:8766. Require ingress authentication and do not expose the Python port to the internet. Verify TLS and denied direct requests.
4. Configure a separate Cloudflare Access application for the review website/API. Set FOREST_ACCESS_ISSUER (HTTPS team hostname), FOREST_ACCESS_AUD (application audience), FOREST_ALLOWED_ORIGIN (exact HTTPS review website origin), FOREST_PRIVATE_ORIGIN (fixed HTTPS origin hostname), FOREST_SERVICE_TOKEN (secret), FOREST_REVIEW_RATE (rate-limit binding). Use least-privilege policies. No public anonymous endpoint is authorized by this candidate.
5. Prefer a same-origin HTTPS review UI and API to avoid third-party cookie and Access preflight problems on GitHub Pages. The ordinary Pages HTML does not contain the deployment marker and never probes a remote calculation API. Build the isolated review-site candidate with `node tools/forest/build-authenticated-review-site.mjs`. Host the generated `forest-authenticated-review-site` files and route `/api/forest-planner/*` to the authenticated gateway on the exact same HTTPS origin. The marked UI enables calculation only after an authenticated archived-replay health response, and disables it on 401/403. No secret is embedded in the site. Existing Pages loopback behavior remains available. Do not deploy or enable remote calculation before real Access and gateway connectivity have passed.
6. Test authenticated health, valid archived request, invalid/expired Access token, CORS, upstream outage, concurrency, resource limits, secret leakage and all three real browser engines. Verify live runtime and archive coverage separately before approving a release.

## Sources

- https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- https://developers.cloudflare.com/tunnel/concepts/routing/
- https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/

## Release gate

Do not merge, deploy, expose an origin, or treat a synthetic JWT/mocked transport test as a successful Cloudflare deployment. Real batteryEstimatePct remains null; flightApproved remains false. Archive availability, current canopy, current airspace, real battery data, actual RC 2 compatibility and live terrain coverage remain unverified.

## Browser candidate verification

The CI browser test substitutes the HTTPS transport and Access responses, using the actual archived DEM plan fixture. It checks unmarked Pages behavior, denied authentication, incorrect health contract, authorized calculation and expired access. This does not verify a real TLS certificate, Access cookie, Tunnel, deployed Worker or Python operating host.

## Integrated mapping review (8-5-7-03)
Successful local and authenticated review-server plan responses now include `wpmlMappingReview`, produced by the existing offline mapping module from the same plan. It contains sortie counts, zero-based candidate row indices, capture contract, device/lens/height evidence and blockers. A rejected mapping emits a separate error without discarding the existing simulation plan. No route XML, KMZ, controller compatibility, physical capture or flight approval is generated. Existing HTTP origin/authentication and response size limits remain in place. Browser UI and public deployment are unchanged. The local CLI mapper remains available for saved plan JSON.

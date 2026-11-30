import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";

const root = process.cwd();
const fixtureDir = process.env.FOREST_PLAN_FIXTURE_DIR;
const plannerFixture = fixtureDir ? {
  request: JSON.parse(await readFile(path.join(fixtureDir, "planner-request.json"), "utf8")),
  result: JSON.parse(await readFile(path.join(fixtureDir, "planner-result.json"), "utf8"))
} : null;
const polygon = plannerFixture
  ? plannerFixture.request.corners.map(p => [p.lat, p.lng])
  : [[37.0000, 127.0000], [37.0000, 127.0005], [37.0005, 127.0005], [37.0005, 127.0000]];
const home = plannerFixture?.request.home || { lat: 36.9999, lng: 126.9999 };
const mime = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const rel = pathname === "/" ? "forest-patrol-planning.html" : pathname.replace(/^\/+/, "");
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403); res.end("forbidden"); return; }
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404); res.end("not found");
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const browserName = process.env.BROWSER || "chromium";
const engine = { chromium, firefox, webkit }[browserName];
if (!engine) throw new Error("Unsupported browser " + browserName);
const browser = await engine.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 950 }, acceptDownloads: true, timezoneId: "UTC" });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", e => pageErrors.push(e.message));
  await page.goto("http://127.0.0.1:" + port + "/forest-patrol-planning.html", { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForFunction(() => !!window.__forestPage?.map && !!window.__forestAdaptivePlanUI && !!window.L, null, { timeout: 45000 });

  await page.route("**/api/forecast**", async route => {
    const start = new Date(Date.now() + 60 * 60 * 1000);
    const times = Array.from({ length: 8 }, (_, i) => {
      const kst = new Date(start.getTime() + 9 * 60 * 60 * 1000 + i * 60 * 60 * 1000);
      return kst.toISOString().slice(0, 16);
    });
    const values = (n) => Array.from({ length: 8 }, () => n);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      timezone: "Asia/Seoul", hourly: {
        time: times, temperature_2m: values(4), relative_humidity_2m: values(65),
        precipitation_probability: values(20), wind_speed_10m: values(4.2),
        wind_gusts_10m: values(7.1), visibility: values(12000)
      }
    }) });
  });
  await page.route("**/api/airspace**", async route => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      status: "partial", source: "mock VWorld", partial: true, complete: false,
      matches: [], checked_layers: ["prohibited", "restricted"],
      failure_codes: ["mock_remaining_layers_unavailable"],
      message: "E2E 부분 응답 · 비행 허가 아님"
    }) });
  });
  const sourceAudit = await page.locator("#forestOfficialDataStatus").innerText();
  assert.match(sourceAudit, /10,274,323행/);
  assert.match(sourceAudit, /2016-01-05~2023-04-30/);
  assert.match(sourceAudit, /EPSG:5186/);
  assert.match(sourceAudit, /실시간 발생 현황이 아닙니다/);

  if (plannerFixture) {
    const s = plannerFixture.request.settings;
    await page.locator("#plannerAircraft").selectOption(s.aircraft);
    await page.locator("#plannerCamera").selectOption(s.camera_profile);
    await page.locator("#plannerAltitudeMode").selectOption(s.altitude_mode);
    await page.locator("#plannerHeight").fill(String(s.height_m));
    await page.locator("#plannerSpeed").fill(String(s.speed_mps));
    await page.locator("#plannerSide").fill(String(s.side_target_pct));
    await page.locator("#plannerFront").fill(String(s.front_target_pct));
    await page.locator("#plannerCanopy").fill(String(s.canopy_m));
    await page.locator("#plannerAsOf").fill(new Date(plannerFixture.request.as_of).toISOString().slice(0, 16));
    await page.locator("#plannerForecast").fill(new Date(plannerFixture.request.forecast_time).toISOString().slice(0, 16));
  }
  await page.locator("#plannerPickHome").click();
  await page.evaluate(p => window.__forestPage.map.fire("click", { latlng: window.L.latLng(p.lat, p.lng) }), home);
  await page.locator("#plannerPickCorners").click();
  for (const point of polygon) {
    await page.evaluate(p => window.__forestPage.map.fire("click", { latlng: window.L.latLng(p[0], p[1]) }), point);
  }
  assert.match(await page.locator("#plannerStatus").innerText(), /외곽 4점 입력 완료/);
  await page.locator("#plannerCheckLiveContext").click();
  await page.waitForFunction(() => window.__forestLiveContext?.checkedAt, null, { timeout: 10000 });
  const liveText = await page.locator("#plannerLiveContext").innerText();
  assert.match(liveText, /기상 예보: 조회 완료/);
  assert.match(liveText, /공역: 확인 불완전/);
  assert.match(liveText, /비행 승인: 불가/);
  assert.equal(await page.evaluate(() => window.__forestLiveContext.flightApproved), false);
  assert.equal(await page.evaluate(() => window.__forestLiveContext.airspaceComplete), false);
  assert.equal(await page.evaluate(() => window.__forestLiveContext.weatherVerified), true);
  assert.equal(await page.evaluate(() => window.__forestLiveContext.airspaceStatus), "partial");
  assert.ok(await page.evaluate(() => window.__forestPage.map.getZoom()) >= 14, "map must auto-zoom to selected polygon");
  if (!plannerFixture) await page.locator("#plannerCanopy").fill("0");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#plannerExport").click()
  ]);
  const requestPath = await download.path();
  const request = JSON.parse(await readFile(requestPath, "utf8"));
  assert.equal(request.schema, "tsd.forest.adaptive-plan-request/1");
  assert.equal(request.mode, "archived_replay_only");
  assert.equal(request.corners.length, 4);
  assert.equal(request.settings.max_waypoints, 200);
  assert.equal(request.settings.canopy_m, 0);
  assert.equal(request.constraints.photo_interval_s, 2);
  assert.equal(request.constraints.battery_limit_pct, 60);
  if (plannerFixture) {
    assert.deepEqual(request.home, plannerFixture.request.home, "exported home must match the Python planner request");
    assert.deepEqual(request.corners, plannerFixture.request.corners, "exported four-corner polygon must match the Python planner request");
    assert.deepEqual(request.settings, plannerFixture.request.settings, "exported settings must match the Python planner request");
    assert.equal(request.as_of, plannerFixture.request.as_of);
    assert.equal(request.forecast_time, plannerFixture.request.forecast_time);
  }

  let result = plannerFixture?.result || null;
  if (!result) {
  const missionCorners = polygon.map(p => ({ lat: p[0], lng: p[1] }));
  const waypoints = [
    { index: 1, lat: 37.0001, lng: 127.0001, heightM: 60, speedMps: 5, action: "none" },
    { index: 2, lat: 37.0002, lng: 127.0001, heightM: 60, speedMps: 5, action: "none" },
    { index: 3, lat: 37.0003, lng: 127.0002, heightM: 60, speedMps: 5, action: "none" },
    { index: 4, lat: 37.0004, lng: 127.0002, heightM: 60, speedMps: 5, action: "none" }
  ];
  const events = [
    { waypointIndex: 1, row: 1, sequence: 1, elapsedS: 0, mode: "timed_straight_leg" },
    { waypointIndex: 2, row: 1, sequence: 2, elapsedS: 2, mode: "timed_straight_leg" },
    { waypointIndex: 3, row: 2, sequence: 1, elapsedS: 0, mode: "timed_straight_leg" },
    { waypointIndex: 4, row: 2, sequence: 2, elapsedS: 2, mode: "timed_straight_leg" }
  ];
  result = {
    mission: {
      schema: "tsd.survey.simulation/1", simulationOnly: true, aircraft: "DJI Air 3", cameraProfile: "AIR3_WIDE_12MP",
      home, corners: missionCorners,
      settings: { altitudeMode: "takeoff", heightM: 60, speedMps: 5, sideOverlapPct: 80, frontOverlapPct: 70, photoIntervalS: 2, photoMP: 12, gimbalPitchDeg: -90, batteryLimitPct: 60, end: "home" },
      waypoints,
      routeSegments: [
        { fromIndex: 1, toIndex: 2, type: "survey_straight", captureDuringSegment: true },
        { fromIndex: 2, toIndex: 3, type: "turn_transition", captureDuringSegment: false },
        { fromIndex: 3, toIndex: 4, type: "survey_straight", captureDuringSegment: true }
      ],
      photoPlan: {
        triggerMode: "timed_straight_leg", intervalS: 2, events,
        rows: [{ row: 1, waypointIndices: [1, 2] }, { row: 2, waypointIndices: [3, 4] }],
        actualShutterIntervalVerified: false, captureDuringTurns: false, waypointPhotoCommands: 0
      },
      evidence: { terrain: "model", weather: "model", batteryEstimatePct: null, canopyAssumptionM: 0, canopyVerified: false }
    },
    terrain: {
      weather: { kind: "archived_model_forecast", freshness: "stale_replay_only", ageHours: 93.5 },
      surfaceGrid: { rowCount: 17, columnCount: 17, sampleCount: 289, rows: Array.from({ length: 17 }, (_, r) => Array.from({ length: 17 }, (_, c) => ({ lat: 37 + r * 0.00001, lng: 127 + c * 0.00001, xM: c * 5, yM: r * 5, elevationM: 480 + r + c }))) },
      routeSurface: waypoints.map((p, i) => ({ index: i + 1, lat: p.lat, lng: p.lng, xM: i * 10, yM: i * 4, terrainM: 490, absoluteAltitudeM: 550, modelAGLM: 60 }))
    },
    overlap: { frontBelowTarget: 0, sideBelowTarget: 0, frontMinPct: 72.4, sideMinPct: 81.9, limitations: ["simulation only"] },
    diagnostics: { flightApproved: false, batteryEstimatePct: null, canopyVerified: false }
  };
  }
  await page.locator("#plannerResultFile").setInputFiles({
    name: plannerFixture ? "actual-dem-plan-result.json" : "synthetic-plan-result.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(result))
  });
  await page.locator("#plannerLoadResult").click();
  assert.match(await page.locator("#plannerStatus").innerText(), /결과 JSON 구조/);
  assert.match(await page.locator("#plannerDetails").innerText(), new RegExp("웨이포인트: " + result.mission.waypoints.length + "/200"));
  assert.match(await page.locator("#plannerDetails").innerText(), /배터리 사용량: 계산하지 않음/);
  assert.match(await page.locator("#plannerDetails").innerText(), /3D 미리보기: DEM 기반 등각 투영 표면/);
  if (plannerFixture) {
    assert.equal(result.terrain.weather.freshness, "stale_replay_only");
    assert.equal(result.diagnostics.batteryEstimatePct, null);
    assert.equal(result.diagnostics.flightApproved, false);
    assert.equal(result.mission.waypoints.length, 131);
    assert.equal(result.terrain.surfaceGrid.sampleCount, 289);
  }
  assert.ok(await page.evaluate(() => { const c = document.getElementById("plannerTerrain3d"); return c && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some(v => v > 0); }), "isometric DEM canvas must be rendered");
  await mkdir("forest-browser-evidence", { recursive: true });
  await page.screenshot({ path: "forest-browser-evidence/adaptive-planner-ui.png", fullPage: true });
  await writeFile("forest-browser-evidence/status.json", JSON.stringify({
    browser: browserName, result: "passed", requestExport: "passed",
    fourCornerSelection: "passed", resultImportAndValidation: "passed",
    plannerEvidence: plannerFixture ? "actual archived DEM/weather Python output" : "synthetic UI contract fixture",
    liveContextContractTest: "mocked Worker response only; live provider not verified",
    flightApproval: false, batteryEstimate: null, liveWeather: false
  }, null, 2));
  assert.deepEqual(pageErrors, []);
  console.log("Forest adaptive planner browser E2E passed: " + browserName);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}

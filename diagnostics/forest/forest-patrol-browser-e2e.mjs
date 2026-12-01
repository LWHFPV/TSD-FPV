import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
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
let port = server.address().port;
let bridge = null;
const bridgeArchive = process.env.FOREST_REVIEW_ARCHIVE;
if (bridgeArchive) {
  bridge=spawn("python",["diagnostics/forest/forest_planner_review_server.py",bridgeArchive,"--port","0"],{cwd:root,stdio:["ignore","pipe","inherit"]});
  port=await new Promise((resolve,reject)=>{
    let output="";
    const timer=setTimeout(()=>{bridge.kill();reject(new Error("review bridge startup timeout"));},15000);
    bridge.once("error",e=>{clearTimeout(timer);reject(e);});
    bridge.once("exit",code=>{clearTimeout(timer);reject(new Error("review bridge exited "+code));});
    bridge.stdout.on("data",chunk=>{
      output+=String(chunk);
      const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if(match){clearTimeout(timer);resolve(Number(match[1]));}
    });
  });
}
const browserName = process.env.BROWSER || "chromium";
const engine = { chromium, firefox, webkit }[browserName];
if (!engine) throw new Error("Unsupported browser " + browserName);
const browser = await engine.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 950 }, acceptDownloads: true, timezoneId: "UTC" });
  // Explicitly test CDN outage and primary tile failure. Mock tiles are not live map evidence.
  await context.route("https://unpkg.com/**",route=>route.abort());
  await context.route("https://tile.openstreetmap.org/**",route=>route.abort());
  let fallbackRequests=0;
  await context.route("https://server.arcgisonline.com/**",route=>{
    fallbackRequests++;
    return route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#dde6d5"/></svg>'});
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", e => pageErrors.push(e.message));
  await page.goto("http://127.0.0.1:" + port + "/forest-patrol-planning.html", { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForFunction(() => !!window.__forestPage?.map && !!window.__forestAdaptivePlanUI && !!window.L, null, { timeout: 45000 });
  await page.waitForFunction(()=>document.querySelector("#baseMapStatus")?.textContent==="위성지도 수신 정상",null,{timeout:30000});
  assert.ok(fallbackRequests>0);
  assert.ok(await page.evaluate(()=>!!window.L&&document.querySelector("#map").getBoundingClientRect().height>0));
  console.log("LOCAL_LEAFLET_AND_TILE_FALLBACK_PASS",browserName);
  // Test manual retry and a subsequent zoom/pan; preserve map object and view.
  await page.evaluate(()=>{const m=window.__forestPage.map;m.setView([36.5,128],8,{animate:false});});
  const before=await page.evaluate(()=>{const m=window.__forestPage.map,c=m.getCenter();return [c.lat,c.lng,m.getZoom()];});
  await page.locator("#baseMapNormal").click();
  await page.waitForFunction(()=>document.querySelector("#baseMapStatus")?.textContent==="위성지도 수신 정상",null,{timeout:30000});
  await page.locator("#baseMapSatellite").click();
  await page.waitForFunction(()=>document.querySelector("#baseMapStatus")?.textContent==="위성지도 수신 정상",null,{timeout:30000});
  const after=await page.evaluate(()=>{const m=window.__forestPage.map,c=m.getCenter();return [c.lat,c.lng,m.getZoom()];});
  assert.equal(after[2],before[2]);
  const displacement=await page.evaluate(([a,b])=>{const m=window.__forestPage.map;return m.project(a,m.getZoom()).distanceTo(m.project(b,m.getZoom()));},[before.slice(0,2),after.slice(0,2)]);
  assert.ok(displacement<=1.5,"basemap switch shifted the center by "+displacement+" pixels");
  console.log("BASEMAP_RETRY_PAN_ZOOM_PASS",browserName);
  const openPanel=async id=>{const h=page.locator('button[aria-controls="'+id+'"]');if(await h.getAttribute("aria-expanded")!=="true")await h.click();};
  // Compare the rendered common visual tokens to the actual homepage reference.
  const theme=await page.evaluate(()=>{
    const style=s=>getComputedStyle(document.querySelector(s));
    return {background:style("body").backgroundColor,ink:style("body").color,fontSize:style("body").fontSize,
      header:style("header.brandbar").backgroundColor,headerHeight:style(".tsd-bar").height,
      logo:style(".logo").backgroundColor,logoWidth:style(".logo").width,logoHeight:style(".logo").height,
      logoRadius:style(".logo").borderTopLeftRadius,
      hero:style(".tsd-hero").backgroundImage,heroArt:getComputedStyle(document.querySelector(".tsd-hero"),"::before").backgroundImage,
      heroTitle:document.querySelector(".tsd-hero h1").textContent,heroColor:style(".tsd-hero h1").color,heroAlign:style(".tsd-hero h1").textAlign,
      panel:style(".sidebar").backgroundColor,panelRadius:style(".sidebar").borderTopLeftRadius,
      blindSize:style(".head").fontSize,blindWeight:style(".head").fontWeight,blindOpen:style('.head[aria-expanded="true"]').backgroundColor,
      accent:style(".chev").color,border:style(".sidebar").borderTopColor};
  });
  assert.equal(theme.background,"rgb(242, 246, 251)");
  assert.equal(theme.ink,"rgb(23, 40, 68)");
  assert.equal(theme.fontSize,"15px");
  assert.equal(theme.header,"rgb(255, 255, 255)");
  assert.equal(theme.headerHeight,"66px");
  assert.equal(theme.logo,"rgb(25, 76, 185)");
  assert.equal(theme.logoWidth,"37px");assert.equal(theme.logoHeight,"31px");assert.equal(theme.logoRadius,"6px");
  assert.ok(theme.hero.includes("105deg")&&theme.hero.includes("rgb(234, 246, 255)")&&theme.hero.includes("rgb(52, 123, 195)"));
  assert.ok(theme.heroArt.includes("data:image/svg+xml"));
  assert.equal(theme.heroTitle,"산림예찰 촬영계획");assert.equal(theme.heroColor,"rgb(21, 59, 101)");assert.equal(theme.heroAlign,"center");
  assert.equal(theme.panel,"rgb(255, 255, 255)");assert.equal(theme.panelRadius,"9px");
  assert.equal(theme.blindSize,"14px");assert.equal(theme.blindWeight,"600");assert.equal(theme.blindOpen,"rgb(234, 241, 255)");
  assert.equal(theme.accent,"rgb(22, 79, 185)");assert.equal(theme.border,"rgb(220, 229, 241)");
  console.log("TSD_HOMEPAGE_THEME_MATCH",JSON.stringify({sourceBlob:"4077c55fb96a5f23f89d0a112a6b764d0afd82c2",checks:21,theme}));
  const header=await page.evaluate(()=>{
    const root=document.querySelector("[data-tsd-common-header]"),bar=root.querySelector(".tsd-bar"),nav=root.querySelector("nav"),brand=root.querySelector(".tsd-brand"),contact=root.querySelector(".tsd-contact");
    const r=e=>{const v=e.getBoundingClientRect();return {x:v.x,y:v.y,w:v.width,h:v.height,right:v.right}};
    return {nav:[...nav.querySelectorAll("a")].map(x=>({label:x.textContent,href:x.getAttribute("href")})),brand:brand.textContent,contact:contact.textContent,
      brandRect:r(brand),navRect:r(nav),contactRect:r(contact),barRect:r(bar),viewport:innerWidth,
      grid:getComputedStyle(bar).display,navAlign:getComputedStyle(nav).justifyContent,heroText:document.querySelector(".tsd-hero").textContent.trim()};
  });
  assert.deepEqual(header.nav.map(x=>x.label),["체험교육","시뮬레이터 체험","드론설계","비행안전정보"]);
  assert.deepEqual(header.nav.map(x=>x.href),["education.html","simulator.html#technology","drone-design.html","flight-safety.html"].map(s=>"https://lwhfpv.github.io/TSD-FPV/"+s));
  assert.equal(header.brand,"TSDTSD Aero Systems");assert.equal(header.contact,"문의");
  assert.equal(header.grid,"grid");assert.equal(header.navAlign,"center");
  assert.ok(Math.abs(header.barRect.x-(header.viewport-header.barRect.w)/2)<1);
  assert.ok(header.barRect.w<=1180.5&&header.brandRect.right<=header.navRect.x&&header.navRect.right<=header.contactRect.x);
  assert.equal(header.heroText,"산림예찰 촬영계획");
  console.log("TSD_COMMON_HEADER_MATCH",JSON.stringify(header));
  // Verify real interaction, not merely markup or a CSS class.
  const heads=page.locator(".head");
  assert.equal(await heads.count(),7);
  assert.equal(await page.locator('.head[aria-expanded="true"]').count(),1);
  await openPanel("p1");
  assert.equal(await page.locator("#p2").isHidden(),true);
  assert.equal(await page.locator("#p1").isVisible(),true);
  await page.locator("#plannerFamily").selectOption("Mini");
  assert.equal(await page.locator("#plannerAircraft option").count(),2);
  await page.locator("#plannerAircraft").selectOption("DJI Mini 5 Pro");
  assert.equal(await page.locator("#plannerCamera").inputValue(),"MINI5PRO_WIDE_12MP");
  assert.match(await page.locator("#plannerAircraftSupport").innerText(),/배터리 가정 모델 미지원/);
  await page.locator("#plannerFamily").selectOption("Air");
  assert.equal(await page.locator("#plannerAircraft option").count(),2);
  await page.locator("#plannerAircraft").selectOption("DJI Air 3S");
  assert.equal(await page.locator("#plannerCamera option").count(),2);
  await page.locator("#plannerFamily").selectOption("Mavic");
  assert.equal(await page.locator("#plannerAircraft option").count(),5);
  for(const [air,count] of [["DJI Mavic 3",2],["DJI Mavic 3 Cine",2],["DJI Mavic 3 Classic",1],["DJI Mavic 3 Pro",3],["DJI Mavic 3 Pro Cine",3]]){
   await page.locator("#plannerAircraft").selectOption(air);
   assert.equal(await page.locator("#plannerCamera option").count(),count);
   assert.match(await page.locator("#plannerAircraftSupport").innerText(),/20MP · JPEG/);
  }
  await page.locator("#plannerFamily").selectOption("Enterprise");
  assert.equal(await page.locator("#plannerAircraft option").count(),4);
  await page.locator("#plannerAircraft").selectOption("DJI Mavic 3M");
  assert.equal(await page.locator("#plannerCamera option").count(),1);
  assert.match(await page.locator("#plannerAircraftSupport").innerText(),/다중분광 4밴드 미지원/);
  await page.locator("#plannerAircraft").selectOption("DJI Mavic 3E");
  assert.equal(await page.locator("#plannerCamera option").count(),2);
  assert.equal(await page.locator("#plannerCamera").inputValue(),"M3E_WIDE_20MP");
  assert.match(await page.locator("#plannerAircraftSupport").innerText(),/20MP · JPEG/);
  await page.locator("#plannerCamera").selectOption("M3E_TELE_12MP");
  assert.match(await page.locator("#plannerAircraftSupport").innerText(),/12MP · JPEG/);
  await page.locator("#plannerAircraft").selectOption("DJI Matrice 4E");
  assert.equal(await page.locator("#plannerCamera option").count(),3);
  assert.equal(await page.locator("#plannerCamera").inputValue(),"M4E_WIDE_20MP");
  await page.locator("#plannerFamily").selectOption("all");
  assert.equal(await page.locator("#plannerAircraft option").count(),13);
  await page.locator("#plannerAircraft").selectOption("DJI Mavic 3T");
  assert.equal(await page.locator("#p1").isVisible(),true);
  assert.equal(await page.locator("#plannerCamera option").count(),2);
  await page.locator("#plannerAircraft").selectOption("DJI Air 3");
  await page.locator('button[aria-controls="p1"]').click();
  assert.equal(await page.locator('.head[aria-expanded="true"]').count(),0);
  await openPanel("p2");
  await page.locator("#plannerHeight").fill("65");
  assert.equal(await page.locator("#p2").isVisible(),true);
  await page.locator("#plannerHeight").fill("60");
  await page.locator(".toolbar h1").click();
  assert.equal(await page.locator('.head[aria-expanded="true"]').count(),0);
  await page.locator("#toggleTerrain").click();
  assert.equal(await page.locator("#terrainPanel").isVisible(),true);
  await page.locator("#closeTerrain").click();
  assert.equal(await page.locator("#terrainPanel").isHidden(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await mkdir("forest-browser-evidence",{recursive:true});
  await openPanel("p2");
  await page.screenshot({path:"forest-browser-evidence/tsd-layout-desktop.png"});
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1);
  const layout=await page.evaluate(()=>{const map=document.querySelector(".map-shell").getBoundingClientRect(),side=document.querySelector(".sidebar").getBoundingClientRect();return {mapTop:map.top,mapHeight:map.height,sideTop:side.top};});
  assert.ok(layout.mapTop<layout.sideTop&&layout.mapHeight>=300);
  await openPanel("p3");
  assert.equal(await page.locator("#p2").isHidden(),true);
  assert.equal(await page.locator("#p3").isVisible(),true);
  await page.screenshot({path:"forest-browser-evidence/tsd-layout-mobile-390.png",fullPage:true});
  await page.setViewportSize({width:1365,height:950});
  console.log("TSD_LAYOUT_INTERACTION",JSON.stringify({menus:7,exclusive:true,reselectCloses:true,insidePreserves:true,outsideCloses:true,terrainToggle:true,mobileViewport390:true,actualMobileDevice:false}));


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
  await openPanel("p5");
  const sourceAudit = await page.locator("#forestOfficialDataStatus").innerText();
  assert.match(sourceAudit, /10,274,323행/);
  assert.match(sourceAudit, /2016-01-05~2023-04-30/);
  assert.match(sourceAudit, /EPSG:5186/);
  assert.match(sourceAudit, /실시간 발생 현황이 아닙니다/);

  if (plannerFixture) {
    const s = plannerFixture.request.settings;
    await openPanel("p1");
    await page.locator("#plannerAircraft").selectOption(s.aircraft);
    await page.locator("#plannerCamera").selectOption(s.camera_profile);
    await openPanel("p2");
    await page.locator("#plannerAltitudeMode").selectOption(s.altitude_mode);
    await page.locator("#plannerHeight").fill(String(s.height_m));
    await page.locator("#plannerSpeed").fill(String(s.speed_mps));
    await page.locator("#plannerSide").fill(String(s.side_target_pct));
    await page.locator("#plannerFront").fill(String(s.front_target_pct));
    await openPanel("p3");
    await page.locator("#plannerCanopy").fill(String(s.canopy_m));
    await openPanel("p3");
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
  await openPanel("p3");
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
  if (!plannerFixture) {await openPanel("p3");await page.locator("#plannerCanopy").fill("0");}
  await openPanel("p4");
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
    diagnostics: { flightApproved: false, batteryEstimatePct: null, canopyVerified: false, aoiAreaM2: 2500, aoiPerimeterM: 200 },
    windReview: {
      model: "single_point_10m_forecast_vector_projection",
      windDirectionFromDeg: 270, windDirectionTowardDeg: 90,
      windSpeed10mMps: 2, windGust10mMps: 3, gustForScreeningMps: 3,
      gustRaisedToMeanForScreening: false, forecastHour: "2026-12-01T12:00:00+09:00",
      weatherFreshness: "stale_replay_only", weatherAgeHours: 93.5,
      segmentCount: 3,
      segments: [
        { fromIndex: 1, toIndex: 2, type: "survey_straight", routeBearingDeg: 90, targetGroundSpeedMps: 5, headwindMps: 0, tailwindMps: 2, crosswindMps: 0, requiredAirspeedMps: 3, gustRequiredAirspeedMps: 2, captureDuringSegment: true },
        { fromIndex: 2, toIndex: 3, type: "turn_transition", routeBearingDeg: 90, targetGroundSpeedMps: 5, headwindMps: 0, tailwindMps: 2, crosswindMps: 0, requiredAirspeedMps: 3, gustRequiredAirspeedMps: 2, captureDuringSegment: false },
        { fromIndex: 3, toIndex: 4, type: "survey_straight", routeBearingDeg: 90, targetGroundSpeedMps: 5, headwindMps: 0, tailwindMps: 2, crosswindMps: 0, requiredAirspeedMps: 3, gustRequiredAirspeedMps: 2, captureDuringSegment: true }
      ],
      maxHeadwindMps: 0, maxTailwindMps: 2, maxCrosswindMps: 0,
      maxRequiredAirspeedMps: 3, maxGustRequiredAirspeedMps: 2,
      pathAdjustmentApplied: false, flightUseAllowed: false, flightApproved: false,
      limitations: ["synthetic wind fixture; not a flight forecast"]
    }
  };
  }
  await openPanel("p4");
  await page.locator("#plannerResultFile").setInputFiles({
    name: plannerFixture ? "actual-dem-plan-result.json" : "synthetic-plan-result.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(result))
  });
  await page.locator("#plannerLoadResult").click();
  await page.waitForFunction(() => /결과 JSON 구조/.test(document.querySelector("#plannerStatus")?.textContent || ""), null, { timeout: 15000 });
  assert.match(await page.locator("#plannerStatus").innerText(), /결과 JSON 구조/);
  assert.match(await page.locator("#plannerDetails").innerText(), new RegExp("웨이포인트: " + result.mission.waypoints.length + "/200"));
  assert.match(await page.locator("#plannerDetails").innerText(), /배터리 사용량: 계산하지 않음/);
  assert.equal(await page.locator("#wpStat").innerText(),result.mission.waypoints.length.toLocaleString("ko-KR"));
  assert.equal(await page.locator("#missionStat").innerText(),"1");
  const plannerDetailsText = await page.locator("#plannerDetails").innerText();
  assert.match(plannerDetailsText, /예찰 면적/);
  assert.match(plannerDetailsText, /3D 미리보기: DEM 기반 등각 투영 표면/);
  assert.match(plannerDetailsText, /풍향·풍속\(10m\)/);
  assert.match(plannerDetailsText, /필요 대기속도 추정/);
  assert.ok(await page.evaluate(() => { const c = document.getElementById("plannerTerrain3d"); return c && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some(v => v > 0); }), "isometric DEM canvas must be rendered");
  const splitFailure = {
    error: "AREA_REQUIRES_MISSION_SPLIT", splitRequired: true, maxWaypoints: 200,
    requestedAreaM2: 90000, attemptsEvaluated: 120,
    rejectionCounts: { WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED: 120 }
  };
  await openPanel("p4");
  await page.locator("#plannerResultFile").setInputFiles({
    name: "large-area-split-required.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(splitFailure))
  });
  await page.locator("#plannerLoadResult").click();
  await page.waitForFunction(() => /분할 필요/.test(document.querySelector("#plannerStatus")?.textContent || ""), null, { timeout: 15000 });
  const splitDetails = await page.locator("#plannerDetails").innerText();
  assert.match(splitDetails, /90,000 m²/);
  assert.match(splitDetails, /200 WP 제한/);
  assert.match(splitDetails, /자동 임무 분할: Python 결과 JSON 불러오기 지원/);
  assert.match(splitDetails, /비행 승인: false/);
  assert.equal(await page.evaluate(() => { const c = document.getElementById("plannerTerrain3d"); return c && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some(v => v > 0); }), false, "stale DEM preview must be cleared after a rejected plan");

  if (plannerFixture) {
    assert.equal(result.terrain.weather.freshness, "stale_replay_only");
    assert.equal(result.diagnostics.batteryEstimatePct, null);
    assert.equal(result.diagnostics.flightApproved, false);
    assert.ok(result.mission.waypoints.length > 0 && result.mission.waypoints.length <= 200);
    assert.equal(result.terrain.surfaceGrid.sampleCount, 289);
  }

  if (plannerFixture) {
    const multi=JSON.parse(await readFile(path.join(fixtureDir,"multi-sortie-result.json"),"utf8"));
    await openPanel("p4");
    await page.locator("#plannerResultFile").setInputFiles({name:"multi-sortie-result.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(multi))});
    await page.locator("#plannerLoadResult").click();
    await page.waitForFunction(()=>/다중 임무 JSON 검증 완료/.test(document.querySelector("#plannerStatus")?.textContent||""),null,{timeout:20000});
    const detail=await page.locator("#plannerDetails").innerText();
    assert.ok(detail.includes("분할 임무: "+multi.missionCount+"개"));
    assert.ok(detail.includes("전체 WP: "+multi.totalWaypointCount));
    assert.match(detail,/임무 간 실제 영상 중복률: 미검증/);
    assert.match(detail,/기종별 매핑 검토: 자료 없음/);
    assert.match(detail,/비행 승인: false/);
    const selector=page.locator("#plannerSortieSelect");
    assert.equal(await selector.isVisible(),true);
    assert.equal(await selector.locator("option").count(),multi.missionCount);
    await selector.selectOption(String(multi.missionCount-1));
    assert.equal(await selector.inputValue(),String(multi.missionCount-1));
    assert.ok(await page.evaluate(()=>{const c=document.getElementById("plannerTerrain3d");return c.getContext("2d").getImageData(0,0,c.width,c.height).data.some(v=>v>0);}));
    await mkdir("forest-browser-evidence",{recursive:true});
    await page.screenshot({path:"forest-browser-evidence/multi-sortie-ui.png",fullPage:true});
    multi.flightApproved=true;
    await openPanel("p4");
    await page.locator("#plannerResultFile").setInputFiles({name:"invalid-multi-sortie.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(multi))});
    await page.locator("#plannerLoadResult").click();
    await page.waitForFunction(()=>/MULTI_SORTIE_SAFETY_CONTRACT_FAILED/.test(document.querySelector("#plannerStatus")?.textContent||""),null,{timeout:15000});
    assert.equal(await selector.isVisible(),false);
    assert.equal(await page.evaluate(()=>{const c=document.getElementById("plannerTerrain3d");return c.getContext("2d").getImageData(0,0,c.width,c.height).data.some(v=>v>0);}),false);
  }

  if (plannerFixture) {
    const multiRequest=JSON.parse(await readFile(path.join(fixtureDir,"multi-sortie-request.json"),"utf8"));
    const multiExpected=JSON.parse(await readFile(path.join(fixtureDir,"multi-sortie-result.json"),"utf8"));
    multiExpected.wpmlMappingReview=JSON.parse(await readFile(path.join(fixtureDir,"wpml-multi-mapping-review.json"),"utf8"));
    await page.locator("#plannerClear").click();
    await openPanel("p3");
    await page.locator("#plannerCanopy").fill(String(multiRequest.settings.canopy_m));
    await page.locator("#plannerPickHome").click();
    await page.evaluate(p=>window.__forestPage.map.fire("click",{latlng:window.L.latLng(p.lat,p.lng)}),multiRequest.home);
    await page.locator("#plannerPickCorners").click();
    for(const p of multiRequest.corners) await page.evaluate(p=>window.__forestPage.map.fire("click",{latlng:window.L.latLng(p.lat,p.lng)}),p);
    let received=null;
    if(!bridge) await page.route("**/api/forest-planner/plan",async route=>{
      received=route.request().postDataJSON();
      await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(multiExpected)});
    });
    else page.on("request",req=>{if(req.url().endsWith("/api/forest-planner/plan")) received=req.postDataJSON();});
    assert.equal(await page.locator("#plannerCalculate").isEnabled(),true);
    await page.locator("#plannerCalculate").click();
    await page.waitForFunction(()=>/다중 임무 JSON 검증 완료/.test(document.querySelector("#plannerStatus")?.textContent||""),null,{timeout:140000});
    assert.equal(received.multiSortie,true);
    assert.deepEqual(received.request.corners,multiRequest.corners);
    assert.deepEqual(received.request.settings,multiRequest.settings);
    assert.deepEqual(received.request.home,multiRequest.home);
    const text=await page.locator("#plannerDetails").innerText();
    assert.ok(text.includes("분할 임무: "+multiExpected.missionCount+"개"));
    assert.ok(text.includes("전체 WP: "+multiExpected.totalWaypointCount));
    assert.match(text,/배터리 가정 모델: 실제 사용량 미검증/);
    assert.ok(text.includes("가정 모델 한도 초과 임무: "+multiExpected.batteryScenario.scenarioExceedsLimitCount+"개"));
    assert.ok(text.includes("가정 모델 60% 초과 자동 재분할: "+multiExpected.batterySplitReview.splitCount+"회"));
    assert.match(text,/실제 배터리 제한 검증 아님/);
    assert.match(text,/60% 한도 미검증/);
    const mappedRows=multiExpected.wpmlMappingReview.missions.reduce((n,m)=>n+m.rowMapping.length,0);
    assert.ok(text.includes("기종별 매핑 검토: DJI Fly · "+multiExpected.missionCount+"개 임무 · "+multiExpected.totalWaypointCount+" WP · 촬영 행 "+mappedRows+"개 일치 (모델) · 실행용 KMZ 미생성"));
    assert.match(text,/비행 승인: false/);
    assert.equal(await page.locator("#plannerSortieSelect").locator("option").count(),multiExpected.missionCount);
    console.log("Automatic calculation UI passed: "+(bridge?"actual loopback Python archived DEM":"mocked HTTP with real archived result"));
    await mkdir("forest-browser-evidence",{recursive:true});
    await page.screenshot({path:"forest-browser-evidence/automatic-calculation-ui.png",fullPage:true});
    const expectedWind=JSON.parse(await readFile(path.join(fixtureDir,"wind-selected-result.json"),"utf8"));
    expectedWind.wpmlMappingReview=JSON.parse(await readFile(path.join(fixtureDir,"wpml-wind-mapping-review.json"),"utf8"));
    await page.locator("#plannerClear").click();
    await openPanel("p3");
    await page.locator("#plannerCanopy").fill(String(plannerFixture.request.settings.canopy_m));
    await page.locator("#plannerPickHome").click();
    await page.evaluate(p=>window.__forestPage.map.fire("click",{latlng:window.L.latLng(p.lat,p.lng)}),plannerFixture.request.home);
    await page.locator("#plannerPickCorners").click();
    for(const p of plannerFixture.request.corners) await page.evaluate(p=>window.__forestPage.map.fire("click",{latlng:window.L.latLng(p.lat,p.lng)}),p);
    if(!bridge){
      await page.unroute("**/api/forest-planner/plan");
      await page.route("**/api/forest-planner/plan",async route=>{
        received=route.request().postDataJSON();
        await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(expectedWind)});
      });
    }
    await openPanel("p3");
    await page.locator("#plannerWindSelect").check();
    await page.locator("#plannerCalculate").click();
    await page.waitForFunction(()=>/다중 임무 JSON 검증 완료/.test(document.querySelector("#plannerStatus")?.textContent||""),null,{timeout:140000});
    assert.equal(received.windSelect,true);
    const windText=await page.locator("#plannerDetails").innerText();
    assert.ok(windText.includes("보관 풍황 선정 방향: "+expectedWind.windGeometrySelection.selectedBearingDeg+"°"));
    assert.match(windText,/가상 변경 풍황 비교 방향/);
    assert.ok(windText.includes("기종별 매핑 검토: DJI Fly · "+expectedWind.missionCount+"개 임무 · "+expectedWind.totalWaypointCount+" WP"));
    assert.match(windText,/일치 \(모델\) · 실행용 KMZ 미생성/);
    assert.match(windText,/비행 승인: false/);
    await page.screenshot({path:"forest-browser-evidence/wind-selection-ui.png",fullPage:true});
    console.log("Wind geometry selection UI passed: "+(bridge?"actual archived DEM bridge":"mocked HTTP with actual DEM selected result"));

  }

  await mkdir("forest-browser-evidence", { recursive: true });
  await page.screenshot({ path: "forest-browser-evidence/adaptive-planner-ui.png", fullPage: true });
  await writeFile("forest-browser-evidence/status.json", JSON.stringify({
    browser: browserName, result: "passed", requestExport: "passed",
    fourCornerSelection: "passed", resultImportAndValidation: "passed",
    multiSortieImportAndPreview: plannerFixture ? "passed with actual DEM result" : "not tested",
    automaticCalculation: plannerFixture ? (bridge ? "actual loopback Python calculation" : "mocked HTTP response with actual archived DEM result") : "not tested",
    plannerEvidence: plannerFixture ? "actual archived DEM/weather Python output" : "synthetic UI contract fixture",
    liveContextContractTest: "mocked Worker response only; live provider not verified",
    windScreening: "archived or synthetic vector projection only; not flight use",
    flightApproval: false, batteryEstimate: null, liveWeather: false
  }, null, 2));
  assert.deepEqual(pageErrors, []);
  // Real browser touch events at phone-size viewport; not physical-device certification.
  const touch=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,timezoneId:"UTC"});
  try{
    const phone=await touch.newPage();
    const touchErrors=[];
    phone.on("pageerror",e=>touchErrors.push(e.message));
    await phone.goto("http://127.0.0.1:"+port+"/forest-patrol-planning.html",{waitUntil:"domcontentloaded",timeout:45000});
    await phone.waitForFunction(()=>!!window.__forestAdaptivePlanUI&&!!window.L,null,{timeout:45000});
    const tap=selector=>phone.locator(selector).tap();
    await tap('button[aria-controls="p1"]');
    assert.equal(await phone.locator("#p1").isVisible(),true);
    assert.equal(await phone.locator("#p2").isHidden(),true);
    await phone.locator("#plannerAircraft").selectOption("DJI Mavic 3T");
    assert.equal(await phone.locator("#p1").isVisible(),true);
    await tap('button[aria-controls="p1"]');
    assert.equal(await phone.locator("#p1").isHidden(),true);
    await tap('button[aria-controls="p2"]');
    await tap("#plannerHeight");
    await phone.locator("#plannerHeight").fill("75");
    assert.equal(await phone.locator("#p2").isVisible(),true);
    await phone.locator("#p2").evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{}))));
    const aligned=await phone.evaluate(()=>{
      const rects=["plannerAltitudeMode","plannerHeight","plannerSpeed","plannerSide","plannerFront"].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,height:r.height}});
      return {rects,pass:rects.every(r=>Math.abs(r.left-rects[0].left)<=1&&Math.abs(r.right-rects[0].right)<=1&&Math.abs(r.height-rects[0].height)<=1)};
    });
    assert.ok(aligned.pass,"mobile field left/right edges and heights must align: "+JSON.stringify(aligned.rects));
    await tap('button[aria-controls="p3"]');
    assert.equal(await phone.locator("#p2").isHidden(),true);
    assert.equal(await phone.locator("#p3").isVisible(),true);
    await tap(".toolbar h1");
    assert.equal(await phone.locator('.head[aria-expanded="true"]').count(),0);
    await tap("#toggleTerrain");
    assert.equal(await phone.locator("#terrainPanel").isVisible(),true);
    await tap("#closeTerrain");
    assert.equal(await phone.locator("#terrainPanel").isHidden(),true);
    for(const width of [360,390,412,768]){
      await phone.setViewportSize({width,height:844});
      assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,"no horizontal overflow at "+width);
    }
    assert.deepEqual(touchErrors,[]);
    console.log("TSD_TOUCH_AND_ALIGNMENT",JSON.stringify({touchEvents:true,fieldAlignment:true,widths:[360,390,412,768],actualMobileDevice:false}));
  }finally{await touch.close();}
  console.log("Forest adaptive planner browser E2E passed: " + browserName);
} finally {
  await browser.close();
  if(bridge) bridge.kill();
  await new Promise(resolve => server.close(resolve));
}

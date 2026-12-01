import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildPlannerRequest, validatePlannerResult, validateMultiSortieResult } from "./forest-adaptive-ui-contract-v1.mjs";

const root = process.cwd();
const archive = process.env.FOREST_DEM_ARCHIVE || path.join(root, "forest-real-dem-weather-evidence.zip");
const outputDir = path.join(root, "forest-adaptive-plan-fixture");
const request = buildPlannerRequest({
  home: { lat: 37.71163, lng: 127.07878 },
  corners: [
    { lat: 37.71170, lng: 127.07885 },
    { lat: 37.71170, lng: 127.07945 },
    { lat: 37.71215, lng: 127.07938 },
    { lat: 37.71215, lng: 127.07882 }
  ],
  as_of: "2026-12-01T00:00:00Z",
  forecast_time: "2026-12-01T03:00:00Z",
  settings: {
    aircraft: "DJI Air 3", camera_profile: "AIR3_WIDE_12MP",
    height_m: 60, speed_mps: 5, side_target_pct: 80, front_target_pct: 70,
    canopy_m: 0, altitude_mode: "takeoff", max_waypoints: 200,
    photo_interval_s: 2, battery_limit_pct: 60
  }
});

await mkdir(outputDir, { recursive: true });
const requestPath = path.join(outputDir, "planner-request.json");
await writeFile(requestPath, JSON.stringify(request, null, 2) + "\n");
const run = spawnSync("python", [
  "diagnostics/forest/forest_adaptive_survey_planner.py", archive, requestPath
], { cwd: root, encoding: "utf8", maxBuffer: 24 * 1024 * 1024 });
if (run.error) throw run.error;
if (run.status !== 0) throw new Error("Actual DEM planner failed (" + run.status + "):\n" + run.stderr);
const result = JSON.parse(run.stdout);
const summary = validatePlannerResult(result);
assert.ok(summary.waypointCount > 0 && summary.waypointCount <= 200);
assert.equal(summary.photoEventCount, summary.waypointCount);
assert.ok(result.diagnostics.rowCount >= 2);
assert.equal(result.diagnostics.turnTransitionCount, result.diagnostics.rowCount - 1);
assert.equal(result.terrain.surfaceGrid.sampleCount, 289);
assert.equal(result.overlap.frontBelowTarget, 0);
assert.equal(result.overlap.sideBelowTarget, 0);
assert.ok(result.overlap.frontMinPct >= 70);
assert.ok(result.overlap.sideMinPct >= 80);
assert.equal(result.terrain.weather.freshness, "stale_replay_only");
assert.ok(result.windReview, "archived wind vector screening is required");
assert.equal(result.windReview.weatherFreshness, result.terrain.weather.freshness);
assert.equal(result.windReview.flightApproved, false);
assert.equal(result.windReview.flightUseAllowed, false);
assert.equal(result.windReview.pathAdjustmentApplied, false);
assert.equal(result.windReview.segmentCount, result.mission.routeSegments.length);
assert.equal(result.windReview.segments.length, result.mission.routeSegments.length);
assert.ok(result.windReview.maxCrosswindMps >= 0);
assert.ok(result.windReview.maxRequiredAirspeedMps >= 0);
assert.ok(Number.isFinite(result.windReview.maxGustRequiredAirspeedMps) && result.windReview.maxGustRequiredAirspeedMps >= 0);
assert.ok(summary.aoiAreaM2 > 2400 && summary.aoiAreaM2 < 2700);
assert.ok(summary.aoiPerimeterM > 190 && summary.aoiPerimeterM < 215);
assert.equal(result.mission.evidence.canopyAssumptionM, 0);
assert.equal(result.mission.evidence.canopyVerified, false);
assert.equal(result.mission.evidence.batteryEstimatePct, null);
assert.equal(result.diagnostics.batteryEstimatePct, null);
assert.equal(result.diagnostics.flightApproved, false);
assert.equal(result.mission.photoPlan.actualShutterIntervalVerified, false);
assert.equal(result.mission.photoPlan.waypointPhotoCommands, 0);
assert.equal(result.mission.photoPlan.captureDuringTurns, false);
assert.ok(result.mission.waypoints.every((p, i) => p.index === i + 1 && p.action === "none"));
assert.ok(result.mission.routeSegments.every(s => s.captureDuringSegment === (s.type === "survey_straight")));
for (const row of result.mission.photoPlan.rows) {
  const events = result.mission.photoPlan.events.filter(e => e.row === row.row);
  assert.ok(events.length >= 2);
  assert.ok(events.every((e, i) => e.sequence === i + 1 && e.elapsedS === i * 2 && e.mode === "timed_straight_leg"));
}
const canopySensitivity = [];
for (const canopyM of [0, 10, 20]) {
  let scenarioResult = result;
  let scenarioSummary = summary;
  if (canopyM !== 0) {
    const scenarioRequest = JSON.parse(JSON.stringify(request));
    scenarioRequest.settings.canopy_m = canopyM;
    const scenarioRequestPath = path.join(outputDir, "planner-request-canopy-" + canopyM + "m.json");
    await writeFile(scenarioRequestPath, JSON.stringify(scenarioRequest, null, 2) + "\n");
    const scenarioRun = spawnSync("python", [
      "diagnostics/forest/forest_adaptive_survey_planner.py", archive, scenarioRequestPath
    ], { cwd: root, encoding: "utf8", maxBuffer: 24 * 1024 * 1024 });
    if (scenarioRun.error) throw scenarioRun.error;
    if (scenarioRun.status !== 0) throw new Error("Canopy " + canopyM + " m sensitivity failed (" + scenarioRun.status + "):\n" + scenarioRun.stderr);
    scenarioResult = JSON.parse(scenarioRun.stdout);
    if (scenarioResult.error) throw new Error("Canopy " + canopyM + " m sensitivity rejected: " + scenarioResult.error);
    scenarioSummary = validatePlannerResult(scenarioResult);
  }
  assert.equal(scenarioResult.mission.evidence.canopyAssumptionM, canopyM);
  assert.equal(scenarioResult.mission.evidence.canopyVerified, false);
  assert.equal(scenarioResult.diagnostics.flightApproved, false);
  assert.ok(scenarioSummary.waypointCount > 0 && scenarioSummary.waypointCount <= 200);
  assert.ok(scenarioResult.overlap.frontMinPct >= 70);
  assert.ok(scenarioResult.overlap.sideMinPct >= 80);
  canopySensitivity.push({
    canopyAssumptionM: canopyM,
    waypointCount: scenarioSummary.waypointCount,
    rowCount: scenarioResult.diagnostics.rowCount,
    frontMinPct: scenarioResult.overlap.frontMinPct,
    sideMinPct: scenarioResult.overlap.sideMinPct,
    minRouteAGLM: scenarioResult.terrain.routeAGLMinM,
    maxRouteAGLM: scenarioResult.terrain.routeAGLMaxM,
    overlapModelPassUnderAssumption: scenarioResult.diagnostics.overlapModelPassUnderAssumption,
    canopyVerified: false,
    flightApproved: false,
    batteryEstimatePct: null
  });
}
await writeFile(path.join(outputDir, "canopy-sensitivity.json"), JSON.stringify({
  source: "same archived DEM; uniform canopy-height assumptions only",
  scenarios: canopySensitivity,
  warning: "Canopy heights are explicit scenarios, not measured canopy data. Passing overlap does not validate canopy, obstacle clearance, battery, camera trigger timing or flight."
}, null, 2) + "\n");
await writeFile(path.join(outputDir, "planner-result.json"), JSON.stringify(result, null, 2) + "\n");
await writeFile(path.join(outputDir, "planner-summary.json"), JSON.stringify({
  source: "archived DEM/weather artifact",
  artifactId: request.archive.artifactId,
  artifactSha256: request.archive.sha256,
  result: "passed_under_explicit_zero_metre_canopy_scenario",
  ...summary,
  canopySensitivity,
  rowCount: result.diagnostics.rowCount,
  turnTransitionCount: result.diagnostics.turnTransitionCount,
  overlapModelPass: result.diagnostics.overlapModelPassUnderAssumption,
  weatherFreshness: result.terrain.weather.freshness,
  aoiAreaM2: result.diagnostics.aoiAreaM2,
  aoiPerimeterM: result.diagnostics.aoiPerimeterM,
  windReview: result.windReview,
  flightApproved: false,
  batteryEstimatePct: null,
  canopyVerified: false,
  actualShutterIntervalVerified: false
}, null, 2) + "\n");
console.log("Actual archived DEM adaptive planner integration passed: " + summary.waypointCount + " waypoints; side=" + summary.sideMinPct.toFixed(2) + "%; front=" + summary.frontMinPct.toFixed(2) + "%; canopy WP 0/10/20m=" + canopySensitivity.map(x => x.waypointCount).join("/") + "; weather=" + summary.weatherFreshness + "; windMaxCross=" + result.windReview.maxCrosswindMps.toFixed(2) + "m/s; windGustAir=" + result.windReview.maxGustRequiredAirspeedMps.toFixed(2) + "m/s; battery=null; flightApproved=false");

const half=75, lat=request.home.lat, lng=request.home.lng;
const dlat=half/111132, dlng=half/(111320*Math.cos(lat*Math.PI/180));
const multiRequest=buildPlannerRequest({...request,corners:[
  {lat:lat-dlat,lng:lng-dlng},{lat:lat-dlat,lng:lng+dlng},
  {lat:lat+dlat,lng:lng+dlng},{lat:lat+dlat,lng:lng-dlng}],
  settings:{...request.settings,canopy_m:10}});
const multiPath=path.join(outputDir,"multi-sortie-request.json");
await writeFile(multiPath,JSON.stringify(multiRequest)+"\n");
const multiRun=spawnSync("python",["diagnostics/forest/forest_adaptive_survey_planner.py",archive,multiPath,"--multi-sortie","--battery-split"],{cwd:root,encoding:"utf8",maxBuffer:24*1024*1024});
if (multiRun.error) throw multiRun.error;
if (multiRun.status!==0) throw new Error("Multi-sortie CLI failed: "+multiRun.stderr);
const multi=JSON.parse(multiRun.stdout), multiSummary=validateMultiSortieResult(multi);
assert.ok(multiSummary.missionCount>1);
assert.ok(multiSummary.totalWaypointCount>200);
assert.equal(multiSummary.modeledCoverage.unpartitionedSampleCount,0);
assert.equal(multiSummary.modeledCoverage.uncoveredSampleCount,0);
assert.equal(multiSummary.flightApproved,false);
assert.ok(multiSummary.batteryScenario);
assert.ok(multiSummary.batterySplitReview);
assert.equal(multiSummary.batterySplitReview.allFinalSortiesWithinScenarioLimit,true);
assert.equal(multi.batterySplitReview.limitVerified,false);
const fakeSplit=structuredClone(multi);
fakeSplit.batterySplitReview.splitCount+=1;
assert.throws(()=>validateMultiSortieResult(fakeSplit),/BATTERY_SPLIT_COUNT_MISMATCH/);

assert.equal(multiSummary.batteryScenario.sorties.length,multiSummary.missionCount);
assert.equal(multi.batteryScenario.limitVerified,false);
assert.equal(multi.batteryEstimatePct,null);
assert.equal(multiSummary.batteryScenario.within+multiSummary.batteryScenario.exceeds,multiSummary.missionCount);
console.log("BATTERY_MULTI_SCENARIO",JSON.stringify(multiSummary.batteryScenario));
const badBattery=structuredClone(multi);
badBattery.batteryScenario.limitVerified=true;
assert.throws(()=>validateMultiSortieResult(badBattery),/BATTERY_SCENARIO_SAFETY_CONTRACT_FAILED/);
const badEnergy=structuredClone(multi);
badEnergy.batteryScenario.sorties[0].sections.survey.energyWh+=1;
assert.throws(()=>validateMultiSortieResult(badEnergy),/BATTERY_SCENARIO_TOTAL_MISMATCH/);

const multiJSON=JSON.stringify(multi);
assert.ok(Buffer.byteLength(multiJSON)<=5*1024*1024,"multi-sortie fixture exceeds UI file-size limit");
await writeFile(path.join(outputDir,"multi-sortie-result.json"),multiJSON+"\n");
await writeFile(path.join(outputDir,"multi-sortie-summary.json"),JSON.stringify(multiSummary,null,2)+"\n");
console.log("Actual DEM multi-sortie CLI validated: "+multiSummary.missionCount+" missions; "+multiSummary.totalWaypointCount+" WP");

const windRun=spawnSync("python",["diagnostics/forest/forest_adaptive_survey_planner.py",archive,requestPath,"--multi-sortie","--wind-select","--battery-split"],{cwd:root,encoding:"utf8",maxBuffer:24*1024*1024});
if(windRun.error)throw windRun.error;
if(windRun.status!==0)throw new Error("Archived wind selected CLI failed: "+windRun.stderr);
const windPlan=JSON.parse(windRun.stdout);
const windSummary=validateMultiSortieResult(windPlan);
assert.ok(windSummary.windGeometrySelection);
assert.equal(windSummary.flightApproved,false);
await writeFile(path.join(outputDir,"wind-selected-result.json"),JSON.stringify(windPlan)+"\n");
console.log("Archived wind selected result validated: "+windSummary.windGeometrySelection.selectedBearingDeg+"deg; "+windSummary.totalWaypointCount+" WP");
const tampered=structuredClone(windPlan);
tampered.windGeometrySelection.hypotheticalWindAppliedToReturnedRoute=true;
assert.throws(()=>validateMultiSortieResult(tampered),/WIND_SELECTION_SAFETY_CONTRACT_FAILED/);

import { validateMission, CAMERA_PROFILES, BATTERY_REFERENCES } from "./mission-exchange-v1.mjs";

export const ARCHIVE_EVIDENCE = Object.freeze({
  runId: 45838638016,
  artifactId: 15126602915,
  sha256: "89469a00f528920d3d7d02fe21b82f80cc1a01cceeb1f9bcde8757b607b1d903",
  retrievedAt: "2026-11-26T14:24:23.802080+00:00",
  forecastHours: 168,
  mode: "archived_replay_only"
});

function fail(code) { throw new Error(code); }
function finite(v) { return typeof v === "number" && Number.isFinite(v); }
function coord(p, key) {
  if (!p || !finite(p.lat) || !finite(p.lng) || p.lat < 32 || p.lat > 39.5 || p.lng < 124 || p.lng > 132) fail("INVALID_KOREA_WGS84_" + key);
  return { lat: p.lat, lng: p.lng };
}
function orderedConvexCorners(corners) {
  if (!Array.isArray(corners) || corners.length !== 4) fail("FOUR_ORDERED_CORNERS_REQUIRED");
  const points = corners.map((p, i) => coord(p, "CORNER_" + (i + 1)));
  const origin = {
    lat: points.reduce((a, p) => a + p.lat, 0) / 4,
    lng: points.reduce((a, p) => a + p.lng, 0) / 4
  };
  const eastScale = 111320 * Math.cos(origin.lat * Math.PI / 180);
  const xy = points.map(p => ({
    x: (p.lng - origin.lng) * eastScale,
    y: (p.lat - origin.lat) * 111320
  }));
  const cross = (a, b, c) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  const turns = xy.map((p, i) => cross(p, xy[(i + 1) % 4], xy[(i + 2) % 4]));
  if (turns.some(v => Math.abs(v) < 0.05 || Math.sign(v) !== Math.sign(turns[0]))) fail("INVALID_ORDERED_CONVEX_CORNERS");
  if (xy.some(p => Math.hypot(p.x, p.y) > 1500)) fail("POLYGON_RADIUS_EXCEEDS_1500M");
  const area2 = xy.reduce((a, p, i) => a + p.x * xy[(i + 1) % 4].y - xy[(i + 1) % 4].x * p.y, 0);
  if (Math.abs(area2) / 2 < 25) fail("POLYGON_AREA_TOO_SMALL");
  return points;
}
function iso(value, key) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) fail("INVALID_" + key);
  return d.toISOString();
}
export function buildPlannerRequest(input) {
  if (!input || typeof input !== "object") fail("REQUEST_OBJECT_REQUIRED");
  const home = coord(input.home, "HOME");
  const corners = orderedConvexCorners(input.corners);
  const s = input.settings || {};
  const profile = CAMERA_PROFILES[s.camera_profile];
  if (!profile || ![12,20].includes(profile.photoMP) || !profile.intervals.includes(2)) fail("SUPPORTED_RGB_2S_PROFILE_REQUIRED");
  if (profile.aircraft !== s.aircraft) fail("AIRCRAFT_CAMERA_PROFILE_MISMATCH");
  if (!finite(s.height_m) || s.height_m < 20 || s.height_m > 120) fail("HEIGHT_OUT_OF_RANGE_20_120M");
  if (!finite(s.speed_mps) || s.speed_mps < 2 || s.speed_mps > 10) fail("SPEED_OUT_OF_RANGE_2_10MPS");
  if (!finite(s.side_target_pct) || s.side_target_pct < 50 || s.side_target_pct > 95) fail("INVALID_SIDE_OVERLAP");
  if (!finite(s.front_target_pct) || s.front_target_pct < 50 || s.front_target_pct > 95) fail("INVALID_FRONT_OVERLAP");
  if (!finite(s.canopy_m) || s.canopy_m < 0 || s.canopy_m >= s.height_m) fail("EXPLICIT_CANOPY_HEIGHT_REQUIRED");
  if (!["takeoff", "agl"].includes(s.altitude_mode)) fail("INVALID_ALTITUDE_MODE");
  const maxWaypoints = s.max_waypoints === undefined ? 200 : s.max_waypoints;
  if (!Number.isInteger(maxWaypoints) || maxWaypoints < 2 || maxWaypoints > 200) fail("WAYPOINT_LIMIT_MUST_BE_2_TO_200");
  if (s.photo_interval_s !== undefined && s.photo_interval_s !== 2) fail("TWO_SECOND_CAPTURE_MODEL_REQUIRED");
  if (s.battery_limit_pct !== undefined && s.battery_limit_pct !== 60) fail("BATTERY_LIMIT_FIXED_AT_60_PERCENT");
  const asOf = iso(input.as_of, "AS_OF");
  const forecastTime = iso(input.forecast_time, "FORECAST_TIME");
  return {
    schema: "tsd.forest.adaptive-plan-request/1",
    simulationOnly: true,
    mode: "archived_replay_only",
    as_of: asOf,
    forecast_time: forecastTime,
    archive: { ...ARCHIVE_EVIDENCE },
    home,
    corners,
    settings: {
      aircraft: s.aircraft,
      camera_profile: s.camera_profile,
      height_m: s.height_m,
      speed_mps: s.speed_mps,
      side_target_pct: s.side_target_pct,
      front_target_pct: s.front_target_pct,
      canopy_m: s.canopy_m,
      altitude_mode: s.altitude_mode,
      max_waypoints: maxWaypoints
    },
    constraints: {
      photo_interval_s: 2,
      photo_mp: 12,
      gimbal_pitch_deg: -90,
      battery_limit_pct: 60,
      end: "home",
      waypoint_limit: 200,
      actual_shutter_interval_verified: false,
      live_weather: false
    },
    warnings: [
      "DEM/weather archive is historical; weather is replay-only and must not be treated as live.",
      "Canopy height is an explicit scenario input, not measured canopy evidence.",
      "Two-second capture events are theoretical; actual camera shutter cadence is unverified.",
      "Battery use is not calculated; the 60 percent cap is a constraint, not a passed result.",
      "No DJI Fly KMZ, RC 2 execution file or flight approval is produced."
    ]
  };
}
export function validatePlannerResult(result) {
  if (!result || typeof result !== "object") fail("PLANNER_RESULT_OBJECT_REQUIRED");
  if (result.error) fail("PLANNER_REJECTED_" + String(result.error));
  const mission = result.mission;
  const structural = validateMission(mission);
  const grid = result.terrain?.surfaceGrid;
  if (!grid || grid.rowCount !== 17 || grid.columnCount !== 17 || !Array.isArray(grid.rows) || grid.rows.length !== 17 || grid.rows.some(row => !Array.isArray(row) || row.length !== 17)) fail("TERRAIN_SURFACE_GRID_REQUIRED");
  if (!Array.isArray(result.terrain.routeSurface) || result.terrain.routeSurface.length !== mission.waypoints.length) fail("TERRAIN_ROUTE_SURFACE_REQUIRED");
  if (result.terrain.routeSurface.some(p => !finite(p.xM) || !finite(p.yM) || !finite(p.terrainM) || !finite(p.absoluteAltitudeM))) fail("INVALID_TERRAIN_ROUTE_VERTEX");

  if (structural.flightApproved !== false || mission.simulationOnly !== true) fail("FLIGHT_APPROVAL_MUST_REMAIN_FALSE");
  if (mission.waypoints.length > 200) fail("WAYPOINT_LIMIT_EXCEEDED");
  if (mission.evidence.batteryEstimatePct !== null) fail("UNVERIFIED_BATTERY_MUST_REMAIN_NULL");
  if (mission.evidence.canopyVerified !== false) fail("CANOPY_EVIDENCE_MUST_REMAIN_UNVERIFIED");
  if (mission.photoPlan?.actualShutterIntervalVerified !== false || mission.photoPlan?.waypointPhotoCommands !== 0 || mission.photoPlan?.captureDuringTurns !== false) fail("TIMED_CAPTURE_SAFETY_CONTRACT_FAILED");
  if (result.diagnostics?.flightApproved !== false) fail("DIAGNOSTIC_FLIGHT_APPROVAL_MUST_REMAIN_FALSE");
  if (!result.overlap || result.overlap.frontBelowTarget !== 0 || result.overlap.sideBelowTarget !== 0) fail("OVERLAP_TARGET_NOT_MET");
  if (result.terrain?.weather?.kind !== "archived_model_forecast") fail("ARCHIVED_WEATHER_PROVENANCE_REQUIRED");
  const freshness = result.terrain.weather.freshness;
  if (!["within_review_policy", "stale_replay_only"].includes(freshness)) fail("UNKNOWN_WEATHER_FRESHNESS");
  const aoiAreaM2 = result.diagnostics.aoiAreaM2;
  const aoiPerimeterM = result.diagnostics.aoiPerimeterM;
  if (aoiAreaM2 !== undefined && (!finite(aoiAreaM2) || aoiAreaM2 <= 0)) fail("INVALID_AOI_AREA");
  if (aoiPerimeterM !== undefined && (!finite(aoiPerimeterM) || aoiPerimeterM <= 0)) fail("INVALID_AOI_PERIMETER");
  const wind = result.windReview || null;
  if (wind) {
    if (wind.flightApproved !== false || wind.flightUseAllowed !== false || wind.pathAdjustmentApplied !== false) fail("WIND_SCREENING_SAFETY_CONTRACT_FAILED");
    if (!Array.isArray(wind.segments) || wind.segments.length !== mission.routeSegments.length || wind.segmentCount !== wind.segments.length) fail("WIND_SEGMENT_COUNT_MISMATCH");
    if (wind.weatherFreshness !== freshness) fail("WIND_WEATHER_FRESHNESS_MISMATCH");
    for (const key of ["windDirectionFromDeg", "windDirectionTowardDeg", "windSpeed10mMps", "windGust10mMps", "gustForScreeningMps", "maxHeadwindMps", "maxTailwindMps", "maxCrosswindMps", "maxRequiredAirspeedMps", "maxGustRequiredAirspeedMps"]) {
      if (!finite(wind[key])) fail("INVALID_WIND_SUMMARY_" + key);
    }
    for (const segment of wind.segments) {
      for (const key of ["routeBearingDeg", "targetGroundSpeedMps", "headwindMps", "tailwindMps", "crosswindMps", "requiredAirspeedMps", "gustRequiredAirspeedMps"]) {
        if (!finite(segment[key])) fail("INVALID_WIND_SEGMENT_" + key);
      }
    }
  }
  return {
    waypointCount: structural.count,
    photoEventCount: structural.timedPhotoEventCount,
    cameraProfile: structural.cameraProfile,
    frontMinPct: result.overlap.frontMinPct,
    sideMinPct: result.overlap.sideMinPct,
    weatherFreshness: freshness,
    weatherAgeHours: result.terrain.weather.ageHours,
    aoiAreaM2: finite(aoiAreaM2) ? aoiAreaM2 : null,
    aoiPerimeterM: finite(aoiPerimeterM) ? aoiPerimeterM : null,
    windReview: wind ? {
      windDirectionFromDeg: wind.windDirectionFromDeg,
      windSpeed10mMps: wind.windSpeed10mMps,
      windGust10mMps: wind.windGust10mMps,
      weatherFreshness: wind.weatherFreshness,
      maxHeadwindMps: wind.maxHeadwindMps,
      maxTailwindMps: wind.maxTailwindMps,
      maxCrosswindMps: wind.maxCrosswindMps,
      maxRequiredAirspeedMps: wind.maxRequiredAirspeedMps,
      maxGustRequiredAirspeedMps: wind.maxGustRequiredAirspeedMps
    } : null,
    canopyAssumptionM: mission.evidence.canopyAssumptionM,
    batteryEstimatePct: null,
    actualShutterIntervalVerified: false,
    flightApproved: false,
    limitations: result.overlap.limitations || []
  };
}


export function describePlannerFailure(result) {
  if (!result || typeof result !== "object" || typeof result.error !== "string") return null;
  const hasArea = finite(result.requestedAreaM2) && result.requestedAreaM2 > 0;
  const areaLabel = hasArea ? Math.round(result.requestedAreaM2).toLocaleString("ko-KR") + " m²" : "요청 구역";
  const maxWaypoints = Number.isInteger(result.maxWaypoints) ? result.maxWaypoints : 200;
  const overflowAttempts = result.rejectionCounts?.WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED;
  if (result.error === "AREA_REQUIRES_MISSION_SPLIT" && result.splitRequired === true) {
    return {
      kind: "mission_split_required",
      title: "단일 임무 한도 초과 · 분할 필요",
      message: areaLabel + "는 단일 임무 " + maxWaypoints + " WP 제한을 초과했습니다. Python 자동 분할 결과 JSON을 불러오거나 더 작은 구역으로 나누어 다시 계획하십시오. 로컬 검토 서버에서는 직접 계산할 수 있으며 공개 운영 웹에서는 미연동입니다.",
      areaM2: hasArea ? result.requestedAreaM2 : null,
      maxWaypoints,
      overflowAttempts: finite(overflowAttempts) ? overflowAttempts : null,
      attemptsEvaluated: finite(result.attemptsEvaluated) ? result.attemptsEvaluated : null,
      flightApproved: false
    };
  }
  return {
    kind: "planner_rejected",
    title: "계획 생성 거부",
    message: "계획 생성이 거부되었습니다: " + result.error,
    areaM2: hasArea ? result.requestedAreaM2 : null,
    maxWaypoints,
    flightApproved: false
  };
}

export function validateMultiSortieResult(result) {
  if (!result || result.schema !== "tsd.forest.multi-sortie-plan/1" || result.error || result.simulationOnly !== true) fail("MULTI_SORTIE_SIMULATION_REQUIRED");
  if (result.flightApproved !== false || result.canopyVerified !== false || result.batteryEstimatePct !== null) fail("MULTI_SORTIE_SAFETY_CONTRACT_FAILED");
  const limit = result.maxWaypointsPerMission;
  if (!Number.isInteger(limit) || limit < 2 || limit > 200) fail("MULTI_SORTIE_WAYPOINT_LIMIT_INVALID");
  if (!Array.isArray(result.missions) || result.missions.length < 1 || result.missions.length > 64 || result.missionCount !== result.missions.length) fail("MULTI_SORTIE_COUNT_MISMATCH");
  const seen = new Set();
  const summaries = result.missions.map((s, i) => {
    if (s.sortieIndex !== i + 1 || typeof s.partitionId !== "string" || !/^1(?:\.[12]){0,8}$/.test(s.partitionId) || seen.has(s.partitionId)) fail("MULTI_SORTIE_PARTITION_INVALID");
    seen.add(s.partitionId);
    const summary = validatePlannerResult(s);
    if (summary.waypointCount > limit || s.diagnostics.waypointCount !== summary.waypointCount) fail("MULTI_SORTIE_WAYPOINT_COUNT_MISMATCH");
    if (s.diagnostics.batteryEstimatePct !== null || s.diagnostics.canopyVerified !== false || s.homeTransit?.verified !== false || s.homeTransit?.obstacleClearanceVerified !== false) fail("MULTI_SORTIE_TRANSIT_SAFETY_CONTRACT_FAILED");
    orderedConvexCorners(s.mission.corners);
    coord(s.mission.home, "HOME");
    return { ...summary, sortieIndex: s.sortieIndex, partitionId: s.partitionId };
  });
  for (const id of seen) for (const other of seen) if (id !== other && other.startsWith(id + ".")) fail("MULTI_SORTIE_PARENT_AND_CHILD_PRESENT");
  const count = summaries.reduce((n, s) => n + s.waypointCount, 0);
  if (count !== result.totalWaypointCount) fail("MULTI_SORTIE_TOTAL_WAYPOINT_COUNT_MISMATCH");
  if (!finite(result.requestedAreaM2) || result.requestedAreaM2 <= 0) fail("MULTI_SORTIE_AREA_INVALID");
  if (result.coverage?.crossMissionCameraOverlapVerified !== false || result.coverage?.actualImageFootprintContinuityVerified !== false) fail("MULTI_SORTIE_UNVERIFIED_COVERAGE_REQUIRED");
  const v = result.modeledCoverageReview;
  let modeledCoverage = null;
  if (!v || v.crossMissionCameraOverlapVerified !== false || v.actualImageFootprintContinuityVerified !== false || v.flightApproved !== false) fail("MULTI_SORTIE_COVERAGE_SAFETY_CONTRACT_FAILED");
  if (!v.error) {
    const n = v.sampleCount, seam = v.sharedPartitionSampleCount, dual = v.sharedPartitionDualCoveredSampleCount;
    if (!Number.isInteger(n) || n <= 0 || n > 100000 || !finite(v.spacingM) || v.spacingM <= 0) fail("MULTI_SORTIE_SAMPLE_COUNT_INVALID");
    for (const k of ["unpartitionedSampleCount","uncoveredSampleCount","ownPartitionUncoveredSampleCount","sharedPartitionSampleCount"]) {
      if (!Number.isInteger(v[k]) || v[k] < 0 || v[k] > n) fail("MULTI_SORTIE_SAMPLE_METRIC_INVALID");
    }
    if (!Number.isInteger(dual) || dual < 0 || dual > seam || seam > n-v.unpartitionedSampleCount || v.ownPartitionUncoveredSampleCount>n-v.unpartitionedSampleCount) fail("MULTI_SORTIE_SEAM_COUNT_INVALID");
    if (!finite(v.modeledCoveragePct) || Math.abs(v.modeledCoveragePct - 100*(n-v.uncoveredSampleCount)/n) > .00011) fail("MULTI_SORTIE_COVERAGE_PERCENT_MISMATCH");
    if (seam ? (!finite(v.sharedPartitionDualCoveredPct) || Math.abs(v.sharedPartitionDualCoveredPct - 100*dual/seam) > .00011) : v.sharedPartitionDualCoveredPct !== null) fail("MULTI_SORTIE_SEAM_PERCENT_MISMATCH");
    if (v.allSampledSeamsDualCovered !== (seam > 0 && dual === seam)) fail("MULTI_SORTIE_SEAM_FLAG_MISMATCH");
    modeledCoverage = {sampleCount:n, spacingM:v.spacingM, uncoveredSampleCount:v.uncoveredSampleCount,
      unpartitionedSampleCount:v.unpartitionedSampleCount, sharedPartitionSampleCount:seam,
      sharedPartitionDualCoveredSampleCount:dual, modeledCoveragePct:v.modeledCoveragePct,
      sharedPartitionDualCoveredPct:v.sharedPartitionDualCoveredPct, ownPartitionUncoveredSampleCount:v.ownPartitionUncoveredSampleCount,
      modelConstraintsMet:v.unpartitionedSampleCount===0&&v.uncoveredSampleCount===0&&v.ownPartitionUncoveredSampleCount===0&&seam===dual};
  }
  let windGeometrySelection=null;
  if (result.windGeometrySelection!==undefined) {
    const w=result.windGeometrySelection, r=w?.comparison;
    if(w?.mode!=="archived_baseline_only" || w.flightApproved!==false || w.batteryEstimatePct!==null || w.hypotheticalWindAppliedToReturnedRoute!==false || r?.flightApproved!==false || r.batteryEstimatePct!==null || r.canopyVerified!==false) fail("WIND_SELECTION_SAFETY_CONTRACT_FAILED");
    if(!Array.isArray(r.candidates)||r.candidates.length!==4||w.candidateCount!==4||new Set(r.candidates.map(c=>c.bearingDeg)).size!==4||r.candidates.some(c=>![0,45,90,135].includes(c.bearingDeg)||c.flightApproved!==false||!["model_constraints_met","planner_rejected","coverage_gap_or_unverified"].includes(c.status))) fail("WIND_SELECTION_CANDIDATES_INVALID");
    const eligible=r.candidates.filter(c=>c.status==="model_constraints_met");
    if(eligible.length!==w.eligibleCandidateCount||!eligible.length||eligible.some(c=>!Number.isInteger(c.totalWaypointCount)||c.totalWaypointCount<2||!Number.isInteger(c.missionCount)||c.missionCount<1||["baselineWind","modifiedWind"].some(k=>!finite(c[k]?.maxGustRequiredAirspeedMps)||c[k].maxGustRequiredAirspeedMps<0||!finite(c[k].maxCrosswindMps)||c[k].maxCrosswindMps<0))) fail("WIND_SELECTION_METRICS_INVALID");
    const choose=k=>[...eligible].sort((a,b)=>a[k].maxGustRequiredAirspeedMps-b[k].maxGustRequiredAirspeedMps||a[k].maxCrosswindMps-b[k].maxCrosswindMps||a.totalWaypointCount-b.totalWaypointCount||Number(a.bearingDeg!==90)-Number(b.bearingDeg!==90)||a.bearingDeg-b.bearingDeg)[0];
    const selected=choose("baselineWind"), changed=choose("modifiedWind");
    if(w.selectedBearingDeg!==selected.bearingDeg||r.baselineSelectedBearingDeg!==selected.bearingDeg||r.modifiedSelectedBearingDeg!==changed.bearingDeg||r.windDrivenGeometryChanged!==(selected.bearingDeg!==changed.bearingDeg)||selected.totalWaypointCount!==count||selected.missionCount!==summaries.length||result.missions.some(s=>s.mission.settings.rowBearingModelDeg!==selected.bearingDeg)) fail("WIND_SELECTION_RESULT_MISMATCH");
    if(!modeledCoverage?.modelConstraintsMet) fail("WIND_SELECTION_COVERAGE_GAP");
    if(summaries.some(s=>!s.windReview)||Math.abs(Math.max(...summaries.map(s=>s.windReview.maxGustRequiredAirspeedMps))-selected.baselineWind.maxGustRequiredAirspeedMps)>.0011) fail("WIND_SELECTION_WIND_MISMATCH");
    windGeometrySelection={selectedBearingDeg:selected.bearingDeg,eligibleCandidateCount:eligible.length,
      hypotheticalBearingDeg:changed.bearingDeg,baselinePeakGustMps:selected.baselineWind.maxGustRequiredAirspeedMps};
  }
  let batteryScenario=null;
  if(result.batteryScenario!==undefined){
    const b=result.batteryScenario;
    if(b?.schema!=="tsd.forest.battery-scenario/1"||b.scenarioOnly!==true||b.limitVerified!==false||b.batteryEstimatePct!==null||b.flightApproved!==false||b.limitPct!==60||!Array.isArray(b.sorties)||b.sorties.length!==summaries.length) fail("BATTERY_SCENARIO_SAFETY_CONTRACT_FAILED");
    let within=0, exceeds=0, unsupported=0;
    const rows=b.sorties.map((s,i)=>{
      if(s.scenarioOnly!==true||s.batteryEstimatePct!==null||s.flightApproved!==false)fail("BATTERY_SCENARIO_SAFETY_CONTRACT_FAILED");
      if(s.status==="unsupported_aircraft_or_mode"){
        if(Object.hasOwn(BATTERY_REFERENCES,result.missions[i].mission.aircraft))fail("BATTERY_SCENARIO_UNEXPECTED_UNSUPPORTED");
        unsupported++;return {status:s.status,scenarioConsumptionPct:null};
      }
      const reference=BATTERY_REFERENCES[result.missions[i].mission.aircraft];
      if(!reference||Object.entries(reference).some(([k,v])=>s.manufacturerReference?.[k]!==v))fail("BATTERY_SCENARIO_REFERENCE_MISMATCH");
      if(s.limitVerified!==false||s.limitPct!==60||!finite(s.scenarioConsumptionPct)||s.scenarioConsumptionPct<0||!finite(s.scenarioEnergyWh)||s.scenarioEnergyWh<0||!finite(s.scenarioCapacityWh)||s.scenarioCapacityWh<=0||!finite(s.scenarioDurationS)||s.scenarioDurationS<=0)fail("BATTERY_SCENARIO_METRICS_INVALID");
      if(!finite(s.assumptions?.capacityFactor)||s.assumptions.capacityFactor<=0||s.assumptions.capacityFactor>1||
        Math.abs(s.scenarioCapacityWh-reference.nominalWh*s.assumptions.capacityFactor)>.000011)fail("BATTERY_SCENARIO_CAPACITY_REFERENCE_MISMATCH");
      const phases=["takeoff","entry","survey","turn","return","landing"];
      if(!s.sections||Object.keys(s.sections).length!==6||phases.some(k=>!finite(s.sections[k]?.energyWh)||s.sections[k].energyWh<0||!finite(s.sections[k]?.durationS)||s.sections[k].durationS<0))fail("BATTERY_SCENARIO_PHASES_INVALID");
      const total=phases.reduce((n,k)=>n+s.sections[k].energyWh,0);
      if(Math.abs(total-s.scenarioEnergyWh)>.00002||Math.abs(100*s.scenarioEnergyWh/s.scenarioCapacityWh-s.scenarioConsumptionPct)>.0002)fail("BATTERY_SCENARIO_TOTAL_MISMATCH");
      const expected=s.scenarioConsumptionPct<=60?"scenario_within_limit":"scenario_exceeds_limit";
      if(s.status!==expected&&Math.abs(s.scenarioConsumptionPct-60)>.00001)fail("BATTERY_SCENARIO_LIMIT_MISMATCH");
      if(s.status==="scenario_within_limit")within++;else if(s.status==="scenario_exceeds_limit")exceeds++;else fail("BATTERY_SCENARIO_STATUS_INVALID");
      return {status:s.status,scenarioConsumptionPct:s.scenarioConsumptionPct,scenarioDurationS:s.scenarioDurationS};
    });
    if(within!==b.scenarioWithinLimitCount||exceeds!==b.scenarioExceedsLimitCount||unsupported!==b.unsupportedCount)fail("BATTERY_SCENARIO_COUNT_MISMATCH");
    batteryScenario={within,exceeds,unsupported,sorties:rows};
  }
  let batterySplitReview=null;
  if(result.batterySplitReview!==undefined){
    const b=result.batterySplitReview;
    if(b?.scenarioOnly!==true||b.enabled!==true||b.limitVerified!==false||b.flightApproved!==false||b.batteryEstimatePct!==null||b.limitPct!==60||b.allFinalSortiesWithinScenarioLimit!==true||!batteryScenario||batteryScenario.exceeds!==0||batteryScenario.unsupported!==0||batteryScenario.within!==summaries.length) fail("BATTERY_SPLIT_SAFETY_CONTRACT_FAILED");
    if(!Array.isArray(result.splitEvents)||!Number.isInteger(b.splitCount)||b.splitCount<0||b.splitCount!==result.splitEvents.filter(e=>e.reason==="battery_scenario_limit").length) fail("BATTERY_SPLIT_COUNT_MISMATCH");
    if(result.splitEvents.some(e=>!["waypoint_limit","battery_scenario_limit"].includes(e.reason)||(e.reason==="battery_scenario_limit"?(!finite(e.parentBatteryScenarioPct)||e.parentBatteryScenarioPct<60):e.parentBatteryScenarioPct!==null))) fail("BATTERY_SPLIT_REASON_INVALID");
    batterySplitReview={splitCount:b.splitCount,allFinalSortiesWithinScenarioLimit:true};
  }
  return {missionCount: summaries.length, totalWaypointCount:count, maxWaypointsPerMission:limit,windGeometrySelection,batteryScenario,batterySplitReview,
    areaM2:result.requestedAreaM2, missions:summaries, modeledCoverage,
    flightApproved:false, batteryEstimatePct:null, crossMissionCameraOverlapVerified:false};
}

/** Optional, read-only mapping review: no controller, capture, or flight approval. */
export function summarizeMappingReview(result) {
  const r=result?.wpmlMappingReview;
  if(r===undefined)return {status:"missing"};
  const rejected=()=>({status:"rejected"});
  if(!r||r.schema!=="tsd.forest.wpml-mapping-review/1"||r.simulationReviewOnly!==true||
     r.executableKmzGenerated!==false||r.controllerCompatibilityVerified!==false||r.flightApproved!==false)return rejected();
  if(r.error)return rejected();
  const plans=result.schema==="tsd.forest.multi-sortie-plan/1"?
    result.missions?.map(s=>s.mission):[result.mission];
  if(!Array.isArray(plans)||!plans.length||!Array.isArray(r.missions)||r.missionCount!==plans.length||r.missions.length!==plans.length)return rejected();
  const enterprise=new Set(["DJI Mavic 3E","DJI Mavic 3T","DJI Mavic 3M","DJI Matrice 4E"]);
  let waypoints=0,rows=0;
  const targets=new Set();
  for(let i=0;i<plans.length;i++){
    const m=plans[i],v=r.missions[i],p=m?.photoPlan,c=v?.captureContractReview;
    if(!m||!v||!Array.isArray(m.waypoints)||!Array.isArray(p?.rows)||!Array.isArray(v.rowMapping)||
       v.aircraft!==m.aircraft||v.cameraProfile!==m.cameraProfile||v.waypointCount!==m.waypoints.length||
       v.rowMapping.length!==p.rows.length||v.indexMappingVerified!==true||v.photoRowMappingVerified!==true||
       v.flightApproved!==false||v.executableKmzGenerated!==false||v.controllerCompatibilityVerified!==false||
       v.actualShutterIntervalVerified!==false||!Array.isArray(v.blockers)||!v.blockers.length||
       c?.executableExportAllowed!==false||c.targetCommandMappingVerified!==false||c.actualShutterIntervalVerified!==false||
       c.requiredModel?.triggerMode!=="timed_straight_leg"||c.requiredModel.intervalS!==2||c.requiredModel.captureDuringTurns!==false)return rejected();
    const isEnterprise=enterprise.has(m.aircraft);
    if(v.targetApplication!==(isEnterprise?"DJI Pilot 2":"DJI Fly")||
       c.targetFamily!==(isEnterprise?"pilot2_enterprise":"fly_consumer"))return rejected();
    for(let k=0;k<p.rows.length;k++){
      const row=p.rows[k],g=v.rowMapping[k],ids=row?.waypointIndices;
      if(!Array.isArray(ids)||ids.length<2||g?.row!==row.row||
         g.referenceStartIndex!==ids[0]||g.referenceEndIndex!==ids[ids.length-1]||
         g.candidateWpmlStartIndex!==ids[0]-1||g.candidateWpmlEndIndex!==ids[ids.length-1]-1||
         g.modelEventCount!==ids.length||g.modeledIntervalS!==2)return rejected();
    }
    waypoints+=v.waypointCount;rows+=v.rowMapping.length;targets.add(v.targetApplication);
  }
  if(r.totalWaypointCount!==waypoints)return rejected();
  return {status:"review_matched",missionCount:plans.length,waypointCount:waypoints,rowCount:rows,targets:[...targets],executableKmzGenerated:false};
}

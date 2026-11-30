import assert from "node:assert/strict";
import { buildPlannerRequest, validatePlannerResult, describePlannerFailure, ARCHIVE_EVIDENCE } from "./forest-adaptive-ui-contract-v1.mjs";

const corners = [
  { lat: 37.0000, lng: 127.0000 },
  { lat: 37.0000, lng: 127.0005 },
  { lat: 37.0005, lng: 127.0005 },
  { lat: 37.0005, lng: 127.0000 }
];
const settings = {
  aircraft: "DJI Air 3", camera_profile: "AIR3_WIDE_12MP",
  height_m: 60, speed_mps: 5, side_target_pct: 80, front_target_pct: 70,
  canopy_m: 0, altitude_mode: "takeoff", max_waypoints: 200,
  photo_interval_s: 2, battery_limit_pct: 60
};
const input = {
  home: { lat: 36.9999, lng: 126.9999 }, corners, settings,
  as_of: "2026-11-30T13:00:00.000Z", forecast_time: "2026-12-01T03:00:00.000Z"
};
let passed = 0;
function test(name, fn) { fn(); passed++; }
test("request is Python CLI compatible and replay-only", () => {
  const r = buildPlannerRequest(input);
  assert.equal(r.schema, "tsd.forest.adaptive-plan-request/1");
  assert.equal(r.simulationOnly, true);
  assert.equal(r.mode, "archived_replay_only");
  assert.equal(r.archive.sha256, ARCHIVE_EVIDENCE.sha256);
  assert.equal(r.settings.max_waypoints, 200);
  assert.equal(r.constraints.photo_interval_s, 2);
  assert.equal(r.constraints.battery_limit_pct, 60);
});
test("M3T wide profile remains distinct", () => {
  const r = buildPlannerRequest({ ...input, settings: { ...settings, aircraft: "DJI Mavic 3T", camera_profile: "M3T_WIDE_12MP" } });
  assert.equal(r.settings.aircraft, "DJI Mavic 3T");
});
test("M3T tele profile remains distinct", () => {
  const r = buildPlannerRequest({ ...input, settings: { ...settings, aircraft: "DJI Mavic 3T", camera_profile: "M3T_TELE_12MP" } });
  assert.equal(r.settings.camera_profile, "M3T_TELE_12MP");
});
test("reject three corners", () => {
  assert.throws(() => buildPlannerRequest({ ...input, corners: corners.slice(0, 3) }), /FOUR_ORDERED_CORNERS_REQUIRED/);
});
test("reject crossed polygon", () => {
  const crossed = [corners[0], corners[2], corners[1], corners[3]];
  assert.throws(() => buildPlannerRequest({ ...input, corners: crossed }), /INVALID_ORDERED_CONVEX_CORNERS/);
});
test("reject missing canopy measurement or scenario", () => {
  assert.throws(() => buildPlannerRequest({ ...input, settings: { ...settings, canopy_m: undefined } }), /EXPLICIT_CANOPY_HEIGHT_REQUIRED/);
});
test("reject M3T thermal from 12 MP photo workflow", () => {
  assert.throws(() => buildPlannerRequest({ ...input, settings: { ...settings, aircraft: "DJI Mavic 3T", camera_profile: "M3T_THERMAL_640X512" } }), /SUPPORTED_12MP_PROFILE_REQUIRED/);
});
test("reject 201 waypoint cap", () => {
  assert.throws(() => buildPlannerRequest({ ...input, settings: { ...settings, max_waypoints: 201 } }), /WAYPOINT_LIMIT_MUST_BE_2_TO_200/);
});
test("reject speed outside conservative UI range", () => {
  assert.throws(() => buildPlannerRequest({ ...input, settings: { ...settings, speed_mps: 11 } }), /SPEED_OUT_OF_RANGE_2_10MPS/);
});
test("reject battery cap relaxation", () => {
  assert.throws(() => buildPlannerRequest({ ...input, settings: { ...settings, battery_limit_pct: 61 } }), /BATTERY_LIMIT_FIXED_AT_60_PERCENT/);
});

const sampleMission = () => {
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
  return {
    schema: "tsd.survey.simulation/1", simulationOnly: true, aircraft: "DJI Air 3", cameraProfile: "AIR3_WIDE_12MP",
    home: input.home, corners,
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
  };
};
const sampleResult = () => ({
  mission: sampleMission(),
  terrain: {
    weather: { kind: "archived_model_forecast", freshness: "stale_replay_only", ageHours: 93.5 },
    surfaceGrid: { rowCount: 17, columnCount: 17, sampleCount: 289, rows: Array.from({ length: 17 }, (_, r) => Array.from({ length: 17 }, (_, c) => ({ lat: 37 + r * 0.00001, lng: 127 + c * 0.00001, xM: c * 5, yM: r * 5, elevationM: 480 + r + c }))) },
    routeSurface: sampleMission().waypoints.map((p, i) => ({ index: i + 1, lat: p.lat, lng: p.lng, xM: i * 10, yM: i * 4, terrainM: 490, absoluteAltitudeM: 550, modelAGLM: 60 }))
  },
  overlap: { frontBelowTarget: 0, sideBelowTarget: 0, frontMinPct: 72.4, sideMinPct: 81.9, limitations: ["simulation only"] },
  diagnostics: { flightApproved: false, batteryEstimatePct: null, canopyVerified: false }
});
test("accept result only as simulation with no battery or flight approval", () => {
  const r = validatePlannerResult(sampleResult());
  assert.equal(r.waypointCount, 4);
  assert.equal(r.photoEventCount, 4);
  assert.equal(r.batteryEstimatePct, null);
  assert.equal(r.flightApproved, false);
  assert.equal(r.weatherFreshness, "stale_replay_only");
});
test("reject a result that claims flight approval", () => {
  const r = sampleResult(); r.diagnostics.flightApproved = true;
  assert.throws(() => validatePlannerResult(r), /DIAGNOSTIC_FLIGHT_APPROVAL_MUST_REMAIN_FALSE/);
});
test("reject a non-null battery estimate", () => {
  const r = sampleResult(); r.mission.evidence.batteryEstimatePct = 59;
  assert.throws(() => validatePlannerResult(r), /UNVERIFIED_BATTERY_MUST_REMAIN_NULL/);
});
test("reject a result that claims verified shutter timing", () => {
  const r = sampleResult(); r.mission.photoPlan.actualShutterIntervalVerified = true;
  assert.throws(() => validatePlannerResult(r), /timed photo plan/);
});
test("describe mission split required without implying success", () => {
  const f = describePlannerFailure({
    error: "AREA_REQUIRES_MISSION_SPLIT", splitRequired: true, maxWaypoints: 200,
    requestedAreaM2: 90000, attemptsEvaluated: 120,
    rejectionCounts: { WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED: 120 }
  });
  assert.equal(f.kind, "mission_split_required");
  assert.equal(f.flightApproved, false);
  assert.match(f.message, /90,000 m²/);
  assert.match(f.message, /200 WP/);
  assert.match(f.message, /자동 분할은 아직 제공되지 않음|자동 분할은 아직 제공되지 않으므로/);
});
test("no planner failure description for successful result", () => {
  assert.equal(describePlannerFailure({ mission: sampleMission() }), null);
});
test("reject failed overlap", () => {
  const r = sampleResult(); r.overlap.sideBelowTarget = 1;
  assert.throws(() => validatePlannerResult(r), /OVERLAP_TARGET_NOT_MET/);
});
console.log("Forest adaptive UI contract regression: " + passed + "/" + passed + " passed");

import assert from "node:assert/strict";
import { parallelSurvey } from "./survey-parallel-candidate-v1.mjs";
import { validateMission } from "./mission-exchange-v1.mjs";

const input = {
  home: { lat: 37, lng: 127 },
  corners: [
    { lat: 37, lng: 127 },
    { lat: 37.0006, lng: 127 },
    { lat: 37.00048, lng: 127.0006 },
    { lat: 37.00008, lng: 127.00045 }
  ],
  settings: {
    altitudeMode: "takeoff", heightM: 60, speedMps: 5,
    sideOverlapPct: 80, frontOverlapPct: 70,
    photoIntervalS: 2, photoMP: 12, gimbalPitchDeg: -90,
    batteryLimitPct: 60, end: "home"
  },
  footprint: { acrossM: 80, alongM: 60 }
};
const planned = parallelSurvey(input);
const checked = validateMission(planned.mission);
assert.equal(planned.mission.cameraProfile, "AIR3_WIDE_12MP");
assert.equal(checked.count, planned.diagnostics.waypointCount);
assert.equal(checked.flightApproved, false);
assert.equal(checked.batteryWithinModelLimit, null);
assert.equal(checked.legacyLoadWouldTruncate, checked.count > 24);
assert.ok(checked.count <= 200);
assert.ok(planned.diagnostics.rows.length >= 2);
assert.equal(planned.mission.evidence.batteryEstimatePct, null);
assert.equal(planned.diagnostics.flightApproved, false);
assert.throws(() => parallelSurvey({
  ...input,
  footprint: { acrossM: 0.1, alongM: 60 }
}), /WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED/);
console.log(JSON.stringify({
  simulationOnly: true,
  cameraProfile: checked.cameraProfile,
  waypointCount: checked.count,
  rows: planned.diagnostics.rows.length,
  legacy24LoaderWouldTruncate: checked.legacyLoadWouldTruncate,
  noFlightApproval: checked.flightApproved === false,
  noBatteryClaim: checked.batteryWithinModelLimit === null
}));

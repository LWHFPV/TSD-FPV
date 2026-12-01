import assert from "node:assert/strict";
import { CAMERA_PROFILES } from "./mission-exchange-v1.mjs";
import { buildPlannerRequest, validatePlannerResult, validateMultiSortieResult, describePlannerFailure, ARCHIVE_EVIDENCE, summarizeMappingReview } from "./forest-adaptive-ui-contract-v1.mjs";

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
for(const [aircraft,camera_profile] of [["DJI Air 3S","AIR3S_WIDE_12MP"],["DJI Air 3S","AIR3S_MEDIUM_TELE_12MP"],["DJI Mini 4 Pro","MINI4PRO_WIDE_12MP"],["DJI Mini 5 Pro","MINI5PRO_WIDE_12MP"]]){
 test("expanded profile accepts correct pairing "+camera_profile,()=>{
  const r=buildPlannerRequest({...input,settings:{...settings,aircraft,camera_profile}});
  assert.equal(r.settings.aircraft,aircraft);assert.equal(r.settings.camera_profile,camera_profile);
  assert.equal(r.constraints.photo_interval_s,2);assert.equal(r.constraints.battery_limit_pct,60);
 });
}
test("reject cross-model Air 3/Air 3S profile",()=>{
 assert.throws(()=>buildPlannerRequest({...input,settings:{...settings,aircraft:"DJI Air 3S",camera_profile:"AIR3_WIDE_12MP"}}),/AIRCRAFT_CAMERA_PROFILE_MISMATCH/);
});
for(const [aircraft,camera_profile] of [["DJI Mavic 3E","M3E_WIDE_20MP"],["DJI Mavic 3E","M3E_TELE_12MP"],["DJI Matrice 4E","M4E_WIDE_20MP"],["DJI Matrice 4E","M4E_MEDIUM_TELE_12MP"],["DJI Matrice 4E","M4E_TELE_12MP"]]){
 test("enterprise profile accepts correct pairing "+camera_profile,()=>{
  const r=buildPlannerRequest({...input,settings:{...settings,aircraft,camera_profile}});
  assert.equal(r.settings.aircraft,aircraft);assert.equal(r.settings.camera_profile,camera_profile);
  assert.equal(r.constraints.photo_interval_s,2);assert.equal(r.constraints.battery_limit_pct,60);
 });
}
test("reject cross-model Mavic 3E/Matrice 4E profile",()=>{
 assert.throws(()=>buildPlannerRequest({...input,settings:{...settings,aircraft:"DJI Mavic 3E",camera_profile:"M4E_WIDE_20MP"}}),/AIRCRAFT_CAMERA_PROFILE_MISMATCH/);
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
test("reject M3T thermal from RGB 2-second photo workflow", () => {
  assert.throws(() => buildPlannerRequest({ ...input, settings: { ...settings, aircraft: "DJI Mavic 3T", camera_profile: "M3T_THERMAL_640X512" } }), /SUPPORTED_RGB_2S_PROFILE_REQUIRED/);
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
test("validate enterprise 20MP result and reject 12MP substitution",()=>{
 const r=sampleResult();r.mission.aircraft="DJI Mavic 3E";r.mission.cameraProfile="M3E_WIDE_20MP";r.mission.settings.photoMP=20;
 assert.equal(validatePlannerResult(r).cameraProfile,"M3E_WIDE_20MP");
 r.mission.settings.photoMP=12;
 assert.throws(()=>validatePlannerResult(r),/camera profile resolution mismatch/);
});
const rgbProfiles=Object.entries(CAMERA_PROFILES).filter(([,p])=>[12,20].includes(p.photoMP)&&p.intervals.includes(2));
test("catalog contains all 13 aircraft and 25 RGB profiles",()=>{
 assert.equal(rgbProfiles.length,25);assert.equal(new Set(rgbProfiles.map(([,p])=>p.aircraft)).size,13);
});
for(const [id,p] of rgbProfiles){
 test("request and result accept matching profile "+id,()=>{
  const r=buildPlannerRequest({...input,settings:{...settings,aircraft:p.aircraft,camera_profile:id}});
  assert.equal(r.settings.camera_profile,id);
  const result=sampleResult();result.mission.aircraft=p.aircraft;result.mission.cameraProfile=id;result.mission.settings.photoMP=p.photoMP;
  assert.equal(validatePlannerResult(result).cameraProfile,id);
 });
}
test("reject result with unsupported aircraft",()=>{
 const r=sampleResult();r.mission.aircraft="Unknown aircraft";
 assert.throws(()=>validatePlannerResult(r),/schema\/simulationOnly\/aircraft/);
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
  assert.match(f.message, /Python 자동 분할 결과 JSON/);
});
test("no planner failure description for successful result", () => {
  assert.equal(describePlannerFailure({ mission: sampleMission() }), null);
});
test("reject failed overlap", () => {
  const r = sampleResult(); r.overlap.sideBelowTarget = 1;
  assert.throws(() => validatePlannerResult(r), /OVERLAP_TARGET_NOT_MET/);
});

const multiSample = () => ({
  schema:"tsd.forest.multi-sortie-plan/1",simulationOnly:true,flightApproved:false,canopyVerified:false,batteryEstimatePct:null,
  maxWaypointsPerMission:200,missionCount:2,totalWaypointCount:8,requestedAreaM2:2500,
  missions:[1,2].map(i=>({...sampleResult(),sortieIndex:i,partitionId:"1."+i,diagnostics:{...sampleResult().diagnostics,waypointCount:4},
    homeTransit:{verified:false,obstacleClearanceVerified:false}})),
  coverage:{crossMissionCameraOverlapVerified:false,actualImageFootprintContinuityVerified:false},
  modeledCoverageReview:{sampleCount:100,spacingM:5,unpartitionedSampleCount:0,uncoveredSampleCount:1,ownPartitionUncoveredSampleCount:1,
    sharedPartitionSampleCount:20,sharedPartitionDualCoveredSampleCount:19,modeledCoveragePct:99,sharedPartitionDualCoveredPct:95,
    allSampledSeamsDualCovered:false,crossMissionCameraOverlapVerified:false,actualImageFootprintContinuityVerified:false,flightApproved:false}
});
test("multi-sortie keeps coverage gaps visible",()=>{
 const s=validateMultiSortieResult(multiSample());
 assert.equal(s.missionCount,2);assert.equal(s.totalWaypointCount,8);
 assert.equal(s.modeledCoverage.uncoveredSampleCount,1);assert.equal(s.flightApproved,false);
});
test("multi-sortie rejects altered total",()=>{
 const r=multiSample();r.totalWaypointCount=7;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_TOTAL_WAYPOINT_COUNT_MISMATCH/);
});
test("multi-sortie rejects unsafe claimed approval",()=>{
 const r=multiSample();r.flightApproved=true;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_SAFETY_CONTRACT_FAILED/);
});
test("multi-sortie rejects false coverage percentage",()=>{
 const r=multiSample();r.modeledCoverageReview.modeledCoveragePct=100;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_COVERAGE_PERCENT_MISMATCH/);
});
test("multi-sortie rejects a repeated partition",()=>{
 const r=multiSample();r.missions[1].partitionId=r.missions[0].partitionId;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_PARTITION_INVALID/);
});
test("multi-sortie rejects unverified transit presented as verified",()=>{
 const r=multiSample();r.missions[1].homeTransit.verified=true;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_TRANSIT_SAFETY_CONTRACT_FAILED/);
});

test("coverage gap is not a successful coverage judgment",()=>{
 const s=validateMultiSortieResult(multiSample());
 assert.equal(s.modeledCoverage.modelConstraintsMet,false);
 assert.equal(s.modeledCoverage.ownPartitionUncoveredSampleCount,1);
});
test("complete model coverage is distinguished from physical verification",()=>{
 const r=multiSample();Object.assign(r.modeledCoverageReview,{uncoveredSampleCount:0,ownPartitionUncoveredSampleCount:0,
 sharedPartitionDualCoveredSampleCount:20,modeledCoveragePct:100,sharedPartitionDualCoveredPct:100,allSampledSeamsDualCovered:true});
 const s=validateMultiSortieResult(r);assert.equal(s.modeledCoverage.modelConstraintsMet,true);assert.equal(s.flightApproved,false);
});
test("reject contradictory partition membership",()=>{
 const r=multiSample();r.modeledCoverageReview.unpartitionedSampleCount=90;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_SEAM_COUNT_INVALID/);
});
test("missing coverage evidence cannot be classified as covered",()=>{
 const r=multiSample();delete r.modeledCoverageReview.ownPartitionUncoveredSampleCount;
 assert.throws(()=>validateMultiSortieResult(r),/MULTI_SORTIE_SAMPLE_METRIC_INVALID/);
});
test("coverage calculation error is not a successful coverage judgment",()=>{
 const r=multiSample();r.modeledCoverageReview={error:"COVERAGE_GRID_LIMIT_EXCEEDED",flightApproved:false,crossMissionCameraOverlapVerified:false,actualImageFootprintContinuityVerified:false};
 assert.equal(validateMultiSortieResult(r).modeledCoverage,null);
});

function withMapping(r){
 const plans=r.schema==="tsd.forest.multi-sortie-plan/1"?r.missions.map(s=>s.mission):[r.mission];
 const missions=plans.map(m=>({aircraft:m.aircraft,cameraProfile:m.cameraProfile,targetApplication:"DJI Fly",
  waypointCount:m.waypoints.length,indexMappingVerified:true,photoRowMappingVerified:true,
  flightApproved:false,executableKmzGenerated:false,controllerCompatibilityVerified:false,actualShutterIntervalVerified:false,
  blockers:["NATIVE_UNVERIFIED"],captureContractReview:{targetFamily:"fly_consumer",executableExportAllowed:false,targetCommandMappingVerified:false,
    actualShutterIntervalVerified:false,requiredModel:{triggerMode:"timed_straight_leg",intervalS:2,captureDuringTurns:false}},
  rowMapping:m.photoPlan.rows.map(row=>({row:row.row,referenceStartIndex:row.waypointIndices[0],referenceEndIndex:row.waypointIndices.at(-1),
   candidateWpmlStartIndex:row.waypointIndices[0]-1,candidateWpmlEndIndex:row.waypointIndices.at(-1)-1,modelEventCount:row.waypointIndices.length,modeledIntervalS:2}))}));
 r.wpmlMappingReview={schema:"tsd.forest.wpml-mapping-review/1",simulationReviewOnly:true,executableKmzGenerated:false,
  controllerCompatibilityVerified:false,flightApproved:false,missionCount:missions.length,totalWaypointCount:missions.reduce((n,m)=>n+m.waypointCount,0),missions};
 return r;
}
test("mapping review optional for previous result JSON",()=>assert.equal(summarizeMappingReview(sampleResult()).status,"missing"));
test("mapping review summary matches single and multi sortie",()=>{
 for(const r of [withMapping(sampleResult()),withMapping(multiSample())]){
  const v=summarizeMappingReview(r);assert.equal(v.status,"review_matched");assert.equal(v.waypointCount,r.wpmlMappingReview.totalWaypointCount);assert.equal(v.executableKmzGenerated,false);
 }
});
test("mapping review rejects false approval or changed row",()=>{
 for(const mutate of [r=>r.wpmlMappingReview.flightApproved=true,r=>r.wpmlMappingReview.missions[0].rowMapping[0].candidateWpmlEndIndex++,r=>r.wpmlMappingReview.missions[0].targetApplication="DJI Pilot 2",r=>r.wpmlMappingReview.totalWaypointCount++,r=>r.wpmlMappingReview.missions[0].captureContractReview.executableExportAllowed=true]){
  const r=withMapping(sampleResult());mutate(r);assert.equal(summarizeMappingReview(r).status,"rejected");
 }
});
console.log("Forest adaptive UI contract regression: " + passed + "/" + passed + " passed");

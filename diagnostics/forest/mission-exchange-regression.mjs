// Offline simulator regression: geometry output must pass exchange validation unchanged.
import assert from 'node:assert/strict';
import {planSurveyGeometry,geometryTests} from './survey-geometry-v1.mjs';
import {validateMission,selfTest} from './mission-exchange-v1.mjs';
const exchange=selfTest(), geometry=geometryTests().tests;
for(const t of [...exchange,...geometry]) assert.equal(t.pass,true,t.name);
const input={home:{lat:37,lng:127},corners:[{lat:37,lng:127},{lat:37.00045,lng:127},{lat:37.00045,lng:127.00045},{lat:37,lng:127.00045}],settings:{altitudeMode:'takeoff',heightM:60,speedMps:5,sideOverlapPct:80,frontOverlapPct:70,photoIntervalS:2,photoMP:12,gimbalPitchDeg:-90,batteryLimitPct:60,end:'home'},footprint:{acrossM:80,alongM:60}};
const generated=planSurveyGeometry(input);
const decoded=JSON.parse(JSON.stringify(generated));
const result=validateMission(decoded.mission);
assert.equal(result.count,decoded.diagnostics.waypointCount);
assert.equal(result.flightApproved,false);
assert.equal(result.batteryWithinModelLimit,null);
assert.equal(decoded.diagnostics.rows.at(-1).lastIndex,result.count);
assert.equal(decoded.mission.waypoints.filter(p=>p.action==='photo').length,result.count);
console.log(JSON.stringify({simulationOnly:true,exchangeTests:exchange.length,geometryTests:geometry.length,exchangeIntegrationAssertions:5,waypointCount:result.count,terrainIntegration:'not tested',batteryIntegration:'not tested',flightApproved:false}));

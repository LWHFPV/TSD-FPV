const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { inflateRawSync } = require('node:zlib');
const test = require('node:test');
const assert = require('node:assert/strict');

const htmlPath = path.join(__dirname, '..', 'tsd-universal-mission-planner.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .filter(source => source.trim());
const appSource = scripts.at(-1);
assert.ok(appSource, 'inline mission planner script must exist');

const elements = new Map();
function element(id) {
  if (!elements.has(id)) elements.set(id, { value: '', textContent: '', disabled: false });
  return elements.get(id);
}
const document = {
  getElementById: element,
  addEventListener() {}
};
const window = {};
const injected = appSource.replace(
  "document.addEventListener('DOMContentLoaded',init);",
  "window.__TSD_TEST_API__ = { setPoints(value){ points=value; }, setProfiles(value){ profiles=value; }, getProfile, areaFromAnchors, allowedActions, headingModeOptions, hasPointDraft, deviceReviewRecord, validateProjectInput, getFlyEvidence, flyTransferAuthorized, flyEvidenceMarkup, setFlyEvidence(value){ flyEvidence=value; }, buildDjiKmz, zipDeflate, qgcPlan, missionPlannerWpl, routePreviewPoints, buildMappingPlan, buildSplitReview, summarizeSplitReview, localMappingArea, pointInPolygon, calculateFootprintFromFov, relativeTerrainHeights, recomputeElevationSamples, elevatedReviewGeometry, geoidHeightReview, demPixel, decodeTerrarium, setMappingPlan(value){ mappingPlan=value; }, setMappingArea(value){ mappingArea=value; }, getMappingArea(){ return mappingArea; }, currentMission, readMappingConfig, restoreMappingProject, mappingExportReady };" +
  "document.addEventListener('DOMContentLoaded',init);"
);
assert.notEqual(injected, appSource, 'test API injection point must exist');
vm.runInNewContext(injected, {
  window,
  document,
  TextEncoder,
  Blob,
  CompressionStream,
  Response,
  Uint8Array,
  DataView,
  Date,
  Math,
  Number,
  String,
  Array,
  Object,
  JSON,
  RegExp,
  URL,
  setTimeout() {},
  location: { protocol: 'https:' },
  console
});
const api = window.__TSD_TEST_API__;
// Synthetic known planned HOME height for QGC format tests; never a production default.
element('mpHomeAmsl').value='123.4';

const samplePoints = [
  { id: 'wp-1', lat: 37.123456, lon: 127.123456, type: 'TAKEOFF', altitudeM: 50, speedMps: 5, headingDeg: null, holdSeconds: 0, cameraAction: 'none' },
  { id: 'wp-2', lat: 37.124000, lon: 127.124000, type: 'WAYPOINT', altitudeM: 60, speedMps: 7, headingDeg: 90, holdSeconds: 2, cameraAction: 'takePhoto' }
];
const enterpriseProfile = {
  id: 'm3t-pilot2',
  name: 'DJI Mavic 3 Thermal (M3T)',
  system: 'dji-pilot2',
  status: 'wpml-enum-confirmed',
  droneEnumValue: 77,
  droneSubEnumValue: 1,
  payloadEnumValue: 67,
  payloadPositionIndex: 0,
  payloadLensIndex: 'wide,ir'
};

function checkXmlBalance(xml) {
  const tags = xml.match(/<\/?[A-Za-z_][\w:.-]*(?:\s[^<>]*?)?\s*\/?>/g) || [];
  const stack = [];
  for (const tag of tags) {
    if (tag.startsWith('<?') || tag.startsWith('<!')) continue;
    const name = tag.match(/^<\/?([^\s/>]+)/)[1];
    if (tag.startsWith('</')) {
      assert.equal(stack.pop(), name, 'XML closing tag must match its opening tag');
    } else if (!tag.endsWith('/>')) {
      stack.push(name);
    }
  }
  assert.deepEqual(stack, [], 'XML must not leave unclosed tags');
}

// Independent table-driven CRC32 (ZIP/ISO-HDLC), not the application's crc32 function.
const crcTable = Array.from({length:256}, (_, n) => {
  for(let i=0;i<8;i++) n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);
  return n>>>0;
});
function referenceCrc32(data) {
  let crc=0xffffffff;
  for(const byte of data) crc=(crc>>>8)^crcTable[(crc^byte)&255];
  return (crc^0xffffffff)>>>0;
}
async function readStoredZip(blob, expectedMethod=0) {
  const buffer=Buffer.from(await blob.arrayBuffer());
  assert.ok(buffer.length>=22,'ZIP end record required');
  const end=buffer.length-22;
  assert.equal(buffer.readUInt32LE(end),0x06054b50,'ZIP end signature');
  assert.equal(buffer.readUInt16LE(end+4),0,'single disk');
  assert.equal(buffer.readUInt16LE(end+6),0,'central directory disk');
  assert.equal(buffer.readUInt16LE(end+20),0,'no archive comment');
  const count=buffer.readUInt16LE(end+10);
  assert.equal(buffer.readUInt16LE(end+8),count,'entry counts agree');
  const centralSize=buffer.readUInt32LE(end+12),centralStart=buffer.readUInt32LE(end+16);
  assert.equal(centralStart+centralSize,end,'central directory bounds');
  const entries=new Map(), locals=new Map();
  let offset=0;
  while(offset<centralStart) {
    assert.ok(offset+30<=centralStart,'local header bounds');
    assert.equal(buffer.readUInt32LE(offset),0x04034b50,'local signature');
    assert.equal(buffer.readUInt16LE(offset+6),0x0800,'UTF-8 stored entry flags');
    assert.equal(buffer.readUInt16LE(offset+8),expectedMethod,'ZIP compression method');
    const crc=buffer.readUInt32LE(offset+14),size=buffer.readUInt32LE(offset+18);
    const rawSize=buffer.readUInt32LE(offset+22);
    if(expectedMethod===0)assert.equal(rawSize,size,'stored sizes agree');
    const nameLength=buffer.readUInt16LE(offset+26),extraLength=buffer.readUInt16LE(offset+28);
    const nameStart=offset+30,dataStart=nameStart+nameLength+extraLength;
    assert.ok(dataStart+size<=centralStart,'local data bounds');
    const name=buffer.subarray(nameStart,nameStart+nameLength).toString('utf8');
    assert.ok(!entries.has(name),'duplicate ZIP entry');
    const packed=buffer.subarray(dataStart,dataStart+size);
    const data=expectedMethod===8?inflateRawSync(packed):packed;
    assert.equal(data.length,rawSize,'decompressed size');
    assert.equal(referenceCrc32(data),crc,'local data CRC32');
    entries.set(name,data.toString('utf8'));
    locals.set(name,{offset,crc,size,rawSize});
    offset=dataStart+size;
  }
  assert.equal(offset,centralStart,'local records fill expected region');
  assert.equal(entries.size,count,'local entry count');
  const seen=new Set();
  for(let i=0;i<count;i++){
    assert.ok(offset+46<=end,'central header bounds');
    assert.equal(buffer.readUInt32LE(offset),0x02014b50,'central signature');
    assert.equal(buffer.readUInt16LE(offset+8),0x0800,'central flags');
    assert.equal(buffer.readUInt16LE(offset+10),expectedMethod,'central compression method');
    const nameLength=buffer.readUInt16LE(offset+28),extraLength=buffer.readUInt16LE(offset+30),commentLength=buffer.readUInt16LE(offset+32);
    const next=offset+46+nameLength+extraLength+commentLength;
    assert.ok(next<=end,'central record bounds');
    const name=buffer.subarray(offset+46,offset+46+nameLength).toString('utf8');
    assert.ok(locals.has(name)&&!seen.has(name),'central entry must match unique local entry');
    seen.add(name);
    const local=locals.get(name);
    assert.equal(buffer.readUInt32LE(offset+16),local.crc,'central CRC32');
    assert.equal(buffer.readUInt32LE(offset+20),local.size,'central compressed size');
    assert.equal(buffer.readUInt32LE(offset+24),local.rawSize,'central uncompressed size');
    assert.equal(buffer.readUInt32LE(offset+42),local.offset,'central local-header offset');
    offset=next;
  }
  assert.equal(offset,end,'central records fill expected region');
  return entries;
}

test('ZIP validator rejects corrupted payload and central directory offsets', async () => {
  assert.equal(referenceCrc32(Buffer.from('123456789')),0xcbf43926);
  api.setPoints(samplePoints);
  element('takeoffEllipsoidHeight').value='100';
  element('rthHeight').value='60';
  element('takeoffSafetyHeight').value='20';
  element('routeMode').value='straight';
  const source=Buffer.from(await api.buildDjiKmz(enterpriseProfile).arrayBuffer());
  await readStoredZip(new Blob([source]));
  const corrupt=Buffer.from(source);
  const firstData=30+corrupt.readUInt16LE(26)+corrupt.readUInt16LE(28);
  corrupt[firstData]^=1;
  await assert.rejects(readStoredZip(new Blob([corrupt])),/local data CRC32/);
  const badOffset=Buffer.from(source);
  const central=badOffset.readUInt32LE(badOffset.length-22+16);
  badOffset.writeUInt32LE(1,central+42);
  await assert.rejects(readStoredZip(new Blob([badOffset])),/central local-header offset/);
});

test('DJI Fly raw DEFLATE archive passes independent decompression and CRC checks', async () => {
  api.setPoints(samplePoints);
  element('takeoffEllipsoidHeight').value='100';
  element('rthHeight').value='60';
  element('takeoffSafetyHeight').value='20';
  element('routeMode').value='straight';
  const profile={id:'air-3',system:'dji-fly',droneEnumValue:68,droneSubEnumValue:0,kmzTemplateVerified:false};
  const store=api.buildDjiKmz(profile);
  const compressed=await api.buildDjiKmz(profile,api.zipDeflate);
  const entries=await readStoredZip(compressed,8);
  const original=await readStoredZip(store);
  assert.deepEqual([...entries.keys()].sort(),['wpmz/template.kml','wpmz/waylines.wpml']);
  assert.equal(entries.get('wpmz/waylines.wpml'),original.get('wpmz/waylines.wpml'));
  checkXmlBalance(entries.get('wpmz/template.kml'));
  checkXmlBalance(entries.get('wpmz/waylines.wpml'));
  assert.ok(compressed.size<store.size,'DEFLATE reduces this XML fixture size');
  assert.equal(profile.kmzTemplateVerified,false);
});

test('DJI Fly candidate uses metadata-only template and retains route in waylines', async () => {
  api.setPoints(samplePoints);
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  element('routeMode').value = 'straight';
  const profile = {id:'air-3',system:'dji-fly',droneEnumValue:68,droneSubEnumValue:0,kmzTemplateVerified:false};
  const entries = await readStoredZip(api.buildDjiKmz(profile));
  assert.equal(entries.size, 2);
  const template = entries.get('wpmz/template.kml');
  const waylines = entries.get('wpmz/waylines.wpml');
  checkXmlBalance(template);
  checkXmlBalance(waylines);
  assert.ok(template.includes('http://www.uav.com/wpmz/1.0.2'));
  assert.ok(template.includes('<wpml:missionConfig>'));
  assert.ok(!template.includes('<Folder>'));
  assert.ok(!template.includes('<Placemark>'));
  assert.equal((waylines.match(/<Placemark>/g)||[]).length, 2);
  assert.ok(waylines.includes('<wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>'));
  assert.ok(waylines.includes('<wpml:globalRTHHeight>60.0</wpml:globalRTHHeight>'));
  assert.equal(profile.kmzTemplateVerified, false);
});

test('DJI Pilot 2 WPML KMZ includes required mission, height and per-waypoint fields', async () => {
  api.setPoints(samplePoints);
  element('takeoffEllipsoidHeight').value = '100.0';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  const blob = api.buildDjiKmz(enterpriseProfile);
  const entries = await readStoredZip(blob);
  assert.deepEqual([...entries.keys()].sort(), ['wpmz/template.kml', 'wpmz/waylines.wpml']);

  const template = entries.get('wpmz/template.kml');
  const waylines = entries.get('wpmz/waylines.wpml');
  for (const required of [
    '<wpml:globalRTHHeight>60.0</wpml:globalRTHHeight>',
    '<wpml:globalHeight>50.00</wpml:globalHeight>',
    '<wpml:ellipsoidHeight>150.00</wpml:ellipsoidHeight>',
    '<wpml:ellipsoidHeight>160.00</wpml:ellipsoidHeight>',
    '<wpml:height>50.00</wpml:height>',
    '<wpml:waypointSpeed>5.0</wpml:waypointSpeed>',
    '<wpml:waypointSpeed>7.0</wpml:waypointSpeed>',
    '<wpml:payloadEnumValue>67</wpml:payloadEnumValue>',
    '<wpml:payloadParam><wpml:payloadPositionIndex>0</wpml:payloadPositionIndex><wpml:imageFormat>wide,ir</wpml:imageFormat></wpml:payloadParam>',
    '<wpml:payloadLensIndex>wide,ir</wpml:payloadLensIndex>',
    '<wpml:useGlobalPayloadLensIndex>0</wpml:useGlobalPayloadLensIndex>'
  ]) assert.ok(template.includes(required), 'template.kml missing ' + required);
  for (const required of [
    '<wpml:globalRTHHeight>60.0</wpml:globalRTHHeight>',
    '<wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>',
    '<wpml:executeHeight>50.00</wpml:executeHeight>',
    '<wpml:executeHeight>60.00</wpml:executeHeight>',
    '<wpml:waypointSpeed>7.0</wpml:waypointSpeed>'
  ]) assert.ok(waylines.includes(required), 'waylines.wpml missing ' + required);
  checkXmlBalance(template);
  checkXmlBalance(waylines);
});

test('DJI WPML generation blocks missing or out-of-range ellipsoid reference', () => {
  api.setPoints(samplePoints);
  element('takeoffEllipsoidHeight').value = '';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  assert.throws(() => api.buildDjiKmz(enterpriseProfile), /타원체고/);
  element('takeoffEllipsoidHeight').value = '120';
  element('rthHeight').value = '1';
  assert.throws(() => api.buildDjiKmz(enterpriseProfile), /RTH 고도/);
});

test('DJI Pilot 2 generation blocks profiles without confirmed aircraft and payload enums', () => {
  api.setPoints(samplePoints);
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  assert.throws(() => api.buildDjiKmz({ ...enterpriseProfile, status: 'wpml-model-enum-needed' }), /enum이 공식 확인/);
});

test('DJI Pilot 2 generation blocks models whose enum is documented but adapter support is pending', () => {
  api.setPoints(samplePoints.map(point => ({ ...point, cameraAction: 'none' })));
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  assert.throws(() => api.buildDjiKmz({
    ...enterpriseProfile,
    status: 'wpml-enum-documented-adapter-pending'
  }), /enum이 공식 확인/);
});

test('DJI Pilot 2 generation blocks waypoint speed above the conservative WPML cap', () => {
  api.setPoints(samplePoints.map((point, index) => ({ ...point, speedMps: index ? 16 : 5 })));
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  assert.throws(() => api.buildDjiKmz(enterpriseProfile), /15 m\/s 이하/);
});

test('M300/M350 payload selection resolves the camera enum and gimbal position', async () => {
  api.setProfiles([{
    id: 'm300-pilot2',
    system: 'dji-pilot2',
    status: 'wpml-enum-confirmed-payload-needed',
    droneEnumValue: 60,
    droneSubEnumValue: 0,
    payloadRequired: true,
    payloadPositionSelectable: true,
    payloadOptions: [
      { id: 'h20t', label: 'Zenmuse H20T', payloadEnumValue: 43, payloadPositionIndex: 0, payloadLensIndex: 'wide,ir' }
    ]
  }]);
  element('platform').value = 'dji-pilot2';
  element('aircraft').value = 'm300-pilot2';
  element('payloadProfile').value = 'h20t';
  element('payloadPositionIndex').value = '1';
  const selected = api.getProfile();
  assert.equal(selected.id, 'm300-pilot2');
  assert.equal(selected.payloadEnumValue, 43);
  assert.equal(selected.payloadPositionIndex, 1);
  assert.equal(selected.payloadRequired, false);

  api.setPoints(samplePoints.map(point => ({ ...point, cameraAction: 'none' })));
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  const entries = await readStoredZip(api.buildDjiKmz(selected));
  const template = entries.get('wpmz/template.kml');
  assert.ok(template.includes('<wpml:droneEnumValue>60</wpml:droneEnumValue>'));
  assert.ok(template.includes('<wpml:payloadEnumValue>43</wpml:payloadEnumValue>'));
  assert.ok(template.includes('<wpml:payloadPositionIndex>1</wpml:payloadPositionIndex>'));
});

test('DJI WPML curve mode emits pass-through curvature fields', async () => {
  api.setPoints(samplePoints.map(point => ({ ...point, cameraAction: 'none' })));
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  element('routeMode').value = 'curve';
  const entries = await readStoredZip(api.buildDjiKmz(enterpriseProfile));
  const template = entries.get('wpmz/template.kml');
  const waylines = entries.get('wpmz/waylines.wpml');
  assert.ok(template.includes('<wpml:globalWaypointTurnMode>toPointAndPassWithContinuityCurvature</wpml:globalWaypointTurnMode>'));
  assert.ok(template.includes('<wpml:globalUseStraightLine>0</wpml:globalUseStraightLine>'));
  assert.ok(waylines.includes('<wpml:waypointTurnMode>toPointAndPassWithContinuityCurvature</wpml:waypointTurnMode>'));
  assert.ok(waylines.includes('<wpml:useStraightLine>0</wpml:useStraightLine>'));
});

test('ArduPilot Copter curve mode uses NAV_SPLINE_WAYPOINT while PX4 remains separate', () => {
  api.setProfiles([{ id: 'arducopter', system: 'qgc-ardupilot' }]);
  element('platform').value = 'qgc-ardupilot';
  element('aircraft').value = 'arducopter';
  element('routeMode').value = 'curve';
  api.setPoints(samplePoints);
  element('mpHomeAmsl').value='';
  assert.throws(()=>api.qgcPlan(),/HOME AMSL/);
  element('mpHomeAmsl').value='9001';
  assert.throws(()=>api.qgcPlan(),/HOME AMSL/);
  element('mpHomeAmsl').value='-12.5';
  assert.equal(api.qgcPlan().mission.plannedHomePosition[2],-12.5);
  element('mpHomeAmsl').value='123.4';
  const plan = api.qgcPlan();
  assert.equal(plan.mission.plannedHomePosition[2],123.4);
  assert.equal(plan.mission.items.find(item=>item.command===22).params[6],50);
  assert.ok(plan.mission.items.some(item => item.command === 82), 'ArduPilot Copter curve route should use spline waypoint command');
  api.setProfiles([{ id: 'px4', system: 'qgc-px4' }]);
  element('platform').value = 'qgc-px4';
  element('aircraft').value = 'px4';
  assert.throws(()=>api.qgcPlan(),/PX4 촬영/);
  api.setPoints(samplePoints.map(p=>({...p,cameraAction:'none'})));
  assert.throws(()=>api.qgcPlan(),/PX4 곡선/);
  element('routeMode').value='straight';
  assert.ok(api.qgcPlan().mission.items.every(item=>item.command!==82));
});

test('curved map preview interpolates intermediate points and preserves endpoints', () => {
  api.setPoints([
    { ...samplePoints[0], lat: 37.0, lon: 127.0 },
    { ...samplePoints[1], lat: 37.001, lon: 127.002 },
    { ...samplePoints[1], id: 'wp-3', lat: 37.002, lon: 127.0 }
  ]);
  element('routeMode').value = 'curve';
  const preview = api.routePreviewPoints();
  assert.ok(preview.length > 3);
  assert.equal(preview[0][0], 37.0);
  assert.equal(preview[0][1], 127.0);
  assert.equal(preview.at(-1)[0], 37.002);
  assert.equal(preview.at(-1)[1], 127.0);
});

test('ArduPilot Copter QGC plan adds a one-shot camera trigger after the selected waypoint', () => {
  api.setProfiles([{ id: 'arducopter', system: 'qgc-ardupilot' }]);
  element('platform').value = 'qgc-ardupilot';
  element('aircraft').value = 'arducopter';
  element('routeMode').value = 'straight';
  api.setPoints(samplePoints.map((point, index) => ({ ...point, cameraAction: index ? 'takePhoto' : 'none' })));
  const plan = api.qgcPlan();
  const waypointIndex = plan.mission.items.findIndex(item => item.command === 16);
  const cameraIndex = plan.mission.items.findIndex(item => item.command === 203);
  assert.ok(cameraIndex > waypointIndex, 'camera command must follow the waypoint it belongs to');
  assert.equal(plan.mission.items[cameraIndex].frame, 2);
  assert.equal(plan.mission.items[cameraIndex].params[0], 1);
  assert.equal(plan.mission.items[cameraIndex].params[4], 1);
});

const mappingArea40m = [
  [37.0, 127.0],
  [37.0, 127.00045],
  [37.00036, 127.00045],
  [37.00036, 127.0]
];
const mappingConfig = {
  altitudeM: 50,
  speedMps: 2,
  footprintWidthM: 20,
  footprintLengthM: 20,
  sideOverlapPct: 80,
  frontOverlapPct: 70,
  windFromDeg: 0,
  windSpeedMps: 0,
  orientation: 'auto',
  batteryEnduranceMin: 30,
  batteryLimitPct: 60
};

test('camera FOV footprint calculator scales with AGL altitude', () => {
  const footprint = api.calculateFootprintFromFov(50, 80, 60);
  assert.ok(Math.abs(footprint.widthM - 83.909) < 0.02);
  assert.ok(Math.abs(footprint.lengthM - 57.735) < 0.02);
  const double = api.calculateFootprintFromFov(100, 80, 60);
  assert.ok(Math.abs(double.widthM - footprint.widthM * 2) < 0.001);
  assert.ok(Math.abs(double.lengthM - footprint.lengthM * 2) < 0.001);
  assert.throws(() => api.calculateFootprintFromFov(50, 180, 60), /화각/);
});

test('area mapping recalculates footprint from AGL and FOV before overlap spacing', () => {
  const result = api.buildMappingPlan(mappingArea40m, {
    ...mappingConfig,
    footprintSource: 'fov',
    aglAltitudeM: 50,
    fovHorizontalDeg: 80,
    fovVerticalDeg: 60
  }, { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' });
  const expected = api.calculateFootprintFromFov(50, 80, 60);
  assert.ok(Math.abs(result.config.footprintWidthM - expected.widthM) < 0.001);
  assert.ok(Math.abs(result.config.footprintLengthM - expected.lengthM) < 0.001);
  assert.ok(result.summary.actualSideOverlapPct >= 80 - 0.01);
  assert.ok(result.summary.actualFrontOverlapPct >= 70 - 0.01);
});

test('area mapping builds overlap-controlled serpentine waypoints with 60 percent battery budget', () => {
  const result = api.buildMappingPlan(mappingArea40m, mappingConfig, { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' });
  assert.ok(result.summary.laneCount >= 8);
  assert.ok(result.points.length > 2 && result.points.length <= 200);
  assert.equal(result.points[0].type, 'TAKEOFF');
  assert.equal(result.points[0].cameraAction, 'none');
  assert.equal(result.points.at(-1).type, 'WAYPOINT');
  assert.ok(result.points.every(point => point.altitudeM === 50 && point.speedMps === 2));
  assert.ok(result.summary.actualSideOverlapPct >= 80 - 0.01);
  assert.ok(result.summary.actualFrontOverlapPct >= 70 - 0.01);
  assert.equal(result.summary.batteryStatus, 'within-limit');
  assert.equal(result.summary.batteryLimitPct, 60);
  assert.ok(result.summary.totalDistanceM > result.summary.routeDistanceM);
});

test('generated area mapping route exports to QGC with per-waypoint camera triggers', () => {
  const profile = { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' };
  const result = api.buildMappingPlan(mappingArea40m, mappingConfig, profile);
  api.setProfiles([profile]);
  element('platform').value = profile.system;
  element('aircraft').value = profile.id;
  element('routeMode').value = 'straight';
  api.setPoints(result.points);
  const plan = api.qgcPlan();
  const navItems = plan.mission.items.filter(item => item.command === 16 || item.command === 22);
  const cameraItems = plan.mission.items.filter(item => item.command === 203);
  assert.equal(navItems.length, result.points.length);
  assert.equal(cameraItems.length, result.summary.photoWaypointCount);
  assert.equal(plan.mission.firmwareType, 3);
});

test('generated Enterprise mapping route exports WPML photo actions at its generated photo waypoints', async () => {
  const result = api.buildMappingPlan(mappingArea40m, mappingConfig, { id: 'm3t-pilot2', system: 'dji-pilot2' });
  api.setPoints(result.points);
  element('takeoffEllipsoidHeight').value = '100';
  element('rthHeight').value = '60';
  element('takeoffSafetyHeight').value = '20';
  element('routeMode').value = 'straight';
  const entries = await readStoredZip(api.buildDjiKmz(enterpriseProfile));
  const waylines = entries.get('wpmz/waylines.wpml');
  const photoActions = (waylines.match(/<wpml:actionActuatorFunc>takePhoto<\/wpml:actionActuatorFunc>/g) || []).length;
  assert.equal(photoActions, result.summary.photoWaypointCount);
  assert.ok(waylines.includes('<wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>'));
});

test('Air 3 mapping is waypoint-only and uses two-second photo spacing', () => {
  const result = api.buildMappingPlan(mappingArea40m, mappingConfig, { id: 'air-3', system: 'dji-fly' });
  assert.equal(result.summary.mode, 'air3-waypoint-only');
  assert.equal(result.summary.photoIntervalSec, 2);
  assert.ok(result.summary.photoWaypointCount > 0);
  assert.ok(result.summary.actualFrontOverlapPct >= 70);
  assert.ok(result.summary.warnings.some(message => message.includes('네이티브 격자')));
});

test('Air 3 two-second photo interval refuses a speed that cannot meet requested front overlap', () => {
  assert.throws(
    () => api.buildMappingPlan(mappingArea40m, { ...mappingConfig, speedMps: 5 }, { id: 'air-3', system: 'dji-fly' }),
    /종중복률 70%/
  );
});

test('wind-aligned mapping uses wind direction and estimates headwind and tailwind', () => {
  const result = api.buildMappingPlan(
    mappingArea40m,
    { ...mappingConfig, orientation: 'wind', windFromDeg: 90, windSpeedMps: 1 },
    { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' }
  );
  assert.equal(Math.round(result.summary.orientationBearingDeg), 270);
  assert.ok(result.summary.estimatedFlightMinutes > 0);
});

test('mapping route marks battery usage above 60 percent as over-limit', () => {
  const result = api.buildMappingPlan(
    mappingArea40m,
    { ...mappingConfig, batteryEnduranceMin: 1 },
    { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' }
  );
  assert.equal(result.summary.batteryStatus, 'over-limit');
  assert.ok(result.summary.warnings.some(message => message.includes('60%')));
});

test('mapping route rejects self-intersecting area polygons', () => {
  const bowTie = [
    [37.0, 127.0],
    [37.00036, 127.00045],
    [37.0, 127.00045],
    [37.00036, 127.0]
  ];
  assert.throws(() => api.buildMappingPlan(bowTie, mappingConfig, { id: 'qgc-ardupilot-copter' }), /서로 교차/);
});

test('mapping route enforces the 200 waypoint ceiling', () => {
  const largeArea = [
    [37.0, 127.0],
    [37.0, 127.00113],
    [37.0009, 127.00113],
    [37.0009, 127.0]
  ];
  assert.throws(
    () => api.buildMappingPlan(largeArea, {
      ...mappingConfig,
      footprintWidthM: 5,
      footprintLengthM: 5,
      sideOverlapPct: 80,
      frontOverlapPct: 70
    }, { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' }),
    /200개를 초과/
  );
});

test('concave mapping polygon connectors remain inside the specified boundary', () => {
  const lat0 = 37, lon0 = 127, metersPerLat = 111320, metersPerLon = 111320 * Math.cos(lat0 * Math.PI / 180);
  const toLL = (x, y) => [lat0 + y / metersPerLat, lon0 + x / metersPerLon];
  const concave = [[0,0],[50,0],[50,20],[20,20],[20,50],[0,50]].map(point => toLL(point[0], point[1]));
  const result = api.buildMappingPlan(concave, {
    ...mappingConfig,
    footprintWidthM: 12,
    footprintLengthM: 12,
    sideOverlapPct: 50,
    frontOverlapPct: 50
  }, { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' });
  const local = api.localMappingArea(concave);
  function localPoint(point) {
    const rad = Math.PI / 180, R = 6371000;
    return {
      x: (point.lon - local.refLon) * rad * R * local.cosLat,
      y: (point.lat - local.refLat) * rad * R
    };
  }
  for (const point of result.points) assert.ok(api.pointInPolygon(localPoint(point), local.polygon));
  for (let i = 1; i < result.points.length; i++) {
    const a = localPoint(result.points[i - 1]), b = localPoint(result.points[i]);
    for (let step = 1; step < 10; step++) {
      const t = step / 10;
      assert.ok(api.pointInPolygon({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, local.polygon));
    }
  }
});

test('mission project preserves and restores mapping polygon, AGL, FOV and plan metadata', () => {
  const profile = { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot', app: 'QGroundControl' };
  const result = api.buildMappingPlan(mappingArea40m, {
    ...mappingConfig,
    footprintSource: 'fov',
    aglAltitudeM: 65,
    fovHorizontalDeg: 80,
    fovVerticalDeg: 60
  }, profile);
  api.setProfiles([profile]);
  element('platform').value = 'qgc-ardupilot';
  element('platform').value = profile.system;
  element('aircraft').value = profile.id;
  element('missionName').value = 'Forest mapping persistence test';
  api.setPoints(result.points);
  api.restoreMappingProject({
    area: mappingArea40m,
    config: result.config,
    plan: { config: result.config, profileId: result.profileId, summary: result.summary, stale: false }
  });
  const mission = api.currentMission();
  assert.equal(mission.mapping.area.length, 4);
  assert.equal(mission.mapping.config.footprintSource, 'fov');
  assert.equal(mission.mapping.config.aglAltitudeM, 65);
  assert.equal(mission.mapping.plan.profileId, profile.id);
  assert.equal(mission.mapping.plan.stale, true, 'imported validation results must not authorize export');
  assert.equal(api.mappingExportReady(), false);
  assert.equal(mission.waypoints.length, result.points.length);

  api.restoreMappingProject(null);
  assert.equal(api.getMappingArea().length, 0);
  api.restoreMappingProject(mission.mapping);
  const restored = api.readMappingConfig();
  assert.equal(api.getMappingArea().length, 4);
  assert.equal(api.getMappingArea()[0][0], mappingArea40m[0][0]);
  assert.equal(api.getMappingArea()[0][1], mappingArea40m[0][1]);
  assert.equal(restored.footprintSource, 'fov');
  assert.equal(restored.aglAltitudeM, 65);
  assert.equal(restored.fovHorizontalDeg, 80);
});

test('mapping export remains locked until battery budget and current route are verified', () => {
  const profile = { id: 'qgc-ardupilot-copter', system: 'qgc-ardupilot' };
  api.setProfiles([profile]);
  element('platform').value = profile.system;
  element('aircraft').value = profile.id;
  element('routeMode').value = 'straight';
  api.setMappingPlan({ profileId: profile.id, stale: false, summary: { batteryStatus: 'unverified' } });
  assert.equal(api.mappingExportReady(), false);
  api.setMappingPlan({ profileId: profile.id, stale: false, summary: { batteryStatus: 'over-limit' } });
  assert.equal(api.mappingExportReady(), false);
  api.setMappingPlan({ profileId: profile.id, stale: true, summary: { batteryStatus: 'within-limit' } });
  assert.equal(api.mappingExportReady(), false);
  api.setMappingPlan({ profileId: profile.id, stale: false, summary: { batteryStatus: 'within-limit' } });
  assert.equal(api.mappingExportReady(), true);
  element('routeMode').value = 'curve';
  assert.equal(api.mappingExportReady(), false, 'curve mode invalidates straight-route validation');
  element('routeMode').value = 'straight';
  api.setProfiles([{ id: 'px4', system: 'qgc-px4' }]);
  element('platform').value = 'qgc-px4';
  element('aircraft').value = 'px4';
  assert.equal(api.mappingExportReady(), false);
  api.setMappingPlan(null);
});

test('QGroundControl plan preserves firmware selection and waypoint speed changes', () => {
  api.setProfiles([{ id: 'px4', system: 'qgc-px4' }]);
  element('platform').value = 'qgc-px4';
  element('aircraft').value = 'px4';
  element('routeMode').value='straight';
  api.setPoints(samplePoints.map(p=>({...p,cameraAction:'none'})));
  const plan = api.qgcPlan();
  assert.equal(plan.mission.firmwareType, 12);
  assert.ok(plan.mission.items.some(item => item.command === 22), 'takeoff command should be present');
  assert.ok(plan.mission.items.some(item => item.command === 178 && item.params[1] === 7), 'per-waypoint speed change should be present');
});


const flySurveyProfile = {id:'air-3',system:'dji-fly',droneEnumValue:68,droneSubEnumValue:0,kmzTemplateVerified:false};
function setupFlySurvey(points) {
  api.setPoints(points);
  api.setMappingPlan({profileId:'air-3',stale:false,summary:{mode:'air3-waypoint-only',batteryStatus:'within-limit'}});
  element('takeoffEllipsoidHeight').value='100';
  element('rthHeight').value='60';
  element('takeoffSafetyHeight').value='20';
  element('routeMode').value='straight';
}
function actionSignature(xml) {
  return [...xml.matchAll(/<wpml:action>([\s\S]*?)<\/wpml:action>/g)].map(match=>{
    const body=match[1];
    return [Number(body.match(/<wpml:actionId>(\d+)<\/wpml:actionId>/)[1]),body.match(/<wpml:actionActuatorFunc>([^<]+)<\/wpml:actionActuatorFunc>/)[1]];
  });
}
test('Air 3 reference-style all-photo candidate has exact action ids, group spans and nadir fields',async()=>{
  const points=Array.from({length:3},(_,i)=>({...samplePoints[1],id:'ref-'+i,lat:37+i*0.00001,cameraAction:'takePhoto',holdSeconds:1}));
  setupFlySurvey(points);
  try {
    const entries=await readStoredZip(await api.buildDjiKmz(flySurveyProfile,api.zipDeflate),8);
    const xml=entries.get('wpmz/waylines.wpml');
    checkXmlBalance(xml);
    assert.deepEqual(actionSignature(xml),[[1,'takePhoto'],[2,'gimbalRotate'],[3,'hover'],[5,'gimbalEvenlyRotate'],[4,'takePhoto'],[6,'hover'],[8,'gimbalEvenlyRotate'],[7,'takePhoto'],[9,'hover']]);
    const groups=[...xml.matchAll(/<wpml:actionGroup>([\s\S]*?)<\/wpml:actionGroup>/g)].map(m=>m[1]);
    assert.equal(groups.length,5);
    for(const [j,[id,start,end]] of [[1,0,0],[2,0,1],[1,1,1],[2,1,2],[1,2,2]].entries()){
      assert.ok(groups[j].includes('<wpml:actionGroupId>'+id+'</wpml:actionGroupId>'));
      assert.ok(groups[j].includes('<wpml:actionGroupStartIndex>'+start+'</wpml:actionGroupStartIndex>'));
      assert.ok(groups[j].includes('<wpml:actionGroupEndIndex>'+end+'</wpml:actionGroupEndIndex>'));
      assert.ok(groups[j].includes('<wpml:actionGroupMode>parallel</wpml:actionGroupMode>'));
      assert.ok(groups[j].includes('<wpml:actionTriggerType>reachPoint</wpml:actionTriggerType>'));
    }
    assert.equal((xml.match(/<wpml:gimbalPitchRotateAngle>-90<\/wpml:gimbalPitchRotateAngle>/g)||[]).length,3);
    assert.equal((xml.match(/<wpml:hoverTime>1<\/wpml:hoverTime>/g)||[]).length,3);
    assert.ok(!xml.includes('fileSuffix'));
    assert.equal((xml.match(/<wpml:useGlobalPayloadLensIndex>0<\/wpml:useGlobalPayloadLensIndex>/g)||[]).length,3);
  } finally {api.setMappingPlan(null);}
});
test('Air 3 survey preserves nonphoto transit points and omits outgoing gimbal command at last point',async()=>{
  setupFlySurvey([{...samplePoints[0]}, {...samplePoints[1],holdSeconds:1}, {...samplePoints[1],id:'transit',cameraAction:'none',holdSeconds:0}]);
  try{
    const xml=(await readStoredZip(api.buildDjiKmz(flySurveyProfile))).get('wpmz/waylines.wpml');
    const placemarks=[...xml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)].map(m=>m[1]);
    assert.deepEqual(actionSignature(placemarks[0]),[[2,'gimbalRotate'],[5,'gimbalEvenlyRotate']]);
    assert.deepEqual(actionSignature(placemarks[1]),[[4,'takePhoto'],[6,'hover'],[8,'gimbalEvenlyRotate']]);
    assert.deepEqual(actionSignature(placemarks[2]),[]);
  } finally {api.setMappingPlan(null);}
});
test('Air 3 survey rejects mismatched enum, stale zero-dwell plan and curved export',()=>{
  setupFlySurvey([samplePoints[0],{...samplePoints[1],holdSeconds:1}]);
  try{
    assert.throws(()=>api.buildDjiKmz({...flySurveyProfile,droneEnumValue:99}),/68\/0/);
    element('routeMode').value='curve';
    assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/직선/);
    element('routeMode').value='straight';
    api.setPoints([samplePoints[0],{...samplePoints[1],holdSeconds:0}]);
    assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/1초 정지/);
  } finally {api.setMappingPlan(null);}
});
test('Air 3 mapping budget includes every actual one-second photo dwell',()=>{
  const result=api.buildMappingPlan(mappingArea40m,mappingConfig,flySurveyProfile);
  const photos=result.points.filter(p=>p.cameraAction==='takePhoto');
  assert.equal(photos.length,result.summary.photoWaypointCount);
  assert.ok(photos.every(p=>p.holdSeconds===1));
  assert.ok(result.points.filter(p=>p.cameraAction!=='takePhoto').every(p=>p.holdSeconds===0));
  assert.equal(result.summary.photoDwellSeconds,photos.length);
  const noWindTravel=result.summary.totalDistanceM/mappingConfig.speedMps;
  assert.ok(Math.abs(result.summary.estimatedFlightMinutes*60-noWindTravel-photos.length)<0.001);
  const justBelow=(noWindTravel+photos.length/2)/60/0.6;
  const tight=api.buildMappingPlan(mappingArea40m,{...mappingConfig,batteryEnduranceMin:justBelow},flySurveyProfile);
  assert.equal(tight.summary.batteryStatus,'over-limit');
});
test('manual Fly and other aircraft do not silently acquire Air 3 nadir survey actions',async()=>{
  api.setMappingPlan(null);
  api.setPoints(samplePoints);
  element('routeMode').value='straight';
  const manual=(await readStoredZip(api.buildDjiKmz(flySurveyProfile))).get('wpmz/waylines.wpml');
  assert.ok(!manual.includes('gimbalEvenlyRotate'));
  assert.ok(manual.includes('<wpml:actionGroupMode>sequence</wpml:actionGroupMode>'));
  const other=(await readStoredZip(api.buildDjiKmz({...flySurveyProfile,id:'mini-other',droneEnumValue:99}))).get('wpmz/waylines.wpml');
  assert.ok(!other.includes('gimbalEvenlyRotate'));
  const enterprise=(await readStoredZip(api.buildDjiKmz(enterpriseProfile))).get('wpmz/waylines.wpml');
  assert.ok(!enterprise.includes('gimbalEvenlyRotate'));
});


const {spawnSync} = require('node:child_process');
const os = require('node:os');
function fullPhotoFixture(count) {
  return Array.from({length:count},(_,i)=>({...samplePoints[1],id:'scale-'+i,lat:37+(i%20)*0.00003,lon:127+Math.floor(i/20)*0.00004,cameraAction:'takePhoto',holdSeconds:1}));
}
async function runIndependentFlyAudit(blob,expectedCount,shouldPass=true) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tsd-fly-audit-'));
  try {
    const filename=path.join(temp,'candidate.kmz');
    fs.writeFileSync(filename,Buffer.from(await blob.arrayBuffer()));
    const result=spawnSync(process.env.PYTHON || 'python',['-B',path.join(__dirname,'audit-dji-fly-reference.py'),'--straight-candidate',filename],{encoding:'utf8',timeout:20000});
    assert.ifError(result.error);
    assert.equal(result.status,shouldPass?0:1,result.stdout+'\n'+result.stderr);
    assert.ok(result.stdout.includes(expectedCount+' waypoints;'),result.stdout);
    if(shouldPass)assert.ok(result.stdout.includes('0 mismatches'),result.stdout);
    else assert.match(result.stdout,/WP0: (action structure|straight-turn intent|invalid heading mode)/);
    console.log(result.stdout.trim());
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
}
for(const count of [134,150,200]){
  test('Air 3 '+count+'-point DEFLATE candidate passes independent Python XML action audit',async()=>{
    setupFlySurvey(fullPhotoFixture(count));
    try {
      const blob=await api.buildDjiKmz(flySurveyProfile,api.zipDeflate);
      const entries=await readStoredZip(blob,8);
      const xml=entries.get('wpmz/waylines.wpml');
      const actions=actionSignature(xml);
      assert.equal(actions.length,3*count);
      assert.equal(new Set(actions.map(a=>a[0])).size,3*count);
      assert.equal((xml.match(/<wpml:actionGroup>/g)||[]).length,2*count-1);
      await runIndependentFlyAudit(blob,count);
    } finally {api.setMappingPlan(null);}
  });
}
test('independent Python audit rejects incorrect pitch even when CRC and DEFLATE remain valid',async()=>{
  setupFlySurvey(fullPhotoFixture(134));
  try {
    const blob=await api.buildDjiKmz(flySurveyProfile,files=>api.zipDeflate(files.map(file=>file.name.endsWith('waylines.wpml')?{...file,data:file.data.replace('<wpml:gimbalPitchRotateAngle>-90</wpml:gimbalPitchRotateAngle>','<wpml:gimbalPitchRotateAngle>-80</wpml:gimbalPitchRotateAngle>')}:file)));
    await readStoredZip(blob,8);
    await runIndependentFlyAudit(blob,134,false);
  } finally {api.setMappingPlan(null);}
});
test('Air 3 KMZ generator rejects 201 points even if called directly',()=>{
  setupFlySurvey(fullPhotoFixture(201));
  try{assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/200개를 초과/);}
  finally{api.setMappingPlan(null);}
});
test('real mapping-engine output maintains its photo and transit actions through DEFLATE serialization',async()=>{
  const result=api.buildMappingPlan(mappingArea40m,mappingConfig,flySurveyProfile);
  setupFlySurvey(result.points);
  api.setMappingPlan({profileId:result.profileId,stale:false,summary:result.summary});
  try {
    const xml=(await readStoredZip(await api.buildDjiKmz(flySurveyProfile,api.zipDeflate),8)).get('wpmz/waylines.wpml');
    const placemarks=[...xml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)].map(m=>m[1]);
    assert.equal(placemarks.length,result.points.length);
    const all=actionSignature(xml);
    assert.equal(new Set(all.map(a=>a[0])).size,all.length);
    for(let i=0;i<placemarks.length;i++){
      const sig=actionSignature(placemarks[i]).map(a=>a[1]);
      const photo=result.points[i].cameraAction==='takePhoto';
      assert.equal(sig.includes('takePhoto'),photo);
      assert.equal(sig.includes('hover'),photo);
      assert.equal(sig.includes('gimbalRotate'),i===0);
      assert.equal(sig.includes('gimbalEvenlyRotate'),i<placemarks.length-1);
    }
    assert.equal(all.filter(a=>a[1]==='takePhoto').length,result.summary.photoWaypointCount);
    assert.equal(all.filter(a=>a[1]==='hover').length,result.summary.photoDwellSeconds);
    console.log('Mapping-engine DEFLATE output: '+placemarks.length+' waypoints, '+result.summary.photoWaypointCount+' photo points, '+all.length+' actions');
  } finally {api.setMappingPlan(null);}
});

test('Air 3 heading policy preserves automatic course and explicitly requested yaw, with straight turns',async()=>{
  const points=fullPhotoFixture(4).map((p,i)=>({...p,headingDeg:[null,270,180,-450][i]}));
  setupFlySurvey(points);
  try {
    const blob=await api.buildDjiKmz(flySurveyProfile,api.zipDeflate);
    const xml=(await readStoredZip(blob,8)).get('wpmz/waylines.wpml');
    const placemarks=[...xml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)].map(m=>m[1]);
    const fields=placemarks.map(p=>[...p.matchAll(/<wpml:(waypointHeadingMode|waypointHeadingAngle|waypointHeadingAngleEnable)>([^<]+)<\/wpml:\1>/g)].map(m=>m[2]));
    assert.deepEqual(fields,[['followWayline','0','0'],['smoothTransition','-90.0','1'],['smoothTransition','-180.0','1'],['smoothTransition','-90.0','1']]);
    await runIndependentFlyAudit(blob,4);
  } finally {api.setMappingPlan(null);}
});
test('Air 3 invalid numeric heading is blocked before writing XML',()=>{
  setupFlySurvey(fullPhotoFixture(2).map((p,i)=>({...p,headingDeg:i?NaN:null})));
  try{assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/기수 방향 각도/);}
  finally{api.setMappingPlan(null);}
});
test('independent audit detects curve substitution in a correctly compressed straight candidate',async()=>{
  setupFlySurvey(fullPhotoFixture(134));
  try {
    const blob=await api.buildDjiKmz(flySurveyProfile,files=>api.zipDeflate(files.map(file=>file.name.endsWith('waylines.wpml')?{...file,data:file.data.replace('<wpml:useStraightLine>1</wpml:useStraightLine>','<wpml:useStraightLine>0</wpml:useStraightLine>')}:file)));
    await readStoredZip(blob,8);
    await runIndependentFlyAudit(blob,134,false);
  } finally{api.setMappingPlan(null);}
});
test('new Fly survey heading metadata is absent from manual and Enterprise routes',async()=>{
  api.setMappingPlan(null);
  api.setPoints(samplePoints);
  element('routeMode').value='straight';
  for(const profile of [flySurveyProfile,enterpriseProfile]){
    const xml=(await readStoredZip(api.buildDjiKmz(profile))).get('wpmz/waylines.wpml');
    assert.ok(!xml.includes('waypointHeadingAngleEnable'));
    assert.ok(!xml.includes('waypointHeadingPoiIndex'));
    assert.ok(!xml.includes('<wpml:useStraightLine>1</wpml:useStraightLine>'));
  }
});


test('DJI Fly per-model evidence ledger covers every profile without claiming device validation',()=>{
  const root=path.join(__dirname,'..','mission-planner');
  const profiles=JSON.parse(fs.readFileSync(path.join(root,'aircraft-profiles.json'),'utf8')).aircraft.filter(p=>p.system==='dji-fly');
  const evidence=JSON.parse(fs.readFileSync(path.join(root,'dji-fly-compatibility-evidence.json'),'utf8'));
  assert.equal(evidence.schemaVersion,1);
  assert.equal(profiles.length,10);
  assert.equal(evidence.models.length,profiles.length);
  assert.equal(new Set(evidence.models.map(m=>m.id)).size,profiles.length);
  for(const profile of profiles){
    const row=evidence.models.find(m=>m.id===profile.id);
    assert.ok(row,profile.id);
    assert.deepEqual(row.configuredEnum,[profile.droneEnumValue,profile.droneSubEnumValue]);
    assert.equal(profile.kmzTemplateVerified,false);
    assert.equal(row.transferAuthorized,false);
    assert.equal(row.tsdNativeModelReference,'unverified');
    assert.equal(row.tsdControllerRecognition,'unverified');
    assert.equal(row.tsdFlight,'unverified');
    assert.equal(row.tsdCandidateSoftware,profile.id==='air-3'?'browser-and-artifact-verified':'not-individually-verified');
  }
  assert.equal(evidence.browserEvidence.artifactCases,6);
});

test('Fly evidence lookup is model-specific and rejects missing, duplicate, or mismatched enum rows',()=>{
  const evidence=JSON.parse(fs.readFileSync(path.join(__dirname,'..','mission-planner','dji-fly-compatibility-evidence.json'),'utf8'));
  const air={...flySurveyProfile};
  const mini={...air,id:'mini-5-pro'};
  try{
    api.setFlyEvidence(evidence);
    assert.equal(api.getFlyEvidence(air).id,'air-3');
    assert.equal(api.getFlyEvidence(mini).id,'mini-5-pro');
    assert.match(api.flyEvidenceMarkup(air),/브라우저·보관 파일 검증 완료/);
    assert.match(api.flyEvidenceMarkup(mini),/기종별 미검증/);
    assert.doesNotMatch(api.flyEvidenceMarkup(mini),/브라우저·보관 파일 검증 완료/);
    assert.equal(api.getFlyEvidence({...air,droneEnumValue:99}),null);
    api.setFlyEvidence({...evidence,models:[...evidence.models,evidence.models.find(m=>m.id==='air-3')]});
    assert.equal(api.getFlyEvidence(air),null);
    api.setFlyEvidence(null);
    assert.match(api.flyEvidenceMarkup(air),/검증 원장 미확인/);
  }finally{api.setFlyEvidence(null);}
});
test('all consumer transfer approvals fail closed on missing evidence or incomplete verification',()=>{
  const root=path.join(__dirname,'..','mission-planner');
  const evidence=JSON.parse(fs.readFileSync(path.join(root,'dji-fly-compatibility-evidence.json'),'utf8'));
  const profiles=JSON.parse(fs.readFileSync(path.join(root,'aircraft-profiles.json'),'utf8')).aircraft.filter(p=>p.system==='dji-fly');
  try{
    api.setFlyEvidence(evidence);
    for(const p of profiles){assert.equal(api.flyTransferAuthorized(p),false);assert.equal(api.flyTransferAuthorized({...p,kmzTemplateVerified:true}),false);}
    const p={...flySurveyProfile,kmzTemplateVerified:true};
    const row={...evidence.models.find(m=>m.id===p.id),transferAuthorized:true,tsdNativeModelReference:'verified',tsdControllerRecognition:'verified',tsdFlight:'verified'};
    for(const key of ['tsdNativeModelReference','tsdControllerRecognition','tsdFlight']){
      api.setFlyEvidence({schemaVersion:1,models:[{...row,[key]:'unverified'}]});
      assert.equal(api.flyTransferAuthorized(p),false);
    }
    api.setFlyEvidence({schemaVersion:1,models:[row]});
    assert.equal(api.flyTransferAuthorized({...p,kmzTemplateVerified:false}),false);
    assert.equal(api.flyTransferAuthorized({...p,droneEnumValue:99}),false);
    api.setFlyEvidence(null);
    assert.equal(api.flyTransferAuthorized(p),false);
  }finally{api.setFlyEvidence(null);}
});
test('KMZ builder rejects mismatched model, stale survey, and non-approved battery budget even on direct invocation',()=>{
  setupFlySurvey(fullPhotoFixture(4));
  try{
    for(const id of ['mini-5-pro','air-3s','mavic-3'])assert.throws(()=>api.buildDjiKmz({...flySurveyProfile,id}),/경로를 다시 생성/);
    api.setMappingPlan({profileId:'air-3',stale:true,summary:{mode:'air3-waypoint-only',batteryStatus:'within-limit'}});
    assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/경로를 다시 생성/);
    for(const batteryStatus of ['over-limit','unverified']){
      api.setMappingPlan({profileId:'air-3',stale:false,summary:{mode:'air3-waypoint-only',batteryStatus}});
      assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/경로를 다시 생성/);
    }
  }finally{api.setMappingPlan(null);}
});

test('embedded aircraft fallback matches the maintained source exactly',()=>{
  const match=html.match(/<script id="embeddedProfiles" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const source=JSON.parse(fs.readFileSync(path.join(__dirname,'..','mission-planner','aircraft-profiles.json'),'utf8'));
  assert.deepEqual(JSON.parse(match[1]),source);
});
test('mission family action menus do not mix DJI and MAVLink device actions',()=>{
  for(const system of ['dji-fly','dji-pilot2','dji-litchi']) {
    const options=api.allowedActions(system);
    assert.ok(options.includes('gimbalDraft')&&options.includes('recordDraft'));
    assert.ok(!options.includes('servoDraft')&&!options.includes('canDraft'));
  }
  assert.ok(api.allowedActions('qgc-ardupilot').includes('servoDraft'));
  assert.ok(api.allowedActions('qgc-ardupilot').includes('relayDraft'));
  assert.ok(api.allowedActions('qgc-px4').includes('actuatorDraft'));
  assert.ok(!api.allowedActions('qgc-px4').includes('servoDraft'));
});
test('rectangular survey boundary from diagonal endpoints',()=>{
  const corners=api.areaFromAnchors('grid',[[37,127],[37.001,127.002]]);
  assert.deepEqual(JSON.parse(JSON.stringify(corners)),[[37,127],[37,127.002],[37.001,127.002],[37.001,127]]);
});
test('circular survey boundary uses 48 equally spaced points and refuses degenerate radius',()=>{
  const center=[37,127],edge=[37.0005,127];
  const boundary=api.areaFromAnchors('circle',[center,edge]);
  assert.equal(boundary.length,48);
  assert.ok(boundary.every(p=>Math.abs(Math.hypot((p[0]-center[0])*111195,(p[1]-center[1])*111195*Math.cos(center[0]*Math.PI/180))-55.5975)<0.15));
  assert.equal(api.areaFromAnchors('circle',[center,center]).length,0);
  assert.equal(api.areaFromAnchors('circle',[[37,179.9999],[37.001,179.9999]]).length,0);
  assert.equal(api.areaFromAnchors('grid',[[37,127],[37,127.001]]).length,0);
  assert.equal(api.areaFromAnchors('grid',[[37,179.9],[37.01,-179.9]]).length,0);
  assert.equal(api.areaFromAnchors('grid',[[NaN,127],[37,127.001]]).length,0);
});
test('unverified device action cannot be silently omitted from exported DJI or MAVLink mission',()=>{
  api.setMappingPlan(null);
  try{
    api.setPoints(samplePoints.map((p,i)=>({...p,cameraAction:i?'servoDraft':'none'})));
    assert.throws(()=>api.buildDjiKmz(flySurveyProfile),/미검증 장치 동작/);
    assert.throws(()=>api.qgcPlan(),/미검증 장치 동작/);
  }finally{api.setPoints(samplePoints);}
});

test('Mission Planner WPL 110 preview preserves home, relative coordinates, speeds and camera command',()=>{
  const route=samplePoints.map(p=>({...p,headingDeg:null}));
  route.push({...route[1],id:'wp-3',type:'RTL',cameraAction:'none',holdSeconds:0});
  const rows=api.missionPlannerWpl(route,'123.4','straight').trim().split('\n');
  assert.equal(rows.shift(),'QGC WPL 110');
  const items=rows.map(row=>row.split('\t').map(Number));
  assert.ok(items.every((v,i)=>v.length===12&&v[0]===i&&v[1]===Number(i===0)&&v[11]===1&&v.every(Number.isFinite)));
  assert.deepEqual(items.map(v=>v[3]),[16,22,178,178,16,203,20]);
  assert.deepEqual(items[0],[0,1,0,16,0,0,0,0,route[0].lat,route[0].lon,123.4,1]);
  assert.deepEqual(items.map(v=>v[2]),[0,3,2,2,3,2,2]);
  assert.equal(items[1][10],50);
  assert.equal(items[2][5],5);
  assert.equal(items[3][5],7);
  assert.deepEqual(items[4].slice(4,11),[2,0,0,0,route[1].lat,route[1].lon,60]);
  assert.deepEqual(items[5].slice(4,11),[0,0,0,0,1,0,0]);
});
test('WPL rejects missing home, unsupported actions, curve, explicit yaw and invalid terminal order',()=>{
  const route=samplePoints.map(p=>({...p,headingDeg:null}));
  for(const altitude of ['', 'NaN', '-501','9001'])assert.throws(()=>api.missionPlannerWpl(route,altitude,'straight'),/HOME AMSL/);
  assert.throws(()=>api.missionPlannerWpl(route,'100','curve'),/직선/);
  assert.throws(()=>api.missionPlannerWpl(samplePoints,'100','straight'),/기수방향/);
  assert.throws(()=>api.missionPlannerWpl([{...route[0],type:'WAYPOINT'},route[1]],'100','straight'),/첫 지점/);
  assert.throws(()=>api.missionPlannerWpl([route[0],{...route[1],cameraAction:'servoDraft'}],'100','straight'),/미검증/);
  assert.throws(()=>api.missionPlannerWpl([route[0],{...route[1],type:'RTL'},route[1]],'100','straight'),/순서/);
  assert.throws(()=>api.missionPlannerWpl([route[0],{...route[1],type:'LAND',cameraAction:'none',holdSeconds:0}],'100','straight'),/착륙 지점 상대고도/);
});

test('device review retains design notes but cannot authorize device control or mission export',()=>{
  const route=[{cameraAction:'none'},{cameraAction:'servoDraft',actionDevice:'synthetic bench device',actionValue:'inspection note',actionReview:'bench-noted'},{cameraAction:'canDraft',actionReview:'verified'}];
  const report=api.deviceReviewRecord(route,'qgc-ardupilot','cuav','cuav-x7');
  assert.equal(report.documentType,'TSD_DEVICE_DESIGN_REVIEW');
  assert.equal(report.flightAuthorized,false);
  assert.equal(report.deviceWriteAuthorized,false);
  assert.equal(report.items.length,2);
  assert.equal(report.items[0].waypoint,2);
  assert.equal(report.items[0].userRecordedReview,'bench-noted');
  assert.equal(report.items[1].userRecordedReview,'pending');
  assert.ok(report.items.every(item=>item.missionExportAuthorized===false&&item.physicalOutputVerified===false&&item.firmwareVerified===false));
  assert.equal(api.deviceReviewRecord(route,'dji-fly','','').items[0].compatibleMenu,false);
});

test('project preflight rejects mismatched target, missing coordinates and unsupported commands before import',()=>{
  const catalog=[{id:'air-3',system:'dji-fly'},{id:'qgc-ardupilot-copter',system:'qgc-ardupilot'}];
  const project={schemaVersion:1,target:{system:'dji-fly',aircraftId:'air-3'},waypoints:samplePoints};
  assert.doesNotThrow(()=>api.validateProjectInput(project,catalog));
  for(const target of [
    {system:'dji-fly',aircraftId:'qgc-ardupilot-copter'},
    {system:'dji-fly',aircraftId:'unknown'},
    {...project.target,payloadOptionId:'h20t'},
    {...project.target,groundStation:'mp-ardupilot'},
    {...project.target,fcHardware:'pixhawk',fcModel:'cuav-x7'}
  ])assert.throws(()=>api.validateProjectInput({...project,target},catalog));
  for(const p of [{...samplePoints[0],lat:null},{...samplePoints[0],lon:''},{...samplePoints[0],altitudeM:NaN},{...samplePoints[0],cameraAction:'unknown'},{...samplePoints[0],type:'unknown'}])assert.throws(()=>api.validateProjectInput({...project,waypoints:[p]},catalog));
  assert.throws(()=>api.validateProjectInput({...project,waypoints:[samplePoints[0],samplePoints[0]]},catalog),/중복/);
  assert.throws(()=>api.validateProjectInput({...project,mapping:{area:[[37,127],[null,127]]}},catalog),/경계/);
});
test('missing mapping configuration resets previous battery endurance and footprint',()=>{
  element('mappingEndurance').value='45';
  element('mappingFootprintWidth').value='80';
  api.restoreMappingProject(null);
  assert.equal(element('mappingEndurance').value,'');
  assert.equal(element('mappingFootprintWidth').value,'');
  assert.equal(element('mappingAltitude').value,'50');
});

test('point design-only heading and ordered action records remain blocked by all mission generators',()=>{
  const route=samplePoints.map(p=>({...p,headingDeg:null}));
  const draft={...route[1],headingMode:'poiDraft',poi:{lat:37,lon:127},extraActions:['takePhoto','gimbalDraft']};
  assert.ok(api.hasPointDraft(draft));
  assert.ok(api.hasPointDraft({...route[1],headingMode:'fixed'}));
  assert.ok(!api.hasPointDraft({...route[1],headingMode:'auto',extraActions:[]}));
  api.setMappingPlan(null);
  api.setPoints([route[0],draft]);
  api.setProfiles([{id:'arducopter',system:'qgc-ardupilot'}]);
  element('platform').value='qgc-ardupilot';
  element('aircraft').value='arducopter';
  assert.throws(()=>api.qgcPlan(),/미검증/);
  assert.throws(()=>api.buildDjiKmz(enterpriseProfile),/미검증/);
  assert.throws(()=>api.missionPlannerWpl([route[0],draft],'100','straight'),/미검증/);
  const project={target:{system:'qgc-ardupilot',aircraftId:'arducopter'},waypoints:[route[0],draft]};
  assert.doesNotThrow(()=>api.validateProjectInput(project,[{id:'arducopter',system:'qgc-ardupilot'}]));
  assert.throws(()=>api.validateProjectInput({...project,waypoints:[{...draft,poi:{lat:null,lon:127}}]},[{id:'arducopter',system:'qgc-ardupilot'}]));
  assert.ok(api.headingModeOptions('dji-fly').some(r=>r[0]==='rcDraft'));
  assert.ok(!api.headingModeOptions('qgc-px4').some(r=>r[0]==='rcDraft'));
  api.setPoints(samplePoints);
});

 test('DEM-relative ATL, AMSL and AGL share a single signed height conversion', () => {
  const cases=[
    [100,50,100,[50,150,50,0]],
    [100,50,130,[50,150,20,30]],
    [100,50,60,[50,150,90,-40]],
    [-20,50,-5,[50,30,35,15]],
    [100,50,150,[50,150,0,50]],
    [100,50,180,[50,150,-30,80]],
    [100,65,130,[65,165,35,30]]
  ];
  for(const [home,atl,ground,expected] of cases){
    const result=api.relativeTerrainHeights(home,atl,ground);
    assert.deepEqual([result.atl,result.amsl,result.agl,result.groundAtl],expected);
    assert.equal(result.agl,result.atl-result.groundAtl);
  }
  for(const inputs of [[null,50,100],[100,NaN,100],[100,50,Infinity],['100',50,100]])
    assert.equal(api.relativeTerrainHeights(...inputs),null);
});

 test('manual geoid review never substitutes unknown datum and accepts signed N', () => {
  assert.equal(api.geoidHeightReview(150,30).orthometric,120);
  assert.equal(api.geoidHeightReview(150,-30).orthometric,180);
  assert.equal(api.geoidHeightReview(-10,0).orthometric,-10);
  for(const args of [[150,null],[150,NaN],[null,30],[150,201]]) assert.equal(api.geoidHeightReview(...args),null);
});
test('Terrarium decoding and XYZ boundary pixels reject malformed inputs', () => {
  assert.equal(api.decodeTerrarium(128,100,128),100.5);
  assert.equal(api.decodeTerrarium(127,255,128),-0.5);
  assert.equal(api.decodeTerrarium(256,0,0),null);
  assert.equal(api.demPixel(0,181),null);
  assert.equal(api.demPixel(90,0),null);
  const p=api.demPixel(0,0,14);
  assert.deepEqual([p.x,p.y,p.px,p.py],[8192,8192,0,0]);
  const south=api.demPixel(-85.05112878,180,14);
  assert.equal(south.y,16383);assert.equal(south.py,255);
});

test('elevated review geometry preserves absolute flight height, signed ground clearance and selected WP', () => {
 const d=[{lat:37,lon:127,amsl:150,ground:100,agl:50,wp:0},{lat:37,lon:127.001,amsl:160,ground:130,agl:30,wp:null},{lat:37,lon:127.002,amsl:160,ground:180,agl:-20,wp:1}];
 const g=JSON.parse(JSON.stringify(api.elevatedReviewGeometry(d,1)));
 assert.deepEqual(g.path,[[127,37,150],[127.001,37,160]]);
 assert.deepEqual(g.danger,[[127.001,37,160],[127.002,37,160]]);
 assert.deepEqual(g.vertical,[[127,37,100],[127,37,150]]);
 assert.deepEqual(g.selected,[[127.002,37,180],[127.002,37,160]]);
 assert.equal(api.elevatedReviewGeometry([{...d[0],ground:null},d[1]],0),null);
});

test('altitude-only edits reuse matching DEM samples but horizontal changes fail closed',()=>{const old=[{lat:37,lon:127,wp:0,distance:0,ground:100},{lat:37,lon:127.001,wp:1,distance:90,ground:130}], next=old.map((p,i)=>({...p,atl:50+i*20}));const v=api.recomputeElevationSamples(next,old);assert.equal(v[1].amsl,170);assert.equal(v[1].agl,40);assert.equal(api.recomputeElevationSamples([{...next[0],lon:128},next[1]],old),null);assert.equal(api.recomputeElevationSamples(next,[old[0],{...old[1],ground:null}]),null);});

test('split review preserves 200-point export ceiling and counts each original point and photo once',()=>{
 const area=[[37,127],[37,127.00045],[37.00036,127.00045],[37.00036,127]],cfg={...mappingConfig,footprintWidthM:8},profile={id:'air-3',system:'dji-fly'};
 assert.throws(()=>api.buildMappingPlan(area,cfg,profile),/200개를 초과/);
 const r=api.buildSplitReview(area,cfg,profile);
 assert.ok(r.waypointCount>200);assert.ok(r.groups.length>1);assert.equal(r.reviewOnly,true);assert.equal(r.exportAuthorized,false);assert.equal(r.points,undefined);
 assert.ok(r.groups.every(g=>g.referenceCount<=200&&g.referenceCount>=2&&g.estimatedMinutes>=g.sectionMinutes&&g.budgetMinutes===18));
 assert.equal(r.groups.reduce((s,g)=>s+g.newCount,0),r.waypointCount);assert.equal(r.groups.reduce((s,g)=>s+g.photoCount,0),r.photoCount);
 assert.equal(r.groups[1].first,r.groups[0].last);
 assert.throws(()=>api.buildSplitReview(area,{...cfg,crosshatch:true},profile),/단일 패스/);
});
test('split review time estimate includes reference direct return but does not approve flight',()=>{
 const route=[{lat:0,lon:0,holdSeconds:0,cameraAction:'none'},{lat:0,lon:.001,holdSeconds:1,cameraAction:'takePhoto'}];
 const r=api.summarizeSplitReview(route,{...mappingConfig,batteryEnduranceMin:1}),g=r.groups[0];
 const dist=6371000*Math.PI/180*.001;assert.ok(Math.abs(g.estimatedMinutes-(2*dist/2+1)/60)<1e-8);assert.equal(g.budgetStatus,'unverified');assert.equal(g.totalMinutes,null);
 assert.equal(api.summarizeSplitReview(route,{...mappingConfig,batteryEnduranceMin:null}).groups[0].budgetStatus,'unverified');
});

test('split review boundary matrix preserves original ownership and shared references',()=>{
 for(const count of [2,199,200,201,399,400,598,599,3999,4000]){
  const route=Array.from({length:count},(_,i)=>({lat:0,lon:i*0.000001,holdSeconds:0,cameraAction:i%2?'takePhoto':'none'}));
  const r=api.summarizeSplitReview(route,{...mappingConfig,windSpeedMps:0});
  assert.equal(r.groups.length,Math.ceil((count-1)/199),String(count));
  assert.equal(r.groups[0].first,1);
  assert.equal(r.groups.at(-1).last,count);
  assert.equal(r.groups.reduce((s,g)=>s+g.newCount,0),count);
  assert.equal(r.groups.reduce((s,g)=>s+g.photoCount,0),Math.floor(count/2));
  for(let i=0;i<r.groups.length;i++){
   const g=r.groups[i];
   assert.ok(g.referenceCount>=2&&g.referenceCount<=200);
   assert.equal(g.referenceCount,g.last-g.first+1);
   assert.equal(g.newCount,g.referenceCount-(i?1:0));
   if(i)assert.equal(g.first,r.groups[i-1].last);
  }
  assert.equal(r.exportAuthorized,false);
  assert.equal(r.reviewOnly,true);
 }
 for(const count of [0,1,4001])assert.throws(()=>api.summarizeSplitReview(Array(count).fill({lat:0,lon:0}),mappingConfig),/2~4000/);
});

test('split review impossible wind leaves return estimate and battery status unverified',()=>{
 const route=[{lat:0,lon:0,holdSeconds:0,cameraAction:'none'},{lat:0,lon:.001,holdSeconds:1,cameraAction:'takePhoto'}];
 const headwind=api.summarizeSplitReview(route,{...mappingConfig,speedMps:2,windFromDeg:90,windSpeedMps:3,batteryEnduranceMin:30});
 assert.equal(headwind.groups[0].estimatedMinutes,null);
 assert.equal(headwind.groups[0].budgetStatus,'unverified');
 const crosswind=api.summarizeSplitReview(route,{...mappingConfig,speedMps:2,windFromDeg:0,windSpeedMps:3,batteryEnduranceMin:30});
 assert.equal(crosswind.groups[0].estimatedMinutes,null);
 assert.equal(crosswind.groups[0].budgetStatus,'unverified');
 assert.equal(crosswind.exportAuthorized,false);
});

test('split review vector compensation, overhead and time budget use explicit assumptions',()=>{
 const route=[{lat:0,lon:0,holdSeconds:0,cameraAction:'none'},{lat:0,lon:.001,holdSeconds:1,cameraAction:'takePhoto'}];
 const config={...mappingConfig,speedMps:5,windFromDeg:0,windSpeedMps:3,altitudeM:60,batteryEnduranceMin:10};
 const assumptions={climbRate:3,descentRate:2,turnSeconds:5};
 const g=api.summarizeSplitReview(route,config,assumptions).groups[0];
 const d=6371000*Math.PI/180*.001;
 assert.ok(Math.abs(g.estimatedMinutes-(2*d/4+1)/60)<1e-8);
 assert.equal(g.turnCount,1);
 assert.ok(Math.abs(g.overheadMinutes-55/60)<1e-8);
 assert.ok(Math.abs(g.totalMinutes-g.estimatedMinutes-55/60)<1e-8);
 assert.equal(g.budgetMinutes,6);
 assert.ok(Math.abs(g.marginMinutes-(6-g.totalMinutes))<1e-8);
 assert.equal(g.budgetStatus,'within-limit');
 const over=api.summarizeSplitReview(route,{...config,batteryEnduranceMin:1},assumptions).groups[0];
 assert.equal(over.budgetStatus,'over-limit');assert.ok(over.marginMinutes<0);
 for(const a of [{},{...assumptions,climbRate:0},{...assumptions,turnSeconds:-1}]){
  const unknown=api.summarizeSplitReview(route,config,a).groups[0];
  assert.equal(unknown.totalMinutes,null);assert.equal(unknown.marginMinutes,null);assert.equal(unknown.budgetStatus,'unverified');
 }
 const missing=api.summarizeSplitReview(route,{...config,batteryEnduranceMin:null},assumptions).groups[0];
 assert.ok(Number.isFinite(missing.totalMinutes));assert.equal(missing.budgetStatus,'unverified');
});

test('split design review exports independent reference records without flight commands',()=>{
 const area=[[37,127],[37,127.00045],[37.00036,127.00045],[37.00036,127]],cfg={...mappingConfig,footprintWidthM:8},profile={id:'air-3',system:'dji-fly'};
 const r=api.buildSplitReview(area,cfg,profile),d=r.designRecord;
 assert.equal(d.documentType,'TSD_SPLIT_DESIGN_REVIEW');
 assert.equal(d.flightAuthorized,false);assert.equal(d.missionExportAuthorized,false);assert.equal(d.deviceWriteAuthorized,false);
 assert.equal(d.constraints.airspaceVerified,false);assert.equal(d.constraints.obstacleVerified,false);
 assert.equal(d.altitudeReview.terrainVerified,false);
 assert.equal(d.segments.length,r.groups.length);
 assert.equal(d.segments.reduce((n,g)=>n+g.newCount,0),r.waypointCount);
 assert.equal(d.segments.reduce((n,g)=>n+g.photoCount,0),r.photoCount);
 for(let i=0;i<d.segments.length;i++){
  const g=d.segments[i];assert.ok(g.referencePoints.length<=200);
  assert.equal(g.referencePoints.length,g.referenceCount);
  assert.equal(g.referencePoints.filter(p=>p.plannedPhoto).length,g.photoCount);
  if(i){const p=g.referencePoints[0],last=d.segments[i-1].referencePoints.at(-1);assert.equal(p.referenceIndex,last.referenceIndex);assert.equal(p.sharedBoundary,true);assert.equal(p.plannedPhoto,false);}
  for(const p of g.referencePoints){assert.equal(p.cameraAction,undefined);assert.equal(p.type,undefined);assert.equal(p.altitudeM,undefined);}
 }
 assert.equal(d.waypoints,undefined);
 assert.equal(d.assumptions.climbRate,null);
 assert.throws(()=>api.buildMappingPlan(area,cfg,profile),/200개를 초과/);
});

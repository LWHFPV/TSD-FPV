// TSD simulator-only exchange format v1. Draft validation, not a route generator or DJI exporter.
// EO/IR Rev35 legacy saved-path loader uses slice(0,24); do not route imported files through that loader.
// Limits 20–120 m, 2–12 m/s reflect the inspected EO/IR UI; not aircraft or regulatory limits.
// selfTest coordinates are illustrative test fixtures, not a verified flight site.
const CAMERA_PROFILES = Object.freeze({
 M3_WIDE_20MP:{aircraft:"DJI Mavic 3",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/support/product/mavic-3",label:"광각",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3_TELE_12MP:{aircraft:"DJI Mavic 3",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/support/product/mavic-3",label:"망원",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3CINE_WIDE_20MP:{aircraft:"DJI Mavic 3 Cine",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/support/product/mavic-3",label:"광각",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3CINE_TELE_12MP:{aircraft:"DJI Mavic 3 Cine",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/support/product/mavic-3",label:"망원",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3CLASSIC_WIDE_20MP:{aircraft:"DJI Mavic 3 Classic",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-classic/specs",label:"광각",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3PRO_WIDE_20MP:{aircraft:"DJI Mavic 3 Pro",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-pro/specs",label:"광각",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3PRO_MEDIUM_TELE_12MP:{aircraft:"DJI Mavic 3 Pro",photoMP:12,diagonalFovDeg:35,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-pro/specs",label:"중망원",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3PRO_TELE_12MP:{aircraft:"DJI Mavic 3 Pro",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-pro/specs",label:"망원",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3PROCINE_WIDE_20MP:{aircraft:"DJI Mavic 3 Pro Cine",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-pro/specs",label:"광각",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3PROCINE_MEDIUM_TELE_12MP:{aircraft:"DJI Mavic 3 Pro Cine",photoMP:12,diagonalFovDeg:35,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-pro/specs",label:"중망원",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3PROCINE_TELE_12MP:{aircraft:"DJI Mavic 3 Pro Cine",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/mavic-3-pro/specs",label:"망원",family:"Mavic",minimumJpegIntervalS:2,reviewFormat:"JPEG"},
 M3M_WIDE_20MP:{aircraft:"DJI Mavic 3M",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://enterprise.dji.com/mavic-3-m/specs",label:"광각",family:"Enterprise",minimumJpegIntervalS:0.7,reviewFormat:"JPEG"},
 M3E_WIDE_20MP:{aircraft:"DJI Mavic 3E",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://enterprise.dji.com/mavic-3-enterprise/specs",label:"광각",family:"Enterprise",minimumJpegIntervalS:0.7,reviewFormat:"JPEG"},
 M3E_TELE_12MP:{aircraft:"DJI Mavic 3E",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://enterprise.dji.com/mavic-3-enterprise/specs",label:"망원",family:"Enterprise",minimumJpegIntervalS:0.7,reviewFormat:"JPEG"},
 M4E_WIDE_20MP:{aircraft:"DJI Matrice 4E",photoMP:20,diagonalFovDeg:84,aspect:[5280,3956],intervals:[2,3,5,7,10,15,20,30,60],source:"https://enterprise.dji.com/matrice-4-series/specs",label:"광각",family:"Enterprise",minimumJpegIntervalS:0.5,reviewFormat:"JPEG"},
 M4E_MEDIUM_TELE_12MP:{aircraft:"DJI Matrice 4E",photoMP:12,diagonalFovDeg:35,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://enterprise.dji.com/matrice-4-series/specs",label:"중망원",family:"Enterprise",minimumJpegIntervalS:0.5,reviewFormat:"JPEG"},
 M4E_TELE_12MP:{aircraft:"DJI Matrice 4E",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://enterprise.dji.com/matrice-4-series/specs",label:"망원",family:"Enterprise",minimumJpegIntervalS:0.5,reviewFormat:"JPEG"},
 AIR3S_WIDE_12MP:{aircraft:"DJI Air 3S",photoMP:12,diagonalFovDeg:84,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/air-3s/specs",label:"광각",family:"Air"},
 AIR3S_MEDIUM_TELE_12MP:{aircraft:"DJI Air 3S",photoMP:12,diagonalFovDeg:35,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/air-3s/specs",label:"중망원",family:"Air"},
 MINI4PRO_WIDE_12MP:{aircraft:"DJI Mini 4 Pro",photoMP:12,diagonalFovDeg:82.1,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/au/mini-4-pro/specs",label:"광각",family:"Mini"},
 MINI5PRO_WIDE_12MP:{aircraft:"DJI Mini 5 Pro",photoMP:12,diagonalFovDeg:84,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60],source:"https://www.dji.com/se/mini-5-pro/specs?set_region=SE",label:"광각",family:"Mini"},
 AIR3_WIDE_12MP:{aircraft:"DJI Air 3",photoMP:12,diagonalFovDeg:82,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60]},
 AIR3_MEDIUM_TELE_12MP:{aircraft:"DJI Air 3",photoMP:12,diagonalFovDeg:35,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60]},
 M3T_WIDE_12MP:{aircraft:"DJI Mavic 3T",photoMP:12,diagonalFovDeg:84,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60]},
 M3T_TELE_12MP:{aircraft:"DJI Mavic 3T",photoMP:12,diagonalFovDeg:15,aspect:[4,3],intervals:[2,3,5,7,10,15,20,30,60]},
 M3T_THERMAL_640X512:{aircraft:"DJI Mavic 3T",photoMP:0.32768,diagonalFovDeg:61,aspect:[5,4],intervals:[2,3,5,7,10,15,20,30,60]}
});
const BATTERY_REFERENCES=Object.freeze({
 "DJI Mini 4 Pro":Object.freeze({nominalWh:18.96,referenceFlightMinutes:34,referenceHoverMinutes:30,referenceFlightSpeedMps:6}),
 "DJI Mavic 3 Classic":Object.freeze({nominalWh:77,referenceFlightMinutes:46,referenceHoverMinutes:40,referenceFlightSpeedMps:9}),
 "DJI Mavic 3 Pro":Object.freeze({nominalWh:77,referenceFlightMinutes:43,referenceHoverMinutes:37,referenceFlightSpeedMps:9}),
 "DJI Mavic 3 Pro Cine":Object.freeze({nominalWh:77,referenceFlightMinutes:43,referenceHoverMinutes:37,referenceFlightSpeedMps:9}),
 "DJI Mavic 3E":Object.freeze({nominalWh:77,referenceFlightMinutes:45,referenceHoverMinutes:38,referenceFlightSpeedMps:9}),
 "DJI Mavic 3T":Object.freeze({nominalWh:77,referenceFlightMinutes:45,referenceHoverMinutes:38,referenceFlightSpeedMps:9}),
 "DJI Mavic 3M":Object.freeze({nominalWh:77,referenceFlightMinutes:43,referenceHoverMinutes:37,referenceFlightSpeedMps:10}),
 "DJI Matrice 4E":Object.freeze({nominalWh:99.5,referenceFlightMinutes:49,referenceHoverMinutes:42,referenceFlightSpeedMps:9}),
 "DJI Air 3":Object.freeze({nominalWh:62.6,referenceFlightMinutes:46,referenceHoverMinutes:42,referenceFlightSpeedMps:8}),
 "DJI Air 3S":Object.freeze({nominalWh:62.5,referenceFlightMinutes:45,referenceHoverMinutes:41,referenceFlightSpeedMps:9}),
 "DJI Mavic 3":Object.freeze({nominalWh:77,referenceFlightMinutes:46,referenceHoverMinutes:40,referenceFlightSpeedMps:9}),
 "DJI Mavic 3 Cine":Object.freeze({nominalWh:77,referenceFlightMinutes:46,referenceHoverMinutes:40,referenceFlightSpeedMps:9})
});
function validateMission(m) {
  const fail = message => { throw new Error(message); };
  const obj = (x, key) => { if(!x || typeof x !== "object" || Array.isArray(x)) fail(key); };
  const range = (x, lo, hi, key) => {if(typeof x !== "number" || !Number.isFinite(x) || x<lo || x>hi)fail(key);};
  const coordinate = (p,key) => {obj(p,key);range(p.lat,-90,90,key+".lat");range(p.lng,-180,180,key+".lng");};
  obj(m,"mission");
  if(m.schema!=="tsd.survey.simulation/1" || m.simulationOnly!==true || !Object.values(CAMERA_PROFILES).some(p=>p.aircraft===m.aircraft))fail("schema/simulationOnly/aircraft");
  coordinate(m.home,"home");
  obj(m.settings,"settings");
  const s=m.settings;
  if(!["takeoff","agl"].includes(s.altitudeMode))fail("altitudeMode");
  const profile=CAMERA_PROFILES[m.cameraProfile];
  if(!profile)fail("cameraProfile");
  if(profile.aircraft!==m.aircraft)fail("camera profile aircraft mismatch");
  if(typeof s.photoMP!=="number" || !Number.isFinite(s.photoMP) || Math.abs(s.photoMP-profile.photoMP)>1e-6)fail("camera profile resolution mismatch");
  if(!profile.intervals.includes(s.photoIntervalS))fail("camera profile interval mismatch");
  range(s.heightM,20,120,"heightM");range(s.speedMps,2,12,"speedMps");
  range(s.sideOverlapPct,0,95,"sideOverlapPct");range(s.frontOverlapPct,0,95,"frontOverlapPct");
  if(s.photoIntervalS!==2 || s.gimbalPitchDeg!==-90 || s.batteryLimitPct!==60 || s.end!=="home")fail("simulation profile");
  if(!Array.isArray(m.corners)||m.corners.length!==4)fail("four corners required");
  m.corners.forEach((p,i)=>coordinate(p,"corner "+i));
  const points=m.corners;
  const turn=(a,b,c)=>(b.lng-a.lng)*(c.lat-b.lat)-(b.lat-a.lat)*(c.lng-b.lng);
  const signs=points.map((p,i)=>Math.sign(turn(p,points[(i+1)%4],points[(i+2)%4])));
  if(signs[0]===0 || signs.some(x=>x!==signs[0]))fail("corners must form a strictly convex ordered quadrilateral");
  if(Math.max(...points.map(p=>p.lng))-Math.min(...points.map(p=>p.lng))>180)fail("antimeridian unsupported");
  if(!Array.isArray(m.waypoints)||m.waypoints.length<2||m.waypoints.length>200)fail("waypoint count");
  m.waypoints.forEach((p,i)=>{
    coordinate(p,"waypoint "+i);
    if(p.index!==i+1)fail("waypoint index");
    range(p.heightM,20,120,"waypoint heightM");range(p.speedMps,2,12,"waypoint speedMps");
    if(!["photo","none"].includes(p.action))fail("waypoint action");
    if(i&&p.lat===m.waypoints[i-1].lat&&p.lng===m.waypoints[i-1].lng)fail("consecutive duplicate");
  });
  const waypointPhotoCommands=m.waypoints.filter(p=>p.action==="photo").length;
  let timedPhotoEventCount=0,photoTriggerMode="waypoint_action";
  if(m.photoPlan!==undefined){
    const pp=m.photoPlan;
    if(pp.triggerMode!=="timed_straight_leg" || pp.intervalS!==2 || pp.actualShutterIntervalVerified!==false || pp.captureDuringTurns!==false || pp.waypointPhotoCommands!==0)fail("timed photo plan");
    if(waypointPhotoCommands!==0)fail("timed photo plan cannot use waypoint photo actions");
    if(!Array.isArray(pp.events) || pp.events.length!==m.waypoints.length)fail("timed photo event count");
    const eventRows=new Map();
    pp.events.forEach((e,i)=>{
      if(e.waypointIndex!==i+1 || e.mode!=="timed_straight_leg" || !Number.isInteger(e.row) || e.row<1 || !Number.isInteger(e.sequence) || e.sequence<1 || e.elapsedS!==(e.sequence-1)*2)fail("timed photo event");
      eventRows.set(e.waypointIndex,e.row);
    });
    if(!Array.isArray(pp.rows) || pp.rows.length<2)fail("timed photo rows");
    const covered=new Set();
    pp.rows.forEach((row,i)=>{
      if(row.row!==i+1 || !Array.isArray(row.waypointIndices) || row.waypointIndices.length<2)fail("timed photo row");
      row.waypointIndices.forEach((idx,j)=>{
        if(!Number.isInteger(idx) || idx<1 || idx>m.waypoints.length || covered.has(idx) || eventRows.get(idx)!==row.row)fail("timed photo row index");
        covered.add(idx);
        const event=pp.events[idx-1];
        if(event.sequence!==j+1)fail("timed photo row sequence");
      });
    });
    if(covered.size!==pp.events.length)fail("timed photo row coverage");
    if(!Array.isArray(m.routeSegments) || m.routeSegments.length!==m.waypoints.length-1)fail("route segment count");
    m.routeSegments.forEach((seg,i)=>{
      if(seg.fromIndex!==i+1 || seg.toIndex!==i+2)fail("route segment index");
      const sameRow=eventRows.get(i+1)===eventRows.get(i+2);
      if(sameRow && (seg.type!=="survey_straight" || seg.captureDuringSegment!==true))fail("survey capture segment");
      if(!sameRow && (seg.type!=="turn_transition" || seg.captureDuringSegment!==false))fail("turn capture disabled");
    });
    timedPhotoEventCount=pp.events.length;
    photoTriggerMode="timed_straight_leg";
  }
  obj(m.evidence,"evidence");
  if(!["unverified","model"].includes(m.evidence.terrain)||!["unverified","model"].includes(m.evidence.weather))fail("evidence provenance");
  if(m.evidence.batteryEstimatePct!==null)range(m.evidence.batteryEstimatePct,0,100,"batteryEstimatePct");
  // No safety/flight approval is inferred by this structural validator.
  return {count:m.waypoints.length,cameraProfile:m.cameraProfile,cameraFovDiagonalDeg:profile.diagonalFovDeg,photoCount:timedPhotoEventCount||waypointPhotoCommands,waypointPhotoCommandCount:waypointPhotoCommands,timedPhotoEventCount,photoTriggerMode,legacyLoadWouldTruncate:m.waypoints.length>24,requiresAltitudeMapping:m.waypoints.some(p=>p.heightM!==s.heightM),requiresSpeedMapping:m.waypoints.some(p=>p.speedMps!==s.speedMps),requiresPhotoMapping:m.waypoints.some(p=>p.action==="photo"),batteryWithinModelLimit:m.evidence.batteryEstimatePct===null?null:m.evidence.batteryEstimatePct<=s.batteryLimitPct,flightApproved:false};
}

function selfTest(){
  const sample=n=>({schema:"tsd.survey.simulation/1",simulationOnly:true,aircraft:"DJI Air 3",cameraProfile:"AIR3_WIDE_12MP",home:{lat:37,lng:127},settings:{altitudeMode:"takeoff",heightM:60,speedMps:5,sideOverlapPct:80,frontOverlapPct:70,photoIntervalS:2,photoMP:12,gimbalPitchDeg:-90,batteryLimitPct:60,end:"home"},corners:[{lat:37,lng:127},{lat:37.002,lng:127},{lat:37.002,lng:127.002},{lat:37,lng:127.002}],waypoints:Array.from({length:n},(_,i)=>({index:i+1,lat:37+i*0.000001,lng:127,heightM:60,speedMps:5,action:"photo"})),evidence:{terrain:"unverified",weather:"unverified",batteryEstimatePct:null}});
  const timedSample=()=>{const m=sample(4);m.waypoints.forEach(p=>p.action="none");m.photoPlan={triggerMode:"timed_straight_leg",intervalS:2,actualShutterIntervalVerified:false,captureDuringTurns:false,waypointPhotoCommands:0,rows:[{row:1,waypointIndices:[1,2]},{row:2,waypointIndices:[3,4]}],events:[{waypointIndex:1,row:1,sequence:1,elapsedS:0,mode:"timed_straight_leg"},{waypointIndex:2,row:1,sequence:2,elapsedS:2,mode:"timed_straight_leg"},{waypointIndex:3,row:2,sequence:1,elapsedS:0,mode:"timed_straight_leg"},{waypointIndex:4,row:2,sequence:2,elapsedS:2,mode:"timed_straight_leg"}]};m.routeSegments=[{fromIndex:1,toIndex:2,type:"survey_straight",captureDuringSegment:true},{fromIndex:2,toIndex:3,type:"turn_transition",captureDuringSegment:false},{fromIndex:3,toIndex:4,type:"survey_straight",captureDuringSegment:true}];return m;};
  const timedLargeSample=()=>{const n=131,m=sample(n);m.waypoints.forEach(p=>p.action="none");const counts=Array.from({length:16},(_,i)=>i<3?9:8),rows=[],events=[],rowOf=new Map();let index=1;
    counts.forEach((count,i)=>{const ids=[];for(let seq=1;seq<=count;seq++){ids.push(index);rowOf.set(index,i+1);events.push({waypointIndex:index,row:i+1,sequence:seq,elapsedS:(seq-1)*2,mode:"timed_straight_leg"});index++;}rows.push({row:i+1,waypointIndices:ids});});
    m.photoPlan={triggerMode:"timed_straight_leg",intervalS:2,actualShutterIntervalVerified:false,captureDuringTurns:false,waypointPhotoCommands:0,rows,events};
    m.routeSegments=Array.from({length:n-1},(_,i)=>{const same=rowOf.get(i+1)===rowOf.get(i+2);return {fromIndex:i+1,toIndex:i+2,type:same?"survey_straight":"turn_transition",captureDuringSegment:same};});return m;};
  const results=[];
  const test=(name,fn)=>{try{if(!fn())throw Error("assertion");results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:String(e)});}};
  const rejects=(change)=>{const m=sample(4);change(m);try{validateMission(m);return false;}catch{return true;}};
  for(const n of [2,24,25,48,200])test("preserve "+n+" waypoints",()=>{const r=validateMission(sample(n));return r.count===n&&r.legacyLoadWouldTruncate===(n>24)&&r.flightApproved===false;});
  test("reject 201",()=>{try{validateMission(sample(201));return false;}catch{return true;}});
  test("reject 1",()=>{try{validateMission(sample(1));return false;}catch{return true;}});
  test("reject flight mode",()=>rejects(m=>m.simulationOnly=false));
  test("reject wrong resolution",()=>rejects(m=>m.settings.photoMP=48));
  test("M3T wide profile accepted",()=>{const m=sample(4);m.aircraft="DJI Mavic 3T";m.cameraProfile="M3T_WIDE_12MP";return validateMission(m).cameraFovDiagonalDeg===84;});
  test("M3T thermal profile accepted separately",()=>{const m=sample(4);m.aircraft="DJI Mavic 3T";m.cameraProfile="M3T_THERMAL_640X512";m.settings.photoMP=0.32768;return validateMission(m).cameraProfile==="M3T_THERMAL_640X512";});
  test("reject camera profile aircraft mismatch",()=>rejects(m=>{m.aircraft="DJI Mavic 3T";m.cameraProfile="AIR3_WIDE_12MP";}));
  test("reject missing camera profile",()=>rejects(m=>delete m.cameraProfile));
  test("reject altered interval",()=>rejects(m=>m.settings.photoIntervalS=5));
  test("reject crossed corners",()=>rejects(m=>[m.corners[1],m.corners[2]]=[m.corners[2],m.corners[1]]));
  test("reject duplicate corner",()=>rejects(m=>m.corners[1]=m.corners[0]));
  test("reject invalid altitude mode",()=>rejects(m=>m.settings.altitudeMode="unknown"));
  test("reject nonfinite coordinate",()=>rejects(m=>m.waypoints[0].lat=NaN));
  test("reject wrong index",()=>rejects(m=>m.waypoints[0].index=2));
  test("reject unknown action",()=>rejects(m=>m.waypoints[0].action="unknown"));
  test("reject duplicate waypoint",()=>rejects(m=>m.waypoints[1].lat=m.waypoints[0].lat));
  test("reject raised battery cap",()=>rejects(m=>m.settings.batteryLimitPct=61));
  test("unverified battery stays null",()=>validateMission(sample(4)).batteryWithinModelLimit===null);
  test("battery 60 accepted by model only",()=>{const m=sample(4);m.evidence.batteryEstimatePct=60;const r=validateMission(m);return r.batteryWithinModelLimit===true&&!r.flightApproved;});
  test("battery 60.01 flagged",()=>{const m=sample(4);m.evidence.batteryEstimatePct=60.01;return validateMission(m).batteryWithinModelLimit===false;});
  test("variable altitude mapping flagged",()=>{const m=sample(4);m.waypoints[0].heightM=70;return validateMission(m).requiresAltitudeMapping;});
  test("variable speed mapping flagged",()=>{const m=sample(4);m.waypoints[0].speedMps=4;return validateMission(m).requiresSpeedMapping;});
  test("photo mapping flagged",()=>validateMission(sample(4)).requiresPhotoMapping);
  test("131 waypoint timed photo plan preserves 200 item contract and legacy warning",()=>{const r=validateMission(timedLargeSample());return r.count===131&&r.photoCount===131&&r.timedPhotoEventCount===131&&r.waypointPhotoCommandCount===0&&r.legacyLoadWouldTruncate===true;});
  test("timed capture separated from waypoint actions",()=>{const r=validateMission(timedSample());return r.photoCount===4&&r.waypointPhotoCommandCount===0&&r.timedPhotoEventCount===4&&r.photoTriggerMode==="timed_straight_leg";});
  test("reject capture during turn transition",()=>{const m=timedSample();m.routeSegments[1].captureDuringSegment=true;try{validateMission(m);return false;}catch{return true;}});
  test("reject waypoint photo command with timed trigger",()=>{const m=timedSample();m.waypoints[0].action="photo";try{validateMission(m);return false;}catch{return true;}});
  test("reject missing timed capture event",()=>{const m=timedSample();m.photoPlan.events.pop();try{validateMission(m);return false;}catch{return true;}});
  return results;
}
export {validateMission,selfTest,CAMERA_PROFILES,BATTERY_REFERENCES};

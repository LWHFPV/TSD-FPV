// Simulator-only four-corner geometry draft. Not for real aircraft execution.
// No DEM, weather, battery, actual shutter timing or clearance validation yet.
function planSurveyGeometry({corners,home,settings,footprint}) {
  const fail=(message)=>{throw new Error(message);};
  const finite=(x)=>typeof x==="number"&&Number.isFinite(x);
  const coord=(p)=>p&&finite(p.lat)&&finite(p.lng)&&Math.abs(p.lat)<=85&&Math.abs(p.lng)<=180;
  if(!Array.isArray(corners)||corners.length!==4||!corners.every(coord)||!coord(home))fail("INVALID_COORDINATES");
  const s=settings;
  if(!s||!finite(s.heightM)||s.heightM<20||s.heightM>120||!finite(s.speedMps)||s.speedMps<2||s.speedMps>12||!["agl","takeoff"].includes(s.altitudeMode))fail("INVALID_PROFILE");
  if(s.photoIntervalS!==2||s.photoMP!==12||s.gimbalPitchDeg!==-90||s.batteryLimitPct!==60||s.end!=="home")fail("INVALID_CAMERA_OR_BUDGET_PROFILE");
  if(![s.sideOverlapPct,s.frontOverlapPct].every(x=>finite(x)&&x>=0&&x<=95))fail("INVALID_OVERLAP");
  if(!footprint||![footprint.acrossM,footprint.alongM].every(x=>finite(x)&&x>0))fail("FOOTPRINT_REQUIRED");
  const origin={lat:corners.reduce((a,p)=>a+p.lat,0)/4,lng:corners.reduce((a,p)=>a+p.lng,0)/4};
  const eastScale=111320*Math.cos(origin.lat*Math.PI/180), northScale=111320;
  const local=p=>({x:(p.lng-origin.lng)*eastScale,y:(p.lat-origin.lat)*northScale});
  const geo=p=>({lng:origin.lng+p.x/eastScale,lat:origin.lat+p.y/northScale});
  const v=corners.map(local), dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  if(v.some(a=>v.some(b=>dist(a,b)>1500)))fail("LOCAL_APPROXIMATION_RANGE_EXCEEDED");
  const turn=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
  const signs=v.map((p,i)=>turn(p,v[(i+1)%4],v[(i+2)%4]));
  if(signs.some(x=>Math.abs(x)<1e-6||Math.sign(x)!==Math.sign(signs[0])))fail("INVALID_ORDERED_CONVEX_CORNERS");
  const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
  const sideMax=footprint.acrossM*(1-s.sideOverlapPct/100);
  const frontMax=footprint.alongM*(1-s.frontOverlapPct/100);
  const step=Math.min(frontMax,s.speedMps*s.photoIntervalS);
  const width=Math.max(dist(v[0],v[3]),dist(v[1],v[2]));
  const rowIntervals=Math.max(1,Math.ceil(width/sideMax));
  if(rowIntervals+1>100)fail("WAYPOINT_LIMIT_EXCEEDED");
  const rows=[],waypoints=[];
  let surveyDistanceM=0,turnDistanceM=0,surveyTimeS=0;
  for(let i=0;i<=rowIntervals;i++){
    const t=i/rowIntervals;
    let a=mix(v[0],v[3],t), b=mix(v[1],v[2],t);
    if(i%2)[a,b]=[b,a];
    const length=dist(a,b), segments=Math.max(1,Math.ceil(length/step));
    if(waypoints.length+segments+1>200)fail("WAYPOINT_LIMIT_EXCEEDED");
    const pitch=length/segments,rowSpeed=pitch/s.photoIntervalS;
    if(rowSpeed<2-1e-9)fail("ROW_SPEED_BELOW_SIMULATOR_MINIMUM");
    const firstIndex=waypoints.length+1;
    if(waypoints.length)turnDistanceM+=dist(local(waypoints[waypoints.length-1]),a);
    for(let j=0;j<=segments;j++){
      const point=geo(mix(a,b,j/segments));
      waypoints.push({...point,index:waypoints.length+1,heightM:s.heightM,speedMps:Math.min(s.speedMps,Math.max(2,rowSpeed)),action:"photo"});
    }
    rows.push({row:i+1,firstIndex,lastIndex:waypoints.length,lengthM:length,photoSpacingM:pitch,straightSpeedMps:rowSpeed,straightPhotoIntervalS:2});
    surveyDistanceM+=length;surveyTimeS+=segments*2;
  }
  const mission={schema:"tsd.survey.simulation/1",simulationOnly:true,aircraft:"DJI Air 3",cameraProfile:"AIR3_WIDE_12MP",home:{...home},corners:corners.map(p=>({...p})),settings:{...s},waypoints,evidence:{terrain:"unverified",weather:"unverified",batteryEstimatePct:null}};
  return {mission,diagnostics:{rows,waypointCount:waypoints.length,photoCount:waypoints.length,surveyDistanceM,turnDistanceM,straightSurveyTimeS:surveyTimeS,sideSpacingUpperBoundM:width/rowIntervals,frontSpacingUpperBoundM:step,entryDistanceM:dist(local(home),local(waypoints[0])),returnDistanceM:dist(local(home),local(waypoints[waypoints.length-1])),fullFlightTimeS:null,coverageVerified:false,batteryVerified:false,flightApproved:false,assumptions:["Local planar approximation; footprint supplied as a flat-ground model, not derived from actual DEM.","Two seconds between photo points only during ideal constant-speed straight rows; turns and acceleration not modeled.","Boundary points are camera centers, not proof that all imagery stays inside the polygon.","Row speeds may be reduced below requested cruise cap; EO/IR segment-speed and photo-action mapping must be verified."]}};
}

function geometryTests(){
 const sample=()=>({home:{lat:37,lng:127},corners:[{lat:37,lng:127},{lat:37.00045,lng:127},{lat:37.00045,lng:127.00045},{lat:37,lng:127.00045}],settings:{altitudeMode:"takeoff",heightM:60,speedMps:5,sideOverlapPct:80,frontOverlapPct:70,photoIntervalS:2,photoMP:12,gimbalPitchDeg:-90,batteryLimitPct:60,end:"home"},footprint:{acrossM:80,alongM:60}});
 const tests=[];
 const check=(name,fn)=>{try{if(!fn())throw Error("assertion");tests.push({name,pass:true});}catch(e){tests.push({name,pass:false,error:String(e)});}};
 const reject=(edit,reason)=>{const x=sample();edit(x);try{planSurveyGeometry(x);return false;}catch(e){return e.message===reason;}};
 const r=planSurveyGeometry(sample()), d=r.diagnostics, p=r.mission.waypoints;
 check("schema and simulated status",()=>r.mission.schema==="tsd.survey.simulation/1"&&r.mission.simulationOnly&&!d.flightApproved);
 check("ordered points",()=>p.every((x,i)=>x.index===i+1));
 check("first corner",()=>Math.abs(p[0].lat-sample().corners[0].lat)<1e-10&&Math.abs(p[0].lng-sample().corners[0].lng)<1e-10);
 check("all rows two-second straight intervals",()=>d.rows.every(x=>Math.abs(x.photoSpacingM/x.straightSpeedMps-2)<1e-9));
 check("front overlap spacing",()=>d.rows.every(x=>x.photoSpacingM<=18+1e-9));
 check("side overlap bound",()=>d.sideSpacingUpperBoundM<=16+1e-9);
 check("speed at or below cap",()=>p.every(x=>x.speedMps>=2&&x.speedMps<=5));
 check("alternating sweep",()=>d.rows.every((x,i)=>Math.sign(p[x.lastIndex-1].lat-p[x.firstIndex-1].lat)===(i%2?-1:1)));
 check("all photos retained",()=>d.photoCount===p.length&&d.rows.reduce((a,x)=>a+x.lastIndex-x.firstIndex+1,0)===p.length);
 check("turn distance separate",()=>d.turnDistanceM>0&&d.surveyDistanceM>0);
 check("unverified battery not promoted",()=>r.mission.evidence.batteryEstimatePct===null&&!d.batteryVerified&&d.fullFlightTimeS===null);
 check("reject excessive count",()=>reject(x=>x.footprint.acrossM=1,"WAYPOINT_LIMIT_EXCEEDED"));
 check("reject crossed polygon",()=>reject(x=>[x.corners[1],x.corners[2]]=[x.corners[2],x.corners[1]],"INVALID_ORDERED_CONVEX_CORNERS"));
 check("reject duplicate corners",()=>reject(x=>x.corners[1]=x.corners[0],"INVALID_ORDERED_CONVEX_CORNERS"));
 check("reject invalid footprint",()=>reject(x=>x.footprint.alongM=0,"FOOTPRINT_REQUIRED"));
 check("reject 48 MP 2 sec profile",()=>reject(x=>x.settings.photoMP=48,"INVALID_CAMERA_OR_BUDGET_PROFILE"));
 check("reject battery cap relaxation",()=>reject(x=>x.settings.batteryLimitPct=61,"INVALID_CAMERA_OR_BUDGET_PROFILE"));
 check("reject nonfinite coordinate",()=>reject(x=>x.corners[0].lat=NaN,"INVALID_COORDINATES"));
 check("reject front spacing too short for minimum speed",()=>reject(x=>x.footprint.alongM=1,"ROW_SPEED_BELOW_SIMULATOR_MINIMUM"));
 check("reject oversized local polygon",()=>reject(x=>x.corners[1].lat=37.1,"LOCAL_APPROXIMATION_RANGE_EXCEEDED"));
 check("reverse winding supported",()=>{const x=sample();x.corners.reverse();return planSurveyGeometry(x).diagnostics.photoCount===d.photoCount;});
 return {tests,example:{waypointCount:d.waypointCount,rows:d.rows.length,surveyDistanceM:d.surveyDistanceM,turnDistanceM:d.turnDistanceM,straightSurveyTimeS:d.straightSurveyTimeS}};
}
export {planSurveyGeometry,geometryTests};

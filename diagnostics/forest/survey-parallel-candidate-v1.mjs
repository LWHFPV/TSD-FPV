// Simulator-only candidate: parallel scanline clipping for ordered convex quadrilaterals.
// Does not establish terrain clearance, photo coverage, battery endurance, or flight approval.
function parallelSurvey(input) {
  const {corners,home,settings:s,footprint:f}=input;
  const fail=x=>{throw Error(x)};
  const num=x=>typeof x==="number"&&Number.isFinite(x);
  const coord=p=>p&&num(p.lat)&&num(p.lng)&&Math.abs(p.lat)<85&&Math.abs(p.lng)<180;
  if(!Array.isArray(corners)||corners.length!==4||!corners.every(coord)||!coord(home))fail("INVALID_COORDINATES");
  if(!s||!num(s.heightM)||s.heightM<20||s.heightM>120||!num(s.speedMps)||s.speedMps<2||s.speedMps>12||!["agl","takeoff"].includes(s.altitudeMode)||s.photoIntervalS!==2||s.photoMP!==12||s.gimbalPitchDeg!==-90||s.batteryLimitPct!==60||s.end!=="home")fail("INVALID_PROFILE");
  if(![s.sideOverlapPct,s.frontOverlapPct].every(x=>num(x)&&x>=0&&x<=95)||!f||![f.acrossM,f.alongM].every(x=>num(x)&&x>0))fail("INVALID_FOOTPRINT_OR_OVERLAP");
  const o=corners[0], sy=111320, sx=sy*Math.cos(o.lat*Math.PI/180);
  const xy=p=>({x:(p.lng-o.lng)*sx,y:(p.lat-o.lat)*sy});
  const v=corners.map(xy), dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  if(v.some(a=>v.some(b=>dist(a,b)>1500)))fail("LOCAL_APPROXIMATION_RANGE_EXCEEDED");
  const cross=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
  const turns=v.map((a,i)=>cross(a,v[(i+1)%4],v[(i+2)%4]));
  if(turns.some(t=>Math.abs(t)<1e-6||Math.sign(t)!==Math.sign(turns[0])))fail("INVALID_ORDERED_CONVEX_CORNERS");
  const len=dist(v[0],v[1]), ux=v[1].x/len,uy=v[1].y/len;
  const q=v.map(p=>({a:p.x*ux+p.y*uy,b:-p.x*uy+p.y*ux}));
  const geo=(a,b)=>({lat:o.lat+(a*uy+b*ux)/sy,lng:o.lng+(a*ux-b*uy)/sx});
  const lo=Math.min(...q.map(p=>p.b)),hi=Math.max(...q.map(p=>p.b));
  const sideMax=f.acrossM*(1-s.sideOverlapPct/100),frontMax=f.alongM*(1-s.frontOverlapPct/100),step=Math.min(frontMax,s.speedMps*2);
  const n=Math.max(2,Math.ceil((hi-lo)/sideMax)),pitch=(hi-lo)/n;
  if(n>100)fail("WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED");
  const rows=[],waypoints=[];
  let surveyDistanceM=0,turnDistanceM=0,straightSurveyTimeS=0;
  for(let i=0;i<n;i++){
    const y=lo+(i+.5)*pitch, hits=[];
    for(let j=0;j<4;j++){
      const p=q[j],r=q[(j+1)%4];
      if((p.b<=y&&y<r.b)||(r.b<=y&&y<p.b))hits.push(p.a+(r.a-p.a)*(y-p.b)/(r.b-p.b));
    }
    if(hits.length!==2)fail("SCANLINE_INTERSECTION_FAILED");
    let a=Math.min(...hits),b=Math.max(...hits);
    const length=b-a,segments=Math.max(1,Math.ceil(length/step)),spacing=length/segments,speed=spacing/2;
    if(!num(speed)||speed<2-1e-9)fail("ROW_SPEED_BELOW_SIMULATOR_MINIMUM");
    if(waypoints.length+segments+1>200)fail("WAYPOINT_LIMIT_EXCEEDED_SPLIT_REQUIRED");
    if(i%2)[a,b]=[b,a];
    const firstIndex=waypoints.length+1;
    if(waypoints.length)turnDistanceM+=dist(xy(waypoints.at(-1)),xy(geo(a,y)));
    for(let j=0;j<=segments;j++)waypoints.push({...geo(a+(b-a)*j/segments,y),index:waypoints.length+1,heightM:s.heightM,speedMps:Math.min(s.speedMps,Math.max(2,speed)),action:"photo"});
    rows.push({row:i+1,firstIndex,lastIndex:waypoints.length,lengthM:length,photoSpacingM:spacing,straightSpeedMps:speed,straightPhotoIntervalS:2});
    surveyDistanceM+=length;straightSurveyTimeS+=segments*2;
  }
  return {mission:{schema:"tsd.survey.simulation/1",simulationOnly:true,aircraft:"DJI Air 3",cameraProfile:"AIR3_WIDE_12MP",home:{...home},corners:corners.map(p=>({...p})),settings:{...s},waypoints,evidence:{terrain:"unverified",weather:"unverified",batteryEstimatePct:null}},diagnostics:{rows,waypointCount:waypoints.length,photoCount:waypoints.length,surveyDistanceM,turnDistanceM,straightSurveyTimeS,sideSpacingUpperBoundM:pitch,frontSpacingUpperBoundM:step,entryDistanceM:dist(xy(home),xy(waypoints[0])),returnDistanceM:dist(xy(home),xy(waypoints.at(-1))),fullFlightTimeS:null,coverageVerified:false,batteryVerified:false,flightApproved:false,limitations:["Local planar clipping; geodesic row alignment and terrain-dependent overlap require independent audit","Inset scanline centers, not proof of complete image coverage","Ideal straight-row timing only; actual shutter and turns unverified"]}};
}
export {parallelSurvey};

// Executed candidate evidence (synthetic fixture, not full CI):
// {"sourceBase":"50b908321b4ad96da523bc3c16c0b91a2962ad09","environment":"V8 isolated JS; module export removed for execution; actual geodesic Python integration not tested","fixture":"synthetic convex quadrilateral","checks":[{"name":"exchange contract","pass":true},{"name":"nonrectangular rows parallel in local frame","pass":true},{"name":"alternate directions","pass":true},{"name":"spacing bound","pass":true},{"name":"2s straight only","pass":true},{"name":"index sequence","pass":true},{"name":"all row points retained","pass":true},{"name":"all points inside convex polygon","pass":true},{"name":"never approves flight or battery","pass":true},{"name":"reversed winding","pass":true},{"name":"oversize rejected, no truncation","pass":true},{"name":"crossed corners rejected","pass":true},{"name":"minimum speed failure","pass":true},{"name":"battery limit cannot relax","pass":true}],"waypoints":26,"rows":4,"flightApproved":false}

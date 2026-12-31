/* TSD precision analysis development R2. No network, no device commands. */
(function(root,factory){const x=factory();if(typeof module==='object'&&module.exports)module.exports=x;else root.TSDForestPrecision=x;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const N=v=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
const B=v=>typeof v==='boolean'?v:/^(true|1)$/i.test(String(v))?true:/^(false|0)$/i.test(String(v))?false:null;
const pos=p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
const rad=Math.PI/180;
function distance(a,b){const y=(b[0]-a[0])*rad,x=(b[1]-a[1])*rad;return 6371008.8*2*Math.asin(Math.min(1,Math.sqrt(Math.sin(y/2)**2+Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin(x/2)**2)));}
const validTime=s=>{const t=Date.parse(s);return Number.isFinite(t)&&t>=Date.UTC(2015,0,1)&&t<Date.UTC(2100,0,1)?t:null;};
const quantile=(a,p)=>{a=a.filter(Number.isFinite).sort((x,y)=>x-y);if(!a.length)return null;let i=(a.length-1)*p,j=Math.floor(i);return a[j]+(a[Math.min(j+1,a.length-1)]-a[j])*(i-j);};
const avg=a=>{a=a.filter(Number.isFinite);return a.length?a.reduce((x,y)=>x+y,0)/a.length:null;};
const max=a=>quantile(a,1), min=a=>quantile(a,0);
const IDX={T:0,LAT:1,LON:2,H:3,V:4,Z:5,BAT:6,PITCH:7,PHOTO:8,MODE:9,GPS:10,STUCK:11,TEMP:12};
function normalize(raw,info={}){
  if(raw.length>50000)throw Error('자료 50,000행 초과 · 파일 분할 필요');
  const samples=[],route=[];let missing=0,prev=null,dist=0,starts=[],warnings=new Map(),tips=new Map(),invalidTime=0,clockBad=0,lastTime=null;
  const add=(m,v)=>{if(typeof v==='string'&&v.trim()){let k=v.trim().slice(0,180);m.set(k,(m.get(k)||0)+1);}};
  for(const r of raw){
    const t=N(r.t),p=[N(r.lat),N(r.lon)],ts=validTime(r.dateTime);
    if(ts===null)invalidTime++;else if(t!==null&&t>=0)starts.push(ts-t*1000);
    if(t!==null&&lastTime!==null&&t<lastTime)clockBad++;if(t!==null)lastTime=t;
    add(warnings,r.warn);add(tips,r.tip);
    if(!pos(p)){missing++;prev=null;continue;}
    if(prev)dist+=distance(prev,p);prev=p;route.push(p);
    let v=N(r.v),x=N(r.x),y=N(r.y);if(v===null&&x!==null&&y!==null)v=Math.hypot(x,y);if(v!==null&&v<0)v=null;
    const bat=N(r.bat),gps=N(r.gps);
    samples.push([t,p[0],p[1],N(r.h),v,N(r.z),bat!==null&&bat>=0&&bat<=100?bat:null,N(r.pitch),B(r.photo),typeof r.mode==='string'?r.mode.slice(0,40):'',gps!==null&&gps>=0?gps:null,B(r.stuck),N(r.temp)]);
  }
  if(!samples.length)throw Error('유효 GPS 위치가 없습니다.');
  const field=i=>samples.map(a=>a[i]).filter(Number.isFinite), first=i=>field(i)[0]??null,last=i=>field(i).at(-1)??null;
  const elapsed=field(IDX.T),duration=N(info.duration)??(elapsed.length>1?max(elapsed)-min(elapsed):null),start=quantile(starts,.5)??validTime(info.startTime);
  const photoKnown=samples.filter(a=>a[8]!==null).length,photoTrue=samples.filter(a=>a[8]===true).length;
  let photoRises=0,prevPhoto=null;const modes=Object.create(null);
  for(const a of samples){if(a[8]===true&&prevPhoto!==true)photoRises++;prevPhoto=a[8];if(a[9]){const m=modes[a[9]]??(modes[a[9]]={start:a[0],end:a[0],count:0,batteryStart:a[6],batteryEnd:a[6]});m.end=a[0];m.count++;m.batteryEnd=a[6];}}
  const bs=first(6),be=last(6),knownStuck=samples.filter(a=>a[11]!==null).length;
  const headerDistance=N(info.distanceKm);
  const stats={count:raw.length,valid:samples.length,missing,invalidTime,clockBad,duration,distance:headerDistance!==null&&headerDistance>=0?headerDistance*1000:missing?null:dist,trackDistance:missing?null:dist,distanceBasis:headerDistance!==null?'DJI 기록 요약':'좌표 합산',
    maxSpeed:max(field(4)),meanSpeed:avg(field(4)),maxAlt:max(field(3)),maxVertical:max(field(5).map(Math.abs)),batteryStart:bs,batteryEnd:be,batteryUsed:bs!==null&&be!==null?bs-be:null,tempMin:min(field(12)),tempMax:max(field(12)),gpsMin:min(field(10)),gpsMax:max(field(10)),pitchMedian:quantile(field(7),.5),stuckKnown:knownStuck,stuckCount:samples.filter(a=>a[11]===true).length,photoKnown,photoTrue,photoRises,warningsKnown:info.warningsKnown!==false,warnings:[...warnings].map(([message,count])=>({message,count})),tips:[...tips].map(([message,count])=>({message,count})),modes};
  return {kind:'DJI 상세 비행',date:start===null?'':new Date(start+9*3600000).toISOString().slice(0,10),time:start===null?null:new Date(start).toISOString(),point:route[0],route,samples,stats,duration:stats.duration,distance:stats.distance,maxSpeed:stats.maxSpeed,maxAlt:stats.maxAlt,maxVerticalSpeed:stats.maxVertical,headerPhotoCount:null,note:'GPS 로그 기준 · 촬영 상태 신호는 실제 사진 장수 아님 · 고도는 이륙 기준 명령 비교용'};
}
function csv(rows){
  if(!Array.isArray(rows)||rows.length<2)throw Error('CSV 자료 없음');
  const names=rows[0].map(x=>String(x).trim().toLowerCase()),ix=(...n)=>names.findIndex(x=>n.includes(x));
  if(ix('osd.latitude')<0||ix('osd.longitude')<0||ix('osd.flytime')<0)return null;
  const k={t:ix('osd.flytime'),lat:ix('osd.latitude'),lon:ix('osd.longitude'),h:ix('osd.height','osd.height [m]','osd.height (m)'),v:ix('osd.hspeed [m/s]','speed_mps'),x:ix('osd.xspeed'),y:ix('osd.yspeed'),z:ix('osd.zspeed'),dateTime:ix('custom.datetime'),bat:ix('battery.chargelevel'),pitch:ix('gimbal.pitch'),photo:ix('camera.isphoto'),mode:ix('osd.flycstate'),gps:ix('osd.gpsnum'),stuck:ix('gimbal.isstuck'),temp:ix('battery.temperature'),warn:ix('app.warn'),tip:ix('app.tip')};
  const raw=rows.slice(1).map(r=>Object.fromEntries(Object.entries(k).map(([n,i])=>[n,i>=0?r[i]:null])));
  const first=rows[1];return normalize(raw,{duration:first[ix('details.totaltime')],distanceKm:first[ix('details.totaldistance')],warningsKnown:k.warn>=0});
}
function json(d){
  if(!d||!Array.isArray(d.frames))return null;if(d.frames.length>50000)throw Error('자료 50,000행 초과');
  const raw=d.frames.map(f=>{const o=f.osd||{},b=f.battery||{},g=f.gimbal||{},c=f.camera||{},a=f.app||{};return {t:o.flyTime,lat:o.latitude,lon:o.longitude,h:o.height,x:o.xSpeed,y:o.ySpeed,z:o.zSpeed,dateTime:f.custom?.dateTime,bat:b.chargeLevel,pitch:g.pitch,photo:c.isPhoto,mode:o.flycState,gps:o.gpsNum,stuck:g.isStuck,temp:b.temperature,warn:a.warn,tip:a.tip};});
  return normalize(raw,{duration:d.details?.totalTime,distanceKm:d.details?.totalDistance,warningsKnown:d.frames.some(f=>f.app&&Object.prototype.hasOwnProperty.call(f.app,'warn'))});
}
function geojson(d){
  if(d?.type!=='Feature'||d.geometry?.type!=='LineString'||!Array.isArray(d.geometry.coordinates))return null;
  if(d.geometry.coordinates.length>50000)throw Error('경로점 50,000개 초과');
  const route=d.geometry.coordinates.map(p=>[N(p[1]),N(p[0])]);if(!route.length||!route.every(pos))throw Error('GeoJSON 좌표 오류');
  const p=d.properties||{},start=validTime(typeof p.startTime==='string'?p.startTime.replace(' UTC','Z').replace(' ','T'):null),km=N(p.totalDistance);
  return {kind:'GeoJSON 경로',point:route[0],route,time:start===null?null:new Date(start).toISOString(),date:start===null?'':new Date(start+9*3600000).toISOString().slice(0,10),duration:N(p.totalTime),distance:km===null?null:km*1000,maxSpeed:N(p.maxHorizontalSpeed),maxAlt:N(p.maxHeight),maxVerticalSpeed:N(p.maxVerticalSpeed),headerPhotoCount:null,note:'시간별 속력·고도·배터리 미포함 · CSV/상세 JSON 필요'};
}
function compare(plan,flight){
  if(!plan||!flight||!Array.isArray(flight.samples)||!flight.samples.length)return null;
  const p=Array.isArray(plan.points)?plan.points:[];const pts=p.length?p.filter(x=>x.photo):((plan.photoPoints||[]).map((point,i)=>({point,index:i+1,height:null,speed:null,photo:true})));
  if(!pts.length)return null;
  let fs=flight.samples.filter(s=>s[9]==='GPSWaypoint');const phase=fs.length?'웨이포인트 비행':'전체 GPS 기록';if(!fs.length)fs=flight.samples;
  const base=pts[0].point,sy=111195,sx=111195*Math.cos(base[0]*rad),xs=fs.map(s=>(s[2]-base[1])*sx),ys=fs.map(s=>(s[1]-base[0])*sy);
  const nearest=point=>{const x=(point[1]-base[1])*sx,y=(point[0]-base[0])*sy;let best=Infinity,i=0;for(let j=0;j<xs.length;j++){let d=(xs[j]-x)**2+(ys[j]-y)**2;if(d<best){best=d;i=j;}}const a=fs[i];return {s:a,d:distance(point,[a[1],a[2]])};};
  const compatible=plan.heightMode==='relativeToStartPoint',matches=pts.map(w=>{const a=nearest(w.point),s=a.s;return {index:w.index,d:a.d,t:s[0],plannedHeight:w.height??null,actualHeight:compatible?s[3]:null,plannedSpeed:w.speed??null,actualSpeed:s[4],error:compatible&&Number.isFinite(w.height)&&Number.isFinite(s[3])&&a.d<=5?s[3]-w.height:null};});
  const all=(p.length?p:plan.route.map((point,i)=>({point,index:i+1}))).map(w=>({index:w.index,d:nearest(w.point).d,photo:!!w.photo}));
  const ds=matches.map(m=>m.d),err=matches.map(m=>m.error).filter(Number.isFinite),abs=err.map(Math.abs),in5=matches.filter(m=>m.d<=5),ordered=in5.filter(m=>Number.isFinite(m.t));let reversals=0;for(let i=1;i<ordered.length;i++)if(ordered[i].t<ordered[i-1].t)reversals++;
  const first=ordered[0]?.t,last=ordered.at(-1)?.t,shoot=Number.isFinite(first)&&Number.isFinite(last)&&last>=first?fs.filter(s=>Number.isFinite(s[0])&&s[0]>=first&&s[0]<=last):[];
  return {planId:plan.id,flightId:flight.id,phase,photoPoints:pts.length,within05:ds.filter(x=>x<=.5).length,within1:ds.filter(x=>x<=1).length,within5:in5.length,median:quantile(ds,.5),max:max(ds),allCount:all.length,allWithin1:all.filter(x=>x.d<=1).length,unmatched:all.filter(x=>x.d>5).map(x=>({index:x.index,d:x.d,photo:x.photo})),reversals,altCount:err.length,altMAE:avg(abs),altP95:quantile(abs,.95),altMax:max(abs),altRMSE:err.length?Math.sqrt(avg(err.map(v=>v*v))):null,shootAvg:avg(shoot.map(s=>s[4])),shootSeconds:shoot.length?last-first:null,firstDistance:plan.point&&flight.point?distance(plan.point,flight.point):null,speedAtPoints:quantile(in5.map(m=>m.actualSpeed),.5),pitchMedian:quantile(shoot.map(s=>s[7]),.5),matches};
}
function choose(plans,flight){
  const scores=plans.map(p=>({p,c:compare(p,flight)})).filter(o=>o.c).map(o=>({...o,score:o.c.within5/o.c.photoPoints})).sort((a,b)=>b.score-a.score||a.c.median-b.c.median);
  const a=scores[0],b=scores[1];if(!a||a.score<.8||(b&&a.score-b.score<.15)||a.c.reversals>Math.max(3,a.c.photoPoints*.08))return {plan:null,scores:scores.map(o=>({id:o.p.id,score:o.score}))};
  return {plan:a.p,result:a.c,scores:scores.map(o=>({id:o.p.id,score:o.score}))};
}
function sameFlight(a,b){if(!a||!b||a.kind==='DJI KMZ 계획'||b.kind==='DJI KMZ 계획')return false;const x=validTime(a.time),y=validTime(b.time);return x!==null&&y!==null&&Math.abs(x-y)<=3000&&Number.isFinite(a.duration)&&Number.isFinite(b.duration)&&Math.abs(a.duration-b.duration)<=2&&pos(a.point)&&pos(b.point)&&distance(a.point,b.point)<=10;}
return {N,pos,normalize,csv,json,geojson,compare,choose,sameFlight,distance,quantile};
});

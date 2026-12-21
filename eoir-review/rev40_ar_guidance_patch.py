from pathlib import Path
from html.parser import HTMLParser
import hashlib, json, re, subprocess, tempfile

base=Path('eoir-evidence/TSD_EOIR_Rev39_candidate.html')
out=Path('eoir-evidence/TSD_EOIR_Rev40_candidate.html')
raw=base.read_bytes(); sha=hashlib.sha256(raw).hexdigest()
expected='f68fe9caeba5c14a45555a2abf5f1b11585821752543864b081da5281e6ff867'
assert sha==expected, 'Rev39 source SHA256 mismatch: '+sha
s=raw.decode('utf-8')

def once(old,new,label):
 global s
 n=s.count(old); assert n==1, label+' anchor count='+str(n)
 s=s.replace(old,new)

once("const job={mode,ready:mode!=='return',height:12,tiles:null,home:mode==='return',missionEnd};",
     "const job={mode,ready:mode!=='return',height:12,tiles:null,home:mode==='return',missionEnd,routeStart:mode==='return'?{lng:flight.point.lng,lat:flight.point.lat}:null};",
     'save RTH route origin')
once("      if(ratio===1){\n        job.mode='land';flight.speed=0;",
     "      if(ratio===1){\n        job.landingApproach={lng:from.lng,lat:from.lat};\n        job.mode='land';flight.speed=0;",
     'save final RTH approach point')
once("$('gimbalModeToggle').onclick=()=>{\n    const map=maps[selectedIndex()];\n    if(map)setGimbal(map.getPitch()<.1?0:-90);\n  };",
     "$('gimbalModeToggle').onclick=()=>{\n    const current=Number($('gimbalPitch').value);\n    if(Number.isFinite(current))setGimbal(current<=-89.9?0:-90);\n  };",
     'gimbal toggle follows displayed HUD angle')

start=s.index('function tsdRthGroundSamples('); end=s.index('\nfunction tsdRthProject(',start)
s=s[:start]+'''function tsdRthGroundSamples(state,count=64,startOverride=null){
 if(!Number.isInteger(count)||count<1||count>1024||!state)return [];
 const j=state.assisted,h=state.home,returning=j?.mode==='return'&&j.ready,landing=j?.mode==='land'&&j.home;
 const p=startOverride||(landing?(j.routeStart||j.landingApproach):state.point);
 if(state.phase!=='air'||!j?.home||(!returning&&!landing)||!p||!h||![p.lng,p.lat,h.lng,h.lat].every(Number.isFinite))return [];
 if(returning&&!Number.isFinite(j.cruise))return [];
 return Array.from({length:count+1},(_,i)=>({lng:p.lng+(h.lng-p.lng)*i/count,lat:p.lat+(h.lat-p.lat)*i/count}));
}'''+s[end:]

anchor='function tsdArMode(state,task){'
assert s.count(anchor)==1
helpers='''function tsdArCenterLine(samples,ground,project){
 if(!Array.isArray(samples)||samples.length<2)return [];
 const runs=[];let run=[];
 for(const p of samples){const q=project(p,ground(p));if(q)run.push(q);else{if(run.length>1)runs.push(run);run=[];}}
 if(run.length>1)runs.push(run);return runs;
}
function tsdArLegSamples(from,to,count=32){
 if(!from||!to||!Number.isInteger(count)||count<2||count>512||![from.lng,from.lat,to.lng,to.lat].every(Number.isFinite))return [];
 return Array.from({length:count+1},(_,i)=>({lng:from.lng+(to.lng-from.lng)*i/count,lat:from.lat+(to.lat-from.lat)*i/count}));
}
'''
s=s.replace(anchor,helpers+anchor)

start=s.index('function tsdArWaypoints('); end=s.index('</script>',start)
s=s[:start]+'''function tsdArWaypoints(task){
 const pts=task?.plan?.points,run=task?.run;
 if(!Array.isArray(pts)||!run||!Number.isInteger(run.index)||run.index<0)return [];
 const index=run.phase==='action'?run.index+1:run.index;
 return pts.slice(index,index+2).map((point,j)=>({point,number:index+j+1,next:j===0}));
}
'''+s[end:]

start_tag='<script id="tsdRev23GroundTrack">'; start=s.index(start_tag); end=s.index('</script>',start)+len('</script>')
track=r'''<script id="tsdRev23GroundTrack">
(()=>{'use strict';const ns='http://www.w3.org/2000/svg';
const layers=['eoWrap','irWrap'].map(id=>{const svg=document.createElementNS(ns,'svg');svg.classList.add('tsdRthOverlay');svg.setAttribute('aria-hidden','true');svg.style.display='none';$(id).append(svg);return svg;});
function add(svg,tag,attrs,label){const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(label!=null)el.textContent=label;svg.append(el);return el;}
function poly(points){return points.map((p,i)=>(i?'L':'M')+p.x.toFixed(1)+' '+p.y.toFixed(1)).join(' ')+' Z';}
function line(points){return points.map((p,i)=>(i?'L':'M')+p.x.toFixed(1)+' '+p.y.toFixed(1)).join(' ');}
function visible(q,w,h){return q&&q.x>=0&&q.x<=w&&q.y>=0&&q.y<=h;}
function edge(q,w,h,direction){
 if(q&&visible(q,w,h))return {x:q.x,y:q.y,edge:false,angle:0};
 let dx=q?.x-w/2,dy=q?.y-h/2;
 if((!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)<1e-5)&&Number.isFinite(direction)){dx=Math.sin(direction*Math.PI/180);dy=-Math.cos(direction*Math.PI/180);}
 if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)<1e-5)return null;
 const t=Math.min((w/2-22)/Math.max(Math.abs(dx),1e-5),(h/2-22)/Math.max(Math.abs(dy),1e-5));
 return {x:w/2+dx*t,y:h/2+dy*t,edge:true,angle:Math.atan2(dy,dx)*180/Math.PI};
}
function homeMark(svg,q,w,h,direction){const p=edge(q,w,h,direction);if(!p)return;if(p.edge)add(svg,'path',{d:'M12 0L-8 -7L-8 7Z',transform:'translate('+p.x+' '+p.y+') rotate('+p.angle+')',class:'tsdArHomeArrow'});add(svg,'circle',{cx:p.x,cy:p.y,r:8,class:'tsdArHome'});add(svg,'text',{x:p.x,y:p.y+4},'H');}
function landingMark(svg,q,w,h,direction){const p=edge(q,w,h,direction);if(!p)return;if(p.edge){add(svg,'path',{d:'M12 0L-8 -7L-8 7Z',transform:'translate('+p.x+' '+p.y+') rotate('+p.angle+')',class:'tsdArHomeArrow'});return;}add(svg,'circle',{cx:p.x,cy:p.y,r:17,class:'tsdArLanding'});add(svg,'circle',{cx:p.x,cy:p.y,r:5,class:'tsdArLandingInner'});add(svg,'path',{d:'M'+(p.x-8)+' '+p.y+'h16 M'+p.x+' '+(p.y-8)+'v16',class:'tsdArLandingCross'});}
function ribbon(svg,samples,ground,project,width=8,future=false){const suffix=future?' tsdArFutureRibbon':'';for(const polygon of tsdArRibbon(samples,ground,project,width))add(svg,'path',{d:poly(polygon),class:'tsdArRibbon'+suffix});const lineSuffix=future?' tsdArFutureCenterline':'';for(const run of tsdArCenterLine(samples,ground,project))add(svg,'path',{d:line(run),class:'tsdArCenterline'+lineSuffix});}
function direction(point,home,bearing){if(!point||!home||!Number.isFinite(bearing))return 0;return ((bearingTo(point,home)-bearing+540)%360)-180;}
function draw(){const mode=tsdArMode(flight,mission);for(let i=0;i<layers.length;i++){
 const svg=layers[i],m=maps[i];svg.replaceChildren();svg.style.display='none';if(mode==='none'||!m||!isVisible(i))continue;
 try{const w=svg.parentElement.clientWidth,h=svg.parentElement.clientHeight,eye=cameraOrigin(m);if(w<2||h<2||!eye)continue;
 const project=(p,z)=>tsdRthProject(eye,p,z,m.getBearing(),m.getPitch(),m.getVerticalFieldOfView(),sensorCrop(i),w,h);
 const tiles=mode==='waypoint'?mission.run?.tiles:flight.assisted?.tiles;if(!tiles)continue;
 const ground=p=>p&&validCoordinates(p.lng,p.lat)?missionGround(p,tiles):NaN;svg.setAttribute('viewBox','0 0 '+w+' '+h);
 if(mode==='return'||mode==='landing'){
  const job=flight.assisted;if(mode==='return'&&!job.routeStart&&flight.point)job.routeStart={lng:flight.point.lng,lat:flight.point.lat};
  const start=mode==='landing'?(job.routeStart||job.landingApproach||flight.point):flight.point;
  ribbon(svg,tsdRthGroundSamples(flight,64,start),ground,project,8,false);
  const home=flight.home,q=home?project(home,ground(home)):null,dir=direction(flight.point,home,m.getBearing());
  if(home)homeMark(svg,q,w,h,dir);if(mode==='landing'&&home)landingMark(svg,q,w,h,dir);
 }else if(mode==='waypoint'){
  const points=tsdArWaypoints(mission),start=flight.point||mission.run?.home,legs=[];
  if(start&&points.length){legs.push({from:start,to:points[0].point,future:false});for(let k=1;k<points.length;k++)legs.push({from:points[k-1].point,to:points[k].point,future:true});}
  for(let k=legs.length-1;k>=0;k--){const leg=legs[k];ribbon(svg,tsdArLegSamples(leg.from,leg.to,32),ground,project,4.5,leg.future);}
  const home=flight.home||mission.run?.home;if(home)homeMark(svg,project(home,ground(home)),w,h,direction(flight.point,home,m.getBearing()));
  for(const item of points.slice().reverse()){const point=item.point,base=mission.plan.altitudeMode==='takeoff'?mission.run.takeoffGround:ground(point),z=base+(point.height??mission.plan.height),q=project(point,z);if(!visible(q,w,h)){
   if(!item.next||!q||!Number.isFinite(q.x)||!Number.isFinite(q.y)||w<48||h<48)continue;
   const p=edge(q,w,h);if(!p||!p.edge)continue;
   add(svg,'path',{d:'M12 0L-8 -7L-8 7Z',transform:'translate('+p.x+' '+p.y+') rotate('+p.angle+')',class:'tsdArMarker tsdArWaypointEdge','data-waypoint':item.number,'data-projection':'edge'});
   const a=p.angle*Math.PI/180;add(svg,'text',{x:p.x-14*Math.cos(a),y:p.y-14*Math.sin(a)+4},item.number);
   continue;
  }
  const x=q.x,y=q.y;add(svg,'path',{d:'M'+x+' '+(y-12)+' L'+(x-11)+' '+(y+8)+' L'+(x+11)+' '+(y+8)+' Z',class:'tsdArMarker'+(item.next?'':' tsdArNext'),'data-waypoint':item.number,'data-projection':'onscreen'});add(svg,'text',{x:x,y:y+4},item.number);}
 }
 if(svg.childElementCount)svg.style.display='';
 }catch(error){svg.style.display='none';}
}}
let previous=0;function tick(now){if(now-previous>=65){previous=now;draw();}requestAnimationFrame(tick);}requestAnimationFrame(tick);
})();
</script>'''
s=s[:start]+track+s[end:]

css=r'''.tsdRthOverlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:4;}
.tsdRthOverlay[hidden]{display:none!important}
.tsdRthOverlay .tsdArRibbon{fill:#32d97d;fill-opacity:.30;stroke:#51e39a;stroke-opacity:.42;stroke-width:1;stroke-linejoin:round;}
.tsdRthOverlay .tsdArFutureRibbon{fill-opacity:.13;stroke-opacity:.28;stroke-dasharray:4 4;}
.tsdRthOverlay .tsdArCenterline{fill:none;stroke:#d8ffe5;stroke-opacity:.68;stroke-width:1.25;stroke-dasharray:5 6;stroke-linecap:round;}
.tsdRthOverlay .tsdArFutureCenterline{stroke-opacity:.38;stroke-dasharray:2 6;}
.tsdRthOverlay .tsdArLanding{fill:none;stroke:#ffd74a;stroke-width:1.7;stroke-dasharray:4 3;}
.tsdRthOverlay .tsdArLandingInner{fill:none;stroke:#fff0a8;stroke-opacity:.92;stroke-width:1.2;}
.tsdRthOverlay .tsdArLandingCross{fill:none;stroke:#ffd74a;stroke-width:1.3;stroke-linecap:round;}
.tsdRthOverlay .tsdArMarker{fill:#17212a;fill-opacity:.55;stroke:#e5eaf0;stroke-width:1.6;stroke-linejoin:round;}
.tsdRthOverlay .tsdArNext{stroke-dasharray:3 3;}
.tsdRthOverlay .tsdArWaypointEdge{fill:#17212a;fill-opacity:.9;stroke:#e5eaf0;stroke-width:1.6;stroke-dasharray:3 2;}
.tsdRthOverlay .tsdArHome{fill:#ffd74a;stroke:#56451d;stroke-width:1;}
.tsdRthOverlay .tsdArHomeArrow{fill:#ffd74a;stroke:#56451d;stroke-width:1;}
.tsdRthOverlay text{font:600 12px sans-serif;fill:white;paint-order:stroke;stroke:#1c252b;stroke-width:2px;text-anchor:middle;}
#tutorialCoach[data-tsd-obstructed="true"]{max-height:min(34dvh,260px)!important;overflow:auto}'''
pattern=re.compile(r'(<style id="tsdRev23Style">)([\s\S]*?)(</style>)')
assert len(pattern.findall(s))==1,'Rev23 style block not unique'
s=pattern.sub(lambda m:m.group(1)+'\n'+css+'\n'+m.group(3),s,count=1)

# Keep the direct-link identity scoped to a single live peer and session.
once('    if (directLink?.negotiation === offer.negotiation && directLink.sender === data.sender) return;',
     '    if (directLink?.negotiation === offer.negotiation && directLink.sender === data.sender && !["failed", "closed"].includes(directLink.peer?.connectionState)) return;',
     'allow retry of terminal same-offer peer')
once('''        connection.receiveUntil = 0;
        peer.close();
      };
      void (async () => {''',
     '''        connection.receiveUntil = 0;
        closeDirect();
      };
      void (async () => {''',
     'detach failed peer before closing')
once('''        await peer.setRemoteDescription({ type: "offer", sdp: offer.sdp });
        const video =''',
     '''        await peer.setRemoteDescription({ type: "offer", sdp: offer.sdp });
        if (!active()) return;
        const video =''',
     'ignore superseded remote description')
once('''              await video.sender.replaceTrack(track);
              connection.video = true;''',
     '''              await video.sender.replaceTrack(track);
              if (!active()) return;
              connection.video = true;''',
     'ignore superseded media attachment')
once('''        const sdp = await directDescription(peer, await peer.createAnswer());
        if (!active() || !sdp) return;''',
     '''        if (!active()) return;
        const answer = await peer.createAnswer();
        if (!active()) return;
        const sdp = await directDescription(peer, answer);
        if (!active()) return;
        if (!sdp) { closeDirect(); return; }''',
     'ignore superseded answer and release missing SDP')
once('''      })().catch(() => { if (active()) connection.peer.close(); });
    } catch { closeDirect(); }''',
     '''      })().catch(() => { if (active()) closeDirect(); });
    } catch { closeDirect(); }''',
     'release peer on asynchronous negotiation failure')

# User requirement: new training missions start on the ground; paused missions resume normally.
once("+(flight.phase!=='air'&&takeoffHeight?' · 이륙 상승 '+takeoffHeight+' m':'');",
     "+(takeoffHeight?' · 이륙 상승 '+takeoffHeight+' m':'');",
     "show takeoff ascent for new mission")
once("const plan=mission.plan, start=flight.point||groundLaunchPoint(map), home=flight.home||start;",
     "const plan=mission.plan, start=flight.point||groundLaunchPoint(map), home=start;",
     "new mission uses local launch as home")
once("const run={phase:'climb',groundLaunch:flight.phase!=='air'&&flight.phase!=='direct',home:",
     "const run={phase:'climb',groundLaunch:true,home:",
     "new mission always climbs")
once("  run.takeoffGround=flight.takeoffGround??ground;\n  if(!Number.isFinite(ground)||!Number.isFinite(run.takeoffGround)){",
     "  run.takeoffGround=ground;\n  if(!Number.isFinite(ground)){",
     "reset takeoff reference to current ground")
once("  const newHome=!flight.home;\n  const airborne=tsdMissionAirborne(flight,ground);\n  if(!airborne){run.takeoffGround=ground;directBrowseView=null;}\n  run.groundLaunch=!airborne;\n  if(!airborne)Object.assign(flight,{phase:'air',point:{lng:start.lng,lat:start.lat},home:run.home,takeoffGround:run.takeoffGround,ground,alt:ground,yaw:map.getBearing(),vs:0,speed:0});\n  else {flight.phase='air';flight.home=run.home;flight.takeoffGround=run.takeoffGround;run.phase='route';}",
     "  // A new training mission always launches from the selected local ground, not the browsing altitude.\n  // A paused mission returns through resumeMission above and retains its airborne position.\n  directBrowseView=null;\n  Object.assign(flight,{phase:'air',directPiloted:false,point:{lng:start.lng,lat:start.lat},home:run.home,takeoffGround:ground,ground,alt:ground,yaw:map.getBearing(),vs:0,speed:0});",
     "enforce ground launch for new training missions only")
once("announceFlight(newHome?'홈 포인트가 기록되었습니다. 임무를 시작합니다.':'임무를 시작합니다.');",
     "announceFlight('홈 포인트가 기록되었습니다. 임무를 시작합니다.');",
     "announce new launch home")

# Camera menu layout: don't re-wrap already constructed option rows as numeric fields.
once(" const field=label.querySelector('input,select');if(!field||['checkbox','radio','range'].includes(field.type)||label.querySelector('small'))continue;",
     " const field=label.querySelector('input,select');if(!field||['checkbox','radio','range'].includes(field.type)||label.querySelector('small')||label.querySelector(':scope > .tsdOptionRow'))continue;",
     'preserve full-width camera option-row hierarchy')
camera_layout=r'''<style id="tsdRev40CameraLayout">
#cameraStrip .tsdOptionRow{display:grid!important;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr) 14px!important;align-items:center;gap:6px!important;width:100%!important;min-width:0!important;white-space:normal!important;padding:5px 8px!important;height:auto!important;}
#cameraStrip .tsdOptionRow>span{min-width:0;max-width:100%;white-space:normal!important;overflow-wrap:anywhere;word-break:normal;line-height:1.3;}
#cameraStrip .tsdOptionRow>span:first-child{text-align:left!important;}
#cameraStrip .tsdOptionRow>span:nth-child(2){text-align:right!important;}
#cameraStrip .tsdOptionRow>span:last-child{text-align:center!important;}
#cameraStrip label:has(>.tsdOptionRow){display:grid!important;grid-template-columns:minmax(0,1fr)!important;align-items:stretch!important;gap:4px!important;width:100%!important;padding:0!important;border:0;background:transparent;}
#cameraStrip :is(#tsdChoicePanel,#tsdExposureChoices,.tsdInlineChoices):not([hidden]){display:grid!important;grid-template-columns:repeat(auto-fit,minmax(min(100%,98px),1fr))!important;width:100%!important;min-width:0!important;align-items:stretch;gap:4px;}
#cameraStrip :is(#tsdChoicePanel,#tsdExposureChoices,.tsdInlineChoices) button{width:100%!important;white-space:normal!important;overflow-wrap:anywhere;word-break:normal;min-width:0!important;height:auto!important;}
#cameraStrip .tsdLeafContent{grid-template-columns:minmax(0,1fr);padding:3px 0 3px 4px;}
#cameraStrip .tsdLeafContent>*{min-width:0;max-width:100%;}
#cameraStrip #tsdCamTabs button{white-space:normal!important;overflow-wrap:anywhere;}
@media(pointer:coarse){#cameraStrip :is(.tsdOptionRow,#tsdChoicePanel button,#tsdExposureChoices button,.tsdInlineChoices button){min-height:40px!important;}}
</style>'''
once('</head>',camera_layout+'\n</head>','camera-only final layout override')


# UI68: user-requested mission limit, mission ribbon width and camera training accordion.
once("id=\"missionHeight\" type=\"number\" min=\"20\" max=\"120\"",
     "id=\"missionHeight\" type=\"number\" min=\"20\" max=\"500\"", 'UI68 change 1')
once("id=\"missionTakeoffHeight\" type=\"number\" min=\"0\" max=\"120\"",
     "id=\"missionTakeoffHeight\" type=\"number\" min=\"0\" max=\"500\"", 'UI68 change 2')
once("id=\"waypointHeight\" type=\"number\" min=\"20\" max=\"120\"",
     "id=\"waypointHeight\" type=\"number\" min=\"20\" max=\"500\"", 'UI68 change 3')
once("경로 고도 20–120 m와 속도",
     "경로 고도 20–500 m와 속도", 'UI68 change 4')
once("  const {pattern,width,length,spacing,heading}=options;",
     "  const {pattern,width,length,spacing,heading}=options;\n  const validHeight=(v,min)=>Number.isFinite(v)&&v>=min&&v<=500;\n  if(!validHeight(options.height,20)||!validHeight(options.takeoffHeight??0,0)||(options.nodes||[]).some(p=>p.height!=null&&!validHeight(p.height,20)))throw Error('임무 고도 허용 범위: 20~500 m · 이륙 상승 0~500 m');", 'UI68 change 5')
once("ground,project,4.5,leg.future);",
     "ground,project,0.9,leg.future);", 'UI68 change 6')
once("#cameraStrip label:has(>.tsdOptionRow){display:grid!important;",
     "#cameraStrip label:has(>.tsdOptionRow):not([style*=\"display: none\"]):not([hidden]){display:grid!important;", 'UI68 change 7')
once("['거리 검증',['zoomTest','zoomTestReadout']]]};",
     "['거리 검증',['zoomTest','zoomTestReadout']],['IR 팔레트 훈련',['palette']],['IR 게인 훈련',['gain']]]};", 'UI68 change 8')
once("function close(){strip.hidden=true;leaf=-1;",
     "function collapseCameraPanels(){d.dispatchEvent(new Event('tsd-camera-collapse'));}\nfunction close(){collapseCameraPanels();strip.hidden=true;leaf=-1;", 'UI68 change 9')
once("b.onclick=function(){leaf=leaf===i?-1:i;render();",
     "b.onclick=function(){collapseCameraPanels();leaf=leaf===i?-1:i;render();", 'UI68 change 10')
once("if(current===b.dataset.tsdTab)return;current=b.dataset.tsdTab;",
     "if(current===b.dataset.tsdTab)return;collapseCameraPanels();current=b.dataset.tsdTab;", 'UI68 change 11')
once("back.addEventListener('click',function(){leaf=-1;",
     "back.addEventListener('click',function(){collapseCameraPanels();leaf=-1;", 'UI68 change 12')
once("strip.hidden=false;trigger.setAttribute('aria-expanded','true');current='exposure';",
     "collapseCameraPanels();strip.hidden=false;trigger.setAttribute('aria-expanded','true');current='exposure';", 'UI68 change 13')
once("if(next!==previous){previous=next;if(camera()==='ir'&&!strip.hidden)",
     "if(next!==previous){collapseCameraPanels();previous=next;if(camera()==='ir'&&!strip.hidden)", 'UI68 change 14')
once("if(!route||route[0]==='ir'&&!ir)return;\n current=route[0];leaf=route[1];render();position();",
     "if(!route)return;\n if(!ir&&id==='palette')route=['training',3];else if(!ir&&id==='gain')route=['training',4];else if(route[0]==='ir'&&!ir)return;\n collapseCameraPanels();current=route[0];leaf=route[1];render();position();", 'UI68 change 15')
once("if(currentDrill[1]==='camera'&&['palette','gain','measure'].includes(selector)&&",
     "if(currentDrill[1]==='camera'&&selector==='measure'&&", 'UI68 change 16')
once("IR 또는 SBS 화면에서 열화상 → 팔레트 → IR 팔레트를 열고 Iron Red를 선택하세요.",
     "IR/SBS에서는 열화상 → 팔레트, WIDE에서는 훈련 → IR 팔레트 훈련을 열고 Iron Red를 선택하세요.", 'UI68 change 17')
once("IR 또는 SBS 화면에서 열화상 → 게인 모드 → IR 게인을 열고 Low를 선택하세요.",
     "IR/SBS에서는 열화상 → 게인 모드, WIDE에서는 훈련 → IR 게인 훈련을 열고 Low를 선택하세요.", 'UI68 change 18')
once("document.getElementById('tsdCamBack').addEventListener('click',e=>{if(active&&!strip.hidden&&panel.style.display!=='none'){e.stopImmediatePropagation();close(true);}},true);refresh();",
     "document.getElementById('tsdCamBack').addEventListener('click',e=>{if(active&&!strip.hidden&&panel.style.display!=='none'){e.stopImmediatePropagation();close(true);}},true);document.addEventListener('tsd-camera-collapse',()=>{if(active)close();});refresh();", 'UI68 change 19')
once("window.tsdExposure={snapshot,filter,grain,tint,sample};apply();",
     "d.addEventListener('tsd-camera-collapse',()=>{if(choice)closeChoice();});\nwindow.tsdExposure={snapshot,filter,grain,tint,sample};apply();", 'UI68 change 20')
once("d.addEventListener('keydown',e=>{if(e.key==='Escape'&&active&&!strip.hidden){e.stopImmediatePropagation();active=null;refresh();}},true);refresh();",
     "d.addEventListener('keydown',e=>{if(e.key==='Escape'&&active&&!strip.hidden){e.stopImmediatePropagation();active=null;refresh();}},true);d.addEventListener('tsd-camera-collapse',()=>{if(active){active=null;refresh();}});refresh();", 'UI68 change 21')
once("window.tsdVideo={settings,refresh:render};const obs=",
     "window.tsdVideo={settings,refresh:render};d.addEventListener('tsd-camera-collapse',()=>{if(open){open=null;render();}});const obs=", 'UI68 change 22')


# Pilot 2 manual p.69: palette and gain direct entry in IR camera view.
once("<button id=\"cameraSettings\" aria-expanded=\"false\"",
     "<div id=\"tsdThermalShortcuts\" hidden role=\"group\" aria-label=\"IR 카메라 설정 바로가기\"><button id=\"tsdPaletteOpen\" type=\"button\" aria-controls=\"cameraStrip\" aria-expanded=\"false\" title=\"IR 팔레트 선택\">팔레트</button><button id=\"tsdGainOpen\" type=\"button\" aria-controls=\"cameraStrip\" aria-expanded=\"false\" title=\"IR 게인 모드 선택\">게인</button></div>\n<button id=\"cameraSettings\" aria-expanded=\"false\"", 'IR shortcut 1')
once("function render(){var ir=irAvailable();",
     "function syncThermalShortcuts(){var ir=camera()==='ir';d.getElementById('tsdThermalShortcuts').hidden=!ir;['palette','gain'].forEach(function(id,i){var b=d.getElementById(i===0?'tsdPaletteOpen':'tsdGainOpen'),select=d.getElementById(id);b.textContent=(i===0?'팔레트 ':'게인 ')+(select.selectedOptions[0]?.textContent||'—');b.setAttribute('aria-expanded',String(ir&&!strip.hidden&&current==='ir'&&leaf===i));});}\nfunction render(){var ir=irAvailable();", 'IR shortcut 2')
once("menu.appendChild(group);});}\nfunction position()",
     "menu.appendChild(group);});syncThermalShortcuts();}\nfunction position()", 'IR shortcut 3')
once("function close(){collapseCameraPanels();strip.hidden=true;leaf=-1;trigger.setAttribute('aria-expanded','false');d.getElementById('tsdExposureOpen').setAttribute('aria-expanded','false');}",
     "function close(){collapseCameraPanels();strip.hidden=true;leaf=-1;trigger.setAttribute('aria-expanded','false');d.getElementById('tsdExposureOpen').setAttribute('aria-expanded','false');syncThermalShortcuts();}", 'IR shortcut 4')
once("var previous=camera()+'|'+irAvailable();",
     "['tsdPaletteOpen','tsdGainOpen'].forEach(function(id,i){d.getElementById(id).addEventListener('click',function(){if(camera()!=='ir')return;if(!strip.hidden&&current==='ir'&&leaf===i){close();return;}collapseCameraPanels();strip.hidden=false;trigger.setAttribute('aria-expanded','true');current='ir';leaf=i;render();position();var row=strip.querySelector('[data-thermal-field=\"'+(i===0?'palette':'gain')+'\"]');if(row&&row.getAttribute('aria-expanded')!=='true')row.click();syncThermalShortcuts();});});\n['palette','gain'].forEach(function(id){d.getElementById(id).addEventListener('change',syncThermalShortcuts);});\nvar previous=camera()+'|'+irAvailable();", 'IR shortcut 5')
once("#wide,#zoomCamera,#irCamera,#tsdExposureOpen'))close();",
     "#wide,#zoomCamera,#irCamera,#tsdExposureOpen,#tsdThermalShortcuts'))close();", 'IR shortcut 6')
once("tsdExposureOpen:'cameraStrip',coordinateOpen:",
     "tsdExposureOpen:'cameraStrip',tsdPaletteOpen:'cameraStrip',tsdGainOpen:'cameraStrip',coordinateOpen:", 'IR shortcut 7')
once("button==='pilotPoi'||button==='playback')continue;",
     "button==='pilotPoi'||button==='playback'||button==='tsdPaletteOpen'||button==='tsdGainOpen')continue;", 'IR shortcut 8')
once("#cameraStrip .tsdOptionRow{display:grid!important;",
     "#flightBar:has(#tsdThermalShortcuts:not([hidden])) #tsdExposureOpen[hidden]{display:none!important;}\n#tsdThermalShortcuts[hidden]{display:none!important;}\n#tsdThermalShortcuts:not([hidden]){display:flex;gap:4px;flex:0 0 192px;width:192px;min-width:0;}\n#tsdThermalShortcuts button{flex:1;min-width:0;white-space:normal;overflow-wrap:anywhere;color:white;background:#1c3874;border:1px solid #8ba6d9;min-height:29px;line-height:1.15;font-size:11px;}\n#tsdThermalShortcuts button[aria-expanded=true]{background:#194cb9;color:white;}\n@media(max-width:600px){#tsdThermalShortcuts:not([hidden]){flex-basis:155px;width:155px;}}\n#cameraStrip .tsdOptionRow{display:grid!important;", 'IR shortcut 9')

# Pilot 2 flight-route information: distinguish planned photo actions from saved image count.
once("  $('missionStats').value=missionTypes[plan.pattern]+' · '+Math.round(plan.distance)+' m · 경로 약 '+Math.ceil(seconds)+'초';",
     "  $('missionStats').value=missionTypes[plan.pattern]+' · '+Math.round(plan.distance)+' m · 경로 약 '+Math.ceil(seconds)+'초'+(plan.pattern==='waypoint'?' · 웨이포인트 '+plan.points.length+'개 · 예정 촬영 '+plan.points.filter(p=>p.photo===true).length+'회':'');", 'show waypoint and scheduled photo-action counts')


# UI81: reuse the actual common homepage header and hero stylesheet.
import re
site=Path('simulator.html').read_text(encoding='utf-8')
common=Path('tsd-aero-common.css').read_text(encoding='utf-8').split('/* Public EO/IR presentation:')[0]
match=re.search(r'<header data-tsd-common-header[\s\S]*?</header>',site)
assert match and 'Compact unified hero' in common, 'common site header source unavailable'
header=match.group().replace('href="#technology" id="servicesLink" aria-current="page"','href="./simulator.html"').replace('href="./','href="https://lwhfpv.github.io/TSD-FPV/')
hero='<section data-tsd-common-hero class="tsdEoirHero" aria-labelledby="tsdEoirPageTitle"><div class="wrap heroInner"><h1 id="tsdEoirPageTitle">EO·IR 수색 훈련</h1></div></section>'
before_scripts=re.findall(r'<script(?:\s[^>]*)?>[\s\S]*?</script>',s,flags=re.I)
once('</head>\n<body>\n<section id="admin"', '<style id="tsdEoirCommonHeaderStyle">\n'+common+'\n#admin .adminHead{justify-content:flex-end}#admin .adminHead>span{margin-left:0;margin-right:auto}\n</style>\n</head>\n<body>\n'+header+'\n'+hero+'\n<section id="admin"', 'reuse common site header and banner')
once('<a class="tsdBrand" href="https://lwhfpv.github.io/TSD-FPV/" aria-label="TSD 메인 페이지">TSD</a><strong>EO·IR 수색 훈련 <span>V24.11.5</span></strong><span>훈련 통제</span>', '<span>훈련 통제</span>', 'remove duplicate internal page title only')
once('<title>TSD EO/IR Rev36 · 촬영 저장 복구 보완 후보</title>', '<title>EO·IR 수색 훈련 | TSD Aero Systems</title>', 'align document title')
assert re.findall(r'<script(?:\s[^>]*)?>[\s\S]*?</script>',s,flags=re.I)==before_scripts, 'header must not change simulator or authentication JavaScript'
assert s.count('id="tsdEoirPageTitle"')==1 and s.count('id="tutorialOpen"')==1 and s.count('id="adminToggle"')==1

# 8-07-06-06-07-04: preserve a visible launch action outside the lesson scroll region.
once('   <button type="button" id="tutorialLocate">화면에서 단계별 실습</button>\n', '', 'remove launch from long lesson body')
once(' </div>\n</dialog>\n<aside id="tutorialCoach"', ' </div>\n <div id="tutorialAction" class="tutorialAction"><button type="button" id="tutorialLocate">화면에서 단계별 실습</button></div>\n</dialog>\n<aside id="tutorialCoach"', 'insert fixed tutorial action row')
once("    $('tutorialLesson').hidden=!lesson;", "    $('tutorialLesson').hidden=!lesson;\n    $('tutorialAction').hidden=!lesson;", 'hide launch when no lesson matches')
tutorial_css=r'''<style id="tsdTutorialViewportFix">
/* Keep the established shared settings width; only constrain tutorial vertical layout. */
#tutorialDialog.tsdSettingsPopup[open]{
 --tutorial-vh:100vh;
 --tutorial-top:clamp(8px,var(--tsd-popup-top,100px),max(8px,calc(var(--tutorial-vh) - 240px)));
 display:flex!important;flex-direction:column;min-height:0!important;
 top:var(--tutorial-top)!important;max-height:calc(var(--tutorial-vh) - var(--tutorial-top) - 8px)!important;
 overflow:hidden!important;
}
@supports(height:100dvh){#tutorialDialog.tsdSettingsPopup[open]{--tutorial-vh:100dvh}}
#tutorialDialog[open]>.dialogHead{position:relative;top:auto;flex:0 0 auto;min-width:0}
#tutorialDialog[open]>.tutorialLayout{flex:1 1 auto;min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;align-content:start}
#tutorialDialog[open]>.tutorialAction{flex:0 0 auto;padding:6px 8px 8px;box-sizing:border-box;border-top:1px solid var(--line);background:var(--panel)}
#tutorialDialog[open]>.tutorialAction[hidden]{display:none!important}
#tutorialDialog #tutorialLocate{display:block;width:100%;min-height:36px;white-space:normal!important}
@media(pointer:coarse){#tutorialDialog #tutorialLocate{min-height:44px}}
</style>'''
once('</head>\n<body>', tutorial_css+'\n</head>\n<body>', 'tutorial action viewport layout')
assert s.count('id="tutorialLocate"')==1 and s.count('id="tutorialAction"')==1
assert s.index('id="tutorialAction"')>s.index('id="tutorialResult"')

# 8-07-06-06-07-05: transplant lease-scoped JPEG continuity from the UI80 review.
# The Rev40 stale-peer guards remain intact; QR API transport is unchanged.
once("    stopTrack() {\n      clearPanes();\n      try { videoTrack?.stop(); } catch {}\n      videoTrack = null;", "    stopTrack(preserveFallback = false) {\n      try { videoTrack?.stop(); } catch {}\n      videoTrack = null;\n      // A failed direct peer must not cancel the authenticated HTTPS fallback.\n      if (preserveFallback) return;\n      clearPanes();", "preserve JPEG work and cached panes on direct-only teardown")
once("  function closeDirect() {\n    const previous = directLink;\n    directLink = null;\n    previous?.peer.close();\n    if (previous) view.stopTrack();\n  }", "  function closeDirect(preserveFallback = false) {\n    const previous = directLink;\n    directLink = null;\n    previous?.peer.close();\n    if (previous) view.stopTrack(Boolean(preserveFallback && session &&\n      relayVideoLeaseActive(videoLease, session, previous.sender, performance.now())));\n  }", "retain fallback only within live matching authenticated lease")
once("      closeDirect();\n      return;\n    }\n    if (directLink?.negotiation === offer.negotiation", "      closeDirect(!data.sender || data.sender === directLink?.sender);\n      return;\n    }\n    if (directLink?.negotiation === offer.negotiation", "retain fallback for incomplete poll from same sender")
once("    closeDirect();\n    try {\n      const peer = directInputPeer();", "    closeDirect(data.sender === directLink?.sender);\n    try {\n      const peer = directInputPeer();", "retain fallback across same sender renegotiation only")
once("        connection.receiveUntil = 0;\n        closeDirect();\n      };\n      void (async () => {", "        connection.receiveUntil = 0;\n        closeDirect(true);\n      };\n      void (async () => {", "terminal direct peer does not cancel JPEG")
once("if (!sdp) { closeDirect(); return; }", "if (!sdp) { closeDirect(true); return; }", "missing SDP direct-only teardown")
once("      })().catch(() => { if (active()) closeDirect(); });\n    } catch { closeDirect(); }", "      })().catch(() => { if (active()) closeDirect(true); });\n    } catch { closeDirect(true); }", "failed negotiation direct-only teardown")
once("          if (!blob || blob.size > 100000) {pressured=true;qrDiagnostics.snapshotFailures++;return;}", "          if (!blob || blob.size > 100000) {pressured=true;qrDiagnostics.snapshotFailures++;return;}\n          // Encoding can consume the remaining freshness budget; do not send stale imagery.\n          if (performance.now()-at > relayFrameMaxAgeMs) {pressured=true;qrDiagnostics.staleEncoded=(qrDiagnostics.staleEncoded||0)+1;return;}", "drop expired JPEG before base64 conversion")
once("          if (!image) {pressured=true;return;}", "          if (!image) {pressured=true;return;}\n          // Recheck after asynchronous base64 conversion, immediately before network work.\n          if (performance.now()-at > relayFrameMaxAgeMs) {pressured=true;qrDiagnostics.staleEncoded=(qrDiagnostics.staleEncoded||0)+1;return;}", "drop expired JPEG before POST")

# 8-07-06-06-07-05-06-03: reduce healthy JPEG cadence; keep direct transport and recording untouched.
once("const fastSnapshotInterval = relayLowPower ? 240 : 120;", "const fastSnapshotInterval = relayLowPower ? 240 : 120;\n// Healthy desktop JPEG fallback: lower cadence delay without changing low-power, recording or pressure fallback.\nfunction relayJpegCadence(lowPower, fast, pressure, recording) {\n  const base = lowPower ? 320 : 180;\n  const burst = lowPower ? 240 : 120;\n  if (recording) return Math.max(base, 250);\n  if (lowPower || pressure >= 2) return fast && pressure < 2 ? burst : base;\n  return fast ? 90 : 120;\n}", 'adaptive JPEG cadence helper')
once("  const jpegInterval = () => dualRecording()?Math.max(snapshotInterval,250):(fastFallback ? fastSnapshotInterval : snapshotInterval);", "  const jpegInterval = () => relayJpegCadence(relayLowPower, fastFallback, jpegPressure, dualRecording());", 'adaptive JPEG cadence integration')
# Execute the actual inserted helper against all cadence states before candidate output.
_cadence_start=s.index('function relayJpegCadence(')
_cadence_end=s.index('\n}',_cadence_start)+2
_cadence_js=s[_cadence_start:_cadence_end]
subprocess.run(['node','-e',_cadence_js+"\nconst assert=require('node:assert/strict');let n=0;for(const low of [false,true])for(const fast of [false,true])for(const pressure of [0,1,2,4])for(const recording of [false,true]){const expected=recording?(low?320:250):pressure>=2?(low?320:180):low?(fast?240:320):(fast?90:120);assert.equal(relayJpegCadence(low,fast,pressure,recording),expected);n++;}console.log('JPEG cadence states '+n+'/'+n);"],check=True)


# 8-07-06-06-07-05-06-09: bound dual-pane capture stalls without changing camera, QR or recording.
once("function createViewRelay(eoir, isActive, directMedia) {", "function relayCanCompleteDual(frame, cache, session, revision, now, recording) {\n  if (!frame?.dual || frame.review || frame.indices.length!==2 ||\n      frame.session!==session || frame.revision!==revision ||\n      frame.remaining.size!==1 || now-frame.started<120 || now>=frame.until) return false;\n  const maxAge=recording?500:250;\n  return frame.indices.every(i=>{\n    const pane=cache[i];\n    return pane?.session===session && pane.revision===revision &&\n      now-pane.at>=0 && now-pane.at<=maxAge &&\n      (frame.remaining.has(i) || pane.at>=frame.started);\n  });\n}\nfunction createViewRelay(eoir, isActive, directMedia) {", 'bounded dual-pane freshness helper')
once("      // A dual recording may delay one map. Reuse only a recent, same-session pane;\n      // never synthesize a complete frame when neither pane has rendered this cycle.\n      if (pending && pending.dual && now-pending.started>=120 && now<pending.until &&\n          pending.remaining.size===1 && pending.session===session && pending.revision===revision && dualRecording() &&\n          pending.indices.every(i=>paneCache[i]?.session===session && paneCache[i].revision===revision &&\n            now-paneCache[i].at>=0 && now-paneCache[i].at<=500)) {", "      // A slow map may block the other pane. Only reuse one recent, same-session pane.\n      // A fresh pane from this capture is mandatory; never publish two cached panes.\n      if (relayCanCompleteDual(pending, paneCache, session, revision, now, dualRecording())) {", 'allow fresh one-pane completion outside recording')
once("dual: !review && indices.length===2 && dualRecording(), remaining: new Set(indices)", "dual: !review && indices.length===2, remaining: new Set(indices)", 'enable bounded dual-pane fallback for live preview')
_dual_start=s.index('function relayCanCompleteDual(')
_dual_end=s.index('\n}',_dual_start)+2
subprocess.run(['node','-e',s[_dual_start:_dual_end]+"\nconst assert=require('node:assert/strict');\nconst session={},other={},revision=7,now=1000;\nconst base={dual:true,review:false,indices:[0,1],session,revision,remaining:new Set([1]),started:850,until:1850};\nconst p=(at=900,s=session,r=revision)=>({session:s,revision:r,at});\nconst ok=(frame=base,cache=[p(),p(800)],t=now,rec=false)=>relayCanCompleteDual(frame,cache,session,revision,t,rec);\nconst cases=[\n[ok(),true],[ok({...base,remaining:new Set([0])},[p(800),p()]),true],\n[ok(base,[p(),p(749)]),false],[ok(base,[p(),p(500)],now,true),true],\n[ok(base,[p(),p(499)],now,true),false],[ok(base,[p(849),p(800)]),false],\n[ok(base,[p(),p(1001)]),false],[ok(base,[p(),p(800,other)]),false],\n[ok(base,[p(),p(800,session,8)]),false],[ok(base,[p(),null]),false],\n[ok({...base,remaining:new Set([0,1])}),false],[ok({...base,remaining:new Set()}),false],\n[ok({...base,dual:false}),false],[ok({...base,review:true}),false],\n[ok({...base,session:other}),false],[ok({...base,revision:8}),false],\n[ok({...base,started:881}),false],[ok({...base,until:1000}),false],\n[ok(null),false],[ok({...base,indices:[0]}),false]];\ncases.forEach(([got,want],i)=>assert.equal(got,want,'dual frame case '+(i+1)));\nconsole.log('Dual pane bounded freshness '+cases.length+'/'+cases.length);"],check=True)

out.write_bytes(s.encode('utf-8'))
class Parser(HTMLParser):
 def __init__(self):super().__init__();self.scripts=[];self.current=None
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='script' and 'src' not in a and a.get('type','') in ('','text/javascript','application/javascript','module'):self.current=[]
 def handle_data(self,data):
  if self.current is not None:self.current.append(data)
 def handle_endtag(self,tag):
  if tag=='script' and self.current is not None:self.scripts.append(''.join(self.current));self.current=None
parser=Parser();parser.feed(s)
with tempfile.TemporaryDirectory() as tmp:
 for i,js in enumerate(parser.scripts):
  p=Path(tmp)/('inline-'+str(i)+'.js');p.write_text(js,encoding='utf-8');subprocess.run(['node','--check',str(p)],check=True)
report={'base_sha256':sha,'candidate_sha256':hashlib.sha256(out.read_bytes()).hexdigest(),'bytes':out.stat().st_size,'inline_javascript_scripts_checked':len(parser.scripts),'changes':['RTH route origin and final-approach point retained through landing','waypoint first-leg corridor from current aircraft position to next waypoint','future waypoint leg uses subdued dashed corridor','next waypoint marker advances after waypoint action','home-point edge arrow','landing target ring and crosshair','RTH ribbon centerline','WebRTC failed-peer release and stale negotiation guards','new training mission ground launch','camera option-row full-width hierarchy and wrapping','tutorial launch outside scroll region and viewport constrained dialog'],'scope':'simulated AR route guidance; no DJI obstacle-avoidance algorithm, physical mobile connection, or real flight validation'}
Path('eoir-evidence/rev40-build.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
print(json.dumps(report,ensure_ascii=False,indent=2))

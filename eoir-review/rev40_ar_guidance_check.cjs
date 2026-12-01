const {chromium}=require('playwright');
const fs=require('node:fs');
(async()=>{
  const browser=await chromium.launch({headless:true});
  const evidence=[];
  for(const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile-viewport',{width:390,height:844}]]){
    const context=await browser.newContext({viewport,serviceWorkers:'block',isMobile:name!=='desktop',hasTouch:name!=='desktop'});
    const errors=[];
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='127.0.0.1'||['data:','blob:','about:'].includes(url.protocol))return route.continue();
      return route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(String(error)));
    const results=[];
    const check=async(label,fn)=>{try{await fn();results.push({label,status:'pass'});}catch(error){results.push({label,status:'fail',error:String(error)});}};
    await page.goto('http://127.0.0.1:8765/eoir-evidence/TSD_EOIR_Rev40_candidate.html',{waitUntil:'domcontentloaded',timeout:90000});
    await page.locator('#stage').waitFor({state:'visible',timeout:15000});
    await page.waitForFunction(()=>typeof maps!=='undefined'&&maps.length===2&&maps[0]&&typeof maps[0].getVerticalFieldOfView==='function',undefined,{timeout:15000});
    await page.locator('#eoWrap .tsdRthOverlay').waitFor({state:'attached',timeout:15000});
    await page.locator('#wide').click({timeout:10000}).catch(()=>{});

    await check('tutorial launch stays visible at normal and reduced viewport heights',async()=>{
      const measurements=[];
      try{
        await page.locator('#tutorialOpen').click({timeout:10000});
        await page.locator('#tutorialDialog').waitFor({state:'visible'});
        for(const height of [viewport.height,Math.min(viewport.height,560)]){
          await page.setViewportSize({width:viewport.width,height});
          const measure=()=>page.evaluate(()=>{
            const dialog=document.querySelector('#tutorialDialog'),body=dialog.querySelector('.tutorialLayout'),action=dialog.querySelector('#tutorialAction'),button=dialog.querySelector('#tutorialLocate');
            const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
            const b=rect(button),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
            return {viewport:{width:innerWidth,height:innerHeight},dialog:rect(dialog),body:rect(body),action:rect(action),button:b,scrollTop:body.scrollTop,scrollMax:body.scrollHeight-body.clientHeight,actionOutsideScroll:action.parentElement===dialog&&!body.contains(button),hit:!!hit&&button.contains(hit)};
          });
          const assertVisible=m=>{
            const b=m.button,d=m.dialog,v=m.viewport;
            if(!m.actionOutsideScroll||!m.hit||b.width<=0||b.height<=0||d.left< -1||d.top< -1||d.right>v.width+1||d.bottom>v.height+1||b.left<d.left-1||b.top<d.top-1||b.right>d.right+1||b.bottom>d.bottom+1)throw Error('tutorial bounds: '+JSON.stringify(m));
          };
          await page.locator('#tutorialDialog .tutorialLayout').evaluate(el=>{el.scrollTop=0;});
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          const top=await measure();assertVisible(top);
          await page.locator('#tutorialDialog .tutorialLayout').evaluate(el=>{el.scrollTop=el.scrollHeight;});
          const bottom=await measure();assertVisible(bottom);
          if(Math.abs(top.button.top-bottom.button.top)>1)throw Error('launch moved with lesson scroll: '+JSON.stringify({top,bottom}));
          measurements.push({height,top,bottom});
        }
        await page.locator('#tutorialLocate').click({timeout:10000});
        await page.locator('#tutorialCoach').waitFor({state:'visible'});
        await page.locator('#tutorialDialog').waitFor({state:'hidden'});
        await page.locator('#tutorialCoachClose').click({timeout:10000});
        await page.locator('#tutorialCoach').waitFor({state:'hidden'});
      }finally{
        fs.writeFileSync('eoir-evidence/'+name+'-tutorial-launch-bounds.json',JSON.stringify(measurements,null,2));
        await page.setViewportSize(viewport);
        if(await page.locator('#tutorialCoach').isVisible())await page.locator('#tutorialCoachClose').click({timeout:10000});
        if(await page.locator('#tutorialDialog').isVisible())await page.keyboard.press('Escape');
      }
    });

    await check('RTH route corridor and centerline render',async()=>{
      await page.evaluate(()=>{
        const map=maps[0],center=map.getCenter(),start={lng:center.lng,lat:center.lat},home=offsetPoint(start,0,100);
        advanceAssistedFlight=()=>{};advanceMission=()=>{};updateFlightAssist=()=>{};
        cameraOrigin=()=>({lng:flight.point.lng,lat:flight.point.lat,alt:flight.alt});
        missionGround=()=>0;sensorCrop=()=>1;
        pendingDepartureView=null;directBrowseView=null;
        Object.assign(flight,{phase:'air',point:start,home,alt:80,ground:0,yaw:0,course:0,speed:0,vs:0,assisted:{mode:'return',ready:true,home:true,tiles:{},cruise:80,routeStart:start}});
        mission.state='empty';mission.plan=null;mission.run=null;
        map.setBearing(0);map.setPitch(55);
      });
      await page.waitForFunction(()=>{const svg=document.querySelector('#eoWrap .tsdRthOverlay');return svg&&svg.style.display!=='none'&&svg.querySelectorAll('.tsdArRibbon').length>0&&svg.querySelectorAll('.tsdArCenterline').length>0;},undefined,{timeout:15000});
      await page.screenshot({path:'eoir-evidence/'+name+'-rev40-rth-route.png'});
    });

    await check('RTH final approach remains visible with landing target',async()=>{
      await page.evaluate(()=>{
        const home={...flight.home};
        flight.point=home;flight.alt=80;flight.assisted.mode='land';flight.assisted.landingApproach=offsetPoint(home,0,-20);
        maps[0].setCenter([home.lng,home.lat]);maps[0].setPitch(0);
      });
      await page.waitForFunction(()=>{const svg=document.querySelector('#eoWrap .tsdRthOverlay');return svg&&svg.style.display!=='none'&&svg.querySelectorAll('.tsdArRibbon').length>0&&svg.querySelectorAll('.tsdArLanding').length===1&&svg.querySelectorAll('.tsdArLandingCross').length===1;},undefined,{timeout:15000});
      const retained=await page.evaluate(()=>{const route=tsdRthGroundSamples(flight,64);return {first:route[0],last:route.at(-1),origin:flight.assisted.routeStart,home:flight.home};});
      if(!retained.first||Math.abs(retained.first.lng-retained.origin.lng)>1e-9||Math.abs(retained.last.lng-retained.home.lng)>1e-9)throw Error('full RTH route was not retained through landing: '+JSON.stringify(retained));
      await page.screenshot({path:'eoir-evidence/'+name+'-rev40-rth-landing.png'});
    });

    await check('first waypoint route and following waypoint guidance render',async()=>{
      await page.evaluate(()=>{
        const start={...flight.point},wp1=offsetPoint(start,0,100),wp2=offsetPoint(start,0,150);
        flight.assisted=null;flight.home=start;flight.point=start;flight.alt=80;flight.ground=0;flight.phase='air';
        maps[0].setCenter([start.lng,start.lat]);maps[0].setPitch(55);
        mission.state='running';mission.plan={points:[{...wp1,height:20},{...wp2,height:20}],altitudeMode:'takeoff',height:20};
        mission.run={phase:'climb',index:0,home:start,takeoffGround:0,tiles:{}};
      });
      await page.waitForFunction(()=>{const svg=document.querySelector('#eoWrap .tsdRthOverlay');return svg&&svg.style.display!=='none'&&svg.querySelectorAll('.tsdArRibbon').length>=2&&svg.querySelectorAll('.tsdArCenterline').length>=2&&svg.querySelectorAll('.tsdArMarker').length>=2;},undefined,{timeout:15000});
      await page.screenshot({path:'eoir-evidence/'+name+'-rev40-waypoint-route.png'});
    });

    await check('reached waypoint advances projected next marker',async()=>{
      await page.evaluate(()=>{
        const reached=mission.plan.points[0];flight.point={lng:reached.lng,lat:reached.lat};
        maps[0].setCenter([reached.lng,reached.lat]);mission.run.phase='action';
      });
      try{
      await page.waitForFunction(()=>{const svg=document.querySelector('#eoWrap .tsdRthOverlay');const labels=[...svg.querySelectorAll('text')].map(x=>x.textContent);return svg&&svg.querySelectorAll('.tsdArMarker').length===1&&labels.includes('2')&&!labels.includes('1');},undefined,{timeout:15000});
      }catch(error){
        const diagnostic=await page.evaluate(()=>{
          const svg=document.querySelector('#eoWrap .tsdRthOverlay'),m=maps[0],eye=cameraOrigin(m),w=svg.parentElement.clientWidth,h=svg.parentElement.clientHeight;
          return {phase:mission.run?.phase,index:mission.run?.index,point:flight.point,alt:flight.alt,eye,bearing:m.getBearing(),pitch:m.getPitch(),fov:m.getVerticalFieldOfView(),crop:sensorCrop(0),w,h,visible:isVisible(0),display:svg.style.display,labels:[...svg.querySelectorAll('text')].map(x=>x.textContent),markers:svg.querySelectorAll('.tsdArMarker').length,points:tsdArWaypoints(mission).map(item=>({number:item.number,point:item.point,projected:tsdRthProject(eye,item.point,mission.run.takeoffGround+(item.point.height??mission.plan.height),m.getBearing(),m.getPitch(),m.getVerticalFieldOfView(),sensorCrop(0),w,h)}))};
        });
        fs.writeFileSync('eoir-evidence/'+name+'-waypoint-action-failure.json',JSON.stringify(diagnostic,null,2));
        await page.screenshot({path:'eoir-evidence/'+name+'-waypoint-action-failure.png'});
        throw Error(String(error)+'; projection diagnostic: '+JSON.stringify(diagnostic));
      }
      await page.screenshot({path:'eoir-evidence/'+name+'-rev40-waypoint-action.png'});
      const verifyProjection=async(expected)=>{
        await page.waitForFunction(expected=>{
          const svg=document.querySelector('#eoWrap .tsdRthOverlay'),m=maps[0],eye=cameraOrigin(m),w=svg.parentElement.clientWidth,h=svg.parentElement.clientHeight;
          const item=tsdArWaypoints(mission)[0],q=tsdRthProject(eye,item.point,mission.run.takeoffGround+(item.point.height??mission.plan.height),m.getBearing(),m.getPitch(),m.getVerticalFieldOfView(),sensorCrop(0),w,h);
          if(!q||!Number.isFinite(q.x)||!Number.isFinite(q.y))return false;
          const inside=q.x>=0&&q.x<=w&&q.y>=0&&q.y<=h;
          const markers=svg.querySelectorAll('.tsdArMarker'),marker=markers[0];
          if(inside!==(expected==='onscreen')||markers.length!==1||marker.dataset.waypoint!=='2'||marker.dataset.projection!==expected||marker.classList.contains('tsdArWaypointEdge')!==(expected==='edge'))return false;
          if(expected==='edge'){
            const match=marker.getAttribute('transform')?.match(/translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/);
            if(!match)return false;
            const x=Number(match[1]),y=Number(match[2]),angle=Number(match[3]);
            const dx=q.x-w/2,dy=q.y-h/2;
            if(x<21||x>w-21||y<21||y>h-21||Math.min(x,w-x,y,h-y)>23||Math.abs(Math.atan2(dy,dx)*180/Math.PI-angle)>0.01)return false;
          }
          return true;
        },expected,{timeout:15000});
        await page.screenshot({path:'eoir-evidence/'+name+'-waypoint-'+expected+'.png'});
      };
      // Force an in-frame and an out-of-frame projection without changing the mission index.
      // Camera pose is adjusted only in the synthetic test, not in the application.
      await page.evaluate(()=>{flight.alt=55;});
      await verifyProjection('onscreen');
      await page.evaluate(()=>{flight.alt=250;});
      await verifyProjection('edge');
      await page.evaluate(()=>{flight.alt=80;});

    });

    await check('gimbal mode toggle updates HUD angle and telemetry',async()=>{
      await page.evaluate(()=>{
        const map=maps[0],center=map.getCenter(),point={lng:center.lng,lat:center.lat};
        mission.state='empty';mission.plan=null;mission.run=null;
        pendingDepartureView=null;directBrowseView=null;
        Object.assign(flight,{phase:'off',point,home:null,alt:80,ground:0,yaw:0,course:0,speed:0,vs:0,assisted:null});
        map.setBearing(0);map.setPitch(55);
        // Offline test blocks imagery: provide an explicit opaque pixel-probe fixture.
        // Leave camera motion, HUD and actual recovery logic intact.
        window.__tsdProbeFixture={mode:'opaque',reads:0};
        sensorFrameProbe={clearRect(){},drawImage(){},getImageData(){
          const f=window.__tsdProbeFixture;f.reads++;
          const data=new Uint8ClampedArray(8*8*4);
          if(f.mode==='opaque')for(let i=3;i<data.length;i+=4)data[i]=255;
          return {data};
        }};
        if(!setGimbal(-35))throw Error('gimbal setup rejected by simulator state');
      });
      const angle=()=>page.locator('#gimbalPitch').inputValue().then(Number);
      // Keep the existing 0.2 degree target tolerance, but read camera, slider and HUD in the same frame.
      // String.includes('0°') also matches '-90°'; parse the actual gimbal field instead.
      const readAngle=()=>page.evaluate(()=>{
        const slider=Number($('gimbalPitch').value),telemetry=$('cameraTelemetry').textContent;
        const hud=Number(telemetry.match(/^짐벌\s+(-?\d+(?:\.\d+)?)°/)?.[1]);
        const output=Number($('gimbalValue').value.match(/^(-?\d+(?:\.\d+)?)°$/)?.[1]);
        const pitch=maps[selectedIndex()]?.getPitch()-90;
        return {slider,hud,output,pitch,telemetry,recovery:$('cameraRecovery').value,probeReads:window.__tsdProbeFixture?.reads,pendingFrame:!!pendingSensorFrame,pending:!!pendingDepartureView,direct:!!directBrowseView,phase:flight.phase,selected:selectedIndex()};
      });
      const valid=(x,target)=>[x.slider,x.hud,x.output,x.pitch].every(v=>Number.isFinite(v)&&Math.abs(v-target)<0.2)&&Math.abs(x.hud-x.slider)<0.11&&Math.abs(x.output-x.slider)<0.11;
      const waitAngle=async(target,stage)=>{
        const deadline=Date.now()+12000;let stableSince=0,first=null,last=null;
        do{
          last=await readAngle();if(!first)first=last;
          if(valid(last,target)){if(!stableSince)stableSince=Date.now();if(Date.now()-stableSince>=250)return;}
          else stableSince=0;
          await page.waitForTimeout(40);
        }while(Date.now()<deadline);
        throw Error(stage+': '+JSON.stringify({target,first,last,stableMs:stableSince?Date.now()-stableSince:0}));
      };
      const initial=await angle();
      const expected=initial<=-89.9?0:-90;
      await page.evaluate(()=>{pendingDepartureView=null;directBrowseView=null;});
      await page.locator('#gimbalModeToggle').click({timeout:10000});
      await waitAngle(expected,'first gimbal toggle');
      await page.evaluate(()=>{pendingDepartureView=null;directBrowseView=null;});
      await page.locator('#gimbalModeToggle').click({timeout:10000});
      const second=expected===0?-90:0;
      await waitAngle(second,'second gimbal toggle');
      for(let cycle=0;cycle<10;cycle++){
        const before=await angle();
        const target=before<=-89.9?0:-90;
        await page.locator('#gimbalModeToggle').click({timeout:10000});
        await waitAngle(target,'repeat gimbal toggle '+cycle);
      }
      await page.screenshot({path:'eoir-evidence/'+name+'-rev40-gimbal.png'});
      // Exercise the same real recovery function with a deliberately empty probe.
      // Force only the synthetic fixture's tile-ready status for this synchronous invocation.
      try{
        await page.evaluate(()=>{
          pendingSensorFrame=null;
          if(!setGimbal(-35,false))throw Error('recovery setup rejected');
          window.__tsdProbeFixture.mode='empty';
          const map=maps[selectedIndex()];
          const original=map.areTilesLoaded;
          try{
            map.areTilesLoaded=()=>true;
            if(!setGimbal(-90))throw Error('recovery target rejected');
            checkSensorFrame(map);
          }finally{map.areTilesLoaded=original;}
        });
        await waitAngle(-35,'empty-frame recovery');
        const recovered=await readAngle();
        if(!recovered.recovery.includes('이전 시점 복원')||!(recovered.probeReads>0))throw Error('recovery evidence missing '+JSON.stringify(recovered));
        fs.writeFileSync('eoir-evidence/'+name+'-gimbal-recovery.json',JSON.stringify({scope:'synthetic pixel-probe fixture; actual camera state and recovery function',recovered},null,2));
      }finally{await page.evaluate(()=>{pendingSensorFrame=null;sensorFrameProbe=null;delete window.__tsdProbeFixture;});}
    });

    await check('no uncaught page errors',async()=>{if(errors.length)throw Error(errors.join('\n'));});
    evidence.push({name,viewport,results,errors});
    await context.close();
  }
  await browser.close();
  const report={scope:'targeted offline browser tests using synthetic terrain, simulated flight state and explicit opaque/empty pixel-probe fixtures; not physical mobile connection, real flight, online imagery, capture/recording, or DJI obstacle-avoidance validation',evidence};
  fs.writeFileSync('eoir-evidence/rev40-ar-guidance-results.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  if(evidence.some(v=>v.results.some(r=>r.status==='fail')))process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});

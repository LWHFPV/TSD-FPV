// 02-05: additional full-runtime search-pattern / terminal-action integration.
// Run in the existing Playwright runner: NODE_PATH=<runner>/node_modules node <this-file>
// EOIR_URL must address the non-deployed candidate HTML, served by a local HTTP server.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const pw=require('playwright');
const url=process.env.EOIR_URL||'http://127.0.0.1:8765/candidate.html';
const cases=[
  {pattern:'line',end:'land',offsets:[[0,0],[20,0]],count:2},
  {pattern:'grid',end:'hover',offsets:[[0,0]],count:4},
  {pattern:'polygon',end:'hover',offsets:[[-20,-20],[20,-20],[20,20],[-20,20]],min:2},
  {pattern:'orbit',end:'home',offsets:[[0,0]],count:49}
];
const engines=['chromium','webkit','firefox'].filter(e=>!process.env.EOIR_ENGINE||e===process.env.EOIR_ENGINE);
const repeats=[1,2].filter(r=>!process.env.EOIR_REPEAT||String(r)===process.env.EOIR_REPEAT);
assert.ok(engines.length&&repeats.length,'invalid matrix selector');
(async()=>{
  const results=[],failures=[];
  for(const engine of engines){
    let browser;
    try{
      browser=await pw[engine].launch(engine==='chromium'?{headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}:{headless:engine!=='firefox'});
      for(const repeat of repeats)for(const test of cases){
        const page=await browser.newPage({viewport:{width:768,height:1024},hasTouch:true});
        const errors=[],stages=[];
        page.on('pageerror',e=>errors.push(String(e)));
        try{
          await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
          await page.waitForFunction(()=>typeof maps!=='undefined'&&maps.length===2&&terrainOk[selectedIndex()],{},{timeout:90000});
          await page.locator('#missionOpen').click();
          await page.locator('#searchPattern').selectOption(test.pattern);
          await page.locator('#missionHeight').fill('20');
          await page.locator('#missionSpeed').fill('12');
          if(['grid','orbit'].includes(test.pattern))await page.locator('#missionWidth').fill('40');
          if(test.pattern==='grid')await page.locator('#missionLength').fill('40');
          if(['grid','polygon'].includes(test.pattern))await page.locator('#missionSpacing').fill('40');
          await page.locator('#missionEnd').selectOption(test.end);
          await page.locator('#missionPick').click();
          await page.evaluate(offsets=>{
            const m=maps[selectedIndex()],c=groundLaunchPoint(m);
            for(const [east,north] of offsets){
              const p=offsetPoint(c,east,north),lngLat=new maplibregl.LngLat(p.lng,p.lat);
              m.fire('click',{lngLat,point:m.project(lngLat),originalEvent:{shiftKey:false}});
            }
          },test.offsets);
          await page.locator('#missionPreview').click();
          await page.waitForFunction(()=>mission.state==='ready',{},{timeout:15000});
          const plan=await page.evaluate(()=>({pattern:mission.plan.pattern,end:mission.plan.end,count:mission.plan.points.length,distance:mission.plan.distance,finite:mission.plan.points.every(p=>Number.isFinite(p.lng)&&Number.isFinite(p.lat))}));
          assert.equal(plan.pattern,test.pattern);
          assert.equal(plan.end,test.end);
          assert.ok(plan.finite&&plan.distance>0);
          if(test.count)assert.equal(plan.count,test.count);
          if(test.min)assert.ok(plan.count>=test.min);
          if(test.pattern==='orbit')assert.ok(await page.evaluate(()=>geoDistance(mission.plan.points[0],mission.plan.points.at(-1))<.1));
          stages.push('plan');
          if(test.end==='home')await page.evaluate(()=>{const el=document.getElementById('rthAltitude');if(!el.validity.valid||!el.value)throw Error('Invalid RTH setting');});
          await page.locator('#missionRun').click();
          await page.locator('#missionUpload').click();
          await page.locator('#missionConfirm').click();
          await page.waitForFunction(()=>mission.state==='running',{},{timeout:90000});
          stages.push('start');
          await page.waitForFunction(()=>mission.state==='completed',{},{timeout:240000});
          const end=await page.evaluate(()=>({state:mission.state,index:mission.run.index,total:mission.plan.points.length,progress:Number(document.getElementById('missionProgressBar').value),distance:mission.plan.distance,travelled:mission.run.travelled,phase:flight.phase,groundError:Math.abs(flight.alt-flight.ground),lastError:geoDistance(flight.point,mission.plan.points.at(-1)),homeError:geoDistance(flight.point,flight.home)}));
          assert.equal(end.index,end.total);assert.equal(end.progress,1);
          assert.ok(Math.abs(end.distance-end.travelled)<.1);
          if(test.end==='hover'){assert.equal(end.phase,'air');assert.ok(end.lastError<.1);}
          else {assert.equal(end.phase,'idle');assert.ok(end.groundError<.02);assert.ok((test.end==='home'?end.homeError:end.lastError)<.1);}
          assert.deepEqual(errors,[]);
          stages.push('complete');
          results.push({engine,repeat,test,plan,end,stages});
        }catch(e){
          const diagnostic=await page.evaluate(()=>({state:typeof mission==='undefined'?null:mission.state,runPhase:typeof mission==='undefined'?null:mission.run?.phase,status:document.getElementById('missionPlanState')?.value,flightPhase:typeof flight==='undefined'?null:flight.phase})).catch(()=>null);
          failures.push({engine,repeat,test,stages,error:String(e),errors,diagnostic});
          await page.screenshot({path:'search-failure-'+engine+'-'+repeat+'-'+test.pattern+'.png',timeout:5000}).catch(()=>{});
        }finally{await page.close();}
      }
    }catch(e){failures.push({engine,error:String(e)});}
    finally{await browser?.close();}
  }
  const report={scope:'full candidate HTML; real DEM and normal runtime; synthetic map click events; no physical device',results,failures};
  fs.writeFileSync('search-pattern-results.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  if(failures.length||results.length!==engines.length*repeats.length*cases.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

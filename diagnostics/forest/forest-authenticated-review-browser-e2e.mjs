// HTTPS origin is emulated by browser routing. No deployed Cloudflare or Access session.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {chromium,firefox,webkit} from "playwright";
const engine={chromium,firefox,webkit}[process.env.BROWSER||"chromium"];
const root=process.cwd(),site=path.join(root,"forest-authenticated-review-site");
const fixture=process.env.FOREST_PLAN_FIXTURE_DIR;
const request=JSON.parse(await readFile(path.join(fixture,"planner-request.json"),"utf8"));
const result=JSON.parse(await readFile(path.join(fixture,"wind-selected-result.json"),"utf8"));
result.wpmlMappingReview=JSON.parse(await readFile(path.join(fixture,"wpml-wind-mapping-review.json"),"utf8"));
const browser=await engine.launch({headless:true});
let checks=0;
try{
 for(const mode of ["unmarked","unauthorized","invalid-health","authorized"]){
  const context=await browser.newContext({timezoneId:"UTC",viewport:{width:1200,height:850}});
  const page=await context.newPage();
  let healthCalls=0,planCalls=0,expire=false;
  const base="https://forest-review.example.invalid";
  await page.route(base+"/**",async route=>{
   const p=new URL(route.request().url()).pathname;
   if(p==="/api/forest-planner/health"){
    healthCalls++;
    return route.fulfill({status:mode==="unauthorized"?401:200,contentType:"application/json",body:JSON.stringify({schema:"tsd.forest.review-bridge/1",mode:mode==="invalid-health"?"live":"archived_replay_only",flightApproved:false})});
   }
   if(p==="/api/forest-planner/plan"){
    planCalls++;
    const payload=route.request().postDataJSON();
    assert.deepEqual(payload.request.settings,request.settings);
    assert.equal(payload.windSelect,true);
    assert.equal(payload.request.mode,"archived_replay_only");
    return route.fulfill({status:expire?401:200,contentType:"application/json",body:JSON.stringify(expire?{error:"ACCESS_TOKEN_REQUIRED",flightApproved:false}:result)});
   }
   if(!["/assets/leaflet-1.9.4/leaflet.js","/assets/leaflet-1.9.4/leaflet.css","/forest-patrol-planning.html","/diagnostics/forest/forest-patrol-planning-ui.mjs","/diagnostics/forest/forest-adaptive-ui-contract-v1.mjs","/diagnostics/forest/mission-exchange-v1.mjs"].includes(p))return route.fulfill({status:404,body:"not found"});
   const data=await readFile(path.join(mode==="unmarked"?root:site,p.slice(1)));
   return route.fulfill({status:200,contentType:p.endsWith(".html")?"text/html; charset=utf-8":p.endsWith(".css")?"text/css; charset=utf-8":"text/javascript; charset=utf-8",body:data});
  });
  await page.goto(base+"/forest-patrol-planning.html",{waitUntil:"domcontentloaded",timeout:45000});
  await page.waitForFunction(()=>!!window.__forestAdaptivePlanUI&&!!window.L,null,{timeout:45000});
  const openPanel=async id=>{const h=page.locator('button[aria-controls="'+id+'"]');if(await h.getAttribute("aria-expanded")!=="true")await h.click();};
  if(mode==="unmarked"){
   assert.equal(await page.locator("#plannerCalculate").isDisabled(),true);
   assert.equal(healthCalls,0);
  }else if(mode!=="authorized"){
   await page.waitForFunction(()=>document.querySelector("#plannerCalculationMode").textContent.includes("인증 실패"));
   assert.equal(await page.locator("#plannerCalculate").isDisabled(),true);
   assert.equal(healthCalls,1);
  }else{
   await page.waitForFunction(()=>!document.querySelector("#plannerCalculate").disabled);
   assert.equal(healthCalls,1);
   const s=request.settings;
   await openPanel("p1");
   await page.locator("#plannerAircraft").selectOption(s.aircraft);
   await page.locator("#plannerCamera").selectOption(s.camera_profile);
   await openPanel("p2");
   await page.locator("#plannerAltitudeMode").selectOption(s.altitude_mode);
   for(const [id,v] of [["plannerHeight",s.height_m],["plannerSpeed",s.speed_mps],["plannerSide",s.side_target_pct],["plannerFront",s.front_target_pct],["plannerCanopy",s.canopy_m]]){await openPanel(id==="plannerCanopy"?"p3":"p2");await page.locator("#"+id).fill(String(v));}
   await openPanel("p3");
   await page.locator("#plannerAsOf").fill(new Date(request.as_of).toISOString().slice(0,16));
   await page.locator("#plannerForecast").fill(new Date(request.forecast_time).toISOString().slice(0,16));
   await page.locator("#plannerPickHome").click();
   await page.evaluate(p=>window.__forestPage.map.fire("click",{latlng:window.L.latLng(p.lat,p.lng)}),request.home);
   await page.locator("#plannerPickCorners").click();
   for(const p of request.corners)await page.evaluate(p=>window.__forestPage.map.fire("click",{latlng:window.L.latLng(p.lat,p.lng)}),p);
   await openPanel("p3");
   await page.locator("#plannerWindSelect").check();
   await page.locator("#plannerCalculate").click();
   await page.waitForFunction(()=>document.querySelector("#plannerDetails").textContent.includes("보관 풍황 선정 방향:"));
   const details=await page.locator("#plannerDetails").innerText();
   assert.match(details,/비행 승인: false/);
   assert.ok(details.includes("기종별 매핑 검토: DJI Fly · "+result.missionCount+"개 임무 · "+result.totalWaypointCount+" WP"));
   assert.match(details,/일치 \(모델\) · 실행용 KMZ 미생성/);
   assert.equal(planCalls,1);
   expire=true;
   await page.locator("#plannerCalculate").click();
   await page.waitForFunction(()=>document.querySelector("#plannerCalculationMode").textContent.includes("인증 만료"));
   assert.equal(await page.locator("#plannerCalculate").isDisabled(),true);
   assert.equal(planCalls,2);
   assert.match(await page.locator("#plannerDetails").innerText(),/표시할 유효한 결과가 없습니다/);
  }
  checks++;await context.close();
 }
 console.log("AUTHENTICATED_HTTPS_REVIEW_UI",checks+"/4","mocked HTTPS and health; actual archived result fixture");
}finally{await browser.close()}

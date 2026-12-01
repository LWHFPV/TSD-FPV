// Execute the packaged server, not the checkout, and verify real archived calculation.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {spawn} from "node:child_process";
import {once} from "node:events";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
const root=path.resolve(process.env.FOREST_LOCAL_PACKAGE||"forest-local-review");
const fixture=path.resolve(process.env.FOREST_PLAN_FIXTURE_DIR||"forest-adaptive-plan-fixture");
const request=JSON.parse(await readFile(path.join(fixture,"planner-request.json"),"utf8"));
const child=spawn("python",["-E","-s",path.join(root,"launch-local-review.py"),"--port","0","--no-browser"],{cwd:root,stdio:["ignore","pipe","pipe"]});
let stderr="";
child.stderr.on("data",b=>{stderr=(stderr+b.toString()).slice(-4000)});
try{
 const url=await new Promise((resolve,reject)=>{
  let out="";
  const timer=setTimeout(()=>reject(Error("LOCAL_START_TIMEOUT "+stderr)),20000);
  child.once("error",e=>{clearTimeout(timer);reject(e)});
  child.once("exit",code=>{clearTimeout(timer);reject(Error("LOCAL_EXIT "+code+" "+stderr))});
  child.stdout.on("data",b=>{
   out+=b.toString();
   const m=out.match(/TSD_LOCAL_REVIEW (http:\/\/127\.0\.0\.1:\d+)\/forest-patrol-planning\.html/);
   if(m){clearTimeout(timer);assert.match(out,/LOCAL_REVIEW_VERIFIED \d+ DEM samples/);resolve(m[1]);}
  });
 });
 const page=await fetch(url+"/forest-patrol-planning.html");
 assert.equal(page.status,200);
 assert.match(await page.text(),/id="loadLocalExample"/);
 const js=await fetch(url+"/diagnostics/forest/forest-patrol-planning-ui.mjs");
 assert.equal(js.status,200);
 assert.match(await js.text(),/validateMultiSortieResult/);
 assert.equal((await fetch(url+"/local-manifest.json")).status,404);
 assert.equal((await fetch(url+"/forest-real-dem-weather-evidence.zip")).status,404);
 const res=await fetch(url+"/api/forest-planner/plan",{method:"POST",headers:{"Content-Type":"application/json",Origin:url},body:JSON.stringify({request,multiSortie:true,windSelect:true}),signal:AbortSignal.timeout(130000)});
 assert.equal(res.status,200);
 const plan=await res.json();
 const {validateMultiSortieResult}=await import(pathToFileURL(path.join(root,"diagnostics/forest/forest-adaptive-ui-contract-v1.mjs")).href);
 const summary=validateMultiSortieResult(plan);
 assert.equal(summary.flightApproved,false);
 assert.equal(plan.batteryEstimatePct,null);
 assert.ok(summary.windGeometrySelection&&summary.batterySplitReview);
 console.log("FOREST_LOCAL_PACKAGE_EXECUTED",JSON.stringify({platform:process.platform,missions:summary.missionCount,waypoints:summary.totalWaypointCount,flightApproved:false,archiveVerified:true,staticFilesServed:true,deployed:false}));
 // Test the packaged HTML, not the source checkout or a direct API substitute.
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext({timezoneId:"Asia/Seoul",viewport:{width:1261,height:948},acceptDownloads:true});
  await context.route("https://tile.openstreetmap.org/**",r=>r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#dde6d5"/></svg>'}));
  const tab=await context.newPage(),errors=[];
  tab.on("pageerror",e=>errors.push(e.message));
  await tab.goto(url+"/forest-patrol-planning.html",{waitUntil:"domcontentloaded"});
  await tab.waitForFunction(()=>!!window.__forestAdaptivePlanUI&&!!window.__forestPage?.map,null,{timeout:20000});
  await tab.locator("#loadLocalExample").click();
  await tab.waitForFunction(()=>document.querySelector("#plannerStatus").textContent.includes("보관 예찰 예시 입력 완료"));
  const selected=await tab.evaluate(()=>window.__forestAdaptivePlanUI.getSelection());
  assert.deepEqual(selected.home,request.home);
  assert.deepEqual(selected.corners,request.corners);
  assert.equal(await tab.locator("#plannerCalculate").isEnabled(),true);
  const resultPromise=tab.waitForResponse(r=>r.url().endsWith("/api/forest-planner/plan")&&r.request().method()==="POST",{timeout:140000});
  await tab.locator("#plannerCalculate").click();
  const resultResponse=await resultPromise;
  assert.equal(resultResponse.status(),200);
  const actual=await resultResponse.json();
  assert.ok(actual.totalWaypointCount>0);
  await tab.waitForFunction(()=>document.querySelector("#plannerStatus").textContent.includes("다중 임무 JSON 검증 완료"),null,{timeout:140000});
  const detail=await tab.locator("#plannerDetails").innerText();
  assert.ok(detail.includes("전체 WP: "+actual.totalWaypointCount));
  assert.match(detail,/기종별 매핑 검토: DJI Fly/);
  assert.match(detail,/일치 \(모델\)/);
  assert.ok(await tab.locator("#map .leaflet-overlay-pane path").count()>0);
  await tab.locator("#toggleTerrain").click();
  assert.equal(await tab.locator("#terrainPanel").isVisible(),true);
  assert.ok(await tab.evaluate(()=>{const c=document.getElementById("plannerTerrain3d");return c.getContext("2d").getImageData(0,0,c.width,c.height).data.some(v=>v>0);}));
  await tab.locator("#closeTerrain").click();
  const panel=tab.locator('button[aria-controls="p4"]');
  if(await panel.getAttribute("aria-expanded")!=="true")await panel.click();
  const [download]=await Promise.all([tab.waitForEvent("download"),tab.locator("#plannerExport").click()]);
  assert.equal(JSON.parse(await readFile(await download.path(),"utf8")).corners.length,4);
  const [saved]=await Promise.all([tab.waitForEvent("download"),tab.locator("#plannerSaveResult").click()]);
  assert.deepEqual(JSON.parse(await readFile(await saved.path(),"utf8")),actual);
  await tab.locator("#plannerClear").click();
  assert.equal(await tab.locator("#plannerSaveResult").isDisabled(),true);
  assert.deepEqual(errors,[]);
  console.log("PACKAGED_BROWSER_EXAMPLE_CALCULATE_ROUTE_3D_EXPORT_PASS",JSON.stringify({platform:process.platform,waypoints:actual.totalWaypointCount,missions:actual.missionCount,background:"mock tiles",planner:"actual packaged Python archive"}));
 }finally{await browser.close();}
}finally{if(child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill();await ended;}}

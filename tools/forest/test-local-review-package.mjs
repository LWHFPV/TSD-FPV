// Execute the packaged server, not the checkout, and verify real archived calculation.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {spawn} from "node:child_process";
import {once} from "node:events";
import path from "node:path";
import {pathToFileURL} from "node:url";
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
}finally{if(child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill();await ended;}}

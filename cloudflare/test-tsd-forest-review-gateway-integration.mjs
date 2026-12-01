// Gateway -> actual local private Python service, using a test-only signed Access token.
// The HTTPS/JWKS transport is substituted; no live Cloudflare deployment is claimed.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {readFile,readdir} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {webcrypto,randomBytes} from "node:crypto";
import {once} from "node:events";
const packageRoot=process.env.FOREST_RELEASE_PACKAGE?path.resolve(process.env.FOREST_RELEASE_PACKAGE):null;
const sourceRoot=packageRoot||process.cwd();
if(packageRoot){
 const manifest=JSON.parse(await readFile(path.join(packageRoot,"manifest.json"),"utf8"));
 assert.equal(manifest.schema,"tsd.forest.review-release-candidate/1");
 assert.equal(manifest.flightApproved,false);
 assert.equal(manifest.deployableWithoutConfiguration,false);
 assert.equal(manifest.liveCloudflareVerified,false);
 const expected=new Set(["manifest.json"]);
 for(const f of manifest.files){
  assert.ok(typeof f.path==="string"&&!path.isAbsolute(f.path)&&!f.path.split("/").includes("..")&&!expected.has(f.path));
  expected.add(f.path);
  const data=await readFile(path.join(packageRoot,f.path));
  assert.equal(data.length,f.bytes);
  assert.equal(createHash("sha256").update(data).digest("hex"),f.sha256);
 }
 async function list(dir){
  const out=[];
  for(const e of await readdir(dir,{withFileTypes:true})){
   const p=path.join(dir,e.name);
   assert.ok(!e.isSymbolicLink());
   if(e.isDirectory())out.push(...await list(p));else out.push(path.relative(packageRoot,p).split(path.sep).join("/"));
  }
  return out;
 }
 assert.deepEqual(new Set(await list(packageRoot)),expected);
}
const {handleReview}=await import(pathToFileURL(path.join(sourceRoot,"cloudflare/tsd-forest-review-gateway.mjs")).href);
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const archive=process.env.FOREST_DEM_ARCHIVE;
if(!archive)throw Error("FOREST_DEM_ARCHIVE_REQUIRED");
const token=randomBytes(32).toString("hex");
const child=spawn("python",["-E","-s",path.join(sourceRoot,"diagnostics/forest/forest_planner_private_service.py"),path.resolve(archive),"--port","0"],{
  cwd:sourceRoot,env:{...process.env,FOREST_SERVICE_TOKEN:token},stdio:["ignore","pipe","pipe"]
});
let stderr="";
child.stderr.on("data",b=>{stderr=(stderr+b.toString()).slice(-2000)});
async function ready(){
  let output="";
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("PRIVATE_SERVICE_START_TIMEOUT")),10000);
    const finish=(fn,value)=>{clearTimeout(timer);child.stdout.off("data",onData);child.off("exit",onExit);child.off("error",onError);fn(value)};
    const onData=b=>{output+=b.toString();const m=output.match(/Private archived replay origin on (http:\/\/127\.0\.0\.1:\d+)/);if(m)finish(resolve,m[1]);};
    const onExit=code=>finish(reject,Error("PRIVATE_SERVICE_EXIT "+code+" "+stderr));
    const onError=e=>finish(reject,e);
    child.stdout.on("data",onData);child.once("exit",onExit);child.once("error",onError);
  });
}
try{
 const local=await ready();
 const keyPair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const key={...await crypto.subtle.exportKey("jwk",keyPair.publicKey),kid:"integration-test-only",alg:"RS256"};
 const env={FOREST_ACCESS_ISSUER:"https://test-team.cloudflareaccess.com",FOREST_ACCESS_AUD:"b".repeat(64),FOREST_ALLOWED_ORIGIN:"https://review.example.invalid",FOREST_PRIVATE_ORIGIN:"https://origin.example.invalid",FOREST_SERVICE_TOKEN:token,FOREST_REVIEW_RATE:{limit:async()=>({success:true})}};
 const now=Math.floor(Date.now()/1000),b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
 const h=b64({alg:"RS256",kid:key.kid}),p=b64({iss:env.FOREST_ACCESS_ISSUER,aud:[env.FOREST_ACCESS_AUD],sub:"integration-user",iat:now-5,exp:now+300});
 const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",keyPair.privateKey,new TextEncoder().encode(h+"."+p));
 const jwt=h+"."+p+"."+Buffer.from(sig).toString("base64url");
 let forwarded=0;
 const transport=async(url,opts)=>{
   if(url===env.FOREST_ACCESS_ISSUER+"/cdn-cgi/access/certs")return Response.json({keys:[key]});
   const dest=new URL(url);
   assert.equal(dest.origin,env.FOREST_PRIVATE_ORIGIN);
   assert.ok(["/api/forest-planner/health","/api/forest-planner/plan"].includes(dest.pathname));
   assert.equal(opts.headers.Origin,undefined);
   forwarded++;
   return fetch(local+dest.pathname,opts);
 };
 const request=JSON.parse(await readFile(path.join(process.env.FOREST_PLAN_FIXTURE_DIR||"forest-adaptive-plan-fixture","planner-request.json"),"utf8"));
 const endpoint="https://review.example.invalid";
 const run=(method,path,body,overrides={})=>handleReview(new Request(endpoint+path,{method,
   headers:{Origin:env.FOREST_ALLOWED_ORIGIN,"Content-Type":"application/json","Cf-Access-Jwt-Assertion":jwt},
   ...(method==="POST"?{body:JSON.stringify(body)}:{})}),{...env,...overrides},transport,now);
 const direct=await fetch(local+"/api/forest-planner/health");
 assert.equal(direct.status,401);
 const health=await run("GET","/api/forest-planner/health");
 assert.equal(health.status,200);
 const readiness=await health.json();
 assert.equal(readiness.flightApproved,false);
 assert.equal(readiness.archiveVerifiedAtStartup,true);
 const response=await run("POST","/api/forest-planner/plan",{request,multiSortie:true,windSelect:true});
 assert.equal(response.status,200);
 const plan=await response.json();
 const {validateMultiSortieResult}=await import(pathToFileURL(path.join(sourceRoot,packageRoot?"forest-authenticated-review-site/diagnostics/forest/forest-adaptive-ui-contract-v1.mjs":"diagnostics/forest/forest-adaptive-ui-contract-v1.mjs")).href);
 const summary=validateMultiSortieResult(plan);
 assert.ok(summary.windGeometrySelection);
 assert.ok(summary.batterySplitReview);
 assert.equal(summary.flightApproved,false);
 assert.equal(plan.batteryEstimatePct,null);
 assert.equal(plan.batteryScenario.limitVerified,false);
 assert.equal(plan.canopyVerified,false);
 const bad=await run("POST","/api/forest-planner/plan",{request:{...request,settings:{...request.settings,max_waypoints:201}},multiSortie:true});
 assert.equal(bad.status,400);
 const wrongSecret=await run("GET","/api/forest-planner/health",undefined,{FOREST_SERVICE_TOKEN:"x".repeat(64)});
 assert.equal(wrongSecret.status,401);
 assert.equal(forwarded,4);
 if(packageRoot)console.log("FOREST_CLEAN_PACKAGE_EXECUTION",JSON.stringify({manifestVerified:true,archiveVerified:true,packageOnly:true,waypoints:summary.totalWaypointCount,flightApproved:false,deployed:false}));
 console.log("FOREST_GATEWAY_ACTUAL_ORIGIN",JSON.stringify({missions:summary.missionCount,waypoints:summary.totalWaypointCount,bearing:summary.windGeometrySelection.selectedBearingDeg,batterySplits:summary.batterySplitReview.splitCount,flightApproved:false,liveCloudflareVerified:false,transport:"test JWKS and loopback substitution"}));
}finally{
 if(child.exitCode===null&&child.signalCode===null){
  const ended=once(child,"exit");child.kill("SIGTERM");await ended;
 }
}

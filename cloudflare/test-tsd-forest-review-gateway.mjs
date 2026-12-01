import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleReview, handleSite } from "./tsd-forest-review-gateway.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
const jwk={...await crypto.subtle.exportKey("jwk",pair.publicKey),kid:"test-key",alg:"RS256"};
const now=1796097600;
const env={FOREST_ACCESS_ISSUER:"https://example.cloudflareaccess.com",FOREST_ACCESS_AUD:"a".repeat(64),FOREST_ALLOWED_ORIGIN:"https://lwhfpv.github.io",FOREST_PRIVATE_ORIGIN:"https://private.example.invalid",FOREST_SERVICE_TOKEN:"test-only-"+"x".repeat(40),FOREST_REVIEW_RATE:{limit:async()=>({success:true})}};
const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
async function jwt(overrides={}){
 const h=b64({alg:"RS256",kid:"test-key"}),p=b64({iss:env.FOREST_ACCESS_ISSUER,aud:[env.FOREST_ACCESS_AUD],sub:"test-user",iat:now-10,exp:now+300,...overrides});
 const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(h+"."+p));
 return h+"."+p+"."+Buffer.from(sig).toString("base64url");
}
const valid=await jwt();
let upstreamCalls=0;
let result={schema:"tsd.forest.multi-sortie-plan/1",flightApproved:false,batteryEstimatePct:null};
const fetcher=async(url,opts)=>{
 if(url===env.FOREST_ACCESS_ISSUER+"/cdn-cgi/access/certs")return Response.json({keys:[jwk]});
 assert.ok(url.startsWith(env.FOREST_PRIVATE_ORIGIN+"/api/forest-planner/"));
 assert.equal(opts.redirect,"error");
 assert.equal(opts.headers.Authorization,"Bearer "+env.FOREST_SERVICE_TOKEN);
 assert.equal(opts.headers.Origin,undefined);
 upstreamCalls++;return Response.json(result);
};
const payload=JSON.stringify({request:{simulationOnly:true,mode:"archived_replay_only"},multiSortie:true});
async function run({method="POST",path="/api/forest-planner/plan",origin=env.FOREST_ALLOWED_ORIGIN,token=valid,body=payload,settings=env,headers={}}={}){
 return handleReview(new Request("https://review.example.invalid"+path,{method,headers:{"Content-Type":"application/json",...(origin?{Origin:origin}:{}),...(token?{"Cf-Access-Jwt-Assertion":token}:{}),...headers},...(method==="POST"?{body}:{})}),settings,fetcher,now);
}
let n=0;const check=async(label,fn)=>{await fn();n++;console.log("PASS",label)};
await check("missing configuration fails closed",async()=>assert.equal((await run({settings:{}})).status,503));
await check("wrong origin blocked",async()=>assert.equal((await run({origin:"https://evil.invalid"})).status,403));
await check("POST origin required",async()=>assert.equal((await run({origin:null})).status,403));
await check("arbitrary path blocked",async()=>assert.equal((await run({path:"/other"})).status,404));
await check("preflight exact origin and method",async()=>assert.equal((await run({method:"OPTIONS",headers:{"Access-Control-Request-Method":"POST"}})).status,204));
await check("missing token rejected",async()=>assert.equal((await run({token:null})).status,401));
await check("expired signed token rejected",async()=>assert.equal((await run({token:await jwt({exp:now-1})})).status,401));
await check("wrong audience signed token rejected",async()=>assert.equal((await run({token:await jwt({aud:["wrong"]})})).status,401));
await check("forged signature rejected",async()=>assert.equal((await run({token:valid.split(".").slice(0,2).join(".")+".AAAA"})).status,401));
await check("rate limit enforced",async()=>assert.equal((await run({settings:{...env,FOREST_REVIEW_RATE:{limit:async()=>({success:false})}}})).status,429));
await check("large request rejected",async()=>assert.equal((await run({body:"x".repeat(32769)})).status,413));
await check("live mode rejected",async()=>assert.equal((await run({body:JSON.stringify({request:{simulationOnly:true,mode:"live"},multiSortie:true})})).status,400));
assert.equal(upstreamCalls,0);
await check("valid signed request forwarded",async()=>{const r=await run();assert.equal(r.status,200);assert.equal(r.headers.get("Access-Control-Allow-Origin"),env.FOREST_ALLOWED_ORIGIN);assert.equal((await r.json()).flightApproved,false);});
await check("unsafe upstream result rejected",async()=>{result={flightApproved:true};assert.equal((await run()).status,502);});
await check("actual battery claim rejected",async()=>{result={flightApproved:false,batteryEstimatePct:42};assert.equal((await run()).status,502);});
await check("nested actual flight approval rejected",async()=>{result={flightApproved:false,missions:[{diagnostics:{flightApproved:true}}]};assert.equal((await run()).status,502);});
await check("nested battery guarantee rejected",async()=>{result={flightApproved:false,batteryScenario:{limitVerified:true}};assert.equal((await run()).status,502);});
await check("nested measured battery claim rejected",async()=>{result={flightApproved:false,missions:[{diagnostics:{batteryEstimatePct:42}}]};assert.equal((await run()).status,502);});
await check("nested canopy verification claim rejected",async()=>{result={flightApproved:false,canopyVerified:true};assert.equal((await run()).status,502);});
console.log("FOREST_GATEWAY_REGRESSION",n+"/"+n);

let assets=0;
const siteEnv={...env,FOREST_SITE_ASSETS:{fetch:async(req)=>{
 assert.equal(req.headers.get("Cf-Access-Jwt-Assertion"),null);
 assert.equal(req.headers.get("Cookie"),null);
 assert.equal(req.headers.get("Authorization"),null);
 assets++;
 return new Response("review fixture",{headers:{"Content-Type":"text/html","Cache-Control":"public, max-age=3600"}});
}}};
const site=(pathname,{token=valid,host=env.FOREST_ALLOWED_ORIGIN,method="GET",settings=siteEnv}={})=>handleSite(new Request(host+pathname,{method,headers:{...(token?{"Cf-Access-Jwt-Assertion":token}:{}),Cookie:"test-cookie",Authorization:"test-header"}}),settings,fetcher,now);
const start=n;
await check("unconfigured static site denied",async()=>assert.equal((await site("/",{settings:env})).status,503));
await check("anonymous static file denied",async()=>assert.equal((await site("/forest-patrol-planning.html",{token:null})).status,401));
await check("alternate site host denied",async()=>assert.equal((await site("/",{host:"https://alternate.invalid"})).status,403));
await check("unexpected static path denied",async()=>assert.equal((await site("/.git/config")).status,404));
await check("static query rejected",async()=>assert.equal((await site("/forest-patrol-planning.html?mode=live")).status,404));
await check("static POST denied",async()=>assert.equal((await site("/forest-patrol-planning.html",{method:"POST"})).status,405));
await check("authenticated root redirects locally",async()=>{const r=await site("/");assert.equal(r.status,302);assert.equal(r.headers.get("Location"),"/forest-patrol-planning.html");});
await check("authenticated static page private no-store",async()=>{const r=await site("/forest-patrol-planning.html");assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");assert.equal(r.headers.get("X-Frame-Options"),"DENY");assert.equal(r.headers.get("Referrer-Policy"),"no-referrer");});
assert.equal(assets,1);
console.log("FOREST_SITE_GATEWAY_REGRESSION",(n-start)+"/8");

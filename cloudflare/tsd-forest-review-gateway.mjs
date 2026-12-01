// Separate archived-replay review API. No connection to the existing airspace Worker.
const MAX_REQUEST=32768, MAX_RESULT=5*1024*1024;
const PATHS=new Map([["/api/forest-planner/health","GET"],["/api/forest-planner/plan","POST"]]);
const decoder=new TextDecoder("utf-8",{fatal:true});
function b64url(s){
  if(typeof s!=="string"||!s.length||!/^[A-Za-z0-9_-]+$/.test(s))throw Error("INVALID_JWT");
  return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
}
async function limitedBody(response,max){
  const length=response.headers.get("Content-Length");
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))throw Error("BODY_LIMIT");
  if(!response.body)return new Uint8Array();
  const reader=response.body.getReader();let n=0;const parts=[];
  try{
    while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max)throw Error("BODY_LIMIT");parts.push(value);}
  }catch(e){await reader.cancel().catch(()=>{});throw e;}
  const data=new Uint8Array(n);let offset=0;for(const part of parts){data.set(part,offset);offset+=part.byteLength;}
  return data;
}
function configured(env){
  try{
    const team=new URL(env.FOREST_ACCESS_ISSUER),origin=new URL(env.FOREST_ALLOWED_ORIGIN),backend=new URL(env.FOREST_PRIVATE_ORIGIN);
    const bare=u=>u.protocol==="https:"&&!u.username&&!u.password&&u.pathname==="/"&&!u.search&&!u.hash;
    return bare(team)&&/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team.hostname)&&!team.port
      &&bare(origin)&&bare(backend)&&!backend.port&&backend.hostname!==team.hostname
      &&typeof env.FOREST_ACCESS_AUD==="string"&&env.FOREST_ACCESS_AUD.length>=32
      &&typeof env.FOREST_SERVICE_TOKEN==="string"&&/^[!-~]{32,256}$/.test(env.FOREST_SERVICE_TOKEN)
      &&env.FOREST_REVIEW_RATE&&typeof env.FOREST_REVIEW_RATE.limit==="function";
  }catch{return false;}
}
async function verifyAccess(request,env,fetcher,now){
  const jwt=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!jwt||jwt.length>16384)return null;
  try{
    const parts=jwt.split(".");if(parts.length!==3)return null;
    const header=JSON.parse(decoder.decode(b64url(parts[0])));
    const payload=JSON.parse(decoder.decode(b64url(parts[1])));
    if(header.alg!=="RS256"||typeof header.kid!=="string"||header.kid.length>256)return null;
    const issuer=new URL(env.FOREST_ACCESS_ISSUER).origin;
    if(payload.iss!==issuer||!Array.isArray(payload.aud)||!payload.aud.includes(env.FOREST_ACCESS_AUD)
       ||!Number.isFinite(payload.exp)||payload.exp<=now||!Number.isFinite(payload.iat)||payload.iat>now+30
       ||(payload.nbf!==undefined&&(!Number.isFinite(payload.nbf)||payload.nbf>now+30))
       ||typeof payload.sub!=="string"||!payload.sub||payload.sub.length>256)return null;
    const res=await fetcher(issuer+"/cdn-cgi/access/certs",{redirect:"error",signal:AbortSignal.timeout(5000)});
    if(!res.ok)return null;
    const jwks=JSON.parse(decoder.decode(await limitedBody(res,65536)));
    if(!Array.isArray(jwks.keys))return null;
    const key=jwks.keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256"));
    if(!key)return null;
    const cryptoKey=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",cryptoKey,b64url(parts[2]),new TextEncoder().encode(parts[0]+"."+parts[1])))return null;
    return payload.sub;
  }catch{return null;}
}
// Fail closed on contradictory claims anywhere in a simulation response.
function safeClaims(body){
  const pending=[body];
  const mustBeFalse=new Set(["flightApproved","flightUseAllowed","canopyVerified","limitVerified","actualShutterIntervalVerified","crossMissionCameraOverlapVerified","actualImageFootprintContinuityVerified"]);
  while(pending.length){
    const value=pending.pop();
    if(!value||typeof value!=="object")continue;
    for(const [k,v] of Object.entries(value)){
      if(mustBeFalse.has(k)&&v!==false)return false;
      if(k==="batteryEstimatePct"&&v!==null)return false;
      if(v&&typeof v==="object")pending.push(v);
    }
  }
  return true;
}
export async function handleReview(request,env,fetcher=fetch,now=Math.floor(Date.now()/1000)){
  const url=new URL(request.url);
  const allowed=configured(env)?new URL(env.FOREST_ALLOWED_ORIGIN).origin:null;
  const origin=request.headers.get("Origin");
  const responseHeaders={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Vary":"Origin"};
  if(origin&&origin===allowed){
    responseHeaders["Access-Control-Allow-Origin"]=origin;
    responseHeaders["Access-Control-Allow-Credentials"]="true";
  }
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:responseHeaders});
  const error=(status,code)=>reply(status,{error:code,flightApproved:false});
  if(!allowed)return error(503,"REVIEW_GATEWAY_NOT_CONFIGURED");
  if(!PATHS.has(url.pathname)||url.search)return error(404,"NOT_FOUND");
  if(origin&&origin!==allowed)return error(403,"ORIGIN_REJECTED");
  if(request.method==="OPTIONS"){
    if(origin!==allowed||request.headers.get("Access-Control-Request-Method")!==PATHS.get(url.pathname))return error(403,"PREFLIGHT_REJECTED");
    return new Response(null,{status:204,headers:{...responseHeaders,"Access-Control-Allow-Methods":PATHS.get(url.pathname)+", OPTIONS","Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"300"}});
  }
  if(request.method!==PATHS.get(url.pathname))return error(405,"METHOD_REJECTED");
  if(request.method==="POST"&&origin!==allowed)return error(403,"ORIGIN_REQUIRED");
  const subject=await verifyAccess(request,env,fetcher,now);
  if(!subject)return error(401,"ACCESS_TOKEN_REQUIRED");
  try{
    const global=await env.FOREST_REVIEW_RATE.limit({key:"forest-review-global"});
    const perUser=await env.FOREST_REVIEW_RATE.limit({key:"forest-review:"+subject});
    if(!global?.success||!perUser?.success)return error(429,"REVIEW_RATE_LIMITED");
  }catch{return error(503,"RATE_LIMIT_UNAVAILABLE");}
  let data;
  if(request.method==="POST"){
    if(request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")return error(415,"JSON_REQUIRED");
    try{
      data=await limitedBody(request,MAX_REQUEST);
      const envelope=JSON.parse(decoder.decode(data));
      const keys=Object.keys(envelope).sort().join(",");
      if(!["multiSortie,request","multiSortie,request,windSelect"].includes(keys)||typeof envelope.multiSortie!=="boolean"||typeof (envelope.windSelect??false)!=="boolean"||envelope.windSelect===null||envelope.windSelect&&!envelope.multiSortie||envelope.request?.simulationOnly!==true||envelope.request?.mode!=="archived_replay_only")return error(400,"INVALID_REVIEW_ENVELOPE");
    }catch(e){return error(e.message==="BODY_LIMIT"?413:400,"INVALID_REVIEW_BODY");}
  }
  try{
    const upstream=await fetcher(new URL(env.FOREST_PRIVATE_ORIGIN).origin+url.pathname,{
      method:request.method,headers:{"Authorization":"Bearer "+env.FOREST_SERVICE_TOKEN,"Content-Type":"application/json","Accept":"application/json"},
      ...(data?{body:data}:{}),redirect:"error",signal:AbortSignal.timeout(110000)
    });
    const body=JSON.parse(decoder.decode(await limitedBody(upstream,MAX_RESULT)));
    if(!body||typeof body!=="object"||Array.isArray(body))return error(502,"INVALID_UPSTREAM_RESULT");
    if(upstream.ok&&body.flightApproved!==false&&body.diagnostics?.flightApproved!==false)return error(502,"UNSAFE_UPSTREAM_RESULT");
    if(!safeClaims(body))return error(502,"UNSAFE_UPSTREAM_RESULT");
    if(!upstream.ok)return error([400,401,403,404,413,415,422,429,504].includes(upstream.status)?upstream.status:502,"REVIEW_ORIGIN_REJECTED");
    return reply(200,body);
  }catch(e){return error(e.name==="TimeoutError"?504:502,"REVIEW_ORIGIN_UNAVAILABLE");}
}
// Worker-first static serving on the same authenticated origin as the calculation API.
const SITE_PATHS=new Set(["/assets/leaflet-1.9.4/leaflet.js","/assets/leaflet-1.9.4/leaflet.css","/forest-patrol-planning.html","/diagnostics/forest/forest-patrol-planning-ui.mjs","/diagnostics/forest/forest-adaptive-ui-contract-v1.mjs","/diagnostics/forest/mission-exchange-v1.mjs"]);
export async function handleSite(request,env,fetcher=fetch,now=Math.floor(Date.now()/1000)){
  const u=new URL(request.url);
  if(u.pathname.startsWith("/api/"))return handleReview(request,env,fetcher,now);
  const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
  const error=(status,code)=>new Response(JSON.stringify({error:code,flightApproved:false}),{status,headers});
  if(!configured(env)||typeof env.FOREST_SITE_ASSETS?.fetch!=="function")return error(503,"REVIEW_SITE_NOT_CONFIGURED");
  if(u.origin!==new URL(env.FOREST_ALLOWED_ORIGIN).origin)return error(403,"SITE_ORIGIN_REJECTED");
  if(request.method!=="GET"&&request.method!=="HEAD")return error(405,"METHOD_REJECTED");
  if(u.search||!(u.pathname==="/"||SITE_PATHS.has(u.pathname)))return error(404,"NOT_FOUND");
  if(!await verifyAccess(request,env,fetcher,now))return error(401,"ACCESS_TOKEN_REQUIRED");
  if(u.pathname==="/")return new Response(null,{status:302,headers:{...headers,Location:"/forest-patrol-planning.html"}});
  try{
    // Forward no Access assertion, cookies or origin credentials to the asset binding.
    const asset=await env.FOREST_SITE_ASSETS.fetch(new Request(u.toString(),{method:request.method}));
    if(!asset.ok)return error(404,"ASSET_UNAVAILABLE");
    const out=new Headers(asset.headers);
    out.set("Cache-Control","private, no-store");
    out.set("X-Content-Type-Options","nosniff");
    out.set("Referrer-Policy","no-referrer");
    out.set("X-Frame-Options","DENY");
    return new Response(asset.body,{status:asset.status,headers:out});
  }catch{return error(502,"ASSET_UNAVAILABLE");}
}
export default {fetch(request,env){return handleSite(request,env);}};

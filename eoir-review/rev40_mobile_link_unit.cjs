const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');

const file = process.argv[2] || 'eoir-evidence/TSD_EOIR_Rev40_candidate.html';
const html = fs.readFileSync(file, 'utf8');
const extract = (name, regex) => {
  const match = html.match(regex);
  assert(match, name + ' missing from generated Rev40 candidate');
  return match[0];
};

const leaseActive = extract('relayVideoLeaseActive', /function relayVideoLeaseActive\(lease, session, sender, now\) \{[\s\S]*?\n\}/);
const leaseGrace = extract('relayVideoGraceMs', /const relayVideoGraceMs = 2000;/);
const leaseNext = extract('relayVideoLeaseNext', /function relayVideoLeaseNext\(lease, session, sender, inputUntil, now\) \{[\s\S]*?\n\}/);
const jpegProfile = extract('relayJpegProfile', /function relayJpegProfile\(pressure\) \{[\s\S]*?\n\}/);
const jpegPressure = extract('relayJpegPressure', /function relayJpegPressure\(previous, clean, failed, elapsed, lowPower\) \{[\s\S]*?\n\}/);
const directPacket = extract('readDirectPacket', /const readDirectPacket = \(\(\) => \{[\s\S]*?\n\}\)\(\);/);
const axesMap = extract('toEoirAxes', /const toEoirAxes = \(axes, reverse\) => \{[\s\S]*?\n\};/);
const followDirect = extract('followDirect', /function followDirect\(current, data\) \{[\s\S]*?\n  \}\n  let refreshCamera = false;/);
const api = extract('api', /async function api\(action, data = \{\}\) \{[\s\S]*?\n\}\n\nfunction setupLink\(\) \{/);

const context = vm.createContext({Math, Number, Array, Object, Boolean});
const moduleSource = [
  leaseActive, leaseGrace, leaseNext, jpegProfile, jpegPressure, directPacket, axesMap,
  '({relayVideoLeaseActive,relayVideoLeaseNext,relayJpegProfile,relayJpegPressure,readDirectPacket,toEoirAxes})'
].join('\n');
const helpers = vm.runInContext(moduleSource, context, {timeout: 5000});
let checks = 0;
const check = (condition, message) => { assert(condition, message); checks++; };

const session = {id:'session-a'};
const otherSession = {id:'session-b'};
const lease = {session, sender:'peer-a', until:5000};
check(helpers.relayVideoLeaseActive(lease,session,'peer-a',4999), 'live video lease accepted');
check(!helpers.relayVideoLeaseActive(lease,session,'peer-a',5000), 'expired video lease rejected');
check(!helpers.relayVideoLeaseActive(lease,otherSession,'peer-a',1000), 'cross-session video lease rejected');
check(!helpers.relayVideoLeaseActive(lease,session,'peer-b',1000), 'wrong sender video lease rejected');
check(helpers.relayVideoLeaseNext(null,session,'peer-a',1000,100).until===3000, 'video lease receives bounded grace');
check(helpers.relayVideoLeaseNext(lease,session,'',1000,100)===lease, 'invalid renewal preserves prior lease');
const renewed = helpers.relayVideoLeaseNext(lease,session,'peer-a',6500,1000);
check(renewed.until===8500, 'valid video lease renewal adds bounded grace');
check(helpers.relayVideoLeaseActive(renewed,session,'peer-a',8499), 'renewed lease remains active until its deadline');
check(!helpers.relayVideoLeaseActive(renewed,session,'peer-a',8500), 'renewed lease expires at its exact deadline');
const switched = helpers.relayVideoLeaseNext(lease,session,'peer-b',6500,1000);
check(switched.sender==='peer-b' && !helpers.relayVideoLeaseActive(switched,session,'peer-a',1000), 'sender switch cannot inherit previous video lease');
const staleRenewal = helpers.relayVideoLeaseNext(lease,session,'peer-a',100,100);
check(staleRenewal===lease, 'expired input cannot extend an existing video lease');
const newSessionLease = helpers.relayVideoLeaseNext(lease,otherSession,'peer-a',6500,1000);
check(!helpers.relayVideoLeaseActive(newSessionLease,session,'peer-a',1000) && helpers.relayVideoLeaseActive(newSessionLease,otherSession,'peer-a',1000), 'video lease is bound to the renewed session');

const valid = {axes:[0,0,0,0],arm:false,stop:0,stopHeld:false,mode:1,gimbal:-35,zoom:1,capture:0,cameraRevision:0,commands:{},sequence:1};
const packet = helpers.readDirectPacket(valid);
check(packet && packet.sequence===1 && packet.gimbal===-35, 'valid direct packet accepted');
check(!helpers.readDirectPacket({...valid,axes:[0,0,0]}), 'invalid axis count rejected');
check(!helpers.readDirectPacket({...valid,axes:[0,0,1.01,0]}), 'out-of-range stick value rejected');
check(!helpers.readDirectPacket({...valid,gimbal:36}), 'out-of-range gimbal rejected');
check(!helpers.readDirectPacket({...valid,zoom:57}), 'out-of-range zoom rejected');
check(!helpers.readDirectPacket({...valid,sequence:0}), 'invalid sequence rejected');
check(!helpers.readDirectPacket({...valid,mode:3}), 'invalid flight mode rejected');
check(!helpers.readDirectPacket({...valid,commands:{notAllowed:1}}), 'unknown command rejected');

const mapped = helpers.toEoirAxes([0.2,-0.3,0.4,-0.5],[false,false,false,false]);
check(mapped[0]===-0.5 && mapped[1]===-0.4 && mapped[2]===0.2 && mapped[3]===0.3, 'MODE 2 axis mapping');
const reversed = helpers.toEoirAxes([0.2,-0.3,0.4,-0.5],[true,false,false,true]);
check(reversed[0]===0.5 && reversed[3]===0.3, 'per-channel reverse mapping');

check(helpers.relayJpegProfile(0).width===640, 'normal JPEG relay profile');
check(helpers.relayJpegProfile(2).width===480, 'medium-pressure JPEG relay profile');
check(helpers.relayJpegProfile(4).width===320, 'high-pressure JPEG relay profile');
const [pressureUp,cleanReset] = helpers.relayJpegPressure(1,0,true,900,false);
check(pressureUp===2 && cleanReset===0, 'failed relay sample increases pressure');
const [pressureDown,cleanAfter] = helpers.relayJpegPressure(4,5,false,100,false);
check(pressureDown===3 && cleanAfter===0, 'six clean relay samples reduce pressure');

check(/typeof RTCPeerConnection !== "undefined" && window\.isSecureContext/.test(html), 'direct WebRTC requires secure context');
check(/const directChannelLabel = "tsd-flight-control"/.test(html), 'control channel label is explicit');
check(/new RTCPeerConnection\(\{\s*iceServers:\s*\[\]\s*\}\)/.test(html), 'direct peer uses LAN ICE only');
check(/relayOrigin\s*=\s*"https:\/\//.test(html), 'relay endpoint is HTTPS');
check(/credentials:\s*"omit"/.test(api), 'relay API omits browser credentials');
check(/cache:\s*"no-store"/.test(api), 'relay API disables caching');
check(/redirect:\s*"manual"/.test(api), 'relay API does not follow authentication redirects');
check(/directLink &&[\s\S]*?directLive\(\)[\s\S]*?return;/.test(followDirect), 'incomplete HTTPS poll preserves a live direct channel');
check(/peer\.onconnectionstatechange[\s\S]*?\[\s*"failed"\s*,\s*"closed"\s*\]/.test(followDirect), 'failed/closed peer state is handled');
check(/value.length > 4096/.test(followDirect), 'oversize control packet rejected');
check(/readDirectPacket\(JSON.parse\(value\)\)/.test(followDirect), 'incoming control packet is validated');
check(/packet\.sequence <= lastSequence/.test(followDirect), 'replayed/out-of-order packet rejected');

const apiSource=api.slice(0,api.lastIndexOf('\n\nfunction setupLink()'));
(async()=>{
 let response,request,cleared=0,deadline;
 const sandbox=vm.createContext({relayOrigin:'https://relay.invalid',AbortController,setTimeout:(fn,ms)=>{deadline=ms;return 1;},clearTimeout:()=>{cleared++;},requiresSiteSignIn:r=>r.signIn===true,fetch:async(url,options)=>{request={url,options};return response;}});
 const call=vm.runInContext(apiSource+'\napi',sandbox);
 response={ok:true,status:200,json:async()=>({accepted:true})};
 check((await call('poll',{id:'test-session',key:'test-key'})).accepted,'mock poll accepted');
 check(request.url==='https://relay.invalid/api/link'&&request.options.method==='POST','relay endpoint');
 check(request.options.credentials==='omit'&&request.options.cache==='no-store'&&request.options.redirect==='manual','runtime transport options');
 check(deadline===1500&&request.options.headers['Content-Type']==='text/plain;charset=UTF-8','poll deadline');
 check(JSON.parse(request.options.body).id==='test-session'&&JSON.parse(request.options.body).action==='poll','session serialization');
 await call('invite');
 check(deadline===4000&&request.options.headers['Content-Type']==='application/json','invite deadline');
 response={ok:false,status:404,json:async()=>({error:'expired'})};
 let failure;try{await call('poll');}catch(e){failure=e;}
 check(failure?.status===404,'expired session response');
 response={ok:false,status:302,signIn:true};
 failure=null;try{await call('poll');}catch(e){failure=e;}
 check(failure?.status===401,'sign-in redirect rejected');
 response={ok:true,status:200,json:async()=>{throw Error('invalid JSON');}};
 failure=null;try{await call('poll');}catch(e){failure=e;}
 check(Boolean(failure),'malformed response rejected');
 check(cleared===5,'timeout handles cleared');

const report = {
  status:'pass',
  checks,
  groups:{
    videoLease:12,
    packetValidation:8,
    mode2AxisMapping:2,
    jpegFallback:5,
    transportSecurityAndLifecycle:12,
    mockedRelayApi:10
  },
  scope:'static extraction, pure-function and mocked client API tests against the generated Rev40 candidate; does not establish real phone, RC2, LAN, or carrier-network connectivity'
};
console.log(JSON.stringify(report,null,2));
const out=path.join('eoir-evidence','rev40-mobile-link-unit.json');
if(fs.existsSync(path.dirname(out)))fs.writeFileSync(out,JSON.stringify(report,null,2));

})().catch(error=>{console.error(error);process.exitCode=1;});

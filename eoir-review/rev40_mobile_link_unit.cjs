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


const pollSource=extract('poll', /async function poll\(current, resume = false\) \{[\s\S]*?\n  \}\n\n  function requestPassword/).replace(/\n\n  function requestPassword$/, '');
const pollContext=vm.createContext({performance:{now:()=>100},setTimeout:(fn,ms)=>{pollContext.delay=ms;return 1;}});
vm.runInContext('let session,pollGeneration,error,configuring,refreshCamera,steps,timer,directLink; const supportsDirect=true,pollMs=80; let live=false,applied=0,followed=0,reset=0,closed=0,stored=0,updates=0; const hostPageId=()=>"test"; const directLive=()=>live; const followDirect=()=>{followed++}; const applyPacket=()=>{applied++}; const resetLocal=()=>{reset++;pollGeneration++}; const storeSession=()=>{stored++}; const dialog={close:()=>{closed++}}; const updateStatus=()=>{updates++}; const eoir={camera:()=>({minZoom:1,maxZoom:10}),ready:()=>true}; let api; '+pollSource,pollContext);
const runPoll=async({live=false,sender='a',failure=0,stale=false}={})=>{
 pollContext.options={live,sender,failure,stale};
 await vm.runInContext('session={id:"s",hostKey:"k",camera:{minZoom:1,maxZoom:10}};pollGeneration=0;error="";configuring=false;refreshCamera=false;directLink={sender:"a"};live=options.live;applied=followed=reset=closed=stored=updates=0;api=async()=>{if(options.stale)pollGeneration++;if(options.failure)throw Object.assign(Error("test failure"),{status:options.failure});return {sender:options.sender};};poll(session)',pollContext);
 return vm.runInContext('({applied,followed,reset,closed,stored,updates,session,error})',pollContext);
};
let state=await runPoll({live:true});
check(state.applied===0&&state.followed===1&&pollContext.delay===260,'live direct input suppresses same-sender relay');
state=await runPoll({live:false});
check(state.applied===1&&pollContext.delay===80,'expired direct input falls back to relay');
state=await runPoll({live:true,sender:'b'});
check(state.applied===1,'different sender is forwarded for validation');
state=await runPoll({stale:true});
check(state.applied===0&&state.followed===0&&state.updates===0,'obsolete poll generation cannot apply input');
state=await runPoll({failure:404});
check(!state.session&&state.reset===1&&state.closed===1&&state.stored===1,'expired session resets local state');
state=await runPoll({failure:401});
check(!state.session&&state.reset===1&&state.closed===1,'unauthorized session resets local state');
state=await runPoll({failure:503});
check(state.session&&state.reset===0&&state.error==='test failure'&&pollContext.delay===80,'transient failure preserves session and retries');


const followSource=followDirect.replace(/\n  let refreshCamera = false;$/, '');
const followContext=vm.createContext({performance:{now:()=>100}});
vm.runInContext('let directLink,live,leaseActive,closed; const directLive=()=>live; const videoLease={}; const relayVideoLeaseActive=()=>leaseActive; const closeDirect=()=>{closed++;directLink=null}; '+followSource,followContext);
const runFollow=(data,live=false,leaseActive=false)=>{
 followContext.options={data,live,leaseActive};
 return vm.runInContext('directLink={sender:"a",negotiation:"n",channel:{readyState:"open"}};live=options.live;leaseActive=options.leaseActive;closed=0;followDirect({},options.data);({closed,retained:!!directLink})',followContext);
};
check(runFollow({},true).retained,'incomplete poll retains live direct connection');
check(runFollow({sender:'a'},false,true).retained,'video lease retains direct connection after input expiry');
check(runFollow({sender:'b'},true,true).closed===1,'different sender closes previous direct connection');
check(runFollow({},false,false).closed===1,'expired input and video lease close direct connection');
check(runFollow({packet:{},sender:'a',age:0,directOffer:{negotiation:'n'}}).retained,'same negotiation is idempotent');
check(runFollow({packet:{},sender:'a',age:1800,directOffer:{negotiation:'n'}},false,false).closed===1,'stale offer closes expired connection');


/* A real extracted followDirect with a deterministic peer; no network or device. */
const retryContext=vm.createContext({performance:{now:()=>100}});
vm.runInContext(`
let directLink, session={id:"test",hostKey:"synthetic"}, created=0;
const peers=[], answers=[];
const directChannelLabel="tsd-flight-control", relayForceJpeg=true;
const directInputPeer=()=>{
  created++;
  const p={connectionState:"new", close(){this.connectionState="closed";},
    setRemoteDescription:async()=>{}, getTransceivers:()=>[],
    createAnswer:async()=>({type:"answer",sdp:"synthetic-answer"})};
  peers.push(p); return p;
};
const directDescription=async(p,a)=>a.sdp;
const api=async(action,data)=>{answers.push(data);};
const hostPageId=()=>"synthetic-host";
const closeDirect=()=>{const p=directLink;directLink=null;p?.peer.close();};
const directLive=()=>false,videoLease=null,relayVideoLeaseActive=()=>false;
`+followSource,retryContext);
const retryOffer={packet:{},sender:'test-peer',age:0,directOffer:{negotiation:'test-n',sdp:'synthetic-offer'}};
retryContext.offer=retryOffer;
const settleRetry=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
vm.runInContext('followDirect(session,offer)',retryContext);
await settleRetry();
check(vm.runInContext('created===1&&answers.length===1',retryContext),'initial direct negotiation answers once');
vm.runInContext('followDirect(session,offer)',retryContext);
check(vm.runInContext('created===1',retryContext),'healthy duplicate offer stays idempotent');
vm.runInContext('peers[0].connectionState="failed";peers[0].onconnectionstatechange();',retryContext);
vm.runInContext('followDirect(session,offer)',retryContext);
await settleRetry();
check(vm.runInContext('created===2&&directLink.peer===peers[1]&&answers.length===2',retryContext),'failed peer must not suppress same-offer renegotiation');

/* Superseded async negotiations must never publish a stale answer. */
const staleContext=vm.createContext({performance:{now:()=>100}});
vm.runInContext(`
let directLink, session={id:"test",hostKey:"synthetic"}, created=0, releaseOld;
const peers=[], answers=[];
const directChannelLabel="tsd-flight-control", relayForceJpeg=true;
const directInputPeer=()=>{
  const index=created++;
  const p={connectionState:"new", answerCalls:0, close(){this.connectionState="closed";},
    setRemoteDescription:()=>index===0?new Promise(resolve=>{releaseOld=resolve;}):Promise.resolve(),
    getTransceivers:()=>[],
    createAnswer:async function(){this.answerCalls++;return {type:"answer",sdp:"answer-"+index};}};
  peers.push(p); return p;
};
const directDescription=async(p,a)=>a.sdp;
const api=async(action,data)=>{answers.push(data);};
const hostPageId=()=>"synthetic-host";
const closeDirect=()=>{const p=directLink;directLink=null;p?.peer.close();};
const directLive=()=>false,videoLease=null,relayVideoLeaseActive=()=>false;
`+followSource,staleContext);
staleContext.offer=retryOffer;
vm.runInContext('followDirect(session,offer); peers[0].connectionState="failed"; peers[0].onconnectionstatechange();',staleContext);
check(vm.runInContext('directLink===null',staleContext),'terminal peer detaches immediately');
vm.runInContext('followDirect(session,offer)',staleContext);
await settleRetry();
check(vm.runInContext('directLink.peer===peers[1]&&answers.length===1&&answers[0].sdp==="answer-1"',staleContext),'replacement peer publishes its own answer');
vm.runInContext('releaseOld(); peers[0].onconnectionstatechange()',staleContext);
await settleRetry();
check(vm.runInContext('peers[0].answerCalls===0&&answers.length===1&&directLink.peer===peers[1]',staleContext),'obsolete remote completion and failure callback cannot modify replacement');

const report = {
  status:'pass',
  checks,
  groups:{
    videoLease:12,
    packetValidation:8,
    mode2AxisMapping:2,
    jpegFallback:5,
    transportSecurityAndLifecycle:12,
    mockedRelayApi:10,
    mockedPollLifecycle:7,
    mockedDirectRetention:6,
    mockedDirectRenegotiation:3,
    mockedStaleNegotiation:3
  },
  scope:'static extraction, pure-function and mocked client API tests against the generated Rev40 candidate; does not establish real phone, RC2, LAN, or carrier-network connectivity'
};
console.log(JSON.stringify(report,null,2));
const out=path.join('eoir-evidence','rev40-mobile-link-unit.json');
if(fs.existsSync(path.dirname(out)))fs.writeFileSync(out,JSON.stringify(report,null,2));

})().catch(error=>{console.error(error);process.exitCode=1;});

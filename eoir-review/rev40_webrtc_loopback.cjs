const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async()=>{
  const candidate=fs.readFileSync('eoir-evidence/TSD_EOIR_Rev40_candidate.html','utf8');
  const match=candidate.match(/const directChannelLabel = "([^"]+)";/);
  assert(match,'Rev40 direct data-channel label missing');
  const label=match[1];
  assert.equal(label,'tsd-flight-control','unexpected direct control channel label');

  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage();
  const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(String(error)));
  const base='http://127.0.0.1:8765/';
  await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});

  const result=await page.evaluate(async(label)=>{
    if(!window.isSecureContext)throw Error('localhost is not treated as a secure context');
    if(typeof RTCPeerConnection!=='function')throw Error('RTCPeerConnection unavailable');
    const a=new RTCPeerConnection({iceServers:[]});
    const b=new RTCPeerConnection({iceServers:[]});
    const pendingA=[],pendingB=[];
    let aReady=false,bReady=false;
    let receivedResolve,receivedReject;
    const received=new Promise((resolve,reject)=>{receivedResolve=resolve;receivedReject=reject;});
    const failTimer=setTimeout(()=>receivedReject(new Error('data channel message timeout')),12000);
    const add=(peer,candidate)=>peer.addIceCandidate(candidate).catch(error=>receivedReject(error));
    a.onicecandidate=e=>{if(e.candidate){if(bReady)add(b,e.candidate);else pendingB.push(e.candidate);}};
    b.onicecandidate=e=>{if(e.candidate){if(aReady)add(a,e.candidate);else pendingA.push(e.candidate);}};
    let inbound=null;
    b.ondatachannel=e=>{
      inbound=e.channel;
      inbound.onmessage=event=>receivedResolve(event.data);
    };
    const outbound=a.createDataChannel(label,{ordered:true});
    const opened=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('outbound data channel open timeout')),12000);
      outbound.onopen=()=>{clearTimeout(timer);resolve();};
      outbound.onerror=()=>{clearTimeout(timer);reject(new Error('outbound data channel error'));};
    });
    try{
      await a.setLocalDescription(await a.createOffer());
      await b.setRemoteDescription(a.localDescription);
      bReady=true;
      for(const candidate of pendingB.splice(0))await b.addIceCandidate(candidate);
      await b.setLocalDescription(await b.createAnswer());
      await a.setRemoteDescription(b.localDescription);
      aReady=true;
      for(const candidate of pendingA.splice(0))await a.addIceCandidate(candidate);
      await opened;
      const payload={axes:[0.1,-0.2,0.3,-0.4],arm:false,stop:0,stopHeld:false,mode:1,gimbal:-35,zoom:1,capture:0,cameraRevision:0,commands:{},sequence:7};
      outbound.send(JSON.stringify(payload));
      const message=await received;
      clearTimeout(failTimer);
      const decoded=JSON.parse(message);
      if(decoded.sequence!==7||decoded.axes[2]!==0.3||decoded.gimbal!==-35)throw Error('received control payload mismatch');
      const report={
        status:'pass',
        secureContext:window.isSecureContext,
        iceServers: a.getConfiguration().iceServers.length,
        channelLabel:outbound.label,
        channelState:outbound.readyState,
        iceConnectionState:a.iceConnectionState,
        peerConnectionState:a.connectionState,
        messageRoundTrip:true,
        sequence:decoded.sequence,
        axes:decoded.axes,
        gimbal:decoded.gimbal
      };
      outbound.close();a.close();b.close();
      return report;
    }catch(error){
      clearTimeout(failTimer);
      const report={status:'fail',error:String(error),a:{connection:a.connectionState,ice:a.iceConnectionState},b:{connection:b.connectionState,ice:b.iceConnectionState},outbound:outbound.readyState,inbound:inbound?.readyState||null};
      outbound.close();a.close();b.close();
      return report;
    }
  },label);

  await browser.close();
  assert.equal(result.status,'pass',JSON.stringify(result));
  assert.deepEqual(pageErrors,[]);
  const report={
    ...result,
    scope:'real Chromium WebRTC loopback between two local peer connections using the Rev40 control-channel label; validates browser DataChannel negotiation and payload delivery only, not cross-device LAN/NAT/carrier connectivity or an actual phone/RC2'
  };
  fs.writeFileSync(path.join('eoir-evidence','rev40-webrtc-loopback.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});

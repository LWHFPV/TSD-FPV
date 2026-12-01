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

  // Use the actual generated candidate functions, not a second hand-written host.
  const extract=(regex,name)=>{const m=candidate.match(regex);assert(m,name+' missing');return m[0];};
  const hostSource=[
    extract(/function directInputPeer\(\) \{[\s\S]*?\n\}/,'peer factory'),
    extract(/async function directDescription\(peer, description\) \{[\s\S]*?\n\}/,'SDP helper'),
    extract(/const readDirectPacket = \(\(\) => \{[\s\S]*?\n\}\)\(\);/,'packet parser'),
    extract(/  function closeDirect\(\) \{[\s\S]*?\n  \}/,'closeDirect'),
    extract(/  function followDirect\(current, data\) \{[\s\S]*?\n  \}\n  let refreshCamera = false;/,'followDirect').replace(/\n  let refreshCamera = false;$/,'')
  ].join('\n');
  let hostIntegration;
  try {
    hostIntegration=await page.evaluate(async({label,hostSource})=>{
      const host=new Function('directChannelLabel',hostSource+'\n'+
        'let directLink=null, session={id:"test",hostKey:"synthetic"}, videoLease=null, lastSequence=0, sequenceSender=null;'+
        'const answers=[],applied=[],qrDiagnostics={rejectedInvalid:0,rejectedSequence:0};'+
        'const relayForceJpeg=true,directFreshMs=1000,view={stopTrack(){}};'+
        'const hostPageId=()=>"synthetic-host",directLive=()=>false,relayVideoLeaseActive=()=>false,updateStatus=()=>{};'+
        'const api=async(action,data)=>{answers.push(data);};'+
        'const applyPacket=(data)=>{applied.push(data.packet);sequenceSender=data.sender;lastSequence=data.packet.sequence;};'+
        'return {session,answers,applied,qrDiagnostics,followDirect,closeDirect,directDescription,get link(){return directLink;}};')(label);
      const remotes=[];
      const wait=async(predicate,name)=>{
        const end=performance.now()+12000;
        while(performance.now()<end){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}
        throw Error(name+' timeout');
      };
      const packet=sequence=>({axes:[0.1,-0.2,0.3,-0.4],arm:false,stop:0,stopHeld:false,mode:1,gimbal:-35,zoom:1,capture:0,cameraRevision:0,commands:{},sequence});
      const check=(condition,label)=>{if(!condition)throw Error(label);checks.push(label);};
      const checks=[];
      const connect=async(negotiation)=>{
        const remote=new RTCPeerConnection({iceServers:[]});remotes.push(remote);
        const channel=remote.createDataChannel(label,{ordered:true});
        const sdp=await host.directDescription(remote,await remote.createOffer());
        const offer={sender:'test-peer',age:0,packet:packet(1),directOffer:{negotiation,sdp}};
        const count=host.answers.length;
        host.followDirect(host.session,offer);
        const connection=host.link;
        if(!connection)throw Error('host connection not created');
        host.followDirect(host.session,offer);
        check(host.link===connection,'duplicate offer retains peer '+negotiation);
        await wait(()=>host.answers.length>count,'host answer');
        const answer=host.answers[count];
        if(answer.negotiation!==negotiation)throw Error('wrong negotiation answer');
        await remote.setRemoteDescription({type:'answer',sdp:answer.sdp});
        await wait(()=>channel.readyState==='open'&&host.link?.channel?.readyState==='open','real host channel');
        check(host.answers.length===count+1,'single SDP answer '+negotiation);
        return {remote,channel,connection};
      };
      try{
        const first=await connect('n1');
        first.channel.send(JSON.stringify(packet(7)));
        await wait(()=>host.applied.length===1,'first payload');
        check(host.applied[0].sequence===7,'first real payload applied');
        first.channel.send(JSON.stringify(packet(7)));
        await wait(()=>host.qrDiagnostics.rejectedSequence===1,'replay rejection');
        check(host.applied.length===1,'replay did not apply');
        first.channel.send(JSON.stringify({...packet(8),axes:[0,0,2,0]}));
        await wait(()=>host.qrDiagnostics.rejectedInvalid===1,'invalid packet rejection');
        check(host.applied.length===1,'invalid packet did not apply');
        const obsolete=first.connection.peer.onconnectionstatechange;
        first.connection.peer.close();obsolete();
        check(host.link===null,'closed host peer detached');
        first.remote.close();
        const second=await connect('n2');
        obsolete();
        check(host.link===second.connection,'obsolete callback cannot detach new peer');
        second.channel.send(JSON.stringify(packet(8)));
        await wait(()=>host.applied.length===2,'replacement payload');
        check(host.applied[1].sequence===8,'replacement real payload applied');
        return {status:'pass',checks,appliedSequences:host.applied.map(p=>p.sequence),rejectedSequence:host.qrDiagnostics.rejectedSequence,rejectedInvalid:host.qrDiagnostics.rejectedInvalid,scope:'real Chromium peers invoking extracted candidate host negotiation, SDP and packet validation; synthetic signaling API and packet sink, no physical phone or live relay'};
      }finally{host.closeDirect();for(const remote of remotes)remote.close();}
    },{label,hostSource});
  }finally{await browser.close();}

  assert.equal(result.status,'pass',JSON.stringify(result));
  assert.deepEqual(pageErrors,[]);
  const report={
    ...result,
    hostIntegration,
    scope:'real Chromium WebRTC loopback between two local peer connections using the Rev40 control-channel label; validates browser DataChannel negotiation and payload delivery only, not cross-device LAN/NAT/carrier connectivity or an actual phone/RC2'
  };
  fs.writeFileSync(path.join('eoir-evidence','rev40-webrtc-loopback.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});

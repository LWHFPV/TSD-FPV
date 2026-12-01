'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const EXPECTED = '61a1623c2496b6c32d07d3fae15b961747b9df346d05c0d6a217862533ecd6b0';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function patch(source) {
  assert.equal(hash(Buffer.from(source)), EXPECTED, 'unknown upstream; manual re-review required');
  let s = source;
  function replace(a,b) {
    assert.ok(s.includes(a) && s.indexOf(a) === s.lastIndexOf(a), 'unexpected source anchor: '+a);
    s = s.replace(a,b);
  }
  replace('async function autoConnect(){', 'let sessionGeneration=0;\nasync function autoConnect(){');
  replace("const proof=invite;invite='';", "const generation=++sessionGeneration,proof=invite;invite='';");
  replace("const r=await api('login',{id:sid,invite:proof});", "const r=await api('login',{id:sid,invite:proof});if(generation!==sessionGeneration)return;");
  replace("catch(e){$('loginNote').textContent='연결 실패:", "catch(e){if(generation!==sessionGeneration)return;$('loginNote').textContent='연결 실패:");
  replace("finally{$('preview').disabled=false;}}", "finally{if(generation===sessionGeneration)$('preview').disabled=false;}}");
  replace('busy=true;const sent=cmd,started=performance.now();', 'busy=true;const generation=sessionGeneration,requestToken=token,current=()=>generation===sessionGeneration&&requestToken===token;const sent=cmd,started=performance.now();');
  replace('command:sent});state=r.state||{};', 'command:sent});if(!current())return;state=r.state||{};');
  replace("catch(e){neutral();fresh=0;$('note').textContent='연결 오류:", "catch(e){if(!current())return;neutral();fresh=0;$('note').textContent='연결 오류:");
  replace('finally{busy=false;}}', 'finally{if(current())busy=false;}}');
  replace("$('disconnect').onclick=async()=>{neutral();", "$('disconnect').onclick=async()=>{++sessionGeneration;busy=false;$('preview').disabled=false;neutral();");
  return s;
}
function extract(s, start, end) {
  const i=s.indexOf(start), j=s.indexOf(end,i);
  assert.ok(i>=0&&j>i,'source fragment missing'); return s.slice(i,j);
}
function setup(s, token) {
  const requests=[], nodes={}, paints=[];
  const ctx=vm.createContext({$:id=>nodes[id]??={textContent:'',hidden:false,disabled:false},api:(action,data)=>action==='depart'?Promise.resolve({}):new Promise((resolve,reject)=>requests.push({action,resolve,reject})),performance:{now:()=>100},history:{replaceState(){}},location:{pathname:'/'},paint:()=>paints.push(run('state.mode||null')),neutral(){},apOpen:()=>run('opened++'),liveView:()=>false,submitView(){}});
  const run=code=>vm.runInContext(code,ctx);
  run(`let token=${JSON.stringify(token)},sid='${'a'.repeat(32)}',invite='${'b'.repeat(48)}',busy=false,cmd=null,seq=0,commandAt=0,state={},fresh=0,displayFresh=0,amNextInput=0,queuedView=null,pendingMap=null,apSocket=null,opened=0;\n`+extract(s,s.includes('let sessionGeneration=0;')?'let sessionGeneration=0;':'async function autoConnect(){','\nfunction apChannel(')+'\n'+extract(s,'async function poll(){','\nsetInterval(()=>{if(performance.now()>=fresh')+'\n'+extract(s,"$('disconnect').onclick=async()=>{",";document.addEventListener('visibilitychange'")+';');
  return {run,requests,nodes,paints,disconnect:()=>run("$('disconnect').onclick()")};
}
async function trial(s, fixed) {
  const report=[];
  const a=setup(s,'c'.repeat(64)), old=a.run('poll()'); await a.disconnect();
  a.requests[0].resolve({state:{mode:'MISSION',alt:123,grant:true}}); await old;
  const stale=a.run('({mode:state.mode||null,alt:state.alt||null,fresh,token:!!token})');
  assert.equal(stale.token,false); assert.equal(stale.mode,fixed?null:'MISSION'); assert.equal(stale.fresh,fixed?0:950); report.push({case:'late telemetry success',observed:stale});
  const b=setup(s,''), login=b.run('autoConnect()'); await b.disconnect();
  b.requests[0].resolve({token:'d'.repeat(64)}); await login;
  const late=b.run('({token:!!token,opened,busy})'); assert.equal(late.token,!fixed); assert.equal(late.opened,fixed?0:1); assert.equal(b.nodes.login.hidden,!fixed); report.push({case:'late login success',observed:late});
  if(fixed){
    const c=setup(s,'c'.repeat(64)), pending=c.run('poll()'); await c.disconnect(); c.requests[0].reject(Error('late error')); await pending;
    assert.equal(c.nodes.note?.textContent||'',''); assert.equal(c.run('fresh'),0); report.push({case:'late telemetry rejection',pass:true});
    const d=setup(s,''), auth=d.run('autoConnect()'); await d.disconnect(); d.requests[0].reject(Error('late auth failure')); await auth;
    assert.ok(d.nodes.loginNote.textContent.startsWith('연결 종료')); assert.equal(d.nodes.preview.disabled,false); report.push({case:'late login rejection',pass:true});
    const e=setup(s,'c'.repeat(64)), ongoing=e.run('poll()'); await e.disconnect(); e.run("token='"+'e'.repeat(64)+"'"); const fresh=e.run('poll()'); e.requests[0].resolve({state:{mode:'OLD'}}); await ongoing; assert.equal(e.run('busy'),true); e.requests[1].resolve({state:{mode:'NEW'}}); await fresh; assert.equal(e.run('state.mode'),'NEW'); assert.equal(e.run('busy'),false); report.push({case:'old request cannot unlock newer request',pass:true});
    const f=setup(s,''), normal=f.run('autoConnect()'); f.requests[0].resolve({token:'d'.repeat(64)}); await normal; assert.equal(f.run('opened'),1); f.requests[1].resolve({state:{mode:'HOLD'}}); await Promise.resolve(); await Promise.resolve(); assert.equal(f.run('state.mode'),'HOLD'); report.push({case:'normal login and poll preserved',pass:true});
  }
  return report;
}
async function verify(bytes) {
  const source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  assert.ok(Buffer.from(source).equals(bytes)); const candidate=patch(source);
  for(const match of candidate.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(match[1]);
  return {scope:'simulation-only extracted functions with mocked transport; no real credentials, backend or physical device; not deployed',sourceSha256:hash(bytes),candidateSha256:hash(Buffer.from(candidate)),baseline:await trial(source,false),corrected:await trial(candidate,true)};
}
module.exports={patch,verify};
if(require.main===module) verify(fs.readFileSync(process.argv[2])).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e);process.exitCode=1;});

/* TSD 비행·촬영 기록관리 Rev15 — forest route only */
(()=>{
'use strict';
const isForestSite=l=>(l.origin==='https://lwhfpv.github.io'&&l.pathname==='/TSD-FPV/forest-patrol-planning.html')||(l.origin==='https://tsd-fpv.flydragon103.workers.dev'&&(l.pathname==='/forest-patrol-planning.html'||l.pathname==='/forest-patrol-planning'));
if(!isForestSite(location))return;
// Shared serializer and per-shard conflict handling. No credentials or network.
const TYPES=['flight','photo','outline','optics'];
const MAX_BYTES=16*1024*1024;
const keyOK=k=>typeof k==='string'&&/^(flight\/[a-f0-9]{64}|photo\/[a-f0-9]|outline\/[a-f0-9]|optics\/main)$/.test(k);
const hash64=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const coord=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;
const outlineNibble=s=>{let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return (h>>>0).toString(16).slice(-1);};
function shardKey(type,id){if(type==='flight'&&hash64(id))return 'flight/'+id;if(type==='photo'&&hash64(id))return 'photo/'+id[0];if(type==='outline'&&typeof id==='string'&&id.length>0&&id.length<=512)return 'outline/'+outlineNibble(id);if(type==='optics'&&id==='main')return 'optics/main';throw Error('동기화 기록 ID 오류');}
function stringify(x){return JSON.stringify(x);}
async function digest(x){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(typeof x==='string'?x:stringify(x)))),v=>v.toString(16).padStart(2,'0')).join('');}
function validValue(type,id,v){
 if(!v||typeof v!=='object'||Array.isArray(v))return false;
 if(type==='optics')return Object.keys(v).every(k=>k==='design'||k==='imageDimensions'||k==='recordOrder')&&(!v.recordOrder||(Array.isArray(v.recordOrder)&&v.recordOrder.length<=10000&&v.recordOrder.every(hash64)&&new Set(v.recordOrder).size===v.recordOrder.length))&&v.imageDimensions&&typeof v.imageDimensions==='object'&&!Array.isArray(v.imageDimensions)&&Object.keys(v.imageDimensions).length<=20000;
 if(v.id!==id)return false;
 if(type==='flight')return typeof v.name==='string'&&v.name.length<=512&&['DJI v14 헤더','CSV 위치 기록','DJI KMZ 계획','DJI 상세 비행','GeoJSON 경로'].includes(v.kind)&&Array.isArray(v.route)&&v.route.length<=50000&&v.route.every(coord)&&(v.point===null||coord(v.point))&&(!v.samples||(Array.isArray(v.samples)&&v.samples.length<=50000&&v.samples.every(a=>Array.isArray(a)&&a.length===13&&coord(a.slice(1,3)))))&&(!v.points||(Array.isArray(v.points)&&v.points.length<=50000&&v.points.every(p=>p&&coord(p.point))))&&(!v.photoPoints||(Array.isArray(v.photoPoints)&&v.photoPoints.length<=50000&&v.photoPoints.every(coord)));
 if(type==='photo')return typeof v.name==='string'&&v.name.length<=255&&Number.isInteger(v.size)&&v.size>=4&&v.size<=MAX_BYTES*4&&(v.point===null||coord(v.point))&&(v.cameraPitchDeg==null||Number.isFinite(v.cameraPitchDeg)&&Math.abs(v.cameraPitchDeg)<=180)&&['datetime','offset','subsec','gpsDate','camera'].every(k=>typeof v[k]==='string'&&v[k].length<=512)&&(v.gpsTime===null||(Array.isArray(v.gpsTime)&&v.gpsTime.length===3&&v.gpsTime.every(Number.isFinite)));
 return typeof v.label==='string'&&v.label.length<=150&&typeof v.date==='string'&&v.date.length<=20&&Number.isInteger(v.count)&&v.count>0&&Array.isArray(v.outline)&&v.outline.length>0&&v.outline.length<=10000&&v.outline.every(coord)&&Number.isFinite(v.area);
}
function validateShard(key,doc){
 if(!keyOK(key)||!doc||doc.schema!==1||!Array.isArray(doc.items)||Object.keys(doc).sort().join(',')!=='items,schema')throw Error('기록 형식 오류');
 const type=key.split('/')[0],limit=type==='flight'||type==='optics'?1:type==='outline'?4000:4000;
 if(doc.items.length>limit)throw Error('기록 개수 제한');
 const seen=new Set();
 for(const e of doc.items){
  if(!e||Object.keys(e).sort().join(',')!=='deleted,id,rev,value'||seen.has(e.id)||!Number.isSafeInteger(e.rev)||e.rev<0||typeof e.deleted!=='boolean'||shardKey(type,e.id)!==key||(e.deleted?e.value!==null:!validValue(type,e.id,e.value)))throw Error('기록 내용 오류');
  seen.add(e.id);
 }
 return {schema:1,items:[...doc.items].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)};
}
function rank(type,value){
 if(type==='flight')return (value.samples?.length||0)*1000000+(value.points?.length||0)*100000+(value.route?.length||0);
 if(type==='photo')return (Number.isFinite(value.cameraPitchDeg)?2:0)+(value.point?1:0);
 if(type==='outline')return value.count;
 return value.design?1:0;
}
function select(type,a,b){
 if(!a)return b;if(!b)return a;
 // Even when first imported on two browsers, preserve a richer record.
 if(type==='optics'&&!a.deleted&&!b.deleted){
  const chosen=a.rev!==b.rev?(a.rev>b.rev?a:b):(rank(type,a.value)>=rank(type,b.value)?a:b),other=chosen===a?b:a;
  const same=a.rev===b.rev;
  return {...chosen,value:{design:same?(chosen.value.design??other.value.design??null):(chosen.value.design??null),imageDimensions:{...other.value.imageDimensions,...chosen.value.imageDimensions},recordOrder:[...new Set([...(a.value.recordOrder||[]),...(b.value.recordOrder||[])])]}};
 }
 if(a.rev!==b.rev)return a.rev>b.rev?a:b;
 if(a.deleted!==b.deleted)return a.deleted?a:b;
 if(a.deleted)return a;
 const ar=rank(type,a.value),br=rank(type,b.value);
 return ar===br?a:ar>br?a:b;
}
function mergeShard(key,a,b){
 a=validateShard(key,a);b=validateShard(key,b);const type=key.split('/')[0],m=new Map(a.items.map(e=>[e.id,e]));
 for(const e of b.items)m.set(e.id,select(type,m.get(e.id),e));
 return validateShard(key,{schema:1,items:[...m.values()]});
}
const emptyShard=()=>({schema:1,items:[]});

/* Rev16: private synchronization bridge (one existing administrator login; no raw file transfer). */
const privateSync=(()=>{
 const w=window,BASE='https://tsd-forest-private.flydragon103.workers.dev/v1',META='tsd-forest-sync-meta-r16',SESSION='tsd-forest-sync-session-r16';
 let session='',meta=new Map(),reader=null,writer=null,ready=null,ui=null,logoutUI=null,timer=null,running=false,gen=0,period=null,blocked=false,authEpoch=0;
 const metaKey=(type,id)=>type+':'+id;
 function tell(text){if(ui)ui.textContent=text;}
 try{const raw=JSON.parse(w.localStorage.getItem(META)||'[]');if(!Array.isArray(raw))throw Error();for(const a of raw){if(!Array.isArray(a)||a.length!==4||!TYPES.includes(a[0])||typeof a[1]!=='string'||!Number.isSafeInteger(a[2])||a[2]<0||typeof a[3]!=='boolean')throw Error();shardKey(a[0],a[1]);meta.set(metaKey(a[0],a[1]),a);}}catch{blocked=true;}
 try{session=w.sessionStorage.getItem(SESSION)||'';}catch{}
 function persistMeta(next=meta){try{w.localStorage.setItem(META,JSON.stringify([...next.values()]));return true;}catch{blocked=true;tell('동기화 중지 · 로컬 변경 기록 저장 실패');return false;}}
 function isDeleted(type,id){return !!meta.get(metaKey(type,id))?.[3];}
 function marks(rows){if(blocked||!rows.length)return;for(const [type,id,deleted] of rows){shardKey(type,id);const k=metaKey(type,id),old=meta.get(k);meta.set(k,[type,id,Math.max(Date.now(),(old?.[2]||0)+1),!!deleted]);}persistMeta();change();}
 function mark(type,id,deleted=false){marks([[type,id,deleted]]);}
 function noteChanges(type,before,after){
  const m=new Map(before.map(x=>[x.id,x])),ops=[];
  for(const a of after){const old=m.get(a.id);if(!old||isDeleted(type,a.id)||(old!==a&&stringify(old)!==stringify(a)))ops.push([type,a.id,false]);}
  marks(ops);
 }
 function change(){gen++;schedule(1000);}
 function schedule(delay=0){if(!session||!reader||blocked)return;clearTimeout(timer);timer=setTimeout(run,delay);}
 function setSession(t){session=t;try{if(t)w.sessionStorage.setItem(SESSION,t);else w.sessionStorage.removeItem(SESSION);}catch{}if(logoutUI)logoutUI.hidden=!session;}
 function attach(status,logout){ui=status;logoutUI=logout;logout.hidden=!session;logout.onclick=stop;tell(blocked?'동기화 중지 · 로컬 상태 확인 필요':session?'비공개 동기화 연결 중':'비공개 동기화 · 관리자 인증 필요');}
 function stop(){authEpoch++;gen++;setSession('');clearTimeout(timer);tell('비공개 동기화 해제 · 이 기기 기록 유지');}
 function api(path,opts={},credential=session){
  return w.fetch(BASE+path,{...opts,headers:{Authorization:'Bearer '+credential,...opts.headers},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000)}).then(async r=>{
   if(r.status===401)throw Object.assign(Error('동기화 인증 필요'),{auth:true});if(!r.ok)throw Error('동기화 서버 응답 '+r.status);return r.json();});
 }
 async function login(key){
  const epoch=++authEpoch;gen++;if(blocked){tell('동기화 중지 · 로컬 상태 확인 필요');return;}
  tell('비공개 동기화 인증 중');
  try{const r=await api('/session',{method:'POST'},key);if(epoch!==authEpoch)return;if(typeof r.token!=='string'||r.token.length>2048)throw Error('인증 응답 오류');setSession(r.token);schedule();}
  catch(e){if(epoch===authEpoch)tell('비공개 동기화 연결 실패 · 기존 기록 유지');}
 }
 function collect(data){
  const docs=new Map(),seen=new Set();
  const put=(type,id,value)=>{const k=shardKey(type,id),m=meta.get(metaKey(type,id)),deleted=!!m?.[3];if(!docs.has(k))docs.set(k,emptyShard());if(seen.has(metaKey(type,id)))throw Error('동기화 기록 중복');seen.add(metaKey(type,id));docs.get(k).items.push({id,rev:m?.[2]||0,deleted,value:deleted?null:value});};
  for(const [type,rows] of [['flight',data.records],['photo',data.photoRecords],['outline',data.photoOutlines]])for(const row of rows)put(type,row.id,row);
  if(data.records.length||data.surveyOpticsInput?.design||Object.keys(data.surveyOpticsInput?.imageDimensions||{}).length||meta.has(metaKey('optics','main')))put('optics','main',{...data.surveyOpticsInput,recordOrder:data.records.map(x=>x.id)});
  for(const [type,id,rev,deleted] of meta.values())if(deleted&&!seen.has(metaKey(type,id)))put(type,id,null);
  for(const [k,v] of docs)docs.set(k,validateShard(k,v));return docs;
 }
 async function run(){
  if(running||!session||blocked||!reader)return;if(!ready()){schedule(1500);return;}
  running=true;const epoch=authEpoch,generation=gen,credential=session;let repeat=false;
  try{
   tell('비공개 동기화 중');
   const local=collect(reader()),index=await api('/index',{},credential);
   if(index.schema!==1||!Array.isArray(index.objects)||index.objects.length>10000)throw Error('동기화 목록 오류');
   const remote=new Map();for(const r of index.objects){if(!keyOK(r.key)||!/^[a-f0-9]{64}$/.test(r.hash)||remote.has(r.key))throw Error('동기화 목록 구조 오류');remote.set(r.key,r.hash);}
   const keys=[...new Set([...local.keys(),...remote.keys()])],all=new Map();
   for(let i=0;i<keys.length;i+=3){
    if(epoch!==authEpoch||generation!==gen||!ready()){repeat=true;return;}
    await Promise.all(keys.slice(i,i+3).map(async k=>{
      const a=local.get(k)||emptyShard(),encoded=stringify(a),ah=await digest(encoded),rh=remote.get(k);
      if(rh&&rh===ah){all.set(k,a);return;}
      const b=rh?validateShard(k,await api('/data/'+k,{},credential)):emptyShard();
      const merged=mergeShard(k,b,a);
      if(stringify(merged)===stringify(b)){all.set(k,b);return;}
      const packet=stringify(a);if(new TextEncoder().encode(packet).byteLength>MAX_BYTES)throw Error('동기화 묶음 용량 초과');
      all.set(k,validateShard(k,await api('/data/'+k,{method:'POST',headers:{'Content-Type':'application/json'},body:packet},credential)));
    }));
   }
   if(epoch!==authEpoch||generation!==gen||!ready()){repeat=true;return;}
   const next={records:[],photoRecords:[],photoOutlines:[],surveyOpticsInput:{design:null,imageDimensions:{}}},nextMeta=new Map(meta);
   for(const k of keys){const doc=all.get(k),type=k.split('/')[0];for(const e of doc.items){
     if(e.rev||e.deleted)nextMeta.set(metaKey(type,e.id),[type,e.id,e.rev,e.deleted]);
     if(e.deleted)continue;
     if(type==='flight')next.records.push(e.value);else if(type==='photo')next.photoRecords.push(e.value);else if(type==='outline')next.photoOutlines.push(e.value);else next.surveyOpticsInput=e.value;
   }}
   // Apply only after every shard has succeeded. An interrupted upload never erases local data.
   const positions=new Map((next.surveyOpticsInput.recordOrder||[]).map((id,i)=>[id,i]));next.records.sort((a,b)=>(positions.get(a.id)??1e9)-(positions.get(b.id)??1e9)||a.id.localeCompare(b.id));
   const unchanged=keys.every(k=>stringify(all.get(k))===stringify(local.get(k)||emptyShard()))&&next.records.map(x=>x.id).join(',')===reader().records.map(x=>x.id).join(',');
   if(!persistMeta(nextMeta))throw Error('동기화 변경 기록 저장 실패');
   if(!unchanged){const oldMeta=meta;meta=nextMeta;try{await writer(next);}catch(e){meta=oldMeta;persistMeta(oldMeta);throw e;}}
   else meta=nextMeta;
   if(epoch===authEpoch)tell('비공개 동기화 완료 · 비행 '+next.records.filter(x=>x.kind!=='DJI KMZ 계획').length+'건 · 사진 '+next.photoRecords.length+'장');
  }catch(e){if(epoch!==authEpoch)return;if(e.auth){setSession('');tell('비공개 동기화 인증 만료 · 관리자 인증 필요');}else tell('비공개 동기화 미완료 · 로컬 기록 유지');}
  finally{running=false;if(session&&(repeat||generation!==gen||epoch!==authEpoch))schedule(1200);}
 }
 function install(get,apply,isReady){reader=get;writer=apply;ready=isReady;if(session)schedule(1000);if(!period)period=setInterval(()=>{if(!document.hidden)schedule();},90000);w.addEventListener('online',()=>schedule());document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});}
 return {attach,login,stop,install,change,mark,marks,noteChanges,isDeleted};
})();

/* Rev15: field-only derived evidence. No network, storage, or aircraft commands. */
(function(root){
'use strict';
const fin=Number.isFinite, coord=p=>Array.isArray(p)&&p.length===2&&p.every(fin)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
function normalizeStored(r){
 // Only repair legacy detailed records for which independently recorded track
 // distance corroborates the exact 1000x scale error. Preserve original value as provenance.
 const s=r?.stats,d=r?.distance,t=s?.trackDistance;
 if(r?.kind!=='DJI 상세 비행'||!s||s.distanceUnit==='m'||s.distanceBasis!=='DJI 기록 요약'||!fin(d)||d!==s.distance||!fin(t)||t<10||d/t<800||d/t>1200)return r;
 const m=d/1000;
 return {...r,distance:m,stats:{...s,distance:m,distanceUnit:'m',distanceBasis:'DJI 기록 요약 · 기존 1000배 단위 정정',legacyDistanceM:d}};
}
function launch(r){
 const s=r?.samples?.[0];
 if(s&&fin(s[0])&&s[0]>=0&&s[0]<=10&&fin(s[3])&&Math.abs(s[3])<=5&&coord([s[1],s[2]]))return {point:[s[1],s[2]],confirmed:true,label:'실제 이륙점 (로그 추정)'};
 return r?.kind!=='DJI KMZ 계획'&&coord(r?.point)?{point:r.point,confirmed:false,label:'기록 시작점 · 이륙 미확인'}:null;
}
function tracks(r){
 if(!r?.samples?.length)return Array.isArray(r?.route)&&r.route.length>1?[r.route]:[];
 const out=[];let a=[],last=null;
 const flush=()=>{if(a.length>1)out.push(a);a=[];};
 for(const s of r.samples){
  const p=[s[1],s[2]],t=s[0];
  if(!coord(p)||!fin(t)){flush();last=null;continue;}
  if(last!==null&&(t<last||t-last>5))flush();
  a.push(p);last=t;
 }
 flush();return out;
}
function xmpPitch(b){
 const decoder=new TextDecoder();let p=2,values=[];
 if(b[0]!==255||b[1]!==216)return null;
 while(p+4<=b.length){if(b[p++]!==255)break;while(b[p]===255)p++;const marker=b[p++];if(marker===0xda||marker===0xd9)break;if(marker===1||(marker>=0xd0&&marker<=0xd7))continue;
  const n=b[p]*256+b[p+1];if(n<2||p+n>b.length)break;
  if(marker===225){const str=decoder.decode(b.subarray(p+2,p+n));if(str.startsWith('http://ns.adobe.com/xap/1.0/\0')&&/xmlns:drone-dji\s*=\s*["']https?:\/\/www\.dji\.com\/drone-dji\/1\.0\/["']/.test(str)){
    for(const m of str.matchAll(/(?:drone-dji:GimbalPitchDegree\s*=\s*["']([+-]?\d+(?:\.\d+)?)["']|<drone-dji:GimbalPitchDegree>\s*([+-]?\d+(?:\.\d+)?)\s*<\/drone-dji:GimbalPitchDegree>)/g))values.push(Number(m[1]??m[2]));
  }}
  p+=n;
 }
 return values.length&&values.every(x=>fin(x)&&x>=-180&&x<=180&&x===values[0])?values[0]:null;
}
function signals(r){
 const out=[];let prev=null,last=null;
 for(const s of r?.samples||[]){
  if(!fin(s[0])||!coord([s[1],s[2]])){prev=null;last=null;continue;}
  if(last!==null&&(s[0]<last||s[0]-last>5))prev=null;
  if(s[8]===true&&prev===false)out.push({t:s[0],point:[s[1],s[2]],pitch:fin(s[7])?s[7]:null,mode:s[9]});
  prev=typeof s[8]==='boolean'?s[8]:null;last=s[0];
 }
 return out;
}
function angleSummary(photos,events){
 const classify=xs=>({down:xs.filter(x=>fin(x)&&Math.abs(x+90)<=3).length,horizontal:xs.filter(x=>fin(x)&&Math.abs(x)<=3).length,other:xs.filter(x=>fin(x)&&Math.abs(x+90)>3&&Math.abs(x)>3).length,unknown:xs.filter(x=>!fin(x)).length});
 return {jpeg:classify(photos.map(p=>p.cameraPitchDeg)),log:classify(events.map(p=>p.pitch))};
}
function combined(plan,flights,photos,precision,photoMatch,zone){
 if(!plan?.points?.some(p=>p.photo)||!flights.length)return null;
 const pts=plan.points.filter(p=>p.photo),reached=new Set(),confirmed=new Set(),seen=new Map(),matchedIds=new Map(),events=[],rows=[];
 for(const f of [...new Map(flights.map(x=>[x.id,x])).values()]){
  const c=precision.compare(plan,f);if(!c)continue;
  for(const m of c.matches)if(m.d<=5)reached.add(m.index);
  const a=photoMatch.match(plan,f,c,photos,zone);
  for(const m of a.matched){if(!matchedIds.has(m.id))matchedIds.set(m.id,new Set());matchedIds.get(m.id).add(m.index);}
  const sig=signals(f);events.push(...sig);rows.push({id:f.id,near:c.within5,signals:sig.length,distance:f.distance,duration:f.duration});
  const ids=new Set(a.matched.map(m=>m.id));for(const p of photos)if(ids.has(p.id))seen.set(p.id,p);
 }
 for(const v of matchedIds.values())if(v.size===1)confirmed.add([...v][0]);
 const angles=angleSummary([...seen.values()],events);
 return {planned:pts.length,flights:rows.length,near:reached.size,unreached:pts.filter(p=>!reached.has(p.index)).map(p=>p.index),jpeg:confirmed.size,unconfirmed:pts.filter(p=>!confirmed.has(p.index)).map(p=>p.index),signals:events.length,angles,rows,distance:rows.every(r=>fin(r.distance))?rows.reduce((n,r)=>n+r.distance,0):null,duration:rows.every(r=>fin(r.duration))?rows.reduce((n,r)=>n+r.duration,0):null};
}
const api={normalizeStored,launch,tracks,xmpPitch,signals,angleSummary,combined};
if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestField15=api;
})(globalThis);

/* Independent authenticated keychain service adapter. Deployment must set the verified Worker origin. */
(function(root){
 'use strict';
 const SERVICE_ORIGIN='https://tsd-forest-log-auth.flydragon103.workers.dev'; // populated only after a separately authorized, verified Access Worker is configured
 const base=new URL('./',document.currentScript.src);
 let peer=null,session=null;
 const error=m=>Error(m);
 function connect(){
   if(!SERVICE_ORIGIN)return Promise.reject(error('웹 TXT 복호화 서버 연결 미설정'));
   if(peer&&!peer.closed&&session)return session;
   const nonce=Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('');
   peer=root.open(SERVICE_ORIGIN+'/connect?nonce='+nonce+(location.origin==='https://lwhfpv.github.io'?'':'&site='+encodeURIComponent(location.origin)),'tsdForestKeychain','popup,width=520,height=620');
   if(!peer)return Promise.reject(error('로그 분석 연결 창 허용 후 다시 선택하세요'));
   const current=peer;
   session=new Promise((resolve,reject)=>{
      let timer,poll;
      const cleanup=()=>{clearTimeout(timer);clearInterval(poll);root.removeEventListener('message',receive);};
      const fail=()=>{cleanup();session=null;reject(error('로그 분석 연결 인증 미완료'));};
      function receive(e){if(e.source!==current||e.origin!==SERVICE_ORIGIN||e.data?.nonce!==nonce||e.data?.type!=='tsd-ready')return;cleanup();resolve({peer:current,nonce});}
      root.addEventListener('message',receive);timer=setTimeout(fail,180000);poll=setInterval(()=>{if(current.closed)fail();},700);
   });
   return session;
 }
 async function request(body){
   const s=await connect(),id=crypto.randomUUID();
   return new Promise((resolve,reject)=>{
      let timer,poll;
      const finish=(e,v)=>{clearTimeout(timer);clearInterval(poll);root.removeEventListener('message',receive);e?reject(error(e)):resolve(v);};
      function receive(e){const m=e.data;if(e.source!==s.peer||e.origin!==SERVICE_ORIGIN||m?.nonce!==s.nonce||m?.type!=='tsd-result'||m?.id!==id)return;finish(m.error,m.keychains);}
      root.addEventListener('message',receive);timer=setTimeout(()=>finish('DJI 복호화 응답 시간 초과'),45000);poll=setInterval(()=>{if(s.peer.closed)finish('로그 분석 연결 창이 닫혔습니다');},500);
      s.peer.postMessage({type:'tsd-keychains',nonce:s.nonce,id,body},SERVICE_ORIGIN);
   });
 }
 async function convert(file){
   const worker=new Worker(new URL('forest-txt-parser-r15.mjs',base),{type:'module'});
   let timer;
   try{
      return await new Promise(async(resolve,reject)=>{
       timer=setTimeout(()=>reject(error('상세 로그 분석 시간 초과')),250000);
       worker.onerror=()=>reject(error('웹 로그 분석 모듈 실행 실패'));
       worker.onmessage=async({data:m})=>{
         if(m.type==='keychains'){
           try{worker.postMessage({type:'keychains-result',keychains:await request(m.body)});}
           catch(e){worker.postMessage({type:'keychains-result',error:e.message});}
         }else if(m.type==='result')resolve(m.result);else if(m.type==='error')reject(error(m.error));
       };
       try{const bytes=await file.arrayBuffer();worker.postMessage({type:'parse',bytes},[bytes]);}catch(e){reject(e);}
      });
   }finally{clearTimeout(timer);worker.terminate();}
 }
 // Called from the user's file selection gesture, avoiding a popup-blocker for the authentication step.
 function prepare(){if(SERVICE_ORIGIN)connect().catch(()=>{});}
 root.TSDForestWebTXT=Object.freeze({convert,prepare,configured:()=>!!SERVICE_ORIGIN});
})(window);

const css=document.createElement('style');css.id='tsd-forest-rev12-layout';css.textContent="/* Local forest development view; original common and mapping styles are unchanged. */\n#map_d4e3dbe30d3a7cbeb08bcd518596ceda .leaflet-top.leaflet-right .leaflet-control-layers-expanded {\n  box-sizing: border-box;\n  width: 355px;\n  max-width: 82vw;\n}\n\n/* Rev12: equal mobile geometry for the expanded species and analysis panels.\n   Scoped to this map and these two controls; desktop styles remain unchanged. */\n@media (max-width: 600px) {\n  #map_d4e3dbe30d3a7cbeb08bcd518596ceda .leaflet-top.leaflet-right > .leaflet-control.leaflet-control-layers-expanded,\n  #map_d4e3dbe30d3a7cbeb08bcd518596ceda .leaflet-top.leaflet-right > .leaflet-control.tsd-forest-analysis-panel {\n    box-sizing: border-box !important;\n    width: min(355px, 82vw) !important;\n    max-width: 82vw !important;\n    min-width: 0 !important;\n    margin-left: 0 !important;\n    margin-right: 10px !important;\n    float: right !important;\n    clear: both !important;\n  }\n}\n";document.head.append(css);

/* forest-photo-folder-bridge.js */
/* Local-only, map-scoped handoff of the selected File handles. No storage or network. */
(function(root,factory){
  if(typeof module==='object'&&module.exports){module.exports=factory();return;}
  if(!(!isForestSite(root.location)))root.TSDForestPhotoFolder=factory();
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const maps=new WeakMap();
  function forMap(map){
    if(maps.has(map))return maps.get(map);
    let consumer=null,ready=()=>false,running=false,scans=0;
    const pending=[];
    function resume(){
      if(running||!consumer||!pending.length||!ready())return;
      const {files,resolve}=pending.shift(),fn=consumer;
      running=true;
      let result;
      try{result=fn(files);}catch(e){result=Promise.reject(e);}
      Promise.resolve(result).then(()=>resolve(true),()=>resolve(false)).finally(()=>{running=false;resume();});
    }
    const bridge={
      offer(files){
        const jpg=Array.from(files||[]).filter(f=>/\.jpe?g$/i.test(f.name));
        if(!jpg.length)return Promise.resolve(true);
        return bridge.enqueue(jpg);
      },
      enqueue(files){
        if(!files.length)return Promise.resolve(true);
        return new Promise(resolve=>{pending.push({files:Array.from(files),resolve});resume();});
      },
      subscribe(fn,isReady){consumer=fn;ready=isReady;resume();},
      beginScan(){scans++;},endScan(){scans=Math.max(0,scans-1);},isPending(){return scans>0||running||pending.length>0;},
      resume
    };
    maps.set(map,bridge);return bridge;
  }
  return {forMap};
});

;

/* forest-precision-engine.js */
/* TSD precision analysis development R2. No network, no device commands. */
(function(root,factory){const x=factory();if(typeof module==='object'&&module.exports)module.exports=x;else root.TSDForestPrecision=x;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const N=v=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
const B=v=>typeof v==='boolean'?v:/^(true|1)$/i.test(String(v))?true:/^(false|0)$/i.test(String(v))?false:null;
const pos=p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
const rad=Math.PI/180;
function distance(a,b){const y=(b[0]-a[0])*rad,x=(b[1]-a[1])*rad;return 6371008.8*2*Math.asin(Math.min(1,Math.sqrt(Math.sin(y/2)**2+Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin(x/2)**2)));}
const validTime=s=>{const t=Date.parse(s);return Number.isFinite(t)&&t>=Date.UTC(2015,0,1)&&t<Date.UTC(2100,0,1)?t:null;};
const quantile=(a,p)=>{a=a.filter(Number.isFinite).sort((x,y)=>x-y);if(!a.length)return null;let i=(a.length-1)*p,j=Math.floor(i);return a[j]+(a[Math.min(j+1,a.length-1)]-a[j])*(i-j);};
const avg=a=>{a=a.filter(Number.isFinite);return a.length?a.reduce((x,y)=>x+y,0)/a.length:null;};
const max=a=>quantile(a,1), min=a=>quantile(a,0);
const IDX={T:0,LAT:1,LON:2,H:3,V:4,Z:5,BAT:6,PITCH:7,PHOTO:8,MODE:9,GPS:10,STUCK:11,TEMP:12};
function normalize(raw,info={}){
  if(raw.length>50000)throw Error('자료 50,000행 초과 · 파일 분할 필요');
  const samples=[],route=[];let missing=0,prev=null,dist=0,starts=[],warnings=new Map(),tips=new Map(),invalidTime=0,clockBad=0,lastTime=null;
  const add=(m,v)=>{if(typeof v==='string'&&v.trim()){let k=v.trim().slice(0,180);m.set(k,(m.get(k)||0)+1);}};
  for(const r of raw){
    const t=N(r.t),p=[N(r.lat),N(r.lon)],ts=validTime(r.dateTime);
    if(ts===null)invalidTime++;else if(t!==null&&t>=0)starts.push(ts-t*1000);
    if(t!==null&&lastTime!==null&&t<lastTime)clockBad++;if(t!==null)lastTime=t;
    add(warnings,r.warn);add(tips,r.tip);
    if(!pos(p)){missing++;prev=null;continue;}
    if(prev)dist+=distance(prev,p);prev=p;route.push(p);
    let v=N(r.v),x=N(r.x),y=N(r.y);if(v===null&&x!==null&&y!==null)v=Math.hypot(x,y);if(v!==null&&v<0)v=null;
    const bat=N(r.bat),gps=N(r.gps);
    samples.push([t,p[0],p[1],N(r.h),v,N(r.z),bat!==null&&bat>=0&&bat<=100?bat:null,N(r.pitch),B(r.photo),typeof r.mode==='string'?r.mode.slice(0,40):'',gps!==null&&gps>=0?gps:null,B(r.stuck),N(r.temp)]);
  }
  if(!samples.length)throw Error('유효 GPS 위치가 없습니다.');
  const field=i=>samples.map(a=>a[i]).filter(Number.isFinite), first=i=>field(i)[0]??null,last=i=>field(i).at(-1)??null;
  const elapsed=field(IDX.T),duration=N(info.duration)??(elapsed.length>1?max(elapsed)-min(elapsed):null),start=quantile(starts,.5)??validTime(info.startTime);
  const photoKnown=samples.filter(a=>a[8]!==null).length,photoTrue=samples.filter(a=>a[8]===true).length;
  let photoRises=0,prevPhoto=null;const modes=Object.create(null);
  for(const a of samples){if(a[8]===true&&prevPhoto!==true)photoRises++;prevPhoto=a[8];if(a[9]){const m=modes[a[9]]??(modes[a[9]]={start:a[0],end:a[0],count:0,batteryStart:a[6],batteryEnd:a[6]});m.end=a[0];m.count++;m.batteryEnd=a[6];}}
  const bs=first(6),be=last(6),knownStuck=samples.filter(a=>a[11]!==null).length;
  const headerDistance=N(info.distanceKm);
  const stats={count:raw.length,valid:samples.length,missing,invalidTime,clockBad,duration,distance:headerDistance!==null&&headerDistance>=0?headerDistance*1000:missing?null:dist,trackDistance:missing?null:dist,distanceBasis:headerDistance!==null?'DJI 기록 요약':'좌표 합산',
    maxSpeed:max(field(4)),meanSpeed:avg(field(4)),maxAlt:max(field(3)),maxVertical:max(field(5).map(Math.abs)),batteryStart:bs,batteryEnd:be,batteryUsed:bs!==null&&be!==null?bs-be:null,tempMin:min(field(12)),tempMax:max(field(12)),gpsMin:min(field(10)),gpsMax:max(field(10)),pitchMedian:quantile(field(7),.5),stuckKnown:knownStuck,stuckCount:samples.filter(a=>a[11]===true).length,photoKnown,photoTrue,photoRises,warningsKnown:info.warningsKnown!==false,warnings:[...warnings].map(([message,count])=>({message,count})),tips:[...tips].map(([message,count])=>({message,count})),modes};
  return {kind:'DJI 상세 비행',date:start===null?'':new Date(start+9*3600000).toISOString().slice(0,10),time:start===null?null:new Date(start).toISOString(),point:route[0],route,samples,stats,duration:stats.duration,distance:stats.distance,maxSpeed:stats.maxSpeed,maxAlt:stats.maxAlt,maxVerticalSpeed:stats.maxVertical,headerPhotoCount:null,note:'GPS 로그 기준 · 촬영 상태 신호는 실제 사진 장수 아님 · 고도는 이륙 기준 명령 비교용'};
}
function csv(rows){
  if(!Array.isArray(rows)||rows.length<2)throw Error('CSV 자료 없음');
  const names=rows[0].map(x=>String(x).trim().toLowerCase()),ix=(...n)=>names.findIndex(x=>n.includes(x));
  if(ix('osd.latitude')<0||ix('osd.longitude')<0||ix('osd.flytime')<0)return null;
  const k={t:ix('osd.flytime'),lat:ix('osd.latitude'),lon:ix('osd.longitude'),h:ix('osd.height','osd.height [m]','osd.height (m)'),v:ix('osd.hspeed [m/s]','speed_mps'),x:ix('osd.xspeed'),y:ix('osd.yspeed'),z:ix('osd.zspeed'),dateTime:ix('custom.datetime'),bat:ix('battery.chargelevel'),pitch:ix('gimbal.pitch'),photo:ix('camera.isphoto'),mode:ix('osd.flycstate'),gps:ix('osd.gpsnum'),stuck:ix('gimbal.isstuck'),temp:ix('battery.temperature'),warn:ix('app.warn'),tip:ix('app.tip')};
  const raw=rows.slice(1).map(r=>Object.fromEntries(Object.entries(k).map(([n,i])=>[n,i>=0?r[i]:null])));
  const first=rows[1];return normalize(raw,{duration:first[ix('details.totaltime')],distanceKm:first[ix('details.totaldistance')],warningsKnown:k.warn>=0});
}
function json(d){
  if(!d||!Array.isArray(d.frames))return null;if(d.frames.length>50000)throw Error('자료 50,000행 초과');
  const raw=d.frames.map(f=>{const o=f.osd||{},b=f.battery||{},g=f.gimbal||{},c=f.camera||{},a=f.app||{};return {t:o.flyTime,lat:o.latitude,lon:o.longitude,h:o.height,x:o.xSpeed,y:o.ySpeed,z:o.zSpeed,dateTime:f.custom?.dateTime,bat:b.chargeLevel,pitch:g.pitch,photo:c.isPhoto,mode:o.flycState,gps:o.gpsNum,stuck:g.isStuck,temp:b.temperature,warn:a.warn,tip:a.tip};});
  return normalize(raw,{duration:d.details?.totalTime,distanceKm:d.details?.totalDistance,warningsKnown:d.frames.some(f=>f.app&&Object.prototype.hasOwnProperty.call(f.app,'warn'))});
}
function geojson(d){
  if(d?.type!=='Feature'||d.geometry?.type!=='LineString'||!Array.isArray(d.geometry.coordinates))return null;
  if(d.geometry.coordinates.length>50000)throw Error('경로점 50,000개 초과');
  const route=d.geometry.coordinates.map(p=>[N(p[1]),N(p[0])]);if(!route.length||!route.every(pos))throw Error('GeoJSON 좌표 오류');
  const p=d.properties||{},start=validTime(typeof p.startTime==='string'?p.startTime.replace(' UTC','Z').replace(' ','T'):null),km=N(p.totalDistance);
  return {kind:'GeoJSON 경로',point:route[0],route,time:start===null?null:new Date(start).toISOString(),date:start===null?'':new Date(start+9*3600000).toISOString().slice(0,10),duration:N(p.totalTime),distance:km===null?null:km*1000,maxSpeed:N(p.maxHorizontalSpeed),maxAlt:N(p.maxHeight),maxVerticalSpeed:N(p.maxVerticalSpeed),headerPhotoCount:null,note:'시간별 속력·고도·배터리 미포함 · CSV/상세 JSON 필요'};
}
function compare(plan,flight){
  if(!plan||!flight||!Array.isArray(flight.samples)||!flight.samples.length)return null;
  const p=Array.isArray(plan.points)?plan.points:[];const pts=p.length?p.filter(x=>x.photo):((plan.photoPoints||[]).map((point,i)=>({point,index:i+1,height:null,speed:null,photo:true})));
  if(!pts.length)return null;
  let fs=flight.samples.filter(s=>s[9]==='GPSWaypoint');const phase=fs.length?'웨이포인트 비행':'전체 GPS 기록';if(!fs.length)fs=flight.samples;
  const base=pts[0].point,sy=111195,sx=111195*Math.cos(base[0]*rad),xs=fs.map(s=>(s[2]-base[1])*sx),ys=fs.map(s=>(s[1]-base[0])*sy);
  const nearest=point=>{const x=(point[1]-base[1])*sx,y=(point[0]-base[0])*sy;let best=Infinity,i=0;for(let j=0;j<xs.length;j++){let d=(xs[j]-x)**2+(ys[j]-y)**2;if(d<best){best=d;i=j;}}const a=fs[i];return {s:a,d:distance(point,[a[1],a[2]])};};
  const compatible=plan.heightMode==='relativeToStartPoint',matches=pts.map(w=>{const a=nearest(w.point),s=a.s;return {index:w.index,d:a.d,t:s[0],plannedHeight:w.height??null,actualHeight:compatible?s[3]:null,plannedSpeed:w.speed??null,actualSpeed:s[4],error:compatible&&Number.isFinite(w.height)&&Number.isFinite(s[3])&&a.d<=5?s[3]-w.height:null};});
  const all=(p.length?p:plan.route.map((point,i)=>({point,index:i+1}))).map(w=>({index:w.index,d:nearest(w.point).d,photo:!!w.photo}));
  const ds=matches.map(m=>m.d),err=matches.map(m=>m.error).filter(Number.isFinite),abs=err.map(Math.abs),in5=matches.filter(m=>m.d<=5),ordered=in5.filter(m=>Number.isFinite(m.t));let reversals=0;for(let i=1;i<ordered.length;i++)if(ordered[i].t<ordered[i-1].t)reversals++;
  const first=ordered[0]?.t,last=ordered.at(-1)?.t,shoot=Number.isFinite(first)&&Number.isFinite(last)&&last>=first?fs.filter(s=>Number.isFinite(s[0])&&s[0]>=first&&s[0]<=last):[];
  return {planId:plan.id,flightId:flight.id,phase,photoPoints:pts.length,within05:ds.filter(x=>x<=.5).length,within1:ds.filter(x=>x<=1).length,within5:in5.length,median:quantile(ds,.5),max:max(ds),allCount:all.length,allWithin1:all.filter(x=>x.d<=1).length,unmatched:all.filter(x=>x.d>5).map(x=>({index:x.index,d:x.d,photo:x.photo})),reversals,altCount:err.length,altMAE:avg(abs),altP95:quantile(abs,.95),altMax:max(abs),altRMSE:err.length?Math.sqrt(avg(err.map(v=>v*v))):null,shootAvg:avg(shoot.map(s=>s[4])),shootSeconds:shoot.length?last-first:null,firstDistance:plan.point&&flight.point?distance(plan.point,flight.point):null,speedAtPoints:quantile(in5.map(m=>m.actualSpeed),.5),pitchMedian:quantile(shoot.map(s=>s[7]),.5),matches};
}
function choose(plans,flight){
  const scores=plans.map(p=>({p,c:compare(p,flight)})).filter(o=>o.c).map(o=>({...o,score:o.c.within5/o.c.photoPoints})).sort((a,b)=>b.score-a.score||a.c.median-b.c.median);
  const a=scores[0],b=scores[1];if(!a||a.score<.8||(b&&a.score-b.score<.15)||a.c.reversals>Math.max(3,a.c.photoPoints*.08))return {plan:null,scores:scores.map(o=>({id:o.p.id,score:o.score}))};
  return {plan:a.p,result:a.c,scores:scores.map(o=>({id:o.p.id,score:o.score}))};
}
function sameFlight(a,b){if(!a||!b||a.kind==='DJI KMZ 계획'||b.kind==='DJI KMZ 계획')return false;const x=validTime(a.time),y=validTime(b.time);return x!==null&&y!==null&&Math.abs(x-y)<=3000&&Number.isFinite(a.duration)&&Number.isFinite(b.duration)&&Math.abs(a.duration-b.duration)<=2&&pos(a.point)&&pos(b.point)&&distance(a.point,b.point)<=10;}
return {N,pos,normalize,csv,json,geojson,compare,choose,sameFlight,distance,quantile};
});

;

/* forest-photo-match.js */
/* TSD Rev02 photo evidence. Derived JPEG EXIF only; originals never transmitted. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./forest-precision-engine.js'):root.TSDForestPrecision);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestPhotoMatch=api;
})(typeof window!=='undefined'?window:globalThis,function(precision){
 'use strict';
 const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
 const MAX_BYTES=64*1024*1024, MAX_PHOTOS=20000, DIST=5, SEC=5;
  function tiff(bytes,base=0,end=bytes.byteLength){
    try{
      const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      const le=v.getUint16(base)===0x4949;
      if(!le&&v.getUint16(base)!==0x4d4d)return null;
      const good=(p,n)=>Number.isSafeInteger(p)&&Number.isSafeInteger(n)&&p>=base&&n>=0&&p+n<=end;
      const u16=p=>{if(!good(p,2))throw Error();return v.getUint16(p,le);};
      const u32=p=>{if(!good(p,4))throw Error();return v.getUint32(p,le);};
      if(u16(base+2)!==42)return null;
      const sizes={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8,13:4};
      function ifd(off){
        const p=base+off;
        if(!good(p,2))throw Error();
        const n=u16(p);if(n>2048||!good(p+2,n*12))throw Error();
        const result=new Map();
        for(let i=0;i<n;i++){
          const q=p+2+i*12,tag=u16(q),type=u16(q+2),count=u32(q+4),size=sizes[type];
          if(!size||count<1||count>1048576)continue;
          const len=count*size,pos=len<=4?q+8:base+u32(q+8);
          if(good(pos,len))result.set(tag,{type,count,pos});
        }
        return result;
      }
      function values(entry,max=16){
        if(!entry||entry.count>max)return null;
        const {type,count,pos}=entry,values=[];
        for(let i=0;i<count;i++){
          const p=pos+i*sizes[type];
          if(type===1||type===7)values.push(v.getUint8(p));
          else if(type===3)values.push(u16(p));
          else if(type===4||type===13)values.push(u32(p));
          else if(type===5||type===10){
            const n=type===5?u32(p):v.getInt32(p,le),d=type===5?u32(p+4):v.getInt32(p+4,le);
            if(!d)return null;values.push(n/d);
          }else if(type===9)values.push(v.getInt32(p,le));
          else return null;
        }
        return values;
      }
      function ascii(entry){
        if(!entry||entry.type!==2||entry.count>512)return '';
        return String.fromCharCode(...bytes.subarray(entry.pos,entry.pos+entry.count)).replace(/\0.*$/,'').trim();
      }
      const main=ifd(u32(base+4)),ptr=values(main.get(0x8825));
      const g=ptr&&ptr[0]?ifd(ptr[0]):new Map();
      const coord=(tag,ref,positive,negative,limit)=>{
        const a=values(g.get(tag)),r=ascii(g.get(ref)).toUpperCase();
        if(!a||a.length!==3||!a.every(Number.isFinite)||a.some(x=>x<0)||a[1]>=60||a[2]>=60||![positive,negative].includes(r))return NaN;
        const d=a[0]+a[1]/60+a[2]/3600;
        return d<=limit?(r===negative?-d:d):NaN;
      };
      const point=[coord(2,1,'N','S',90),coord(4,3,'E','W',180)];
      let exif=new Map();
      try{const e=values(main.get(0x8769));if(e&&e[0])exif=ifd(e[0]);}catch{}
      return {point:valid(point)?point:null,datetime:ascii(exif.get(0x9003)),offset:ascii(exif.get(0x9011)),subsec:ascii(exif.get(0x9291)),gpsDate:ascii(g.get(0x1d)),gpsTime:values(g.get(7)),camera:ascii(main.get(0x0110))};
    }catch{return null;}
  }
  function metadata(buffer){
    const b=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer);
    if(b.length<8)return null;
    if(b[0]===0xff&&b[1]===0xd8){
      let p=2;
      while(p+4<=b.length){
        if(b[p++]!==0xff)return null;
        while(p<b.length&&b[p]===0xff)p++;
        const marker=b[p++];
        if(marker===0xda||marker===0xd9)break;
        if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
        if(p+2>b.length)break;
        const n=(b[p]<<8)|b[p+1];
        if(n<2||p+n>b.length)break;
        if(marker===0xe1&&n>=10&&b[p+2]===69&&b[p+3]===120&&b[p+4]===105&&b[p+5]===102&&b[p+6]===0&&b[p+7]===0){
          const out=tiff(b,p+8,p+n);
          if(out)return out;
        }
        p+=n;
      }
      return null;
    }
    return null;
  }

  function utcParts(s){
    const m=/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(s||'');
    if(!m)return null;
    const a=m.slice(1).map(Number);if(a[0]<2000||a[0]>2099)return null;
    const t=Date.UTC(a[0],a[1]-1,a[2],a[3],a[4],a[5]),d=new Date(t);
    return [d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate(),d.getUTCHours(),d.getUTCMinutes(),d.getUTCSeconds()].every((x,i)=>x===a[i])?t:null;
  }
  function offsetMinutes(s){const m=/^([+-])(\d{2}):(\d{2})$/.exec(s||'');if(!m)return null;const h=+m[2],n=+m[3];return h<=14&&n<60&&(h!==14||n===0)?(m[1]==='-'?-1:1)*(60*h+n):null;}
  function timestamp(m,assumed='+09:00'){
    let ex=null,gps=null,base=utcParts(m.datetime),offset=offsetMinutes(m.offset),source='EXIF UTC offset';
    if(base!==null){if(offset===null&&!m.offset){offset=offsetMinutes(assumed);source='사용자 지정 시간대 '+assumed;}
      if(offset!==null)ex=base-offset*60000+(/^\d{1,9}$/.test(m.subsec||'')?Math.floor(Number('0.'+m.subsec)*1000):0);}
    if(typeof m.gpsDate==='string'&&Array.isArray(m.gpsTime)&&m.gpsTime.length===3&&m.gpsTime.every(Number.isFinite)){
      const [h,n,s]=m.gpsTime,b=utcParts(m.gpsDate+' 00:00:00');if(b!==null&&Number.isInteger(h)&&Number.isInteger(n)&&h>=0&&h<24&&n>=0&&n<60&&s>=0&&s<60)gps=b+(h*3600+n*60+s)*1000;
    }
    // Explicit offset disagreement is an evidence conflict; an assumed timezone is superseded by GPS UTC.
    if(gps!==null&&ex!==null&&m.offset&&Math.abs(gps-ex)>SEC*1000)return {ms:null,source:'EXIF/GPS 시각 불일치'};
    if(gps!==null&&(!m.offset||ex===null))return {ms:gps,source:'GPS UTC'};
    if(ex!==null)return {ms:ex,source};
    return {ms:null,source:'촬영시각 미확인'};
  }
  function validJpeg(b){
    if(b[0]!==255||b[1]!==216)return false;
    let p=2,frame=false,scan=false;
    while(p+4<=b.length){if(b[p++]!==255)return false;while(b[p]===255)p++;const marker=b[p++];
      if(marker===0xd9)break;if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(p+2>b.length)return false;const n=b[p]*256+b[p+1];if(n<2||p+n>b.length)return false;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){if(n<8||!(b[p+3]*256+b[p+4])||!(b[p+5]*256+b[p+6]))return false;frame=true;}
      if(marker===0xda){scan=true;break;}p+=n;
    }
    if(!frame||!scan)return false;for(let i=b.length-2;i>=Math.max(p,b.length-65536);i--)if(b[i]===255&&b[i+1]===217)return true;
    return false;
  }
  async function read(file,cryptoObj=globalThis.crypto){
    if(!/\.jpe?g$/i.test(file.name)||file.size<4||file.size>MAX_BYTES)throw Error('JPEG 또는 파일 크기 확인 필요');
    const bytes=await file.arrayBuffer(),b=new Uint8Array(bytes);
    if(!validJpeg(b))throw Error('JPEG 구조 오류');
    const m=metadata(b)||{point:null,datetime:'',offset:'',subsec:'',gpsDate:'',gpsTime:null,camera:''};
    if(!cryptoObj?.subtle)throw Error('원본 해시 계산 불가');
    const id=Array.from(new Uint8Array(await cryptoObj.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    return {id,name:file.name.slice(0,255),size:file.size,...m,cameraPitchDeg:TSDForestField15.xmpPitch(b)};
  }
  function validRecord(r){return !!r&&typeof r.id==='string'&&/^[0-9a-f]{64}$/.test(r.id)&&typeof r.name==='string'&&r.name.length<=255&&Number.isInteger(r.size)&&r.size>=4&&r.size<=MAX_BYTES&&(r.point===null||valid(r.point))&&(r.cameraPitchDeg==null||Number.isFinite(r.cameraPitchDeg)&&Math.abs(r.cameraPitchDeg)<=180)&&['datetime','offset','subsec','gpsDate','camera'].every(k=>typeof r[k]==='string'&&r[k].length<=512)&&(r.gpsTime===null||(Array.isArray(r.gpsTime)&&r.gpsTime.length===3&&r.gpsTime.every(Number.isFinite)));}
  function match(plan,flight,comparison,images,assumed='+09:00'){
    const photos=[...new Map((images||[]).filter(validRecord).map(p=>[p.id,p])).values()];
    const points=plan?.points?.filter(p=>p.photo)||[];
    const result={planId:plan?.id||null,flightId:flight?.id||null,threshold:{distanceM:DIST,timeS:SEC,assumed},loaded:photos.length,planned:Number.isInteger(plan?.plannedPhotos)?plan.plannedPhotos:points.length,matched:[],unconfirmed:[],ambiguous:[],unassigned:[],excluded:[],invalid:[],status:'대조 자료 부족'};
    if(!photos.length){result.status='사진 원본 미등록';return result;}
    const start=typeof flight?.time==='string'?Date.parse(flight.time):NaN;
    if(!Number.isFinite(start)||!flight?.samples?.length||!comparison?.matches?.length||!points.length){result.status='상세 비행 시각·촬영명령 필요';return result;}
    if(comparison.planId!==plan.id||comparison.flightId!==flight.id){result.status='계획·비행 비교 불일치';return result;}
    const byIndex=new Map(points.map(p=>[p.index,p])),samples=flight.samples.filter(s=>Number.isFinite(s[0])&&valid([s[1],s[2]])).sort((a,b)=>a[0]-b[0]);
    if(!samples.length)return result;
    const eligible=comparison.matches.filter(m=>m.d<=DIST&&Number.isFinite(m.t)&&byIndex.has(m.index)).map(m=>({...m,point:byIndex.get(m.index).point}));
    function nearTime(t,point){let l=0,h=samples.length;while(l<h){let mid=(l+h)>>1;if(samples[mid][0]<t-SEC)l=mid+1;else h=mid;}let min=Infinity;for(let i=l;i<samples.length&&samples[i][0]<=t+SEC;i++)min=Math.min(min,precision.distance(point,[samples[i][1],samples[i][2]]));return min;}
    const rows=[],counts=new Map();
    for(const p of photos){const ts=timestamp(p,assumed),r={id:p.id,name:p.name,point:p.point,time:ts.ms===null?null:new Date(ts.ms).toISOString(),timeBasis:ts.source};
      if(!valid(p.point)||ts.ms===null){result.invalid.push({...r,reason:!valid(p.point)?'GPS 미확인':ts.source});continue;}
      const t=(ts.ms-start)/1000;if(t<samples[0][0]-SEC||t>samples.at(-1)[0]+SEC){result.excluded.push({...r,reason:'선택 비행 시간 밖'});continue;}
      const gpsError=nearTime(t,p.point);
      const candidates=gpsError<=DIST?eligible.filter(m=>Math.abs(t-m.t)<=SEC&&precision.distance(p.point,m.point)<=DIST).map(m=>({index:m.index,d:precision.distance(p.point,m.point),dt:t-m.t,gpsError})):[];
      if(!candidates.length){result.unassigned.push({...r,reason:gpsError>DIST?'해당 시각 실제 GPS 불일치':'촬영명령점 후보 없음'});continue;}
      rows.push({r,candidates});for(const c of candidates)counts.set(c.index,(counts.get(c.index)||0)+1);
    }
    const confirmed=new Set();
    for(const {r,candidates} of rows){if(candidates.length===1&&counts.get(candidates[0].index)===1){result.matched.push({...r,...candidates[0]});confirmed.add(candidates[0].index);}
      else result.ambiguous.push({...r,candidates});}
    result.unconfirmed=points.filter(p=>!confirmed.has(p.index)).map(p=>({index:p.index,point:p.point}));
    result.status='제공 JPEG 기반 시간·GPS 일대일 대조';
    return result;
  }
  return {metadata,timestamp,read,validRecord,match,MAX_PHOTOS};
});

;

/* forest-photo-audit.js */
/* TSD Rev03 read-only per-capture audit; no network, storage or map access. */
(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./forest-precision-engine.js'):root.TSDForestPrecision);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestPhotoAudit=api;
})(typeof window!=='undefined'?window:globalThis,function(precision){
  'use strict';
  const labels={matched:'사진 대응',duplicate:'동일점 복수 사진 후보',ambiguous:'대응 모호',route:'로그 통과 미확인',missing:'누락 검토 후보',unconfirmed:'원본 미대응',insufficient:'대조 자료 부족'};
  const valid=p=>precision.pos(p);
  function audit(plan,flight,comparison,evidence,{complete=false}={}){
    const points=(plan?.points||[]).filter(p=>p.photo&&valid(p.point)),planId=plan?.id||null,flightId=flight?.id||null;
    const threshold={distanceM:5,timeS:5};
    const out={version:1,planId,flightId,threshold,completeDeclared:complete===true,ready:false,
      totals:Object.fromEntries(Object.keys(labels).map(k=>[k,0])),rows:[],groups:[],unassigned:[],excluded:0,invalid:0,loaded:0,eligiblePhotos:0,
      note:'사진 미대응은 실제 미촬영 또는 누락 확정이 아님. 카메라 상태 신호는 장수 또는 셔터 성공이 아님.'};
    const matched=new Map(),alternatives=new Map(),single=new Map(),dist=new Map();
    const usable=!!(planId&&flightId&&flight?.samples?.length&&comparison?.planId===planId&&comparison.flightId===flightId&&Array.isArray(comparison.matches)&&comparison.matches.length);
    const usableEvidence=usable&&evidence?.planId===planId&&evidence.flightId===flightId&&evidence.status==='제공 JPEG 기반 시간·GPS 일대일 대조';
    out.ready=usableEvidence;
    if(usable)for(const m of comparison.matches)dist.set(m.index,m);
    if(usableEvidence){
      for(const m of evidence.matched||[])matched.set(m.index,m);
      for(const a of evidence.ambiguous||[]){
        const ids=[...new Set((a.candidates||[]).map(c=>c.index))];for(const i of ids){let v=alternatives.get(i)||[];v.push(a);alternatives.set(i,v);}
        if(ids.length===1){let v=single.get(ids[0])||[];v.push(a);single.set(ids[0],v);}
      }
      out.unassigned=(evidence.unassigned||[]).map(x=>({id:x.id,name:x.name,reason:x.reason,time:x.time}));
      out.excluded=evidence.excluded?.length||0;out.invalid=evidence.invalid?.length||0;out.loaded=evidence.loaded||0;
      out.eligiblePhotos=(evidence.matched?.length||0)+(evidence.ambiguous?.length||0)+out.unassigned.length;
    }
    // Local sample windows: contextual signal, not an exact count of exposures.
    const samples=usable?flight.samples.filter(s=>Number.isFinite(s[0])&&valid([s[1],s[2]])).slice().sort((a,b)=>a[0]-b[0]):[];
    const windowEvidence=(m,point)=>{
      if(!m||!Number.isFinite(m.t)||!samples.length)return {samples:0,known:0,signal:null};
      let l=0,h=samples.length;while(l<h){const mid=(l+h)>>1;if(samples[mid][0]<m.t-threshold.timeS)l=mid+1;else h=mid;}
      let n=0,k=0,on=false;for(let i=l;i<samples.length&&samples[i][0]<=m.t+threshold.timeS;i++){const s=samples[i];if(precision.distance(point,[s[1],s[2]])>threshold.distanceM)continue;n++;if(typeof s[8]==='boolean'){k++;if(s[8])on=true;}}
      return {samples:n,known:k,signal:k?(on?'신호 관측':'신호 미관측'):null};
    };
    // Only a declared complete batch with at least one associated original and no unresolved
    // invalid or unassigned photo may raise a *review* candidate. No definitive missed-shot claims.
    const scopedOriginals=(evidence?.matched?.length||0)+(evidence?.ambiguous?.length||0);
    const canFlag=usableEvidence&&complete===true&&scopedOriginals>0&&!out.invalid&&!out.unassigned.length;
    for(const p of points){
      const m=dist.get(p.index),a=alternatives.get(p.index)||[],s=single.get(p.index)||[],v=matched.get(p.index),cam=windowEvidence(m,p.point);
      let code='insufficient';
      if(usableEvidence){
        if(v)code='matched';
        else if(a.length)code=s.length>=2&&s.length===a.length?'duplicate':'ambiguous';
        else if(!m||!Number.isFinite(m.t)||!Number.isFinite(m.d)||m.d>threshold.distanceM)code='route';
        else code=canFlag?'missing':'unconfirmed';
      }else if(usable&&m&&Number.isFinite(m.d)&&m.d>threshold.distanceM)code='route';
      out.totals[code]++;
      out.rows.push({index:p.index,point:[...p.point],code,label:labels[code],gpsError:Number.isFinite(m?.d)?m.d:null,logTime:Number.isFinite(m?.t)?m.t:null,camera:cam,
        photo:v?{id:v.id,name:v.name,distanceM:v.d,timeErrorS:v.dt}:null,candidates:a.map(x=>({id:x.id,name:x.name,indices:x.candidates.map(c=>c.index)}))});
    }
    // Consecutive planned shooting points, not consecutive elapsed seconds or physical contiguous area.
    let g=null;for(const r of out.rows){if(r.code==='matched'){g=null;continue;}if(g&&g.code===r.code){g.indices.push(r.index);g.endIndex=r.index;g.count++;}
      else{g={code:r.code,label:r.label,startIndex:r.index,endIndex:r.index,count:1,indices:[r.index]};out.groups.push(g);}}
    out.status=!usable?'상세 계획·로그 필요':!usableEvidence?'선택 임무 사진 대조 자료 부족':canFlag?'전체 원본 등록 확인 기준 · 누락 검토 후보':'제공 원본 기준 · 누락 확정 안 함';
    return out;
  }
  return {audit,labels};
});

;

/* forest-survey-optics.js */
/* TSD Rev04 read-only survey geometry. No network, storage, or map mutation. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./forest-precision-engine.js'):root.TSDForestPrecision);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestSurveyOptics=api;
})(typeof window!=='undefined'?window:globalThis,function(precision){
 'use strict';
 const RAD=Math.PI/180,R=6371008.8;
 const num=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
 const ok=(x,a,b)=>num(x)!==null&&x>=a&&x<=b;
 const pos=precision.pos;
 const pxy=p=>[num(p?.lat),num(p?.lon)];
 const dim=(x)=>Number.isInteger(x)&&x>=100&&x<=30000;
 const photo=p=>typeof p?.movingPhoto71==='boolean'?p.movingPhoto71:p?.cameraAction==='takePhoto';
 const positive=(v)=>ok(v,0.01,10000);
 function geometry(agl,c){
  if(!positive(agl)||!dim(c?.width)||!dim(c?.height)||!ok(c.hf,1,170)||!ok(c.vf,1,170))return null;
  const w=2*agl*Math.tan(c.hf*RAD/2),l=2*agl*Math.tan(c.vf*RAD/2);
  return {agl,widthM:w,lengthM:l,gsdXcm:100*w/c.width,gsdYcm:100*l/c.height,areaM2:w*l};
 }
 function config(c,summary,settings){
  if(!c||c.captureMode!=='ortho2d'||c.crosshatch!==false||!ok(c.commonPitchDeg,-90,-89.999)||!positive(c.aglAltitudeM))return null;
  const width=c.cameraSelection?.width,height=c.cameraSelection?.height,hf=c.fovHorizontalDeg,vf=c.fovVerticalDeg;
  if(!dim(width)||!dim(height)||!ok(hf,1,170)||!ok(vf,1,170)||!ok(c.frontOverlapPct,0,99.9)||!ok(c.sideOverlapPct,0,99.9))return null;
  const g=geometry(c.aglAltitudeM,{width,height,hf,vf});
  // Reject contradictory manually stored footprint. Use optics, never blindly trust stale dimensions.
  if(positive(c.footprintWidthM)&&Math.abs(c.footprintWidthM-g.widthM)>Math.max(.1,g.widthM*.01))return null;
  if(positive(c.footprintLengthM)&&Math.abs(c.footprintLengthM-g.lengthM)>Math.max(.1,g.lengthM*.01))return null;
  let target=Number(settings?.wpGsdOptics?.gsdTarget);if(!positive(target))target=null;
  const b=num(summary?.orientationBearingDeg);
  return {width,height,hf,vf,agl:c.aglAltitudeM,front:c.frontOverlapPct,side:c.sideOverlapPct,bearing:b===null?null:(b%360+360)%360,gsdTargetCm:target,cameraId:typeof c.cameraSelection?.id==='string'?c.cameraSelection.id.slice(0,100):null};
 }
 function sameConfig(a,b){return JSON.stringify(a)===JSON.stringify(b);}
 function readDesign(j){
  if(!j||typeof j!=='object')throw Error('설계 JSON 형식 오류');
  let groups=[],c=null,home=null,homeGround=null,dem=false,kind='';
  if(j.product==='TSD Universal Mission Planner'&&j.schemaVersion===1&&j.altitudeReference==='RELATIVE_TO_TAKEOFF'){
   kind='TSD 프로젝트 JSON';c=config(j.mapping?.config,j.mapping?.plan?.summary,j.settings);
   if(Array.isArray(j.waypoints)){groups=[{id:'project',points:j.waypoints}];const p=j.waypoints.find(q=>q.type==='TAKEOFF'&&pos(pxy(q)));if(p)home=pxy(p);}
   if(Array.isArray(j.mapping?.plan?.points)){groups.push({id:'project-plan',points:j.mapping.plan.points});if(j.mapping.plan.config){const applied=config(j.mapping.plan.config,j.mapping.plan.summary,j.settings);if(!applied||!c||!sameConfig(applied,c))c=null;}}
   // Project config is available, but its saved points alone do not establish DEM datum.
  }else if(j.moving68===true&&j.reviewOnly===true&&j.objectModel!==true&&Array.isArray(j.groups)){
   kind='TSD 계산 제원 JSON';
   groups=j.groups.map(g=>({id:String(g.mission),points:g.points}));
   let configs=(j.geometry?.passRoutes||[]).filter(p=>p.plane67?.config).map(p=>config(p.plane67.config,p.plane67.summary,null));
   if(!configs.length)configs=(j.spatialPasses84||[]).filter(p=>p.plane67?.config).map(p=>config(p.plane67.config,p.plane67.summary,null));
   if(configs.length&&configs.every(a=>a&&sameConfig(a,configs[0])))c=configs[0];
   const h=pxy(j.geometry?.fieldOrigin50);if(pos(h))home=h;
   if(j.dem68?.correctionApplied83===true&&j.groundCorrection83===true&&home&&ok(j.dem68.homeGround,-1000,9000)){dem=true;homeGround=j.dem68.homeGround;}
  }else throw Error('TSD 매핑 프로젝트 또는 이동 촬영 계산 제원 JSON 필요');
  if(groups.length>100)throw Error('설계 임무 수 한도 초과');
  const clean=groups.map(g=>{
   if(!Array.isArray(g.points)||g.points.length>50000)throw Error('설계 경로 구조 오류');
   const points=g.points.filter(photo).map(p=>({point:pxy(p),atl:num(p.altitudeM),ground:dem&&ok(p.terrainGround84,-1000,9000)?p.terrainGround84:null}));
   if(points.some(p=>!pos(p.point)||p.atl===null))throw Error('설계 촬영점 좌표/고도 오류');
   return {id:g.id,points};
  }).filter(g=>g.points.length);
  const unique=kind==='TSD 프로젝트 JSON'?clean.filter((g,i)=>!clean.slice(0,i).some(q=>JSON.stringify(q.points)===JSON.stringify(g.points))):clean;
  return {kind,config:c,home,homeGround,dem,groups:unique};
 }
 function validDesign(d){
  if(!d||!['TSD 프로젝트 JSON','TSD 계산 제원 JSON'].includes(d.kind)||!Array.isArray(d.groups)||d.groups.length>100)return false;
  if(d.config!==null){const c=d.config;if(!c||!geometry(c.agl,c)||!ok(c.front,0,99.9)||!ok(c.side,0,99.9)||(c.bearing!==null&&!ok(c.bearing,0,360)))return false;}
  if(typeof d.dem!=='boolean'||(d.dem===true&&(!pos(d.home)||!ok(d.homeGround,-1000,9000))))return false;
  return d.groups.every(g=>typeof g.id==='string'&&Array.isArray(g.points)&&g.points.length<=50000&&g.points.every(p=>pos(p.point)&&num(p.atl)!==null&&(p.ground===null||ok(p.ground,-1000,9000))));
 }
 function validSizes(d){const out=Object.create(null);if(!d||typeof d!=='object')return out;for(const [k,v] of Object.entries(d).slice(0,20000))if(/^[a-f0-9]{64}$/.test(k)&&dim(v?.width)&&dim(v?.height))out[k]={width:v.width,height:v.height};return out;}
 function bind(plan,design){
  const pts=(plan?.points||[]).filter(p=>p.photo);
  if(plan?.heightMode!=='relativeToStartPoint'||!pts.length||plan.plannedPhotos!==pts.length||!validDesign(design))return {status:'설계 파일 또는 ATL 촬영점 자료 필요'};
  if(pts.length>2000)return {status:'광학 비교 2,000점 한도 · 임무별 선택 필요'};
  const equal=(x,p)=>precision.distance(x.point,p.point)<=.5&&num(p.height)!==null&&Math.abs(x.atl-p.height)<=.15;
  let hit=design.groups.filter(g=>g.points.length===pts.length&&g.points.every((x,i)=>equal(x,pts[i])));
  if(!hit.length&&design.kind==='TSD 프로젝트 JSON'){for(const g of design.groups){for(let i=0;i<=g.points.length-pts.length;i++){if(!equal(g.points[i],pts[0]))continue;if(pts.every((p,j)=>equal(g.points[i+j],p)))hit.push({id:g.id+':'+i,points:g.points.slice(i,i+pts.length)});if(hit.length>1)break;}if(hit.length>1)break;}}
  if(pts.some(p=>!ok(p.pitch,-90.5,-89.5)))return {status:'KMZ 수직 촬영 명령 미확인 · 원본 KMZ 재등록 필요'};
  if(hit.length!==1)return {status:hit.length?'일치 설계 후보 복수':'선택 KMZ와 설계 촬영점/고도 불일치'};
  return {status:'촬영점·고도 대조 일치',group:hit[0],points:pts};
 }
 function stats(a){const v=a.filter(Number.isFinite);return {count:v.length,min:v.length?Math.min(...v):null,median:precision.quantile(v,.5),max:v.length?Math.max(...v):null};}
 function local(p,base,b){
  const e=(p[1]-base[1])*RAD*R*Math.cos(base[0]*RAD),n=(p[0]-base[0])*RAD*R,az=b*RAD;
  return {x:e*Math.cos(az)-n*Math.sin(az),y:e*Math.sin(az)+n*Math.cos(az)};
 }
 function overlap(a,b,dim){
  const u=dim==='x'?'widthM':'lengthM',s=a[dim],t=b[dim],w=a.g[u],v=b.g[u];
  return 100*Math.max(0,Math.min(s+w/2,t+v/2)-Math.max(s-w/2,t-v/2))/Math.min(w,v);
 }
 // Pair topology derives only from matched planned grid coordinates and saved scan bearing.
 function pairs(rows,c){
  if(!Number.isFinite(c.bearing)||rows.length<2||rows.length>2000)return [];
  const ref=geometry(c.agl,c),sx=ref.widthM*(1-c.side/100),sy=ref.lengthM*(1-c.front/100);
  if(sx<.5||sy<.5)return [];
  const out=[],tol=Math.max(.3,Math.min(2,sx*.12)),base=rows[0].point;
  if(rows.some(r=>Math.abs(r.point[0])>85||precision.distance(r.point,base)>50000))return [];
  const nodes=rows.map(r=>({...r,...local(r.point,base,c.bearing)})).sort((a,b)=>a.x-b.x),strips=[];
  for(const n of nodes){const g=strips.at(-1);if(g&&Math.abs(n.x-g.x)<=tol){g.nodes.push(n);g.x+=(n.x-g.x)/g.nodes.length;}else strips.push({x:n.x,nodes:[n]});}
  for(const g of strips){g.nodes.sort((a,b)=>a.y-b.y);for(let i=1;i<g.nodes.length;i++){const a=g.nodes[i-1],b=g.nodes[i],d=b.y-a.y;if(d>.2)out.push({type:'front',a:a.index,b:b.index,spacingM:d});}}
  for(let i=1;i<strips.length;i++){const left=strips[i-1],right=strips[i];for(const a of left.nodes){let b=null,min=Infinity;
   for(const q of right.nodes){const d=Math.abs(q.y-a.y);if(d<min){min=d;b=q;}}
   if(b&&min<=Math.max(2,sy*.6))out.push({type:'side',a:a.index,b:b.index,spacingM:Math.abs(b.x-a.x)});
  }}return out;
 }
 function nearestSample(samples,photo,start){
  const t=(Date.parse(photo.time)-start)/1000;if(!Number.isFinite(t))return null;
  let best=null,bestDt=Infinity,lo=0,hi=samples.length;while(lo<hi){const mid=(lo+hi)>>1;if(samples[mid][0]<t-1)lo=mid+1;else hi=mid;}for(let i=lo;i<samples.length&&samples[i][0]<=t+1;i++){const s=samples[i];if(!Number.isFinite(s[0])||!pos([s[1],s[2]])||!Number.isFinite(s[3]))continue;
   const dt=Math.abs(s[0]-t);if(dt>1||dt>=bestDt||precision.distance([s[1],s[2]],photo.point)>2)continue;
   best=s;bestDt=dt;
  }return best?{s:best,dt:bestDt}:null;
 }
 function analyze(plan,flight,evidence,design,{cameraConfirmed=false,alignmentConfirmed=false,imageDimensions={}}={}){
  const m=bind(plan,design),out={version:1,status:m.status,source:design?.kind||null,planId:plan?.id||null,flightId:flight?.id||null,config:null,nominal:null,rows:[],pairRows:[],plannedGsd:null,actualGsd:null,overlap:{front:{planned:null,estimated:null},side:{planned:null,estimated:null}},note:'평면·수직 촬영 가정. DEM 점 표고 및 명시 확인 근거의 추정치이며 축별 선형 겹침 추정이며 실제 정사 유효면적/중첩을 측정한 결과가 아님.'};
  if(!m.group)return out;const c=design.config;
  if(!c){out.status='설계점 일치 · 2D 카메라/FOV/설계 제원 부족 또는 경사·교차';return out;}
  out.config=c;out.nominal=geometry(c.agl,c);
  const homeOK=!!(design.dem&&pos(design.home)&&pos(flight?.point)&&precision.distance(design.home,flight.point)<=5&&ok(flight?.samples?.[0]?.[3],-5,5));
  const canEstimate=homeOK&&cameraConfirmed===true&&evidence?.planId===plan.id&&evidence.flightId===flight?.id&&evidence.status==='제공 JPEG 기반 시간·GPS 일대일 대조';
  const matches=new Map(canEstimate?(evidence.matched||[]).map(p=>[p.index,p]):[]),start=Date.parse(flight?.time||'');
  const samples=canEstimate?(flight.samples||[]).filter(s=>Number.isFinite(s[0])).slice().sort((a,b)=>a[0]-b[0]):[];
  out.homeReference=homeOK?'DEM 이륙점 및 로그 시작점 공간 검토 통과 (표고 정확도 미보증)':'동일 DEM 이륙 기준 미확인';
  for(let i=0;i<m.points.length;i++){
   const p=m.points[i],d=m.group.points[i],pAgl=design.dem&&num(d.ground)!==null?design.homeGround+p.height-d.ground:null,pg=geometry(pAgl===null?c.agl:pAgl,c),q=matches.get(p.index);
   const row={index:p.index,point:p.point,planned:pg,plannedBasis:pAgl===null?'명목 목표 AGL':'계획 DEM 지점 AGL',actual:null,actualPoint:null,actualReason:'사진/카메라/DEM 기준 미확인'};
   if(q){
    const size=imageDimensions[q.id],n=nearestSample(samples,q,start);
    if(!size||size.width!==c.width||size.height!==c.height)row.actualReason='JPEG 해상도 미확인/설계와 불일치';
    else if(num(d.ground)===null||precision.distance(q.point,d.point)>1)row.actualReason='사진 위치의 DEM 표본 미확인';
    else if(!n||!ok(n.s[7],-90.5,-87))row.actualReason='촬영시각 로그/수직 짐벌 미확인';
    else{const agl=design.homeGround+n.s[3]-d.ground,actual=geometry(agl,c);if(actual){row.actual=actual;row.actualPoint=q.point;row.actualReason='JPEG 해상도·동일 카메라 사용자 확인·DEM 표본·로그 ATL 기반 추정';row.sampleTimeErrorS=n.dt;}}
   }
   out.rows.push(row);
  }
  out.plannedGsd=stats(out.rows.map(r=>r.planned?.gsdXcm));out.actualGsd=stats(out.rows.map(r=>r.actual?.gsdXcm));out.plannedGsdY=stats(out.rows.map(r=>r.planned?.gsdYcm));out.actualGsdY=stats(out.rows.map(r=>r.actual?.gsdYcm));
  const by=new Map(out.rows.map(r=>[r.index,r])),base=out.rows[0]?.point;
  for(const p of pairs(out.rows,c)){
   const a=by.get(p.a),b=by.get(p.b),axis=p.type==='front'?'y':'x';if(!a?.planned||!b?.planned)continue;
   const row={...p,plannedPct:overlap({...local(a.point,base,c.bearing),g:a.planned},{...local(b.point,base,c.bearing),g:b.planned},axis),actualEstimatedPct:null};
   if(alignmentConfirmed===true&&a.actual&&b.actual)row.actualEstimatedPct=overlap({...local(a.actualPoint,base,c.bearing),g:a.actual},{...local(b.actualPoint,base,c.bearing),g:b.actual},axis);
   out.pairRows.push(row);
  }
  for(const axis of ['front','side']){const a=out.pairRows.filter(r=>r.type===axis);const target=axis==='front'?c.front:c.side;out.overlap[axis]={planned:stats(a.map(r=>r.plannedPct)),estimated:stats(a.map(r=>r.actualEstimatedPct)),targetPct:target,plannedBelow:a.filter(r=>r.plannedPct<target-.01).length,estimatedBelow:a.filter(r=>Number.isFinite(r.actualEstimatedPct)&&r.actualEstimatedPct<target-.01).length};}
  out.status=out.actualGsd.count?'계획 및 제공 원본 기반 GSD 추정':'계획 광학 제원 산출 · 실제 GSD/중첩 미확인';
  return out;
 }
 // JPEG raster header dimensions from SOF, no planned size substitution.
 async function imageSize(file){const b=new Uint8Array(await file.slice(0,Math.min(file.size,4*1024*1024)).arrayBuffer());if(b[0]!==255||b[1]!==216)return null;let p=2;while(p+4<=b.length){
   if(b[p++]!==255)return null;while(b[p]===255)p++;const marker=b[p++];if(marker===0xd9||marker===0xda)return null;if(marker===1||(marker>=0xd0&&marker<=0xd7))continue;
   const n=b[p]*256+b[p+1];if(n<2||p+n>b.length)return null;
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){const height=b[p+3]*256+b[p+4],width=b[p+5]*256+b[p+6];return n>=8&&dim(width)&&dim(height)?{width,height}:null;}p+=n;
  }return null;}
 return {geometry,readDesign,validDesign,validSizes,bind,analyze,imageSize};
});

;

/* forest-survey-coverage.js */
/* Rev05: independent model footprint union and review. Pure; no map/storage/network. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./forest-precision-engine.js'):root.TSDForestPrecision);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestSurveyCoverage=api;
})(typeof window!=='undefined'?window:globalThis,function(precision){
 'use strict';
 const RAD=Math.PI/180,R=6371008.8,S=1000,MAX_POINTS=2000,MAX_EXTENT=10000,MAX_PIECES=5000,MAX_WORK=4000000;
 const finite=Number.isFinite;
 const validGeo=p=>precision.pos(p)&&Math.abs(p[0])<=80;
 const validShape=g=>g&&finite(g.widthM)&&finite(g.lengthM)&&g.widthM>=.01&&g.lengthM>=.01&&g.widthM<=MAX_EXTENT&&g.lengthM<=MAX_EXTENT;
 function axes(base,b){
  const ca=Math.cos(b*RAD),sa=Math.sin(b*RAD),cosLat=Math.cos(base[0]*RAD);
  return {to(p){const e=(p[1]-base[1])*RAD*R*cosLat,n=(p[0]-base[0])*RAD*R;return [e*ca-n*sa,e*sa+n*ca];},
   from(x,y){const e=x*ca+y*sa,n=-x*sa+y*ca;return [base[0]+n/(R*RAD),base[1]+e/(R*RAD*cosLat)];}};
 }
 function rect(point,g,axis){
  if(!validGeo(point)||!validShape(g))return null;
  const [x,y]=axis.to(point),v=[x-g.widthM/2,y-g.lengthM/2,x+g.widthM/2,y+g.lengthM/2];
  if(v.some(n=>!finite(n)||Math.abs(n)>MAX_EXTENT)||![[v[0],v[1]],[v[2],v[1]],[v[2],v[3]],[v[0],v[3]]].every(([u,w])=>validGeo(axis.from(u,w))))return null;
  const a=v.map(n=>Math.round(n*S));
  return a[0]<a[2]&&a[1]<a[3]?a:null;
 }
 const metrics=()=>({plannedM2:0,plannedMultiM2:0,evidenceM2:0,evidenceMultiM2:0,commonM2:0,planOnlyM2:0,evidenceOutsideM2:0,reducedDepthM2:0,singleWherePlannedMultiM2:0});
 // Exact disjoint rectangular sweep on millimetre-rounded model boundaries.
 // Count original images, not raster cells. Classify regions separately from area/depth sums.
 function sweep(planned,actual,hasEvidence,maxPieces=MAX_PIECES){
  const xs=new Map(),active=new Map(),a=metrics();
  const add=(x,event)=>{if(!xs.has(x))xs.set(x,[]);xs.get(x).push(event);};
  let id=0;for(const [type,rects] of [[0,planned],[1,actual]])for(const r of rects){
   const key=id++;add(r[0],{key,type,r,enter:true});add(r[2],{key,enter:false});
  }
  const cuts=[...xs.keys()].sort((u,v)=>u-v);let work=0,pieces=[],previous=new Map(),omitted=false;
  for(let i=0;i<cuts.length-1;i++){
   const x=cuts[i],next=cuts[i+1];for(const event of xs.get(x)){if(event.enter)active.set(event.key,event);else active.delete(event.key);}
   if(!active.size){previous.clear();continue;}
   if((work+=active.size)>MAX_WORK)return null;
   const ys=new Map();const bump=(y,type,d)=>{let v=ys.get(y);if(!v)ys.set(y,v=[0,0]);v[type]+=d;};
   for(const ev of active.values()){bump(ev.r[1],ev.type,1);bump(ev.r[3],ev.type,-1);}
   const sorted=[...ys.keys()].sort((u,v)=>u-v);let p=0,q=0,runs=[];
   for(let j=0;j<sorted.length-1;j++){
    const y=sorted[j],end=sorted[j+1],delta=ys.get(y);p+=delta[0];q+=delta[1];if(p<=0&&q<=0)continue;
    const area=(next-x)/S*(end-y)/S;
    if(p>0){a.plannedM2+=area;if(p>=2)a.plannedMultiM2+=area;}
    if(q>0){a.evidenceM2+=area;if(q>=2)a.evidenceMultiM2+=area;}
    let category;
    if(!hasEvidence)category='planned';
    else if(p>0&&q===0){a.planOnlyM2+=area;category='unverified';}
    else if(p===0&&q>0){a.evidenceOutsideM2+=area;category='outside';}
    else{
     a.commonM2+=area;
     if(q<p)a.reducedDepthM2+=area;
     if(p>=2&&q===1){a.singleWherePlannedMultiM2+=area;category='single';}
     else category='common';
    }
    if(omitted)continue;
    const last=runs.at(-1);if(last&&last.category===category&&last.y2===y)last.y2=end;else runs.push({category,y1:y,y2:end});
   }
   if(omitted)continue;
   const current=new Map();
   for(const run of runs){
    const key=[run.category,run.y1,run.y2].join(':');let piece=previous.get(key);
    if(piece&&piece.x2===x)piece.x2=next;
    else{piece={category:run.category,x1:x,x2:next,y1:run.y1,y2:run.y2};pieces.push(piece);}
    current.set(key,piece);
    if(pieces.length>maxPieces){omitted=true;pieces=[];break;}
   }
   previous=omitted?new Map():current;
  }
  return {areas:a,pieces:omitted?null:pieces,omitted,work};
 }
 function analyze(optics,{alignmentConfirmed=false}={}){
  const out={version:1,scope:'선택 임무의 계획 사진 피복 합집합',status:'광학 설계·촬영점 자료 필요',planId:optics?.planId||null,flightId:optics?.flightId||null,
   counts:{planned:0,estimated:0,unestimated:null},planBasis:null,projection:null,areas:null,regions:[],regionsOmitted:false,
   note:'직사각형 수직 사진의 평면 추정 피복입니다. 임무 외곽 면적·실제 정사 정합 면적과 다릅니다. 미확인 영역은 미촬영 확정이 아니며 중복 피복 감소는 중첩률/정합 성공 판정이 아닙니다.'};
  const rows=optics?.rows,b=optics?.config?.bearing;
  if(!Array.isArray(rows)||!rows.length||!optics?.nominal)return out;
  out.counts.planned=rows.length;
  if(rows.length>MAX_POINTS){out.status='촬영범위 분석 2,000점 한도 · 임무별 선택 필요';return out;}
  if(!finite(b)||b<0||b>=360){out.status='촬영축 방향 정보 미확인 · 범위 산출 보류';return out;}
  const base=rows[0]?.point;if(!validGeo(base)){out.status='지역 평면 투영 범위 초과';return out;}
  const axis=axes(base,b),plans=[],actual=[];
  for(const row of rows){
   const p=rect(row.point,row.planned,axis);
   if(!p){out.status='계획 촬영점의 전체 유효 피복 미확인 또는 지역 10km 한도 초과';return out;}
   plans.push(p);
   if(alignmentConfirmed===true&&row.actual&&row.actualPoint){
    const a=rect(row.actualPoint,row.actual,axis);if(a)actual.push(a);
   }
  }
  const dem=rows.filter(r=>r.plannedBasis==='계획 DEM 지점 AGL').length;
  out.planBasis={demPoints:dem,nominalPoints:rows.length-dem};
  out.projection={origin:base.slice(),bearingDeg:b,unit:'m',boundaryRoundingMm:1,axisLimitM:MAX_EXTENT,model:'local-equirectangular-flat'};
  out.counts.estimated=actual.length;out.counts.unestimated=rows.length-actual.length;
  const evidence=actual.length>0;
  const r=sweep(plans,actual,evidence);
  if(!r){out.status='분석 연산 한도 초과 · 임무를 더 작은 단위로 선택';return out;}
  const m=r.areas;
  out.areas={plannedM2:m.plannedM2,plannedMultiM2:m.plannedMultiM2,
   evidenceM2:evidence?m.evidenceM2:null,evidenceMultiM2:evidence?m.evidenceMultiM2:null,
   commonM2:evidence?m.commonM2:null,planOnlyM2:evidence?m.planOnlyM2:null,evidenceOutsideM2:evidence?m.evidenceOutsideM2:null,
   reducedDepthM2:evidence?m.reducedDepthM2:null,singleWherePlannedMultiM2:evidence?m.singleWherePlannedMultiM2:null,
   commonPct:evidence&&m.plannedM2>0?100*m.commonM2/m.plannedM2:null};
  out.regionsOmitted=r.omitted;out.regions=(r.pieces||[]).map(p=>({category:p.category,areaM2:(p.x2-p.x1)/S*(p.y2-p.y1)/S,
   polygon:[[p.x1,p.y1],[p.x2,p.y1],[p.x2,p.y2],[p.x1,p.y2]].map(([x,y])=>axis.from(x/S,y/S))}));
  out.status=evidence?(actual.length===rows.length?'모든 계획점의 제공 사진 기반 추정 · 실측 아님':'일부 제공 사진의 추정 피복 · 미확인 구역 포함'):(alignmentConfirmed===true?'계획 피복만 산출 · 사진/DEM 근거 부족':'계획 피복만 산출 · 실제 촬영축 미확인');
  return out;
 }
 return {analyze,axes,sweep};
});

;

/* forest-survey-review.js */
/* Rev06: pure review grouping; no flight commands, network or persistent state. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./forest-survey-coverage.js'):root.TSDForestSurveyCoverage);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestSurveyReview=api;
})(typeof window!=='undefined'?window:globalThis,function(coverage){
 'use strict';
 const finite=Number.isFinite,positive=x=>finite(x)&&x>0,point=p=>Array.isArray(p)&&p.length===2&&p.every(finite)&&Math.abs(p[0])<=80&&Math.abs(p[1])<=180;
 const same=(a,b)=>point(a)&&point(b)&&Math.abs(a[0]-b[0])<1e-8&&Math.abs(a[1]-b[1])<1e-8;
 const labels={candidate:'재촬영 검토 후보',evidence:'근거 보완 필요',design:'계획 제원 검토'};
 const reasons={unverified:'계획 피복 중 제공 사진 추정 미대응',single:'계획 중복 피복 중 단일 사진 추정',missing:'사진 누락 검토',unconfirmed:'사진 원본 미대응',duplicate:'동일점 복수 사진 후보',ambiguous:'사진 대응 모호',route:'로그 통과 미확인',insufficient:'대조 자료 부족',actualGsd:'추정 GSD 목표 초과',actualFront:'추정 종중첩 목표 미달',actualSide:'추정 횡중첩 목표 미달',planGsd:'계획 GSD 목표 초과',planFront:'계획 종중첩 목표 미달',planSide:'계획 횡중첩 목표 미달'};
 const inter=(a,b)=>Math.min(a[2],b[2])>Math.max(a[0],b[0])&&Math.min(a[3],b[3])>Math.max(a[1],b[1]);
 function components(cells){
  const parent=cells.map((_,i)=>i),find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;},join=(i,j)=>{i=find(i);j=find(j);if(i!==j)parent[Math.max(i,j)]=Math.min(i,j);};
  const edges=new Map(),add=(k,side,s,e,i)=>{if(!edges.has(k))edges.set(k,[[],[]]);edges.get(k)[side].push([s,e,i]);};
  cells.forEach(({category:c,box:[x,y,X,Y]},i)=>{add(c+':x:'+x,0,y,Y,i);add(c+':x:'+X,1,y,Y,i);add(c+':y:'+y,0,x,X,i);add(c+':y:'+Y,1,x,X,i);});
  for(const [a,b] of edges.values()){a.sort((x,y)=>x[0]-y[0]);b.sort((x,y)=>x[0]-y[0]);let i=0,j=0;while(i<a.length&&j<b.length){const x=a[i],y=b[j];if(Math.min(x[1],y[1])>Math.max(x[0],y[0]))join(x[2],y[2]);if(x[1]<y[1])i++;else if(x[1]>y[1])j++;else{i++;j++;}}}
  const result=new Map();cells.forEach((c,i)=>{const j=find(i);if(!result.has(j))result.set(j,[]);result.get(j).push(c);});return [...result.values()];
 }
 function analyze(plan,flight,audit,optics,cover){
  const result={version:1,planId:plan?.id||null,flightId:flight?.id||null,ready:false,areaReady:false,gate:false,gateReasons:[],groups:[],note:'검토 전용입니다. 면적과 중첩률은 모델 추정이며 실제 누락·정합 실패 확정이나 비행 경로가 아닙니다.'};
  const idOK=x=>x?.planId===result.planId&&x?.flightId===result.flightId,r=()=>result;
  const pts=(plan?.points||[]).filter(p=>p.photo&&point(p.point)),ids=new Set(pts.map(p=>p.index));
  if(!result.planId||!result.flightId||!pts.length||ids.size!==pts.length||pts.length>50000||!idOK(audit))return r();
  const ar=audit.rows||[], am=new Map(ar.map(a=>[a.index,a]));
  if(ar.length!==pts.length||am.size!==pts.length||!pts.every(p=>same(p.point,am.get(p.index)?.point)))return r();
  result.ready=true;
  const o=idOK(optics)&&Array.isArray(optics.rows)?optics:null,cm=idOK(cover)?cover:null,om=new Map((o?.rows||[]).map(a=>[a.index,a]));
  const opticsOK=om.size===pts.length&&o.rows.length===pts.length&&pts.every(p=>same(p.point,om.get(p.index)?.point));
  const t=audit.totals||{},matched=ar.filter(a=>a.code==='matched').length,missing=ar.filter(a=>a.code==='missing').length;
  if(!audit.ready||!audit.completeDeclared)result.gateReasons.push('전체 원본 등록 및 대조 확인 필요');
  if(!matched||audit.invalid!==0||!Array.isArray(audit.unassigned)||audit.unassigned.length||matched+missing!==pts.length||t.matched!==matched||t.missing!==missing||['duplicate','ambiguous','route','unconfirmed','insufficient'].some(k=>t[k]!==0))result.gateReasons.push('사진·로그 일대일 대응 근거 보완 필요');
  if(!opticsOK||!pts.every(p=>{let v=om.get(p.index);return v.plannedBasis==='계획 DEM 지점 AGL'&&(am.get(p.index).code==='matched'?!!(v.actual&&point(v.actualPoint)):!v.actual);}))result.gateReasons.push('촬영점별 DEM 및 광학 제원 확인 필요');
  if(!cm?.areas||cm.counts?.planned!==pts.length||cm.counts?.estimated!==matched||cm.planBasis?.demPoints!==pts.length||!matched)result.gateReasons.push('계획·사진 추정 피복 근거 보완 필요');
  let areaGroups=[],linked=new Set();
  if(opticsOK&&cm?.areas&&cm.counts?.estimated>0&&!cm.regionsOmitted&&Array.isArray(cm.regions)&&cm.regions.length<=5000&&point(cm.projection?.origin)&&finite(cm.projection?.bearingDeg)){
   const axis=coverage.axes(cm.projection.origin,cm.projection.bearingDeg),xy=p=>axis.to(p).map(n=>Math.round(n*1000)),cells=[];let valid=true;
   for(const region of cm.regions){if(!['unverified','single'].includes(region.category))continue;
    if(!Array.isArray(region.polygon)||region.polygon.length!==4||!region.polygon.every(point)){valid=false;break;}
    const a=region.polygon.map(xy),xs=a.map(p=>p[0]),ys=a.map(p=>p[1]),box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],area=(box[2]-box[0])*(box[3]-box[1])/1e6;
    if(!positive(area)||Math.abs(area-region.areaM2)>1e-4||new Set(a.map(p=>p.join(','))).size!==4||!a.every(([x,y])=>(x===box[0]||x===box[2])&&(y===box[1]||y===box[3]))){valid=false;break;}
    cells.push({category:region.category,box,areaM2:area,polygon:region.polygon});
   }
   for(const [cat,key] of [['unverified','planOnlyM2'],['single','singleWherePlannedMultiM2']])if(!finite(cm.areas[key])||Math.abs(cells.filter(c=>c.category===cat).reduce((a,c)=>a+c.areaM2,0)-cm.areas[key])>1e-4)valid=false;
   const refs=pts.map(p=>{const v=om.get(p.index).planned,[x,y]=axis.to(p.point);return {index:p.index,point:p.point,box:positive(v?.widthM)&&positive(v?.lengthM)?[x-v.widthM/2,y-v.lengthM/2,x+v.widthM/2,y+v.lengthM/2].map(n=>Math.round(n*1000)):null};});
   if(valid&&refs.every(p=>p.box)){
    result.areaReady=true;
    areaGroups=components(cells).map((group,i)=>{const points=refs.filter(p=>group.some(c=>inter(p.box,c.box))).map(({index,point})=>({index,point}));return {id:'area-'+(i+1),kind:'area',category:group[0].category,areaM2:group.reduce((s,c)=>s+c.areaM2,0),polygons:group.map(c=>c.polygon),points,reasons:[group[0].category]};});
   }
  }
  if(!result.areaReady)result.gateReasons.push('재검토 영역 도형 미확보');
  result.gate=result.gateReasons.length===0;
  for(const g of areaGroups){g.status=result.gate&&g.points.length?'candidate':'evidence';if(g.status==='candidate')for(const p of g.points)linked.add(p.index);}
  result.groups.push(...areaGroups);
  const issue=new Map(),mark=(i,reason,status)=>{if(!ids.has(i))return;const k=status+'|'+i;if(!issue.has(k))issue.set(k,new Set());issue.get(k).add(reason);};
  for(const a of ar)if(a.code!=='matched'&&reasons[a.code])mark(a.index,a.code,result.gate&&a.code==='missing'&&linked.has(a.index)?'candidate':'evidence');
  if(opticsOK){
   const goal=o.config?.gsdTargetCm,gsd=g=>g&&finite(g.gsdXcm)&&finite(g.gsdYcm)?Math.max(g.gsdXcm,g.gsdYcm):null;
   if(positive(goal))for(const row of o.rows){if(gsd(row.planned)>goal+.01)mark(row.index,'planGsd','design');if(gsd(row.actual)>goal+.01)mark(row.index,'actualGsd',result.gate?'candidate':'evidence');}
   for(const pair of o.pairRows||[]){const type=pair.type;if(!['front','side'].includes(type))continue;const target=o.overlap?.[type]?.targetPct;if(!finite(target)||target<0||target>100)continue;const key=type==='front'?'Front':'Side';for(const i of [pair.a,pair.b]){if(finite(pair.plannedPct)&&pair.plannedPct<target-.01)mark(i,'plan'+key,'design');if(finite(pair.actualEstimatedPct)&&pair.actualEstimatedPct<target-.01)mark(i,'actual'+key,result.gate?'candidate':'evidence');}}
  }
  let n=0;for(const status of Object.keys(labels)){let g=null;for(const p of pts){const rs=[...(issue.get(status+'|'+p.index)||[])].sort();if(!rs.length){g=null;continue;}if(!g||g.reasons.join('|')!==rs.join('|')){g={id:'points-'+(++n),kind:'points',status,reasons:rs,points:[]};result.groups.push(g);}g.points.push({index:p.index,point:p.point});}}
  return r();
 }
 function geojson(result,ids){
  const set=new Set(ids),features=[],points=new Map();
  for(const g of result.groups||[]){if(!set.has(g.id))continue;const props={reviewOnly:true,groupId:g.id,status:g.status,reasons:g.reasons,category:g.category||null};
   for(const poly of g.polygons||[]){const ring=poly.map(([lat,lon])=>[lon,lat]);features.push({type:'Feature',properties:props,geometry:{type:'Polygon',coordinates:[[...ring,ring[0]]]}});}
   for(const p of g.points){if(!points.has(p.index))points.set(p.index,{type:'Feature',properties:{reviewOnly:true,role:'planned-reference',index:p.index,groupIds:[]},geometry:{type:'Point',coordinates:[p.point[1],p.point[0]]}});points.get(p.index).properties.groupIds.push(g.id);}
  }return {type:'FeatureCollection',reviewOnly:true,planId:result.planId,flightId:result.flightId,note:result.note,features:[...features,...points.values()]};
 }
 return {analyze,geojson,components,labels,reasons};
});

;

/* forest-survey-multi.js */
/* Rev07 separate multi-mission footprint evidence comparison, pure calculation. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./forest-survey-coverage.js'):root.TSDForestSurveyCoverage);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestSurveyMulti=api;
})(typeof window!=='undefined'?window:globalThis,function(coverage){
 'use strict';
 const fin=Number.isFinite,S=1000,MAX_POINTS=3000,MAX_MISSIONS=30,MAX_EXTENT=10000,MAX_WORK=5000000;
 const configKey=c=>JSON.stringify([c?.cameraId,c?.width,c?.height,c?.hf,c?.vf,c?.agl,c?.bearing,c?.front,c?.side,c?.gsdTargetCm]);
 const pos=p=>Array.isArray(p)&&p.length===2&&p.every(fin)&&Math.abs(p[0])<=80&&Math.abs(p[1])<=180;
 function rect(p,g,axis){
  if(!pos(p)||!g||![g.widthM,g.lengthM].every(n=>fin(n)&&n>=.01&&n<=MAX_EXTENT))return null;
  const [x,y]=axis.to(p),r=[x-g.widthM/2,y-g.lengthM/2,x+g.widthM/2,y+g.lengthM/2].map(n=>Math.round(n*S));
  return r.every(n=>fin(n)&&Math.abs(n)<=MAX_EXTENT*S)&&r[0]<r[2]&&r[1]<r[3]?r:null;
 }
 function summedSweep(items,n,evidenceOK){
  const xs=new Map(),active=new Map(),per=Array.from({length:n},()=>({plannedM2:0,ownEvidenceM2:0,otherEvidenceM2:0,ownUnverifiedM2:0,combinedUnverifiedM2:0}));
  const add=(x,ev)=>{if(!xs.has(x))xs.set(x,[]);xs.get(x).push(ev);};
  let id=0;for(const item of items){const key=id++;add(item.r[0],{...item,key,enter:true});add(item.r[2],{key,enter:false});}
  const cuts=[...xs.keys()].sort((a,b)=>a-b);
  const totals={plannedUnionM2:0,plannedMultiMissionM2:0,evidenceUnionM2:0,evidenceMultiMissionM2:0,plannedEvidenceM2:0,plannedUnverifiedM2:0,otherMissionEvidenceM2:0,evidenceOutsideM2:0};
  let work=0;
  for(let i=0;i<cuts.length-1;i++){
   const x=cuts[i];for(const e of xs.get(x))if(e.enter)active.set(e.key,e);else active.delete(e.key);
   if(!active.size)continue;
   if((work+=active.size)>MAX_WORK)return null;
   const events=new Map();function ev(y,item,change){if(!events.has(y))events.set(y,[]);events.get(y).push({item,change});}
   for(const item of active.values()){ev(item.r[1],item,1);ev(item.r[3],item,-1);}
   const ys=[...events.keys()].sort((a,b)=>a-b),p=new Int32Array(n),q=new Int32Array(n);
   for(let j=0;j<ys.length-1;j++){
    const y=ys[j];for(const {item,change} of events.get(y))(item.actual?q:p)[item.group]+=change;
    if((work+=n)>MAX_WORK)return null;
    let pn=0,qn=0;for(let k=0;k<n;k++){if(p[k]>0)pn++;if(q[k]>0)qn++;}
    const area=(cuts[i+1]-x)/S*(ys[j+1]-y)/S;
    if(pn)totals.plannedUnionM2+=area;if(pn>=2)totals.plannedMultiMissionM2+=area;
    if(evidenceOK&&qn)totals.evidenceUnionM2+=area;if(evidenceOK&&qn>=2)totals.evidenceMultiMissionM2+=area;
    if(evidenceOK){if(pn&&qn)totals.plannedEvidenceM2+=area;else if(pn)totals.plannedUnverifiedM2+=area;else if(qn)totals.evidenceOutsideM2+=area;}
    let compensated=false;
    for(let k=0;k<n;k++)if(p[k]>0){const d=per[k];d.plannedM2+=area;if(evidenceOK){if(q[k]>0)d.ownEvidenceM2+=area;else{d.ownUnverifiedM2+=area;if(qn){d.otherEvidenceM2+=area;compensated=true;}else d.combinedUnverifiedM2+=area;}}}
    if(compensated)totals.otherMissionEvidenceM2+=area;
   }
  }
  if(!evidenceOK){for(const k of Object.keys(totals))if(!['plannedUnionM2','plannedMultiMissionM2'].includes(k))totals[k]=null;
   for(const row of per)for(const k of Object.keys(row))if(k!=='plannedM2')row[k]=null;}
  return {totals,per,work};
 }
 function analyze(entries,{sameSurvey=false}={}){
  const out={version:1,scope:'사용자가 선택한 동일 예찰 복수 임무',status:'복수 임무 선택 필요',totals:null,missions:[],warnings:[],note:'동일 설계의 평면 수직 촬영 추정입니다. 다른 임무의 제공 JPEG 근거가 겹치는 영역을 따로 산출하며 미대응·정합 실패·재촬영 필요를 확정하지 않습니다.'};
  if(!Array.isArray(entries)||entries.length<2||entries.length>MAX_MISSIONS)return out;
  if(sameSurvey!==true){out.status='동일 예찰 조사 대상 및 촬영 조건 확인 필요';return out;}
  const ids=new Set(),flights=new Set(),claimed=new Set();let total=0,base=null,key=null,axis=null,evidenceCount=0,ambiguous=false;
  const items=[],missions=[];
  for(let group=0;group<entries.length;group++){
   const entry=entries[group],o=entry?.optics,c=o?.config;
   if(!o?.planId||ids.has(o.planId)||!o.nominal||!Array.isArray(o.rows)||!o.rows.length||!c||!fin(c.bearing)||c.bearing<0||c.bearing>=360){out.status='계획 중복 또는 설계·광학 제원 미확인';return out;}
   if(o.flightId&&flights.has(o.flightId)){out.status='같은 비행기록을 두 임무에 중복 지정할 수 없음';return out;}
   ids.add(o.planId);if(o.flightId)flights.add(o.flightId);
   if(key===null){key=configKey(c);base=o.rows[0].point;if(!pos(base)){out.status='지역 투영 위치 미확인';return out;}axis=coverage.axes(base,c.bearing);}
   if(key!==configKey(c)){out.status='서로 다른 카메라·GSD·중첩·촬영축 조건 · 통합 보류';return out;}
   if((total+=o.rows.length)>MAX_POINTS){out.status='복수 임무 분석 3,000점 한도';return out;}
   const matches=new Map((entry.matches||[]).map(m=>[m.index,m.id]));let estimated=0;
   for(const row of o.rows){
    const r=rect(row.point,row.planned,axis);if(!r){out.status='계획 피복 또는 지역 10km 범위 검증 실패';return out;}
    items.push({group,r,actual:false});
    if(entry.confirmed===true&&o.flightId&&row.actual&&row.actualPoint){
     const photoId=matches.get(row.index),a=rect(row.actualPoint,row.actual,axis);
     if(typeof photoId!=='string'||!photoId||!a){out.warnings.push('제공 사진 식별 또는 추정 도형 부족');continue;}
     if(claimed.has(photoId)){ambiguous=true;continue;}claimed.add(photoId);
     items.push({group,r:a,actual:true});estimated++;evidenceCount++;
    }
   }
   missions.push({planId:o.planId,flightId:o.flightId||null,planned:o.rows.length,estimated});
  }
  if(ambiguous){out.warnings.push('동일 JPEG가 복수 임무에 대응됨 · 통합 실제 피복 전체 보류');evidenceCount=0;}
  const result=summedSweep(evidenceCount?items:items.filter(x=>!x.actual),entries.length,evidenceCount>0);
  if(!result){out.status='통합 계산량 한도 초과 · 임무를 나누어 선택';return out;}
  out.totals=result.totals;out.missions=missions.map((m,i)=>({...m,estimated:evidenceCount?m.estimated:null,...result.per[i]}));
  out.status=evidenceCount?'계획 및 제공 사진 근거의 복수 임무 추정 비교':'복수 계획 피복만 산출 · 실제 범위 미확인';
  out.counts={missions:entries.length,planned:total,estimated:evidenceCount||null};
  return out;
 }
 return {analyze,summedSweep};
});

;

/* forest-survey-archive.js */
/* Rev08. Read-only multi-mission report archive. No network, storage or map access. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestSurveyArchive=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 const SCHEMA='TSD-forest-multi-review-v1',MAX_BYTES=512*1024,MAX_AREA=400000000,MAX_MISSIONS=30,MAX_POINTS=3000;
 const planKeys=['plannedUnionM2','plannedMultiMissionM2'],actualKeys=['evidenceUnionM2','evidenceMultiMissionM2','plannedEvidenceM2','plannedUnverifiedM2','otherMissionEvidenceM2','evidenceOutsideM2'];
 const missionKeys=['plannedM2','ownEvidenceM2','otherEvidenceM2','ownUnverifiedM2','combinedUnverifiedM2'];
 const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const id=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
 const area=x=>Number.isFinite(x)&&x>=0&&x<=MAX_AREA;
 const str=(x,max)=>typeof x==='string'&&x.length<=max;
 const equal=(a,b)=>Math.abs(a-b)<=Math.max(1e-5,Math.max(Math.abs(a),Math.abs(b))*1e-9);
 const le=(a,b)=>a<=b||equal(a,b);
 const requireOK=(test,msg)=>{if(!test)throw Error(msg);};
 function validate(input){
  requireOK(object(input)&&input.schema===SCHEMA,'복수 임무 통합 결과 JSON 형식이 아닙니다.');
  const r=input.result;
  requireOK(object(r)&&r.version===1&&object(r.counts)&&object(r.totals)&&Array.isArray(r.missions)&&r.missions.length>=2&&r.missions.length<=MAX_MISSIONS,'통합 결과의 구조가 올바르지 않습니다.');
  const c=r.counts,t=r.totals,hasEvidence=c.estimated!==null;
  requireOK(c.missions===r.missions.length&&integer(c.planned,2,MAX_POINTS)&&(!hasEvidence||integer(c.estimated,1,c.planned)),'임무 또는 촬영점 수량 불일치');
  requireOK(planKeys.every(k=>area(t[k]))&&t.plannedUnionM2>0&&le(t.plannedMultiMissionM2,t.plannedUnionM2),'계획 면적 검증 실패');
  requireOK(actualKeys.every(k=>hasEvidence?area(t[k]):t[k]===null),'실제 근거 면적과 근거 수량 불일치');
  if(hasEvidence)requireOK(t.evidenceUnionM2>0&&le(t.evidenceMultiMissionM2,t.evidenceUnionM2)&&equal(t.plannedEvidenceM2+t.plannedUnverifiedM2,t.plannedUnionM2)&&equal(t.plannedEvidenceM2+t.evidenceOutsideM2,t.evidenceUnionM2)&&le(t.otherMissionEvidenceM2,t.plannedEvidenceM2),'통합 면적 합계 검증 실패');
  const plans=new Set(),flights=new Set();let planned=0,estimated=0,sumArea=0,sumComp=0;
  const missions=r.missions.map(m=>{
   requireOK(object(m)&&id(m.planId)&&!plans.has(m.planId)&&(m.flightId===null||id(m.flightId)&&!flights.has(m.flightId))&&integer(m.planned,1,MAX_POINTS)&&area(m.plannedM2)&&m.plannedM2>0&&le(m.plannedM2,t.plannedUnionM2),'임무별 식별자·계획값 검증 실패');
   requireOK(hasEvidence?integer(m.estimated,0,m.planned)&&(!m.estimated||m.flightId!==null):m.estimated===null,'임무별 근거 수량 검증 실패');
   requireOK(missionKeys.slice(1).every(k=>hasEvidence?area(m[k]):m[k]===null),'임무별 근거 면적 검증 실패');
   if(hasEvidence){requireOK(equal(m.ownEvidenceM2+m.ownUnverifiedM2,m.plannedM2)&&equal(m.otherEvidenceM2+m.combinedUnverifiedM2,m.ownUnverifiedM2)&&le(m.ownEvidenceM2,t.plannedEvidenceM2)&&le(m.otherEvidenceM2,t.otherMissionEvidenceM2)&&le(m.combinedUnverifiedM2,t.plannedUnverifiedM2),'임무별 면적 합계 불일치');sumComp+=m.otherEvidenceM2;}
   plans.add(m.planId);if(m.flightId!==null)flights.add(m.flightId);planned+=m.planned;estimated+=m.estimated||0;sumArea+=m.plannedM2;
   return {planId:m.planId,flightId:m.flightId,planned:m.planned,estimated:m.estimated,...Object.fromEntries(missionKeys.map(k=>[k,m[k]]))};
  });
  requireOK(planned===c.planned&&(!hasEvidence||estimated===c.estimated)&&le(t.plannedUnionM2,sumArea)&&le(t.plannedMultiMissionM2,sumArea-t.plannedUnionM2)&&(!hasEvidence||le(t.otherMissionEvidenceM2,sumComp)),'임무 합계 검증 실패');
  requireOK(str(r.status,200)&&str(r.scope,200)&&str(r.note,500)&&Array.isArray(r.warnings)&&r.warnings.length<=MAX_POINTS+1&&r.warnings.every(x=>str(x,200)),'통합 결과 설명 형식 오류');
  const result={version:1,scope:r.scope,status:r.status,note:r.note,warnings:r.warnings.slice(),counts:{missions:c.missions,planned:c.planned,estimated:c.estimated},totals:Object.fromEntries([...planKeys,...actualKeys].map(k=>[k,t[k]])),missions};
  let archive=null;
  if(Object.prototype.hasOwnProperty.call(input,'archive')){
   const a=input.archive;
   requireOK(object(a)&&a.version===1&&str(a.savedAt,32)&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(a.savedAt)&&Number.isFinite(Date.parse(a.savedAt))&&new Date(a.savedAt).toISOString()===a.savedAt&&Array.isArray(a.missions)&&a.missions.length===missions.length,'보관 정보 형식 오류');
   archive={version:1,savedAt:a.savedAt,missions:a.missions.map((x,i)=>{
    const m=missions[i];requireOK(object(x)&&x.planId===m.planId&&x.flightId===m.flightId&&str(x.planName,200)&&(x.flightName===null||str(x.flightName,200))&&(m.flightId!==null||x.flightName===null),'임무 보관 정보 불일치');
    return {planId:x.planId,flightId:x.flightId,planName:x.planName,flightName:x.flightName};
   })};
  }
  return archive?{schema:SCHEMA,result,archive}:{schema:SCHEMA,result};
 }
 function read(text){requireOK(typeof text==='string'&&new TextEncoder().encode(text).length<=MAX_BYTES,'통합 결과 파일 512KB 한도 초과');let o;try{o=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('JSON 읽기 실패');}return validate(o);}
 function create(result,labels,savedAt=new Date().toISOString()){return validate({schema:SCHEMA,result,archive:{version:1,savedAt,missions:labels}});}
 return {SCHEMA,MAX_BYTES,validate,read,create};
});

;

/* forest-survey-multi-map.js */
/* Rev09 read-only planar display geometry for a live, validated multi-mission analysis.
   Original numeric engine is unchanged. Exact region sums must agree before rendering. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./forest-survey-coverage.js'):root.TSDForestSurveyCoverage);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestSurveyMultiMap=api;
})(typeof window!=='undefined'?window:globalThis,function(coverage){
 'use strict';
 const S=1000,MAX_EXTENT=10000,MAX_POINTS=3000,MAX_MISSIONS=30,MAX_WORK=5000000,MAX_PIECES=5000,fin=Number.isFinite;
 const pos=p=>Array.isArray(p)&&p.length===2&&p.every(fin)&&Math.abs(p[0])<=80&&Math.abs(p[1])<=180;
 const configKey=c=>JSON.stringify([c?.cameraId,c?.width,c?.height,c?.hf,c?.vf,c?.agl,c?.bearing,c?.front,c?.side,c?.gsdTargetCm]);
 const near=(a,b)=>fin(a)&&fin(b)&&Math.abs(a-b)<=Math.max(1e-5,Math.max(Math.abs(a),Math.abs(b))*1e-9);
 const area=r=>(r.x2-r.x1)/S*(r.y2-r.y1)/S;
 const overlap=m=>m!==0&&(m&(m-1))!==0;
 const names={plan:'계획 피복',planOverlap:'복수 임무 계획 중복',evidence:'제공 사진 추정',evidenceOverlap:'복수 임무 추정 중복',compensated:'타 임무 사진 근거 보완',unverified:'통합 추정 미대응(미확인)',outside:'계획 밖 추정'};
 const colors={plan:'#2775cf',planOverlap:'#3044a2',evidence:'#15935b',evidenceOverlap:'#008a9c',compensated:'#d49626',unverified:'#d35a32',outside:'#9155bf'};
 const fail=status=>({ready:false,status,regions:[],hasEvidence:false,missions:0});
 function rect(point,g,axis){
  if(!pos(point)||!g||![g.widthM,g.lengthM].every(n=>fin(n)&&n>=.01&&n<=MAX_EXTENT))return null;
  const [x,y]=axis.to(point),r=[x-g.widthM/2,y-g.lengthM/2,x+g.widthM/2,y+g.lengthM/2].map(n=>Math.round(n*S));
  if(!r.every(n=>fin(n)&&Math.abs(n)<=MAX_EXTENT*S)||!(r[0]<r[2]&&r[1]<r[3]))return null;
  return [[r[0],r[1]],[r[2],r[1]],[r[2],r[3]],[r[0],r[3]]].every(([u,v])=>pos(axis.from(u/S,v/S)))?r:null;
 }
 // Build disjoint rectangular cells with per-mission membership. Merge only equal masks and touching strips.
 function partition(items,n,maxPieces=MAX_PIECES){
  const xs=new Map(),active=new Map();let key=0,work=0,pieces=[],previous=new Map();
  const add=(x,event)=>{if(!xs.has(x))xs.set(x,[]);xs.get(x).push(event);};
  for(const item of items){const id=key++;add(item.r[0],{...item,id,enter:true});add(item.r[2],{id,enter:false});}
  const cuts=[...xs.keys()].sort((a,b)=>a-b);
  for(let i=0;i<cuts.length-1;i++){
   const x=cuts[i],x2=cuts[i+1];for(const e of xs.get(x))if(e.enter)active.set(e.id,e);else active.delete(e.id);
   if(!active.size){previous.clear();continue;}
   if((work+=active.size)>MAX_WORK)return {status:'지도 계산량 한도 초과'};
   const events=new Map(),p=new Int32Array(n),q=new Int32Array(n);
   function ev(y,item,delta){if(!events.has(y))events.set(y,[]);events.get(y).push({item,delta});}
   for(const item of active.values()){ev(item.r[1],item,1);ev(item.r[3],item,-1);}
   const ys=[...events.keys()].sort((a,b)=>a-b),runs=[];
   for(let j=0;j<ys.length-1;j++){
    const y=ys[j],y2=ys[j+1];for(const {item,delta} of events.get(y))(item.actual?q:p)[item.group]+=delta;
    if((work+=n)>MAX_WORK)return {status:'지도 계산량 한도 초과'};
    let pm=0,qm=0;for(let k=0;k<n;k++){if(p[k]>0)pm|=1<<k;if(q[k]>0)qm|=1<<k;}
    if(!pm&&!qm)continue;
    const last=runs.at(-1);if(last&&last.pm===pm&&last.qm===qm&&last.y2===y)last.y2=y2;else runs.push({pm,qm,y1:y,y2});
   }
   const current=new Map();
   for(const run of runs){
    const k=[run.pm,run.qm,run.y1,run.y2].join(':'),old=previous.get(k);let piece;
    if(old&&old.x2===x){old.x2=x2;piece=old;}
    else{piece={...run,x1:x,x2};pieces.push(piece);if(pieces.length>maxPieces)return {status:'지도 도형 '+maxPieces.toLocaleString('ko-KR')+'개 한도 초과'};}
    current.set(k,piece);
   }
   previous=current;
  }
  return {pieces,work};
 }
 function sums(pieces,n,hasEvidence){
  const totals={plannedUnionM2:0,plannedMultiMissionM2:0,evidenceUnionM2:0,evidenceMultiMissionM2:0,plannedEvidenceM2:0,plannedUnverifiedM2:0,otherMissionEvidenceM2:0,evidenceOutsideM2:0};
  const per=Array.from({length:n},()=>({plannedM2:0,ownEvidenceM2:0,otherEvidenceM2:0,ownUnverifiedM2:0,combinedUnverifiedM2:0}));
  for(const r of pieces){const p=r.pm,q=r.qm,a=area(r);
   if(p)totals.plannedUnionM2+=a;if(overlap(p))totals.plannedMultiMissionM2+=a;
   if(hasEvidence){if(q)totals.evidenceUnionM2+=a;if(overlap(q))totals.evidenceMultiMissionM2+=a;if(p&&q){totals.plannedEvidenceM2+=a;if(p&~q)totals.otherMissionEvidenceM2+=a;}else if(p)totals.plannedUnverifiedM2+=a;else if(q)totals.evidenceOutsideM2+=a;}
   for(let i=0;i<n;i++){const bit=1<<i;if(!(p&bit))continue;const m=per[i];m.plannedM2+=a;if(hasEvidence){if(q&bit)m.ownEvidenceM2+=a;else{m.ownUnverifiedM2+=a;if(q)m.otherEvidenceM2+=a;else m.combinedUnverifiedM2+=a;}}}
  }
  if(!hasEvidence){for(const k of Object.keys(totals))if(!['plannedUnionM2','plannedMultiMissionM2'].includes(k))totals[k]=null;
   for(const m of per)for(const k of Object.keys(m))if(k!=='plannedM2')m[k]=null;}
  return {totals,per};
 }
 function build(entries,result,{maxPieces=MAX_PIECES}={}){
  if(!result?.totals||!Array.isArray(entries)||entries.length<2||entries.length>MAX_MISSIONS||result.missions?.length!==entries.length||result.counts?.missions!==entries.length)return fail('현재 복수 임무 분석 결과 필요');
  const hasEvidence=result.counts.estimated!==null;
  if(hasEvidence&&(!Number.isSafeInteger(result.counts.estimated)||result.counts.estimated<1))return fail('사진 근거 수량 미확인');
  let axis,key,planned=0,estimated=0;const items=[],claimed=new Set(),plans=new Set(),flights=new Set();
  for(let i=0;i<entries.length;i++){
   const e=entries[i],o=e?.optics,c=o?.config,m=result.missions[i];
   if(!o?.planId||plans.has(o.planId)||o.flightId&&flights.has(o.flightId)||!o.nominal||!Array.isArray(o.rows)||!o.rows.length||!c||!fin(c.bearing)||c.bearing<0||c.bearing>=360||m.planId!==o.planId||m.flightId!==(o.flightId||null)||m.planned!==o.rows.length)return fail('지도 원본 임무 불일치');
   plans.add(o.planId);if(o.flightId)flights.add(o.flightId);
   if(i===0){key=configKey(c);const base=o.rows[0].point;if(!pos(base))return fail('지도 투영 위치 미확인');axis=coverage.axes(base,c.bearing);}
   if(configKey(c)!==key||(planned+=o.rows.length)>MAX_POINTS)return fail('지도 설계 조건 또는 촬영점 한도 불일치');
   const matches=new Map((e.matches||[]).map(m=>[m.index,m.id]));let groupEstimated=0;
   for(const row of o.rows){
    const r=rect(row.point,row.planned,axis);if(!r)return fail('지도 피복 범위 검증 실패');items.push({group:i,r,actual:false});
    if(hasEvidence&&e.confirmed===true&&o.flightId&&row.actual&&row.actualPoint){
     const photoId=matches.get(row.index),a=rect(row.actualPoint,row.actual,axis);if(typeof photoId!=='string'||!photoId)continue;
     // If projection rejects an original actual rectangle, the count/area check below refuses the overlay.
     if(!a)continue;
     if(claimed.has(photoId))return fail('동일 사진 중복 근거 · 지도 표시 보류');
     claimed.add(photoId);items.push({group:i,r:a,actual:true});groupEstimated++;estimated++;
    }
   }
   if(m.estimated!==(hasEvidence?groupEstimated:null))return fail('지도 임무별 근거 수량 불일치');
  }
  if(planned!==result.counts.planned||(hasEvidence?estimated:null)!==result.counts.estimated)return fail('지도 근거 수량 불일치');
  const bounds=partition(items,entries.length,Math.max(1,Math.min(MAX_PIECES,maxPieces)));
  if(!bounds.pieces)return fail(bounds.status+' · 기존 면적 수치 유지');
  const vals=sums(bounds.pieces,entries.length,hasEvidence),same=(a,b)=>a===null?b===null:near(a,b);
  if(!Object.entries(vals.totals).every(([k,v])=>same(v,result.totals[k]))||!vals.per.every((m,i)=>Object.entries(m).every(([k,v])=>same(v,result.missions[i][k]))))return fail('지도 도형과 기존 면적 수치 불일치 · 표시 보류');
  const regions=bounds.pieces.map(r=>({pm:r.pm,qm:r.qm,areaM2:area(r),polygon:[[r.x1,r.y1],[r.x2,r.y1],[r.x2,r.y2],[r.x1,r.y2]].map(([x,y])=>axis.from(x/S,y/S))}));
  if(!regions.every(r=>r.polygon.every(pos)))return fail('지도 경계 좌표 검증 실패');
  return {ready:true,status:'계획 및 제공 사진 근거 추정 범위',hasEvidence,missions:entries.length,regions,sums:vals};
 }
 // Every selected view is disjoint. Combined precedence is explicit; use individual filters for overlapping properties.
 function view(model,mode='combined',mission=-1){
  if(!model?.ready)return {regions:[],status:model?.status||'현재 복수 임무 분석 결과 필요'};
  if(mode==='off')return {regions:[],status:''};
  if(!Number.isInteger(mission)||mission< -1||mission>=model.missions)return {regions:[],status:'임무 선택 확인 필요'};
  const actualModes=['evidence','evidenceOverlap','compensated','unverified','outside'];
  if(!model.hasEvidence&&actualModes.includes(mode))return {regions:[],status:'제공 사진 기반 추정 근거 없음 · 미촬영 확정 아님'};
  const bit=mission<0?0:1<<mission,regions=[];
  for(const r of model.regions){
   const p=!!(bit?r.pm&bit:r.pm),q=!!(bit?r.qm&bit:r.qm),any=!!r.qm;
   const po=p&&overlap(r.pm),qo=q&&overlap(r.qm),comp=p&&any&&(bit?!q:!!(r.pm&~r.qm)),unverified=p&&!any,outside=q&&!p;
   let category=null;
   if(mode==='plan'&&p)category=po?'planOverlap':'plan';
   else if(mode==='planOverlap'&&po)category='planOverlap';
   else if(mode==='evidence'&&q)category=outside?'outside':qo?'evidenceOverlap':'evidence';
   else if(mode==='evidenceOverlap'&&qo)category='evidenceOverlap';
   else if(mode==='compensated'&&comp)category='compensated';
   else if(mode==='unverified'&&unverified)category='unverified';
   else if(mode==='outside'&&outside)category='outside';
   else if(mode==='combined'){
    if(!model.hasEvidence){if(p)category=po?'planOverlap':'plan';}
    else category=outside?'outside':unverified?'unverified':comp?'compensated':qo?'evidenceOverlap':p&&q?'evidence':null;
   }
   if(category)regions.push({...r,category});
  }
  return {regions,status:!model.hasEvidence?'계획 범위만 표시 · 제공 사진 기반 추정 미확인':regions.length?'평면 추정 · 미촬영/정사 정합 확정 아님':'선택 범위 없음'};
 }
 return {build,view,partition,sums,names,colors,MAX_PIECES};
});

;

/* forest-photo-overlay-r9.js */
/* TSD forest survey: read photo EXIF locally and retain only the derived footprint outline. */
(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./forest-photo-folder-bridge.js'):root.TSDForestPhotoFolder);
  if(typeof module==='object'&&module.exports){module.exports=api;return;}
  if(!isForestSite(root.location)||!root.TSDForestPhotoFolder)return;
  const start=()=>{
    const map=root.map_d4e3dbe30d3a7cbeb08bcd518596ceda;
    if(root.L&&map&&document.getElementById('map_d4e3dbe30d3a7cbeb08bcd518596ceda'))api.install(root,map,root.L);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})(typeof window!=='undefined'?window:globalThis,function(photoFolder){
  'use strict';
  const KEY='tsd-forest-photo-overlay-v1', EARTH=6371008.8, RAD=Math.PI/180;
  const valid=(p)=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
  function tiff(bytes,base=0,end=bytes.byteLength){
    try{
      const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      const le=v.getUint16(base)===0x4949;
      if(!le&&v.getUint16(base)!==0x4d4d)return null;
      const good=(p,n)=>Number.isSafeInteger(p)&&Number.isSafeInteger(n)&&p>=base&&n>=0&&p+n<=end;
      const u16=p=>{if(!good(p,2))throw Error();return v.getUint16(p,le);};
      const u32=p=>{if(!good(p,4))throw Error();return v.getUint32(p,le);};
      if(u16(base+2)!==42)return null;
      const sizes={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8,13:4};
      function ifd(off){
        const p=base+off;
        if(!good(p,2))throw Error();
        const n=u16(p);if(n>2048||!good(p+2,n*12))throw Error();
        const result=new Map();
        for(let i=0;i<n;i++){
          const q=p+2+i*12,tag=u16(q),type=u16(q+2),count=u32(q+4),size=sizes[type];
          if(!size||count<1||count>1048576)continue;
          const len=count*size,pos=len<=4?q+8:base+u32(q+8);
          if(good(pos,len))result.set(tag,{type,count,pos});
        }
        return result;
      }
      function values(entry,max=16){
        if(!entry||entry.count>max)return null;
        const {type,count,pos}=entry,values=[];
        for(let i=0;i<count;i++){
          const p=pos+i*sizes[type];
          if(type===1||type===7)values.push(v.getUint8(p));
          else if(type===3)values.push(u16(p));
          else if(type===4||type===13)values.push(u32(p));
          else if(type===5||type===10){
            const n=type===5?u32(p):v.getInt32(p,le),d=type===5?u32(p+4):v.getInt32(p+4,le);
            if(!d)return null;values.push(n/d);
          }else if(type===9)values.push(v.getInt32(p,le));
          else return null;
        }
        return values;
      }
      function ascii(entry){
        if(!entry||entry.type!==2||entry.count>512)return '';
        return String.fromCharCode(...bytes.subarray(entry.pos,entry.pos+entry.count)).replace(/\0.*$/,'').trim();
      }
      const main=ifd(u32(base+4)),ptr=values(main.get(0x8825));
      if(!ptr||!ptr[0])return null;
      const g=ifd(ptr[0]);
      const coord=(tag,ref,positive,negative,limit)=>{
        const a=values(g.get(tag)),r=ascii(g.get(ref)).toUpperCase();
        if(!a||a.length!==3||!a.every(Number.isFinite)||a.some(x=>x<0)||a[1]>=60||a[2]>=60||![positive,negative].includes(r))return NaN;
        const d=a[0]+a[1]/60+a[2]/3600;
        return d<=limit?(r===negative?-d:d):NaN;
      };
      const point=[coord(2,1,'N','S',90),coord(4,3,'E','W',180)];if(!valid(point))return null;
      let datetime=ascii(main.get(0x0132));
      try{const exif=values(main.get(0x8769));if(exif&&exif[0])datetime=ascii(ifd(exif[0]).get(0x9003))||datetime;}catch{}
      return {lat:point[0],lon:point[1],datetime,camera:ascii(main.get(0x0110))};
    }catch{return null;}
  }
  function metadata(buffer){
    const b=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer);
    if(b.length<8)return null;
    if(b[0]===0xff&&b[1]===0xd8){
      let p=2;
      while(p+4<=b.length){
        if(b[p++]!==0xff)return null;
        while(p<b.length&&b[p]===0xff)p++;
        const marker=b[p++];
        if(marker===0xda||marker===0xd9)break;
        if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
        if(p+2>b.length)break;
        const n=(b[p]<<8)|b[p+1];
        if(n<2||p+n>b.length)break;
        if(marker===0xe1&&n>=10&&b[p+2]===69&&b[p+3]===120&&b[p+4]===105&&b[p+5]===102&&b[p+6]===0&&b[p+7]===0){
          const out=tiff(b,p+8,p+n);
          if(out)return out;
        }
        p+=n;
      }
      return null;
    }
    return tiff(b);
  }
  async function readPhoto(file){
    for(const limit of [131072,1048576,4194304]){
      try{const result=metadata(await file.slice(0,Math.min(file.size,limit)).arrayBuffer());if(result)return result;}catch{return null;}
      if(file.size<=limit)break;
    }
    return null;
  }
  function selectFiles(files){
    const selected=new Map();
    for(const file of files){
      const path=(file.webkitRelativePath||file.name).replace(/\\/g,'/'),parts=path.split('/');
      if(parts.slice(0,-1).some(x=>/^(?:TSD_\d{8}_|TSD_WORK$|opensfm$|odm_(?:orthophoto|georeferencing|texturing|dem|report|meshing)$)/i.test(x)))continue;
      const m=parts[parts.length-1].match(/^(.*)\.(jpe?g|dng)$/i);if(!m)continue;
      const folder=parts.slice(0,-1).join('/'),id=folder+'/'+m[1].toLowerCase(),jpg=/^jpe?g$/i.test(m[2]);
      const previous=selected.get(id);
      if(!previous||jpg&&!previous.jpg)selected.set(id,{file,folder,label:parts.length>1?parts[parts.length-2]:'촬영 사진',jpg});
    }
    return [...selected.values()];
  }
  function dateOf(meta,file,folder){
    const m=String(meta.datetime||'').match(/^(20\d\d)[:\-](\d\d)[:\-](\d\d)/);
    const fallback=(file.name+' '+folder).match(/(20\d{2})(\d{2})(\d{2})/);
    const x=m||fallback;
    if(!x)return '날짜 미확인';
    const d=x[1]+'-'+x[2]+'-'+x[3];
    const value=new Date(d+'T00:00:00Z');return Number.isFinite(value.valueOf())&&value.toISOString().slice(0,10)===d?d:'날짜 미확인';
  }
  function hull(points){
    const a=[...new Map(points.filter(valid).map(p=>[p.join(','),p])).values()].sort((p,q)=>p[1]-q[1]||p[0]-q[0]);
    if(a.length<=2)return a;
    const cross=(o,p,q)=>(p[1]-o[1])*(q[0]-o[0])-(p[0]-o[0])*(q[1]-o[1]);
    function half(items){const h=[];for(const p of items){while(h.length>=2&&cross(h[h.length-2],h[h.length-1],p)<=0)h.pop();h.push(p);}return h;}
    return half(a).slice(0,-1).concat(half([...a].reverse()).slice(0,-1));
  }
  function areaM2(points){
    if(points.length<3)return 0;
    const lat0=points.reduce((s,p)=>s+p[0],0)/points.length,lon0=points[0][1];
    const xy=points.map(p=>[(p[1]-lon0)*RAD*EARTH*Math.cos(lat0*RAD),(p[0]-lat0)*RAD*EARTH]);
    let sum=0;for(let i=0;i<xy.length;i++){const a=xy[i],b=xy[(i+1)%xy.length];sum+=a[0]*b[1]-b[0]*a[1];}
    return Math.abs(sum)/2;
  }
  async function scan(files,progress=()=>{}){
    const selected=selectFiles(files),groups=new Map();let scanned=0,matched=0;
    for(let i=0;i<selected.length;i+=8){
      const batch=selected.slice(i,i+8);
      const results=await Promise.all(batch.map(item=>readPhoto(item.file)));
      batch.forEach((item,j)=>{
        const meta=results[j];scanned++;
        if(!meta)return;
        matched++;
        const date=dateOf(meta,item.file,item.folder),key=item.folder+'\0'+date;
        let g=groups.get(key);if(!g){g={label:item.label,date,photos:[]};groups.set(key,g);}
        g.photos.push({lat:meta.lat,lon:meta.lon,datetime:meta.datetime||'',camera:meta.camera||'',name:item.file.name});
      });
      progress(scanned,selected.length);
    }
    const records=[];
    for(const g of groups.values()){
      const photos=g.photos.sort((a,b)=>a.datetime.localeCompare(b.datetime)||a.name.localeCompare(b.name));
      const first=photos[0],outline=hull(photos.map(p=>[p.lat,p.lon]));
      // Identity stays stable when the same day's folder is extended, or opened from another parent.
      const id=[g.date,first.datetime||g.label,first.name,first.camera,first.lat.toFixed(7),first.lon.toFixed(7)].join('|');
      records.push({id,label:g.label.slice(0,150),date:g.date,count:photos.length,outline,area:areaM2(outline)});
    }
    return {records,selected:selected.length,matched,skipped:selected.length-matched};
  }
  function normalize(records){
    if(!Array.isArray(records))return [];
    return records.filter(r=>r&&typeof r.id==='string'&&r.id.length<=512&&typeof r.label==='string'&&r.label.length<=150&&typeof r.date==='string'&&r.date.length<=20&&Number.isInteger(r.count)&&r.count>0&&Array.isArray(r.outline)&&r.outline.length>0&&r.outline.length<=10000&&r.outline.every(valid))
      .slice(0,2000).map(r=>({id:r.id,label:r.label,date:r.date,count:r.count,outline:r.outline,area:areaM2(r.outline)}));
  }
  function merge(old,added){
    const map=new Map(normalize(old).map(r=>[r.id,r]));
    for(const r of normalize(added))map.set(r.id,r);
    return [...map.values()];
  }
  // Portable transfer: only derived outlines, never photographs, leave this device.
  const TRANSFER_FORMAT='tsd-forest-photo-overlay', TRANSFER_VERSION=1;
  const MAX_TRANSFER=4*1024*1024, MAX_LINK=6000, LINK_PREFIX='#tsd-survey=';
  function packTransfer(records){
    if(!Array.isArray(records)||records.length>2000)throw Error('구역 개수 초과');
    const clean=normalize(records);
    if(!clean.length||clean.length!==records.length)throw Error('유효한 촬영 구역 없음');
    if(new Set(clean.map(r=>r.id)).size!==clean.length)throw Error('구역 ID 중복');
    const json=JSON.stringify({format:TRANSFER_FORMAT,version:TRANSFER_VERSION,records:clean});
    if(new TextEncoder().encode(json).length>MAX_TRANSFER)throw Error('파일 크기 초과');
    return json;
  }
  function unpackTransfer(json){
    if(typeof json!=='string'||json.length>MAX_TRANSFER||new TextEncoder().encode(json).length>MAX_TRANSFER)throw Error('파일 크기 초과');
    const data=JSON.parse(json);
    if(!data||data.format!==TRANSFER_FORMAT||data.version!==TRANSFER_VERSION||!Array.isArray(data.records)||!data.records.length||data.records.length>2000)throw Error('TSD 구역 파일이 아닙니다');
    const clean=normalize(data.records);
    if(clean.length!==data.records.length||new Set(clean.map(r=>r.id)).size!==clean.length)throw Error('잘못된 구역 데이터');
    return clean;
  }
  function mergeTransfer(local,incoming){
    const result=new Map(normalize(local).map(r=>[r.id,r]));
    // Do not roll back a locally extended survey when an older snapshot is reimported.
    for(const r of incoming)if(!result.has(r.id)||result.get(r.id).count<r.count)result.set(r.id,r);
    if(result.size>2000)throw Error('저장 구역 개수 초과');
    return [...result.values()];
  }
  function encodeLink(json){
    const bytes=new TextEncoder().encode(json);let binary='';
    for(let i=0;i<bytes.length;i+=4096)binary+=String.fromCharCode(...bytes.subarray(i,i+4096));
    const code=btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    if(code.length>MAX_LINK)throw Error('링크가 너무 큽니다. 파일 저장을 이용하세요.');
    return LINK_PREFIX+code;
  }
  function decodeLink(hash){
    if(typeof hash!=='string'||!hash.startsWith(LINK_PREFIX))throw Error('TSD 공유 링크가 아닙니다');
    const code=hash.slice(LINK_PREFIX.length);
    if(!code||code.length>MAX_LINK||!/^[A-Za-z0-9_-]+$/.test(code))throw Error('공유 링크 데이터 오류');
    const binary=atob(code.replace(/-/g,'+').replace(/_/g,'/'));
    return unpackTransfer(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0))));
  }
  // Public data is separate from the R7 local store. Only a hashed identity and outline are transmitted.
  const PUBLIC_API='https://tsd-forest-public.flydragon103.workers.dev/v1';
  const idPattern=/^[a-f0-9]{64}$/;
  async function publicId(win,id){
    const hash=await win.crypto.subtle.digest('SHA-256',new TextEncoder().encode('tsd-forest-v1\0'+id));
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function publicRecord(win,r){
    const id=await publicId(win,r.id);
    return {id,date:r.date,count:r.count,outline:r.outline.map(p=>p.map(x=>Number(x.toFixed(7))))};
  }
  function publicRows(rows){
    if(!Array.isArray(rows)||rows.length>50)throw Error('공개 자료 형식 오류');
    return rows.map(r=>{
      if(!r||typeof r.id!=='string'||!idPattern.test(r.id)||typeof r.date!=='string'||!(/^(20\d\d-\d\d-\d\d|날짜 미확인)$/.test(r.date))||!Number.isSafeInteger(r.count)||r.count<1||r.count>1000000||!Array.isArray(r.outline)||!r.outline.length||r.outline.length>10000||!r.outline.every(valid))throw Error('공개 자료 형식 오류');
      return {id:r.id,date:r.date,count:r.count,outline:r.outline,label:'공개 촬영구역',area:areaM2(r.outline)};
    });
  }
  function install(win,map,L){
    if(map.__tsdForestPhotoOverlay||!win.document)return;
    map.__tsdForestPhotoOverlay=true;
    const d=win.document,layer=L.layerGroup().addTo(map);
    const outlinePane='tsdForestPhotoOutlines';
    (map.getPane(outlinePane)||map.createPane(outlinePane)).style.zIndex='625';
    // The forest map uses preferCanvas. A second full-size canvas intercepts every parcel click,
    // even when its individual shapes are noninteractive. Use a separate SVG renderer only here.
    const renderer=L.svg({pane:outlinePane});
    let records=[],storageAvailable=true;
    try{records=normalize(JSON.parse(win.localStorage.getItem(KEY)||'[]'));}catch{storageAvailable=false;}
    let busy=false,online=[],localIds=new Map(),adminKey='',onlineBusy=false,onlineReady=false;
    const input=d.createElement('input');input.type='file';input.multiple=true;input.setAttribute('webkitdirectory','');input.setAttribute('directory','');input.hidden=true;
    const button=d.createElement('button');button.type='button';button.textContent='사진 폴더 선택';
    button.style.cssText='font:600 13px/1.2 system-ui,sans-serif;color:#fff;background:#175ca0;border:1px solid #134d88;border-radius:5px;min-height:38px;padding:8px 12px;cursor:pointer;white-space:nowrap';
    const status=d.createElement('div');status.setAttribute('role','status');status.style.cssText='font:12px/1.4 system-ui,sans-serif;color:#243241;max-width:180px;padding:6px 2px 0';
    const legend=d.createElement('div');legend.style.cssText='font:600 12px/1.35 system-ui,sans-serif;color:#a5004d;padding:5px 2px 0;display:flex;align-items:center;gap:5px';
    const swatch=d.createElement('span');swatch.style.cssText='width:18px;height:14px;background:rgba(255,0,138,.15);border:2px solid #ed0086;outline:1px solid #fff;box-shadow:0 0 0 1px #59616b;border-radius:2px;flex:none';
    const legendText=d.createElement('span');legendText.textContent='촬영 위치 외곽';legendText.title='분홍색 외곽선을 클릭하면 촬영 정보가 표시됩니다.';
    legend.append(swatch,legendText);
    const panel=d.createElement('div');panel.style.cssText='background:#fff;padding:7px;border:1px solid #91a4b4;border-radius:6px;box-shadow:0 1px 6px #0003';
    const transferInput=d.createElement('input');transferInput.type='file';transferInput.accept='.json,application/json';transferInput.hidden=true;
    function transferButton(label){
      const b=d.createElement('button');b.type='button';b.textContent=label;
      b.style.cssText='font:600 12px/1.25 system-ui,sans-serif;color:#174b80;background:#fff;border:1px solid #a9b9ce;border-radius:5px;min-height:36px;padding:6px;cursor:pointer;white-space:nowrap';
      return b;
    }
    const send=transferButton('구역 보내기'),receive=transferButton('구역 받기');
    const transferRow=d.createElement('div');transferRow.style.cssText='display:flex;gap:4px;margin-top:5px';transferRow.append(send,receive);
    const transferMenu=d.createElement('div');transferMenu.hidden=true;transferMenu.style.cssText='margin-top:5px;max-width:180px';
    const copyLink=transferButton('공유 링크 복사'),saveFile=transferButton('구역 파일 저장');
    copyLink.style.width=saveFile.style.width='100%';saveFile.style.marginTop='4px';
    const tip=d.createElement('div');tip.textContent='내 휴대폰으로 링크 또는 파일을 전송하세요. 위치 정보가 포함되므로 본인 또는 허용된 사람에게만 공유하세요.';tip.style.cssText='font:11px/1.35 system-ui,sans-serif;color:#526174;margin-top:4px';
    transferMenu.append(copyLink,saveFile,tip);
    const publicStatus=d.createElement('div');publicStatus.style.cssText='font:12px/1.4 system-ui,sans-serif;color:#174b80;padding:5px 2px 0;max-width:180px';publicStatus.textContent='공개 구역 조회 중';publicStatus.setAttribute('aria-live','polite');
    const refresh=transferButton('새로고침'),manage=transferButton('관리자');
    refresh.title='공개 촬영구역 다시 불러오기';manage.title='공개 등록 및 삭제';
    const publicRow=d.createElement('div');publicRow.style.cssText='display:flex;gap:4px;margin-top:5px';publicRow.append(refresh,manage);
    const adminPanel=d.createElement('div');adminPanel.hidden=true;adminPanel.style.cssText='margin-top:5px;max-width:180px';
    const secret=d.createElement('input');secret.type='password';secret.placeholder='관리자 인증키';secret.setAttribute('aria-label','관리자 인증키');secret.autocomplete='off';secret.style.cssText='width:100%;box-sizing:border-box;padding:7px;margin-bottom:4px;border:1px solid #a9b9ce;border-radius:4px';
    const login=transferButton('인증'),publish=transferButton('공개 등록'),logout=transferButton('인증 해제');
    publish.hidden=logout.hidden=true;publish.title='이 PC에 등록된 촬영구역을 공개 저장소에 추가';
    const privateStatus=d.createElement('div');privateStatus.style.cssText=publicStatus.style.cssText;privateStatus.setAttribute('aria-live','polite');const privateLogout=transferButton('동기화 해제');privateLogout.hidden=true;privateSync.attach(privateStatus,privateLogout);
    adminPanel.append(secret,login,publish,logout);
    panel.append(button,input,transferRow,transferMenu,transferInput,legend,status,publicStatus,publicRow,adminPanel,privateStatus,privateLogout);
    const control=L.control({position:'topleft'});control.onAdd=()=>{L.DomEvent.disableClickPropagation(panel);L.DomEvent.disableScrollPropagation(panel);return panel;};control.addTo(map);
    function tell(extra=''){status.textContent=extra||('촬영 위치 외곽 '+records.length+'구역'+(storageAvailable?'':' · 이번 화면만 저장'));}
    function save(next){
      try{win.localStorage.setItem(KEY,JSON.stringify(next));storageAvailable=true;return true;}catch{storageAvailable=false;return false;}
    }
    function fitImported(incoming){
      const bounds=L.latLngBounds(incoming.flatMap(r=>r.outline));
      if(bounds.isValid())map.fitBounds(bounds,{padding:[36,36],maxZoom:18});
    }
    function importRecords(incoming){
      const next=mergeTransfer(records,incoming);
      // No display-only partial commit: preserve the old records if persistent storage fails.
      if(!save(next))throw Error('브라우저 저장 실패 · 여유 공간 확인 후 다시 시도하세요');
      privateSync.noteChanges('outline',records,next);records=next;render();updateLocalIds();publicTell();fitImported(incoming);
      tell('구역 '+incoming.length+'개 가져옴 · 총 '+records.length+'개');
    }
    function cleanLink(){
      try{const url=new URL(win.location.href);url.hash='';win.history.replaceState(null,'',url.href);}catch{}
    }
    function checkSharedLink(){
      if(!win.location.hash.startsWith(LINK_PREFIX))return;
      if(busy){tell('사진 처리 완료 후 공유 링크를 다시 열어주세요');return;}
      try{
        const incoming=decodeLink(win.location.hash);
        if(!win.confirm('촬영영역 '+incoming.length+'개를 이 기기에 추가할까요? 기존 구역은 유지됩니다.')){cleanLink();return;}
        importRecords(incoming);cleanLink();
      }catch(e){tell(e.message||'공유 구역 가져오기 실패');}
    }
    send.addEventListener('click',()=>{
      if(busy)return;if(!records.length){tell('보낼 촬영영역이 없습니다');return;}
      transferMenu.hidden=!transferMenu.hidden;
    });
    receive.addEventListener('click',()=>{if(!busy)transferInput.click();});
    transferInput.addEventListener('change',async()=>{
      const file=transferInput.files&&transferInput.files[0];
      if(busy||!file){transferInput.value='';return;}
      busy=true;button.disabled=send.disabled=receive.disabled=true;
      try{
        if(file.size>MAX_TRANSFER)throw Error('구역 파일 용량 초과');
        const incoming=unpackTransfer(await file.text());importRecords(incoming);
      }catch(e){tell(e.message||'구역 파일 가져오기 실패');}
      finally{transferInput.value='';busy=false;button.disabled=send.disabled=receive.disabled=false;}
    });
    saveFile.addEventListener('click',()=>{
      if(busy)return;
      try{
        const json=packTransfer(records);
        const blob=new win.Blob([json],{type:'application/json'});
        const url=win.URL.createObjectURL(blob),a=d.createElement('a');
        a.href=url;a.download='TSD_산림예찰_촬영영역_'+new Date().toISOString().slice(0,10)+'.json';a.style.display='none';
        d.body.append(a);a.click();a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
        transferMenu.hidden=true;tell('구역 파일 저장 요청 · 휴대폰에서 구역 받기');
      }catch(e){tell(e.message||'구역 파일 저장 실패');}
    });
    copyLink.addEventListener('click',async()=>{
      if(busy)return;
      try{
        const url=new URL(win.location.href);url.search='';url.hash=encodeLink(packTransfer(records));
        // Only an explicitly copied fragment carries the survey. No network request or public upload.
        if(win.navigator.clipboard&&win.navigator.clipboard.writeText){
          try{await win.navigator.clipboard.writeText(url.href);tell('공유 링크 복사 완료 · 본인 휴대폰에 보내세요');transferMenu.hidden=true;return;}catch{}
        }
        win.prompt('위치가 포함된 링크입니다. 본인 또는 허용된 사람에게만 보내세요.',url.href);
        tell('링크 복사 또는 구역 파일 저장을 이용하세요');
      }catch(e){tell(e.message||'공유 링크 만들기 실패 · 파일 저장 이용');}
    });
    async function request(path,options={}){
      const controller=new AbortController(),timer=win.setTimeout(()=>controller.abort(),9000);
      try{
        const res=await win.fetch(PUBLIC_API+path,{...options,signal:controller.signal,cache:'no-store',credentials:'omit'});
        if(!res.ok)throw Error(res.status===401?'관리자 인증 실패':res.status===403?'접근 제한':'공개 저장소 연결 오류 ('+res.status+')');
        return await res.json();
      }finally{win.clearTimeout(timer);}
    }
    async function updateLocalIds(){
      const snapshot=records;
      try{
        if(!win.crypto?.subtle)return;
        const entries=await Promise.all(snapshot.map(async r=>[r.id,await publicId(win,r.id)]));
        if(snapshot===records){localIds=new Map(entries);render();}
      }catch{}
    }
    function publicTell(message){publicStatus.textContent=message||((onlineReady?'공개 '+online.length+'구역':'공개 연결 미확인')+' · 내 PC '+records.length+'구역');}
    async function loadPublic(force=false){
      if((onlineBusy&&!force)||typeof win.fetch!=='function')return false;
      if(!force){onlineBusy=true;refresh.disabled=true;}
      try{
        const loaded=[],seen=new Set();let after='';
        // A single request for the usual small survey; large collections are paginated.
        do{
          const data=await request('/areas'+(after?'?after='+after:''));
          if(data.version!==1)throw Error('공개 자료 버전 오류');
          for(const r of publicRows(data.records)){if(seen.has(r.id))throw Error('공개 자료 중복');seen.add(r.id);loaded.push(r);}
          if(data.next!==null&&(!idPattern.test(data.next)||data.next<=after||data.next!==loaded.at(-1)?.id))throw Error('공개 자료 페이지 오류');
          after=data.next;
          if(loaded.length>10000)throw Error('공개 구역 표시 한도 초과');
        }while(after);
        online=loaded;onlineReady=true;await updateLocalIds();render();publicTell();return true;
      }catch(e){publicTell('공개 조회 실패 · '+(onlineReady?'이전 공개 자료 유지':'내 PC 구역 유지'));return false;}
      finally{if(!force){onlineBusy=false;refresh.disabled=false;}}
    }
    function adminUI(){
      secret.hidden=login.hidden=!!adminKey;publish.hidden=logout.hidden=!adminKey;
      manage.textContent=adminKey?'관리자 인증됨':'관리자';render();
    }
    async function mutationBusy(task){
      if(busy||onlineBusy)return;
      onlineBusy=true;refresh.disabled=manage.disabled=login.disabled=publish.disabled=logout.disabled=true;
      try{await task();}catch(e){if(e.message==='관리자 인증 실패'){adminKey='';adminUI();}publicTell(e.message||'공개 저장 실패');}
      finally{onlineBusy=false;refresh.disabled=manage.disabled=login.disabled=publish.disabled=logout.disabled=false;}
    }
    refresh.addEventListener('click',()=>loadPublic());
    manage.addEventListener('click',()=>{adminPanel.hidden=!adminPanel.hidden;});
    login.addEventListener('click',()=>mutationBusy(async()=>{
      const k=secret.value;secret.value='';if(k.length<24){publicTell('관리자 인증키 확인');return;}
      await request('/auth',{method:'POST',headers:{Authorization:'Bearer '+k}});
      adminKey=k;adminUI();publicTell('관리자 인증 완료');void privateSync.login(k);
    }));
    logout.addEventListener('click',()=>{adminKey='';secret.value='';privateSync.stop();adminUI();publicTell();});
    publish.addEventListener('click',()=>mutationBusy(async()=>{
      if(!adminKey||!records.length){publicTell('등록할 내 PC 촬영구역이 없습니다');return;}
      if(!win.confirm('내 PC 촬영구역 '+records.length+'개를 홈페이지의 모든 방문자에게 공개할까요? 외곽 좌표·촬영일·사진 매수만 공개되며 사진 원본·파일명·비행 로그는 전송하지 않습니다.'))return;
      const data=await Promise.all(records.map(r=>publicRecord(win,r)));let accepted=0;
      try{
        for(let i=0;i<data.length;i+=20){
          const payload=JSON.stringify({version:1,records:data.slice(i,i+20)});
          if(new TextEncoder().encode(payload).length>MAX_TRANSFER)throw Error('공개 등록 용량 초과');
          const result=await request('/areas',{method:'POST',headers:{Authorization:'Bearer '+adminKey,'Content-Type':'application/json'},body:payload});
          if(!result.ok||result.accepted!==Math.min(20,data.length-i))throw Error('등록 응답 오류');
          accepted+=result.accepted;
        }
      }catch(e){await loadPublic(true);throw Error('공개 등록 '+accepted+'/'+data.length+' 확인 · '+e.message+' · 안전하게 다시 시도 가능');}
      const loaded=await loadPublic(true);
      publicTell(loaded?'공개 '+online.length+'구역 · 등록 완료':'저장 응답 확인 · 새로고침 필요');
    }));
    async function removePublic(id){
      await mutationBusy(async()=>{
        if(!adminKey||!win.confirm('모든 방문자에게 보이는 공개 구역에서 삭제할까요? 내 PC 원본은 보존됩니다.'))return;
        await request('/areas?id='+id,{method:'DELETE',headers:{Authorization:'Bearer '+adminKey}});
        if(await loadPublic(true))publicTell('공개 구역 삭제 완료 · 내 PC 자료 유지');
      });
    }
    function render(){
      layer.clearLayers();
      const byPublic=new Map(online.map(r=>[r.id,{r,publicId:r.id,localId:null}]));
      const localOnly=[];
      for(const r of records){
        const id=localIds.get(r.id),existing=id&&byPublic.get(id);
        if(existing){existing.localId=r.id;if(r.count>=existing.r.count)existing.r=r;}
        else localOnly.push({r,localId:r.id,publicId:null});
      }
      for(const {r,localId,publicId:sharedId} of [...byPublic.values(),...localOnly]){
        // Forest polygons use blue, green and orange; bright magenta remains distinct.
        // The white outer stroke also separates the outline from dark satellite imagery.
        const halo={pane:outlinePane,renderer,color:'#fff',weight:5,opacity:.95,fill:false,interactive:false,bubblingMouseEvents:false};
        const style={pane:outlinePane,renderer,color:'#ed0086',weight:2.5,opacity:1,fillColor:'#ff008a',fillOpacity:.15,bubblingMouseEvents:false};
        let mark,back;
        if(r.outline.length>=3&&r.area>0){
          // The translucent polygon is visual only: its interior must not capture forest parcel clicks.
          back=L.polygon(r.outline,{...halo,fill:true,fillColor:style.fillColor,fillOpacity:style.fillOpacity});
          // A closed, stroke-only path remains independently clickable for the photo record.
          mark=L.polyline([...r.outline,r.outline[0]],{...style,fill:false,interactive:true});
        }
        else if(r.outline.length===2){back=L.polyline(r.outline,halo);mark=L.polyline(r.outline,style);}
        else{back=L.circleMarker(r.outline[0],{...halo,radius:8});mark=L.circleMarker(r.outline[0],{...style,radius:8});}
        layer.addLayer(back);
        const card=d.createElement('div'),title=d.createElement('strong'),detail=d.createElement('p'),remove=d.createElement('button');
        title.textContent=r.label;detail.textContent=r.date+' · GPS 사진 '+r.count+'장 · '+(r.area>0?(r.area/10000).toFixed(2)+' ha (촬영 위치 외곽 추정)':'면적 산정 불가');
        card.append(title,detail);
        if(localId!==null){
          remove.type='button';remove.textContent=sharedId?'내 PC 구역 삭제':'이 구역 삭제';remove.addEventListener('click',()=>{
            if(busy||onlineBusy||!win.confirm(r.label+' 내 작업 구역을 삭제할까요? 비공개 동기화한 기기에도 반영됩니다. 공개 구역은 유지됩니다.'))return;
            const next=records.filter(x=>x.id!==localId);
            if(!save(next)){tell('브라우저 저장 실패 · 기존 자료 유지');return;}privateSync.mark('outline',localId,true);records=next;render();updateLocalIds();tell();publicTell();
          });card.append(remove);
        }
        if(sharedId&&adminKey){
          const del=d.createElement('button');del.type='button';del.textContent='공개 구역 삭제';del.addEventListener('click',()=>removePublic(sharedId));card.append(del);
        }
        mark.bindPopup(card);layer.addLayer(mark);
      }
    }
    button.addEventListener('click',()=>{if(!busy)input.click();});
    input.addEventListener('change',async()=>{
      if(busy||!input.files.length)return;
      busy=true;button.disabled=send.disabled=receive.disabled=true;
      const files=Array.from(input.files);const bridge=photoFolder?.forMap(map);bridge?.beginScan();
      try{
        const result=await scan(files,(n,t)=>tell('사진 좌표 확인 '+n+'/'+t));
        if(!result.records.length){tell('GPS 사진 없음 · JPG 또는 DNG 확인');return;}
        const next=merge(records,result.records);const saved=save(next);if(saved)privateSync.noteChanges('outline',records,next);records=next;render();updateLocalIds();publicTell();
        const bounds=L.latLngBounds(result.records.flatMap(r=>r.outline));
        if(bounds.isValid())map.fitBounds(bounds,{padding:[36,36],maxZoom:18});
        tell(records.length+'구역 · '+result.matched+'장 반영'+(result.skipped?' · GPS 없음 '+result.skipped+'장':'')+(saved?'':' · PC 저장 실패'));
      }catch(e){tell('사진 좌표 확인 실패 · 다시 선택하세요');}
      finally{
        input.value='';busy=false;button.disabled=send.disabled=receive.disabled=false;
        // The original outline selection/filter is reused, never a second folder picker.
        if(photoFolder){
          const jpg=selectFiles(files).filter(x=>x.jpg).map(x=>x.file);
          void bridge.offer(jpg);
        }
        bridge?.endScan();
      }
    });
    map.__tsdPrivateOutlines={ready:()=>!busy&&!onlineBusy,get:()=>records,apply(next){if(busy||onlineBusy)throw Error('촬영구역 처리 중');const cleaned=normalize(next);if(cleaned.length!==next.length||!save(cleaned))throw Error('촬영구역 복원 실패');records=cleaned;render();updateLocalIds();tell();publicTell();}};
    render();tell();checkSharedLink();updateLocalIds();loadPublic();
    win.addEventListener('hashchange',checkSharedLink);
    win.addEventListener('pageshow',()=>{if(onlineReady)loadPublic();});
  }
  return {metadata,readPhoto,selectFiles,scan,hull,areaM2,normalize,merge,packTransfer,unpackTransfer,mergeTransfer,encodeLink,decodeLink,publicId,publicRecord,publicRows,install};
});

;

/* forest-flight-summary-r13.js */
/* Read-only flight/EXIF association. No fabricated planned grid or capture points. */
(function(root){
 'use strict';
 const palette=["#1976d2","#00897b","#e65100","#8e24aa","#c62828","#455a64","#9c7400","#3949ab","#ec4899","#65a30d","#06b6d4","#a16207","#7c3aed","#f97316","#1d4ed8","#be185d","#15803d","#b45309","#6366f1","#0f766e","#9333ea","#64748b","#84cc16","#b91c1c","#f42a2a","#1d47af","#9ce03e","#c20aab","#3ee0c5","#af6c1d","#5c2af4","#23af1d","#e03e74","#0a7dc2","#d2e03e","#911daf","#2af48e","#af3b1d","#3e4ce0","#4fc20a","#e03eaa","#1daaaf","#f4c12a","#601daf","#3ee059","#c20a22","#3e82e0","#85af1d","#f32af4","#1daf84","#e0813e","#210ac2","#5ae03e","#af1d60","#2ac2f4","#afa91d","#a93ee0","#0ac24e","#e04b3e","#1d3caf","#90f42a","#af1d92","#3ee0d1","#c27c0a","#733ee0","#1daf22","#f42a5d","#1d6daf","#c6e03e","#aa0ac2","#3ee09b","#af471d","#2a2bf4","#48af1d","#e03e9d","#0aacc2","#e0c43e","#6b1daf","#2af45b","#af1d24","#3e75e0","#7ec20a","#e03ed3","#1daf90","#f48d2a","#3a1daf","#4de03e","#c20a51","#3eabe0","#abaf1d","#c02af4","#1daf5f","#e0583e","#0a23c2","#83e03e","#af1d86","#2af4f2","#af831d","#803ee0","#0ac21f"];
 function associate(flights,photos,photoMatch,precision,zone){
   const out=new Map(flights.map(f=>[f.id,[]])),unassigned=[];
   const indexed=flights.map(f=>{
     const start=Date.parse(f.time),samples=(f.samples||[]).filter(s=>Number.isFinite(s[0])).slice().sort((a,b)=>a[0]-b[0]);
     return {id:f.id,start,samples,min:samples[0]?.[0],max:samples.at(-1)?.[0]};
   }).filter(x=>Number.isFinite(x.start)&&x.samples.length);
   for(const p of photos){
     const t=photoMatch.timestamp(p,zone).ms;
     if(t===null||!p.point){unassigned.push(p);continue;}
     const candidates=[];
     for(const f of indexed){
       const elapsed=(t-f.start)/1000;
       if(elapsed<f.min-2||elapsed>f.max+2)continue;
       let lo=0,hi=f.samples.length;
       while(lo<hi){const mid=(lo+hi)>>1;if(f.samples[mid][0]<elapsed)lo=mid+1;else hi=mid;}
       const a=[f.samples[lo-1],f.samples[lo]].filter(Boolean).sort((x,y)=>Math.abs(x[0]-elapsed)-Math.abs(y[0]-elapsed))[0];
       if(a&&Math.abs(a[0]-elapsed)<=2&&precision.distance(p.point,[a[1],a[2]])<=25)candidates.push(f.id);
     }
     if(candidates.length===1)out.get(candidates[0]).push(p);else unassigned.push(p);
   }
   return {assigned:out,unassigned};
 }
 const color=i=>palette[i%palette.length];
 const api={associate,color};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.TSDForestFlightSummary=api;
})(globalThis);

;
/* forest-flight-analysis-r11.js */
/* TSD forest field records. Browser-local processing: no raw file upload. */
(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./forest-precision-engine.js'):root.TSDForestPrecision,typeof module==='object'&&module.exports?require('./forest-photo-match.js'):root.TSDForestPhotoMatch,typeof module==='object'&&module.exports?require('./forest-photo-audit.js'):root.TSDForestPhotoAudit,typeof module==='object'&&module.exports?require('./forest-survey-optics.js'):root.TSDForestSurveyOptics,typeof module==='object'&&module.exports?require('./forest-survey-coverage.js'):root.TSDForestSurveyCoverage,typeof module==='object'&&module.exports?require('./forest-survey-review.js'):root.TSDForestSurveyReview,typeof module==='object'&&module.exports?require('./forest-survey-multi.js'):root.TSDForestSurveyMulti,typeof module==='object'&&module.exports?require('./forest-survey-archive.js'):root.TSDForestSurveyArchive,typeof module==='object'&&module.exports?require('./forest-survey-multi-map.js'):root.TSDForestSurveyMultiMap,typeof module==='object'&&module.exports?require('./forest-photo-folder-bridge.js'):root.TSDForestPhotoFolder,typeof module==='object'&&module.exports?require('./forest-flight-summary-r13.js'):root.TSDForestFlightSummary);
  if(typeof module==='object'&&module.exports){module.exports=api;return;}
  if(!isForestSite(root.location))return;
  const start=()=>{const map=root.map_d4e3dbe30d3a7cbeb08bcd518596ceda;if(root.L&&map)api.install(root,map,root.L);};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})(typeof window!=='undefined'?window:globalThis,function(precision,photoMatch,photoAudit,surveyOptics,surveyCoverage,surveyReview,surveyMulti,surveyArchive,surveyMultiMap,photoFolder,flightSummary){
  'use strict';
  const KEY='tsd-forest-flight-analysis-v1', DB='tsd-forest-analysis-web-r12', PHOTO_KEY='tsd-forest-photo-overlay-v1';
  const MAX=64*1024*1024, MAX_POINTS=50000, decoder=new TextDecoder('utf-8');
  const round=(x,n=2)=>Math.round(x*10**n)/10**n;
  const coord=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
  const safeNum=x=>x!==null&&x!==undefined&&String(x).trim()!==''&&Number.isFinite(Number(x))?Number(x):null;
  function distance(a,b){const r=Math.PI/180,d=(b[0]-a[0])*r,l=(b[1]-a[1])*r;return 6371008.8*2*Math.asin(Math.min(1,Math.sqrt(Math.sin(d/2)**2+Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(l/2)**2)));}
  function crc64(seed,bytes){let v=BigInt(seed);for(const b of bytes){v^=BigInt(b);for(let k=0;k<8;k++)v=(v>>1n)^((v&1n)?0x95AC9329AC4BC9B5n:0n);}return v;}
  function header(buffer,size){
    // Reuses the previously checked DJI v14 details-block layout, not telemetry decryption.
    let b=new Uint8Array(buffer),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
    if(b.length<103||v.getUint8(10)!==14||v.getUint8(100)!==0)throw Error('지원하지 않는 DJI 로그 형식');
    const offset=Number(v.getBigUint64(0,true)),n=v.getUint16(101,true);
    if(n<307||103+n>b.length||103+n>=offset||offset>=size)throw Error('DJI 세부정보 영역 확인 실패');
    const raw=b.subarray(103,103+n),seed=raw[0],keyInput=new Uint8Array(8);new DataView(keyInput.buffer).setBigUint64(0,(0x123456789ABCDEF0n*BigInt(seed))&0xffffffffffffffffn,true);
    const key=crc64(seed,keyInput),decoded=Uint8Array.from(raw.subarray(1),(x,i)=>x^Number((key>>BigInt(i%8*8))&255n));
    const dv=new DataView(decoded.buffer),len=dv.getUint16(1,true);if(len<300||3+len>decoded.length)throw Error('DJI 세부정보 길이 오류');
    const d=new DataView(decoded.buffer,3,len),start=Number(d.getBigInt64(91,true)),duration=d.getInt32(119,true)/1000,km=d.getFloat32(115,true),maxSpeed=d.getFloat32(127,true),maxAlt=d.getFloat32(123,true),vertical=d.getFloat32(131,true),lines=d.getInt32(83,true);
    if(!Number.isFinite(start)||start<Date.UTC(2015,0,1)||start>Date.UTC(2100,0,1)||!(duration>0&&duration<86400)||!(km>=0&&km<1000)||!(maxSpeed>=0&&maxSpeed<100)||!Number.isFinite(maxAlt)||!Number.isFinite(vertical)||lines<=0)throw Error('DJI 헤더값 검증 실패');
    const point=[d.getFloat64(107,true),d.getFloat64(99,true)];
    return {kind:'DJI v14 헤더',time:new Date(start).toISOString(),date:new Date(start+9*3600000).toISOString().slice(0,10),point:coord(point)?point:null,route:[],duration:round(duration),distance:round(km*1000),maxSpeed:round(maxSpeed),maxAlt:round(maxAlt),maxVerticalSpeed:round(vertical),headerPhotoCount:d.getInt32(135,true),note:'상세 궤적 및 개별 촬영 명령 미해독 · 헤더 촬영수는 실제 사진수로 사용하지 않음'};
  }
  function csvRows(s){
    let rows=[],row=[],val='',quoted=false;for(let i=0;i<s.length;i++){const c=s[i];if(quoted){if(c==='"'&&s[i+1]==='"'){val+='"';i++;}else if(c==='"')quoted=false;else val+=c;}else if(c==='"'&&!val)quoted=true;else if(c===','){row.push(val);val='';}else if(c==='\n'){row.push(val.replace(/\r$/,''));rows.push(row);row=[];val='';}else val+=c;if(rows.length>MAX_POINTS+100)throw Error('CSV 행이 너무 많습니다. 분할하여 선택하세요.');}
    if(quoted)throw Error('CSV 따옴표 오류');if(val||row.length){row.push(val.replace(/\r$/,''));rows.push(row);}return rows.filter(r=>r.some(x=>x.trim()));
  }
  function csv(s){
    const rows=csvRows(s.replace(/^\uFEFF/,''));if(rows.length<2)throw Error('CSV 자료 없음');const detailed=precision.csv(rows);if(detailed)return detailed;const names=rows.shift().map(x=>x.trim().toLowerCase());
    const idx=(...keys)=>names.findIndex(x=>keys.includes(x));
    const lat=idx('latitude','lat','osd.latitude','latitude_deg','latitude (degrees)','osd.latitude [degrees]'),lon=idx('longitude','lon','lng','osd.longitude','longitude_deg','longitude (degrees)','osd.longitude [degrees]');
    const speed=idx('speed_mps','horizontal_speed_mps','speed (m/s)','osd.hspeed [m/s]','osd.hspeed (m/s)'),height=idx('relative_altitude_m','height_m','osd.height [m]','osd.height (m)'),time=idx('timestamp','time_iso','datetime','date_time','utc_time');
    if(lat<0||lon<0)throw Error('CSV 위도/경도 열을 확인할 수 없습니다.');
    let route=[],speeds=[],heights=[],times=[],invalid=0;for(const r of rows){const p=[safeNum(r[lat]),safeNum(r[lon])];if(coord(p))route.push(p);else invalid++;const a=safeNum(r[speed]),h=safeNum(r[height]);if(a!==null&&a>=0)speeds.push(a);if(h!==null)heights.push(h);const t=r[time];if(t&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(t)&&Number.isFinite(Date.parse(t)))times.push(Date.parse(t));}
    if(!route.length)throw Error('유효 위치 없음');let metres=0;for(let i=1;i<route.length;i++)metres+=distance(route[i-1],route[i]);const start=times.length?Math.min(...times):null;
    return {kind:'CSV 위치 기록',time:start===null?null:new Date(start).toISOString(),date:start===null?'':new Date(start+9*3600000).toISOString().slice(0,10),point:route[0],route,duration:times.length>1?round((Math.max(...times)-start)/1000):null,distance:invalid?null:round(metres),maxSpeed:speeds.length?round(Math.max(...speeds)):null,maxAlt:heights.length?round(Math.max(...heights)):null,headerPhotoCount:null,note:invalid?`좌표 누락 ${invalid}행 · 연결선은 참고용, 거리 미산정`:'CSV 좌표 기록 · 명시 단위의 항목만 분석'};
  }
  async function unzipWPML(buffer){
    const v=new DataView(buffer),b=new Uint8Array(buffer);let end=-1;for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===b.length){end=i;break;}
    if(end<0)throw Error('KMZ ZIP 구조 확인 실패');const total=v.getUint16(end+10,true);let p=v.getUint32(end+16,true);if(total>10000)throw Error('KMZ 항목 초과');
    for(let i=0;i<total;i++){if(p+46>b.length||v.getUint32(p,true)!==0x02014b50)throw Error('KMZ 디렉터리 오류');const method=v.getUint16(p+10,true),compressed=v.getUint32(p+20,true),size=v.getUint32(p+24,true),nameLen=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),off=v.getUint32(p+42,true),name=decoder.decode(b.subarray(p+46,p+46+nameLen));p+=46+nameLen+extra+comment;
      if(!/(?:^|\/)waylines\.wpml$/i.test(name))continue;if(size>8*1024*1024||off+30>b.length||v.getUint32(off,true)!==0x04034b50)throw Error('WPML 크기 또는 구조 오류');const a=off+30+v.getUint16(off+26,true)+v.getUint16(off+28,true);if(a+compressed>b.length)throw Error('WPML 길이 오류');const bytes=b.slice(a,a+compressed);let out;if(method===0)out=bytes;else if(method===8){const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let chunks=[],sum=0;while(true){const r=await reader.read();if(r.done)break;sum+=r.value.length;if(sum>size||sum>8*1024*1024){await reader.cancel();throw Error('WPML 압축 크기 오류');}chunks.push(r.value);}out=new Uint8Array(sum);let j=0;for(const c of chunks){out.set(c,j);j+=c.length;}}else throw Error('KMZ 압축 방식 미지원');if(out.length!==size)throw Error('WPML 길이 불일치');return decoder.decode(out);
    }throw Error('DJI waylines.wpml 없음');
  }
  function planXML(xml){
    if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('지원하지 않는 XML 선언');const doc=new DOMParser().parseFromString(xml,'application/xml');if(doc.querySelector('parsererror'))throw Error('WPML XML 오류');const nodes=(el,n)=>Array.from(el.getElementsByTagNameNS('*',n)),one=(el,n)=>nodes(el,n)[0]?.textContent.trim()||'';let route=[],photos=[],speeds=[],heights=[],uncertain=false,segments=[],points=[],heightModes=new Set();
    for(const folder of nodes(doc,'Folder')){const placemarks=Array.from(folder.children).filter(x=>x.localName==='Placemark');if(!placemarks.length)continue;const mode=one(folder,'executeHeightMode')||one(doc,'executeHeightMode');if(mode)heightModes.add(mode);const section=[];for(const pm of placemarks){const p=one(pm,'coordinates').split(',').map(Number),point=[p[1],p[0]];if(!coord(point))continue;route.push(point);section.push(point);const sp=safeNum(one(pm,'waypointSpeed')),h=safeNum(one(pm,'executeHeight'));if(sp!==null)speeds.push(sp);if(h!==null)heights.push(h);let isPhoto=false;for(const ag of nodes(pm,'actionGroup')){const trigger=one(ag,'actionTriggerType');for(const a of nodes(ag,'actionActuatorFunc')){const act=a.textContent.trim();if(act==='takePhoto'){if(trigger==='reachPoint'&&one(ag,'actionGroupStartIndex')===one(ag,'actionGroupEndIndex')){photos.push(point);isPhoto=true;}else uncertain=true;}else if(/photograph|interval|start.*photo/i.test(act))uncertain=true;}}points.push({point,index:route.length,height:h,speed:sp,photo:isPhoto,pitch:safeNum(one(pm,'waypointGimbalPitchAngle'))});}if(section.length)segments.push(section);}
    if(!route.length)throw Error('경로 좌표 없음');if(route.length>MAX_POINTS)throw Error('경로점 수 초과');return {kind:'DJI KMZ 계획',point:route[0],route,segments,points,heightMode:heightModes.size===1?[...heightModes][0]:null,photoPoints:photos,plannedPhotos:uncertain?null:photos.length,waypoints:route.length,plannedSpeedMin:speeds.length?Math.min(...speeds):null,plannedSpeedMax:speeds.length?Math.max(...speeds):null,plannedHeightMin:heights.length?Math.min(...heights):null,plannedHeightMax:heights.length?Math.max(...heights):null, note:uncertain?'인터벌/구간 촬영 포함 · 총 계획장수 미확정':'명시적 지점 촬영 명령 집계 · 계획이지 실제 비행 아님'};
  }
  async function fileRecord(file,convert){
    const ext=file.name.split('.').pop().toLowerCase();if(file.size>MAX)throw Error('파일 64MB 초과');let result;
    if(ext==='txt'){if(convert){const converted=await convert(file);result=typeof converted==='string'?csv(converted):converted;if(result?.kind!=='DJI 상세 비행'||!result.samples?.length)throw Error('변환 결과 상세 데이터 없음');}else result=header(await file.slice(0,65536).arrayBuffer(),file.size);}
    else if(ext==='csv')result=csv(await file.text());
    else if(ext==='kmz')result=planXML(await unzipWPML(await file.arrayBuffer()));
    else if(ext==='json'||ext==='geojson'){const j=JSON.parse(await file.text());if(/^TSD-forest-field-v[12]$/.test(j.schema||''))return {bundle:j};result=precision.json(j)||precision.geojson(j);if(!result)throw Error('지원하지 않는 JSON 구조');}
    else throw Error('TXT, CSV, JSON, GeoJSON, KMZ만 지원');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
    return {...result,id:hash,name:file.name.slice(0,200),bytes:file.size};
  }
  function validRecord(r){return r&&/^[a-f0-9]{64}$/.test(r.id)&&typeof r.name==='string'&&['DJI v14 헤더','CSV 위치 기록','DJI KMZ 계획','DJI 상세 비행','GeoJSON 경로'].includes(r.kind)&&Array.isArray(r.route)&&r.route.length<=MAX_POINTS&&r.route.every(coord)&&(r.point===null||coord(r.point))&&(!r.samples||(Array.isArray(r.samples)&&r.samples.length<=MAX_POINTS&&r.samples.every(a=>Array.isArray(a)&&a.length===13&&coord(a.slice(1,3)))))&&(!r.points||(Array.isArray(r.points)&&r.points.length<=MAX_POINTS&&r.points.every(p=>p&&coord(p.point))))&&(!r.photoPoints||(Array.isArray(r.photoPoints)&&r.photoPoints.length<=MAX_POINTS&&r.photoPoints.every(coord)));}
  function openDB(win){return new Promise((ok,no)=>{if(!win.indexedDB)return no(Error('IndexedDB 미지원'));const r=win.indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('저장소 열림 지연'));});}
  function dbGet(db,key='records'){return new Promise((ok,no)=>{const r=db.transaction('state','readonly').objectStore('state').get(key);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});}
  function dbPut(db,value){return new Promise((ok,no)=>{const t=db.transaction('state','readwrite');const st=t.objectStore('state');const {photoRecords,surveyOpticsInput,...base}=value;st.put(base,'records');st.put(photoRecords,'photoEvidence-v1');st.put(surveyOpticsInput,'surveyOptics-v1');t.oncomplete=()=>ok(true);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error);});}
  function mergeRecord(next,r){
    if(!validRecord(r))throw Error('기록 구조 검증 실패');
    if(r.kind==='DJI KMZ 계획'){
      const old=[...next.values()].find(x=>x.kind===r.kind&&x.route.length===r.route.length&&x.photoPoints?.length===r.photoPoints?.length&&x.route.every((p,i)=>p[0]===r.route[i][0]&&p[1]===r.route[i][1])&&x.photoPoints?.every((p,i)=>p[0]===r.photoPoints[i][0]&&p[1]===r.photoPoints[i][1]));
      if(old&&old.id!==r.id){
        if(old.points?.length&&!r.points?.length)return old;
        if(old.points?.length&&r.points?.length&&old.points.some((p,i)=>p.height!==r.points[i]?.height||p.speed!==r.points[i]?.speed||(Number.isFinite(p.pitch)&&Number.isFinite(r.points[i]?.pitch)&&p.pitch!==r.points[i].pitch))){}else next.delete(old.id);
      }
    }else{
      const equivalent=[...next.values()].filter(x=>precision.sameFlight(x,r));
      if(equivalent.length===1){const old=equivalent[0];const rank=x=>x.samples?.length?3:x.route?.length?2:1;if(rank(old)>rank(r))return old; if(rank(old)===rank(r)&&old.samples?.length===r.samples?.length)return old;next.delete(old.id);}
    }
    next.set(r.id,r);return r;
  }
  function matches(r,photos){if(!r.date||!r.point)return [];return photos.filter(p=>p.date===r.date&&Array.isArray(p.outline)&&p.outline.some(x=>coord(x)&&distance(r.point,x)<=2000));}
  async function install(win,map,L){
    if(map.__tsdForestFlight)return;map.__tsdForestFlight=true;const handoff=photoFolder.forMap(map);const d=win.document,layer=L.layerGroup().addTo(map),pane='tsdForestFlightPane';(map.getPane(pane)||map.createPane(pane)).style.zIndex='624';const renderer=L.svg({pane});
    let records=[],importedPhotos=[],photoRecords=[],surveyDesign=null,imageDimensions={},busy=false,db=null,storageFault=false;try{records=JSON.parse(win.localStorage.getItem(KEY)||'[]').filter(validRecord).map(TSDForestField15.normalizeStored);}catch{}try{db=await openDB(win);const saved=await dbGet(db);if(saved){records=(saved.records||[]).filter(validRecord).map(TSDForestField15.normalizeStored);importedPhotos=saved.importedPhotos||[];photoRecords=((await dbGet(db,'photoEvidence-v1'))||saved.photoRecords||[]).filter(photoMatch.validRecord).slice(0,photoMatch.MAX_PHOTOS);}const optics=(await dbGet(db,'surveyOptics-v1'));if(optics){surveyDesign=surveyOptics.validDesign(optics.design)?optics.design:null;imageDimensions=surveyOptics.validSizes(optics.imageDimensions);}}catch{storageFault=true;}
    const make=(tag,text)=>{const el=d.createElement(tag);if(text)el.textContent=text;return el;};const panel=make('div');panel.className='tsd-forest-analysis-panel';panel.style.cssText='background:#fff;border:1px solid #91a4b4;border-radius:6px;box-shadow:0 1px 6px #0003;padding:8px;box-sizing:border-box;width:355px;max-width:82vw;max-height:77vh;overflow:auto;color:#172844;font:12px/1.4 system-ui,sans-serif';
    const details=make('details'),heading=make('summary','비행·촬영 분석');heading.style.cssText='cursor:pointer;font-weight:700;font-size:14px';heading.title='DJI TXT·CSV·JSON·GeoJSON·KMZ 및 산림예찰 분석기록을 PC에서 분석합니다. 원본 파일은 서버에 전송하지 않으며, 인증 후 추출 기록만 비공개 동기화합니다.';details.append(heading);panel.append(details);
    const input=make('input');input.type='file';input.multiple=true;input.accept='.txt,.csv,.kmz,.json,.geojson';input.hidden=true;const toolbar=make('div');toolbar.style.cssText='display:flex;gap:5px;margin:8px 0;flex-wrap:wrap';
    const button=t=>{const b=make('button',t);b.type='button';b.style.cssText='background:#eef4fa;border:1px solid #cbd7e4;color:#173c66;border-radius:5px;cursor:pointer;padding:7px;font:600 12px system-ui,sans-serif';return b;};
    const select=button('파일 선택 · 자동 분석'),exp=button('분석 저장'),help=button('?');help.title='TXT는 웹 내장 분석기로 자동 해석합니다. DJI 암호화 로그는 허용된 사용자 연결이 필요하며 실패 시 상세 분석 완료로 표시하지 않습니다. CSV/JSON은 상세 데이터, GeoJSON은 경로, KMZ는 계획입니다. GPS 기록의 명령 추종을 계산하며 실측 AGL·사진 장수를 확정하지 않습니다.';help.setAttribute('aria-label','분석 도움말');help.onclick=()=>win.alert(help.title);toolbar.append(select,exp,help);details.append(input,toolbar);
    const photoHint=make('div','사진은 왼쪽 사진 폴더 선택에서 자동 연동됩니다.');photoHint.style.cssText='font-size:11px;color:#526174';details.append(photoHint);
    const autoTxt={checked:true};
    async function convertLocal(file){if(!win.TSDForestWebTXT)throw Error('웹 TXT 분석 모듈 없음');return win.TSDForestWebTXT.convert(file);}


    const counts=make('div'),status=make('div');status.setAttribute('role','status');status.style.cssText='color:#8a541d;overflow-wrap:anywhere;margin:5px 0';const list=make('div');list.style.cssText='max-height:230px;overflow:auto;display:grid;gap:6px';details.append(counts,status,list);const legend=make('div','● 사진 GPS 위치  ━ 실제 비행 경로  H 이륙점(로그 추정)');legend.style.cssText='color:#356185;font-size:11px;margin-top:5px';details.append(legend);const planToggle=make('input');planToggle.type='checkbox';const planLabel=make('label',' 계획 경로 표시');planLabel.prepend(planToggle);details.append(planLabel);planToggle.onchange=()=>render();
    const comparison=make('details'),compareTitle=make('summary','계획·실제 비교');compareTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';comparison.append(compareTitle);details.insertBefore(comparison,list);const pickers={};for(const [key,label] of [['plan','임무 계획'],['flight','비행 기록'],['photo','사진 외곽']]){const row=make('label',label),s=make('select');row.style.cssText='display:grid;grid-template-columns:65px minmax(0,1fr);align-items:center;gap:5px;margin-bottom:4px';s.style.cssText='min-width:0;width:100%;border:1px solid #cbd7e4;padding:4px;border-radius:4px;font:12px system-ui';s.setAttribute('aria-label',label);row.append(s);comparison.append(row);pickers[key]=s;s.onchange=()=>compare();}const compareOut=make('div');compareOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:5px;line-height:1.5';comparison.append(compareOut);
    const allSummary=make('div');allSummary.style.cssText='overflow-x:auto;margin-top:5px';comparison.append(allSummary);
    const joint=make('details'),jointTitle=make('summary','동일 임무 비행 통합');jointTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';joint.append(jointTitle);
    const jointList=make('div');jointList.style.cssText='max-height:120px;overflow:auto';const jointOut=make('div');jointOut.style.cssText='white-space:pre-line;background:#f2f6fb;padding:5px';joint.append(jointList,jointOut);comparison.append(joint);
    const jointIds=new Set();
    function jointRender(){
      const p=records.find(r=>r.id===pickers.plan.value),flights=records.filter(r=>r.samples?.length);jointList.replaceChildren();
      for(const f of flights){const c=make('input');c.type='checkbox';c.checked=jointIds.has(f.id);const l=make('label',f.name);l.style.display='block';l.prepend(c);jointList.append(l);c.onchange=()=>{c.checked?jointIds.add(f.id):jointIds.delete(f.id);jointRender();};}
      if(!p||!jointIds.size){jointOut.textContent='계획과 실제 비행 기록을 선택하세요.';return;}
      const v=TSDForestField15.combined(p,flights.filter(f=>jointIds.has(f.id)),photoRecords,precision,photoMatch,zone.value);
      jointOut.textContent=v?['비행 '+v.flights+'건 · 총 거리 '+fmt(v.distance,'m',1)+' · 총 시간 '+fmt(v.duration,'초',1),'계획 촬영점 '+v.planned+' · 실제 경로 5m 내 '+v.near+'점','제공 JPEG 일대일 대응 '+v.jpeg+'점 · 미확인 '+v.unconfirmed.length+'점','미대응 경로점: '+(v.unreached.join(', ')||'없음'),'로그 촬영 신호 '+v.signals+'회 · 수평 '+v.angles.log.horizontal+'회 (사진 수 아님)','JPEG XMP 수평 '+v.angles.jpeg.horizontal+'장 · 각도 미기록 '+v.angles.jpeg.unknown+'장'].join('\n'):'비교 자료 부족';
    }
    joint.addEventListener('toggle',()=>{if(joint.open)jointRender();});
    let photoFlightMatch={assigned:new Map(),unassigned:[]};
    function renderFlightTable(flights){
      allSummary.replaceChildren();
      if(!flights.length)return;
      const table=make('table');table.style.cssText='width:100%;border-collapse:collapse;font:11px system-ui,sans-serif;white-space:nowrap;text-align:right';
      function tr(values,heading=false,col){
        const row=make('tr');
        values.forEach((v,i)=>{const cell=make(heading?'th':'td',String(v));cell.style.cssText='border-bottom:1px solid #dbe4ed;padding:4px 3px;'+(i===0?'text-align:left;':'')+(i===0&&col?'color:'+col+';font-weight:700;':'')+(heading?'background:#eaf1f8;color:#173c66;':'');row.append(cell);});
        table.append(row);
      }
      tr(['비행','시간(분)','거리(km)','평균(m/s)','배터리(%p)','사진¹'],true);
      flights.forEach((f,i)=>tr([i+1,fmt(Number.isFinite(f.duration)?f.duration/60:null,'',1),fmt(Number.isFinite(f.distance)?f.distance/1000:null,'',2),fmt(f.stats?.meanSpeed,'',1),fmt(f.stats?.batteryUsed,'',0),f.samples?.length?(photoFlightMatch.assigned.get(f.id)||[]).length:'—'],false,recordColor(f)));
      const note=make('div','¹ GPS와 촬영시각이 한 비행에 대응된 JPEG 수 · 미대응 '+photoFlightMatch.unassigned.length+'장 (2초·25m 이내 후보).');note.style.cssText='font-size:11px;color:#526174;margin-top:4px';
      allSummary.append(table,note);const angles=TSDForestField15.angleSummary([...photoFlightMatch.assigned.values()].flat(),flights.flatMap(TSDForestField15.signals));const a=make('div', 'JPEG XMP 각도: 수직 '+angles.jpeg.down+' · 수평 '+angles.jpeg.horizontal+' · 기타 '+angles.jpeg.other+' · 미기록 '+angles.jpeg.unknown+' / 로그 신호: 수직 '+angles.log.down+' · 수평 '+angles.log.horizontal+' · 기타 '+angles.log.other+' · 미기록 '+angles.log.unknown);a.style.cssText='font-size:11px;color:#526174;margin-top:4px';allSummary.append(a);
    }
    // Rev14 display-only adapter. Detached numeric arrays, no data/storage/analysis mutation.
    Object.defineProperty(map,'__tsdForestReadOnly14',{value:()=>records.filter(r=>r.kind!=='DJI KMZ 계획'||planToggle.checked).map(r=>({id:r.id,kind:r.kind,color:recordColor(r),samples:Array.isArray(r.samples)?r.samples.map(s=>[s[0],s[1],s[2],s[3],s[8]]):[]})),configurable:true});
    function recordColor(r){const plans=records.filter(x=>x.kind==='DJI KMZ 계획'),flights=records.filter(x=>x.kind!=='DJI KMZ 계획');if(r.kind==='DJI KMZ 계획')return flightSummary.color(plans.indexOf(r));const plan=r.samples?.length&&choice(r).plan;return flightSummary.color(plan?plans.indexOf(plan):plans.length+flights.indexOf(r));}

    const photoBox=make('details'),photoHeading=make('summary','사진 원본 · 촬영점 대조');photoHeading.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';photoBox.append(photoHeading);
    const zoneRow=make('label','시간대 없는 EXIF '),zone=make('select');
    for(const [val,label] of [['+09:00','한국 +09:00'],['+00:00','UTC +00:00'],['','지정하지 않음']]){const o=make('option',label);o.value=val;zone.append(o);}zone.value='+09:00';zone.setAttribute('aria-label','EXIF 촬영 시간대');zoneRow.append(zone);
    const showPoints=make('input');showPoints.type='checkbox';showPoints.checked=false;
    const pointLabel=make('label',' 지도에 대조 결과 표시');pointLabel.prepend(showPoints);
    const evidenceOut=make('div');evidenceOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5';
    const clearPhotos=button('사진 대조 기록 삭제');clearPhotos.onclick=async()=>{if(busy||!win.confirm('사진 원본에서 추출한 대조 기록만 삭제할까요? 비공개 동기화한 기기에도 반영되며 원본 사진·외곽·비행 기록은 유지합니다.'))return;busy=true;try{multiSourceChanged();const removed=photoRecords;photoRecords=[];imageDimensions={};resetOptics();complete.checked=false;const saved=await persist(records);if(saved)privateSync.marks([...removed.map(p=>['photo',p.id,true]),['optics','main',false]]);render();if(!saved)status.textContent='사진 대조 기록 저장 실패';}finally{busy=false;handoff.resume();}};
    const complete=make('input');complete.type='checkbox';complete.checked=false;complete.setAttribute('aria-label','선택 임무의 전체 사진 원본 확인');
    const completeLabel=make('label',' 선택 임무의 전체 원본 등록 확인');completeLabel.prepend(complete);completeLabel.style.display='block';
    const auditOut=make('div');auditOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5';
    const auditRows=make('div');auditRows.style.cssText='max-height:190px;overflow:auto;border:1px solid #dce6ef;border-radius:4px';
    const filter=make('select');filter.setAttribute('aria-label','촬영점 결과 필터');for(const [v,t] of [['review','검토 대상'],['all','전체 촬영점'],['missing','누락 검토 후보'],['duplicate','동일점 복수 사진'],['ambiguous','대응 모호'],['route','로그 통과 미확인'],['matched','사진 대응']]){const o=make('option',t);o.value=v;filter.append(o);}filter.value='review';
    const auditBox=make('details'),auditTitle=make('summary','촬영점별 검토 결과');auditTitle.style.cssText='font-weight:700;cursor:pointer;padding:5px 0';auditBox.append(auditTitle,auditOut,filter,auditRows);auditBox.open=true;
    photoBox.append(zoneRow,pointLabel,evidenceOut,completeLabel,auditBox,clearPhotos);comparison.append(photoBox);
    const opticsBox=make('details'),opticsTitle=make('summary','GSD · 촬영범위 · 중첩률 검토');opticsTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';
    const designInput=make('input');designInput.type='file';designInput.accept='application/json';designInput.hidden=true;designInput.setAttribute('aria-label','설계 제원 JSON');
    const designButton=button('설계 제원 JSON 선택'),designClear=button('설계 제원 해제'),designStatus=make('div'),opticsOut=make('div');
    designStatus.style.cssText='overflow-wrap:anywhere;color:#465d76';opticsOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5';
    const camera=make('input'),alignment=make('input');camera.type=alignment.type='checkbox';camera.checked=alignment.checked=false;camera.setAttribute('aria-label','동일 카메라 렌즈 및 해상도 확인');alignment.setAttribute('aria-label','촬영축 정렬 확인');
    const cameraLabel=make('label',' 실제 동일 렌즈·해상도 확인'),alignmentLabel=make('label',' 실제 촬영축 정렬 확인');cameraLabel.prepend(camera);alignmentLabel.prepend(alignment);cameraLabel.style.display=alignmentLabel.style.display='block';
    opticsBox.append(opticsTitle,designInput,designButton,designClear,designStatus,cameraLabel,alignmentLabel,opticsOut);comparison.append(opticsBox);
    let opticsKey='';
    function resetOptics(){camera.checked=alignment.checked=false;resetReviewSelection();}
    camera.onchange=alignment.onchange=()=>compare();
    designButton.onclick=()=>{if(!busy)designInput.click();};
    designInput.onchange=async()=>{if(busy||!designInput.files?.length)return;busy=true;try{const file=designInput.files[0];if(file.size>MAX)throw Error('설계 파일 64MB 초과');const next=surveyOptics.readDesign(JSON.parse(await file.text()));if(!surveyOptics.validDesign(next))throw Error('설계 제원 검증 실패');multiSourceChanged();surveyDesign=next;privateSync.mark('optics','main');resetOptics();const saved=await persist(records);compare();status.textContent='설계 파일 대조 등록'+(saved?'':' · 로컬 저장 실패');}catch(e){status.textContent=e.message;}finally{busy=false;designInput.value='';handoff.resume();}};
    designClear.onclick=async()=>{if(busy||!win.confirm('분석용 설계 제원만 해제할까요?'))return;busy=true;try{multiSourceChanged();surveyDesign=null;privateSync.mark('optics','main');resetOptics();const saved=await persist(records);compare();if(!saved)status.textContent='설계 제원 저장 실패';}finally{busy=false;handoff.resume();}};
    function opticsReport(p,f,e){const k=[p?.id,f?.id,zone.value].join('|');if(k!==opticsKey){resetOptics();opticsKey=k;}const o=surveyOptics.analyze(p,f,e,surveyDesign,{cameraConfirmed:camera.checked,alignmentConfirmed:alignment.checked,imageDimensions});designStatus.textContent=surveyDesign?surveyDesign.kind+' · '+surveyDesign.groups.length+'개 설계 경로':'매핑 프로젝트 또는 계산 제원 JSON 필요';const rows=[o.status];if(o.nominal){rows.push('계획 명목 GSD X/Y '+fmt(o.nominal.gsdXcm,'')+' / '+fmt(o.nominal.gsdYcm,'cm/px'),'명목 촬영폭 × 길이 '+fmt(o.nominal.widthM,'m')+' × '+fmt(o.nominal.lengthM,'m'),'계획 지점 GSD X 중앙값 '+fmt(o.plannedGsd?.median,'cm/px'),'원본·로그 기반 추정 GSD X '+fmt(o.actualGsd?.median,'cm/px')+' (근거 충족 '+(o.actualGsd?.count||0)+'점)',o.homeReference);for(const [axis,label] of [['front','종중첩'],['side','횡중첩']]){const a=o.overlap[axis];rows.push(label+' 목표 '+fmt(a.targetPct,'%')+' · 계획 추정 중앙 '+fmt(a.planned?.median,'%')+' · 실제 추정 중앙 '+fmt(a.estimated?.median,'%')+' ('+(a.estimated?.count||0)+'쌍)');}rows.push(o.note);}opticsOut.textContent=rows.join(String.fromCharCode(10));return o;}

    const coverageBox=make('details'),coverageTitle=make('summary','촬영범위 · 취약구간 검토');coverageTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';
    const coverageRow=make('label','지도 표시 '),coverageMode=make('select');coverageMode.setAttribute('aria-label','촬영범위 지도 표시');for(const [v,t] of [['off','숨김'],['compare','계획·추정 범위 비교'],['plan','계획 범위'],['actual','제공 사진 추정 범위'],['review','미확인·단일피복 구간']]){const op=make('option',t);op.value=v;coverageMode.append(op);}coverageMode.value='off';coverageRow.append(coverageMode);
    const coverageOut=make('div'),coverageLegend=make('div');coverageOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5';coverageLegend.style.cssText='font-size:11px;color:#45607b;line-height:1.5;padding:4px 0;white-space:pre-line';
    coverageBox.append(coverageTitle,coverageRow,coverageLegend,coverageOut);comparison.append(coverageBox);
    const photoLayer=L.layerGroup().addTo(map),photoPane='tsdForestPhotoEvidence';const paneNode=map.getPane(photoPane)||map.createPane(photoPane);paneNode.style.zIndex='626';paneNode.style.pointerEvents='none';const photoRenderer=L.svg({pane:photoPane});
    const coverageLayer=L.layerGroup().addTo(map),coveragePane='tsdForestSurveyCoverage',coveragePaneNode=map.getPane(coveragePane)||map.createPane(coveragePane);coveragePaneNode.style.zIndex='621';coveragePaneNode.style.pointerEvents='none';const coverageRenderer=L.svg({pane:coveragePane});
    let lastCoverage=null;
    const coverageColors={planned:'#2775cf',common:'#15935b',single:'#e59116',unverified:'#d35a32',outside:'#9155bf'};
    function drawCoverage(o){
      coverageLayer.clearLayers();const mode=coverageMode.value;coverageLegend.textContent='';
      if(mode==='off')return;
      if(!o?.areas){coverageLegend.textContent='표시할 범위 제원 없음';return;}
      if(o.regionsOmitted){coverageLegend.textContent='지도 표시 한도 초과 · 전체 면적 수치는 유지';return;}
      const hasActual=o.counts.estimated>0;
      if((mode==='actual'||mode==='review')&&!hasActual){coverageLegend.textContent='제공 사진 추정 범위 없음 · 미촬영 확정 아님';return;}
      const groups=new Map();
      for(const r of o.regions){
        let c=r.category;
        if(mode==='plan'){if(c==='outside')continue;c='planned';}
        if(mode==='actual'){if(c==='unverified'||c==='planned')continue;if(c==='single')c='common';}
        if(mode==='review'&&!['unverified','single'].includes(c))continue;
        if(!groups.has(c))groups.set(c,[]);groups.get(c).push(r.polygon);
      }
      const labels={planned:'파랑: 계획',common:'녹색: 제공 사진 기반 추정',single:'주황: 계획 중복피복 중 단일 추정',unverified:'주홍: 계획 중 추정 미대응(미확인)',outside:'보라: 계획 피복 밖 추정'};
      try{for(const [c,polygons] of groups)coverageLayer.addLayer(L.polygon(polygons,{pane:coveragePane,renderer:coverageRenderer,stroke:false,fill:true,fillColor:coverageColors[c],fillOpacity:.28,interactive:false,bubblingMouseEvents:false}));coverageLegend.textContent=[...groups.keys()].map(k=>labels[k]).join(' / ')||'선택한 종류의 범위 없음';}
      catch(e){coverageLayer.clearLayers();coverageLegend.textContent='범위 지도 표시 실패 · 면적 수치 및 기존 지도 유지';}
    }
    coverageMode.onchange=()=>drawCoverage(lastCoverage);
    function coverageReport(o){
      let a;try{a=surveyCoverage.analyze(o,{alignmentConfirmed:alignment.checked});}catch(e){a={version:1,status:'촬영범위 계산 오류 · 기존 분석 유지',areas:null,regions:[],counts:{planned:0,estimated:0}};}
      lastCoverage=a;drawCoverage(a);
      const rows=[a.status],m=a.areas,ha=v=>fmt(Number.isFinite(v)?v/10000:null,'ha',4);
      if(m){rows.push('계획 사진 합집합 '+ha(m.plannedM2)+' · 2장 이상 피복 '+ha(m.plannedMultiM2), '근거 충족 '+a.counts.estimated+'/'+a.counts.planned+'개 촬영점 · 계획 DEM '+a.planBasis.demPoints+'점 / 명목 AGL '+a.planBasis.nominalPoints+'점');
       if(a.counts.estimated){rows.push('제공 사진 추정 합집합 '+ha(m.evidenceM2),'계획 내 추정 '+ha(m.commonM2)+' ('+fmt(m.commonPct,'%',2)+')','계획 중 추정 미대응 '+ha(m.planOnlyM2)+' (미확인)','계획 밖 추정 '+ha(m.evidenceOutsideM2),'계획 2장 이상 → 단일 추정 '+ha(m.singleWherePlannedMultiM2),'중복 피복 감소 '+ha(m.reducedDepthM2)+' (미대응 제외)');}
       else rows.push('실제 범위·계획 대비 면적 미확인');
       const target=o?.overlap;if(target&&o?.pairRows?.length)rows.push('종/횡 축별 목표 미달 쌍(계획) '+(target.front?.plannedBelow??0)+' / '+(target.side?.plannedBelow??0), '종/횡 축별 목표 미달 쌍(추정) '+(target.front?.estimated?.count?(target.front.estimatedBelow??0):'미확인')+' / '+(target.side?.estimated?.count?(target.side.estimatedBelow??0):'미확인'));
       rows.push(a.note);if(a.regionsOmitted)rows.push('범위 도형 한도 초과 · 면적 합산값은 유지');
      }coverageOut.textContent=rows.join(String.fromCharCode(10));return a;
    }
    const reviewBox=make('details'),reviewTitle=make('summary','재촬영 검토 · 후보 선택'),reviewOut=make('div'),reviewRows=make('div');
    reviewTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';reviewOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5';reviewRows.style.cssText='max-height:230px;overflow:auto;border:1px solid #dce6ef';
    const reviewMode=make('select'),reviewFilter=make('select');reviewMode.setAttribute('aria-label','재촬영 검토 지도 표시');reviewFilter.setAttribute('aria-label','재촬영 검토 목록 필터');
    for(const [sel,options] of [[reviewMode,[['off','지도 숨김'],['selected','선택 후보 표시'],['all','전체 검토 표시']]],[reviewFilter,[['all','전체 검토'],['candidate','재촬영 검토 후보'],['evidence','근거 보완 필요'],['design','계획 제원 검토']]]]){for(const [v,t] of options){const op=make('option',t);op.value=v;sel.append(op);}sel.value=options[0][0];}
    const reviewMapStatus=make('div');reviewMapStatus.style.cssText='font-size:11px;color:#45607b';
    const reviewPrev=button('이전'),reviewNext=button('다음'),reviewPageLabel=make('span'),reviewSave=button('선택 검토 GeoJSON 저장'),reviewCount=make('div');
    reviewBox.append(reviewTitle,reviewOut,reviewMode,reviewMapStatus,reviewFilter,reviewRows,reviewPrev,reviewPageLabel,reviewNext,reviewCount,reviewSave);comparison.append(reviewBox);
    const reviewLayer=L.layerGroup().addTo(map),reviewPane='tsdForestSurveyReview',reviewPaneNode=map.getPane(reviewPane)||map.createPane(reviewPane);reviewPaneNode.style.zIndex='622';reviewPaneNode.style.pointerEvents='none';const reviewRenderer=L.svg({pane:reviewPane});
    const reviewColor={candidate:'#c34a24',evidence:'#d49626',design:'#6850ab'},reviewNames={candidate:'재촬영 검토 후보',evidence:'근거 보완 필요',design:'계획 제원 검토'};
    let lastReview=null,reviewKey='',reviewPage=0;const reviewSelected=new Set();
    function resetReviewSelection(){reviewSelected.clear();reviewPage=0;reviewKey='';}
    function reviewCountUpdate(){reviewCount.textContent='선택 '+reviewSelected.size+'개 · 검토 전용, 비행경로 아님';reviewSave.disabled=reviewSelected.size===0;}
    function drawReview(){
      reviewLayer.clearLayers();reviewMapStatus.textContent='';if(reviewMode.value==='off'||!lastReview)return;
      const active=lastReview.groups.filter(g=>reviewMode.value==='all'||reviewSelected.has(g.id)),by=new Map(),pts=new Map();
      for(const g of active){if(g.polygons?.length){if(!by.has(g.status))by.set(g.status,[]);by.get(g.status).push(...g.polygons);}for(const p of g.points){const old=pts.get(p.index),rank={candidate:3,evidence:2,design:1};if(!old||rank[g.status]>rank[old.status])pts.set(p.index,{...p,status:g.status});}}
      if(pts.size>2000){reviewMapStatus.textContent='지도 기준점 2,000점 초과 · 목록 필터 및 선택 저장 유지';return;}
      try{for(const [status,polys] of by)reviewLayer.addLayer(L.polygon(polys,{pane:reviewPane,renderer:reviewRenderer,color:reviewColor[status],weight:1,fillOpacity:.24,interactive:false,bubblingMouseEvents:false}));for(const p of pts.values())reviewLayer.addLayer(L.circleMarker(p.point,{pane:reviewPane,renderer:reviewRenderer,color:reviewColor[p.status],radius:4,weight:2,fillOpacity:.65,interactive:false,bubblingMouseEvents:false}));}catch{reviewLayer.clearLayers();reviewMapStatus.textContent='검토 영역 표시 실패 · 분석 및 저장 유지';}
    }
    function drawReviewRows(){
      reviewRows.replaceChildren();const a=(lastReview?.groups||[]).filter(g=>reviewFilter.value==='all'||g.status===reviewFilter.value),pages=Math.max(1,Math.ceil(a.length/100));reviewPage=Math.min(reviewPage,pages-1);reviewPrev.disabled=reviewPage<=0;reviewNext.disabled=reviewPage>=pages-1;reviewPageLabel.textContent=' '+(reviewPage+1)+' / '+pages+' ';
      for(const g of a.slice(reviewPage*100,(reviewPage+1)*100)){const item=make('label'),c=make('input');c.type='checkbox';c.checked=reviewSelected.has(g.id);c.setAttribute('aria-label','검토 후보 '+g.id+' 선택');c.onchange=()=>{if(c.checked)reviewSelected.add(g.id);else reviewSelected.delete(g.id);reviewCountUpdate();drawReview();};item.style.cssText='display:block;padding:5px;border-bottom:1px solid #e1e8ef';item.append(c,make('span',' '+reviewNames[g.status]+' · '+(g.kind==='area'?'영역 '+fmt(g.areaM2,'m²',2):'촬영점 묶음')+' · 기준점 '+g.points.length+'개'),make('div',g.reasons.map(k=>surveyReview.reasons[k]).join(' / ')));reviewRows.append(item);}
      if(!a.length)reviewRows.append(make('div','해당 검토 항목 없음'));reviewCountUpdate();
    }
    reviewMode.onchange=drawReview;reviewFilter.onchange=()=>{reviewPage=0;drawReviewRows();};reviewPrev.onclick=()=>{reviewPage--;drawReviewRows();};reviewNext.onclick=()=>{reviewPage++;drawReviewRows();};
    reviewSave.onclick=()=>{if(!lastReview||!reviewSelected.size)return;const blob=new Blob([JSON.stringify(surveyReview.geojson(lastReview,[...reviewSelected]),null,2)],{type:'application/geo+json'}),a=make('a');a.href=URL.createObjectURL(blob);a.download='TSD_산림예찰_재촬영검토.geojson';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);};
    function reviewReport(p,f,a,o,c){
      let v;try{v=surveyReview.analyze(p,f,a,o,c);}catch{v={version:1,planId:p?.id||null,flightId:f?.id||null,ready:false,gate:false,groups:[],gateReasons:['검토 계산 오류 · 기존 분석 유지'],note:'검토 전용'};}
      const key=JSON.stringify([v,complete.checked,camera.checked,alignment.checked,zone.value]);if(key!==reviewKey){resetReviewSelection();reviewKey=key;}lastReview=v;
      const counts=Object.keys(reviewNames).map(k=>reviewNames[k]+' '+v.groups.filter(g=>g.status===k).length+'개');
      reviewOut.textContent=[v.ready?counts.join(' / '):'계획과 상세 비행 대조 자료 필요',...(v.gateReasons||[]),v.note].join(String.fromCharCode(10));drawReviewRows();drawReview();return v;
    }
    let auditKey='',currentAudit=null;
    zone.onchange=()=>render();showPoints.onchange=complete.onchange=()=>compare();
    filter.onchange=()=>{if(currentAudit)drawAuditRows(currentAudit);};
    function drawAuditRows(a){
      auditRows.replaceChildren();
      const selected=a.rows.filter(r=>filter.value==='all'||(filter.value==='review'?r.code!=='matched':r.code===filter.value));
      if(!selected.length){auditRows.append(make('div','해당 촬영점 없음'));return;}
      for(const row of selected.slice(0,2000)){
        const item=make('div');item.style.cssText='padding:5px;border-bottom:1px solid #e4ebf2;overflow-wrap:anywhere';
        const line=make('strong','WP '+row.index+' · '+row.label);
        const detail=make('div','로그 GPS '+(row.gpsError===null?'미확인':row.gpsError.toFixed(2)+'m')+' · 카메라 '+(row.camera.signal||'자료 없음'));
        item.append(line,detail);
        if(row.photo)item.append(make('div',row.photo.name));
        if(row.candidates.length)item.append(make('div','후보: '+row.candidates.slice(0,10).map(p=>p.name).join(', ')));
        const locate=button('지도 이동');locate.onclick=()=>map.setView(row.point,18);item.append(locate);auditRows.append(item);
      }
      if(selected.length>2000)auditRows.append(make('div','2,000점 표시 · 전체 결과는 분석 저장에서 확인'));
    }
    function evidence(p,f,c){
      const e=photoMatch.match(p,f,c,photoRecords,zone.value);photoLayer.clearLayers();
      const key=[p?.id,f?.id,zone.value].join('|');if(key!==auditKey){complete.checked=false;auditKey=key;}
      const a=photoAudit.audit(p,f,c,e,{complete:complete.checked});currentAudit=a;
      const rows=['등록 JPEG '+e.loaded+'장 (원본 해시 중복 제외)',e.status];
      if(e.status.startsWith('제공 JPEG')){rows.push('사진 일대일 대응 '+e.matched.length+'/'+e.planned+'점','원본 미대응 '+e.unconfirmed.length+'점 (누락 확정 아님)','대응 모호 사진 '+e.ambiguous.length+'장 · 미대응 사진 '+e.unassigned.length+'장','선택 비행 밖 '+e.excluded.length+'장 · GPS/시간 불명 '+e.invalid.length+'장','판정 조건: 위치 5m·시각 ±5초 · 로그 GPS 비교');}
      const t=a.totals;const report=[a.status,'사진 대응 '+t.matched+'점 · 동일점 복수 사진 후보 '+t.duplicate+'점','대응 모호 '+t.ambiguous+'점 · 로그 통과 미확인 '+t.route+'점','누락 검토 후보 '+t.missing+'점 · 원본 미대응 '+t.unconfirmed+'점','대조 자료 부족 '+t.insufficient+'점','카메라 상태 신호는 실제 사진 수량 아님'];
      if(a.groups.length&&a.ready)report.push('검토 구간: '+a.groups.slice(0,8).map(g=>'WP '+g.startIndex+(g.count>1?'~'+g.endIndex:'')+' '+g.label).join(' / ')+(a.groups.length>8?' …':''));
      auditOut.textContent=report.join(String.fromCharCode(10));drawAuditRows(a);
      if(showPoints.checked&&a.ready){const color={matched:'#168650',duplicate:'#8d4bb2',ambiguous:'#7777b0',route:'#c44b36',missing:'#bd5d19',unconfirmed:'#d88811',insufficient:'#718096'};for(const row of a.rows){const mark=L.circleMarker(row.point,{pane:photoPane,renderer:photoRenderer,color:color[row.code],fillColor:color[row.code],fillOpacity:.8,radius:4,weight:1,interactive:false,bubblingMouseEvents:false});photoLayer.addLayer(mark);}}
      evidenceOut.textContent=rows.join(String.fromCharCode(10));return {...e,audit:a};
    }
    const control=L.control({position:'topright'});control.onAdd=()=>{L.DomEvent.disableClickPropagation(panel);L.DomEvent.disableScrollPropagation(panel);return panel;};control.addTo(map);
    const photos=()=>{let a=[];try{a=JSON.parse(win.localStorage.getItem(PHOTO_KEY)||'[]').filter(x=>x&&typeof x.date==='string');}catch{}return [...new Map([...importedPhotos,...a].map(x=>[x.id,x])).values()].filter(x=>!privateSync.isDeleted('outline',x.id));};
    const persist=async next=>{try{if(db)await dbPut(db,{records:next,importedPhotos,photoRecords,surveyOpticsInput:{design:surveyDesign,imageDimensions}});else throw Error('저장소 없음');storageFault=false;return true;}catch{storageFault=true;return false;}};
    let pendingFlight=null,autoNote='',cached=new Map(),autoChoices=new Map();
    const fmt=(v,unit='',n=2)=>Number.isFinite(v)?v.toFixed(n)+unit:'미확인';
    function choice(f){if(!autoChoices.has(f.id))autoChoices.set(f.id,precision.choose(records.filter(r=>r.kind==='DJI KMZ 계획'),f));return autoChoices.get(f.id);}
    function autoPlan(){const f=records.find(r=>r.id===pickers.flight.value);if(!f?.samples)return;const p=choice(f);if(p.plan){pickers.plan.value=p.plan.id;autoNote='경로 일치 자동 선택';cached.set(p.plan.id+f.id,p.result);}else{pickers.plan.value='';autoNote='일치 후보 불명확 · 직접 선택';}}
    pickers.flight.onchange=()=>{autoPlan();compare();};pickers.plan.onchange=()=>{autoNote='수동 선택';compare();};
    function compare(){multiCheckSources();const p=records.find(r=>r.id===pickers.plan.value),f=records.find(r=>r.id===pickers.flight.value),a=photos().find(r=>r.id===pickers.photo.value);const out=[],st=f?.stats;let c=null;
      if(f&&st){out.push('실제 상세 비행 '+st.count.toLocaleString()+'점', '비행시간 '+fmt(st.duration,'초',1)+' · 거리 '+fmt(st.distance,'m',1), '최고 속력 '+fmt(st.maxSpeed,'m/s')+' · 최대 ATL '+fmt(st.maxAlt,'m',1), '배터리 '+fmt(st.batteryStart,'%',0)+' → '+fmt(st.batteryEnd,'%',0)+' · 소모 '+fmt(st.batteryUsed,'%p',0), '복귀 시작 잔량 '+fmt(st.modes?.GoHome?.batteryStart,'%',0), 'GPS 위성 '+fmt(st.gpsMin,'',0)+'~'+fmt(st.gpsMax,'개',0)+' · 배터리 최대 '+fmt(st.tempMax,'℃',1), '짐벌 걸림 기록 '+(st.stuckKnown?st.stuckCount+'개 샘플':'미확인')+' · 경고 '+(st.warningsKnown===false?'미확인':st.warnings?.length||0)+'종', '촬영 상태 신호 '+(st.photoKnown?st.photoTrue+'프레임 / '+st.photoRises+'회 상승':'미확인')+' (사진 수량 아님)');
      if(st.warnings?.length)out.push(...st.warnings.slice(0,5).map(w=>'경고: '+w.message));if(st.invalidTime)out.push('시각 이상 '+st.invalidTime+'행 제외 (비행 경과시간 유지)');if(st.clockBad)out.push('경과시간 역전 '+st.clockBad+'행 · 검토 필요');}
      else if(f)out.push('거리 '+fmt(f.distance,'m',1)+' · 시간 '+fmt(f.duration,'초',1),'최고 속력 '+fmt(f.maxSpeed,'m/s')+' · 상세 로그 필요');
      if(p)out.push('계획 촬영 '+(Number.isInteger(p.plannedPhotos)?p.plannedPhotos+'장':'미확정')+' · '+(autoNote||'선택'));
      if(p&&f?.samples){const cacheKey=p.id+f.id;c=cached.get(cacheKey)||precision.compare(p,f);if(c)cached.set(cacheKey,c);if(c){out.push('촬영점 1m 이내 '+c.within1+'/'+c.photoPoints+' ('+fmt(100*c.within1/c.photoPoints,'%',1)+')', '수평 중앙값 '+fmt(c.median,'m')+' · 최대 '+fmt(c.max,'m'), '전체 경로점 1m 이내 '+c.allWithin1+'/'+c.allCount,'고도 명령 MAE '+fmt(c.altMAE,'m',3)+' / P95 '+fmt(c.altP95,'m',3)+' / 최대 '+fmt(c.altMax,'m',3),'촬영점 구간 평균속력 '+fmt(c.shootAvg,'m/s')+' · 관측 '+fmt(c.shootSeconds,'초',1),'계획 첫 점–기록 시작점 '+fmt(c.firstDistance,'m'), '5m 밖 경로점 '+c.unmatched.length+'개 · 순서 역전 '+c.reversals+'회');if(c.unmatched.length)out.push('5m 밖: '+c.unmatched.slice(0,12).map(m=>'WP '+m.index+' ('+fmt(m.d,'m')+')').join(', '));out.push('GPS 기록과 명령값 비교 · 실측 AGL/사진 수량은 별도 확인');}}
      if(a){out.push('GPS 확인 사진 '+a.count+'장 · 위치 외곽 '+fmt(Number.isFinite(a.area)?a.area/10000:null,'ha'));if(p&&Number.isInteger(p.plannedPhotos))out.push('장수 차이 '+(a.count-p.plannedPhotos)+'장 (단순 수량 비교)');if(f&&f.date&&a.date!==f.date)out.push('주의: 비행일과 사진 날짜 불일치');}
      if(joint.open)jointRender();compareOut.textContent=out.join(String.fromCharCode(10))||'파일을 선택하면 일치 임무를 찾습니다.';drawProfile(c);const photoComparison=evidence(p,f,c),surveyOpticsResult=opticsReport(p,f,photoComparison),surveyCoverageResult=coverageReport(surveyOpticsResult),surveyReviewResult=reviewReport(p,f,photoComparison.audit,surveyOpticsResult,surveyCoverageResult);return {plan:p?.id||null,flight:f?.id||null,photo:a?.id||null,summary:out,precision:c,photoComparison,surveyOptics:surveyOpticsResult,surveyCoverage:surveyCoverageResult,surveyReview:surveyReviewResult,selectedReviewIds:[...reviewSelected]};
    }
    // Rev07: Explicit comparison pairs, independent of the existing single-mission UI and storage.
    const multiBox=make('details'),multiTitle=make('summary','복수 임무 · 중복 촬영 비교');
    multiTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';
    const multiAdd=button('현재 계획·비행 조합 추가'),multiClear=button('비교 목록 초기화'),multiRun=button('복수 임무 분석'),multiSave=button('통합 결과 JSON 저장');
    const multiPairs=make('div'),multiOut=make('div'),multiSame=make('input');multiSame.type='checkbox';multiSame.checked=false;multiSame.setAttribute('aria-label','동일 예찰 대상 및 촬영조건 확인');
    const multiLabel=make('label',' 동일 예찰 대상·촬영 조건 확인');multiLabel.prepend(multiSame);multiLabel.style.display='block';
    multiOut.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5';
    multiPairs.style.cssText='max-height:160px;overflow:auto;white-space:pre-line;padding:4px 0';multiSave.disabled=true;
    multiBox.append(multiTitle,multiAdd,multiClear,multiLabel,multiPairs,multiRun,multiSave,multiOut);comparison.append(multiBox);
    // Rev09: optional local, read-only map layer. No original map layer or stored result is modified.
    const multiMapBox=make('div'),multiMapMode=make('select'),multiMapScope=make('select'),multiMapStatus=make('div');
    multiMapBox.style.cssText='display:grid;gap:4px;padding:5px 0';
    multiMapMode.setAttribute('aria-label','복수 임무 지도 표시');multiMapScope.setAttribute('aria-label','복수 임무 지도 범위');
    for(const [v,t] of [['off','숨김'],['combined','통합 추정 범위'],['plan','계획 피복'],['planOverlap','복수 임무 계획 중복'],['evidence','제공 사진 추정'],['evidenceOverlap','복수 임무 추정 중복'],['compensated','타 임무 사진 근거 보완'],['unverified','통합 추정 미대응'],['outside','계획 밖 추정']]){const op=make('option',t);op.value=v;multiMapMode.append(op);}
    for(const [label,control] of [['지도 표시',multiMapMode],['지도 범위',multiMapScope]]){const row=make('label',label);row.style.cssText='display:grid;grid-template-columns:65px minmax(0,1fr);align-items:center;gap:5px';control.style.cssText='width:100%;min-width:0;font:12px system-ui;border:1px solid #cbd7e4;border-radius:4px;padding:4px';row.append(control);multiMapBox.append(row);}
    multiMapStatus.style.cssText='color:#45607b;font:11px/1.5 system-ui;white-space:pre-line';multiMapBox.append(multiMapStatus);multiBox.append(multiMapBox);
    let multiEntries=[],multiResult=null,multiContext=null,multiMapInputs=null,multiMapModel=null,multiMapLayer=null,multiMapRenderer=null;
    const multiMapPane='tsdForestSurveyMultiMap';
    function multiMapReset(){
      if(multiMapLayer)multiMapLayer.clearLayers();
      multiMapModel=null;multiMapInputs=null;multiMapMode.value='off';multiMapMode.disabled=true;
      multiMapScope.replaceChildren();const op=make('option','전체 임무');op.value='-1';multiMapScope.append(op);multiMapScope.value='-1';multiMapScope.disabled=true;multiMapStatus.replaceChildren();
    }
    multiMapReset();
    const multiInvalidate=()=>{multiResult=null;multiContext=null;multiSave.disabled=true;multiMapReset();};
    function multiSourceChanged(){if(multiResult){multiInvalidate();multiOut.textContent='자료 변경 · 다시 분석하세요.';}}
    function multiCheckSources(){if(multiResult&&(!multiContext||[records,photoRecords,imageDimensions,surveyDesign,zone.value].some((v,i)=>v!==multiContext[i])))multiSourceChanged();}
    function multiMapPopulate(){
      multiMapMode.disabled=!surveyMultiMap;multiMapScope.disabled=!surveyMultiMap;
      multiEntries.forEach((e,i)=>{const p=records.find(r=>r.id===e.plan),op=make('option','임무 '+(i+1)+' · '+(p?.name||'계획'));op.value=String(i);multiMapScope.append(op);});
    }
    function multiMapDraw(){
      if(multiMapLayer)multiMapLayer.clearLayers();multiMapStatus.replaceChildren();
      multiCheckSources();if(!multiResult||!multiMapInputs||multiMapMode.value==='off')return;
      try{
        if(!multiMapModel)multiMapModel=surveyMultiMap.build(multiMapInputs,multiResult);
        const v=surveyMultiMap.view(multiMapModel,multiMapMode.value,Number(multiMapScope.value));
        multiMapStatus.append(make('div',v.status));
        const groups=new Map();for(const r of v.regions){if(!groups.has(r.category))groups.set(r.category,{polygons:[],area:0});const g=groups.get(r.category);g.polygons.push(r.polygon);g.area+=r.areaM2;}
        if(!groups.size)return;
        if(!multiMapLayer){const p=map.getPane(multiMapPane)||map.createPane(multiMapPane);p.style.zIndex='620';p.style.pointerEvents='none';multiMapRenderer=L.svg({pane:multiMapPane});multiMapLayer=L.layerGroup().addTo(map);}
        for(const [type,g] of groups){const color=surveyMultiMap.colors[type];multiMapLayer.addLayer(L.polygon(g.polygons,{pane:multiMapPane,renderer:multiMapRenderer,stroke:false,fill:true,fillColor:color,fillOpacity:.24,interactive:false,bubblingMouseEvents:false}));const row=make('div'),swatch=make('span','■ ');swatch.style.color=color;row.append(swatch,make('span',surveyMultiMap.names[type]+' '+fmt(g.area/10000,'ha',4)));multiMapStatus.append(row);}
        if(multiMapMode.value==='combined'&&multiMapModel.hasEvidence)multiMapStatus.append(make('div','겹치는 분류는 계획 밖·미대응·보완 순으로 우선 표시 · 각 분류별 면적은 별도 모드 확인'));
      }catch(e){if(multiMapLayer)multiMapLayer.clearLayers();multiMapStatus.textContent='지도 표시 오류 · 기존 분석 수치 유지';}
    }
    multiMapMode.onchange=multiMapScope.onchange=multiMapDraw;
    function multiList(){
      multiPairs.textContent=multiEntries.map((e,i)=>{const p=records.find(r=>r.id===e.plan),f=records.find(r=>r.id===e.flight);return (i+1)+'. '+(p?.name||'계획 없음')+' / '+(f?.name||'계획만')+' · '+(e.confirmed?'카메라·촬영축 확인':'실제 근거 보류');}).join('\n')||'비교할 임무를 추가하세요.';
    }
    multiList();
    multiAdd.onclick=()=>{
      const p=records.find(r=>r.id===pickers.plan.value),f=records.find(r=>r.id===pickers.flight.value);
      if(!p?.points?.length){multiOut.textContent='계획 임무를 먼저 선택하세요.';return;}
      if(multiEntries.some(e=>e.plan===p.id||f&&e.flight===f.id)){multiOut.textContent='계획 또는 비행기록 중복 지정은 불가능합니다.';return;}
      if(multiEntries.length>=30){multiOut.textContent='최대 30개 임무';return;}
      multiEntries.push({plan:p.id,flight:f?.samples?.length?f.id:null,confirmed:!!(f&&camera.checked&&alignment.checked),design:surveyDesign,zone:zone.value});
      multiSame.checked=false;multiInvalidate();multiList();multiOut.textContent='추가 완료 · 최종 분석 전 동일 예찰 대상 및 촬영 조건 확인';
    };
    multiClear.onclick=()=>{multiEntries=[];multiSame.checked=false;multiInvalidate();multiList();multiOut.textContent='';};
    multiSame.onchange=()=>{multiInvalidate();multiOut.textContent='조건 변경 · 다시 분석하세요.';};
    function multiCalculate(){
      if(!surveyMulti){multiOut.textContent='통합 분석 모듈 없음 · 기존 분석 유지';return null;}
      if(multiEntries.some(e=>e.design!==surveyDesign||e.zone!==zone.value)){multiOut.textContent='설계/시간대 변경 · 목록을 초기화하고 다시 선택하세요.';return null;}
      const entries=multiEntries.map(e=>{
        const p=records.find(r=>r.id===e.plan),f=records.find(r=>r.id===e.flight);
        if(!p||e.flight&&!f)return {optics:null};
        const c=f?precision.compare(p,f):null,match=f?photoMatch.match(p,f,c,photoRecords,zone.value):null;
        const o=surveyOptics.analyze(p,f,match,surveyDesign,{cameraConfirmed:e.confirmed,alignmentConfirmed:e.confirmed,imageDimensions});
        return {optics:o,matches:match?.matched||[],confirmed:e.confirmed};
      });
      multiMapInputs=entries;return surveyMulti.analyze(entries,{sameSurvey:multiSame.checked});
    }
    function multiReport(v){
      const lines=[v.status],ha=n=>fmt(Number.isFinite(n)?n/10000:null,'ha',4);
      if(v.totals){const m=v.totals;lines.push('전체 계획 합집합 '+ha(m.plannedUnionM2),'복수 임무 계획 중복 '+ha(m.plannedMultiMissionM2),'제공 사진 추정 합집합 '+ha(m.evidenceUnionM2),'복수 임무 추정 중복 '+ha(m.evidenceMultiMissionM2),'타 임무 사진 근거 보완 '+ha(m.otherMissionEvidenceM2),'모든 선택 임무에서 추정 미대응 '+ha(m.plannedUnverifiedM2));
      for(const [i,r] of v.missions.entries())lines.push('임무 '+(i+1)+' · 자체 미대응 '+ha(r.ownUnverifiedM2)+' / 타 임무 근거 '+ha(r.otherEvidenceM2)+' / 통합 미대응 '+ha(r.combinedUnverifiedM2));}
      lines.push(...v.warnings,v.note);multiOut.textContent=lines.join('\n');
    }
    multiRun.onclick=()=>{if(busy){multiOut.textContent='파일 분석 완료 후 실행하세요.';return;}multiInvalidate();try{const v=multiCalculate();if(!v)return;multiReport(v);multiResult=v.totals?v:null;multiSave.disabled=!multiResult;multiContext=[records,photoRecords,imageDimensions,surveyDesign,zone.value];if(multiResult)multiMapPopulate();}catch(e){multiOut.textContent='통합 계산 오류 · 기존 분석 유지';}};
    multiSave.onclick=()=>{if(busy){multiOut.textContent='파일 분석 완료 후 다시 확인하세요.';return;}if(!multiResult||!multiSame.checked||!multiContext||[records,photoRecords,imageDimensions,surveyDesign,zone.value].some((v,i)=>v!==multiContext[i])){multiInvalidate();multiOut.textContent='자료 변경 · 다시 분석하세요.';return;}
      let report;
      try{
        const labels=multiResult.missions.map(m=>({planId:m.planId,flightId:m.flightId,planName:records.find(r=>r.id===m.planId)?.name?.slice(0,200)||'계획 이름 미확인',flightName:m.flightId?records.find(r=>r.id===m.flightId)?.name?.slice(0,200)||null:null}));
        report=surveyArchive.create(multiResult,labels);
        if(new TextEncoder().encode(JSON.stringify(report,null,2)).length>surveyArchive.MAX_BYTES)throw Error('통합 결과 파일 크기 한도 초과');
      }catch(e){multiOut.textContent='통합 결과 저장 실패 · '+e.message;return;}
      const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),a=make('a');a.href=URL.createObjectURL(blob);a.download='TSD_산림예찰_복수임무_비교.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    };
    // Rev08: Read-only archive viewer, independent even of the active multi-mission selection.
    const archiveBox=make('details'),archiveTitle=make('summary','저장한 통합 결과 조회');
    archiveTitle.style.cssText='font-weight:700;cursor:pointer;padding:6px 0';
    const archiveInput=make('input');archiveInput.type='file';archiveInput.accept='.json';archiveInput.hidden=true;archiveInput.setAttribute('aria-label','저장한 복수 임무 결과 JSON');
    const archiveOpen=button('통합 결과 JSON 불러오기'),archiveClear=button('조회 닫기');
    const archiveStatus=make('div'),archiveOutput=make('div');
    archiveStatus.setAttribute('role','status');archiveStatus.style.cssText='color:#65758a;overflow-wrap:anywhere;margin:4px 0';
    archiveOutput.style.cssText='white-space:pre-line;background:#f2f6fb;border-radius:4px;padding:6px;line-height:1.5;overflow-wrap:anywhere';archiveOutput.hidden=true;archiveClear.disabled=true;
    archiveBox.append(archiveTitle,archiveInput,archiveOpen,archiveClear,archiveStatus,archiveOutput);multiBox.append(archiveBox);
    let archiveRequest=0;
    archiveOpen.onclick=()=>archiveInput.click();
    archiveClear.onclick=()=>{archiveRequest++;archiveInput.value='';archiveOutput.textContent='';archiveOutput.hidden=true;archiveStatus.textContent='';archiveClear.disabled=true;};
    archiveInput.onchange=async()=>{
      const file=archiveInput.files?.[0];archiveInput.value='';if(!file)return;const token=++archiveRequest;
      archiveStatus.textContent='저장 결과 확인 중';
      try{
        if(!surveyArchive)throw Error('조회 모듈 없음');
        if(file.size>surveyArchive.MAX_BYTES)throw Error('통합 결과 파일 512KB 한도 초과');
        const saved=surveyArchive.read(await file.text());if(token!==archiveRequest)return;
        const {result:v,archive:meta}=saved,m=v.totals,ha=n=>fmt(Number.isFinite(n)?n/10000:null,'ha',4);
        const lines=['저장 당시 결과 · 현재 자료로 재계산하지 않음',meta?'저장 시각 '+new Date(meta.savedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' (한국)':'이전 형식 · 저장 시각 및 임무명 미기록','임무 '+v.counts.missions+'개 · 계획 '+v.counts.planned+'점 · 제공 사진 근거 '+(v.counts.estimated===null?'미확인':v.counts.estimated+'점'),v.status,'전체 계획 합집합 '+ha(m.plannedUnionM2),'복수 임무 계획 중복 '+ha(m.plannedMultiMissionM2),'제공 사진 추정 합집합 '+ha(m.evidenceUnionM2),'복수 임무 추정 중복 '+ha(m.evidenceMultiMissionM2),'계획 내 제공 사진 추정 '+ha(m.plannedEvidenceM2),'타 임무 사진 근거 보완 '+ha(m.otherMissionEvidenceM2),'모든 선택 임무에서 추정 미대응 '+ha(m.plannedUnverifiedM2),'계획 밖 추정 '+ha(m.evidenceOutsideM2)];
        for(const [i,r] of v.missions.entries()){
          const names=meta?.missions[i];
          lines.push('','임무 '+(i+1)+(names?' · '+names.planName:''),names?(names.flightId?'비행: '+(names.flightName||'이름 미확인'):'계획만 · 비행기록 없음'):'계획 ID '+r.planId.slice(0,12),'계획 '+r.planned+'점 · 제공 근거 '+(r.estimated===null?'미확인':r.estimated+'점'),'자체 미대응 '+ha(r.ownUnverifiedM2)+' / 타 임무 근거 '+ha(r.otherEvidenceM2)+' / 통합 미대응 '+ha(r.combinedUnverifiedM2));
        }
        lines.push('',...new Set(v.warnings),v.note,'파일 형식과 합계만 확인했습니다. 원본·실제 촬영 또는 정사 유효면적을 검증하지 않습니다.');
        archiveOutput.textContent=lines.join('\n');archiveOutput.hidden=false;archiveClear.disabled=false;archiveStatus.textContent='저장 결과 조회 완료 · 현재 비교 목록 및 지도 변경 없음';
      }catch(e){if(token!==archiveRequest)return;archiveStatus.textContent='조회 실패 · '+e.message+(archiveOutput.hidden?'':' · 이전 조회 결과 유지');}
    };
    const canvas=make('canvas');canvas.width=640;canvas.height=220;canvas.style.cssText='display:none;width:100%;height:auto;background:#fff;border:1px solid #dae4ef;border-radius:4px;margin:5px 0';canvas.setAttribute('aria-label','계획 고도 및 실제 기록 고도 차트');comparison.append(canvas);
    function drawProfile(c){const a=c?.matches?.filter(x=>Number.isFinite(x.plannedHeight)&&Number.isFinite(x.actualHeight)&&x.d<=5)||[];canvas.style.display=a.length>1?'block':'none';if(a.length<2)return;const g=canvas.getContext('2d');if(!g)return;g.clearRect(0,0,640,220);const vals=a.flatMap(x=>[x.plannedHeight,x.actualHeight]),lo=Math.floor(Math.min(...vals)/10)*10,hi=Math.max(lo+10,Math.ceil(Math.max(...vals)/10)*10);const X=i=>48+i*572/(a.length-1),Y=v=>185-(v-lo)*145/(hi-lo);g.font='19px sans-serif';g.fillStyle='#34495e';g.fillText('ATL  계획(청색) · 기록(녹색)',48,23);for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,y=Y(v);g.strokeStyle='#dde4ed';g.beginPath();g.moveTo(48,y);g.lineTo(620,y);g.stroke();g.fillStyle='#4b6073';g.fillText(v.toFixed(0),3,y+5);}for(const [key,col] of [['plannedHeight','#2356a0'],['actualHeight','#1c8b61']]){g.strokeStyle=col;g.lineWidth=key==='actualHeight'?2:3;g.beginPath();a.forEach((z,i)=>i?g.lineTo(X(i),Y(z[key])):g.moveTo(X(i),Y(z[key])));g.stroke();}g.fillStyle='#4b6073';g.fillText('WP '+a[0].index,48,212);g.fillText('WP '+a.at(-1).index,540,212);}
    function updatePicks(){for(const [key,items] of [['plan',records.filter(r=>r.kind==='DJI KMZ 계획')],['flight',records.filter(r=>r.kind!=='DJI KMZ 계획')],['photo',photos()]]){const s=pickers[key],old=s.value;s.replaceChildren();const empty=make('option','선택');empty.value='';s.append(empty);for(const r of items){const o=make('option',r.name||`${r.date} · ${r.label}`);o.value=r.id;s.append(o);}if(items.some(r=>r.id===old))s.value=old;}
      const latest=records.filter(r=>r.samples?.length).sort((a,b)=>String(b.time).localeCompare(String(a.time)))[0];if(pendingFlight&&records.some(r=>r.id===pendingFlight)){pickers.flight.value=pendingFlight;pendingFlight=null;autoPlan();comparison.open=true;}else if(!pickers.flight.value&&latest){pickers.flight.value=latest.id;autoPlan();comparison.open=true;}else if(!pickers.plan.value&&pickers.flight.value)autoPlan();compare();}
    function render(){layer.clearLayers();const flightRecords=records.filter(r=>r.kind!=='DJI KMZ 계획');photoFlightMatch=flightSummary.associate(flightRecords,photoRecords,photoMatch,precision,zone.value);renderFlightTable(flightRecords);let localIds=new Set();try{localIds=new Set(JSON.parse(win.localStorage.getItem(PHOTO_KEY)||'[]').map(x=>x.id));}catch{}for(const a of importedPhotos){if(!privateSync.isDeleted('outline',a.id)&&!localIds.has(a.id)&&Array.isArray(a.outline)&&a.outline.length>=3&&a.outline.every(coord)){const poly=L.polygon(a.outline,{pane,renderer,color:'#ed0086',weight:2,fillOpacity:.12,dashArray:'5 4'});const pop=make('div');pop.append(make('strong',a.label||'불러온 사진 외곽'),make('div',a.date+' · '+a.count+'장 (위치 외곽, 실제 관측면적 아님)'));poly.bindPopup(pop);layer.addLayer(poly);}}list.replaceChildren();counts.textContent=`비행 ${records.filter(x=>x.kind!=='DJI KMZ 계획').length}건 · 계획 ${records.filter(x=>x.kind==='DJI KMZ 계획').length}건 · 사진 외곽 ${photos().length}구역`;
      for(const r of records){const planned=r.kind==='DJI KMZ 계획',col=recordColor(r),style={pane,renderer,color:col,weight:3,fillOpacity:.8,bubblingMouseEvents:false};const card=make('div');card.style.cssText='border:1px solid #d8e2ee;border-radius:5px;padding:6px;overflow-wrap:anywhere';const title=make('strong',r.name),tag=make('div',r.kind+(r.date?' · '+r.date:''));tag.style.color=col;card.append(title,tag);
        const val=(v,s)=>Number.isFinite(v)?`${v}${s}`:'미확인';let line=planned?`경로점 ${r.waypoints} · 지점 촬영 ${val(r.plannedPhotos,'장')} · 속력 ${val(r.plannedSpeedMin,'')}~${val(r.plannedSpeedMax,'m/s')}`:`거리 ${val(r.distance,'m')} · 시간 ${val(r.duration,'초')} · 최고 속력 ${val(r.maxSpeed,'m/s')} · 최고 상대고도 ${val(r.maxAlt,'m')}`;card.append(make('div',line));if(r.samples?.length){const result=choice(r);card.append(make('div',result.plan?'일치 계획: '+result.plan.name+' · 촬영점 '+result.result.within1+'/'+result.result.photoPoints:'일치 임무 자동 확정 안 됨'));}const nearby=matches(r,photos());if(nearby.length)card.append(make('div',`같은 날 인근 사진 외곽 ${nearby.length}구역 (관련 후보)`));const note=make('div',r.note);note.style.cssText='font-size:11px;color:#65758a';card.append(note);
        const row=make('div');row.style.cssText='display:flex;gap:5px;margin-top:5px';const focus=button('지도 이동'),remove=button('삭제');focus.disabled=!r.point;focus.onclick=()=>{if(r.route.length>1){const b=L.latLngBounds(r.route);if(b.isValid())map.fitBounds(b,{padding:[35,35],maxZoom:18});}else if(r.point)map.setView(r.point,17);};remove.onclick=async()=>{if(busy||!win.confirm('선택 기록을 지도에서 삭제할까요? 비공개 동기화한 기기에도 반영됩니다.'))return;busy=true;try{multiSourceChanged();const next=records.filter(x=>x.id!==r.id);const saved=await persist(next);if(saved)privateSync.mark('flight',r.id,true);records=next;cached.clear();autoChoices.clear();render();if(!saved)status.textContent='저장 실패 · 메모리 변경만 적용, 분석 저장으로 보존하세요.';}finally{busy=false;handoff.resume();}};row.append(focus,remove);if(r.samples?.length){const b=button('정밀 분석');b.onclick=()=>{pickers.flight.value=r.id;autoPlan();comparison.open=true;compare();};row.prepend(b);}card.append(row);list.append(card);
        if(!planned||planToggle.checked){for(const segment of planned?(Array.isArray(r.segments)?r.segments:[r.route]):TSDForestField15.tracks(r))if(segment.length>1)layer.addLayer(L.polyline(segment,{...style,dashArray:planned?'6 5':null,interactive:false}));const launch=planned?(r.point?{point:r.point,label:'계획 시작점'}:null):TSDForestField15.launch(r);if(launch){const marker=L.circleMarker(launch.point,{...style,radius:6,fill:true,fillColor:col});const popup=make('div');popup.append(make('strong',launch.label),make('div',r.name),make('div',line));marker.bindPopup(popup);marker.bindTooltip(launch.confirmed?'H':launch.label,{direction:'top'});layer.addLayer(marker);}}
      }
      const zoom=typeof map.getZoom==='function'?map.getZoom():16,radius=Math.max(1.5,Math.min(3.5,1.5+(zoom-12)*.4));
      const photoStyle={pane,renderer,color:'#fff',weight:.6,fillOpacity:.95,radius,interactive:false,bubblingMouseEvents:false};
      for(const f of flightRecords)for(const p of photoFlightMatch.assigned.get(f.id)||[])layer.addLayer(L.circleMarker(p.point,{...photoStyle,fillColor:recordColor(f)}));
      for(const p of photoFlightMatch.unassigned)if(coord(p.point))layer.addLayer(L.circleMarker(p.point,{...photoStyle,fillColor:'#718096'}));
      updatePicks();
    }
    select.onclick=()=>{if(!busy)input.click();};
    async function ingest(files){if(busy||!files.length)return;const beforeRecords=records,beforePhotos=photoRecords,beforeOutlines=photos(),beforeImported=importedPhotos,beforeOptics=JSON.stringify({design:surveyDesign,imageDimensions});multiSourceChanged();complete.checked=false;resetOptics();busy=true;select.disabled=true;const photoNext=new Map(photoRecords.map(p=>[p.id,p]));let duplicates=0,photosAdded=0;let next=new Map(records.map(r=>[r.id,r])),errors=[],n=0,blocked=false;try{for(const f of files){status.textContent='분석 '+(++n)+'/'+files.length;
      try{const ext=f.name.split('.').pop().toLowerCase();if(['jpg','jpeg'].includes(ext)){const p=await photoMatch.read(f,win.crypto||globalThis.crypto);if(!photoMatch.validRecord(p))throw Error('사진 메타데이터 형식 오류');if(photoNext.has(p.id)){duplicates++;if(Number.isFinite(p.cameraPitchDeg))photoNext.set(p.id,{...photoNext.get(p.id),cameraPitchDeg:p.cameraPitchDeg});}else if(photoNext.size<photoMatch.MAX_PHOTOS){photoNext.set(p.id,p);photosAdded++;}else throw Error('사진 대조 기록 한도 도달');const size=await surveyOptics.imageSize(f).catch(()=>null);if(size)imageDimensions[p.id]=size;continue;}if(ext==='txt'&&blocked)errors.push(f.name+': 추가 API 요청 중단 · 헤더만 확인');if(ext==='txt'){const existingId=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');if(next.get(existingId)?.samples?.length){duplicates++;pendingFlight=existingId;continue;}}const use=ext==='txt'&&!blocked&&autoTxt.checked;let r;try{r=await fileRecord(f,use?convertLocal:null);}catch(e){if(use){blocked=true;errors.push(f.name+': '+e.message);r=await fileRecord(f,null);}else throw e;}
      if(r.bundle){const imported=r.bundle;if(!Array.isArray(imported.records)||imported.records.length>100)throw Error('분석기록 구조 오류');for(const item of imported.records)if(validRecord(item))mergeRecord(next,TSDForestField15.normalizeStored(item));else errors.push('지원하지 않는 저장 기록 1건 제외');
        if(Array.isArray(imported.photoRecords))for(const p of imported.photoRecords){if(photoMatch.validRecord(p)&&photoNext.size<photoMatch.MAX_PHOTOS)photoNext.set(p.id,p);}
        if(imported.surveyOpticsInput){const o=imported.surveyOpticsInput;if(!surveyDesign&&surveyOptics.validDesign(o.design))surveyDesign=o.design;imageDimensions={...imageDimensions,...surveyOptics.validSizes(o.imageDimensions)};}
        if(Array.isArray(imported.photoOutlines))importedPhotos=[...new Map([...importedPhotos,...imported.photoOutlines.filter(x=>x&&typeof x.id==='string'&&typeof x.date==='string'&&Array.isArray(x.outline)&&x.outline.length<=MAX_POINTS&&x.outline.every(coord))].map(x=>[x.id,x])).values()];
      }else{let m=mergeRecord(next,r);if(m.samples?.length)pendingFlight=m.id;}
      }catch(e){errors.push(f.name+': '+e.message);}}
      records=[...next.values()];photoRecords=[...photoNext.values()];imageDimensions=surveyOptics.validSizes(Object.fromEntries(Object.entries(imageDimensions).filter(([id])=>photoNext.has(id))));if(photosAdded)photoBox.open=true;cached.clear();autoChoices.clear();const saved=await persist(records);if(saved){privateSync.noteChanges('flight',beforeRecords,records);const ids=new Set(records.map(x=>x.id));privateSync.marks(beforeRecords.filter(x=>!ids.has(x.id)).map(x=>['flight',x.id,true]));privateSync.noteChanges('photo',beforePhotos,photoRecords);privateSync.noteChanges('outline',beforeOutlines,photos());if(beforeImported!==importedPhotos)privateSync.noteChanges('outline',beforeImported,importedPhotos);if(beforeOptics!==JSON.stringify({design:surveyDesign,imageDimensions}))privateSync.mark('optics','main');privateSync.change();}render();status.textContent=(errors.length?errors.slice(0,10).join(' / ')+(errors.length>10?' 외 '+(errors.length-10)+'건':''):n+'개 파일 분석 완료')+(photosAdded||duplicates?' · JPEG '+photosAdded+'장 추가 / 중복 '+duplicates+'장 제외':'')+(saved?'':' · 저장공간 부족/미지원: 현재 메모리 결과 유지, 분석 저장 필요');
    }finally{busy=false;select.disabled=false;handoff.resume();}}
    input.onchange=async()=>{try{const files=Array.from(input.files||[]);if(files.some(f=>/\.txt$/i.test(f.name)))win.TSDForestWebTXT?.prepare();await handoff.enqueue(files);}finally{input.value='';}};
    exp.onclick=()=>{if(busy||handoff.isPending()){status.textContent='사진·로그 분석 진행 중 · 완료 후 분석 저장을 눌러 주세요.';return;}const blob=new Blob([JSON.stringify({schema:'TSD-forest-field-v2',records,photoOutlines:photos(),photoRecords,surveyOpticsInput:{design:surveyDesign,imageDimensions},comparison:compare(),analyses:records.filter(r=>r.samples?.length).map(f=>{const p=choice(f);return{flight:f.id,plan:p.plan?.id||null,precision:p.result||null,scores:p.scores,photoAudit:p.plan?photoAudit.audit(p.plan,f,p.result,photoMatch.match(p.plan,f,p.result,photoRecords,zone.value)):null};})},null,2)],{type:'application/json'}),a=make('a');a.href=URL.createObjectURL(blob);a.download='TSD_산림예찰_분석기록.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);};details.addEventListener('toggle',()=>{if(details.open)render();});render();if(storageFault)status.textContent='로컬 저장소 미지원 · 분석 저장으로 보존하세요.';handoff.subscribe(async files=>{try{await ingest(files);}catch(e){status.textContent="파일 분석 실패 · 원본은 유지됩니다. 다시 선택하세요.";throw e;}},()=>!busy);if(win.TSDForestLocal)details.open=true;
    privateSync.install(()=>({records,photoRecords,photoOutlines:photos(),surveyOpticsInput:{design:surveyDesign,imageDimensions}}),async next=>{
      if(busy||handoff.isPending()||!db||!map.__tsdPrivateOutlines?.ready())throw Error('기록 처리 중');
      if(!next.records.every(validRecord)||!next.photoRecords.every(photoMatch.validRecord)||next.photoRecords.length>photoMatch.MAX_PHOTOS||
         !Array.isArray(next.photoOutlines)||next.photoOutlines.length>2000)throw Error('공유 기록 검증 실패');
      const design=next.surveyOpticsInput?.design;
      if(design&&!surveyOptics.validDesign(design))throw Error('공유 설계 검증 실패');
      const photoIds=new Set(next.photoRecords.map(p=>p.id));const dims=surveyOptics.validSizes(Object.fromEntries(Object.entries(next.surveyOpticsInput?.imageDimensions||{}).filter(([id])=>photoIds.has(id))));
      busy=true;try{
        const nextRecords=next.records.map(TSDForestField15.normalizeStored);
        // Keep both copies until local storage confirms the entire transaction.
        const previousOutlines=map.__tsdPrivateOutlines.get();
        map.__tsdPrivateOutlines.apply(next.photoOutlines);
        try{await dbPut(db,{records:nextRecords,importedPhotos:next.photoOutlines,photoRecords:next.photoRecords,surveyOpticsInput:{design:design||null,imageDimensions:dims}});}
        catch(e){map.__tsdPrivateOutlines.apply(previousOutlines);throw e;}
        records=nextRecords;photoRecords=next.photoRecords;importedPhotos=next.photoOutlines;surveyDesign=design||null;imageDimensions=dims;
        storageFault=false;
        multiSourceChanged();cached.clear();autoChoices.clear();render();
      }finally{busy=false;handoff.resume();}
    },()=>!!db&&!storageFault&&!busy&&!handoff.isPending()&&!!map.__tsdPrivateOutlines?.ready());
  }
  return {header,csv,unzipWPML,planXML,distance,matches,validRecord,install,fileRecord,mergeRecord};
});

;
})();

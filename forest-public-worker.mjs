// Separate TSD forest public API. No photo originals, paths, timestamps or flight logs.
const ORIGIN='https://lwhfpv.github.io';
const ID=/^[a-f0-9]{64}$/;
const MAX_BODY=4*1024*1024, BATCH=20, PAGE=50;
const schema='CREATE TABLE IF NOT EXISTS forest_areas (id TEXT PRIMARY KEY, date TEXT NOT NULL, count INTEGER NOT NULL, outline TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);';
function reply(body,status=200){
 return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, DELETE, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'}});
}
const validDate=d=>d==='날짜 미확인'||typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180&&(p[0]!==0||p[1]!==0);
function sanitize(r){
 if(!r||typeof r.id!=='string'||!ID.test(r.id)||!validDate(r.date)||!Number.isSafeInteger(r.count)||r.count<1||r.count>1000000||!Array.isArray(r.outline)||!r.outline.length||r.outline.length>10000||!r.outline.every(validPoint))throw Error('invalid_record');
 return {id:r.id,date:r.date,count:r.count,outline:r.outline.map(p=>p.map(x=>Number(x.toFixed(7))))};
}
async function authorized(req,env){
 const secret=env.TSD_FOREST_ADMIN_KEY, hdr=req.headers.get('Authorization')||'';
 if(typeof secret!=='string'||secret.length<24||!hdr.startsWith('Bearer ')||hdr.length>512)return false;
 const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
 const [a,b]=await Promise.all([hash(secret),hash(hdr.slice(7))]);let diff=0;for(let i=0;i<32;i++)diff|=a[i]^b[i];return diff===0;
}
async function readJson(req){
 if(Number(req.headers.get('Content-Length'))>MAX_BODY)throw Error('too_large');
 const reader=req.body?.getReader();if(!reader)throw Error('invalid_body');
 let size=0;const parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw Error('too_large');}parts.push(value);}
 const bytes=new Uint8Array(size);let pos=0;for(const part of parts){bytes.set(part,pos);pos+=part.length;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export default {async fetch(req,env){
 const u=new URL(req.url), origin=req.headers.get('Origin'), method=req.method;
 if(!['/v1/areas','/v1/auth'].includes(u.pathname))return reply({error:'not_found'},404);
 if(method==='OPTIONS')return origin===ORIGIN?reply({ok:true}):reply({error:'origin'},403);
 if(!env.FOREST_DB)return reply({error:'storage_unavailable'},503);
 try{
  if(method==='GET'&&u.pathname==='/v1/areas'){
   const cursor=u.searchParams.get('after')||'';if(cursor&&!ID.test(cursor))return reply({error:'invalid_cursor'},400);
   const {results}=await env.FOREST_DB.prepare('SELECT id,date,count,outline FROM forest_areas WHERE id > ? ORDER BY id LIMIT ?').bind(cursor,PAGE+1).all();
   const rows=results.slice(0,PAGE).map(r=>sanitize({...r,outline:JSON.parse(r.outline)}));
   return reply({version:1,records:rows,next:results.length>PAGE?rows.at(-1).id:null});
  }
  if(!['POST','DELETE'].includes(method))return reply({error:'method'},405);
  if(origin!==ORIGIN)return reply({error:'origin'},403);
  if(!await authorized(req,env))return reply({error:'unauthorized'},401);
  if(u.pathname==='/v1/auth'&&method==='POST')return reply({ok:true});
  if(u.pathname!=='/v1/areas')return reply({error:'method'},405);
  if(method==='DELETE'){
   const id=u.searchParams.get('id')||'';if(!ID.test(id))return reply({error:'invalid_id'},400);
   // Public removal only: the owner's local photo records are never changed by this API.
   await env.FOREST_DB.prepare('DELETE FROM forest_areas WHERE id=?').bind(id).run();return reply({ok:true});
  }
  let records;
  try{
   const data=await readJson(req);
   if(data?.version!==1||!Array.isArray(data.records)||!data.records.length||data.records.length>BATCH)throw Error('invalid_batch');
   records=data.records.map(sanitize);if(new Set(records.map(r=>r.id)).size!==records.length)throw Error('duplicate_id');
  }catch(e){return reply({error:e.message==='too_large'?'too_large':'invalid_batch'},e.message==='too_large'?413:400);}
  const sql='INSERT INTO forest_areas(id,date,count,outline) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET date=excluded.date,count=excluded.count,outline=excluded.outline,updated_at=CURRENT_TIMESTAMP WHERE excluded.count>=forest_areas.count';
  await env.FOREST_DB.batch(records.map(r=>env.FOREST_DB.prepare(sql).bind(r.id,r.date,r.count,JSON.stringify(r.outline))));
  return reply({ok:true,accepted:records.length});
 }catch{return reply({error:'storage_unavailable'},503);}
}};
export {schema,sanitize};

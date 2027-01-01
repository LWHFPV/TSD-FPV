// Dedicated browser worker. No raw flight file, photos, or decoded frames leave the browser.
import {DJILog} from './dji-log-parser-0.10.0.mjs';
import './forest-precision-engine.js';
let pending=null;
self.onmessage=async ({data:m})=>{
 if(m.type==='keychains-result'&&pending){const p=pending;pending=null;m.error?p.reject(Error(m.error)):p.resolve(m.keychains);return;}
 if(m.type!=='parse'||pending)return;
 let parser;
 try{
   if(!(m.bytes instanceof ArrayBuffer)||m.bytes.byteLength>64*1024*1024)throw Error('TXT 파일 크기 오류');
   parser=new DJILog(new Uint8Array(m.bytes));
   const keys=parser.version>=13?await new Promise((resolve,reject)=>{pending={resolve,reject};self.postMessage({type:'keychains',body:parser.keychainsRequest()});}):null;
   const frames=parser.frames(keys),details=parser.details;
   // Same normalized frame interface as the proven CLI JSON import.
   const metres=details.totalDistance;
   const result=self.TSDForestPrecision.json({frames,details:{...details,totalDistance:Number.isFinite(metres)&&metres>=0?metres/1000:null}});
   if(result?.stats){result.stats.distanceUnit="m";result.stats.distanceBasis="DJI TXT 기록 요약 (m)";}
   if(!result?.samples?.length)throw Error('상세 GPS 기록 없음');
   result.headerPhotoCount=Number.isInteger(details.captureNum)?details.captureNum:null;
   self.postMessage({type:'result',result});
 }catch(e){self.postMessage({type:'error',error:String(e?.message||e).slice(0,160)});}
 finally{parser?.free();pending=null;}
};

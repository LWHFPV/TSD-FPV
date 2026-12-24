/* TSD forest survey: read photo EXIF locally and retain only the derived footprint outline. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports){module.exports=api;return;}
  if(!/(?:^|\/)forest-patrol-planning\.html$/i.test(root.location.pathname))return;
  const start=()=>{
    const map=root.map_d4e3dbe30d3a7cbeb08bcd518596ceda;
    if(root.L&&map&&document.getElementById('map_d4e3dbe30d3a7cbeb08bcd518596ceda'))api.install(root,map,root.L);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})(typeof window!=='undefined'?window:globalThis,function(){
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
    let busy=false;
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
    panel.append(button,input,transferRow,transferMenu,transferInput,legend,status);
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
      records=next;render();fitImported(incoming);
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
    function render(){
      layer.clearLayers();
      for(const r of records){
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
        remove.type='button';remove.textContent='이 구역 삭제';remove.addEventListener('click',()=>{
          if(busy||!win.confirm(r.label+' 작업 구역만 지도에서 삭제할까요?'))return;
          const next=records.filter(x=>x.id!==r.id);
          save(next);records=next;render();tell();
        });card.append(title,detail,remove);
        mark.bindPopup(card);layer.addLayer(mark);
      }
    }
    button.addEventListener('click',()=>{if(!busy)input.click();});
    input.addEventListener('change',async()=>{
      if(busy||!input.files.length)return;
      busy=true;button.disabled=send.disabled=receive.disabled=true;
      try{
        const result=await scan(Array.from(input.files),(n,t)=>tell('사진 좌표 확인 '+n+'/'+t));
        if(!result.records.length){tell('GPS 사진 없음 · JPG 또는 DNG 확인');return;}
        const next=merge(records,result.records);const saved=save(next);records=next;render();
        const bounds=L.latLngBounds(result.records.flatMap(r=>r.outline));
        if(bounds.isValid())map.fitBounds(bounds,{padding:[36,36],maxZoom:18});
        tell(records.length+'구역 · '+result.matched+'장 반영'+(result.skipped?' · GPS 없음 '+result.skipped+'장':'')+(saved?'':' · PC 저장 실패'));
      }catch(e){tell('사진 좌표 확인 실패 · 다시 선택하세요');}
      finally{input.value='';busy=false;button.disabled=send.disabled=receive.disabled=false;}
    });
    render();tell();checkSharedLink();
    win.addEventListener('hashchange',checkSharedLink);
  }
  return {metadata,readPhoto,selectFiles,scan,hull,areaM2,normalize,merge,packTransfer,unpackTransfer,mergeTransfer,encodeLink,decodeLink,install};
});

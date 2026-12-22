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
  function install(win,map,L){
    if(map.__tsdForestPhotoOverlay||!win.document)return;
    map.__tsdForestPhotoOverlay=true;
    const d=win.document,layer=L.layerGroup().addTo(map);
    const outlinePane='tsdForestPhotoOutlines', labelPane='tsdForestPhotoLabels';
    (map.getPane(outlinePane)||map.createPane(outlinePane)).style.zIndex='625';
    (map.getPane(labelPane)||map.createPane(labelPane)).style.zIndex='645';
    let records=[],storageAvailable=true;
    try{records=normalize(JSON.parse(win.localStorage.getItem(KEY)||'[]'));}catch{storageAvailable=false;}
    let busy=false;
    const input=d.createElement('input');input.type='file';input.multiple=true;input.setAttribute('webkitdirectory','');input.setAttribute('directory','');input.hidden=true;
    const button=d.createElement('button');button.type='button';button.textContent='사진 폴더 선택';
    button.style.cssText='font:600 13px/1.2 system-ui,sans-serif;color:#fff;background:#175ca0;border:1px solid #134d88;border-radius:5px;min-height:38px;padding:8px 12px;cursor:pointer;white-space:nowrap';
    const status=d.createElement('div');status.setAttribute('role','status');status.style.cssText='font:12px/1.4 system-ui,sans-serif;color:#243241;max-width:180px;padding:6px 2px 0';
    const legend=d.createElement('div');legend.style.cssText='font:600 12px/1.35 system-ui,sans-serif;color:#a5004d;padding:5px 2px 0;display:flex;align-items:center;gap:5px';
    const swatch=d.createElement('span');swatch.style.cssText='width:18px;height:14px;background:repeating-linear-gradient(135deg,#ef0086 0 5px,#fff 5px 7px);border:2px solid #b00058;outline:1px solid #fff;box-shadow:0 0 0 1px #59616b;border-radius:2px;flex:none';
    const legendText=d.createElement('span');legendText.textContent='촬영구역 (사선 강조)';
    legend.append(swatch,legendText);
    const panel=d.createElement('div');panel.style.cssText='background:#fff;padding:7px;border:1px solid #91a4b4;border-radius:6px;box-shadow:0 1px 6px #0003';
    panel.append(button,input,legend,status);
    const control=L.control({position:'topleft'});control.onAdd=()=>{L.DomEvent.disableClickPropagation(panel);L.DomEvent.disableScrollPropagation(panel);return panel;};control.addTo(map);
    function tell(extra=''){status.textContent=extra||('촬영 위치 외곽 '+records.length+'구역'+(storageAvailable?'':' · 이번 화면만 저장'));}
    function save(next){
      try{win.localStorage.setItem(KEY,JSON.stringify(next));storageAvailable=true;return true;}catch{storageAvailable=false;return false;}
    }
    let patternSerial=0;
    function hatchArea(mark){
      // The underlying Leaflet SVG receives an actual repeating hatch; Canvas/non-SVG
      // renderers retain the equally conspicuous solid magenta fill.
      try{
        const path=mark.getElement&&mark.getElement(),svg=path&&path.ownerSVGElement;
        if(!svg||!d.createElementNS)return;
        const NS='http://www.w3.org/2000/svg';
        let pattern=svg.querySelector('pattern[data-tsd-forest-photo-hatch]');
        if(!pattern){
          let defs=svg.querySelector('defs[data-tsd-forest-photo-hatch]');
          if(!defs){defs=d.createElementNS(NS,'defs');defs.setAttribute('data-tsd-forest-photo-hatch','');svg.insertBefore(defs,svg.firstChild);}
          pattern=d.createElementNS(NS,'pattern');
          pattern.setAttribute('id','tsd-forest-photo-hatch-v3-'+(++patternSerial));
          pattern.setAttribute('data-tsd-forest-photo-hatch','');
          pattern.setAttribute('patternUnits','userSpaceOnUse');
          pattern.setAttribute('width','12');pattern.setAttribute('height','12');
          pattern.setAttribute('patternTransform','rotate(45)');
          const base=d.createElementNS(NS,'rect'),stripe=d.createElementNS(NS,'path');
          base.setAttribute('width','12');base.setAttribute('height','12');base.setAttribute('fill','#ff008a');
          stripe.setAttribute('d','M0 0 V12');stripe.setAttribute('stroke','#fff');stripe.setAttribute('stroke-width','4');
          pattern.append(base,stripe);defs.appendChild(pattern);
        }
        path.setAttribute('fill','url(#'+pattern.getAttribute('id')+')');
        path.setAttribute('fill-opacity','0.78');
      }catch{/* Solid magenta is already set, no influence on data or interaction. */}
    }
    function render(){
      layer.clearLayers();
      for(const r of records){
        // Forest polygons use blue, green and orange; bright magenta remains distinct.
        // The white outer stroke also separates the outline from dark satellite imagery.
        const halo={pane:outlinePane,color:'#fff',weight:12,opacity:1,fill:false,interactive:false,bubblingMouseEvents:false};
        const style={pane:outlinePane,color:'#bf005c',weight:6,opacity:1,fillColor:'#ff008a',fillOpacity:.78};
        let mark,back;
        if(r.outline.length>=3&&r.area>0){back=L.polygon(r.outline,halo);mark=L.polygon(r.outline,style);mark.on('add',()=>hatchArea(mark));}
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
        const center=[r.outline.reduce((s,p)=>s+p[0],0)/r.outline.length,r.outline.reduce((s,p)=>s+p[1],0)/r.outline.length];
        const badge=d.createElement('div'),name=d.createElement('div'),date=d.createElement('div');
        badge.style.cssText='box-sizing:border-box;width:100px;min-height:34px;padding:2px 4px;text-align:center;background:#b00058;color:white;border:2px solid white;border-radius:6px;box-shadow:0 2px 7px #000b;line-height:1.2;white-space:nowrap';
        name.style.cssText='font:700 12px/1.2 system-ui,sans-serif';
        date.style.cssText='font:500 11px/1.2 system-ui,sans-serif;color:white';
        name.textContent='촬영 '+r.count+'장';
        date.textContent=/^\d{4}-\d{2}-\d{2}$/.test(r.date)?r.date.slice(5).replace('-','/'):r.date;
        badge.append(name,date);
        // Put the label beyond the northern edge, rather than hiding the colored area.
        const north=r.outline.reduce((p,q)=>q[0]>p[0]?q:p,r.outline[0]);
        const pin=L.marker(north,{pane:labelPane,icon:L.divIcon({className:'tsd-forest-photo-pin',html:badge,iconSize:[100,34],iconAnchor:[50,42]}),title:r.label+' · 촬영 '+r.count+'장',keyboard:true});
        pin.on('click',()=>mark.openPopup(center));
        layer.addLayer(pin);
      }
    }
    button.addEventListener('click',()=>{if(!busy)input.click();});
    input.addEventListener('change',async()=>{
      if(busy||!input.files.length)return;
      busy=true;button.disabled=true;
      try{
        const result=await scan(Array.from(input.files),(n,t)=>tell('사진 좌표 확인 '+n+'/'+t));
        if(!result.records.length){tell('GPS 사진 없음 · JPG 또는 DNG 확인');return;}
        const next=merge(records,result.records);const saved=save(next);records=next;render();
        const bounds=L.latLngBounds(result.records.flatMap(r=>r.outline));
        if(bounds.isValid())map.fitBounds(bounds,{padding:[36,36],maxZoom:18});
        tell(records.length+'구역 · '+result.matched+'장 반영'+(result.skipped?' · GPS 없음 '+result.skipped+'장':'')+(saved?'':' · PC 저장 실패'));
      }catch(e){tell('사진 좌표 확인 실패 · 다시 선택하세요');}
      finally{input.value='';busy=false;button.disabled=false;}
    });
    render();tell();
  }
  return {metadata,readPhoto,selectFiles,scan,hull,areaM2,normalize,merge,install};
});

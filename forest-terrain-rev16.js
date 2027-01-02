/* TSD forest patrol Rev14: read-only 3D viewport. No database, file, analysis or device writes. */
(function(root){
'use strict';
const EMPTY=()=>({type:'FeatureCollection',features:[]});
const DEM='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const SAT='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const OSM='https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const validLL=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<85.0511&&Math.abs(lon)<=180&&(lat!==0||lon!==0);
const color=(s,alt='#526b89')=>typeof s==='string'&&/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)?s:alt;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const num=(n,d)=>Number.isFinite(n)?n:d;
function anchor(samples){
 const s=samples?.[0];
 return s&&Number.isFinite(s[0])&&s[0]>=0&&s[0]<=10&&validLL(s[1],s[2])&&Number.isFinite(s[3])&&Math.abs(s[3])<=5?[s[1],s[2]]:null;
}
function flightSeries(records,elevations,maxPoints=80000){
 const actual=records.filter(r=>r.kind==='DJI 상세 비행'&&r.samples?.length);
 const budget=Math.max(2,Math.floor(maxPoints/Math.max(1,actual.length)));
 let raised=0,groundOnly=0,points=0;const series=[];
 for (const r of actual){
   const h=elevations.get(r.id),s=r.samples;
   if(!Number.isFinite(h)||!anchor(s)){groundOnly++;continue;}
   const step=Math.max(1,Math.ceil(s.length/budget));
   const segments=[];let segment=[];const photos=[];let prev=null,prevPhoto=false;
   const split=()=>{if(segment.length>1)segments.push(segment);segment=[];};
   for(let i=0;i<s.length;i++){
     const q=s[i],ok=validLL(q[1],q[2])&&Number.isFinite(q[3]);
     if(!ok){split();prev=null;prevPhoto=false;continue;}
     // Do not connect missing/invalid altitude or nonmonotonic time gaps.
     if(prev&&(!Number.isFinite(q[0])||!Number.isFinite(prev[0])||q[0]<prev[0]||q[0]-prev[0]>5)){split();}
     const p=[q[2],q[1],h+q[3]];
     if(!segment.length||i%step===0||i===s.length-1||q[4]===true&&!prevPhoto)segment.push(p);
     if(q[4]===true&&!prevPhoto&&photos.length<budget)photos.push(p);
     prevPhoto=q[4]===true;prev=q;
   }
   split();
   if(segments.length){series.push({id:r.id,color:color(r.color),segments,photos});raised++;points+=segments.reduce((n,a)=>n+a.length,0);}
   else groundOnly++;
 }
 return {series,raised,groundOnly,points,planned:records.filter(r=>r.kind==='DJI KMZ 계획').length,other:records.filter(r=>r.kind!=='DJI KMZ 계획'&&r.kind!=='DJI 상세 비행').length};
}
function terrainPixel(lat,lon,z=14){
 if(!validLL(lat,lon))return null;
 const n=2**z,x=(lon+180)/360*n,y=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n;
 return {z,x:clamp(Math.floor(x),0,n-1),y:clamp(Math.floor(y),0,n-1),px:clamp(Math.floor((x-Math.floor(x))*256),0,255),py:clamp(Math.floor((y-Math.floor(y))*256),0,255)};
}
function decodeDem(r,g,b){return r*256+g+b/256-32768;}
const demCache=new Map();
async function sampleDem(lat,lon){
 const p=terrainPixel(lat,lon);if(!p)return null;const key=p.z+'/'+p.x+'/'+p.y;
 if(!demCache.has(key)){
   const work=(async()=>{
     const ctr=new AbortController(),timer=setTimeout(()=>ctr.abort(),12000);
     try{
       const resp=await fetch(DEM.replace('{z}',p.z).replace('{x}',p.x).replace('{y}',p.y),{mode:'cors',signal:ctr.signal});
       if(!resp.ok)throw Error('DEM HTTP '+resp.status);
       const b=await createImageBitmap(await resp.blob());
       try{if(b.width!==256||b.height!==256)throw Error('DEM size');const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(b,0,0);return g.getImageData(0,0,256,256).data;}finally{b.close();}
     }finally{clearTimeout(timer);}
   })().catch(()=>{demCache.delete(key);return null;});
   demCache.set(key,work);
   if(demCache.size>64)demCache.delete(demCache.keys().next().value);
 }
 const a=await demCache.get(key);if(!a)return null;const i=4*(256*p.py+p.px);return a[i+3]===255?decodeDem(a[i],a[i+1],a[i+2]):null;
}
function infoFor(layer){
 const p=layer.feature?.properties;
 if(p&&p.species)return [p.species,p.id!=null?'구역 '+p.id:'',p.area_ha!=null?'면적 '+p.area_ha+' ha':'',p.AGCLS_NM,p.DMCLS_NM,p.DNST_NM,p.HEIGHT_NM].filter(x=>x!=null&&x!=='').join('\n').slice(0,800);
 try{
   const node=layer.getPopup?.()?.getContent();
   if(node&&typeof node==='object'&&node.children)return Array.from(node.children).filter(x=>x.tagName!=='BUTTON').map(x=>x.textContent).filter(Boolean).join('\n').slice(0,800);
   if(typeof node==='string')return node.replace(/<[^>]*>/g,' ').slice(0,800);
 }catch{}
 return '';
}
const paneOrder={overlayPane:100,tsdForestSurveyMultiMap:620,tsdForestSurveyCoverage:621,tsdForestSurveyReview:622,tsdForestFlightPane:624,tsdForestPhotoOutlines:625,tsdForestPhotoEvidence:626};
function mapSnapshot(map,L){
 const fc=EMPTY(),counts={forest:0,outline:0,flight:0,photo:0,coverage:0,other:0};let base='satellite';
 map.eachLayer(layer=>{
  if(layer instanceof L.TileLayer){if(String(layer._url||'').includes('openstreetmap'))base='street';return;}
  if(!(layer instanceof L.Path)||typeof layer.toGeoJSON!=='function')return;
  const f=layer.toGeoJSON(false);if(!f?.geometry||!['Polygon','MultiPolygon','LineString','MultiLineString','Point','MultiPoint'].includes(f.geometry.type))return;
  const o=layer.options||{},pane=o.pane||'overlayPane',order=paneOrder[pane]??100;
  const category=layer.feature?.properties?.species?'forest':pane==='tsdForestPhotoOutlines'?'outline':pane==='tsdForestPhotoEvidence'?'photo':pane==='tsdForestFlightPane'?'flight':pane.startsWith('tsdForestSurvey')?'coverage':'other';
  counts[category]++;
  // The Leaflet geometry and style are cloned, not changed. Coordinates are WGS84 [longitude, latitude].
  f.properties={category,order,fill:!!o.fill,stroke:o.stroke!==false,fillColor:color(o.fillColor,color(o.color)),strokeColor:color(o.color),fillOpacity:clamp(num(o.fillOpacity,.2),0,1),opacity:clamp(num(o.opacity,1),0,1),weight:clamp(num(o.weight,2),.5,8),radius:clamp(num(o.radius,4),2,10),dash:!!o.dashArray,interactive:o.interactive!==false,info:infoFor(layer)};
  fc.features.push(f);
 });
 return {fc,counts,base};
}
function rasterStyle(base){
 return {version:8,sources:{satellite:{type:'raster',tiles:[SAT],tileSize:256,maxzoom:19,attribution:'Tiles © Esri'},street:{type:'raster',tiles:[OSM],tileSize:256,maxzoom:19,attribution:'© OpenStreetMap contributors'},dem:{type:'raster-dem',tiles:[DEM],tileSize:256,maxzoom:14,encoding:'terrarium',attribution:'Terrain © Mapzen / AWS Open Data'}},layers:[{id:'f3d-sat',type:'raster',source:'satellite',layout:{visibility:base==='satellite'?'visible':'none'}},{id:'f3d-street',type:'raster',source:'street',layout:{visibility:base==='street'?'visible':'none'}}]};
}
function drape(view,fc){
 if(!view.getSource('f3d-vectors')){
   view.addSource('f3d-vectors',{type:'geojson',data:fc,tolerance:.2,buffer:128});
   const poly=['==',['geometry-type'],'Polygon'],line=['==',['geometry-type'],'LineString'],pt=['==',['geometry-type'],'Point'],stroke=['==',['get','stroke'],true],dash=['==',['get','dash'],true];
   view.addLayer({id:'f3d-fill',type:'fill',source:'f3d-vectors',filter:['all',poly,['==',['get','fill'],true]],layout:{'fill-sort-key':['get','order']},paint:{'fill-color':['get','fillColor'],'fill-opacity':['get','fillOpacity']}});
   const lp={'line-color':['get','strokeColor'],'line-opacity':['get','opacity'],'line-width':['get','weight']};
   view.addLayer({id:'f3d-lines',type:'line',source:'f3d-vectors',filter:['all',['any',poly,line],stroke,['!',['==',['get','dash'],true]]],layout:{'line-sort-key':['get','order'],'line-join':'round','line-cap':'round'},paint:lp});
   view.addLayer({id:'f3d-dash',type:'line',source:'f3d-vectors',filter:['all',['any',poly,line],stroke,dash],layout:{'line-sort-key':['get','order']},paint:{...lp,'line-dasharray':[2,2]}});
   view.addLayer({id:'f3d-points',type:'circle',source:'f3d-vectors',filter:pt,layout:{'circle-sort-key':['get','order']},paint:{'circle-color':['get','fillColor'],'circle-radius':['get','radius'],'circle-opacity':['get','fillOpacity'],'circle-stroke-width':['get','weight'],'circle-stroke-color':['get','strokeColor'],'circle-stroke-opacity':['get','opacity']}});
 }else view.getSource('f3d-vectors').setData(fc);
}
const rgb=s=>{let h=color(s).slice(1);if(h.length===3)h=[...h].map(x=>x+x).join('');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255);};
function createHeightLayer(lib,state,fail){
 let gl=null,program=null,buf=null,vao=null,loc=null,origin=null,batches=[],last=null;
 const api={id:'f3d-elevated',type:'custom',renderingMode:'3d',onAdd(_map,g){
   gl=g;
   try{
    const compile=(kind,source)=>{const s=g.createShader(kind);g.shaderSource(s,source);g.compileShader(s);if(!g.getShaderParameter(s,g.COMPILE_STATUS)){const msg=g.getShaderInfoLog(s);g.deleteShader(s);throw Error(msg);}return s;};
    const vs=compile(g.VERTEX_SHADER,'#version 300 es\nin vec3 a;uniform mat4 m;uniform float size;void main(){gl_Position=m*vec4(a,1.);gl_PointSize=size;}');
    const fs=compile(g.FRAGMENT_SHADER,'#version 300 es\nprecision mediump float;uniform vec4 c;uniform bool dots;out vec4 o;void main(){if(dots&&length(gl_PointCoord-vec2(.5))>.5)discard;o=c;}');
    program=g.createProgram();g.attachShader(program,vs);g.attachShader(program,fs);g.linkProgram(program);g.deleteShader(vs);g.deleteShader(fs);if(!g.getProgramParameter(program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(program));
    buf=g.createBuffer();vao=g.createVertexArray();if(!buf||!vao)throw Error('3D buffer');
    loc={a:g.getAttribLocation(program,'a'),m:g.getUniformLocation(program,'m'),size:g.getUniformLocation(program,'size'),c:g.getUniformLocation(program,'c'),dots:g.getUniformLocation(program,'dots')};state.shader='ready';
   }catch(e){state.shader='failed';fail('비행 고도 표시 실패 · 지표 경로 유지');}
 },render(g,args){
   if(!program||state.shader!=='ready'||!state.flight?.series?.length)return;
   const mat=args?.defaultProjectionData?.mainMatrix;if(!mat||mat.length!==16)return;
   const before=[g.getParameter(g.VERTEX_ARRAY_BINDING),g.getParameter(g.ARRAY_BUFFER_BINDING),g.getParameter(g.CURRENT_PROGRAM)];
   try{
    g.bindVertexArray(vao);g.bindBuffer(g.ARRAY_BUFFER,buf);g.useProgram(program);
    if(last!==state.flight){
      last=state.flight;const first=last.series[0].segments[0][0],a=lib.MercatorCoordinate.fromLngLat(first.slice(0,2),first[2]);origin=[a.x,a.y,a.z];const xyz=[];batches=[];
      const emit=(p,c,dot)=>{const start=xyz.length/3;for(const v of p){const q=lib.MercatorCoordinate.fromLngLat(v.slice(0,2),v[2]);xyz.push(q.x-origin[0],q.y-origin[1],q.z-origin[2]);}if(p.length)batches.push({start,n:p.length,c,dot});};
      for(const s of last.series){const c=[...rgb(s.color),1];for(const v of s.segments)emit(v,c,false);emit(s.photos,c,true);}
      g.bufferData(g.ARRAY_BUFFER,new Float32Array(xyz),g.STATIC_DRAW);g.enableVertexAttribArray(loc.a);g.vertexAttribPointer(loc.a,3,g.FLOAT,false,0,0);
    }else{g.enableVertexAttribArray(loc.a);g.vertexAttribPointer(loc.a,3,g.FLOAT,false,0,0);}
    const m=new Float32Array(mat);for(let i=0;i<4;i++)m[12+i]=mat[12+i]+mat[i]*origin[0]+mat[4+i]*origin[1]+mat[8+i]*origin[2];
    g.uniformMatrix4fv(loc.m,false,m);
    for(const b of batches){g.uniform4fv(loc.c,b.c);g.uniform1f(loc.size,b.dot?6:1);g.uniform1i(loc.dots,b.dot?1:0);g.drawArrays(b.dot?g.POINTS:g.LINE_STRIP,b.start,b.n);}
    state.draws=(state.draws||0)+1;
   }catch(e){state.shader='failed';fail('비행 고도 표시 실패 · 지표 경로 유지');}
   finally{g.bindVertexArray(before[0]);g.bindBuffer(g.ARRAY_BUFFER,before[1]);g.useProgram(before[2]);}
 },onRemove(){if(gl){if(vao)gl.deleteVertexArray(vao);if(buf)gl.deleteBuffer(buf);if(program)gl.deleteProgram(program);}program=buf=vao=null;}};
 return api;
}
if(typeof module==='object'&&module.exports){module.exports={anchor,flightSeries,terrainPixel,decodeDem,mapSnapshot,rasterStyle};return;}
const isForestSite=l=>(l.origin==='https://lwhfpv.github.io'&&l.pathname==='/TSD-FPV/forest-patrol-planning.html')||(l.origin==='https://tsd-fpv.flydragon103.workers.dev'&&(l.pathname==='/forest-patrol-planning.html'||l.pathname==='/forest-patrol-planning'));
if(!isForestSite(location))return;
const baseURL=new URL('./',document.currentScript.src),assets=new URL('assets/maplibre-5.6.2/',baseURL);
let library=null;
function loadLibrary(){
 if(library)return library;
 library=new Promise((resolve,reject)=>{
   const load=()=>{try{if(!root.maplibregl)throw Error('3D 모듈 없음');root.maplibregl.setWorkerUrl(new URL('maplibre-gl-csp-worker.js',assets).href);resolve(root.maplibregl);}catch(e){reject(e);}};
   const css=document.createElement('link');css.rel='stylesheet';css.href=new URL('maplibre-gl.css',assets).href;document.head.append(css);
   if(root.maplibregl){load();return;}
   const s=document.createElement('script');s.src=new URL('maplibre-gl-csp.js',assets).href;const timer=setTimeout(()=>{s.remove();css.remove();reject(Error('3D 모듈 응답 지연'));},15000);
   s.onload=()=>{clearTimeout(timer);load();};s.onerror=()=>{clearTimeout(timer);s.remove();css.remove();reject(Error('3D 모듈 로드 실패'));};document.head.append(s);
 }).catch(e=>{library=null;throw e;});return library;
}
function install(map,L){
 if(!map||map.__tsdForestTerrain14)return;
 const d=document,host=map.getContainer(),control=L.control({position:'topleft'});let view=null,box=null,status=null,active=false,ready=false,epoch=0,refreshTimer=null,loadTimer=null,guard=false,popup=null,resize=null,state={},heightGeneration=0,terrainSeen=false,lib=null;
 const css=d.createElement('style');css.textContent='.tsd-f3d-toggle{display:flex;align-items:center;background:white;border:1px solid #9aaec3;border-radius:5px;overflow:hidden;box-shadow:0 1px 5px #0002}.tsd-f3d-toggle button{border:0;background:white;color:#173957;font:600 12px system-ui;padding:7px 9px;cursor:pointer}.tsd-f3d-toggle button[aria-pressed="true"]{background:#dbeafe;color:#11498d}.leaflet-container .tsd-f3d-host{position:absolute;inset:0;width:100%;height:100%;z-index:650;background:#e7edf3}.tsd-f3d-status{position:absolute;left:50%;transform:translateX(-50%);bottom:20px;z-index:2;background:rgba(255,255,255,.94);color:#213d59;padding:5px 8px;border-radius:4px;font:11px/1.35 system-ui;max-width:min(78%,420px);pointer-events:none;box-shadow:0 1px 4px #0003}.tsd-f3d-host .maplibregl-popup-content{font:12px/1.5 system-ui;white-space:pre-line;max-width:235px}.tsd-f3d-host .maplibregl-ctrl-top-right{right:6px;top:208px}.tsd-f3d-host .maplibregl-ctrl-bottom-right{bottom:13px}.tsd-f3d-host .maplibregl-ctrl-attrib{max-width:calc(100vw - 18px)}@media(max-width:640px){.tsd-f3d-toggle{flex-direction:column;width:31px}.tsd-f3d-toggle button{padding:6px 0;width:30px}.tsd-f3d-status{max-width:90%;font-size:10px}}';d.head.append(css);
 const ctl=d.createElement('div');ctl.className='tsd-f3d-toggle';ctl.setAttribute('aria-label','지도 표시 방식');
 const b2=d.createElement('button'),b3=d.createElement('button');b2.textContent='2D';b3.textContent='3D';b2.type=b3.type='button';b2.setAttribute('aria-pressed','true');b3.setAttribute('aria-pressed','false');ctl.append(b2,b3);L.DomEvent.disableClickPropagation(ctl);L.DomEvent.disableScrollPropagation(ctl);
 control.onAdd=()=>ctl;control.addTo(map);
 // Leave the original left photo controls and right layer/analysis arrangement intact.
 function tell(msg){if(status)status.textContent=msg;}
 const terrainStatus=()=>{
  if(!active||!view||!ready)return;
  try{terrainSeen=Number.isFinite(view.queryTerrainElevation(view.getCenter()));}catch{terrainSeen=false;}
  const f=state.flight,parts=[terrainSeen?'3D 지형 · DEM 추정 (Mapzen/AWS)':'3D 지형 표고 수신 중 또는 미수신'];
  if(f){if(f.raised&&state.shader==='ready')parts.push('실제 기록 고도 '+f.raised+'건 · 이륙점 DEM 기준 추정');if(f.groundOnly)parts.push('고도 기준 미확인 '+f.groundOnly+'건 · 지표 경로');if(f.planned)parts.push('계획 '+f.planned+'건 · 지표 경로');if(f.other)parts.push('고도 없는 기록 '+f.other+'건 · 지표 경로');}
  if(state.shader==='failed')parts.push('고도 렌더링 미지원 · 지표 경로 유지');
  tell(parts.join(' | '));
 };
 function setBase(base){if(view&&ready){view.setLayoutProperty('f3d-sat','visibility',base==='satellite'?'visible':'none');view.setLayoutProperty('f3d-street','visibility',base==='street'?'visible':'none');}}
 async function heights(myEpoch){
  let records=[];try{records=map.__tsdForestReadOnly14?.()||[];}catch{}
  const old=state.recordsKey,key=records.map(r=>r.id+':'+r.color+':'+r.samples?.length).join('|');
  if(key===old&&(state.flight||state.heightPending))return;state.recordsKey=key;state.heightPending=true;const token=++heightGeneration;
  const anchors=new Map();
  const eligible=records.filter(r=>r.kind==='DJI 상세 비행'&&anchor(r.samples));
  // Limit concurrent DEM requests to keep UI responsive; one tile sample per log anchor.
  for(let i=0;i<eligible.length;i+=6){
    await Promise.all(eligible.slice(i,i+6).map(async r=>{const p=anchor(r.samples);const h=await sampleDem(p[0],p[1]);if(Number.isFinite(h))anchors.set(r.id,h);}));
    if(!active||epoch!==myEpoch||token!==heightGeneration)return;
  }
  if(!active||epoch!==myEpoch||token!==heightGeneration)return;
  state.heightPending=false;state.flight=flightSeries(records,anchors);view?.triggerRepaint();terrainStatus();
 }
 function refresh(){
   if(!active||!ready||!view)return;
   try{const a=mapSnapshot(map,L);drape(view,a.fc);setBase(a.base);state.counts=a.counts;state.base=a.base;heights(epoch);terrainStatus();}
   catch(e){console.warn('TSD 3D refresh:',e);tell('3D 레이어 표시 실패 · 2D 원본은 유지됩니다');}
 }
 function queue(){clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,220);}
 function to3d(){if(guard||!view||!ready)return;const c=map.getCenter();guard=true;try{view.jumpTo({center:[c.lng,c.lat],zoom:map.getZoom()});}finally{guard=false;}queue();}
 function to2d(){if(guard||!view||!ready)return;const c=view.getCenter(),z=clamp(Math.round(view.getZoom()),2,19);guard=true;try{const prev=map.getCenter();if(Math.abs(prev.lat-c.lat)>1e-7||Math.abs(prev.lng-c.lng)>1e-7||map.getZoom()!==z)map.setView([c.lat,c.lng],z,{animate:false});}finally{guard=false;}}
 function choose3d(ev){if(!view||!ready)return;const list=view.queryRenderedFeatures(ev.point,{layers:['f3d-points','f3d-lines','f3d-dash','f3d-fill']});const hit=list.find(f=>f.properties?.interactive&&f.properties?.info);
   if(!hit)return;popup?.remove();const el=d.createElement('div');el.textContent=String(hit.properties.info);popup=new lib.Popup({closeButton:true,maxWidth:'260px'}).setLngLat(ev.lngLat).setDOMContent(el).addTo(view);
 }
 function stop(msg){
  epoch++;heightGeneration++;active=false;ready=false;clearTimeout(refreshTimer);clearTimeout(loadTimer);
  map.off('layeradd layerremove baselayerchange overlayadd overlayremove',queue);map.off('moveend',to3d);
  resize?.disconnect();resize=null;popup?.remove();popup=null;
  if(view){try{view.remove();}catch{}view=null;}box?.remove();box=status=null;b2.setAttribute('aria-pressed','true');b3.setAttribute('aria-pressed','false');
  b3.title=msg||'3D 지형 보기 · 우클릭 드래그로 회전·기울기';if(msg){const t=d.createElement('div');t.className='tsd-f3d-status';t.style.zIndex='850';t.textContent=msg;host.append(t);setTimeout(()=>t.remove(),4500);}
 }
 async function start(){
   if(active)return;active=true;ready=false;const e=++epoch;state={shader:'pending',counts:{},flight:null,draws:0};terrainSeen=false;
   b2.setAttribute('aria-pressed','false');b3.setAttribute('aria-pressed','true');b3.title='2D 원본과 동일한 레이어';
   box=d.createElement('div');box.className='tsd-f3d-host';box.setAttribute('aria-label','3차원 지형 지도');status=d.createElement('div');status.className='tsd-f3d-status';status.setAttribute('role','status');host.append(box);box.append(status);tell('3D 지형 준비 중');
   // Events inside the new viewport must never trigger the underlying Leaflet map.
   for(const type of ['pointerdown','mousedown','mouseup','click','dblclick','wheel','touchstart','touchmove','touchend','contextmenu'])box.addEventListener(type,x=>x.stopPropagation());
   try{
     lib=await loadLibrary();if(!active||e!==epoch)return;
     const c=map.getCenter(),a=mapSnapshot(map,L);
     status.remove();view=new lib.Map({container:box,center:[c.lng,c.lat],zoom:map.getZoom(),pitch:55,bearing:0,maxPitch:80,maxZoom:19,style:rasterStyle(a.base),attributionControl:true});box.append(status);
     loadTimer=setTimeout(()=>{if(active&&e===epoch&&!ready)stop('3D 지형 초기화 지연 · 2D 유지');},25000);
     view.on('load',()=>{
       if(!active||e!==epoch)return;clearTimeout(loadTimer);
       try{
         view.setTerrain({source:'dem',exaggeration:1});drape(view,a.fc);state.counts=a.counts;view.addLayer(createHeightLayer(lib,state,tell));ready=true;
         view.on('click',choose3d);view.on('idle',terrainStatus);view.on('moveend',to2d);
         map.on('layeradd layerremove baselayerchange overlayadd overlayremove',queue);map.on('moveend',to3d);
         if(root.ResizeObserver){resize=new ResizeObserver(()=>view?.resize());resize.observe(box);}
         refresh();terrainStatus();
       }catch(e){console.warn('TSD 3D init:',e);stop('3D 지형 표시 실패 · 2D 유지');}
     });
     view.on('error',ev=>{console.warn('TSD 3D tile/style:',ev.error?.message);if(active&&e===epoch&&ready&&!terrainSeen)tell('지형 타일 수신 확인 중 · 2D 전환 가능');});
     view.getCanvas().addEventListener('webglcontextlost',()=>{if(active&&e===epoch)stop('3D 그래픽 연결 종료 · 2D 유지');},{once:true});
   }catch(err){console.warn('TSD 3D engine:',err);if(active&&e===epoch)stop('3D 엔진을 사용할 수 없습니다 · 2D 유지');}
 }
 b2.onclick=()=>stop();b3.onclick=start;b3.title='3D 지형 보기 · 우클릭 드래그로 회전·기울기';
 // Limited diagnostic snapshot; never returns the loaded records or coordinates.
 map.__tsdForestTerrain14={status:()=>({active,ready,terrainSeen,base:state.base,counts:{...state.counts},raised:state.flight?.raised||0,groundOnly:state.flight?.groundOnly||0,planned:state.flight?.planned||0,points:state.flight?.points||0,shader:state.shader,draws:state.draws||0}),detach:()=>{stop();control.remove();css.remove();delete map.__tsdForestTerrain14;}};
}
const start=()=>{const m=root.map_d4e3dbe30d3a7cbeb08bcd518596ceda;if(m&&root.L)install(m,root.L);};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})(typeof window!=='undefined'?window:globalThis);

/* TSD07 RC1 mapping review only. Native CAD coordinates: millimetres, Z up, nose +Y. */
(function(root){
'use strict';
const MODEL_SHA='a0588341ca84d20bc599e880cf917f0674f4a7ae145b79e5cfd7ef2e07131b48';
function parseGLB(data){
 const dv=new DataView(data), n=dv.getUint32(12,true);
 if(dv.getUint32(0,true)!==0x46546c67||dv.getUint32(4,true)!==2||dv.getUint32(8,true)!==data.byteLength||dv.getUint32(16,true)!==0x4e4f534a||dv.getUint32(24+n,true)!==0x004e4942||28+n+dv.getUint32(20+n,true)!==data.byteLength)throw Error('Invalid GLB');
 const j=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,n))), base=28+n;
 function acc(i){const a=j.accessors[i],v=j.bufferViews[a.bufferView],size={SCALAR:1,VEC3:3,VEC4:4}[a.type],Ctor={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];if(!size||!Ctor||v.byteStride||a.sparse||v.buffer!==0)throw Error('Unsupported accessor');let o=(v.byteOffset||0)+(a.byteOffset||0);if(o+a.count*size*Ctor.BYTES_PER_ELEMENT>(v.byteOffset||0)+v.byteLength)throw Error('Accessor range');return {a,size,arr:new Ctor(data,base+o,a.count*size)};}
 const parts=[];for(const node of j.nodes){if(node.mesh==null)continue;if(node.matrix||node.rotation||node.scale||node.translation)throw Error('Unexpected node transform');for(const p of j.meshes[node.mesh].primitives){if(p.mode!==4)throw Error('Primitive mode');const pos=acc(p.attributes.POSITION),idx=acc(p.indices),col=p.attributes.COLOR_0==null?null:acc(p.attributes.COLOR_0);if(pos.a.componentType!==5126||pos.size!==3||idx.size!==1||idx.arr.length%3||!([5121,5123,5125].includes(idx.a.componentType))||idx.arr.some(i=>i>=pos.a.count)||col&&col.a.count!==pos.a.count)throw Error('Geometry layout');parts.push({pos,idx,col});}}
 if(parts.length!==35||parts.reduce((n,p)=>n+p.idx.arr.length/3,0)!==300248)throw Error('Unexpected model topology');return parts;
}
// Existing mission convention: ATL above takeoff, not local terrain + ATL.
function pose(p,homeGround,localGround,heading){if(!p||![p.lat,p.lon,p.alt,homeGround,localGround,heading].every(Number.isFinite)||Math.abs(p.lat)>85.051129||Math.abs(p.lon)>180||p.alt<0)return null;const amsl=homeGround+p.alt,agl=amsl-localGround;if(agl<0)return null;return {lat:p.lat,lon:p.lon,amsl,agl,heading:((heading%360)+360)%360};}
function matrix(projection,origin,heading,scale=1){if(projection?.length!==16||![origin.x,origin.y,origin.z,heading,scale].every(Number.isFinite)||scale<=0)throw Error('Invalid projection');const u=origin.meterInMercatorCoordinateUnits()*.001*scale,h=heading*Math.PI/180,c=Math.cos(h),s=Math.sin(h);const cols=[[u*c,u*s,0], [u*s,-u*c,0], [0,0,u]];const out=new Float32Array(16);for(let row=0;row<4;row++){for(let k=0;k<3;k++)out[k*4+row]=projection[row]*cols[k][0]+projection[row+4]*cols[k][1]+projection[row+8]*cols[k][2];out[12+row]=projection[row]*origin.x+projection[row+4]*origin.y+projection[row+8]*origin.z+projection[row+12];}return out;}
// Display-only scale: preserve the exact CAD shape and geographic anchor; retain readable symbol at map zoom.
function mapMarkerScale(projection,origin,canvas,baseScale=1,targetPixels=76){
 const width=canvas?.clientWidth,height=canvas?.clientHeight,unit=origin.meterInMercatorCoordinateUnits();
 if(![width,height,unit,baseScale,targetPixels].every(Number.isFinite)||width<=0||height<=0||unit<=0||baseScale<=0||targetPixels<=0)return baseScale;
 const x=origin.x,y=origin.y,z=origin.z,p=projection;
 const clip=[0,1,3].map(r=>p[r]*x+p[r+4]*y+p[r+8]*z+p[r+12]);
 const [cx,cy,w]=clip;if(!Number.isFinite(w)||w<=1e-12)return baseScale;
 const pixelsPerMercator=(col)=>Math.hypot((p[col]*w-cx*p[col+3])/(w*w)*width*.5,(p[col+1]*w-cy*p[col+3])/(w*w)*height*.5);
 const spanPixels=.318577*unit*Math.max(pixelsPerMercator(0),pixelsPerMercator(4));
 if(!Number.isFinite(spanPixels)||spanPixels<=1e-12)return baseScale;
 return Math.max(baseScale,Math.min(1e6,targetPixels/spanPixels));
}
// Lossless binary transport: the RC1 GLB is stored as 21 ordered parts.
// Reassembly is checked against the existing original SHA-256 before parsing.
async function readModelData(modelURL,fetcher){
 const count=21,partSize=315000,total=6511020,out=new Uint8Array(total);
 for(let start=0;start<count;start+=4){
  await Promise.all(Array.from({length:Math.min(4,count-start)},async(_,j)=>{
   const i=start+j,url=modelURL+'.part'+String(i+1).padStart(2,'0');
   const res=await fetcher(url);if(!res.ok)throw Error('GLB part '+(i+1)+' fetch '+res.status);
   const data=new Uint8Array(await res.arrayBuffer()),expected=Math.min(partSize,total-i*partSize);
   if(data.byteLength!==expected)throw Error('GLB part '+(i+1)+' length mismatch');
   out.set(data,i*partSize);
  }));
 }
 return out.buffer;
}
function makeLayer(lib,{getPose,modelURL,onStatus=()=>{},visualScale=1,fetcher=fetch}){
 let owner=null,resources=null,epoch=0;
 function cleanup(gl,r){if(!r)return;for(const vao of r.vaos)gl.deleteVertexArray(vao);for(const b of r.buffers)gl.deleteBuffer(b);if(r.program)gl.deleteProgram(r.program);}
 function compile(gl,t,src){const sh=gl.createShader(t);gl.shaderSource(sh,src);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)){const msg=gl.getShaderInfoLog(sh);gl.deleteShader(sh);throw Error(msg);}return sh;}
 function build(gl,parts){const r={program:null,vaos:[],buffers:[],draw:[]};let vs=null,fs=null;const old=[gl.getParameter(gl.VERTEX_ARRAY_BINDING),gl.getParameter(gl.ARRAY_BUFFER_BINDING)];try{vs=compile(gl,gl.VERTEX_SHADER,'#version 300 es\nlayout(location=0)in vec3 p;layout(location=1)in vec4 c;uniform mat4 m;out vec3 pos;out vec4 col;void main(){pos=p;col=c;gl_Position=m*vec4(p,1.);}');fs=compile(gl,gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;in vec3 pos;in vec4 col;out vec4 frag;void main(){vec3 n=normalize(cross(dFdx(pos),dFdy(pos)));float l=.62+.38*abs(dot(n,normalize(vec3(.3,.4,1.))));frag=vec4(col.rgb*l,1.);}');r.program=gl.createProgram();gl.attachShader(r.program,vs);gl.attachShader(r.program,fs);gl.linkProgram(r.program);if(!gl.getProgramParameter(r.program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(r.program));r.m=gl.getUniformLocation(r.program,'m');const buf=(target,arr)=>{const b=gl.createBuffer();if(!b)throw Error('Buffer allocation');r.buffers.push(b);gl.bindBuffer(target,b);gl.bufferData(target,arr,gl.STATIC_DRAW);};for(const p of parts){const vao=gl.createVertexArray();if(!vao)throw Error('VAO allocation');r.vaos.push(vao);gl.bindVertexArray(vao);buf(gl.ARRAY_BUFFER,p.pos.arr);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);if(p.col){buf(gl.ARRAY_BUFFER,p.col.arr);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,p.col.size,p.col.a.componentType,!!p.col.a.normalized,0,0);}buf(gl.ELEMENT_ARRAY_BUFFER,p.idx.arr);r.draw.push({vao,count:p.idx.arr.length,type:p.idx.a.componentType,col:!!p.col});}return r;}catch(e){cleanup(gl,r);throw e;}finally{if(vs)gl.deleteShader(vs);if(fs)gl.deleteShader(fs);gl.bindVertexArray(old[0]);gl.bindBuffer(gl.ARRAY_BUFFER,old[1]);}}
 return {id:'tsd07-rc1-aircraft',type:'custom',renderingMode:'3d',onAdd(map,gl){owner=map;const token=++epoch;onStatus('loading');(async()=>{try{const data=await readModelData(modelURL,fetcher);const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');if(hash!==MODEL_SHA)throw Error('GLB SHA-256 mismatch');const parts=parseGLB(data);if(epoch!==token||owner!==map)return;resources=build(gl,parts);onStatus('ready');map.triggerRepaint();}catch(e){if(epoch===token&&owner===map)onStatus('failed: '+e.message);}})();},render(gl,args){const r=resources,p=getPose(),projection=args?.defaultProjectionData?.mainMatrix;if(!r||!p||!projection)return;const origin=lib.MercatorCoordinate.fromLngLat([p.lon,p.lat],p.amsl);const scale=mapMarkerScale(projection,origin,owner?.getCanvas?.(),visualScale);const m=matrix(projection,origin,p.heading,scale);const old={vao:gl.getParameter(gl.VERTEX_ARRAY_BINDING),buf:gl.getParameter(gl.ARRAY_BUFFER_BINDING),program:gl.getParameter(gl.CURRENT_PROGRAM),depth:gl.isEnabled(gl.DEPTH_TEST),mask:gl.getParameter(gl.DEPTH_WRITEMASK),func:gl.getParameter(gl.DEPTH_FUNC),cull:gl.isEnabled(gl.CULL_FACE),color:gl.getVertexAttrib(1,gl.CURRENT_VERTEX_ATTRIB)};try{gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);gl.disable(gl.CULL_FACE);gl.useProgram(r.program);gl.uniformMatrix4fv(r.m,false,m);for(const p of r.draw){gl.bindVertexArray(p.vao);if(!p.col)gl.vertexAttrib4f(1,.39,.48,.59,1);gl.drawElements(gl.TRIANGLES,p.count,p.type,0);}onStatus('drawn');}finally{gl.bindVertexArray(old.vao);gl.bindBuffer(gl.ARRAY_BUFFER,old.buf);gl.useProgram(old.program);gl.depthMask(old.mask);gl.depthFunc(old.func);if(!old.depth)gl.disable(gl.DEPTH_TEST);if(old.cull)gl.enable(gl.CULL_FACE);gl.vertexAttrib4fv(1,old.color);}},onRemove(map,gl){epoch++;owner=null;cleanup(gl,resources);resources=null;onStatus('removed');}};
}
root.TSD07MappingModel={parseGLB,pose,matrix,makeLayer,MODEL_SHA};if(typeof module!=='undefined')module.exports=root.TSD07MappingModel;
})(globalThis);

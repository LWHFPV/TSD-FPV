'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const http=require('node:http');
const originalHtml=fs.readFileSync('tsd-qgc-mission-lab.html','utf8');
const crypto=require('node:crypto');
const bytes=Buffer.from(originalHtml,'utf8');
const blob=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(blob,'d831394a1e3207913d3f71b9442daf11074bbed0','review source must match audited original');
let html=originalHtml;
const patches=[
 ["if(total>10000)errors.push('데모 경로는 10km 이내로 설정하세요.');","if(total>20000)errors.push('데모 경로는 20km 이내로 설정하세요.');"],
 ["if(sample.at(-1).s>10000)return reject('지형 조회는 데모 경로 10km 이내에서 가능합니다.');","if(sample.at(-1).s>20000)return reject('지형 조회는 데모 경로 20km 이내에서 가능합니다.');"]
];
for(const [oldText,newText] of patches){assert.equal(html.split(oldText).length,2,'unique reviewed route-limit anchor');html=html.replace(oldText,newText);}
let restored=html;for(const [oldText,newText] of patches)restored=restored.replace(newText,oldText);
assert.equal(restored,originalHtml,'no other production behavior is changed');
const oldMathScript=[...originalHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].find(m=>m[2].includes('root.MissionMath=API'));
assert.ok(oldMathScript,'original mission math script');
const oldContext={module:{exports:{}}};vm.runInNewContext(oldMathScript[2],oldContext);
const oldMath=oldContext.module.exports;
console.log('20KM_REVIEW_VARIANT',blob,'two in-memory route-limit replacements; no source or deployment changes');
const scriptElements=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
const external=scriptElements.filter(m=>/\bsrc\s*=/.test(m[1]));
const scripts=scriptElements.filter(m=>!/\bsrc\s*=/.test(m[1]));
assert.equal(scripts.length,14,'embedded JavaScript inventory');
assert.equal(external.length,1,'external JavaScript inventory');
assert.match(external[0][1],/\bsrc=["']\.\/tsd-flight-nav\.js["']/);
assert.equal(external[0][2].trim(),'','external script must not contain inline code');
scripts.forEach((m,i)=>new vm.Script(m[2],{filename:'qgc-inline-'+i+'.js'}));
new vm.Script(fs.readFileSync('tsd-flight-nav.js','utf8'),{filename:'tsd-flight-nav.js'});
console.log('Inline syntax: '+scripts.length+'/'+scripts.length+'; external common navigation: 1/1');
const migration=scripts.find(m=>m[1].includes('id="bj-storage-migration"'))[2];
const keys=['tsd-qgc515-settings','mission-lab-display-v2','tsd-course-v3','tsd-qgc515-practice-v1','tsd-qgc515-onboard','tsd-qgc-aq-layout-v1'];
let count=0;
for(const k of keys){
  const d='tsd-qgc-prod-v1:'+k,r='review-bi-'+k;
  const arr=k==='tsd-course-v3'||k==='tsd-qgc515-onboard';
  const a=arr?'[1,2]':'{"a":1}',b=arr?'[3]':'{"b":2}';
  for(const [name,initial,expected] of [
    ['legacy',[[k,a]],a],['BI',[[r,b]],b],['both',[[k,a],[r,b]],b],
    ['destination wins',[[k,a],[r,b],[d,a]],a],
    ['bad JSON',[[k,a],[r,'broken']],a],
    ['wrong shape',[[k,a],[r,arr?'{}':'[]']],a],
    ['empty',[],undefined],['invalid only',[[k,'null']],undefined]
  ]){
    const data=new Map(initial);
    const window={localStorage:{getItem:key=>data.get(key)??null,setItem:(key,v)=>data.set(key,v)}};
    vm.runInNewContext(migration,{window});vm.runInNewContext(migration,{window});
    assert.equal(data.get(d),expected,k+' '+name);
    initial.forEach(([key,value])=>assert.equal(data.get(key),value,'source overwritten '+key));
    count++;
  }
}
vm.runInNewContext(migration,{window:{get localStorage(){throw Error('denied')}}});
console.log('Actual embedded migration: '+(count+1)+'/'+(count+1));
// Execute the actual embedded assessment logic in an isolated VM; no browser or external service.
// This is a logic regression, not a full comprehensive-training UI end-to-end test.
const assessmentScript=scripts.map(m=>m[2]).find(s=>s.includes('const bgEvidence=new WeakMap();'));
assert.ok(assessmentScript,'embedded exam assessment logic must exist');
const evidenceStart=assessmentScript.indexOf('const bgEvidence=new WeakMap();');
const evidenceEnd=assessmentScript.indexOf('lab.courseDone=bdProgress(',evidenceStart);
assert.ok(evidenceStart>=0&&evidenceEnd>evidenceStart,'assessment extraction boundaries');
let examCases=0;
const examContext=vm.createContext({assert,hit:()=>examCases++});
vm.runInContext(assessmentScript.slice(evidenceStart,evidenceEnd)+`
(()=>{
 const make=()=>({guided:false,outcome:'임무 완료',s:100,total:100,plan:{points:[{},{},{}]},passed:new Set([1,2])});
 const check=(actual,expected,label)=>{assert.equal(actual,expected,label);hit();};
 const f=make(),old=make();
 bgRecord(old,'postflight');bgRecord(old,'logs');
 check(bgEvaluate(null,old,true).passed,false,'no flight');
 check(bgEvaluate(old,old,true).passed,false,'previous flight cannot pass new exam');
 check(bgEvaluate(f,old,false).passed,false,'not landed');
 check(bgEvaluate(f,old,true).route,true,'complete route');
 check(bgEvaluate(f,old,true).passed,false,'old flight evidence cannot transfer');
 bgRecord(f,'postflight');
 check(bgEvaluate(f,old,true).passed,false,'missing logs');
 bgRecord(f,'logs');
 check(bgEvaluate(f,old,true).passed,true,'complete current-flight evidence');
 for(const [label,change] of [
  ['guided flight',{guided:true}],
  ['aborted route',{outcome:'사용자 RTL'}],
  ['partial distance',{s:90}],
  ['invalid distance',{s:NaN}],
  ['invalid total',{total:0}],
  ['missing waypoint',{passed:new Set([1])}],
  ['wrong waypoint',{passed:new Set([1,3])}],
  ['invalid route',{plan:{points:[{}]}}],
  ['invalid waypoint state',{passed:[1,2]}]
 ]) {
  const bad=Object.assign(make(),change);bgRecord(bad,'postflight');bgRecord(bad,'logs');
  check(bgEvaluate(bad,old,true).passed,false,label);
 }
 const logOnly=make();bgRecord(logOnly,'logs');
 check(bgEvaluate(logOnly,old,true).passed,false,'missing postflight');
 const newFlight=make();
 check(bgEvaluate(newFlight,f,true).passed,false,'new flight cannot inherit previous flight credits');
})();
`,examContext);
assert.equal(examCases,18);
console.log('Exam evidence isolation: '+examCases+'/'+examCases);
if(!process.argv.includes('--browser'))process.exit(0);
(async()=>{
 const playwright=require('playwright');
 const engine=process.env.QGC_BROWSER||'chromium';
 const suite=process.env.QGC_SUITE||'core';
 const round=Number(process.env.QGC_ROUND||1);
 assert.ok(round===1||round===2,'two acceptance rounds only');
 const targetRadius=4990,limitRadius=5000;
 assert.equal(suite,'comprehensive','dedicated 20 km review runs comprehensive flight only');
 console.log('QGC_ACCEPTANCE_ROUND',round,engine,suite);
 assert.ok(['core','layout','region','relay','course','missionRepeat','comprehensive','touch','telemetry','failsafe','courseJourney','practiceTransition','courseIndependent'].includes(suite),'Unsupported test suite');
 assert.ok(['chromium','firefox','webkit'].includes(engine),'Unsupported browser engine');
 const server=http.createServer((req,res)=>{const path=req.url.split('?')[0];if(path==='/tsd-flight-nav.js'){res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8'});res.end(fs.readFileSync('tsd-flight-nav.js','utf8'));return;}if(path!=='/tsd-qgc-mission-lab.html'){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await playwright[engine].launch({headless:true});
 const failed=[];
 try{
  for(const mode of [{width:1366,height:768,mobile:false},{width:390,height:844,mobile:true},{width:844,height:390,mobile:true}]){
   if(suite==='touch'&&(!mode.mobile||engine!=='chromium'))continue;
    // Comprehensive training must also run in portrait and landscape mobile viewports.
   // Firefox Playwright touch emulation suppresses mouse pointer delivery; use responsive mouse coverage, not a claimed touch test.
   const context=await browser.newContext({viewport:{width:mode.width,height:mode.height},isMobile:mode.mobile&&engine!=='firefox',hasTouch:mode.mobile&&engine!=='firefox'});
   await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(String(e)));
   page.on('crash',()=>console.error('PAGE CRASH',engine,suite,mode.width,mode.height));
   page.on('close',()=>console.log('PAGE CLOSED',engine,suite,mode.width,mode.height));
   try{
   await page.addInitScript(()=>{localStorage.setItem('tsd-course-v3','[0,1]');localStorage.setItem('tsd-qgc515-settings','{"defaultAlt":123}');});
   const enterWorkspace=async()=>{
     await page.locator('#courseHome').waitFor({state:'visible'});
     await page.locator('#courseReturn').click();
     await page.locator('#courseHome').waitFor({state:'hidden'});
     await page.locator('#aqTop').waitFor({state:'visible'});
   };
   if(suite==='relay')await page.addInitScript(()=>{
     // Deterministic WebSocket transport fixture installed BEFORE any application script.
     // No native network socket is created. The real application still constructs, authenticates,
     // pings, receives pong, and closes through its unmodified apChannel implementation.
     const expected='wss://tsd-qgc-relay.flydragon103.workers.dev/api/qgc/control';
     const trace=[];Object.defineProperty(window,'__qgcSocketTrace',{value:trace});
     class FixtureSocket {
       static CONNECTING=0;static OPEN=1;static CLOSING=2;static CLOSED=3;
       constructor(url){
         this.url=String(url);this.readyState=0;this.bufferedAmount=0;
         trace.push({event:'construct',url:this.url});
         if(this.url!==expected)throw Error('Unexpected socket target in isolated relay fixture');
         setTimeout(()=>{if(this.readyState!==0)return;this.readyState=1;trace.push({event:'open'});this.onopen?.({type:'open'});},0);
       }
       send(value){
         if(this.readyState!==1)throw Error('Fixture socket not open');
         const d=JSON.parse(value);trace.push({event:'send',type:d.type,role:d.role,id:d.id,key:d.key});
         if(d.type==='ping')setTimeout(()=>{if(this.readyState===1)this.onmessage?.({data:JSON.stringify({type:'pong',t:d.t,now:performance.now()})});},0);
       }
       close(){
         if(this.readyState===3)return;this.readyState=3;trace.push({event:'close'});
         setTimeout(()=>this.onclose?.({type:'close',code:1000}),0);
       }
     }
     Object.defineProperty(window,'WebSocket',{value:FixtureSocket,writable:false,configurable:false});
   });
   await page.goto(origin+'/tsd-qgc-mission-lab.html',{waitUntil:'domcontentloaded',timeout:30000});
   await page.locator('#courseHome').waitFor({state:'visible'});
   const landing=await page.locator('#courseHome').evaluate(root=>{
     const actions=root.querySelector('.course-content .course-actions');
     const buttons=[...actions.querySelectorAll('button')];
     return {title:root.querySelector('h1').textContent.trim(),ids:buttons.map(b=>b.id),width:root.clientWidth,scrollWidth:root.scrollWidth,heights:buttons.map(b=>b.getBoundingClientRect().height),cards:root.querySelectorAll('[data-lesson]').length,cardFont:getComputedStyle(root.querySelector('.course-card span')).fontSize,oldNote:!!root.querySelector('#beReleaseStatus,#bdCourseModes')};
   });
   assert.equal(landing.title,'QGroundControl 임무비행');
   // Verify the latest production common-header script is loaded in the actual application, not blocked by the isolated HTTP test server.
   const safetyLink=page.locator('#courseHome [data-tsd-common-nav] a').filter({hasText:/^비행안전정보$/});
   await safetyLink.waitFor({state:'visible'});
   await page.waitForFunction(()=>document.querySelector('#courseHome [data-tsd-common-nav] a[href$="flight-safety.html"]')?.hasAttribute('aria-controls'));
   if(suite==='course'){
     await safetyLink.click();
     const submenu=page.locator('#courseHome .tsd-flight-nav-menu:not([hidden])');
     await submenu.waitFor({state:'visible'});
     assert.deepEqual(await submenu.locator('a').evaluateAll(links=>links.map(a=>new URL(a.href).pathname)),['/flight-safety.html','/tsd-universal-mission-planner.html']);
     await page.keyboard.press('Escape');
     await submenu.waitFor({state:'hidden'});
     assert.equal(await safetyLink.getAttribute('aria-expanded'),'false');
     console.log('PRODUCTION_COMMON_HEADER_PASS',engine,mode.width);
   }
   assert.deepEqual(landing.ids,['courseFull','courseExam','quickCourseStart','coursePracticeMission','bdCurrentQuick','bdMobileHelp','courseReturn']);
   assert.equal(landing.cards,9);assert.equal(landing.cardFont,'14px');assert.equal(landing.oldNote,false);
   assert.ok(landing.scrollWidth<=landing.width+1,'course landing horizontal overflow');
   assert.ok(landing.heights.every(h=>h>=44),'course button height');
   if(suite==='course')await page.screenshot({path:'qgc-bj-landing-'+engine+'-'+mode.width+'x'+mode.height+'.png'});
   await enterWorkspace();
   await page.locator('#aqTop').waitFor({state:'visible'});
   const state=await page.evaluate(()=>({course:localStorage.getItem('tsd-qgc-prod-v1:tsd-course-v3'),settings:JSON.parse(localStorage.getItem('tsd-qgc-prod-v1:tsd-qgc515-settings')||'{}'),old:localStorage.getItem('tsd-course-v3')}));
   assert.equal(state.course,'[0,1]');assert.equal(state.old,'[0,1]');assert.equal(state.settings.defaultAlt,123);
   for(const id of ['aqCourse','aqQuick','aqQuickCurrent','aqRegion','aqEmergency','aqManual','aqExam','aqLayout','aqResetLayout','tsdPhoneLink'])assert.equal(await page.locator('#'+id).count(),1,'missing or duplicate '+id);
   if(suite==='course'){
     const checkDialog=async(label,cardRequired=false)=>{
       const colors=await page.locator('#dialog').evaluate(root=>{
         const css=el=>({bg:getComputedStyle(el).backgroundColor,fg:getComputedStyle(el).color});
         return {title:css(root.querySelector('.dialoghead')),body:css(root.querySelector('#dialogBody')),cards:[...root.querySelectorAll('#dialogBody .config-card')].map(css),paragraphs:[...root.querySelectorAll('#dialogBody p')].map(css)};
       });
       assert.equal(colors.title.bg,'rgb(229, 239, 255)',label+' header');
       assert.equal(colors.title.fg,'rgb(21, 76, 165)',label+' header text');
       assert.equal(colors.body.bg,'rgb(255, 255, 255)',label+' body');
       if(cardRequired)assert.ok(colors.cards.length>0,label+' nested cards');
       for(const c of colors.cards){assert.equal(c.bg,'rgb(255, 255, 255)',label+' nested card');assert.equal(c.fg,'rgb(22, 39, 67)',label+' nested text');}
       for(const p of colors.paragraphs)assert.equal(p.fg,'rgb(22, 39, 67)',label+' paragraph contrast');
       await page.screenshot({path:'qgc-bj-theme-'+label+'-'+engine+'-'+mode.width+'x'+mode.height+'.png'});
       await page.locator('#closeDialog').click();
     };
     const emergencyColors=await page.evaluate(()=>{
       const sheet=document.getElementById('tsd-mission-guidance-theme-20261202').sheet;
       const read=()=>[...document.querySelectorAll('#emergencyNotice,.emergency-box,.emergency-box *')].map(el=>{const c=getComputedStyle(el);return [c.backgroundColor,c.color,c.borderColor,c.fontSize,c.padding,c.display]});
       const after=read();sheet.disabled=true;const before=read();sheet.disabled=false;return {after,before};
     });
     assert.ok(emergencyColors.before.length>0,'emergency controls present');
     assert.deepEqual(emergencyColors.after,emergencyColors.before,'emergency colors and layout preserved');
     await page.evaluate(()=>showView('plan'));
     await page.locator('#tsdViewHelp').click();
     await checkDialog('plan-help',true);
     await page.evaluate(()=>showScreen('analyze','Log Viewer'));
     await page.locator('#tsdViewHelp').click();
     await checkDialog('analyze-help',true);
     await page.evaluate(()=>showScreen('configure','Summary'));
     const contextHelp=page.locator('details#tsdContextHelp');
     await contextHelp.waitFor({state:'visible'});
     const contextColors=await contextHelp.locator(':scope > summary').evaluate(el=>({bg:getComputedStyle(el).backgroundColor,fg:getComputedStyle(el).color}));
     assert.deepEqual(contextColors,{bg:'rgb(229, 239, 255)',fg:'rgb(21, 76, 165)'});
     await page.screenshot({path:'qgc-bj-theme-config-help-'+engine+'-'+mode.width+'x'+mode.height+'.png'});
     await page.evaluate(()=>showView('fly'));
     // The existing landscape PIP can cover the tutorial control. Exercise the
     // existing camera toggle for the color test; do not alter production layout.
     const cameraWasVisible=await page.locator('#videoPip').isVisible();
     if(mode.width>mode.height&&mode.height<=400&&cameraWasVisible){
       await page.locator('#flyCameraTool').evaluate(el=>el.click());
       await page.locator('#videoPip').waitFor({state:'hidden'});
     }
     await page.locator('#tsdViewHelp').click();
     await checkDialog('fly-help',true);
     if(mode.width>mode.height&&mode.height<=400&&cameraWasVisible){
       await page.locator('#flyCameraTool').evaluate(el=>el.click());
       await page.locator('#videoPip').waitFor({state:'visible'});
     }
     await page.locator('#aqCourse').click();
     await page.locator('#bdMobileHelp').click();
     await checkDialog('mobile-help');
     await enterWorkspace();
     console.log('TSD guidance theme verified '+engine+' '+mode.width+'x'+mode.height);
   }
   // Exercise the real settings UI and persistence, not only migration fixtures.
   if(suite==='core'){
     const key='tsd-qgc-prod-v1:tsd-qgc515-settings';
     const openSettings=async()=>{
       await page.locator('#menuButton').click();
       await page.locator('#menu [data-main="settings"]').click();
       await page.locator('#tsdUiScale').waitFor({state:'visible'});
     };
     const tab=async name=>page.locator('[data-screen-tab="'+name+'"]').click();
     await openSettings();
     await tab('Plan View');
     const alt=page.locator('#settingDefaultAlt');
     assert.equal(await alt.inputValue(),'123','migrated altitude must appear in actual settings UI');
     await alt.fill('145');
     await alt.press('Tab');
     await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).defaultAlt===145,key);
     await alt.fill('3001');
     await alt.press('Tab');
     assert.equal(await alt.inputValue(),'145','invalid altitude must revert');
     assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).defaultAlt,key),145);
     await page.reload({waitUntil:'domcontentloaded'});
     await enterWorkspace();
     await page.locator('#aqTop').waitFor({state:'visible'});
     await openSettings();
     await tab('Plan View');
     assert.equal(await page.locator('#settingDefaultAlt').inputValue(),'145','changed altitude must survive reload');
     assert.equal(await page.evaluate(()=>localStorage.getItem('tsd-qgc515-settings')),'{"defaultAlt":123}','legacy source must remain unchanged');
     // Verify actual controls, combined persistence and runtime application across reload.
     await tab('General');
     await page.locator('#tsdUiScale').selectOption('110');
     await tab('Fly View');
     const follow=page.locator('#followAircraft');
     const desiredFollow=!(await follow.isChecked());
     await follow.setChecked(desiredFollow);
     await tab('Video');
     const camera=page.locator('#cameraEnabled');
     const desiredCamera=!(await camera.isChecked());
     await camera.setChecked(desiredCamera);
     const verifyNative=async()=> {
       const actual=await page.evaluate(k=>({stored:JSON.parse(localStorage.getItem(k)),follow:lab.settings.follow,camera:lab.camera,scale:document.body.style.getPropertyValue('--tsd-ui-scale')}),key);
       assert.equal(actual.stored.defaultAlt,145,'other settings must preserve altitude');
       assert.equal(actual.stored.uiScale,110);
       assert.equal(actual.stored.follow,desiredFollow);
       assert.equal(actual.stored.camera,desiredCamera);
       assert.equal(actual.follow,desiredFollow);
       assert.equal(actual.camera,desiredCamera);
       assert.equal(actual.scale,'1.1');
     };
     await verifyNative();
     await page.reload({waitUntil:'domcontentloaded'});
     await enterWorkspace();
     await page.locator('#aqTop').waitFor({state:'visible'});
     await verifyNative();
     await openSettings();
     assert.equal(await page.locator('#tsdUiScale').inputValue(),'110');
     await tab('Fly View');
     assert.equal(await page.locator('#followAircraft').isChecked(),desiredFollow);
     await tab('Video');
     assert.equal(await page.locator('#cameraEnabled').isChecked(),desiredCamera);
     await tab('General');
     await page.locator('#tsdUiScale').selectOption('100');
     await tab('Plan View');
     console.log('SETTINGS SCALE FOLLOW CAMERA SAVE RELOAD PASS',engine,mode.width,mode.height);
     // Test valid storage boundaries and reject malformed/out-of-range stored values.
     const defaultAltitude=await page.evaluate(()=>String(plan.points[0].alt));
     for(const [value,expected,label] of [
       [10,'10','minimum valid altitude'],
       [3000,'3000','maximum valid altitude'],
       [9,defaultAltitude,'below-minimum stored altitude'],
       [3001,defaultAltitude,'above-maximum stored altitude'],
       ['145',defaultAltitude,'string-typed stored altitude'],
       [null,defaultAltitude,'null stored altitude']
     ]){
       await page.evaluate(({k,v})=>localStorage.setItem(k,JSON.stringify({defaultAlt:v})),{k:key,v:value});
       await page.reload({waitUntil:'domcontentloaded'});
       await enterWorkspace();
       await page.locator('#aqTop').waitFor({state:'visible'});
       await openSettings();
       await tab('Plan View');
       assert.equal(await page.locator('#settingDefaultAlt').inputValue(),expected,label);
     }
     await page.evaluate(k=>localStorage.setItem(k,'{"defaultAlt":'),key);
     await page.reload({waitUntil:'domcontentloaded'});
     await enterWorkspace();
     await page.locator('#aqTop').waitFor({state:'visible'});
     await openSettings();
     await tab('Plan View');
     assert.equal(await page.locator('#settingDefaultAlt').inputValue(),defaultAltitude,'malformed stored JSON must fall back safely');
     assert.equal(await page.evaluate(()=>localStorage.getItem('tsd-qgc515-settings')),'{"defaultAlt":123}','legacy source must remain unchanged after boundary tests');
     // The saved default must govern every supported waypoint-creation path.
     await page.evaluate(k=>localStorage.setItem(k,JSON.stringify({defaultAlt:145})),key);
     await page.reload({waitUntil:'domcontentloaded'});
     await enterWorkspace();
     await page.locator('#aqTop').waitFor({state:'visible'});
     // Settings opens a full-screen pane that covers the header navigation; use the same app view transition as its nav control.
     await page.evaluate(()=>showView('plan'));
     await page.waitForFunction(()=>document.body.dataset.view==='plan'&&document.getElementById('screenPane').classList.contains('hidden'));
     const beforeMapAdd=await page.evaluate(()=>plan.points.length);
     await page.locator('#waypointTool').click();
     await page.evaluate(()=>map.fire('click',{latlng:L.latLng(37.523,127.462)}));
     const mapAdded=await page.evaluate(()=>({count:plan.points.length,alt:plan.points.at(-1).alt}));
     assert.equal(mapAdded.count,beforeMapAdd+1,'map click must add exactly one waypoint');
     assert.equal(mapAdded.alt,145,'map-added waypoint must use saved default altitude');
     const beforeCoordinateAdd=await page.evaluate(()=>plan.points.length);
     // The live coordinateAdd handler opens coordinateDialog; test its actual DD fields and append action.
     await page.evaluate(()=>document.getElementById('coordinateAdd').click());
     await page.locator('#cLat').fill('37.524');
     await page.locator('#cLng').fill('127.463');
     await page.locator('#appendCoordinate').click();
     const coordinateResult=await page.evaluate(()=>({count:plan.points.length,alt:plan.points.at(-1).alt}));
     assert.equal(coordinateResult.count,beforeCoordinateAdd+1,'coordinate dialog must add exactly one waypoint');
     assert.equal(coordinateResult.alt,145,'coordinate-dialog waypoint must use saved default altitude');
     console.log('DEFAULT MISSION ALTITUDE APPLIED TO MAP + COORDINATE WAYPOINTS PASS',engine,mode.width,mode.height);
     console.log('SETTINGS ALTITUDE SAVE INVALID REJECT RELOAD + BOUNDARY STORAGE PASS',engine,mode.width,mode.height);
     await page.reload({waitUntil:'domcontentloaded'});
     await enterWorkspace();
     await page.locator('#aqTop').waitFor({state:'visible'});
   }
   // Long route acceptance uses actual public mission editor controls and leaves production source untouched.
   const extendAcceptanceRoute=async()=>{
     const home=await page.evaluate(()=>{const h=plan.points[0],p=plan.points.at(-1);return {lat:h.lat,lng:h.lng,count:plan.points.length,bearing:Math.atan2((p.lng-h.lng)*Math.cos(h.lat*Math.PI/180),p.lat-h.lat)};});
     assert.equal(home.count,3,'initial home and two map-added waypoints');
     // Current QGC 5.1.5 editor uses persistent tree summaries, not the legacy panel tabs.
     if(await page.locator('#editorToggle').getAttribute('aria-expanded')==='false')await page.locator('#editorToggle').click();
     await page.locator('#fenceTree > summary').click();
     await page.locator('#fenceRadius').waitFor({state:'visible'});
     await page.locator('#fenceRadius').fill(String(limitRadius));
     await page.locator('#fenceRadius').press('Tab');
     await page.waitForFunction(v=>plan.fence.enabled&&plan.fence.radius===v,limitRadius);
     await page.locator('#missionItems > summary').click();
     await page.locator('#coordinateAdd').waitFor({state:'visible'});
     const defaults=page.locator('#planPanel details.settings');
     if(await defaults.getAttribute('open')===null)await defaults.locator('summary').click();
     await page.locator('#cruise').fill('20');
     await page.locator('#cruise').press('Tab');
     await page.waitForFunction(()=>plan.speed===20);
     // Retain the two real map-added points, then use the public waypoint editor to
     // normalize their coordinates. Landscape viewport geometry must not add a detour.
     const corridor=radius=>({lat:home.lat+radius*Math.cos(home.bearing)/111195,lng:home.lng+radius*Math.sin(home.bearing)/(111195*Math.cos(home.lat*Math.PI/180))});
     for(let i=1;i<=2;i++){
       await page.locator('#waypoints .wphead[data-index="'+i+'"]').click();
       const q=corridor(i*200);
       for(const field of ['lat','lng']){
         const value=Number(q[field].toFixed(6));
         const input=page.locator('#waypoints input[data-index="'+i+'"][data-field="'+field+'"]');
         // The editor displays six decimals. A coordinate already displayed at the
         // requested precision need not emit a change event (e.g. due north/south).
         const before=await page.evaluate(({i,field})=>plan.points[i][field],{i,field});
         if(Math.abs(before-value)>0.00000051){
           await input.fill(value.toFixed(6));
           await input.press('Tab');
         }
         const actual=await page.evaluate(({i,field})=>plan.points[i][field],{i,field});
         console.log('LONG_ROUTE_COORD_EDIT',round,engine,suite,mode.width,JSON.stringify({i,field,before,value,actual}));
         assert.ok(Math.abs(actual-value)<=0.00000051,'waypoint coordinate matches editor precision: '+JSON.stringify({i,field,before,value,actual}));
       }
     }
     const prefix=await page.evaluate(()=>{const p=plan.points;return {first:M.distance(p[0],p[1]),second:M.distance(p[0],p[2]),length:M.distance(p[0],p[1])+M.distance(p[1],p[2])};});
     assert.ok(Math.abs(prefix.first-200)<2&&Math.abs(prefix.second-400)<2&&prefix.length<402,'two edited points form the same radial corridor');
     for(let i=0;i<10;i++){
       // Closely spaced distinct positions in a virtual radial corridor. All distances are measured below.
       // Two out-and-back traversals, distinct waypoints, all inside 5 km.
       const {lat,lng}=corridor([2400,4970,2500,20,2300,4700,4870,4990,2600,90][i]);
       await page.locator('#coordinateAdd').click();
       await page.locator('#cLat').fill(lat.toFixed(7));
       await page.locator('#cLng').fill(lng.toFixed(7));
       await page.locator('#appendCoordinate').click();
       await page.locator('#dialog').waitFor({state:'hidden'});
       await page.waitForFunction(n=>plan.points.length===n,home.count+i+1);
     }
     const evidence=await page.evaluate(()=>({count:plan.points.length-1,radii:plan.points.slice(1).map(p=>M.distance(plan.points[0],p)),fence:plan.fence.radius,speed:plan.speed,unique:new Set(plan.points.map(p=>p.lat+','+p.lng)).size,total:M.validate(plan,heights()).total,validation:M.validate(plan,heights()).errors}));
     const farthest=Math.max(...evidence.radii);
     assert.equal(evidence.count,12,'12 mission waypoints excluding home');
     assert.equal(evidence.unique,13,'all waypoints distinct');
     assert.ok(farthest>=2000&&farthest<=5000&&Math.abs(farthest-targetRadius)<30,'maximum actual radius within 2-5 km and round target');
     assert.ok(evidence.radii.every(d=>d<=evidence.fence),'all points inside enabled geofence');
     console.log('LONG_ROUTE_GEOMETRY',round,engine,suite,JSON.stringify(evidence));
     assert.ok(evidence.total>=19800&&evidence.total<=20000,'near-20 km cumulative flight must remain inside the experimental cap');
     const actualPlan=await page.evaluate(()=>JSON.parse(JSON.stringify(plan)));
     assert.ok(oldMath.validate(actualPlan,null).errors.includes('데모 경로는 10km 이내로 설정하세요.'),'unchanged original rejects the same route');
     const bounds=await page.evaluate(({lat,lng,bearing})=>{
       const base=JSON.parse(JSON.stringify(plan));base.end='rtl';
       const boundary=target=>{
         let lo=92,hi=600,trial;
         for(let i=0;i<45;i++){
           const r=(lo+hi)/2;
           trial=JSON.parse(JSON.stringify(base));
           trial.points.push({...base.points[0],lat:lat+r*Math.cos(bearing)/111195,lng:lng+r*Math.sin(bearing)/(111195*Math.cos(lat*Math.PI/180))});
           const total=M.validate(trial,null).total;
           if(total<target)lo=r;else hi=r;
         }
         const v=M.validate(trial,null),sample=M.samples(trial);
         const terrain={...trial,mode:'terrain'};
         const syntheticHeights=sample.map(()=>0);
         return {target,total:v.total,errors:v.errors,radius:Math.max(...trial.points.map(p=>M.distance(trial.points[0],p))),samples:sample.length,terrainErrors:M.validate(terrain,syntheticHeights).errors};
       };
       return {under:boundary(19999),over:boundary(20001)};
     },home);
     assert.ok(Math.abs(bounds.under.total-19999)<.1&&Math.abs(bounds.over.total-20001)<.1);
     assert.ok(bounds.under.radius<=5000&&bounds.over.radius<=5000);
     assert.deepEqual(bounds.under.errors,[]);
     assert.deepEqual(bounds.under.terrainErrors,[]);
     assert.deepEqual(bounds.over.errors,['데모 경로는 20km 이내로 설정하세요.']);
     assert.deepEqual(bounds.over.terrainErrors,['데모 경로는 20km 이내로 설정하세요.']);
     console.log('20KM_LIMIT_BOUNDARY_PASS',engine,mode.width,mode.height,JSON.stringify(bounds),'synthetic terrain heights only');
     assert.deepEqual(evidence.validation,[],'long route passes mission validation');
     console.log('LONG_ROUTE_PLAN_PASS',round,engine,suite,mode.width,mode.height,JSON.stringify({count:evidence.count,farthest,geofence:evidence.fence,speed:evidence.speed}));
   };
   // Independent suites use fresh browser contexts; failures cannot skip other feature suites.
   if(suite!=='core'){
     const quick=async()=>{await page.locator('#aqQuick').click();await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});};
     const layoutKey='tsd-qgc-prod-v1:tsd-qgc-aq-layout-v1';
     if(suite==='missionRepeat'||suite==='touch'){
       await quick();
       const snapshot=()=>page.evaluate(()=>({plan:JSON.parse(JSON.stringify(uploaded.plan)),params:JSON.parse(JSON.stringify(window.TSDPractice.practice.params)),stack:window.TSDPractice.practice.stack,device:window.TSDPractice.practice.device,settings:JSON.parse(JSON.stringify(lab.settings))}));
       const original=await snapshot();
       assert.ok(original.plan.points.length>=3,'multi-waypoint mission required');
       const prompt=page.locator('#tsdMissionPrompt');
       const confirm=async()=>{
         const knob=page.locator('#confirmHold');await knob.waitFor({state:'visible'});
         await knob.scrollIntoViewIfNeeded();
         const b=await knob.boundingBox(),travel=await knob.evaluate(el=>el.parentElement.clientWidth-el.offsetWidth-8);
         assert.ok(b&&travel>0);
         await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
         await page.mouse.move(b.x+b.width/2+travel+2,b.y+b.height/2,{steps:12});
         assert.equal(await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress')),'100%');
         await page.mouse.up();await page.locator('#dialog').waitFor({state:'hidden'});
       };
       const speedUp=async()=>{
         await page.locator('#aqEmergency').click();
         await page.locator('#timeScale').selectOption('10');
         await page.locator('#closeFlyDrawer').click();
       };
       for(let attempt=1;attempt<=2;attempt++){
         await speedUp();
         await prompt.click();
         if(attempt===1){
           if(suite!=='touch'){await confirm();}
           else {
             const knob=page.locator('#confirmHold');await knob.waitFor({state:'visible'});await knob.scrollIntoViewIfNeeded();
             const cdp=await context.newCDPSession(page);
             try{
               await knob.evaluate(el=>{window.__qgcTouchEvents=[];for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])el.addEventListener(type,e=>window.__qgcTouchEvents.push({type,pointerType:e.pointerType,isTrusted:e.isTrusted}));});
               const drag=async(fraction,finish)=>{
                 const b=await knob.boundingBox(),travel=await knob.evaluate(el=>el.parentElement.clientWidth-el.offsetWidth-8);
                 assert.ok(b&&travel>0);const x=b.x+b.width/2,y=b.y+b.height/2;
                 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
                 for(let i=1;i<=12;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+travel*fraction*i/12,y,id:1}]});
                 const progress=await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress'));
                 if(fraction>=1)assert.equal(progress,'100%','touch reaches right end');else assert.ok(parseInt(progress,10)>0&&parseInt(progress,10)<98,'partial drag must remain partial');
                 assert.equal(await page.locator('#dialog').isVisible(),true,'must not confirm before release');
                 await cdp.send('Input.dispatchTouchEvent',{type:finish,touchPoints:[]});
               };
               await drag(.45,'touchEnd');assert.equal(await page.locator('#dialog').isVisible(),true,'partial release must not execute');
               assert.equal(await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress')),'0%');
               await drag(1.01,'touchCancel');assert.equal(await page.locator('#dialog').isVisible(),true,'cancel at 100% must not execute');
               assert.equal(await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress')),'0%');
               await drag(1.01,'touchEnd');await page.locator('#dialog').waitFor({state:'hidden'});
               const events=await page.evaluate(()=>window.__qgcTouchEvents);
               for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])assert.ok(events.some(e=>e.type===type&&e.pointerType==='touch'&&e.isTrusted),'trusted emulated touch '+type);
               console.log('TOUCH EMULATION '+JSON.stringify({viewport:mode,events:events.length,partialReleaseBlocked:true,cancelBlocked:true,fullReleaseConfirmed:true}));
             }finally{await cdp.detach();}
           }
         }else{
           const knob=page.getByRole('button',{name:'명령 확인 슬라이더'});
           await knob.waitFor({state:'visible'});
           const help=page.locator('#aqConfirmHelp');
           assert.equal(await help.isVisible(),true,'keyboard instructions must be visible');
           assert.match(await help.textContent(),/오른쪽 방향키를 길게 눌러 끝까지 이동한 뒤 Enter/);
           assert.equal(await knob.getAttribute('aria-describedby'),'aqConfirmHelp');
           // Repeated keydown events without keyup model holding the arrow key.
           for(let step=0;step<10;step++)await page.keyboard.down('ArrowRight');
           await page.keyboard.up('ArrowRight');
           const progress=await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress'));
           assert.equal(progress,'100%','keyboard must reach the end');
           await knob.press('Enter');
           await page.locator('#dialog').waitFor({state:'hidden'});
         }
         await page.waitForFunction(()=>flight?.active&&flight.mode==='MISSION'&&armed);
         await page.waitForFunction(()=>flight?.active&&flight.passed.size>=1,{},{timeout:120000});
         await page.locator('#keepPlan').waitFor({state:'visible',timeout:180000});
         const outcome=await page.evaluate(()=>({active:flight.active,armed,complete,passed:[...flight.passed].sort((a,b)=>a-b),photos,battery,mode:flight.mode,elapsed:flight.elapsed,alt:flight.pos.z,ground:flight.landZ??flight.homeZ}));
         assert.equal(outcome.active,false);assert.equal(outcome.armed,false);assert.equal(outcome.complete,true);assert.equal(outcome.mode,'COMPLETE');
         assert.deepEqual(outcome.passed,original.plan.points.slice(1).map((_,i)=>i+1),'every planned waypoint must be reached');
         assert.equal(outcome.photos,original.plan.points.slice(1).filter(p=>p.photo).length,'all scheduled simulated photos');
         assert.ok(Math.abs(outcome.alt-outcome.ground)<.1&&outcome.elapsed>0&&outcome.battery<100,'actual simulated landing and battery consumption');
         assert.deepEqual(await snapshot(),original,'mission and configuration must remain identical');
         console.log('MISSION COMPLETE '+attempt+' '+JSON.stringify(outcome));
         if(attempt===1){
           await page.locator('#repeatSameMission').click();
           await page.locator('#replaceRepeatBattery').check();
           await page.locator('#repeatOpenChecks').click();
           const groups=page.locator('#qgcChecks .qgc-check-group');
           assert.equal(await groups.count(),3);
           for(let j=0;j<3;j++){
             const group=groups.nth(j);
             if(!(await group.getAttribute('open')!==null))await group.locator('summary').click();
             const boxes=group.locator('input[data-qgc-check]');
             for(let i=0;i<await boxes.count();i++){
               const box=boxes.nth(i);
               if(await box.isEnabled()&&await box.isVisible())await box.check();
             }
           }
           assert.equal(await page.locator('#qgcChecklistStatus').textContent(),'통과','all preflight checklist groups must actually pass');
           await page.locator('#qgcCheckClose').click();
           await prompt.waitFor({state:'visible'});
           assert.deepEqual(await snapshot(),original,'repeat must preserve uploaded mission and configuration');
         }else{
           await page.locator('#keepPlan').click();
         }
       }
     }
     if(suite==='telemetry'){
       await quick();
       const panel=page.locator('#osdPanel');
       await page.waitForFunction(()=>document.getElementById('osdPanel').dataset.auRx==='live');
       const prompt=page.locator('#tsdMissionPrompt');
       await prompt.click();
       const knob=page.locator('#confirmHold');
       await knob.waitFor({state:'visible'});
       await knob.focus();
       for(let i=0;i<10;i++)await page.keyboard.down('ArrowRight');
       await page.keyboard.up('ArrowRight');
       await knob.press('Enter');
       await page.waitForFunction(()=>flight?.active&&armed);
       await page.waitForFunction(()=>lastTelemetry?.elapsed>1);
       await page.locator('#aqEmergency').click();
       await page.locator('#linkLoss').click();
       await page.waitForFunction(()=>document.getElementById('osdPanel').dataset.auRx==='stale');
       const frozen=await page.evaluate(()=>JSON.stringify(lastTelemetry));
       assert.match(await panel.textContent(),/LAST RX/);
       const elapsed=await page.evaluate(()=>flight.elapsed);
       await page.waitForFunction(t=>flight.elapsed>t+1,elapsed);
       assert.equal(await page.evaluate(()=>JSON.stringify(lastTelemetry)),frozen,'last received sample must remain frozen while simulation advances');
       await page.locator('#recover').click();
       await page.waitForFunction(()=>document.getElementById('osdPanel').dataset.auRx==='live');
       assert.notEqual(await page.evaluate(()=>JSON.stringify(lastTelemetry)),frozen,'recovery must refresh sample');
       assert.match(await panel.textContent(),/LIVE/);
       const states=await page.evaluate(()=>{
         const sample=lastTelemetry;
         const fail=()=>{throw Error('receiver must not sample offline or disconnected link');};
         return {offline:auReceive(sample,{connected:false,link:true},fail),missing:auReceive(null,{connected:true,link:false},fail),invalid:auReceive(sample,{connected:true,link:true},()=>({...sample,battery:NaN})),valid:auReceive(sample,{connected:true,link:true},()=>sample)};
       });
       assert.deepEqual(states.offline,{kind:'offline',sample:null});
       assert.deepEqual(states.missing,{kind:'missing',sample:null});
       assert.equal(states.invalid.kind,'stale');assert.equal(states.valid.kind,'live');
       assert.deepEqual(states.invalid.sample,states.valid.sample);
       console.log('TELEMETRY live/stale/frozen/recovered/offline/missing/invalid verified');
       // Repeated communication interruptions must freeze each new sample independently.
       for(let cycle=1;cycle<=3;cycle++){
         await page.locator('#linkLoss').click();
         await page.waitForFunction(()=>document.getElementById('osdPanel').dataset.auRx==='stale');
         const before=await page.evaluate(()=>({sample:JSON.stringify(lastTelemetry),elapsed:flight.elapsed}));
         await page.waitForFunction(t=>flight.elapsed>t+.5,before.elapsed);
         assert.equal(await page.evaluate(()=>JSON.stringify(lastTelemetry)),before.sample,'cycle '+cycle+' frozen sample');
         await page.locator('#recover').click();
         await page.waitForFunction(()=>document.getElementById('osdPanel').dataset.auRx==='live');
         await page.waitForFunction(old=>JSON.stringify(lastTelemetry)!==old,before.sample);
         assert.match(await panel.textContent(),/LIVE/);
         console.log('TELEMETRY RECONNECT PASS '+engine+' '+mode.width+'x'+mode.height+' cycle '+cycle);
       }
       // Keep the actual close interaction mandatory; distinguish browser crashes from UI failures.
       await page.locator('#closeFlyDrawer').click({timeout:10000});
       await page.locator('#closeFlyDrawer').waitFor({state:'hidden',timeout:10000});
     }
     if(suite==='failsafe'){
       await quick();
       const policy=await page.evaluate(()=>TSDPractice.getPolicy());
       assert.equal(policy.linkAction,'rtl','default data-link loss action must be RTL');
       assert.equal(policy.linkTime,5,'default data-link loss timeout must be five seconds');
       await page.locator('#aqEmergency').click();
       await page.locator('#timeScale').selectOption('10');
       await page.locator('#closeFlyDrawer').click();
       await page.locator('#tsdMissionPrompt').click();
       const knob=page.locator('#confirmHold');
       await knob.waitFor({state:'visible'});
       await knob.focus();
       for(let i=0;i<10;i++)await page.keyboard.down('ArrowRight');
       await page.keyboard.up('ArrowRight');
       await knob.press('Enter');
       await page.waitForFunction(()=>flight?.active&&armed&&flight.mode==='MISSION');
       await page.waitForFunction(()=>flight.elapsed>1);
       await page.locator('#aqEmergency').click();
       await page.locator('#linkLoss').click();
       await page.waitForFunction(()=>!linkOK&&document.getElementById('link').textContent.includes('LOST'));
       await page.waitForFunction(()=>flight?.mode==='RETURN',null,{timeout:15000});
       const triggered=await page.evaluate(()=>({mode:flight.mode,active:flight.active,armed,outcome:flight.outcome,linkOK,linkTime:flight.linkTime}));
       assert.equal(triggered.mode,'RETURN','data-link timeout must initiate RTL');
       assert.equal(triggered.active,true,'RTL must keep the simulated aircraft active');
       assert.equal(triggered.armed,true,'RTL must not disarm in flight');
       assert.equal(triggered.linkOK,false,'failsafe must not pretend the link recovered');
       assert.match(triggered.outcome,/데이터 링크 손실 페일세이프/);
       await page.locator('#recover').click();
       await page.waitForFunction(()=>linkOK&&document.getElementById('link').textContent.includes('100%'));
       const recovered=await page.evaluate(()=>({mode:flight.mode,active:flight.active,armed,outcome:flight.outcome,linkOK}));
       assert.ok(['RETURN','LAND','COMPLETE'].includes(recovered.mode),'link recovery must not silently resume the mission');
       assert.notEqual(recovered.mode,'MISSION','recovery must not restart the interrupted mission');
       assert.equal(recovered.linkOK,true);
       assert.match(recovered.outcome,/데이터 링크 손실 페일세이프/);
       await page.waitForFunction(()=>flight?.mode==='COMPLETE'&&!flight.active&&!armed,null,{timeout:90000});
       const final=await page.evaluate(()=>({mode:flight.mode,active:flight.active,armed,complete,outcome:flight.outcome,alt:flight.pos.z,homeZ:flight.homeZ}));
       assert.equal(final.mode,'COMPLETE');
       assert.equal(final.active,false);
       assert.equal(final.armed,false);
       assert.equal(final.complete,true);
       assert.match(final.outcome,/데이터 링크 손실 페일세이프/);
       console.log('FAILSAFE LINK-LOSS AUTO RTL PASS '+engine+' '+mode.width+'x'+mode.height,JSON.stringify({policy,triggered,recovered,final}));
     }
     if(suite==='layout'){
       await quick();
       await page.locator('#aqLayout').click();
       const panel=page.locator('#instrument');
       await panel.waitFor({state:'visible'});
       const drag=async(x,y,dx,dy)=>{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:10});await page.mouse.up();};
       const original=await panel.boundingBox();assert.ok(original);
       const geometry=()=>panel.evaluate(el=>{const r=el.getBoundingClientRect(),b=el.offsetParent.getBoundingClientRect();return {x:r.left-b.left,y:r.top-b.top,w:r.width,h:r.height,bw:b.width,bh:b.height,left:r.left,top:r.top};});
       const initial=await geometry();
       const hit=async(x,y)=>page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('#instrument')?.id,{x,y});
       const cx=original.x+original.width/2,cy=original.y+original.height/2;
       console.log('layout hit diagnostics',JSON.stringify(await page.evaluate(({x,y})=>{const el=document.getElementById('instrument'),b=el.offsetParent;return {viewport:[innerWidth,innerHeight],point:[x,y],panel:el.getBoundingClientRect().toJSON(),container:b.getBoundingClientRect().toJSON(),minHeight:getComputedStyle(b).minHeight,stack:document.elementsFromPoint(x,y).slice(0,8).map(n=>({id:n.id,tag:n.tagName,z:getComputedStyle(n).zIndex}))};},{x:cx,y:cy})));
       assert.equal(await hit(cx,cy),'instrument','edit mode must expose panel above competing overlays');
       // Move inward from the default bottom-right edge, leaving space for growth.
       const dx=initial.x>=45?-40:40,dy=initial.y>=45?-40:40;
       await drag(cx,cy,dx,dy);
       await page.waitForFunction(k=>Boolean(JSON.parse(localStorage.getItem(k)||'{}').instrument),layoutKey);
       const moved=await geometry();
       assert.ok(Math.abs(moved.x-initial.x)>5||Math.abs(moved.y-initial.y)>5,'actual panel must move');
       const before=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).instrument,layoutKey);
       const rx=moved.left+moved.w-7,ry=moved.top+moved.h-7;
       assert.equal(await hit(rx,ry),'instrument','resize handle must receive pointer');
       const growX=moved.bw-moved.x-moved.w>=15?20:-20;
       const growY=moved.bh-moved.y-moved.h>=15?20:-20;
       await drag(rx,ry,growX,growY);
       const after=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).instrument,layoutKey);
       assert.ok(Math.abs(after.w-before.w)>5||Math.abs(after.h-before.h)>5,'actual panel must resize');
       console.log('layout geometry',JSON.stringify({initial,moved,before,after}));
       await page.locator('#aqLayout').click();
       await page.reload({waitUntil:'domcontentloaded'});
       await enterWorkspace();
       await quick(); // restore equivalent UI state, not disconnected startup geometry
       await panel.waitFor({state:'visible'});
       const stored=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).instrument,layoutKey);
       assert.deepEqual(stored,after,'layout record survives reload');
       const verifyFit=async()=>page.waitForFunction(saved=>{
         const el=document.getElementById('instrument'),r=el.getBoundingClientRect(),b=el.offsetParent.getBoundingClientRect();
         const w=Math.min(b.width,Math.max(Math.min(96,b.width),saved.w*b.width/saved.bw));
         const h=Math.min(b.height,Math.max(Math.min(64,b.height),saved.h*b.height/saved.bh));
         const x=Math.min(b.width-w,Math.max(0,saved.x*b.width/saved.bw));
         const y=Math.min(b.height-h,Math.max(0,saved.y*b.height/saved.bh));
         return [r.width-w,r.height-h,r.left-b.left-x,r.top-b.top-y].every(d=>Math.abs(d)<=3);
       },after,{timeout:5000});
       await verifyFit();
       await page.setViewportSize({width:mode.height,height:mode.width});
       await verifyFit();
       const rotated=await geometry();
       assert.ok(rotated.x>=-2&&rotated.y>=-2&&rotated.x+rotated.w<=rotated.bw+2&&rotated.y+rotated.h<=rotated.bh+2,'rotated panel inside map container');
       await page.locator('#aqResetLayout').click();
       assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)||'{}'),layoutKey),{},'reset clears only layout');
       await page.setViewportSize({width:mode.width,height:mode.height});
       await page.locator('#menuButton').click();
       await page.locator('#menu [data-main="plan"]').click();
       await page.waitForFunction(()=>view==='plan'&&!lab.screen);
       const planToolbar=await page.locator('#planTools').evaluate(el=>({scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,overflowY:getComputedStyle(el).overflowY}));
       assert.ok(planToolbar.clientHeight>0,'plan tool strip must remain visible');
       if(mode.mobile&&planToolbar.scrollHeight>planToolbar.clientHeight)assert.ok(['auto','scroll'].includes(planToolbar.overflowY),'mobile plan tool strip must scroll');
       await page.locator('#landTool').scrollIntoViewIfNeeded();
       await page.locator('#landTool').click();
       assert.equal(await page.evaluate(()=>plan.end),'land','mobile/desktop Land tool must select last-point landing');
       await page.locator('#returnTool').scrollIntoViewIfNeeded();
       await page.locator('#returnTool').click();
       assert.equal(await page.evaluate(()=>plan.end),'rtl','Return tool must restore home return');
     }
     if(suite==='region'){
       await quick();await page.locator('#aqRegion').click();
       await page.locator('#aqLat').fill('90');await page.locator('#aqLng').fill('127.1');
       await page.locator('#aqRegionGo').click();
       assert.equal(await page.locator('#dialog').isVisible(),true,'invalid latitude must be rejected');
       await page.locator('#aqLat').fill('37.74');await page.locator('#aqRegionGo').click();
       await page.locator('#dialog').waitFor({state:'hidden'});
       await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});
       const route=await page.evaluate(()=>({mode:plan.mode,points:plan.points.map(p=>({lat:p.lat,lng:p.lng,alt:p.alt}))}));
       assert.equal(route.mode,'relative');assert.ok(route.points.length>=2);
       assert.ok(Math.abs(route.points[0].lat-37.74)<1e-6&&Math.abs(route.points[0].lng-127.1)<1e-6,'new home matches requested coordinates');
       assert.ok(route.points.every(p=>Number.isFinite(p.alt)&&p.alt===40),'relative sample heights preserved');
     }
     if(suite==='relay'){
       const health='**/api/qgc/health';
       await page.route(health,r=>r.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({service:'tsd-qgc-relay',protocol:1,ready:false})}));
       await page.locator('#tsdPhoneLink').click();
       await page.waitForFunction(()=>document.getElementById('qyInfo').textContent.includes('인증 설정'));
       assert.equal(await page.locator('#qzCreate').isEnabled(),false);
       assert.equal(await page.locator('#qyApprove').isEnabled(),false);
       await page.unroute(health);
       await page.route(health,r=>r.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({service:'tsd-qgc-relay',protocol:1,ready:true})}));
       await page.locator('#qzRetry').click();
       await page.waitForFunction(()=>!document.getElementById('qzCreate').disabled);
       assert.equal(await page.locator('#qyApprove').isEnabled(),false,'healthy relay alone cannot grant control');
       await page.locator('#qyClose').click();
       await page.locator('#tsdPhoneDialog').waitFor({state:'hidden'});
       await page.unroute(health);
       await page.route(health,r=>r.abort());
       await page.locator('#tsdPhoneLink').click();
       await page.waitForFunction(()=>document.getElementById('qyInfo').textContent.includes('접속할 수 없습니다'));
       assert.equal(await page.locator('#qzCreate').isEnabled(),false);
       await page.locator('#qyClose').click();
       // Exercise the real PC UI against a strictly intercepted, synthetic Relay.
       // This is not a real QR scan, live authentication, phone or aircraft test.
       const relayOrigin='https://tsd-qgc-relay.flydragon103.workers.dev';
       const api=relayOrigin+'/api/qgc';
       const cors={'access-control-allow-origin':'*','access-control-allow-headers':'content-type','access-control-allow-methods':'GET, POST, OPTIONS'};
       const qrFixture='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=';
       let issued=0,policy='deny',peer=false,seq=0,hostState=null,nextCommand=null,servedCommand=0;
       const calls=[],revoked=[];
       await page.unroute(health);
       await page.route(health,route=>route.fulfill({status:200,contentType:'application/json',headers:cors,body:JSON.stringify({service:'tsd-qgc-relay',protocol:1,ready:true})}));
       await page.route(api,async route=>{
         const req=route.request();
         if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
         const d=req.postDataJSON();calls.push(d.action);
         const reply=(body,status=200)=>route.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(body)});
         if(d.action==='create'){
           assert.equal(d.password,'fixture-not-a-real-password');
           if(policy==='deny')return reply({error:'fixture denied'},403);
           const id=(++issued).toString(16).padStart(32,'0');
           return reply({id,hostKey:'fixture-host-'+issued,qr:qrFixture,invite:(policy==='foreign'?'https://unapproved.invalid':relayOrigin)+'/?fixture='+id,pin:'입력 불필요'});
         }
         if(d.action==='host'){
           hostState=d.state;
           if(!peer)return reply({peerAge:99999});
           const command=nextCommand;nextCommand=null;
           if(command)servedCommand=command.seq;
           return reply({peerAge:0,packet:{seq:++seq,age:0,axes:[0,0,0,0],run:false,command}});
         }
         if(d.action==='revoke'){revoked.push(d.id);return reply({ok:true});}
         return reply({error:'unexpected fixture action'},400);
       });
       const expectSocket=async(id,key)=>{
         await page.waitForFunction(({id,key})=>window.__qgcSocketTrace.some(e=>e.event==='send'&&e.type==='auth'&&e.role==='host'&&e.id===id&&e.key===key),{id,key},{timeout:5000});
         const trace=await page.evaluate(()=>window.__qgcSocketTrace.slice());
         assert.ok(trace.some(e=>e.event==='construct'&&e.url===relayOrigin.replace('https:','wss:')+'/api/qgc/control'),'actual PC WebSocket target');
         assert.ok(trace.some(e=>e.event==='send'&&e.type==='ping'),'actual PC clock synchronization ping');
       };
       const pcOpen=async()=>{await page.locator('#tsdPhoneLink').click();await page.locator('#tsdPhoneDialog').waitFor({state:'visible'});};
       const submit=async()=>{await page.waitForFunction(()=>!document.getElementById('qzCreate').disabled);await page.locator('#qyPassword').fill('fixture-not-a-real-password');await page.locator('#qzCreate').click();};
       await pcOpen();await submit();
       await page.waitForFunction(()=>document.getElementById('qyInfo').textContent.includes('fixture denied'));
       assert.equal(await page.locator('#qyPassword').inputValue(),'');
       assert.equal(await page.locator('#qyTicket').isVisible(),false);
       policy='foreign';await submit();
       await page.waitForFunction(()=>document.getElementById('qyInfo').textContent.includes('QGC 세션 응답 오류'));
       assert.equal(await page.locator('#qyTicket').isVisible(),false,'foreign invite must never be displayed');
       policy='allow';await submit();
       await page.locator('#qyTicket').waitFor({state:'visible'});
       assert.equal(await page.locator('#tsdPhoneQR').getAttribute('src'),qrFixture);
       assert.equal(new URL(await page.locator('#tsdPhoneInvite').getAttribute('href')).origin,relayOrigin);
       assert.equal(await page.locator('#qyApprove').isEnabled(),false,'QR creation is not phone approval');
       const firstId=issued.toString(16).padStart(32,'0');
       // The production socket starts on a periodic tick, not on the QR response itself.
       await expectSocket(firstId,'fixture-host-'+issued);
       await page.waitForFunction(()=>document.getElementById('qyInfo').textContent.includes('QR 접속 대기'));
       const center=await page.evaluate(()=>({lat:map.getCenter().lat,lng:map.getCenter().lng,zoom:map.getZoom()}));
       const target={lat:center.lat+.001,lng:center.lng+.001,zoom:center.zoom};
       nextCommand={seq:1,name:'mapViewport',viewport:target};peer=true;
       await page.waitForFunction(()=>!document.getElementById('qyApprove').disabled);
       assert.equal(servedCommand,1);
       const beforeGrant=await page.evaluate(()=>({lat:map.getCenter().lat,lng:map.getCenter().lng,zoom:map.getZoom()}));
       assert.ok(Math.abs(beforeGrant.lat-center.lat)<1e-7&&Math.abs(beforeGrant.lng-center.lng)<1e-7,'map command before grant must be ignored');
       await page.locator('#qyApprove').click();
       await page.locator('#tsdPhoneDialog').waitFor({state:'hidden'});
       nextCommand={seq:2,name:'mapViewport',viewport:target};
       await page.waitForFunction(t=>Math.abs(map.getCenter().lat-t.lat)<.0001&&Math.abs(map.getCenter().lng-t.lng)<.0001,target);
       assert.equal(servedCommand,2);
       await pcOpen();assert.equal(await page.locator('#qyApprove').textContent(),'조종 권한 해제');
       await page.locator('#qyRevoke').click();
       await page.locator('#qyTicket').waitFor({state:'hidden'});
       await page.locator('#qyForm').waitFor({state:'visible'});
       assert.equal(await page.locator('#qyApprove').isEnabled(),false);
       assert.equal(await page.locator('#tsdPhoneInvite').getAttribute('href'),null);
       assert.equal(await page.locator('#tsdPhoneQR').getAttribute('src'),null);
       // The previous invite is cleared; the next session must require a new PC grant.
       peer=false;await submit();await page.locator('#qyTicket').waitFor({state:'visible'});
       assert.equal(await page.locator('#qyApprove').isEnabled(),false);
       assert.notEqual(new URL(await page.locator('#tsdPhoneInvite').getAttribute('href')).searchParams.get('fixture'),firstId);
       const secondId=issued.toString(16).padStart(32,'0');
       await expectSocket(secondId,'fixture-host-'+issued);
       await page.locator('#qyRevoke').click();await page.locator('#qyTicket').waitFor({state:'hidden'});
       assert.ok(calls.includes('host'),'actual PC host polling must occur');
       const socketTrace=await page.evaluate(()=>window.__qgcSocketTrace.slice());
       assert.equal(socketTrace.filter(e=>e.event==='construct').length,2,'one socket per successful QR session');
       assert.equal(socketTrace.filter(e=>e.event==='close').length,2,'explicit revoke closes both session sockets');
       assert.equal(socketTrace.filter(e=>e.event==='send'&&e.type==='auth').length,2,'each new session authenticates separately');
       console.log('PC_QR_SOCKET_TRANSPORT_PASS',engine,mode.width,mode.height,'2 synthetic sockets, authentication, ping and explicit close');
       for(let i=0;i<100&&!revoked.includes(firstId);i++)await new Promise(resolve=>setTimeout(resolve,50));
       assert.ok(revoked.includes(firstId),'explicit revoke must reach intercepted relay');
       await page.locator('#qyClose').click();
       console.log('PC_QR_LIFECYCLE_AND_MAP_GRANT_PASS',engine,mode.width,mode.height,'synthetic relay only');
       await quick();
     }
     if(suite==='comprehensive'){
        // Full assessment path: connect, prepare, build and save a mission, upload,
        // pass preflight, arm, start, land, complete post-flight and save the log.
        await page.locator('#aqExam').click();
        await page.waitForFunction(()=>lab.exam===true);
        assert.equal(await page.evaluate(()=>lab.exam),true,'comprehensive exam state must start');
        assert.match(await page.locator('#examBadge').textContent(),/종합실습/);
        const confirm=async()=>{
          const knob=page.locator('#confirmHold');
          await knob.waitFor({state:'visible'});
          await knob.scrollIntoViewIfNeeded();
          const b=await knob.boundingBox(),travel=await knob.evaluate(el=>el.parentElement.clientWidth-el.offsetWidth-8);
          assert.ok(b&&travel>0,'confirmation slider geometry');
          await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
          await page.mouse.down();
          await page.mouse.move(b.x+b.width/2+travel+2,b.y+b.height/2,{steps:12});
          assert.equal(await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress')),'100%');
          await page.mouse.up();
          await page.locator('#dialog').waitFor({state:'hidden'});
        };
        await page.locator('#connect').click();
        await page.waitForFunction(()=>connected&&lab.screen==='configure');
        const openConfig=async name=>page.locator('#screenNav [data-screen-tab="'+name+'"]').click();
        await openConfig('Firmware');
        await page.locator('#firmwareVerify').click();
        await page.waitForFunction(()=>lab.done.Firmware===true);
        await openConfig('Airframe');
        await page.locator('#airframeApply').click();
        await confirm();
        await page.waitForFunction(()=>lab.done.Airframe===true);
        await openConfig('Sensors');
        for(const [sensor,index] of [['Compass',1],['Gyroscope',2],['Accelerometer',0],['Level Horizon',3]]){
          await page.locator('[data-sensor-action="'+sensor+'"]').click();
          await page.locator('#sensorCalStart').click();
          const poses=index<2?6:1;
          for(let pose=0;pose<poses;pose++)await page.locator('#dialog [data-pose="'+pose+'"]').click();
          await page.locator('#calibrationFinish').click();
          await page.waitForFunction(()=>!document.getElementById('dialog').open);
        }
        await page.locator('[data-sensor-action="Orientations"]').click();
        await page.locator('#sensorOrientationApply').click();
        await page.waitForFunction(()=>lab.done.Sensors===true);
        await openConfig('Radio');
        await page.locator('#radioNext').click();
        await page.locator('#confirmZeroTrims').click();
        await page.locator('#sticksCenter').click();
        await page.locator('#radioNext').click();
        await page.waitForFunction(()=>lab.qgcRadio.step===1);
        const dragStick=async(pad,direction)=>{
          const target=page.locator('#stick-'+pad);
          await target.scrollIntoViewIfNeeded();
          const b=await target.boundingBox();assert.ok(b,'virtual transmitter pad geometry');
          const x=b.x+b.width/2,y=b.y+b.height/2,offset=b.width*.405;
          const delta={up:[0,-offset],down:[0,offset],left:[-offset,0],right:[offset,0]}[direction];
          await page.mouse.move(x,y);await page.mouse.down();
          await page.mouse.move(x+delta[0],y+delta[1],{steps:8});
          await page.mouse.up();
        };
        for(const [pad,direction,next] of [
          ['left','up',2],['left','down',3],['left','right',4],['left','left',5],
          ['right','right',6],['right','left',7],['right','up',8],['right','down',9]
        ]){
          await dragStick(pad,direction);
          await page.waitForFunction(n=>lab.qgcRadio.step===n,next);
        }
        await page.locator('#radioAuxPwm').press('Home');
        await page.locator('#radioAuxPwm').press('End');
        await page.waitForFunction(()=>lab.qgcRadio.sweep.every(Boolean));
        await page.locator('#radioNext').click();
        await page.waitForFunction(()=>lab.qgcRadio.step===10);
        await page.locator('#radioNext').click();
        await page.waitForFunction(()=>lab.done.Radio===true);
        await openConfig('Flight Modes');
        for(let slot=1;slot<=6;slot++)await page.locator('[data-sim-slot="'+slot+'"]').click();
        assert.match(await page.locator('#modeTutorialStatus').textContent(),/스위치 시험 6 \/ 6/);
        await page.locator('#modeSave').click();
        await page.waitForFunction(()=>lab.done['Flight Modes']===true);
        await openConfig('Power');
        await page.locator('#applyPracticeConfig').click();
        await page.waitForFunction(()=>lab.done.Power===true);
        await openConfig('Actuators');
        await page.locator('[data-act-bus="0"]').click();
        for(let motor=1;motor<=4;motor++){
          const output=page.locator('#actOut'+motor);
          if(await output.inputValue()!=='motor'+motor)await output.selectOption('motor'+motor);
        }
        await page.locator('#propsRemoved').check();
        for(let motor=0;motor<4;motor++)await page.locator('#motor'+motor).click();
        await page.locator('#actuatorDone').click();
        await page.waitForFunction(()=>lab.done.Actuators===true);
        await openConfig('Safety');
        await page.locator('#applyPracticeConfig').click();
        await page.waitForFunction(()=>setup===true);
        const completedSetup=await page.evaluate(()=>({done:{...lab.done},setup}));
        assert.equal(completedSetup.setup,true);
        assert.ok(['Firmware','Airframe','Sensors','Radio','Flight Modes','Power','Safety','Actuators'].every(k=>completedSetup.done[k]),'all eight initial setup sections must be completed');
        await page.locator('#menuButton').click();
        await page.locator('#menu [data-main="plan"]').click();
        await page.waitForFunction(()=>view==='plan'&&!lab.screen);
        const mapPoints=await page.evaluate(()=>{
          const r=map.getContainer().getBoundingClientRect();
          const fractions=[[.38,.38],[.50,.49],[.63,.60],[.72,.38],[.40,.67],[.68,.70],[.55,.30],[.77,.55]];
          return fractions.map(([fx,fy])=>{
            const x=r.left+r.width*fx,y=r.top+r.height*fy,el=document.elementFromPoint(x,y);
            return {x,y,valid:!!el&&map.getContainer().contains(el)&&!el.closest('.leaflet-control,.leaflet-marker-icon,.leaflet-popup')};
          }).filter(p=>p.valid);
        });
        assert.ok(mapPoints.length>=3,'three unobstructed map click targets required');
        await page.locator('#takeoffTool').click();
        await page.mouse.click(mapPoints[0].x,mapPoints[0].y);
        await page.locator('#waypointTool').click();
        await page.mouse.click(mapPoints[1].x,mapPoints[1].y);
        await page.mouse.click(mapPoints[2].x,mapPoints[2].y);
        await page.locator('#waypointTool').click();
        await extendAcceptanceRoute();
        await page.locator('#landTool').waitFor({state:'visible'});
        await page.locator('#landTool').click();
        const landEnding=await page.evaluate(()=>({end:plan.end,routeCount:M.route(plan).length,pointCount:plan.points.length}));
        assert.equal(landEnding.end,'land');
        assert.equal(landEnding.routeCount,landEnding.pointCount,'Land must terminate at the last mission point');
        assert.equal(await page.locator('#endAction').inputValue(),'land','Land toolbar action must synchronize the end-action selector');
        await page.locator('#returnTool').click();
        const rtlEnding=await page.evaluate(()=>({end:plan.end,routeCount:M.route(plan).length,pointCount:plan.points.length}));
        assert.equal(rtlEnding.end,'rtl');
        assert.equal(rtlEnding.routeCount,rtlEnding.pointCount+1,'RTL must append the home point to the mission route');
        assert.equal(await page.locator('#endAction').inputValue(),'rtl','Return toolbar action must synchronize the end-action selector');
        const drafted=await page.evaluate(()=>({mode:plan.mode,end:plan.end,points:plan.points.map(p=>({lat:p.lat,lng:p.lng,alt:p.alt}))}));
        assert.equal(drafted.mode,'relative');
        assert.equal(drafted.end,'rtl');
        assert.equal(drafted.points.length,13,'home plus twelve user-added waypoints');
        const [planDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#planSave').click()]);
        assert.equal(planDownload.suggestedFilename(),'TSD-training-mission.json');
        await page.locator('#topUpload').click();
        await page.waitForFunction(()=>!!uploaded&&!dirty);
        assert.equal(await page.evaluate(()=>uploaded.plan.points.length),13);
        await page.locator('#aqEmergency').click();
        await page.locator('#preflightTool').click();
        await page.locator('#qgcChecks').waitFor({state:'visible'});
        const groups=page.locator('#qgcChecks .qgc-check-group');
        assert.equal(await groups.count(),3);
        for(let j=0;j<3;j++){
          const group=groups.nth(j);
          if(await group.getAttribute('open')===null)await group.locator('summary').click();
          const boxes=group.locator('input[data-qgc-check]');
          for(let i=0;i<await boxes.count();i++){
            const box=boxes.nth(i);
            if(await box.isEnabled()&&await box.isVisible())await box.check();
          }
        }
        assert.equal(await page.locator('#qgcChecklistStatus').textContent(),'통과','preflight must actually pass');
        await page.locator('#qgcCheckClose').click();
        await page.locator('#dialog').waitFor({state:'hidden'});
        await page.locator('#timeScale').selectOption('10');
        await page.locator('#closeFlyDrawer').click();
        await page.locator('#flyStatusButton').click();
        await page.locator('#statusArm').waitFor({state:'visible'});
        await page.locator('#statusArm').click();
        await confirm();
        await page.waitForFunction(()=>armed&&!flight?.active);
        await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});
        await page.locator('#tsdMissionPrompt').click();
        await confirm();
        await page.waitForFunction(()=>flight?.active&&flight.mode==='MISSION');
        await page.waitForFunction(()=>flight?.passed.size>=1,{},{timeout:120000});
        await page.locator('#keepPlan').waitFor({state:'visible',timeout:300000});
        const outcome=await page.evaluate(()=>({active:flight.active,armed,complete,mode:flight.mode,outcome:flight.outcome,passed:[...flight.passed].sort((a,b)=>a-b),expected:flight.plan.points.length-1,photos,battery,elapsed:flight.elapsed,distance:flight.s,total:flight.total,alt:flight.pos.z,ground:flight.landZ??flight.homeZ}));
        assert.equal(outcome.active,false);
        assert.equal(outcome.armed,false);
        assert.equal(outcome.complete,true);
        assert.equal(outcome.mode,'COMPLETE');
        assert.equal(outcome.outcome,'임무 완료');
        assert.deepEqual(outcome.passed,Array.from({length:12},(_,i)=>i+1),'every actual waypoint reached');
        assert.equal(outcome.expected,12);
        assert.ok(outcome.distance>=19800&&outcome.distance<=20000,'actual simulated flight distance near 20 km');
        assert.ok(Math.abs(outcome.distance-outcome.total)<.1,'full path flown, not partial');
        assert.ok(outcome.battery>0&&outcome.battery<100,'actual simulation battery consumption');
        console.log('20KM_FULL_FLIGHT_PASS',engine,mode.width,mode.height,JSON.stringify(outcome));
        assert.ok(Math.abs(outcome.alt-outcome.ground)<.1);
        await page.locator('#saveLog').click();
        await page.waitForFunction(()=>document.getElementById('stage6ExamSummary')?.textContent.includes('기록 저장 완료'));
        await page.locator('#keepPlan').click();
        await page.locator('#dialog').waitFor({state:'hidden'});
        assert.equal(await page.locator('#examBadge').textContent(),'종합실습 통과');
        // Separate user-controlled flight: Hold freezes mission progress, Resume
        // restores the route, and RTL climbs to its configured return altitude.
        await quick();
        await page.locator('#aqEmergency').click();
        await page.locator('#timeScale').selectOption('1');
        await page.locator('#closeFlyDrawer').click();
        await page.locator('#tsdMissionPrompt').click();
        await confirm();
        await page.waitForFunction(()=>flight?.active&&flight.mode==='MISSION'&&flight.s>5,{},{timeout:120000});
        // Capture real pointer delivery and menu mutations without bypassing the UI.
        await page.evaluate(()=>{
          const trace=[];window.__qgcModeTrace=trace;
          const push=(v)=>{trace.push(v);if(trace.length>100)trace.shift();};
          const state=()=>({expanded:document.getElementById('flightModeButton')?.getAttribute('aria-expanded'),drawer:document.getElementById('indicatorDrawer')?.className,modes:[...document.querySelectorAll('[data-fly-mode]')].map(b=>b.dataset.flyMode),dialog:document.getElementById('dialog')?.open});
          for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,e=>push({type,target:e.target.id||e.target.tagName,path:e.composedPath().slice(0,5).map(n=>n.id||n.nodeName),...state()}),true);
          new MutationObserver(records=>push({type:'mutation',changes:records.map(r=>r.attributeName||r.type),...state()})).observe(document.getElementById('indicatorDrawer'),{attributes:true,childList:true,attributeFilter:['class','hidden']});
        });
        await page.locator('#flightModeButton').click();
        try {
          await page.locator('[data-fly-mode="hold"]').waitFor({state:'visible',timeout:5000});
        } catch(error) {
          console.error('MODE OPEN TRACE',JSON.stringify(await page.evaluate(()=>({events:window.__qgcModeTrace,expanded:document.getElementById('flightModeButton').getAttribute('aria-expanded'),drawer:document.getElementById('indicatorDrawer').outerHTML.slice(0,2500),hidden:window.TSDPractice.practice.values.tsdHiddenFlightModes,flightMode:flight?.mode,connected,linkOK,dialogOpen:document.getElementById('dialog').open}))));
          throw error;
        }
        console.log('MODE OPEN TRACE PASS',JSON.stringify(await page.evaluate(()=>window.__qgcModeTrace)));
        // Repeated genuine UI toggles while live telemetry updates the toolbar.
        for(let cycle=0;cycle<12;cycle++){
          await page.locator('#flightModeButton').click();
          await page.locator('[data-fly-mode="hold"]').waitFor({state:'hidden',timeout:5000});
          assert.equal(await page.locator('#flightModeButton').getAttribute('aria-expanded'),'false');
          await page.locator('#flightModeButton').click();
          await page.locator('[data-fly-mode="hold"]').waitFor({state:'visible',timeout:5000});
          assert.equal(await page.locator('#flightModeButton').getAttribute('aria-expanded'),'true');
          assert.equal(await page.locator('[data-fly-mode="hold"]').count(),1);
        }
        console.log('MODE REPEAT PASS 12 cycles '+engine+' '+mode.width+'x'+mode.height);
        await page.locator('[data-fly-mode="hold"]').click();
        await confirm();
        await page.waitForFunction(()=>flight?.mode==='HOLD');
        const holdStart=await page.evaluate(()=>flight.s);
        await page.evaluate(()=>{
          window.__qgcHoldModeLabelMutations=[];
          const button=document.getElementById('flightModeButton');
          window.__qgcHoldModeObserver=new MutationObserver(records=>window.__qgcHoldModeLabelMutations.push({count:records.length,text:button.textContent}));
          window.__qgcHoldModeObserver.observe(button,{childList:true,characterData:true,subtree:true});
        });
        await page.waitForTimeout(1000);
        const labelStability=await page.evaluate(()=>{
          window.__qgcHoldModeObserver.disconnect();
          return {mutations:window.__qgcHoldModeLabelMutations,text:document.getElementById('flightModeButton').textContent};
        });
        assert.equal(labelStability.text,'대기 ▾','PX4 Hold label must match the active mode catalog');
        assert.deepEqual(labelStability.mutations,[],'stable Hold state must not replace the toolbar mode label');
        console.log('HOLD LABEL STABILITY PASS '+engine+' '+mode.width+'x'+mode.height);
        const held=await page.evaluate(()=>({mode:flight.mode,s:flight.s}));
        assert.equal(held.mode,'HOLD');
        assert.ok(Math.abs(held.s-holdStart)<0.05,'mission distance must remain frozen during Hold');
        await page.locator('#flightModeButton').click();
        try {
          await page.locator('[data-fly-mode="mission"]').waitFor({state:'visible',timeout:5000});
        } catch(error) {
          console.error('HOLD RESUME MODE TRACE',JSON.stringify(await page.evaluate(()=>({events:window.__qgcModeTrace,expanded:document.getElementById('flightModeButton').getAttribute('aria-expanded'),drawer:document.getElementById('indicatorDrawer').className,mode:flight?.mode,label:document.getElementById('flightModeButton').textContent,dialog:document.getElementById('dialog').open}))));
          throw error;
        }
        await page.locator('[data-fly-mode="mission"]').click();
        await confirm();
        await page.waitForFunction(()=>flight?.mode==='MISSION');
        await page.locator('#flightModeButton').click();
        await page.locator('[data-fly-mode="rtl"]').waitFor({state:'visible'});
        await page.locator('[data-fly-mode="rtl"]').click();
        await confirm();
        const rtlStart=await page.evaluate(()=>({mode:flight.mode,returnZ:flight.returnZ,homeZ:flight.homeZ,targetDistance:M.distance(flight.returnPoint||flight.home,flight.home)}));
        assert.equal(rtlStart.mode,'RETURN');
        assert.ok(rtlStart.returnZ>=rtlStart.homeZ+40,'RTL must use a return altitude above home');
        assert.ok(rtlStart.targetDistance<1,'RTL target must resolve to the home point');
        await page.locator('#keepPlan').waitFor({state:'visible',timeout:180000});
        const rtlOutcome=await page.evaluate(()=>({complete,armed,active:flight.active,mode:flight.mode,outcome:flight.outcome,homeDistance:M.distance(flight.home,flight.pos),alt:flight.pos.z,homeZ:flight.homeZ}));
        assert.equal(rtlOutcome.complete,true);
        assert.equal(rtlOutcome.armed,false);
        assert.equal(rtlOutcome.active,false);
        assert.equal(rtlOutcome.mode,'COMPLETE');
        assert.equal(rtlOutcome.outcome,'사용자 RTL');
        assert.ok(rtlOutcome.homeDistance<5,'RTL must land at home');
        assert.ok(Math.abs(rtlOutcome.alt-rtlOutcome.homeZ)<0.1,'RTL landing altitude must match home');
        await page.locator('#keepPlan').click();
        await page.locator('#dialog').waitFor({state:'hidden'});
        console.log('PAUSE RESUME RTL PASS '+engine+' '+JSON.stringify({held,rtlStart,rtlOutcome}));
        await page.locator('#aqCourse').click();
        await page.locator('#stage6CourseProgress').waitFor({state:'visible'});
        assert.match(await page.locator('#stage6CourseProgress').textContent(),/최근 종합실습: 통과/,'visible course progress must report the passed assessment');
        console.log('COMPREHENSIVE EXAM PASS '+engine+' '+JSON.stringify(outcome));
        // Independent simulated Mode 2 flight using actual pointer input.
        await page.locator('#courseReturn').click();
        await page.locator('#courseHome').waitFor({state:'hidden'});
        await quick();
        await page.locator('#aqManual').click();
        await page.locator('#tsdManualTakeoff').click();
        await page.locator('#guidedTakeoffAlt').fill('15');
        await page.locator('#guidedTakeoffGo').click();
        await confirm();
        await page.waitForFunction(()=>flight?.guided&&flight.pos.z-flight.homeZ>=14.9,{},{timeout:120000});
        if(!(await page.locator('#tsdManualPanel').isVisible()))await page.locator('#aqManual').click();
        await page.locator('#tsdManualEnable').click();
        await page.waitForFunction(()=>flight?.manualStick===true);
        const snapshot=()=>page.evaluate(()=>({lat:flight.pos.lat,lng:flight.pos.lng,z:flight.pos.z,h:flight.heading||0}));
        for(const [id,dx,dy,axis] of [['tsdRightPad',1,0,'roll'],['tsdRightPad',0,-1,'pitch'],['tsdLeftPad',1,0,'yaw'],['tsdLeftPad',0,-1,'throttle'],['tsdRightPad',-1,0,'roll'],['tsdRightPad',0,1,'pitch'],['tsdLeftPad',-1,0,'yaw'],['tsdLeftPad',0,1,'throttle']]){
          const pad=page.locator('#'+id);await pad.scrollIntoViewIfNeeded();
          const b=await pad.boundingBox();assert.ok(b,'manual pad geometry');
          const x=b.x+b.width/2,y=b.y+b.height/2,d=Math.min(b.width,b.height)*.35;
          const before=await snapshot();
          await page.mouse.move(x,y);await page.mouse.down();
          try{
            await page.mouse.move(x+dx*d,y+dy*d,{steps:5});
            await page.waitForFunction(({before,axis,sign})=>{
              const f=flight,a=before.h*Math.PI/180,n=(f.pos.lat-before.lat)*111195,e=(f.pos.lng-before.lng)*111195*Math.cos(before.lat*Math.PI/180);
              if(axis==='roll')return sign*(-n*Math.sin(a)+e*Math.cos(a))>.3;
              if(axis==='pitch')return sign*(n*Math.cos(a)+e*Math.sin(a))>.3;
              if(axis==='yaw')return sign*((f.heading-before.h+540)%360-180)>5;
              return sign*(f.pos.z-before.z)>.3;
            },{before,axis,sign:dx||-dy},{timeout:10000});
          }finally{await page.mouse.up();}
          assert.match(await page.locator(id==='tsdLeftPad'?'#tsdLeftValue':'#tsdRightValue').textContent(),/0%.*0%/);
          console.log('MANUAL AXIS PASS '+axis+' '+(dx||-dy)+' '+engine+' '+mode.width+'x'+mode.height);
        }
        // Diagonal right-stick input must move both body-frame axes together.
        const diagonalPad=page.locator('#tsdRightPad');
        await diagonalPad.scrollIntoViewIfNeeded();
        const diagonalBox=await diagonalPad.boundingBox();
        assert.ok(diagonalBox,'diagonal stick geometry');
        const cx=diagonalBox.x+diagonalBox.width/2,cy=diagonalBox.y+diagonalBox.height/2,dd=Math.min(diagonalBox.width,diagonalBox.height)*.25;
        for(const [dx,dy] of [[1,-1],[-1,1]]){
          const before=await snapshot();
          await page.mouse.move(cx,cy);await page.mouse.down();
          try{
            await page.mouse.move(cx+dx*dd,cy+dy*dd,{steps:5});
            await page.waitForFunction(({before,dx,dy})=>{
              const a=before.h*Math.PI/180,n=(flight.pos.lat-before.lat)*111195,e=(flight.pos.lng-before.lng)*111195*Math.cos(before.lat*Math.PI/180);
              return dx*(-n*Math.sin(a)+e*Math.cos(a))>.3 && -dy*(n*Math.cos(a)+e*Math.sin(a))>.3;
            },{before,dx,dy},{timeout:10000});
          }finally{await page.mouse.up();}
          assert.match(await page.locator('#tsdRightValue').textContent(),/0%.*0%/);
          console.log('MANUAL DIAGONAL PASS '+dx+' '+dy+' '+engine+' '+mode.width+'x'+mode.height);
        }
        const neutral=await snapshot();await page.waitForTimeout(750);const after=await snapshot();
        assert.ok(Math.hypot((after.lat-neutral.lat)*111195,(after.lng-neutral.lng)*111195)<.3,'neutral horizontal drift');
        assert.ok(Math.abs(after.z-neutral.z)<.15,'neutral altitude drift');
        await page.locator('#tsdManualStop').click();
        await page.waitForFunction(()=>!flight.manualStick&&flight.mode==='HOLD');
        await page.locator('#tsdManualLand').click();
        await confirm();
        await page.locator('#keepPlan').waitFor({state:'visible',timeout:180000});
        assert.equal(await page.evaluate(()=>armed),false,'manual flight must disarm after landing');
        await page.locator('#keepPlan').click();
        console.log('MANUAL FLIGHT PASS '+engine+' '+mode.width+'x'+mode.height);

      }


     if(suite==='practiceTransition'){
       const click=async id=>page.locator(id).click();
       const snapshot=()=>page.evaluate(()=>({plan:JSON.parse(JSON.stringify(plan)),uploaded:uploaded?JSON.parse(JSON.stringify(uploaded.plan)):null,params:JSON.parse(JSON.stringify(window.TSDPractice.practice.params)),values:JSON.parse(JSON.stringify(window.TSDPractice.practice.values)),stack:window.TSDPractice.practice.stack,device:window.TSDPractice.practice.device,settings:JSON.parse(JSON.stringify(lab.settings)),connected,setup,dirty}));
       const confirm=async()=>{const knob=page.locator('#confirmHold');await knob.waitFor({state:'visible'});await knob.focus();for(let n=0;n<10;n++)await knob.press('ArrowRight');await knob.press('Enter');await page.locator('#dialog').waitFor({state:'hidden'});};
       const checksAgain=async()=>{
         await page.locator('#qgcChecks').waitFor({state:'visible'});
         for(const key of ['hardware','motors','mission','payload','weather','area']){
           const el=page.locator('input[data-qgc-check="'+key+'"]'),group=el.locator('xpath=ancestor::details[1]');
           if(await group.getAttribute('open')===null)await group.locator('summary').click();
           await el.check();
         }
         assert.equal(await page.locator('#qgcChecklistStatus').textContent(),'통과');await click('#qgcCheckClose');
       };
       const openCourseHome=async()=>{await click('#aqCourse');await page.locator('#courseHome').waitFor({state:'visible'});};
       const completeFlight=async()=>{
         await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});await click('#tsdMissionPrompt');await confirm();
         await page.waitForFunction(()=>flight?.active&&flight.mode==='MISSION');
         // Advance actual simulation ticks, with no synthetic waypoint or completion flags.
         await page.evaluate(()=>{for(let i=0;i<4800&&flight?.active;i++)tick(.25);});
         await page.locator('#keepPlan').waitFor({state:'visible'});
         return page.evaluate(()=>({mode:flight.mode,passed:[...flight.passed].sort((a,b)=>a-b),route:JSON.parse(JSON.stringify(flight.plan)),complete,armed,active:flight.active,z:flight.pos.z,ground:flight.landZ??flight.homeZ,photos,battery,elapsed:flight.elapsed}));
       };
       await openCourseHome();await click('#quickCourseStart');
       await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});
       const example=await snapshot();assert.ok(example.uploaded?.points.length>=3&&example.setup&&example.connected&&!example.dirty);
       // A distinct user plan, not merely the built-in example, is needed for retention assertions.
       await click('#menuButton');await click('#menu [data-main="plan"]');
       await page.waitForFunction(()=>view==='plan'&&!lab.screen);
       // Open the editor and settings with public controls, not closure-local functions.
       if(await page.locator('#editorToggle').getAttribute('aria-expanded')!=='true')await click('#editorToggle');
       await click('#missionItems > summary');
       const settings=page.locator('#planPanel details.settings');
       if(await settings.getAttribute('open')===null)await settings.locator('summary').click();
       await page.locator('#defaultAlt').fill('47');await click('#applyAlt');
       const custom=await page.evaluate(()=>JSON.parse(JSON.stringify(plan)));
       assert.ok(custom.points.every(p=>p.alt===47));assert.notDeepEqual(custom,example.plan);
       await openCourseHome();await click('#bdCurrentQuick');
       await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});
       const ready=await snapshot();assert.deepEqual(ready.plan,custom);assert.deepEqual(ready.uploaded,custom);
       // Returning from course home must not change the route, upload, configuration or readiness.
       await openCourseHome();await click('#courseReturn');assert.deepEqual(await snapshot(),ready);
       console.log('CURRENT_CUSTOM_PLAN_AND_RETURN_PASS',engine,mode.width);
       // This is the actual current-settings button, not the separate fresh-exam control.
       await openCourseHome();assert.match(await page.locator('#courseExam').textContent(),/현재 설정/);await click('#courseExam');
       await page.waitForFunction(()=>lab.exam===true&&document.getElementById('courseHome').classList.contains('hidden'));
       assert.deepEqual(await snapshot(),ready,'current-settings exam must not discard quick-session upload or setup');
       assert.equal(await page.evaluate(()=>checks.every(Boolean)),false,'exam must require fresh preflight');
       await click('#preflightTool');await checksAgain();
       const first=await completeFlight();
       assert.deepEqual(first.route,custom);assert.deepEqual(first.passed,custom.points.slice(1).map((_,i)=>i+1));
       assert.ok(first.complete&&!first.armed&&!first.active&&first.mode==='COMPLETE'&&Math.abs(first.z-first.ground)<.1);
       await click('#saveLog');await click('#keepPlan');
       await page.locator('#dialog').waitFor({state:'hidden'});assert.equal(await page.locator('#examBadge').textContent(),'종합실습 통과');
       assert.deepEqual(await snapshot(),ready);
       console.log('CURRENT_SETTINGS_EXAM_AND_LANDING_PASS',engine,mode.width);
       // Repeat using the same custom route, via the public repeat action.
       await page.evaluate(()=>showComplete());
       await click('#repeatSameMission');await page.locator('#replaceRepeatBattery').check();await click('#repeatOpenChecks');await checksAgain();
       assert.deepEqual(await snapshot(),ready);
       const second=await completeFlight();
       assert.deepEqual(second.route,custom);assert.deepEqual(second.passed,first.passed);assert.ok(second.complete&&!second.armed&&!second.active&&second.elapsed>0&&second.battery<100);
       await click('#keepPlan');assert.deepEqual(await snapshot(),ready);
       console.log('CUSTOM_ROUTE_REPEAT_AND_SETTINGS_PASS',engine,mode.width);
     }

     if(suite==='courseJourney'||suite==='courseIndependent'){
       const click=async id=>page.locator(id).click();
       const expand=async()=>{if(await page.locator('#tutorial').evaluate(e=>e.classList.contains('training-minimized')))await click('#minimizeGuide');};
       const where=async(u,i)=>{const v=await page.evaluate(()=>({unit:lab.lesson,step:lab.step,title:lessons[lab.lesson]?.steps[lab.step]?.title,ready:lessons[lab.lesson]?.steps[lab.step]?.test()}));assert.equal(v.unit,u,'wrong active unit '+JSON.stringify(v));assert.equal(v.step,i,'wrong active step '+JSON.stringify(v));return v;};
       const locate=async(u,i)=>{await where(u,i);await expand();await click('#locateStep');};
       const advance=async(u,i)=>{const v=await where(u,i);await expand();await page.waitForFunction(()=>!document.getElementById('nextStep')?.disabled&&lessons[lab.lesson]?.steps[lab.step]?.test(),null,{timeout:12000});await click('#nextStep');console.log(suite==='courseIndependent'?'INDEPENDENT_COURSE_STAGE_PASS':'FULL_COURSE_STAGE_PASS',u+1,i+1,v.title,engine,mode.width);};
       const confirm=async()=>{const knob=page.locator('#confirmHold');await knob.waitFor({state:'visible'});await knob.focus();for(let n=0;n<10;n++)await knob.press('ArrowRight');await knob.press('Enter');await page.locator('#dialog').waitFor({state:'hidden'});};
       const tickUntil=async(kind)=>{await page.evaluate(kind=>{const condition=()=>kind==='hover'?flight?.guided&&Math.abs(flight.pos.z-flight.holdTarget)<.25:kind==='cruise'?flight?.active&&flight.phase==='cruise':complete&&!armed;for(let i=0;i<3000&&!condition()&&flight?.active;i++)tick(.25);if(!condition())throw Error('flight did not reach '+kind);},kind);};
       const boxes=async(keys)=>{for(const key of keys){const el=page.locator('input[data-qgc-check="'+key+'"]');const group=el.locator('xpath=ancestor::details[1]');if(await group.getAttribute('open')===null)await group.locator('summary').click();await el.check();}};
       const closeChecks=async()=>{await click('#qgcCheckClose');await page.locator('#dialog').waitFor({state:'hidden'});};
       const independent=suite==='courseIndependent';
       let uploadedRoute;
       const runUnit=async(unit)=>{
         switch(unit){
         case 0: {
       await locate(0,0);await click('#connect');await advance(0,0);
       await locate(0,1);await advance(0,1);
       await locate(0,2);await click('#flyStatusButton');await click('#flyStatusButton');await advance(0,2);
       await locate(0,3);await advance(0,3);
           break;
         }
         case 1: {
       await locate(1,0);await click('#firmwareVerify');await advance(1,0);
       await locate(1,1);await click('#airframeApply');await confirm();await advance(1,1);
       await locate(1,2);await click('[data-sensor-action="Orientations"]');await click('#sensorOrientationApply');await advance(1,2);
       for(const [sensor,index,stepNo] of [['Compass',1,3],['Gyroscope',2,4],['Accelerometer',0,5],['Level Horizon',3,6]]){
         await locate(1,stepNo);await click('[data-sensor-action="'+sensor+'"]');await click('#sensorCalStart');
         for(let pose=0;pose<(index<2?6:1);pose++)await click('#dialog [data-pose="'+pose+'"]');
         await click('#calibrationFinish');await page.locator('#dialog').waitFor({state:'hidden'});await advance(1,stepNo);
       }
       await locate(1,7);await click('#radioNext');await click('#confirmZeroTrims');await click('#sticksCenter');await click('#radioNext');await page.waitForFunction(()=>lab.qgcRadio.step===1);await advance(1,7);
       await locate(1,8);
        const dragStick=async(pad,direction)=>{
          const target=page.locator('#stick-'+pad);
          await target.scrollIntoViewIfNeeded();
          const b=await target.boundingBox();assert.ok(b,'virtual transmitter pad geometry');
          const x=b.x+b.width/2,y=b.y+b.height/2,offset=b.width*.405;
          const delta={up:[0,-offset],down:[0,offset],left:[-offset,0],right:[offset,0]}[direction];
          await page.mouse.move(x,y);await page.mouse.down();
          await page.mouse.move(x+delta[0],y+delta[1],{steps:8});
          await page.mouse.up();
        };
        for(const [pad,direction,next] of [
          ['left','up',2],['left','down',3],['left','right',4],['left','left',5],
          ['right','right',6],['right','left',7],['right','up',8],['right','down',9]
        ]){
          await dragStick(pad,direction);
          await page.waitForFunction(n=>lab.qgcRadio.step===n,next);
        }
        await page.locator('#radioAuxPwm').press('Home');
        await page.locator('#radioAuxPwm').press('End');
        await page.waitForFunction(()=>lab.qgcRadio.sweep.every(Boolean));
        await page.locator('#radioNext').click();
        await page.waitForFunction(()=>lab.qgcRadio.step===10);
        await page.locator('#radioNext').click();
        await page.waitForFunction(()=>lab.done.Radio===true);

       await advance(1,8);
           break;
         }
         case 2: {
       await locate(2,0);for(let slot=1;slot<=6;slot++)await click('[data-sim-slot="'+slot+'"]');await click('#modeSave');await advance(2,0);
       await locate(2,1);await click('#applyPracticeConfig');await advance(2,1);
       await locate(2,2);await click('[data-act-bus="0"]');
       for(let motor=1;motor<=4;motor++){const output=page.locator('#actOut'+motor);if(await output.inputValue()!=='motor'+motor)await output.selectOption('motor'+motor);}
       await page.locator('#propsRemoved').check();for(let motor=0;motor<4;motor++)await click('#motor'+motor);await click('#actuatorDone');await advance(2,2);
       await locate(2,3);await click('#applyPracticeConfig');await advance(2,3);
           break;
         }
         case 3: {
       await locate(3,0);await advance(3,0);
       await locate(3,1);await click('#takeoffTool');
       // Select only a real, visible, unobstructed map surface. Do not dispatch a synthetic map event.
       const mapClick=async(fx,fy)=>{
         const point=await page.evaluate(([fx,fy])=>{
           const el=map.getContainer(),r=el.getBoundingClientRect(),hits=[];
           const inspect=(x,y)=>{const hit=document.elementFromPoint(x,y);return {x,y,target:hit?.id||hit?.className?.baseVal||String(hit?.className||''),valid:!!hit&&el.contains(hit)&&!hit.closest('.leaflet-control,.leaflet-marker-icon,.leaflet-popup,.leaflet-tooltip')};};
           const preferred=inspect(r.left+r.width*fx,r.top+r.height*fy);
           if(preferred.valid)return {preferred,selected:preferred};
           for(let y=Math.max(6,r.top+10);y<Math.min(innerHeight-6,r.bottom-10);y+=12){
             for(let x=Math.max(6,r.left+10);x<Math.min(innerWidth-6,r.right-10);x+=12){
               const p=inspect(x,y);if(p.valid)hits.push(p);
             }
           }
           hits.sort((a,b)=>Math.hypot(a.x-preferred.x,a.y-preferred.y)-Math.hypot(b.x-preferred.x,b.y-preferred.y));
           return {preferred,selected:hits[0]||null,available:hits.length,rect:{x:r.x,y:r.y,width:r.width,height:r.height}};
         },[fx,fy]);
         console.log('COURSE_MAP_POINTER_TARGET',engine,mode.width,JSON.stringify(point));
         assert.ok(point.selected,'no visible map surface available for user pointer input');
         await page.mouse.click(point.selected.x,point.selected.y);
       };
       await mapClick(.38,.38);await advance(3,1);
       await locate(3,2);await click('#waypointTool');await mapClick(.50,.49);await mapClick(.63,.60);await click('#waypointTool');await advance(3,2);
       await locate(3,3);await page.locator('#defaultAlt').fill('40');await click('#applyAlt');await extendAcceptanceRoute();await advance(3,3);
       await locate(3,4);await click('#returnTool');await advance(3,4);
           break;
         }
         case 4: {
       await locate(4,0);await advance(4,0);
       await locate(4,1);await click('#statsTool');await advance(4,1);
       await locate(4,2);const [download]=await Promise.all([page.waitForEvent('download'),click('#planSave')]);assert.equal(download.suggestedFilename(),'TSD-training-mission.json');await advance(4,2);
       await locate(4,3);await click('#topUpload');await advance(4,3);
       uploadedRoute=await page.evaluate(()=>JSON.stringify(uploaded.plan));assert.equal(JSON.parse(uploadedRoute).points.length,independent?3:13);
           break;
         }
         case 5: {
       await locate(5,0);await advance(5,0);
       await locate(5,1);await boxes(['hardware']);await closeChecks();await advance(5,1);
       await locate(5,2);await click('#courseCheckHealth');await closeChecks();await advance(5,2);
       await locate(5,3);await boxes(['motors','mission']);await closeChecks();await advance(5,3);
       await locate(5,4);await boxes(['payload','weather','area']);assert.equal(await page.locator('#qgcChecklistStatus').textContent(),'통과');await closeChecks();await advance(5,4);
           break;
         }
         case 6: {
       await locate(6,0);await click('#takeoffFly');await page.locator('#guidedTakeoffAlt').fill('15');await click('#guidedTakeoffGo');await confirm();await tickUntil('hover');assert.equal(await page.evaluate(()=>JSON.stringify(uploaded.plan)),uploadedRoute);await advance(6,0);
       await locate(6,1);await click('#land');await confirm();await tickUntil('land');await page.locator('#keepPlan').waitFor({state:'visible'});await click('#keepPlan');await advance(6,1);
       await locate(6,2);await boxes(['hardware','motors','mission','payload','weather','area']);await closeChecks();await advance(6,2);
       await locate(6,3);await click('#flyStatusButton');await click('#statusArm');await confirm();await advance(6,3);
       await where(6,4);await click('#tsdMissionPrompt');await confirm();assert.equal(await page.evaluate(()=>JSON.stringify(flight.plan)),uploadedRoute);await advance(6,4);
       await tickUntil('cruise');await advance(6,5);
           break;
         }
         case 7: {
       await locate(7,0);await click('#pause');await advance(7,0);
       await locate(7,1);await click('#flyActions');await click('#actionResume');await confirm();await advance(7,1);
       await locate(7,2);await click('#rtl');await confirm();await advance(7,2);
           break;
         }
         case 8: {
       await tickUntil('land');await page.locator('#keepPlan').waitFor({state:'visible'});await click('#closeDialog');await advance(8,0);
       await locate(8,1);await click('#keepPlan');await advance(8,1);
       await locate(8,2);await page.locator('#analysisSave').waitFor({state:'visible'});const [logDownload]=await Promise.all([page.waitForEvent('download'),click('#analysisSave')]);assert.ok(logDownload.suggestedFilename().endsWith('.json'));await advance(8,2);
           break;
         }
         default: throw Error('unknown course unit '+unit);
         }
       };
       if(independent){
         for(let unit=0;unit<9;unit++){
           // Reload between units with an empty destination progress record: migration must not
           // restore credits from the legacy fixture or from the previous unit.
           await page.evaluate(()=>localStorage.setItem('tsd-qgc-prod-v1:tsd-course-v3','[]'));
           await page.reload({waitUntil:'domcontentloaded'});
           await page.locator('#courseHome').waitFor({state:'visible'});
           assert.deepEqual(await page.evaluate(()=>lab.courseDone),[],'fresh independent credit baseline');
           await click('#courseHome [data-lesson="'+unit+'"]');
           await page.locator('#tsdCourseStage').waitFor({state:'visible'});
           await where(unit,0);
           assert.equal(await page.evaluate(()=>lab.all),false,'must enter selected-unit mode');
           assert.deepEqual(await page.evaluate(()=>lab.courseDone),[],'entry must not award prerequisite credits');
           if(unit===6){
             uploadedRoute=await page.evaluate(()=>JSON.stringify(uploaded?.plan));
             assert.ok(uploadedRoute&&JSON.parse(uploadedRoute).points.length>=3,'independent mission seed');
           }
           if(unit===7)await tickUntil('cruise');
           await runUnit(unit);
           await page.locator('#dialog').waitFor({state:'visible'});
           assert.match(await page.locator('#dialogTitle').textContent(),/선택 단원 종료/);
           assert.match(await page.locator('#dialogBody').innerText(),/단원 이수 기록/);
           assert.deepEqual(await page.evaluate(()=>lab.courseDone),[unit],'only selected unit may receive credit');
           assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tsd-qgc-prod-v1:tsd-course-v3'))),[unit],'selected credit must persist');
           assert.equal(await page.evaluate(()=>lab.lesson),null,'selected unit must stop, not advance');
           await click('#returnToCourse');await page.locator('#courseHome').waitFor({state:'visible'});
           assert.equal(await page.locator('#courseHome [data-lesson="'+unit+'"].complete').count(),1,'completed card must be marked');
           assert.equal(await page.locator('#courseHome [data-lesson].complete').count(),1,'prerequisite cards must not receive credit');
           console.log('INDEPENDENT_COURSE_UNIT_PASS',unit+1,engine,mode.width,mode.height);
         }
         console.log('INDEPENDENT_COURSE_JOURNEY_PASS',engine,mode.width,mode.height,'round',round);
       }else{
         await click('#aqCourse');await click('#courseFull');
         for(let unit=0;unit<9;unit++)await runUnit(unit);
         await page.locator('#dialog').waitFor({state:'visible'});assert.match(await page.locator('#dialogTitle').textContent(),/교육 과정 전체 이수/);assert.deepEqual(await page.evaluate(()=>lab.courseDone),[0,1,2,3,4,5,6,7,8]);
         console.log('FULL_COURSE_JOURNEY_PASS',engine,mode.width,mode.height,'round',round);
         }
     }

if(suite==='course'){
       await page.locator('#aqCourse').click();
       await page.locator('#stage6CourseProgress').waitFor({state:'visible'});
       const lessons=page.locator('#courseHome [data-lesson]');
       assert.ok(await lessons.count()>=8,'training units must be available');
       await page.locator('#courseFull').click();
       await page.locator('#tsdCourseStage').waitFor({state:'visible'});
       assert.ok((await page.locator('#tsdCourseStage h3').textContent()).includes('1 /'),'first step');
       const guide=await page.locator('#tsdCourseStage').evaluate(el=>({bodyFont:getComputedStyle(el.querySelector('.tsd-course-work')).fontSize,titleFont:getComputedStyle(el.querySelector('h3')).fontSize,width:el.clientWidth,scrollWidth:el.scrollWidth}));
       assert.equal(guide.bodyFont,mode.width<=760?'13px':'14px');assert.equal(guide.titleFont,'16px');
       assert.ok(guide.scrollWidth<=guide.width+1,'tutorial horizontal overflow');
       await page.screenshot({path:'qgc-bj-guide-'+engine+'-'+mode.width+'x'+mode.height+'.png'});
       await page.locator('#aqCourse').click();
       await page.locator('#courseReturn').waitFor({state:'visible'});
       assert.ok((await page.locator('#courseReturn').textContent()).includes('1단원'));
       await page.locator('#courseReturn').click();
       await page.locator('#tsdCourseStage').waitFor({state:'visible'});
       assert.ok((await page.locator('#tsdCourseStage h3').textContent()).includes('1 /'),'resume must preserve step');
       const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('tsd-qgc-prod-v1:tsd-course-v3')||'[]'));
       assert.deepEqual(saved,[0,1],'opening a unit must not grant additional credits');
       // Exercise each landing card independently via its actual public click handler.
       const landingOpen=async()=>{await page.reload({waitUntil:'domcontentloaded'});await page.locator('#courseHome').waitFor({state:'visible'});};
       for(let i=0;i<9;i++){
         await landingOpen();await page.locator('#courseHome [data-lesson="'+i+'"]').click();
         await page.locator('#courseHome').waitFor({state:'hidden'});
         await page.locator('#tsdCourseStage').waitFor({state:'visible'});
         assert.equal(await page.evaluate(()=>lab.lesson),i,'wrong course card destination '+i);
         assert.equal(await page.evaluate(()=>lab.step),0,'wrong initial step '+i);
         console.log('COURSE CARD ENTRY PASS',i+1,engine,mode.width);
       }
       const verifyEntry=async(id,check)=>{
         await landingOpen();await page.locator('#'+id).click();await check();
         console.log('COURSE ACTION ENTRY PASS',id,engine,mode.width);
       };
       await verifyEntry('courseFull',async()=>{await page.locator('#tsdCourseStage').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>lab.lesson===0&&lab.all),true);});
       await verifyEntry('courseExam',async()=>{await page.locator('#courseHome').waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>lab.exam),true);});
       await verifyEntry('coursePracticeMission',async()=>{await page.locator('#tsdCourseStage').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>lab.lesson===6&&lab.step===3),true);});
       await verifyEntry('quickCourseStart',async()=>{await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>!!uploaded&&!dirty),true);});
       await verifyEntry('bdCurrentQuick',async()=>{await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>JSON.stringify(plan)===JSON.stringify(uploaded.plan)),true);});
       await verifyEntry('bdMobileHelp',async()=>{await page.locator('#dialog').waitFor({state:'visible'});assert.match(await page.locator('#dialogTitle').textContent(),/모바일 조작 안내/);await page.locator('#closeDialog').click();assert.equal(await page.locator('#courseHome').isVisible(),true);});
       await verifyEntry('courseReturn',async()=>{await page.locator('#courseHome').waitFor({state:'hidden'});});
       // Re-enter a ready uploaded mission, then click the exact reported Takeoff control.
       await landingOpen();await page.locator('#quickCourseStart').click();
       await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});
       const before=await page.evaluate(()=>JSON.stringify(uploaded.plan));
       assert.ok(JSON.parse(before).points.length>=3,'test requires multiple waypoint route');
       await page.locator('#takeoffFly').click();
       const confirmMission=async()=>{
         const knob=page.locator('#confirmHold');await knob.waitFor({state:'visible'});await knob.focus();
         for(let i=0;i<10;i++)await knob.press('ArrowRight');await knob.press('Enter');
         await page.locator('#dialog').waitFor({state:'hidden'});
       };
       await confirmMission();
       await page.waitForFunction(()=>flight?.active&&flight.mode==='MISSION'&&!flight.guided);
       assert.equal(await page.evaluate(()=>JSON.stringify(flight.plan)),before,'takeoff must retain all uploaded waypoint data');
       assert.ok(await page.evaluate(()=>path.getLatLngs().length>=3),'mission line must remain visible');
       // Advance the actual simulation tick deterministically to check waypoint passage, not only a mode label.
       const routeResult=await page.evaluate(()=>{for(let i=0;i<2000&&flight.active&&flight.passed.size<2;i++)tick(.25);return {passed:[...flight.passed],distance:flight.s,plan:JSON.stringify(flight.plan)};});
       assert.ok(routeResult.passed.includes(1)&&routeResult.passed.includes(2)&&routeResult.distance>0,'flight must actually reach WP1 and WP2');
       assert.equal(routeResult.plan,before);console.log('TAKEOFF UPLOADED ROUTE WP1 WP2 PASS',engine,mode.width);
       // Explicit manual takeoff is still a hover; the uploaded path stays displayed and a safe home hover can start the mission.
       await landingOpen();await page.locator('#quickCourseStart').click();await page.locator('#tsdMissionPrompt').waitFor({state:'visible'});
       await page.locator('#aqManual').click();await page.locator('#tsdManualTakeoff').click();await page.locator('#guidedTakeoffAlt').fill('15');await page.locator('#guidedTakeoffGo').click();await confirmMission();
       await page.waitForFunction(()=>flight?.active&&flight.guided&&flight.mode==='HOLD');
       const guided=await page.evaluate(()=>{for(let i=0;i<100;i++)tick(.25);return {z:flight.pos.z,elapsed:flight.elapsed,battery,plan:JSON.stringify(uploaded.plan),path:path.getLatLngs().length};});
       assert.ok(guided.path>=3,'guided hover must not hide uploaded route');
       await page.locator('#tsdManualClose').click();await page.locator('#tsdMissionPrompt').click();await confirmMission();
       await page.waitForFunction(()=>flight?.active&&flight.mode==='MISSION'&&!flight.guided);
       const transitioned=await page.evaluate(()=>({z:flight.pos.z,elapsed:flight.elapsed,battery,plan:JSON.stringify(flight.plan)}));
       assert.equal(transitioned.plan,guided.plan);assert.ok(transitioned.elapsed>=guided.elapsed&&transitioned.battery<=guided.battery,'handoff must preserve flight elapsed/battery');
       console.log('GUIDED HOVER ROUTE RETENTION AND MISSION HANDOFF PASS',engine,mode.width);

     }
     assert.deepEqual(errors,[],suite+' uncaught errors');
     console.log('PASS '+suite+' '+engine+' '+mode.width+'x'+mode.height);
     await page.screenshot({path:'qgc-bj-'+suite+'-'+engine+'-'+mode.width+'x'+mode.height+'.png'});
     continue;
   }
   await page.locator('#aqCourse').click();await page.locator('#stage6CourseProgress').waitFor({state:'visible'});
   await page.locator('#bdMobileHelp').click();await page.locator('#dialog').waitFor({state:'visible'});await page.locator('#closeDialog').click();
   await page.locator('#dialog').waitFor({state:'hidden'});
   // Course home is a deliberate full-screen overlay. Use its own return control.
   await page.locator('#courseReturn').click();
   await page.locator('#courseHome').waitFor({state:'hidden'});
   await page.locator('#aqQuick').click();
   // Fly mode deliberately hides the side panel while its drawer is closed.
   await page.waitForFunction(()=>document.body.dataset.view==='fly');
   await page.locator('#courseHome').waitFor({state:'hidden'});
   const missionPrompt=page.locator('#tsdMissionPrompt');
   await missionPrompt.waitFor({state:'visible'});
   assert.equal(await missionPrompt.isEnabled(),true,'quick practice mission is not ready');
   await missionPrompt.click();
   const knob=page.locator('#confirmHold');
   await knob.waitFor({state:'visible'});
   await knob.press('ArrowRight');
   await knob.press('Enter');
   assert.equal(await page.locator('#dialog').isVisible(),true,'partial confirmation must not execute');
   console.log('phase: keyboard cancellation');
   await knob.press('Escape');
   await page.locator('#dialog').waitFor({state:'hidden'});
   assert.equal(await missionPrompt.isVisible(),true,'Escape must preserve readiness');
   await missionPrompt.click();
   await knob.waitFor({state:'visible'});
   await page.locator('#closeDialog').click();
   await page.locator('#dialog').waitFor({state:'hidden'});
   assert.equal(await missionPrompt.isVisible(),true,'cancelled confirmation must preserve readiness');
   await page.locator('#aqEmergency').click();
   assert.equal(await page.locator('body').getAttribute('data-fly-panel'),'training');
   await page.locator('#closeFlyDrawer').click();
   assert.equal(await page.locator('body').getAttribute('data-fly-panel'),'');
   await page.locator('#aqLayout').click();
   assert.equal(await page.locator('#aqLayout').getAttribute('aria-pressed'),'true');
   await page.locator('#aqLayout').click();
   assert.equal(await page.locator('#aqLayout').getAttribute('aria-pressed'),'false');
   console.log('phase: pointer confirmation');
   // Exercise actual virtual flight through the public confirmation control.
   await missionPrompt.click();
   await knob.waitFor({state:'visible'});
   const box=await knob.boundingBox(),track=await page.locator('.aq-slide').boundingBox();
   assert.ok(box&&track&&track.width>box.width+8,'confirmation geometry');
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
   await page.mouse.down();
   await page.mouse.move(box.x+box.width/2+(track.width-box.width-8)*0.4,box.y+box.height/2,{steps:5});
   await page.mouse.up();
   assert.equal(await page.locator('#dialog').isVisible(),true,'partial drag must not start flight');
   // Reopen the confirmation after a partial drag so pointer capture from the
   // preceding gesture cannot contaminate the independent full-drag case.
   await page.locator('#closeDialog').click();
   await page.locator('#dialog').waitFor({state:'hidden'});
   await missionPrompt.click();
   await knob.waitFor({state:'visible'});
   await knob.scrollIntoViewIfNeeded();
   await page.evaluate(()=>{
     window.__qgcPointerTrace=[];
     for(const type of ['pointerdown','pointermove','pointerup','pointercancel','gotpointercapture','lostpointercapture','blur']){
       document.addEventListener(type,e=>{
         if(window.__qgcPointerTrace.length<100)window.__qgcPointerTrace.push({type,target:e.target.id||e.target.className?.toString(),x:e.clientX,y:e.clientY,pointer:e.pointerId,kind:e.pointerType});
       },true);
     }
   });
   const fresh=await knob.boundingBox();
   assert.ok(fresh,'fresh confirmation geometry');
   const hit=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.id,{x:fresh.x+fresh.width/2,y:fresh.y+fresh.height/2});
   assert.equal(hit,'confirmHold','pointer must hit the confirmation knob');
   await page.mouse.move(fresh.x+fresh.width/2,fresh.y+fresh.height/2);
   await page.mouse.down();
   const travel=await knob.evaluate(el=>el.parentElement.clientWidth-el.offsetWidth-8);
   assert.ok(travel>0,'positive slider travel');
   await page.mouse.move(fresh.x+fresh.width/2+travel+2,fresh.y+fresh.height/2,{steps:12});
   const progress=await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress'));
   console.log(engine+' full drag progress '+mode.width+'x'+mode.height+': '+progress+'; travel='+travel);
   await page.mouse.up();
   console.log('Pointer trace',JSON.stringify(await page.evaluate(()=>window.__qgcPointerTrace)));
   assert.equal(progress,'100%','full drag must reach end before release');
   await page.locator('#dialog').waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.getElementById('modePill').textContent==='MISSION');
   assert.equal(await missionPrompt.isVisible(),false,'active mission must hide start prompt');
   await page.locator('#aqManual').click();
   await page.locator('#tsdManualPanel').waitFor({state:'visible'});
   assert.equal(await page.locator('#tsdManualEnable').isEnabled(),false,'manual sticks must not override automatic mission');
   await page.locator('#tsdManualClose').click();
   await page.locator('#tsdManualPanel').waitFor({state:'hidden'});
   console.log(engine+' full drag, actual virtual mission start, manual interlock: '+mode.width+'x'+mode.height+'; input=mouse; touch capability='+ (mode.mobile&&engine!=='firefox'));
   // Exercise link loss and recovery through visible emergency controls.
   await page.locator('#aqEmergency').click();
   await page.locator('#linkLoss').click();
   await page.waitForFunction(()=>document.getElementById('link').textContent.includes('LOST'));
   assert.equal(await page.locator('#land').isEnabled(),false,'land command must be blocked during link loss');
   await page.locator('#recover').click();
   await page.waitForFunction(()=>document.getElementById('link').textContent.includes('100%'));
   await page.locator('#closeFlyDrawer').click();
   // Land using the public confirmation gesture, not a direct flight-state mutation.
   await page.locator('#land').click();
   await knob.waitFor({state:'visible'});
   const landingKnob=await knob.boundingBox();
   const landingTravel=await knob.evaluate(el=>el.parentElement.clientWidth-el.offsetWidth-8);
   assert.ok(landingKnob&&landingTravel>0);
   await page.mouse.move(landingKnob.x+landingKnob.width/2,landingKnob.y+landingKnob.height/2);
   await page.mouse.down();
   await page.mouse.move(landingKnob.x+landingKnob.width/2+landingTravel+2,landingKnob.y+landingKnob.height/2,{steps:12});
   assert.equal(await page.locator('.aq-slide').evaluate(el=>el.style.getPropertyValue('--aq-progress')),'100%');
   await page.mouse.up();
   await page.locator('#keepPlan').waitFor({state:'visible',timeout:90000});
   assert.equal(await page.locator('#modePill').textContent(),'COMPLETE');
   await page.locator('#keepPlan').click();
   await page.locator('#dialog').waitFor({state:'hidden'});
   await page.locator('#aqQuickCurrent').click();
   await missionPrompt.waitFor({state:'visible'});
   console.log(engine+' link loss/recovery, confirmed landing, automatic disarm, current-plan repeat preparation: '+mode.width+'x'+mode.height);
   assert.deepEqual(errors,[],'Uncaught JavaScript errors '+JSON.stringify(mode));
   console.log(engine+' startup, storage, course, mobile help, quick practice, emergency panel and layout: '+mode.width+'x'+mode.height);
   await page.screenshot({path:'qgc-bj-'+engine+'-'+mode.width+'x'+mode.height+'.png'});
   }catch(error){
     console.error('Failed viewport '+mode.width+'x'+mode.height,errors);
     console.error('UI diagnostics',await page.evaluate(()=>({view:document.body.dataset.view,drawer:document.body.dataset.flyPanel,bodyClass:document.body.className,missionPrompt:document.getElementById('tsdMissionPrompt')?.className,flightStatus:document.getElementById('flightStatus')?.textContent,dialog:document.getElementById('dialogTitle')?.textContent})).catch(()=>null));
     console.error('MODE MENU DIAGNOSTICS',await page.evaluate(()=>{const d=document.getElementById('indicatorDrawer'),b=d?.querySelector('[data-fly-mode="mission"]'),r=b?.getBoundingClientRect(),dr=d?.getBoundingClientRect(),s=b&&getComputedStyle(b),dlg=document.getElementById('dialog');return {drawerClass:d?.className,drawerRect:dr&&{x:dr.x,y:dr.y,width:dr.width,height:dr.height},buttonPresent:!!b,buttonHidden:b?.hidden,buttonStyle:s&&{display:s.display,visibility:s.visibility,opacity:s.opacity},buttonRect:r&&{x:r.x,y:r.y,width:r.width,height:r.height},dialogOpen:dlg?.open,dialogTitle:document.getElementById('dialogTitle')?.textContent,hiddenModes:window.TSDPractice?.practice?.values?.tsdHiddenFlightModes};}).catch(()=>null));
     await page.screenshot({path:'qgc-bj-failure-'+suite+'-'+engine+'-'+mode.width+'x'+mode.height+'.png'}).catch(()=>{});
     failed.push({viewport:mode.width+'x'+mode.height,error:String(error)});
   }finally{await context.close();}
  }
  assert.deepEqual(failed,[],engine+' viewport failures');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

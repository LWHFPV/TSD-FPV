/* TSD common flight safety submenu; existing home gate and application logic are untouched. */
(()=>{'use strict';
const s=document.createElement('style');
s.textContent=`
.tsd-flight-nav-menu{position:absolute!important;z-index:100!important;display:flex!important;gap:6px!important;align-items:stretch!important;box-sizing:border-box!important;margin:0!important;padding:0!important;transform:translateX(-50%)!important;background:transparent!important}
.tsd-flight-nav-menu[hidden]{display:none!important}
.tsd-flight-nav-menu>a{display:flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;flex:1 1 0!important;min-width:0!important;min-height:0!important;margin:0!important;padding:2px 3px!important;border:1px solid #bdcddd!important;border-radius:3px!important;background:#f8fafc!important;color:#203957!important;font:550 11px/1.2 Inter,"Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif!important;text-align:center!important;text-decoration:none!important;white-space:normal!important;box-shadow:none!important}
.tsd-flight-nav-menu>a:hover,.tsd-flight-nav-menu>a:focus-visible{background:#eaf3ff!important;outline:2px solid #1763db!important;outline-offset:1px!important}
/* Compact fallback uses only the original white header area; never expand its height. */
.tsd-flight-nav-compact.tsd-flight-nav-compact{box-sizing:border-box!important;height:var(--tsd-flight-nav-original-height)!important;min-height:var(--tsd-flight-nav-original-height)!important;max-height:var(--tsd-flight-nav-original-height)!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-bar{display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;grid-template-rows:auto auto!important;grid-template-areas:none!important;align-items:center!important;align-content:start!important;gap:0 6px!important;padding:0!important;height:auto!important;min-height:0!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-brand{grid-column:1!important;grid-row:1!important;justify-self:start!important;min-height:0!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-contact{grid-column:2!important;grid-row:1!important;justify-self:end!important;min-height:20px!important;padding-block:0!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-nav{display:grid!important;grid-column:1/-1!important;grid-row:2!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:0 3px!important;align-items:center!important;width:100%!important;min-width:0!important;padding:0!important;margin:0!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-nav>a{display:flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;min-width:0!important;min-height:16px!important;height:auto!important;padding:1px 2px!important;margin:0!important;font-size:11px!important;line-height:1.1!important;white-space:normal!important;text-align:center!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-nav>a.tsd-flight-nav-compact-trigger{grid-column:1/-1!important;grid-row:2!important;justify-self:center!important;width:auto!important;min-height:16px!important;padding:0 5px!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-brand>span{max-height:var(--tsd-flight-nav-brand-limit,28px)!important}
.tsd-flight-nav-compact .tsd-flight-nav-compact-brand{line-height:1.1!important}
.tsd-flight-nav-compact .tsd-flight-nav-menu>a{padding-block:1px!important;line-height:1.1!important}

/* When existing top-level hit boxes overlap, compress only their vertical padding while open. */
.tsd-flight-nav-tight.tsd-flight-nav-tight.tsd-flight-nav-tight.tsd-flight-nav-tight > a{min-height:0!important;height:auto!important;padding-block:0!important;align-self:center!important}
.tsd-flight-nav-compact.tsd-flight-nav-compact.tsd-flight-nav-compact.tsd-flight-nav-compact .tsd-flight-nav-compact-brand>span{height:22px!important;min-height:0!important;max-height:22px!important}
.tsd-flight-nav-compact.tsd-flight-nav-compact.tsd-flight-nav-compact.tsd-flight-nav-compact .tsd-flight-nav-compact-nav>a{min-height:14px!important;padding-block:0!important;line-height:1.05!important}
.tsd-flight-nav-compact.tsd-flight-nav-compact.tsd-flight-nav-compact.tsd-flight-nav-compact .tsd-flight-nav-menu>a{padding-block:0!important;font-size:10px!important;line-height:1.1!important}

`;
document.head.append(s);
const selector='header nav a, [data-tsd-common-header] [data-tsd-common-nav] a, [data-tsd-common-header] nav a';
const seen=new WeakSet();let opened=null,serial=0;
function install(trigger){
if(seen.has(trigger)||trigger.textContent.trim()!=='비행안전정보'||!/\/flight-safety\.html$/.test(new URL(trigger.href,document.baseURI).pathname))return;
const header=trigger.closest('[data-tsd-common-header],header');if(!header)return;
seen.add(trigger);
const menu=document.createElement('div');menu.className='tsd-flight-nav-menu';menu.id='tsd-flight-nav-submenu-'+(++serial);menu.hidden=true;
for(const [label,path] of [['통합 비행 안전정보','flight-safety.html'],['TSD 공간정보 맵핑','tsd-universal-mission-planner.html']]){const a=document.createElement('a');a.textContent=label;a.href=new URL(path,trigger.href).href;menu.append(a);}
header.append(menu);
trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',menu.id);trigger.setAttribute('role','button');
const nav=trigger.parentElement,bar=nav.parentElement;
const brand=Array.from(bar.children).find(e=>e!==nav&&e.matches('a[href*="index.html"],[data-tsd-common-brand]'));
const contact=Array.from(bar.children).find(e=>e!==nav&&e.matches('a[href*="contact.html"],[data-tsd-common-contact]'));
const originalHeight=()=>header.getBoundingClientRect().height;
if(getComputedStyle(header).position==='static')header.style.setProperty('position','relative','important');
function clearCompact(){nav.classList.remove('tsd-flight-nav-tight');header.classList.remove('tsd-flight-nav-compact');header.style.removeProperty('--tsd-flight-nav-original-height');header.style.removeProperty('--tsd-flight-nav-brand-limit');bar.classList.remove('tsd-flight-nav-compact-bar');nav.classList.remove('tsd-flight-nav-compact-nav');trigger.classList.remove('tsd-flight-nav-compact-trigger');brand?.classList.remove('tsd-flight-nav-compact-brand');contact?.classList.remove('tsd-flight-nav-compact-contact');}
function compact(height){if(!brand||!contact||bar===header||nav.children.length!==4)return false;header.style.setProperty('--tsd-flight-nav-original-height',height+'px');header.style.setProperty('--tsd-flight-nav-brand-limit',Math.max(20,Math.min(28,height-54))+'px');header.classList.add('tsd-flight-nav-compact');bar.classList.add('tsd-flight-nav-compact-bar');nav.classList.add('tsd-flight-nav-compact-nav');trigger.classList.add('tsd-flight-nav-compact-trigger');brand.classList.add('tsd-flight-nav-compact-brand');contact.classList.add('tsd-flight-nav-compact-contact');return true;}
function positionMenu(){const h=header.getBoundingClientRect();const range=document.createRange();range.selectNodeContents(trigger);const t=range.getBoundingClientRect();const x=t.left+t.width/2-h.left;const avail=Math.max(20,Math.min(x,h.width-x)-7);menu.style.left=x+'px';menu.style.width=Math.min(230,avail*2)+'px';menu.style.top=(t.bottom-h.top+(header.classList.contains('tsd-flight-nav-compact')?1:2))+'px';// Keep the two equal boxes centred while respecting neighbouring top-link hit boxes.
for(let pass=0;pass<3;pass++){const a=menu.getBoundingClientRect(),center=t.left+t.width/2;let half=a.width/2;for(const n of header.querySelectorAll('a')){if(n===trigger||menu.contains(n)||!n.getClientRects().length)continue;const b=n.getBoundingClientRect();if(Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<=1||Math.min(a.right,b.right)-Math.max(a.left,b.left)<=1)continue;if(b.left>=center)half=Math.min(half,b.left-center-2);else if(b.right<=center)half=Math.min(half,center-b.right-2);}
if(half*2<150||half*2>=a.width-0.5)break;menu.style.width=half*2+'px';}
// If symmetric narrowing is insufficient, use the next clear vertical slot inside the original header.
if(overlapsTopLink()){const originalTop=parseFloat(menu.style.top);const a=menu.getBoundingClientRect();const candidates=[...header.querySelectorAll('a')].filter(n=>n!==trigger&&!menu.contains(n)&&n.getClientRects().length).map(n=>n.getBoundingClientRect()).filter(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&b.bottom>=a.top).map(b=>originalTop+b.bottom-a.top+2).sort((a,b)=>a-b);let placed=false;for(const y of candidates){menu.style.top=y+'px';if(menu.getBoundingClientRect().bottom<=h.bottom-1&&!overlapsTopLink()){placed=true;break;}}if(!placed)menu.style.top=originalTop+'px';}
return menu.getBoundingClientRect().bottom-h.bottom+1;}
function overlapsTopLink(){const a=menu.getBoundingClientRect();return [...header.querySelectorAll('a')].some(n=>{if(n===trigger||menu.contains(n)||!n.getClientRects().length)return false;const b=n.getBoundingClientRect();return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;});}
function layout(){if(menu.hidden||!header.isConnected)return;clearCompact();const height=originalHeight();let overflow=positionMenu();if(overflow<=0&&!overlapsTopLink())return;
// Tightening hit boxes must not shrink an auto-height header.
header.style.setProperty('--tsd-flight-nav-original-height',height+'px');
nav.classList.add('tsd-flight-nav-tight');
overflow=positionMenu();
if(overflow<=0&&!overlapsTopLink()&&Math.abs(originalHeight()-height)<=0.5)return;
nav.classList.remove('tsd-flight-nav-tight');
if(compact(height))positionMenu();
}
function close(){menu.hidden=true;trigger.setAttribute('aria-expanded','false');clearCompact();if(opened===state)opened=null;}
const state={trigger,menu,close,layout};
function toggle(e){e.preventDefault();if(trigger.closest('[inert]')||document.documentElement.dataset.tsdHomeState==='locked')return;if(!menu.hidden){close();return;}if(opened)opened.close();opened=state;menu.hidden=false;trigger.setAttribute('aria-expanded','true');layout();}
trigger.addEventListener('click',toggle);
trigger.addEventListener('keydown',e=>{if(e.key===' '){toggle(e);}else if(e.key==='ArrowDown'){e.preventDefault();if(menu.hidden)toggle(e);if(!menu.hidden)menu.firstElementChild.focus();}else if(e.key==='Tab'&&!e.shiftKey&&!menu.hidden){e.preventDefault();menu.firstElementChild.focus();}});
menu.addEventListener('keydown',e=>{if(e.key==='Tab'&&e.shiftKey&&e.target===menu.firstElementChild){e.preventDefault();trigger.focus();}});
}
function scan(){document.querySelectorAll(selector).forEach(install);if(opened&&!opened.trigger.isConnected)opened.close();}
scan();
new MutationObserver(records=>{if(records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&(n.matches('header,[data-tsd-common-header],nav,[data-tsd-common-nav]')||n.querySelector('header,[data-tsd-common-header],nav,[data-tsd-common-nav]')))))scan();}).observe(document.body,{childList:true,subtree:true});
document.addEventListener('click',e=>{if(opened&&!opened.menu.contains(e.target)&&!opened.trigger.contains(e.target))opened.close();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&opened){const t=opened.trigger;opened.close();t.focus();}});
window.addEventListener('resize',()=>opened?.layout());window.addEventListener('pageshow',()=>opened?.close());if(document.fonts)document.fonts.ready.then(()=>opened?.layout());
})();

/* Rev12: production forest page only; original R8/R1 remain as fallback. */
(()=>{
  if(!/(?:^|\/)forest-patrol-planning\.html$/i.test(location.pathname)&&!(location.origin==='https://tsd-fpv.flydragon103.workers.dev'&&location.pathname==='/forest-patrol-planning'))return;
  const legacy=()=>{
    const map=window.map_d4e3dbe30d3a7cbeb08bcd518596ceda;
    if(!map||!window.L)return;
    for(const [id,path,installed] of [['tsd-forest-photo-overlay-script','forest-photo-overlay-r8.js',map.__tsdForestPhotoOverlay],['tsd-forest-flight-analysis-script','forest-flight-analysis-r1.js',map.__tsdForestFlight]]){
      if(installed||document.getElementById(id))continue;
      const s=document.createElement('script');s.id=id;s.src=new URL('./'+path,location.href).href;document.head.appendChild(s);
    }
  };
  const start=()=>{
    if(!document.getElementById('map_d4e3dbe30d3a7cbeb08bcd518596ceda')||!window.L||!window.map_d4e3dbe30d3a7cbeb08bcd518596ceda)return;
    if(!((location.origin==='https://lwhfpv.github.io'&&location.pathname==='/TSD-FPV/forest-patrol-planning.html')||(location.origin==='https://tsd-fpv.flydragon103.workers.dev'&&(location.pathname==='/forest-patrol-planning.html'||location.pathname==='/forest-patrol-planning')))){legacy();return;}
    if(document.getElementById('tsd-forest-rev16-script'))return;
    const s=document.createElement('script');s.id='tsd-forest-rev16-script';s.src=new URL('./forest-patrol-analysis-rev16.js',location.href).href;
    s.onerror=legacy;
    s.onload=()=>{const check=()=>{if(!window.map_d4e3dbe30d3a7cbeb08bcd518596ceda.__tsdForestPhotoOverlay){legacy();return;}if(!document.getElementById('tsd-forest-terrain-rev14-script')){const t=document.createElement('script');t.id='tsd-forest-terrain-rev14-script';t.src=new URL('./forest-terrain-rev16.js',location.href).href;document.head.appendChild(t);}};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',check,{once:true});else check();};
    document.head.appendChild(s);
  };
  start();if(document.readyState!=='complete')window.addEventListener('load',start,{once:true});
})();

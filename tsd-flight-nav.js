/* TSD common flight safety submenu; existing home gate and application logic are untouched. */
(()=>{'use strict';
const s=document.createElement('style');
s.textContent=`
.tsd-flight-nav-menu{position:absolute!important;z-index:100!important;display:flex!important;gap:6px!important;align-items:stretch!important;box-sizing:border-box!important;margin:0!important;padding:0!important;transform:translateX(-50%)!important;background:transparent!important}
.tsd-flight-nav-menu[hidden]{display:none!important}
.tsd-flight-nav-menu>a{display:flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;flex:1 1 0!important;min-width:0!important;min-height:0!important;margin:0!important;padding:2px 3px!important;border:1px solid #bdcddd!important;border-radius:3px!important;background:#f8fafc!important;color:#203957!important;font:550 11px/1.2 Inter,"Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif!important;text-align:center!important;text-decoration:none!important;white-space:normal!important;box-shadow:none!important}
.tsd-flight-nav-menu>a:hover,.tsd-flight-nav-menu>a:focus-visible{background:#eaf3ff!important;outline:2px solid #1763db!important;outline-offset:1px!important}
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
const initialPadding=header.style.getPropertyValue('padding-bottom'),initialPriority=header.style.getPropertyPriority('padding-bottom');
if(getComputedStyle(header).position==='static')header.style.setProperty('position','relative','important');
function restorePadding(){if(initialPadding)header.style.setProperty('padding-bottom',initialPadding,initialPriority);else header.style.removeProperty('padding-bottom');}
function layout(){if(menu.hidden||!header.isConnected)return;restorePadding();const h=header.getBoundingClientRect();const range=document.createRange();range.selectNodeContents(trigger);const t=range.getBoundingClientRect();const x=t.left+t.width/2-h.left;const avail=Math.max(20,Math.min(x,h.width-x)-7);menu.style.left=x+'px';menu.style.width=Math.min(230,avail*2)+'px';menu.style.top=(t.bottom-h.top+2)+'px';const overflow=menu.getBoundingClientRect().bottom-h.bottom+3;if(overflow>0)header.style.setProperty('padding-bottom',(parseFloat(getComputedStyle(header).paddingBottom)||0)+Math.ceil(overflow)+'px','important');}
function close(){menu.hidden=true;trigger.setAttribute('aria-expanded','false');restorePadding();if(opened===state)opened=null;}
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
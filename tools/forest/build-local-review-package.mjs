// Build a local simulation package; no deployment, credentials or network download.
import {readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
const root=process.cwd(),out=path.join(root,"forest-local-review");
const source=path.join(root,"forest-review-release-candidate");
const archive=process.env.FOREST_DEM_ARCHIVE;
if(!archive)throw Error("FOREST_DEM_ARCHIVE_REQUIRED");
const digest=b=>createHash("sha256").update(b).digest("hex");
const original=await readFile(archive);
if(digest(original)!=="89469a00f528920d3d7d02fe21b82f80cc1a01cceeb1f9bcde8757b607b1d903")throw Error("ARCHIVE_HASH_MISMATCH");
const manifest=JSON.parse(await readFile(path.join(source,"manifest.json"),"utf8"));
await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
const files=[];
async function put(rel,data){
 const dest=path.join(out,rel);
 await mkdir(path.dirname(dest),{recursive:true});await writeFile(dest,data);
 files.push({path:rel,bytes:Buffer.byteLength(data),sha256:digest(data)});
}
for(const entry of manifest.files){
 if(!entry.path.startsWith("diagnostics/forest/")&&!entry.path.startsWith("forest-authenticated-review-site/"))continue;
 const data=await readFile(path.join(source,entry.path));
 if(digest(data)!==entry.sha256)throw Error("SOURCE_DIGEST_MISMATCH");
 if(entry.path.endsWith("forest-patrol-planning.html"))continue;
 await put(entry.path.replace(/^forest-authenticated-review-site\//,""),data);
}
const request=JSON.parse(await readFile("forest-adaptive-plan-fixture/planner-request.json","utf8"));
const html=await readFile("forest-patrol-planning.html","utf8");
if(!html.includes('id="plannerPickHome"')||html.includes('name="tsd-forest-review-mode"'))throw Error("INVALID_LOCAL_BASE_HTML");
const marker='<button id="plannerPickHome"';
if(!html.includes(marker))throw Error("MISSING_HOME_BUTTON");
function attachExample(example){
 const button=document.getElementById("loadLocalExample");
 const enable=()=>{button.disabled=false;};
 if(window.__forestAdaptivePlanUI)enable();
 else window.addEventListener("tsd-forest-ui-ready",enable,{once:true});
 button.addEventListener("click",()=>{
  if(location.protocol!=="http:"||location.hostname!=="127.0.0.1"||!window.__forestAdaptivePlanUI||!window.L){
   document.getElementById("plannerStatus").textContent="계획 기능을 사용할 수 없습니다. START_TSD.cmd 실행 및 초기화 상태를 확인하십시오.";
   return;
  }
  const $=id=>document.getElementById(id),map=window.__forestPage.map;
  $("plannerClear").click();
  const s=example.settings;
  $("plannerFamily").value="all";$("plannerFamily").dispatchEvent(new Event("change"));
  $("plannerAircraft").value=s.aircraft;$("plannerAircraft").dispatchEvent(new Event("change"));
  $("plannerCamera").value=s.camera_profile;$("plannerAltitudeMode").value=s.altitude_mode;
  for(const [id,value] of [["plannerHeight",s.height_m],["plannerSpeed",s.speed_mps],["plannerSide",s.side_target_pct],["plannerFront",s.front_target_pct],["plannerCanopy",s.canopy_m]])$(id).value=String(value);
  function localTime(t){const d=new Date(t);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
  $("plannerAsOf").value=localTime(example.as_of);$("plannerForecast").value=localTime(example.forecast_time);
  $("plannerPickHome").click();map.fire("click",{latlng:L.latLng(example.home.lat,example.home.lng)});
  $("plannerPickCorners").click();
  for(const p of example.corners)map.fire("click",{latlng:L.latLng(p.lat,p.lng)});
  $("plannerStatus").textContent="보관 예찰 예시 입력 완료 · 자동 임무 계산을 누르십시오.";
  const selected=window.__forestAdaptivePlanUI.getSelection();
  if(!selected.home||selected.corners.length!==4)$("plannerStatus").textContent="예시 입력 실패 · 선택 상태 확인 필요";
 });
}
const sampleScript="<script>("+attachExample.toString()+")("+JSON.stringify(request).replace(/</g,"\\u003c")+");</script>";
await put("forest-patrol-planning.html",html.replace(marker,'<button id="loadLocalExample" type="button" class="primary" disabled>검증 예시 불러오기</button>'+marker).replace("</body>",sampleScript+"</body>"));
await put("forest-real-dem-weather-evidence.zip",original);
await put("launch-local-review.py",await readFile("tools/forest/launch-local-review.py"));
await put("START_TSD.cmd",["@echo off","setlocal","cd /d \"%~dp0\"","if exist \".venv\\Scripts\\python.exe\" (",".venv\\Scripts\\python.exe launch-local-review.py",") else (","python launch-local-review.py",")","if errorlevel 1 pause",""].join("\r\n"));
await put("INSTALL_TSD.cmd",["@echo off","setlocal","cd /d \"%~dp0\"","python -m venv .venv","if errorlevel 1 goto failed",".venv\\Scripts\\python.exe -m pip install -r diagnostics\\forest\\requirements-review.txt","if errorlevel 1 goto failed","echo Installation complete. Run START_TSD.cmd.","pause","exit /b 0",":failed","echo Installation failed. Check Python 3.12 and internet access.","pause","exit /b 1",""].join("\r\n"));
await put("README_실행안내.txt",[
 "TSD 산림예찰 · 사용자 PC 검토용 (운영 배포 아님)",
 "1. ZIP 전체를 한 폴더에 압축 해제하십시오.",
 "2. Python 3.12 설치 후 INSTALL_TSD.cmd를 최초 1회 실행하십시오. Miniconda 사용 시 활성화한 환경에서 python -m pip install -r diagnostics/forest/requirements-review.txt 실행 가능.",
 "3. START_TSD.cmd 실행. 브라우저가 열리며 127.0.0.1의 자동 배정 포트에서만 동작합니다. 이전 실행본과 포트가 충돌하지 않습니다.",
 "4. 검증 예시 불러오기 → 자동 임무 계산. 보관 DEM 및 과거 기상으로 실제 Python 계산을 실행합니다.",
 "5. 종료하려면 명령 창에서 Ctrl+C. HTML 파일만 직접 열면 서버 계산이 되지 않습니다.",
 "6. 지도 라이브러리는 패키지에 포함됩니다. 일반·위성 배경지도 수신에는 인터넷 연결이 필요합니다. 포함된 DEM 범위 밖 또는 과거 예보 범위 밖은 계산이 거부될 수 있습니다.",
 "실제 비행 승인, 배터리 실측, DJI RC2 호환, 실시간 전국 DEM, 실물 모바일 기기는 미검증입니다.",
 "자료 원본: GitHub Actions artifact 15126602915 (run 45838638016). 외부 재배포 전 원본 데이터 라이선스 및 이용 조건 확인 필요.",
 "KMZ 구조 검토: python diagnostics/forest/forest_kmz_review.py 파일명.kmz (읽기 전용, 비행 승인 및 변환 없음).",
 "본 패키지는 로컬 검토 전용입니다. 공개 서버 또는 Cloudflare 배포를 자동 실행하지 않습니다."
].join("\r\n")+"\r\n");
await writeFile(path.join(out,"local-manifest.json"),JSON.stringify({schema:"tsd.forest.local-review/1",sourceCommit:process.env.GITHUB_SHA||null,flightApproved:false,batteryEstimatePct:null,archiveOnly:true,files},null,2)+"\n");
console.log("FOREST_LOCAL_PACKAGE",JSON.stringify({files:files.length,archiveBytes:original.length,flightApproved:false,deployed:false}));

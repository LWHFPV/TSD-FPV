import { CAMERA_PROFILES, BATTERY_REFERENCES } from "./mission-exchange-v1.mjs";
import { buildPlannerRequest, validatePlannerResult, validateMultiSortieResult, describePlannerFailure, summarizeMappingReview } from "./forest-adaptive-ui-contract-v1.mjs";

const $ = id => document.getElementById(id);
const page = window.__forestPage;
if (!page || !page.map || !window.L) {
  const status = $("plannerStatus");
  if (status) status.textContent = "지도 초기화 실패 · 적응형 계획 입력을 사용할 수 없습니다.";
} else {
  const map = page.map;
  const L = window.L;
  const selectionLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  let selectionMode = null;
  let home = null;
  let corners = [];
  const families={"DJI Air 3":"Air","DJI Air 3S":"Air","DJI Mini 4 Pro":"Mini","DJI Mini 5 Pro":"Mini","DJI Mavic 3T":"Enterprise","DJI Mavic 3E":"Enterprise","DJI Matrice 4E":"Enterprise","DJI Mavic 3":"Mavic","DJI Mavic 3 Cine":"Mavic","DJI Mavic 3 Classic":"Mavic","DJI Mavic 3 Pro":"Mavic","DJI Mavic 3 Pro Cine":"Mavic","DJI Mavic 3M":"Enterprise"};
  const profileOptions=Object.fromEntries(Object.keys(families).map(aircraft=>[aircraft,
    Object.entries(CAMERA_PROFILES).filter(([,p])=>p.aircraft===aircraft&&[12,20].includes(p.photoMP)&&p.intervals.includes(2)).map(([id,p])=>[id,(p.label||(id.includes("TELE")?(id.includes("MEDIUM")?"중망원":"망원"):"광각"))+" · "+p.photoMP+"MP · "+p.diagonalFovDeg+"°"])]));
  function updateAircraftOptions(){
    const previous=$("plannerAircraft").value, family=$("plannerFamily").value;
    const aircraft=Object.keys(families).filter(a=>family==="all"||families[a]===family);
    $("plannerAircraft").replaceChildren(...aircraft.map(a=>new Option(a,a)));
    if(aircraft.includes(previous))$("plannerAircraft").value=previous;
    updateCameraOptions();
  }
  const setLocalDate = (id, date) => {
    const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    $(id).value = d.toISOString().slice(0, 16);
  };
  setLocalDate("plannerAsOf", new Date());
  setLocalDate("plannerForecast", new Date(Date.now() + 60 * 60000));
  function status(message) { $("plannerStatus").textContent = message; }
  function updateCameraOptions() {
    const aircraft = $("plannerAircraft").value;
    const old = $("plannerCamera").value;
    $("plannerCamera").replaceChildren(...profileOptions[aircraft].map(([value, label]) => new Option(label, value)));
    if (profileOptions[aircraft].some(x => x[0] === old)) $("plannerCamera").value = old;
    updateProfileSupport();
  }
  function updateProfileSupport(){
    const aircraft=$("plannerAircraft").value, profile=CAMERA_PROFILES[$("plannerCamera").value];
    $("plannerAircraftSupport").textContent=(profile?profile.photoMP+"MP · JPEG ":"RGB ")+"· 2초 촬영 모델 · 최대 200 WP / 임무 · "+(Object.hasOwn(BATTERY_REFERENCES,aircraft)?"배터리 60% 가정 모델 지원 · 표준 배터리/프로펠러 기준 "+BATTERY_REFERENCES[aircraft].nominalWh+"Wh · 실측 미검증":"배터리 가정 모델 미지원 · 호버링 기준 미확보 · 실측 미검증")+" · 조종기 호환 미검증"+(aircraft==="DJI Mavic 3M"?" · 다중분광 4밴드 미지원(현재 RGB 전용)":"");
  }
  function renderSelection() {
    cancelReview();
    clearResultPreview();
    $("plannerDetails").textContent="표시할 결과가 없습니다.";
    selectionLayer.clearLayers();
    if (home) L.circleMarker([home.lat, home.lng], { radius: 8, color: "#59d98e", fillOpacity: 0.9 }).addTo(selectionLayer).bindTooltip("이륙점");
    corners.forEach((p, i) => L.circleMarker([p.lat, p.lng], { radius: 6, color: "#ffd166", fillOpacity: 0.95 }).addTo(selectionLayer).bindTooltip("외곽점 " + (i + 1)));
    if (corners.length >= 2) L.polyline(corners.map(p => [p.lat, p.lng]), { color: "#ffd166", dashArray: "6 5", weight: 2 }).addTo(selectionLayer);
    if (corners.length === 4) L.polygon(corners.map(p => [p.lat, p.lng]), { color: "#ffd166", fillColor: "#ffd166", fillOpacity: 0.08, weight: 2 }).addTo(selectionLayer);
    const selected = corners.slice();
    if (home) selected.push(home);
    if (selected.length === 1) map.setView([selected[0].lat, selected[0].lng], Math.max(map.getZoom(), 15));
    else if (selected.length >= 2 && selectionMode !== "corner") {
      const bounds = L.latLngBounds(selected.map(p => [p.lat, p.lng]));
      map.fitBounds(bounds, { maxZoom: 17, padding: [28, 28] });
    }
    const homeText = home ? home.lat.toFixed(6) + ", " + home.lng.toFixed(6) : "미지정";
    status("이륙점: " + homeText + " · 외곽점: " + corners.length + "/4 · 순서 P1→P2→P3→P4");
  }
  $("plannerPickHome").onclick = () => {
    selectionMode = "home";
    status("지도에서 이륙 후보점을 한 번 클릭하십시오. 이 지점은 비행 허가 지점이 아닙니다.");
  };
  $("plannerPickCorners").onclick = () => {
    if (corners.length >= 4) {
      status("외곽점 4개가 이미 지정되어 있습니다. 새 영역은 선택 초기화 후 지정하십시오.");
      return;
    }
    selectionMode = "corner";
    status("지도에서 외곽점 " + (corners.length + 1) + "/4 를 순서대로 클릭하십시오.");
  };
  $("plannerClear").onclick = () => {
    cancelReview();
    selectionMode = null; home = null; corners = [];
    selectionLayer.clearLayers(); clearResultPreview();
    $("plannerResultFile").value = "";
    $("plannerDetails").textContent = "표시할 결과가 없습니다.";
    status("이륙점 및 외곽 4점 지정 대기");
  };
  map.on("click", event => {
    if (selectionMode === "home") {
      home = { lat: event.latlng.lat, lng: event.latlng.lng };
      selectionMode = null;
      renderSelection();
      return;
    }
    if (selectionMode === "corner") {
      if (corners.length >= 4) { selectionMode = null; return; }
      corners.push({ lat: event.latlng.lat, lng: event.latlng.lng });
      if (corners.length === 4) selectionMode = null;
      renderSelection();
      if (corners.length === 4) status("외곽 4점 입력 완료 · P1→P2→P3→P4 순서 및 볼록 다각형 검증 대기");
    }
  });
  $("plannerAircraft").onchange = updateCameraOptions;
  $("plannerFamily").onchange = updateAircraftOptions;
  $("plannerCamera").onchange=updateProfileSupport;
  updateAircraftOptions();
  let liveContextSeq = 0;
  const liveApiBase = "https://jolly-dawn-3ee1tsd-flight-airspace-api.flydragon103.workers.dev";
  const parseKstTime = value => {
    let s = String(value).replace(" ", "T");
    if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(s)) {
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) s += ":00";
      s += "+09:00";
    }
    return Date.parse(s);
  };
  const formatKst = value => new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "medium"
  }).format(value);
  async function getLiveJson(path, params) {
    const url = new URL(liveApiBase + path);
    url.search = new URLSearchParams(params).toString();
    const response = await fetch(url, {
      method: "GET", cache: "no-store", headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(18000)
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.message || body?.error || ("HTTP " + response.status));
    if (!body || typeof body !== "object") throw new Error("JSON 응답 형식 오류");
    return body;
  }
  $("plannerCheckLiveContext").onclick = async () => {
    if (!home) {
      $("plannerLiveContext").textContent = "먼저 이륙점을 지정하십시오. 조회 범위는 이륙점 한 곳이며 전체 임무 경로 검증이 아닙니다.";
      return;
    }
    const seq = ++liveContextSeq;
    const point = { lat: home.lat, lng: home.lng };
    const params = { latitude: point.lat.toFixed(6), longitude: point.lng.toFixed(6) };
    const button = $("plannerCheckLiveContext");
    button.disabled = true;
    $("plannerLiveContext").textContent = "기상 예보 및 주요 정기공역 5종 조회 중 · 이륙점 한 곳 기준";
    let weatherStatus = "unavailable", airspaceStatus = "unavailable";
    let weatherText = "기상 예보: 조회 실패", airspaceText = "공역: 확인 불완전";
    let weatherVerified = false, airspaceComplete = false;
    try {
      const results = await Promise.allSettled([
        getLiveJson("/api/forecast", params),
        getLiveJson("/api/airspace", params)
      ]);
      if (seq !== liveContextSeq) return;
      if (results[0].status === "fulfilled") {
        const data = results[0].value, hourly = data.hourly;
        const fields = ["temperature_2m", "relative_humidity_2m", "precipitation_probability", "wind_speed_10m", "wind_gusts_10m", "visibility"];
        if (data.timezone !== "Asia/Seoul" || !Array.isArray(hourly?.time) || !hourly.time.length || hourly.time.length > 200 ||
            fields.some(k => !Array.isArray(hourly[k]) || hourly[k].length !== hourly.time.length)) {
          throw new Error("기상 필수 변수·시간축 검증 실패");
        }
        const indices = hourly.time.map((t, i) => ({ i, ms: parseKstTime(t) }))
          .filter(x => Number.isFinite(x.ms) && x.ms >= Date.now()).slice(0, 6).map(x => x.i);
        if (!indices.length) throw new Error("현재 이후 예보 시각 없음");
        const values = key => indices.map(i => Number(hourly[key][i])).filter(Number.isFinite);
        const max = arr => arr.length ? Math.max(...arr) : null;
        const min = arr => arr.length ? Math.min(...arr) : null;
        const wind = max(values("wind_speed_10m")), gust = max(values("wind_gusts_10m"));
        const rain = max(values("precipitation_probability")), visibility = min(values("visibility"));
        const temps = values("temperature_2m");
        if ([wind, gust, rain, visibility].some(v => v === null)) throw new Error("기상 수치 누락");
        weatherVerified = true; weatherStatus = "ok";
        weatherText = "기상 예보: 조회 완료 · 다음 " + indices.length + "시간 최대 풍속 " + wind.toFixed(1) +
          "m/s · 최대 순간풍속 " + gust.toFixed(1) + "m/s · 강수확률 " + rain.toFixed(0) +
          "% · 최소 시정 " + (visibility / 1000).toFixed(1) + "km" +
          (temps.length ? " · 기온 " + min(temps).toFixed(1) + "~" + max(temps).toFixed(1) + "℃" : "");
      } else {
        weatherText = "기상 예보: 조회 실패 · " + (results[0].reason?.message || "응답 오류");
      }
      if (results[1].status === "fulfilled") {
        const data = results[1].value;
        if (!["ok", "partial", "unavailable"].includes(data.status) || !Array.isArray(data.matches)) {
          throw new Error("공역 응답 규격 오류");
        }
        airspaceStatus = data.status;
        airspaceComplete = data.status === "ok" && data.complete === true &&
          Array.isArray(data.checked_layers) && data.checked_layers.length === 5;
        const matches = Array.isArray(data.matches) ? data.matches : [];
        const matchText = matches.length ? matches.map(x => [x.category, x.name || x.code].filter(Boolean).join(": ")).join(" / ") : "교차 항목 0건";
        airspaceText = airspaceComplete
          ? "공역: 주요 정기공역 5종 조회 완료 · " + matchText
          : "공역: 확인 불완전 · 조회 상태 " + data.status + " · 확인 레이어 " + (data.checked_layers?.length || 0) + "/5 · " + (data.message || (data.failure_codes || []).join(", "));
      } else {
        airspaceText = "공역: 확인 불완전 · " + (results[1].reason?.message || "응답 오류");
      }
      window.__forestLiveContext = {
        checkedAt: new Date().toISOString(), home: point,
        weatherStatus, weatherVerified, airspaceStatus, airspaceComplete,
        flightApproved: false, scope: "takeoff_point_only"
      };
      $("plannerLiveContext").textContent = [
        "조회 시각(KST): " + formatKst(new Date()),
        "조회 좌표: " + point.lat.toFixed(6) + ", " + point.lng.toFixed(6),
        weatherText,
        airspaceText,
        "비행 승인: 불가 · 이 조회는 이륙점 한 곳의 참고정보입니다.",
        "한계: 전체 임무 경로·NOTAM·고도·시간·지상시설 제한은 검증하지 않습니다."
      ].join("\n");
    } catch (error) {
      if (seq === liveContextSeq) {
        window.__forestLiveContext = {
          checkedAt: new Date().toISOString(), home: point,
          weatherStatus, weatherVerified, airspaceStatus, airspaceComplete,
          flightApproved: false, scope: "takeoff_point_only", error: error.message
        };
        $("plannerLiveContext").textContent = "현장 참고정보 검증 실패: " + error.message +
          "\n비행 승인: 불가 · 기상·공역이 확인되지 않았습니다.";
      }
    } finally {
      if (seq === liveContextSeq) button.disabled = false;
    }
  };
  const requestErrors={
    DEM_OUTSIDE_ARCHIVE:"선택한 이륙점 또는 외곽점이 현재 보관 DEM 범위 밖입니다. 검증 예시 불러오기로 지원 구역을 확인하십시오.",
    WEATHER_OUTSIDE_FORECAST:"선택한 예보 시각이 보관 기상자료 범위 밖입니다. 검증 예시의 시각을 사용하거나 재현 시각을 변경하십시오.",
    SNAPSHOT_FROM_FUTURE:"계산 기준 시각이 기상자료 수집 시각보다 앞섭니다.",
    INVALID_TIME_POLICY:"보관 기상 재현 시각을 확인하십시오.",
    EXPLICIT_CANOPY_HEIGHT_REQUIRED:"지형 및 풍황 메뉴에서 수관 높이 가정값을 직접 입력하십시오.",
    INVALID_ORDERED_CONVEX_CORNERS:"외곽 4점을 교차하지 않는 순서로 지정하십시오.",
    ARCHIVED_PLANNER_REJECTED:"보관 DEM·기상 또는 계산 조건에서 임무 생성이 거부되었습니다. 검증 예시로 먼저 실행하십시오.",
    INVALID_REVIEW_REQUEST:"임무 입력 조건을 확인하십시오."
  };
  const explainRequestError=e=>requestErrors[e?.message]||e?.message||"알 수 없는 오류";
  let savedPlan=null;
  const saveResultButton=$("plannerSaveResult");
  function setSavedPlan(plan){
    savedPlan=plan;
    saveResultButton.disabled=!plan;
  }
  saveResultButton.onclick=()=>{
    if(!savedPlan)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(savedPlan,null,2)],{type:"application/json"}));
    const a=document.createElement("a");
    a.href=url;a.download="tsd-forest-plan-result.json";a.click();
    URL.revokeObjectURL(url);
    status("계산 결과 JSON 저장 완료 · 시뮬레이션 검토용");
  };
  function currentPlannerRequest() {
    if (!home || corners.length !== 4) throw new Error("이륙점과 외곽 4점을 먼저 지정하십시오.");
    return buildPlannerRequest({
        home, corners,
        as_of: $("plannerAsOf").value,
        forecast_time: $("plannerForecast").value,
        settings: {
          aircraft: $("plannerAircraft").value,
          camera_profile: $("plannerCamera").value,
          height_m: Number($("plannerHeight").value),
          speed_mps: Number($("plannerSpeed").value),
          side_target_pct: Number($("plannerSide").value),
          front_target_pct: Number($("plannerFront").value),
          canopy_m: $("plannerCanopy").value === "" ? NaN : Number($("plannerCanopy").value),
          altitude_mode: $("plannerAltitudeMode").value,
          max_waypoints: 200,
          photo_interval_s: 2,
          battery_limit_pct: 60
        }
    });
  }
  $("plannerExport").onclick = () => {
    try {
      const request = currentPlannerRequest();
      const blob = new Blob([JSON.stringify(request, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "tsd-forest-adaptive-request.json"; a.click();
      URL.revokeObjectURL(url);
      status("계획 요청 JSON 저장 완료 · 보관 DEM/기상 재현 전용 · 실시간 계획 아님");
      if(!savedPlan)$("plannerDetails").textContent =
        "Python 실행 예시:\npython diagnostics/forest/forest_adaptive_survey_planner.py forest-real-dem-weather-evidence.zip tsd-forest-adaptive-request.json\n\n" +
        "DEM 원본은 GitHub Actions run 45838638016의 artifact 15126602915를 사용합니다. 동일 원본을 다시 수집하지 않습니다.";
    } catch (e) { status("요청 생성 중단: " + explainRequestError(e)); }
  };
  function drawTerrain3d(result) {
    const canvas = $("plannerTerrain3d");
    const grid = result.terrain.surfaceGrid;
    const rows = grid.rows;
    const route = result.terrain.routeSurface;
    const ctx = canvas.getContext("2d");
    const w = canvas.width, h = canvas.height, margin = 28;
    ctx.clearRect(0, 0, w, h);
    const points = rows.flat();
    const xMin = Math.min(...points.map(p => p.xM)), xMax = Math.max(...points.map(p => p.xM));
    const yMin = Math.min(...points.map(p => p.yM)), yMax = Math.max(...points.map(p => p.yM));
    const zMin = Math.min(...points.map(p => p.elevationM));
    const zMax = Math.max(...points.map(p => p.elevationM), ...route.map(p => p.absoluteAltitudeM));
    const zRange = Math.max(1, zMax - zMin);
    const projectRaw = p => {
      const x = (p.xM - xMin) / Math.max(1, xMax - xMin);
      const y = (p.yM - yMin) / Math.max(1, yMax - yMin);
      const z = ((p.elevationM ?? p.absoluteAltitudeM) - zMin) / zRange;
      return { x: (x - y) * 0.7071, y: (x + y) * 0.3535 - z * 0.52, z };
    };
    const rawGrid = rows.map(row => row.map(projectRaw));
    const rawRoute = route.map(projectRaw);
    const all = rawGrid.flat().concat(rawRoute);
    const pxMin = Math.min(...all.map(p => p.x)), pxMax = Math.max(...all.map(p => p.x));
    const pyMin = Math.min(...all.map(p => p.y)), pyMax = Math.max(...all.map(p => p.y));
    const scale = Math.min((w - margin * 2) / Math.max(.01, pxMax - pxMin), (h - margin * 2) / Math.max(.01, pyMax - pyMin));
    const project = p => ({ x: margin + (p.x - pxMin) * scale, y: margin + (p.y - pyMin) * scale });
    const elevationColour = z => "hsl(" + (205 - z * 150) + " 58% " + (30 + z * 24) + "%)";
    for (let r = 0; r < rawGrid.length - 1; r++) {
      for (let c = 0; c < rawGrid[r].length - 1; c++) {
        const cells = [
          [rawGrid[r][c], rawGrid[r + 1][c], rawGrid[r + 1][c + 1]],
          [rawGrid[r][c], rawGrid[r + 1][c + 1], rawGrid[r][c + 1]]
        ];
        for (const tri of cells) {
          const pp = tri.map(project);
          const z = tri.reduce((a, p) => a + p.z, 0) / 3;
          ctx.beginPath(); ctx.moveTo(pp[0].x, pp[0].y);
          ctx.lineTo(pp[1].x, pp[1].y); ctx.lineTo(pp[2].x, pp[2].y); ctx.closePath();
          ctx.fillStyle = elevationColour(z); ctx.fill();
          ctx.strokeStyle = "rgba(210,230,245,.22)"; ctx.lineWidth = .7; ctx.stroke();
        }
      }
    }
    ctx.beginPath();
    rawRoute.forEach((p, i) => { const q = project(p); if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); });
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3; ctx.stroke();
    if (rawRoute.length) {
      for (const [idx, colour] of [[0, "#55e39a"], [rawRoute.length - 1, "#ffad55"]]) {
        const q = project(rawRoute[idx]); ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fillStyle = colour; ctx.fill();
      }
    }
    ctx.fillStyle = "#d8e7f4"; ctx.font = "14px sans-serif";
    ctx.fillText("DEM isometric surface · " + grid.sampleCount + " samples · simulated route", 16, 20);
  }
  const sortieSelector = document.createElement("select");
  sortieSelector.id = "plannerSortieSelect";
  sortieSelector.setAttribute("aria-label","3D 미리보기 임무 선택");
  sortieSelector.hidden = true;
  $("plannerDetails").before(sortieSelector);
  function updateSummaryBar(area=null,wp=null,distance=null,missions=null){
    const fmt=v=>Number.isFinite(v)?Math.round(v).toLocaleString("ko-KR"):"—";
    for(const [id,value] of [["areaStat",Number.isFinite(area)?fmt(area)+" m²":"—"],["wpStat",fmt(wp)],["distanceStat",Number.isFinite(distance)&&distance>=0?fmt(distance)+" m":"—"],["missionStat",fmt(missions)]]){
      const node=$(id);if(node)node.textContent=value;
    }
  }
  function clearResultPreview() {
    setSavedPlan(null);
    updateSummaryBar();
    routeLayer.clearLayers();
    sortieSelector.hidden = true;
    sortieSelector.onchange = null;
    sortieSelector.replaceChildren();
    const canvas = $("plannerTerrain3d");
    if (canvas) canvas.getContext("2d")?.clearRect(0,0,canvas.width,canvas.height);
  }
  function mappingReviewLine(result) {
    const v=summarizeMappingReview(result);
    if(v.status==="review_matched")return "기종별 매핑 검토: "+v.targets.join(" / ")+" · "+v.missionCount+"개 임무 · "+v.waypointCount+" WP · 촬영 행 "+v.rowCount+"개 일치 (모델) · 실행용 KMZ 미생성";
    return v.status==="missing"?"기종별 매핑 검토: 자료 없음 (기존 계획 JSON 호환)":"기종별 매핑 검토: 불일치 또는 거부 · 실행용 KMZ 미생성";
  }
  function renderMultiSortie(result, summary) {
    clearResultPreview();
    const palette = ["#4ee0a0","#4bb5ff","#ffd166","#c792ea","#ff8c69","#56d6db","#e4a6ff","#a7db67"];
    const points = [];
    for (const [i,s] of result.missions.entries()) {
      const color = palette[i % palette.length], m = s.mission;
      const label = "임무 " + (i+1);
      L.polygon(m.corners.map(p=>[p.lat,p.lng]),{color,weight:2,fillColor:color,fillOpacity:.06}).addTo(routeLayer).bindTooltip(label+" · 예찰 구역");
      for (const seg of m.routeSegments) {
        const a=m.waypoints[seg.fromIndex-1],b=m.waypoints[seg.toIndex-1];
        L.polyline([[a.lat,a.lng],[b.lat,b.lng]],{color,weight:3,opacity:.9,dashArray:seg.type==="turn_transition"?"6 5":null}).addTo(routeLayer);
      }
      for (const [p,tag] of [[m.waypoints[0],"최초"],[m.waypoints.at(-1),"마지막"]]) {
        L.circleMarker([p.lat,p.lng],{color,radius:5}).addTo(routeLayer).bindTooltip(label+" "+tag+" 촬영점");
      }
      points.push(...m.waypoints.map(p=>[p.lat,p.lng]),[m.home.lat,m.home.lng]);
    }
    map.fitBounds(points,{maxZoom:17,padding:[24,24]});
    sortieSelector.replaceChildren(...summary.missions.map(s=>new Option("임무 "+s.sortieIndex+" · "+s.waypointCount+" WP",String(s.sortieIndex-1))));
    sortieSelector.hidden=false;
    sortieSelector.onchange=()=>drawTerrain3d(result.missions[Number(sortieSelector.value)]);
    drawTerrain3d(result.missions[0]);
    const v=summary.modeledCoverage;
    $("plannerDetails").textContent=[
      "다중 임무 시뮬레이션 · 실제 비행 승인 아님",
      "전체 예찰 면적: "+summary.areaM2.toFixed(0)+"m²",
      "분할 임무: "+summary.missionCount+"개 · 전체 WP: "+summary.totalWaypointCount,
      ...(summary.windGeometrySelection?["보관 풍황 선정 방향: "+summary.windGeometrySelection.selectedBearingDeg+"° · 적합 후보 "+summary.windGeometrySelection.eligibleCandidateCount+"/4","가상 변경 풍황 비교 방향: "+summary.windGeometrySelection.hypotheticalBearingDeg+"° · 반환 경로에는 적용하지 않음","모델상 최대 돌풍 필요 대기속도: "+summary.windGeometrySelection.baselinePeakGustMps.toFixed(3)+"m/s · 실제 기체 한계 미검증"]:[]),
      ...summary.missions.map(s=>"임무 "+s.sortieIndex+": "+s.waypointCount+"/"+summary.maxWaypointsPerMission+" WP · 종/횡 "+s.frontMinPct.toFixed(2)+"/"+s.sideMinPct.toFixed(2)+"%"),
      ...(v?[
        "모델 표본: "+v.sampleCount+"개 · 간격 "+v.spacingM+"m",
        "미촬영 표본: "+v.uncoveredSampleCount+"개 · 구역 누락 표본: "+v.unpartitionedSampleCount+"개",
        "모델상 표본 촬영률: "+v.modeledCoveragePct.toFixed(2)+"%",
        "자체 구역 미촬영 표본: "+v.ownPartitionUncoveredSampleCount+"개",
        "모델 표본 충족 여부: "+(v.modelConstraintsMet?"충족 · 실제 영상 중복 미검증":"미충족 · 재계산 필요"),
        "공유 구역 이중 촬영 표본: "+v.sharedPartitionDualCoveredSampleCount+"/"+v.sharedPartitionSampleCount
      ]:["임무 간 표본 촬영 검토: 미검증 · 충족 판정 불가"]),
      "3D 미리보기: 선택 임무만 표시 · 실제 지형 안전성 미검증",
      "임무 간 실제 영상 중복률: 미검증",
      ...(summary.batteryScenario?[
        "배터리 가정 모델: 실제 사용량 미검증 · 60% 한도 시나리오 비교",
        ...summary.batteryScenario.sorties.map((b,i)=>"임무 "+(i+1)+" · "+(b.scenarioConsumptionPct===null?"기종 미지원":b.scenarioConsumptionPct.toFixed(2)+"% (가정값) · "+(b.status==="scenario_exceeds_limit"?"60% 초과 · 재분할 검토 필요":"60% 이내 가정 · 실측 미검증"))),
        "가정 모델 한도 초과 임무: "+summary.batteryScenario.exceeds+"개"
      ]:[]),
      ...(summary.batterySplitReview?[
        "가정 모델 60% 초과 자동 재분할: "+summary.batterySplitReview.splitCount+"회",
        "최종 임무 가정값 한도 이내 · 실제 배터리 제한 검증 아님"
      ]:[]),
      "배터리 사용량: 미계산 · 60% 한도 미검증",
      mappingReviewLine(result),
      "DJI Fly KMZ / RC 2 호환: 미검증",
      "비행 승인: false"
    ].join("\n");
    updateSummaryBar(summary.areaM2,summary.totalWaypointCount,result.totals?.surveyRouteDistanceM,summary.missionCount);
    window.dispatchEvent(new Event("tsd-forest-result"));
    status("다중 임무 JSON 검증 완료 · "+(v?.modelConstraintsMet?"모델 표본 충족":"모델 표본 미충족/미검증 · 재검토 필요")+" · 실제 비행 승인 없음");
  }
  function renderPlannerResult(result) {
      clearResultPreview();
      if (result.schema === "tsd.forest.multi-sortie-plan/1") {
        const summary = validateMultiSortieResult(result);
        renderMultiSortie(result, summary);
        setSavedPlan(result);
        return;
      }
      const failure = describePlannerFailure(result);
      if (failure) {
        routeLayer.clearLayers();
        const terrainCanvas = $("plannerTerrain3d");
        if (terrainCanvas) terrainCanvas.getContext("2d")?.clearRect(0, 0, terrainCanvas.width, terrainCanvas.height);
        $("plannerDetails").textContent = [
          failure.title,
          failure.message,
          "200 WP 초과 판정 후보: " + (failure.overflowAttempts ?? "확인 불가") + " / " + (failure.attemptsEvaluated ?? "확인 불가"),
          "자동 임무 분할: Python 결과 JSON 불러오기 지원 · 로컬 서버 직접 계산 지원 · 공개 웹 미연동",
          "배터리 사용량: 미계산 · 60% 한도 미검증",
          "비행 승인: false"
        ].join("\n");
        window.dispatchEvent(new Event("tsd-forest-result"));
        status(failure.title + " · 실제 비행 승인 없음");
        return;
      }
      const summary = validatePlannerResult(result);
      const mission = result.mission;
      drawTerrain3d(result);
      routeLayer.clearLayers();
      for (const seg of mission.routeSegments) {
        const a = mission.waypoints[seg.fromIndex - 1], b = mission.waypoints[seg.toIndex - 1];
        const turn = seg.type === "turn_transition";
        L.polyline([[a.lat, a.lng], [b.lat, b.lng]], {
          color: turn ? "#ff9f43" : "#4ee0a0", weight: turn ? 3 : 4,
          dashArray: turn ? "7 6" : null, opacity: 0.92
        }).addTo(routeLayer);
      }
      const first = mission.waypoints[0], last = mission.waypoints[mission.waypoints.length - 1];
      L.circleMarker([first.lat, first.lng], { radius: 6, color: "#4ee0a0" }).addTo(routeLayer).bindTooltip("최초 촬영점");
      L.circleMarker([last.lat, last.lng], { radius: 6, color: "#ff9f43" }).addTo(routeLayer).bindTooltip("마지막 촬영점");
      const points = mission.waypoints.map(p => [p.lat, p.lng]).concat([[home?.lat ?? mission.home.lat, home?.lng ?? mission.home.lng]]);
      map.fitBounds(points, { maxZoom: 17, padding: [24, 24] });
      $("plannerDetails").textContent = [
        "시뮬레이션 결과 · 실제 비행 승인 아님",
        "예찰 면적: " + (summary.aoiAreaM2 ? (summary.aoiAreaM2 / 10000).toFixed(3) + "ha · " + summary.aoiAreaM2.toFixed(0) + "m²" : "계산하지 않음"),
        "예찰 경계 길이: " + (summary.aoiPerimeterM ? summary.aoiPerimeterM.toFixed(1) + "m" : "계산하지 않음"),
        "웨이포인트: " + summary.waypointCount + "/200",
        "이론 촬영 이벤트: " + summary.photoEventCount + " · 2초 직선 구간 모델",
        "카메라: " + summary.cameraProfile,
        "종중복 최소: " + Number(summary.frontMinPct).toFixed(2) + "%",
        "횡중복 최소: " + Number(summary.sideMinPct).toFixed(2) + "%",
        "수관 가정: " + summary.canopyAssumptionM + "m · 실측 아님",
        "기상: " + summary.weatherFreshness + " · archive age " + Number(summary.weatherAgeHours).toFixed(1) + "h",
        ...(summary.windReview ? [
          "풍향·풍속(10m): " + Number(summary.windReview.windDirectionFromDeg).toFixed(0) + "° / " + Number(summary.windReview.windSpeed10mMps).toFixed(1) + "m/s · 돌풍 " + Number(summary.windReview.windGust10mMps).toFixed(1) + "m/s",
          "최대 맞바람 / 측풍: " + Number(summary.windReview.maxHeadwindMps).toFixed(2) + " / " + Number(summary.windReview.maxCrosswindMps).toFixed(2) + "m/s",
          "필요 대기속도 추정(평균 / 돌풍): " + Number(summary.windReview.maxRequiredAirspeedMps).toFixed(2) + " / " + Number(summary.windReview.maxGustRequiredAirspeedMps).toFixed(2) + "m/s",
          "풍황 계산: " + (summary.windReview.weatherFreshness === "stale_replay_only" ? "과거 예보 재현 전용" : "단일 지점 예보 벡터 투영") + " · 경로 보정 및 비행 승인 아님"
        ] : ["풍향·풍속 영향: 계산하지 않음"]),
        "배터리 사용량: 계산하지 않음 · 60% 이하 미검증",
        "실제 셔터 간격: 미검증 · 회전 중 촬영 금지 모델",
        "3D 미리보기: DEM 기반 등각 투영 표면 · 정밀 3D 지형엔진 미검증",
        mappingReviewLine(result),
      "DJI Fly KMZ / RC 2 호환: 미검증",
        "비행 승인: false"
      ].join("\n");
      updateSummaryBar(summary.aoiAreaM2,summary.waypointCount,result.terrain?.sections?.survey?.distanceM,1);
      window.dispatchEvent(new Event("tsd-forest-result"));
      setSavedPlan(result);
      status("결과 JSON 구조·200개 상한·중복률·안전 플래그 검증 완료 · 2D 경로 및 DEM 등각 투영 표시");
  }
  let reviewSeq = 0;
  let reviewController = null;
  function cancelReview() {
    reviewSeq++;
    reviewController?.abort();
    reviewController = null;
    $("plannerCalculate").disabled = !reviewAvailable;
  }
  const localReview = location.protocol === "http:" && location.hostname === "127.0.0.1";
  const remoteReview = location.protocol === "https:" &&
    document.querySelector('meta[name="tsd-forest-review-mode"]')?.content === "authenticated_same_origin_v1";
  let reviewAvailable=localReview;
  const calculateButton = $("plannerCalculate");
  const windCheckbox=$("plannerWindSelect");
  const connectionMode=$("plannerCalculationMode");
  function setAvailability(available,message){
    reviewAvailable=available;
    calculateButton.disabled=!available;
    windCheckbox.disabled=!available;
    connectionMode.textContent=message;
  }
  setAvailability(localReview,localReview
    ? "로컬 검토 서버에서 보관 DEM·기상 기반 자동 분할 계산을 실행합니다."
    : "직접 계산은 인증된 검토 서버에서만 지원합니다. 운영 웹에서는 JSON 가져오기를 사용하십시오.");
  if(remoteReview){
    setAvailability(false,"인증된 HTTPS 검토 서버 연결 확인 중");
    (async()=>{
      try{
        const response=await fetch("/api/forest-planner/health",{
          credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000),
          headers:{Accept:"application/json"}});
        if(!response.ok||!response.headers.get("Content-Type")?.toLowerCase().includes("application/json"))throw Error("REVIEW_HEALTH_REJECTED");
        const data=await response.json();
        if(data.schema!=="tsd.forest.review-bridge/1"||data.mode!=="archived_replay_only"||data.flightApproved!==false)throw Error("REVIEW_HEALTH_CONTRACT_FAILED");
        setAvailability(true,"인증된 HTTPS 검토 서버 · 보관 DEM·기상 재현 전용 · 실제 비행 승인 아님");
      }catch{
        setAvailability(false,"검토 서버 연결 또는 인증 실패 · JSON 가져오기 사용 가능");
      }
    })();
  }
  calculateButton.onclick = async () => {
    if (!reviewAvailable) return;
    cancelReview();
    const seq = reviewSeq, controller = new AbortController();
    reviewController = controller;
    calculateButton.disabled = true;
    const timer = setTimeout(()=>controller.abort(),135000);
    try {
      const request = currentPlannerRequest();
      const windSelect=$("plannerWindSelect").checked;
      const snapshot = JSON.stringify({request,windSelect});
      clearResultPreview();
      $("plannerDetails").textContent="보관자료 기반 시뮬레이션 계산 중 · 실제 비행 승인 아님";
      status("자동 임무 분할 계산 중");
      const response = await fetch("/api/forest-planner/plan", {
        method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",redirect:"error",
        signal:controller.signal,body:JSON.stringify({request,multiSortie:true,windSelect})
      });
      if (seq!==reviewSeq) return;
      if(remoteReview && (response.status===401||response.status===403)){
        setAvailability(false,"검토 서버 인증 만료 또는 접근 거부 · 새로고침 후 재인증");
      }
      const result=await response.json();
      if (seq!==reviewSeq) return;
      if (JSON.stringify({request:currentPlannerRequest(),windSelect:$("plannerWindSelect").checked})!==snapshot) throw new Error("계산 중 입력 조건 변경 · 다시 계산하십시오.");
      if (!response.ok) throw new Error(result.error||"검토 서버 응답 실패");
      if (!result.error && result.schema!=="tsd.forest.multi-sortie-plan/1") throw new Error("다중 임무 결과 형식 불일치");
      if(windSelect&&!result.error&&!result.windGeometrySelection) throw new Error("풍황 경로 선정 결과 누락");
      renderPlannerResult(result);
    } catch(e) {
      if (seq!==reviewSeq) return;
      clearResultPreview();
      const message=e.name==="AbortError"?"계산 시간 초과":explainRequestError(e);
      $("plannerDetails").textContent="표시할 유효한 결과가 없습니다. "+message;
      status("자동 계산 중단: "+message);
    } finally {
      clearTimeout(timer);
      if(seq===reviewSeq){reviewController=null;calculateButton.disabled=!reviewAvailable;}
    }
  };
  $("plannerLoadResult").onclick = async () => {
    cancelReview();
    const seq=reviewSeq;
    try {
      const file = $("plannerResultFile").files[0];
      if (!file || file.size > 5 * 1024 * 1024) throw new Error("5MB 이하의 Python 계획 결과 JSON을 선택하십시오.");
      const result = JSON.parse(await file.text());
      if(seq!==reviewSeq) return;
      renderPlannerResult(result);
    } catch(e) {
      if(seq!==reviewSeq) return;
      clearResultPreview();
      $("plannerDetails").textContent="표시할 유효한 결과가 없습니다.";
      status("결과 불러오기 거부: "+e.message);
    }
  };
  window.__forestAdaptivePlanUI = {
    getSelection: () => ({ home, corners: corners.map(p => ({ ...p })) }),
    getMode: () => selectionMode
  };
}

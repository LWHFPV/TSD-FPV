import { buildPlannerRequest, validatePlannerResult } from "./forest-adaptive-ui-contract-v1.mjs";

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
  const profileOptions = {
    "DJI Air 3": [
      ["AIR3_WIDE_12MP", "Air 3 광각 · 12MP"],
      ["AIR3_MEDIUM_TELE_12MP", "Air 3 중망원 · 12MP"]
    ],
    "DJI Mavic 3T": [
      ["M3T_WIDE_12MP", "M3T 광각 · 12MP"],
      ["M3T_TELE_12MP", "M3T 망원 · 12MP"]
    ]
  };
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
  }
  function renderSelection() {
    selectionLayer.clearLayers();
    if (home) L.circleMarker([home.lat, home.lng], { radius: 8, color: "#59d98e", fillOpacity: 0.9 }).addTo(selectionLayer).bindTooltip("이륙점");
    corners.forEach((p, i) => L.circleMarker([p.lat, p.lng], { radius: 6, color: "#ffd166", fillOpacity: 0.95 }).addTo(selectionLayer).bindTooltip("외곽점 " + (i + 1)));
    if (corners.length >= 2) L.polyline(corners.map(p => [p.lat, p.lng]), { color: "#ffd166", dashArray: "6 5", weight: 2 }).addTo(selectionLayer);
    if (corners.length === 4) L.polygon(corners.map(p => [p.lat, p.lng]), { color: "#ffd166", fillColor: "#ffd166", fillOpacity: 0.08, weight: 2 }).addTo(selectionLayer);
    const selected = corners.slice();
    if (home) selected.push(home);
    if (selected.length === 1) map.setView([selected[0].lat, selected[0].lng], Math.max(map.getZoom(), 15));
    else if (selected.length >= 2) {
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
    selectionMode = null; home = null; corners = [];
    selectionLayer.clearLayers(); routeLayer.clearLayers();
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
  updateCameraOptions();
  $("plannerExport").onclick = () => {
    try {
      if (!home || corners.length !== 4) throw new Error("이륙점과 외곽 4점을 먼저 지정하십시오.");
      const request = buildPlannerRequest({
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
      const blob = new Blob([JSON.stringify(request, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "tsd-forest-adaptive-request.json"; a.click();
      URL.revokeObjectURL(url);
      status("계획 요청 JSON 저장 완료 · 보관 DEM/기상 재현 전용 · 실시간 계획 아님");
      $("plannerDetails").textContent =
        "Python 실행 예시:\npython diagnostics/forest/forest_adaptive_survey_planner.py forest-real-dem-weather-evidence.zip tsd-forest-adaptive-request.json\n\n" +
        "DEM 원본은 GitHub Actions run 45838638016의 artifact 15126602915를 사용합니다. 동일 원본을 다시 수집하지 않습니다.";
    } catch (e) { status("요청 생성 중단: " + e.message); }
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
  $("plannerLoadResult").onclick = async () => {
    try {
      const file = $("plannerResultFile").files[0];
      if (!file || file.size > 5 * 1024 * 1024) throw new Error("5MB 이하의 Python 계획 결과 JSON을 선택하십시오.");
      const result = JSON.parse(await file.text());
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
        "웨이포인트: " + summary.waypointCount + "/200",
        "이론 촬영 이벤트: " + summary.photoEventCount + " · 2초 직선 구간 모델",
        "카메라: " + summary.cameraProfile,
        "종중복 최소: " + Number(summary.frontMinPct).toFixed(2) + "%",
        "횡중복 최소: " + Number(summary.sideMinPct).toFixed(2) + "%",
        "수관 가정: " + summary.canopyAssumptionM + "m · 실측 아님",
        "기상: " + summary.weatherFreshness + " · archive age " + Number(summary.weatherAgeHours).toFixed(1) + "h",
        "배터리 사용량: 계산하지 않음 · 60% 이하 미검증",
        "실제 셔터 간격: 미검증 · 회전 중 촬영 금지 모델",
        "3D 미리보기: DEM 기반 등각 투영 표면 · 정밀 3D 지형엔진 미검증",
        "DJI Fly KMZ / RC 2 호환: 미검증",
        "비행 승인: false"
      ].join("\n");
      status("결과 JSON 구조·200개 상한·중복률·안전 플래그 검증 완료 · 2D 경로 및 DEM 등각 투영 표시");
    } catch (e) {
      routeLayer.clearLayers();
      status("결과 불러오기 거부: " + e.message);
    }
  };
  window.__forestAdaptivePlanUI = {
    getSelection: () => ({ home, corners: corners.map(p => ({ ...p })) }),
    getMode: () => selectionMode
  };
}

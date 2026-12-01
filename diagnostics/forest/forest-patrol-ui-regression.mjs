import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const html = await readFile(new URL("../../forest-patrol-planning.html", import.meta.url), "utf8");
const ui = await readFile(new URL("./forest-patrol-planning-ui.mjs", import.meta.url), "utf8");
for (const id of ["plannerAircraft","plannerCamera","plannerHeight","plannerSpeed","plannerSide","plannerFront","plannerCanopy","plannerPickHome","plannerPickCorners","plannerExport","plannerResultFile","plannerLoadResult","plannerTerrain3d"]) {
  assert.ok(html.includes('id="' + id + '"'), "missing UI control " + id);
}
assert.ok(html.includes('import("./diagnostics/forest/forest-patrol-planning-ui.mjs")'));
assert.ok(html.includes('new Event("tsd-forest-ui-ready")'));
assert.ok(html.includes('계획 기능 초기화 실패'));
assert.ok(html.includes('id="plannerSaveResult"'));
assert.ok(html.includes("window.__forestPage={map,layer}"));
assert.ok(ui.includes("buildPlannerRequest") && ui.includes("validatePlannerResult"));
assert.ok(ui.includes("function drawTerrain3d"));
assert.ok(ui.includes("corners.length === 4"));
assert.ok(ui.includes("tsd-forest-adaptive-request.json"));
assert.ok(ui.includes("battery usage") === false);
console.log("Forest planner UI wiring regression: 22 checks passed");

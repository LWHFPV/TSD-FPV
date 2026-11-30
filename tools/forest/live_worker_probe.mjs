import { mkdir, writeFile } from "node:fs/promises";

const worker = "https://jolly-dawn-3ee1tsd-flight-airspace-api.flydragon103.workers.dev";
const testPoint = Object.freeze({ latitude: 37.71170, longitude: 127.07885 });
const params = new URLSearchParams({
  latitude: String(testPoint.latitude),
  longitude: String(testPoint.longitude)
});
async function request(path) {
  const url = worker + path + "?" + params;
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
      redirect: "error"
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { httpStatus: response.status, httpOk: response.ok, body, error: null };
  } catch (error) {
    return { httpStatus: null, httpOk: false, body: null, error: String(error?.message || error).slice(0, 300) };
  }
}
const [weatherRaw, airspaceRaw] = await Promise.all([
  request("/api/forecast"),
  request("/api/airspace")
]);
const h = weatherRaw.body?.hourly;
const required = ["temperature_2m", "relative_humidity_2m", "precipitation_probability", "wind_speed_10m", "wind_gusts_10m", "visibility"];
const weatherValid = weatherRaw.httpOk && weatherRaw.body?.timezone === "Asia/Seoul" &&
  Array.isArray(h?.time) && h.time.length > 0 && h.time.length <= 200 &&
  required.every(k => Array.isArray(h[k]) && h[k].length === h.time.length);
const air = airspaceRaw.body;
const airspaceValid = airspaceRaw.httpOk && ["ok", "partial", "unavailable"].includes(air?.status) && Array.isArray(air?.matches);
const airspaceComplete = airspaceValid && air.status === "ok" && air.complete === true &&
  Array.isArray(air.checked_layers) && air.checked_layers.length === 5;
const evidence = {
  checkedAt: new Date().toISOString(),
  simulationOnly: true,
  testPoint,
  worker,
  weather: {
    httpStatus: weatherRaw.httpStatus,
    valid: weatherValid,
    timezone: weatherRaw.body?.timezone || null,
    hourlyCount: Array.isArray(h?.time) ? h.time.length : null,
    firstForecastTime: h?.time?.[0] || null,
    lastForecastTime: h?.time?.at(-1) || null,
    providerModel: "TSD Worker / Open-Meteo forecast proxy",
    error: weatherRaw.error || (!weatherValid ? weatherRaw.body?.message || weatherRaw.body?.error || "WEATHER_RESPONSE_INVALID" : null)
  },
  airspace: {
    httpStatus: airspaceRaw.httpStatus,
    valid: airspaceValid,
    status: air?.status || null,
    complete: airspaceComplete,
    checkedLayers: air?.checked_layers || [],
    matchCount: Array.isArray(air?.matches) ? air.matches.length : null,
    failureCodes: air?.failure_codes || [],
    coverage: air?.coverage || null,
    message: air?.message || null,
    error: airspaceRaw.error || (!airspaceValid ? air?.message || air?.error || "AIRSPACE_RESPONSE_INVALID" : null)
  },
  flightApproved: false,
  limitations: [
    "Synthetic test coordinate only; not a user-selected flight site.",
    "Airspace endpoint checks only its configured primary five regular layers; it does not establish NOTAM, CTA, altitude, time, or ground-facility clearance.",
    "A successful HTTP response is not flight approval."
  ]
};
await mkdir("forest-live-worker-probe", { recursive: true });
await writeFile("forest-live-worker-probe/status.json", JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify({
  weatherValid, weatherHttpStatus: weatherRaw.httpStatus,
  airspaceValid, airspaceStatus: air?.status || null,
  airspaceComplete, airspaceHttpStatus: airspaceRaw.httpStatus,
  flightApproved: false
}));

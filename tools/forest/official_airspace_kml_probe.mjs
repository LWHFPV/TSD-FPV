import { mkdir, writeFile } from "node:fs/promises";

const listUrl = "https://www.molit.go.kr/atmo/USR/BORD0201/m_37238/LST.jsp";
const out = "forest-official-airspace-kml-probe";
await mkdir(out, { recursive: true });
const evidence = {
  checkedAt: new Date().toISOString(),
  source: listUrl,
  expectedTitle: "공역정보 지도자료(KML파일_AIP 26년 10차 기준)",
  expectedPublishedDate: "2026-09-30",
  status: "not_checked",
  detailUrl: null,
  attachmentUrls: [],
  download: null,
  limitations: [
    "Official AIP KML is a dated baseline, not a live NOTAM feed.",
    "No flight approval is inferred from a successful download.",
    "The page is read as public HTML only; no login or access restriction is bypassed."
  ]
};
try {
  const response = await fetch(listUrl, {
    headers: { Accept: "text/html", "User-Agent": "TSD-Forest-Review/1.0" },
    signal: AbortSignal.timeout(25000),
    redirect: "follow"
  });
  evidence.httpStatus = response.status;
  evidence.finalUrl = response.url;
  evidence.contentType = response.headers.get("content-type");
  const html = await response.text();
  await writeFile(out + "/list.html", html);
  const title = evidence.expectedTitle;
  const at = html.indexOf(title);
  evidence.titleFound = at >= 0;
  if (at >= 0) {
    evidence.rowHtml = html.slice(Math.max(0, at - 2500), Math.min(html.length, at + 4500));
    const region = evidence.rowHtml;
    evidence.detailCandidates = [...region.matchAll(/(?:href|onclick)\\s*=\\s*["']([^"']+)["']/gi)]
      .map(m => m[1]).filter(v => /DTL|ntt|idx|view|detail|file|download|zip|kml/i.test(v)).slice(0, 30);
    const linkMatches = [...html.matchAll(/href\\s*=\\s*["']([^"']+)["'][^>]*>([\\s\\S]{0,500}?)<\\/a>/gi)];
    evidence.matchingLinks = linkMatches.filter(m => /AIP 26년 10차|공역정보 지도자료/i.test(m[2]))
      .map(m => ({ href: m[1], text: m[2].replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim() }));
    evidence.attachmentUrls = [...html.matchAll(/(?:href|src)\\s*=\\s*["']([^"']+\\.(?:zip|kml)(?:\\?[^"']*)?)["']/gi)]
      .map(m => new URL(m[1], response.url).href).slice(0, 20);
  }
  evidence.status = response.ok && evidence.titleFound ? "listing_found_detail_not_yet_resolved" :
    response.ok ? "listing_loaded_title_not_found" : "listing_http_error";
} catch (error) {
  evidence.status = "fetch_failed";
  evidence.error = String(error?.message || error).slice(0, 400);
}
await writeFile(out + "/summary.json", JSON.stringify(evidence, null, 2) + "\\n");
console.log(JSON.stringify({
  status: evidence.status, httpStatus: evidence.httpStatus,
  titleFound: evidence.titleFound, detailCandidates: evidence.detailCandidates?.length || 0,
  attachmentCandidates: evidence.attachmentUrls?.length || 0
}));

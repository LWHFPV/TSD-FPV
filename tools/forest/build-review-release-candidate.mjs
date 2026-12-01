// Package only the review candidate, without runtime secrets, actual archives or deployment.
import {readFile,writeFile,mkdir,copyFile,rm,readdir} from "node:fs/promises";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import path from "node:path";
const root=process.cwd(),output=path.join(root,"forest-review-release-candidate");
execFileSync(process.execPath,["tools/forest/build-authenticated-review-site.mjs"],{stdio:"inherit"});
const files=[
 "cloudflare/tsd-forest-review-gateway.mjs","cloudflare/wrangler.forest-review.example.jsonc","cloudflare/test-tsd-forest-review-gateway-integration.mjs",
 "forest-authenticated-review-site/forest-patrol-planning.html",
 ...["leaflet.js","leaflet.css","LICENSE"].map(p=>"forest-authenticated-review-site/assets/leaflet-1.9.4/"+p),
 ...["forest-patrol-planning-ui.mjs","forest-adaptive-ui-contract-v1.mjs","mission-exchange-v1.mjs"].map(p=>"forest-authenticated-review-site/diagnostics/forest/"+p),
 ...["forest_evidence_adapter.py","forest_mission_terrain_review.py","forest_mission_terrain_review_v2.py","forest_overlap_review.py","forest_overlap_review_v2.py","forest_adaptive_survey_planner.py","forest_planner_review_server.py","forest_planner_private_service.py","forest_battery_scenario.py","forest_kmz_review.py","forest_wpml_mapping_review.py","forest_wind_geometry_review.py","forest_terrain_batch_review.py","FOREST-REVIEW-GATEWAY.md","requirements-review.txt"].map(p=>"diagnostics/forest/"+p)
];
await rm(output,{recursive:true,force:true});
await mkdir(output,{recursive:true});
const entries=[];
for(const rel of files){
 const data=await readFile(path.join(root,rel));
 const dest=path.join(output,rel);
 await mkdir(path.dirname(dest),{recursive:true});
 await copyFile(path.join(root,rel),dest);
 entries.push({path:rel,bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")});
}
const config=(await readFile(path.join(output,"cloudflare/wrangler.forest-review.example.jsonc"),"utf8")).split("\n").filter(l=>!l.trimStart().startsWith("//")).join("\n");
const parsed=JSON.parse(config);
if(parsed.assets.run_worker_first!==true||parsed.workers_dev!==false||parsed.preview_urls!==false||parsed.assets.binding!=="FOREST_SITE_ASSETS"||Object.hasOwn(parsed.vars,"FOREST_SERVICE_TOKEN")||!parsed.ratelimits[0].namespace_id.startsWith("REPLACE_"))throw Error("UNSAFE_CONFIG_TEMPLATE");
const marker='<meta name="tsd-forest-review-mode" content="authenticated_same_origin_v1">';
const site=await readFile(path.join(output,"forest-authenticated-review-site/forest-patrol-planning.html"),"utf8");
const ordinary=await readFile(path.join(root,"forest-patrol-planning.html"),"utf8");
if(!site.includes(marker)||ordinary.includes(marker))throw Error("REVIEW_MARKER_SCOPE");
const manifest={schema:"tsd.forest.review-release-candidate/1",sourceCommit:process.env.GITHUB_SHA||null,deployableWithoutConfiguration:false,liveCloudflareVerified:false,flightApproved:false,batteryEstimatePct:null,files:entries};
await writeFile(path.join(output,"manifest.json"),JSON.stringify(manifest,null,2)+"\n");
for(const entry of entries){
 const data=await readFile(path.join(output,entry.path));
 if(createHash("sha256").update(data).digest("hex")!==entry.sha256)throw Error("PACKAGE_DIGEST_MISMATCH");
}
console.log("FOREST_RELEASE_CANDIDATE",JSON.stringify({files:entries.length,manifestVerified:true,deployed:false,liveCloudflareVerified:false}));

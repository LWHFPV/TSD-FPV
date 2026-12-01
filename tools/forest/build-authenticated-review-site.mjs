// Build a separate review-site directory. Never change the Pages source or deploy.
import {mkdir,readFile,writeFile,copyFile} from "node:fs/promises";
import path from "node:path";
const root=process.cwd();
const out=path.join(root,"forest-authenticated-review-site");
const marker='<meta name="tsd-forest-review-mode" content="authenticated_same_origin_v1">';
const html=await readFile(path.join(root,"forest-patrol-planning.html"),"utf8");
if(html.includes(marker)||!html.includes("</head>"))throw Error("INVALID_BASE_HTML");
await mkdir(path.join(out,"diagnostics/forest"),{recursive:true});
await writeFile(path.join(out,"forest-patrol-planning.html"),html.replace("</head>",marker+"\n</head>"),"utf8");
for(const file of ["forest-patrol-planning-ui.mjs","forest-adaptive-ui-contract-v1.mjs","mission-exchange-v1.mjs"]){
  await copyFile(path.join(root,"diagnostics/forest",file),path.join(out,"diagnostics/forest",file));
}
await mkdir(path.join(out,"assets/leaflet-1.9.4"),{recursive:true});
for(const file of ["leaflet.js","leaflet.css","LICENSE"]){
  await copyFile(path.join(root,"assets/leaflet-1.9.4",file),path.join(out,"assets/leaflet-1.9.4",file));
}
console.log("FOREST_AUTHENTICATED_SITE_BUILT",out);

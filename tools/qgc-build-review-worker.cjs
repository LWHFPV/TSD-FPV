'use strict';
// Private input only. Never commit the supplied Worker bundle, generated bundle or secret.
const fs=require('node:fs');const path=require('node:path');const {createHash}=require('node:crypto');
const SOURCE_SHA256='44e567461d42610a980289748a97f5d26711c87729f77eb5c9bfa2beeef49803';
function reviewRequestPolicy(url, method, origin, approved) {
  if (url.origin !== approved) return 403;
  if (!['/api/qgc','/api/qgc/control','/api/qgc/health'].includes(url.pathname)) return /^\/api(?:\/|$)/i.test(url.pathname) ? 403 : 0;
  if (url.pathname === '/api/qgc/health' && method === 'GET' && origin === null) return 0;
  return origin === approved ? 0 : 403;
}
const ROUTING_ANCHORS=[
  [
    "var worker_default = { async fetch(req, env2) {\n  const u = new URL(req.url);",
    "var worker_default = { async fetch(req, env2) {\n  const u = new URL(req.url);\n  if (reviewRequestPolicy(u, req.method, req.headers.get(\"Origin\"), REVIEW_ORIGIN)) return response({error:\"Review origin denied\"},403);"
  ],
  [
    "env2.RELAY.get(env2.RELAY.idFromName(\"qgc-training-auto-v3-map-sync\"))",
    "env2.QGC_REVIEW_RELAY.get(env2.QGC_REVIEW_RELAY.idFromName(\"qgc-review-auto-v3-map-sync\"))"
  ],
  [
    "![\"https://lwhfpv.github.io\", u.origin].includes(origin)",
    "origin !== REVIEW_ORIGIN"
  ]
];
function patchRouting(source,origin){
  if(!/^https:\/\/tsd-qgc-relay-review(?:-[a-z0-9]+)*\.flydragon103\.workers\.dev$/.test(origin)) throw Error("Explicit separate review origin required");
  const changes=ROUTING_ANCHORS;
  let out=source.replace(/\r\n/g,"\n");
  for(const [a,b] of changes){if(out.split(a).length!==2)throw Error("Missing or ambiguous routing anchor");out=out.replace(a,()=>b);}
  return "const REVIEW_ORIGIN="+JSON.stringify(origin)+";\n"+reviewRequestPolicy.toString()+"\n"+out;
}
function build(source,origin){
  let out=patchRouting(source,origin);
  const secret='env2.QGC_OPERATOR_PASSWORD';
  if(out.split(secret).length!==2)throw Error('Missing or ambiguous secret anchor');
  out=out.replace(secret,'env2.QGC_REVIEW_OPERATOR_PASSWORD');
  if(out.includes('env2.RELAY.')||out.includes(secret))throw Error('Production binding remains');
  return out;
}
if(require.main===module){
  try{
    const args=process.argv.slice(2);
    if(args.length!==3)throw Error('Usage: node tools/qgc-build-review-worker.cjs PRIVATE_SOURCE APPROVED_REVIEW_ORIGIN qgc-review-worker.mjs');
    const [input,origin,output]=args;
    if(path.basename(output)!=='qgc-review-worker.mjs'||path.resolve(input)===path.resolve(output))throw Error('Separate review output required');
    const bytes=fs.readFileSync(input);
    if(createHash('sha256').update(bytes).digest('hex')!==SOURCE_SHA256)throw Error('Private Worker SHA-256 mismatch; re-audit required');
    const source=bytes.toString('utf8');
    if(!Buffer.from(source).equals(bytes))throw Error('Invalid UTF-8');
    const candidate=build(source,origin);
    fs.writeFileSync(output,candidate,{encoding:'utf8',flag:'wx'});
    console.log(JSON.stringify({scope:'review only, not deployed',sourceSha256:SOURCE_SHA256,outputSha256:createHash('sha256').update(candidate).digest('hex'),origin},null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={reviewRequestPolicy,patchRouting,build};

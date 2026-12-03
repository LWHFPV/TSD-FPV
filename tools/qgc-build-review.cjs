'use strict';
// Review-only local builder. Does not deploy, contact a server, or create a session.
// Usage: node tools/qgc-build-review.cjs SOURCE.html APPROVED_REVIEW_ORIGIN qgc-review-NAME.html
// The review Worker naming convention is proposed; no actual review URL is assumed or approved by this file.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
// 2026-12-03: re-audited the five isolation anchors and relay origin/API/form/socket code against the previous pinned blob.
const SOURCE_BLOB='d831394a1e3207913d3f71b9442daf11074bbed0';
function validateOrigin(value){if(typeof value!=="string"||!/^https:\/\/tsd-qgc-relay-review(?:-[a-z0-9]+)*\.flydragon103\.workers\.dev$/.test(value))throw Error("Require explicitly approved, separately named HTTPS review Worker origin (no path/query/fragment/credentials/port).");return value;}
function selectReviewOrigin(expected,location){return location.protocol==='https:'&&location.origin===expected?expected:null;}
function build(source,origin){
  origin=validateOrigin(origin);
  const changes=[
    ["  const qzDefaultOrigin='https://tsd-qgc-relay.flydragon103.workers.dev';\n  const qzOrigin=location.protocol==='https:'&&/^tsd-qgc-relay\\.[a-z0-9-]+\\.workers\\.dev$/i.test(location.hostname)?location.origin:qzDefaultOrigin;",
     "  // REVIEW ONLY: no fallback to production; the approved origin must serve this exact page.\n  const qzReviewOrigin="+JSON.stringify(origin)+";\n  const qzOrigin=("+selectReviewOrigin.toString()+")(qzReviewOrigin,location);"],
    ["  async function qzProbe(){\n    if(qzChecking)return false;","  async function qzProbe(){\n    if(!qzOrigin){qzHealth='unavailable';qzCheckedAt=0;qyMsg='검토 서버 주소 불일치: 연결 차단';qyPaint();return false;}\n    if(qzChecking)return false;"],
    ["async function qyAPI(origin,action,data){const c=","async function qyAPI(origin,action,data){if(!qzOrigin||origin!==qzOrigin)throw Error('검토 서버 주소 불일치');const c="],
    ["e.preventDefault();if(qySession||qyBusy||qzChecking||qzHealth!=='ready')return;const pw=","e.preventDefault();if(!qzOrigin||qySession||qyBusy||qzChecking||qzHealth!=='ready')return;const pw="],
    ["function apOpen(){apClose();const s=qySession;if(!s)return;apSocket=","function apOpen(){apClose();const s=qySession;if(!s||!qzOrigin||s.origin!==qzOrigin)return;apSocket="]
  ];
  let result=source;
  for(const [before,after] of changes){if(result.split(before).length!==2)throw Error("Patch anchor missing or ambiguous: "+before.slice(0,80));result=result.replace(before,()=>after);}
  if(result.includes("tsd-qgc-relay.flydragon103.workers.dev")||result.includes("qzDefaultOrigin"))throw Error("Production fallback remains");
  return result;
}
if(require.main===module){try{
  const args=process.argv.slice(2);if(args.length!==3)throw Error('Usage: node tools/qgc-build-review.cjs SOURCE.html APPROVED_REVIEW_ORIGIN qgc-review-NAME.html');
  const [input,origin,output]=args;
  if(!/^qgc-review-[a-z0-9-]+\.html$/i.test(path.basename(output))||path.resolve(input)===path.resolve(output))throw Error('Separate qgc-review-NAME.html output required');
  const bytes=fs.readFileSync(input);const html=bytes.toString('utf8');if(!Buffer.from(html,'utf8').equals(bytes))throw Error('Invalid UTF-8');
  const actualBlob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(actualBlob!==SOURCE_BLOB)throw Error('Source blob mismatch; re-audit before adapting this builder');
  const candidate=build(html,origin);fs.writeFileSync(output,candidate,{encoding:'utf8',flag:'wx'});
  console.log(JSON.stringify({scope:'review only; not deployed',sourceBlob:actualBlob,reviewOrigin:origin,outputSha256:createHash('sha256').update(candidate,'utf8').digest('hex')},null,2));
}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={build,validateOrigin,selectReviewOrigin};

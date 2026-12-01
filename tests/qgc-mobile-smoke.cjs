'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium, webkit } = require('playwright');
const mobileEngine = process.env.QGC_MOBILE_BROWSER || 'chromium';
assert.ok(['chromium','webkit'].includes(mobileEngine), 'unsupported mobile browser');
const mobileBrowser = { chromium, webkit }[mobileEngine];
const sessionRaceTest = require('./qgc-mobile-session-race.cjs');
const patchCss = fs.readFileSync(path.join(__dirname, '..', 'cloudflare', 'qgc-relay', 'mobile-ui-patch.css'), 'utf8');
const url = process.env.QGC_MOBILE_URL || 'https://tsd-qgc-relay.flydragon103.workers.dev/';
const origin = new URL(url).origin;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const historicalRevAPIndexSha256 = '61a1623c2496b6c32d07d3fae15b961747b9df346d05c0d6a217862533ecd6b0';
const patchId = 'tsd-qgc-mobile-ui-patch';

// Review candidate: audited session-generation guard plus versioned CSS.
// Never use a historical archive to overwrite the current Worker source.
function prepareCandidate(bytes) {
  const html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  assert.ok(Buffer.from(html, 'utf8').equals(bytes), 'UTF-8 round-trip changed the live asset');
  assert.ok(!html.includes(patchId), 'mobile source already contains the patch marker; inspect before applying again');
  assert.ok(!/<\/style\s*>/i.test(patchCss), 'unexpected closing style tag in patch CSS');
  const heads = [...html.matchAll(/<\/head\s*>/gi)];
  assert.equal(heads.length, 1, 'expected one unambiguous HTML head closing tag');
  const insertion = '\n<style id="' + patchId + '">\n' + patchCss + '\n</style>\n';
  const index = heads[0].index;
  const cssOnlyCandidate = html.slice(0, index) + insertion + html.slice(index);
  const restored = cssOnlyCandidate.slice(0, index) + cssOnlyCandidate.slice(index + insertion.length);
  assert.ok(Buffer.from(restored, 'utf8').equals(bytes), 'CSS insertion changed other HTML bytes');
  const sessionCandidate = sessionRaceTest.patch(html);
  const patchedHeads = [...sessionCandidate.matchAll(/<\/head\s*>/gi)];
  assert.equal(patchedHeads.length, 1, 'session candidate has ambiguous HTML head');
  const patchedIndex = patchedHeads[0].index;
  const candidate = sessionCandidate.slice(0, patchedIndex) + insertion + sessionCandidate.slice(patchedIndex);
  assert.equal(candidate.slice(0, patchedIndex) + candidate.slice(patchedIndex + insertion.length), sessionCandidate, 'combined candidate modified bytes outside intended CSS and session patch');
  for (const match of candidate.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new (require('node:vm').Script)(match[1]);
  return { candidate, audit: {
    scope: 'public mobile HTML only; not complete Worker source or deployment',
    sourceSha256: sha256(bytes),
    historicalRevAPIndexSha256,
    historicalRevAPMatches: sha256(bytes) === historicalRevAPIndexSha256,
    patchCssSha256: sha256(Buffer.from(patchCss, 'utf8')),
    cssOnlyCandidateSha256: sha256(Buffer.from(cssOnlyCandidate, 'utf8')),
    sessionCandidateSha256: sha256(Buffer.from(sessionCandidate, 'utf8')),
    candidateSha256: sha256(Buffer.from(candidate, 'utf8')),
    sourceBytes: bytes.length,
    candidateBytes: Buffer.byteLength(candidate, 'utf8'),
    cssOnlyByteReversible: true,
    combinedCssRemovalRestoresSessionCandidate: true,
    combinedCandidateIncludesSessionGuard: true
  }};
}


// Whole-document browser regression for the two reproduced races.
// Synthetic invitations and tokens only; all network traffic is intercepted.
// No real Relay server, authentication, physical device or aircraft connection.
async function verifySessionInBrowser(browser, original, candidate) {
  const base = 'https://qgc-session-review.invalid/';
  const report = [];
  for (const [revision, html] of [['original', original], ['combined', candidate]]) {
    for (const scenario of ['late-login', 'late-telemetry', 'normal-disconnect']) {
      if (revision === 'original' && scenario === 'normal-disconnect') continue;
      const context = await browser.newContext({ viewport: {width:390,height:844}, isMobile:true, hasTouch:true });
      try {
        const page = await context.newPage();
        const errors = [], external = [];
        page.on('pageerror', e => errors.push(String(e)));
        await page.route('**/*', route => {
          if (route.request().isNavigationRequest() && route.request().url().split('#')[0] === base)
            return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});
          external.push(new URL(route.request().url()).hostname);
          return route.abort();
        });
        await page.addInitScript(() => {
          const requests = [];
          Object.defineProperty(window,'__qgcTestRequests',{value:requests});
          window.fetch = (url, options) => {
            if (String(url)!=='/api/qgc') return Promise.reject(new Error('non-mock fetch blocked'));
            const request = JSON.parse(options.body);
            if (request.action==='depart') {
              requests.push({action:'depart', settled:true});
              return Promise.resolve(new Response('{}',{status:200}));
            }
            return new Promise((resolve,reject) => {
              const entry = {action:request.action, settled:false, resolve(data) {
                if (entry.settled) return;
                entry.settled=true;
                resolve(new Response(JSON.stringify(data),{status:200}));
              }};
              requests.push(entry);
              options.signal?.addEventListener('abort',()=>{if(!entry.settled){entry.settled=true;reject(new DOMException('Aborted','AbortError'));}},{once:true});
            });
          };
          // Deliberately disconnected mock socket: never open a real control channel.
          window.WebSocket = class {
            constructor(){this.readyState=0;this.bufferedAmount=0;}
            close(){this.readyState=3;this.onclose?.();}
            send(){throw new Error('unexpected mock socket transmission');}
          };
        });
        await page.goto(base+'#s='+'a'.repeat(32)+'&i='+'b'.repeat(48),{waitUntil:'domcontentloaded'});
        const waitRequest = action => page.waitForFunction(a=>window.__qgcTestRequests.some(r=>r.action===a&&!r.settled),action,{timeout:2000});
        const reply = (action,data) => page.evaluate(async ({action,data})=>{
          const req=window.__qgcTestRequests.find(r=>r.action===action&&!r.settled);
          if(!req) throw Error('mock request missing: '+action);
          req.resolve(data);
          await new Promise(resolve=>setTimeout(resolve,0));
        },{action,data});
        const snapshot = () => page.evaluate(()=>({
          connected:!!token, mode:state.mode||null, alt:state.alt??null, fresh,
          loginVisible:!document.getElementById('login').hidden,
          status:document.getElementById('topStatus').textContent,
          disabled:[...document.querySelectorAll('button[data-c]')].every(b=>b.disabled),
          departCount:window.__qgcTestRequests.filter(r=>r.action==='depart').length
        }));
        await waitRequest('login');
        if (scenario==='late-login') {
          await page.locator('#disconnect').click();
          await reply('login',{token:'c'.repeat(64)});
          const observed=await snapshot();
          assert.equal(observed.connected,revision==='original','late login outcome');
          assert.equal(observed.loginVisible,revision==='combined','late login visibility');
          assert.equal(observed.disabled,true,'controls enabled without approval');
          report.push({revision,scenario,observed});
        } else {
          await reply('login',{token:'c'.repeat(64)});
          await waitRequest('input');
          if(scenario==='normal-disconnect'){
            await reply('input',{state:{mode:'HOLD',alt:30,grant:false}});
            await page.waitForFunction(()=>document.getElementById('topStatus').textContent.includes('HOLD'));
            const live=await snapshot();
            assert.equal(live.connected,true);assert.equal(live.loginVisible,false);assert.equal(live.disabled,true);
          }
          await page.locator('#disconnect').click();
          if(scenario==='late-telemetry') await reply('input',{state:{mode:'MISSION',alt:123,grant:false}});
          const observed=await snapshot();
          assert.equal(observed.connected,false);assert.equal(observed.loginVisible,true);
          assert.equal(observed.mode,revision==='original'?'MISSION':null,'late telemetry restored stale mode');
          assert.equal(observed.alt,revision==='original'?123:null);
          assert.equal(observed.disabled,true);
          assert.equal(observed.departCount,1,'disconnect did not send mock depart');
          if(revision==='combined')assert.equal(observed.fresh,0);
          report.push({revision,scenario,observed});
        }
        assert.equal(errors.length,0,errors.join('; '));
        console.log('SESSION BROWSER PASS '+revision+' '+scenario);
      } finally { await context.close(); }
    }
  }
  assert.equal(report.length,5);
  return {scope:'whole-document browser test; synthetic fetch and disconnected mock socket; all non-document network blocked; not physical device or deployment',engine:mobileEngine,passed:5,total:5,results:report};
}

(async () => {
  const browser = await mobileBrowser.launch({ headless: true });
  const results = [];
  let sourceAudit = null, sourceBackup = null, verifiedCandidate = null;
  try {
    for (const mode of [
      { name: 'portrait-compact', width: 360, height: 800, expectedSidebar: 42 },
      { name: 'portrait', width: 390, height: 844, expectedSidebar: 44 },
      { name: 'landscape', width: 844, height: 390, expectedSidebar: 44 }
    ]) {
      const context = await browser.newContext({
        viewport: { width: mode.width, height: mode.height },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 1
      });
      const page = await context.newPage();
      const errors = [], apiRequests = [], websockets = [];
      page.on('pageerror', error => errors.push(String(error)));
      page.on('request', request => {
        const u = new URL(request.url());
        if (u.origin === origin && u.pathname.startsWith('/api/qgc')) apiRequests.push({ method: request.method(), path: u.pathname });
      });
      page.on('websocket', socket => websockets.push(socket.url()));
      await page.route('**/*', route => {
        const u = new URL(route.request().url());
        return u.origin === origin && !u.pathname.startsWith('/api/qgc') ? route.continue() : route.abort();
      });
      const liveResponse = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      assert.ok(liveResponse?.ok(), 'live mobile document unavailable');
      assert.equal(new URL(liveResponse.url()).origin, origin, 'unexpected mobile document origin');
      const liveHeaders = await liveResponse.allHeaders();
      assert.ok((liveHeaders['content-type'] || '').toLowerCase().startsWith('text/html'), 'live mobile document is not HTML');
      const sourceBytes = await liveResponse.body();
      const prepared = prepareCandidate(sourceBytes);
      if (sourceAudit) assert.deepEqual(prepared.audit, sourceAudit, 'live mobile source changed during viewport verification');
      else {
        sourceAudit = prepared.audit;
        sourceBackup = sourceBytes;
        verifiedCandidate = prepared.candidate;
        console.log('Live mobile HTML provenance: ' + JSON.stringify(sourceAudit));
      }
      await page.locator('#preview').waitFor({ state: 'visible' });
      await page.locator('#preview').click();
      await page.waitForFunction(() => document.getElementById('login').hidden && document.getElementById('topStatus').textContent.includes('HOLD'));
      await page.waitForTimeout(250);
      const state = await page.evaluate(() => {
        const mapRect = document.getElementById('map').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('button[data-c]')];
        const pads = [...document.querySelectorAll('.pad')];
        return {
          loginHidden: document.getElementById('login').hidden,
          previewText: document.getElementById('link').textContent,
          topStatus: document.getElementById('topStatus').textContent,
          map: { width: mapRect.width, height: mapRect.height },
          scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          viewportWidth: window.innerWidth,
          controlButtons: buttons.length,
          disabledControls: buttons.filter(button => button.disabled).length,
          padSizes: pads.map(pad => { const r = pad.getBoundingClientRect(); return { width: r.width, height: r.height }; }),
          simulationNotice: document.getElementById('note').textContent
        };
      });
      assert.equal(state.loginHidden, true, 'preview should close the login panel');
      assert.ok(state.previewText.includes('미리보기'), 'preview state label missing');
      assert.ok(state.topStatus.includes('HOLD'), 'preview flight state missing');
      assert.ok(state.map.width >= 200 && state.map.height >= 150, 'map viewport is too small');
      assert.ok(state.scrollWidth <= state.viewportWidth + 1, 'horizontal overflow ' + state.scrollWidth + '/' + state.viewportWidth);
      assert.ok(state.controlButtons > 0 && state.disabledControls === state.controlButtons, 'flight controls must remain disabled in preview');
      assert.equal(state.padSizes.length, 2, 'both virtual sticks must render');
      assert.ok(state.padSizes.every(pad => pad.width > 50 && pad.height > 50), 'virtual stick size too small');
      assert.ok(state.simulationNotice.includes('실제 항공기 제어 없음'), 'simulation-only notice missing');
      assert.equal(apiRequests.length, 0, 'preview must not call the Relay API');
      assert.equal(websockets.length, 0, 'preview must not open a WebSocket');
      assert.equal(errors.length, 0, errors.join('; '));
      await page.screenshot({ path: 'qgc-mobile-' + mode.name + '.png', fullPage: true });
      // Navigate the exact combined candidate (session guard and CSS),
      // not a live document modified after initialization.
      let candidateNavigationCount = 0;
      const candidateHeaders = { 'content-type': 'text/html; charset=utf-8' };
      for (const header of ['content-security-policy', 'content-security-policy-report-only', 'referrer-policy', 'x-content-type-options']) {
        if (liveHeaders[header]) candidateHeaders[header] = liveHeaders[header];
      }
      await page.route(url, async route => {
        if (!route.request().isNavigationRequest() || route.request().method() !== 'GET') return route.fallback();
        candidateNavigationCount++;
        return route.fulfill({ status: 200, headers: candidateHeaders, body: prepared.candidate });
      });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      assert.equal(candidateNavigationCount, 1, 'candidate document navigation was not intercepted exactly once');
      assert.equal(await page.locator('#' + patchId).count(), 1, 'candidate document is missing the versioned CSS');
      await page.locator('#preview').waitFor({ state: 'visible' });
      await page.locator('#preview').click();
      await page.waitForFunction(() => document.getElementById('login').hidden && document.getElementById('topStatus').textContent.includes('HOLD'));
      await page.waitForTimeout(250);
      const patchPreview = await page.evaluate(() => {
        const sideButtons = [...document.querySelectorAll('.side button')];
        return {
          minSideButtonWidth: Math.min(...sideButtons.map(button => button.clientWidth)),
          minSideButtonHeight: Math.min(...sideButtons.map(button => button.getBoundingClientRect().height)),
          gridColumns: getComputedStyle(document.querySelector('.center')).gridTemplateColumns,
          wordBreaks: [...new Set(sideButtons.map(button => getComputedStyle(button).wordBreak))],
          mapWidth: document.getElementById('map').getBoundingClientRect().width,
          mapHeight: document.getElementById('map').getBoundingClientRect().height,
          controls: document.querySelectorAll('button[data-c]').length,
          disabledControls: document.querySelectorAll('button[data-c]:disabled').length,
          pads: [...document.querySelectorAll('.pad')].map(pad => ({ width: pad.getBoundingClientRect().width, height: pad.getBoundingClientRect().height })),
          simulationNotice: document.getElementById('note').textContent,
          scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          viewportWidth: window.innerWidth
        };
      });
      assert.ok(patchPreview.minSideButtonWidth >= mode.expectedSidebar - 2, 'sidebar button content width is below the expected grid track: ' + patchPreview.minSideButtonWidth + ' px');
      assert.ok(patchPreview.minSideButtonHeight === 32, 'patched sidebar buttons must be exactly 32 px high');
      assert.ok(patchPreview.gridColumns.startsWith(mode.expectedSidebar + 'px '), 'unexpected sidebar grid columns: ' + patchPreview.gridColumns);
      assert.ok(patchPreview.wordBreaks.length === 1 && patchPreview.wordBreaks[0] === 'keep-all', 'Korean labels must not break inside words');
      assert.ok(patchPreview.mapWidth >= 200 && patchPreview.mapHeight >= 150, 'patched map viewport is too small');
      assert.equal(patchPreview.controls, state.controlButtons, 'candidate changed control count');
      assert.equal(patchPreview.disabledControls, patchPreview.controls, 'candidate enabled flight controls in preview');
      assert.equal(patchPreview.pads.length, 2, 'candidate lost a virtual stick');
      assert.ok(patchPreview.pads.every(pad => pad.width > 50 && pad.height > 50), 'candidate stick size too small');
      assert.ok(patchPreview.simulationNotice.includes('실제 항공기 제어 없음'), 'candidate lost simulation-only warning');
      assert.equal(apiRequests.length, 0, 'candidate preview attempted a Relay API request');
      assert.equal(websockets.length, 0, 'candidate preview attempted a WebSocket connection');
      assert.equal(errors.length, 0, errors.join('; '));
      assert.ok(patchPreview.scrollWidth <= patchPreview.viewportWidth + 1, 'patched layout has horizontal overflow');
      await page.screenshot({ path: 'qgc-mobile-' + mode.name + '-patch-preview.png', fullPage: true });
      results.push({ viewport: mode.name, pass: true, state, patchPreview });
      await context.close();
    }
    const report = { engine:mobileEngine, passed: results.length, total: 3, sourceAudit, candidateDeployment: 'not deployed', results };
    fs.writeFileSync('qgc-mobile-smoke.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    // Export only after all three candidate navigations pass. Refuse to
    // package an unapproved upstream revision even if layout tests pass.
    assert.equal(results.length, 3, 'incomplete viewport test');
    assert.equal(sourceAudit.historicalRevAPMatches, true, 'upstream HTML changed; re-review before exporting');
    assert.equal(sha256(sourceBackup), sourceAudit.sourceSha256);
    assert.equal(sha256(Buffer.from(verifiedCandidate, 'utf8')), sourceAudit.candidateSha256);
    // Independently reproduce stale-session races against the exact served HTML.
    // This is a mocked transport test, not a physical phone or deployment approval.
    const sessionRace = await sessionRaceTest.verify(sourceBackup);
    assert.equal(sessionRace.baseline.length, 2);
    assert.equal(sessionRace.corrected.length, 6);
    assert.equal(sessionRace.sourceSha256, sourceAudit.sourceSha256);
    assert.equal(sessionRace.candidateSha256, sourceAudit.sessionCandidateSha256, 'review artifact must contain the independently tested session patch');
    console.log('Session race regression: ' + JSON.stringify(sessionRace));
    const browserSession = await verifySessionInBrowser(browser, sourceBackup.toString('utf8'), verifiedCandidate);
    console.log('Browser session regression: ' + JSON.stringify(browserSession));
    const out = 'qgc-mobile-reviewed-candidate';
    fs.mkdirSync(out, { recursive: false });
    fs.writeFileSync(path.join(out, 'original-index.html'), sourceBackup, { flag: 'wx' });
    fs.writeFileSync(path.join(out, 'candidate-index.html'), verifiedCandidate, { flag: 'wx' });
    fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({
      ...sourceAudit,
      testedCommit: process.env.GITHUB_SHA || null,
      testedBrowserEngine: mobileEngine,
      testedViewports: results.map(r => r.viewport),
      candidateDeployment: 'not deployed',
      scope: 'Review only. Combined session guard and CSS; browser preview, isolated mocked transport and whole-document mocked session regression tested. Real mobile authentication, Worker source and deployment approval remain outstanding; no Worker code or secrets included.'
    }, null, 2), { flag: 'wx' });
    fs.writeFileSync(path.join(out, 'session-race-report.json'), JSON.stringify(sessionRace, null, 2), { flag: 'wx' });
    fs.writeFileSync(path.join(out, 'session-browser-report.json'), JSON.stringify(browserSession, null, 2), { flag: 'wx' });
    console.log('Review-only candidate exported: ' + sourceAudit.candidateSha256);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

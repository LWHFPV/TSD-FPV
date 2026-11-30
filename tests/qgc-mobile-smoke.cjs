'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const url = process.env.QGC_MOBILE_URL || 'https://tsd-qgc-relay.flydragon103.workers.dev/';
const origin = new URL(url).origin;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const mode of [
      { name: 'portrait', width: 390, height: 844 },
      { name: 'landscape', width: 844, height: 390 }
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
        return u.origin === origin ? route.continue() : route.abort();
      });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
      const patchCss = [
        '.center{gap:3px;grid-template-columns:44px minmax(0,1fr) 44px}',
        '.side button{min-height:32px;height:32px;padding:3px 1px;font-size:10px;line-height:1.1;word-break:keep-all;white-space:normal}',
        '@media(max-width:380px){.center{grid-template-columns:42px minmax(0,1fr) 42px}.side button{font-size:10px;word-break:keep-all;white-space:normal}}'
      ].join('');
      await page.addStyleTag({ content: patchCss });
      const patchPreview = await page.evaluate(() => {
        const sideButtons = [...document.querySelectorAll('.side button')];
        return {
          minSideButtonWidth: Math.min(...sideButtons.map(button => button.clientWidth)),
          wordBreaks: [...new Set(sideButtons.map(button => getComputedStyle(button).wordBreak))],
          mapWidth: document.getElementById('map').getBoundingClientRect().width,
          scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          viewportWidth: window.innerWidth
        };
      });
      assert.ok(patchPreview.minSideButtonWidth >= 42, 'patched sidebar columns must be at least 42 px');
      assert.ok(patchPreview.wordBreaks.length === 1 && patchPreview.wordBreaks[0] === 'keep-all', 'Korean labels must not break inside words');
      assert.ok(patchPreview.mapWidth >= 200, 'patched map viewport is too small');
      assert.ok(patchPreview.scrollWidth <= patchPreview.viewportWidth + 1, 'patched layout has horizontal overflow');
      await page.screenshot({ path: 'qgc-mobile-' + mode.name + '-patch-preview.png', fullPage: true });
      results.push({ viewport: mode.name, pass: true, state, patchPreview });
      await context.close();
    }
    const report = { passed: results.length, total: results.length, results };
    fs.writeFileSync('qgc-mobile-smoke.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';
// 오프라인 읽기, 접근성 자동 검사(axe), 첫 화면 성능 예산을 본다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { BUILD, buildPages, contentType, copySite, openBrowser } = require('./browser.cjs');
const budget = require('./budget.json');

const { temp, web } = copySite('jogan-reader-');
// 운영 배포와 같은 순서로 지면을 만들고 CSS·JS를 묶는다(성능 예산은 묶은 결과로 잰다)
buildPages(web);
const packed = path.join(temp, 'packed');
execFileSync('python3', [path.join(BUILD, 'build_edition_assets.py'), web, packed]);
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

// 서비스 워커는 보안 맥락(localhost)의 실제 HTTP 응답에서만 동작하므로 작은 정적 서버를 띄운다
let offline = false;
const server = http.createServer((request, response) => {
  if (offline) { request.socket.destroy(); return; }
  const url = new URL(request.url, 'http://localhost');
  let file = path.join(packed, decodeURIComponent(url.pathname));
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  else if (!path.extname(file)) file += '.html';
  if (!file.startsWith(packed) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { 'Content-Type': contentType(file) });
  response.end(fs.readFileSync(file));
});

let browser;
let origin;
let checks = 0;

async function surface(options = {}) {
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: options.width || 1280, height: 900 }, reducedMotion: 'reduce', serviceWorkers: options.serviceWorkers ? 'allow' : 'block', bypassCSP: Boolean(options.axe) });
  if (options.init) await context.addInitScript(options.init);
  const page = await context.newPage();
  const errors = [];
  const csp = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content Security Policy/.test(message.text())) csp.push(message.text()); });
  await context.route((url) => !url.href.startsWith(origin), (route) => route.abort());
  return { context, page, errors, csp };
}

async function check(name, options, run) {
  const state = await surface(options);
  try {
    await run(state.page, state.context);
    assert.deepEqual(state.errors, [], '처리되지 않은 브라우저 오류');
    assert.deepEqual(state.csp, [], 'CSP 위반');
    console.log('통과:', name);
    checks += 1;
  } finally { await state.context.close(); }
}

async function ready(page) {
  await page.waitForFunction(() => document.documentElement.dataset.loadState === 'ready');
}

async function axe(page, label, exclude = []) {
  await page.addScriptTag({ content: axeSource });
  const result = await page.evaluate(async (skip) => window.axe.run({ exclude: skip }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] }), exclude);
  const found = result.violations.map((violation) => violation.id + ' · ' + violation.nodes.length + '곳 · ' + violation.nodes.slice(0, 2).map((node) => node.target.join(' ')).join(' / '));
  assert.deepEqual(found, [], label + ' 접근성 위반');
}

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://localhost:' + server.address().port;
  browser = await openBrowser();
  try {
    await check('기사 창·찾기 창·어두운 화면 접근성(axe)', { axe: true }, async (page) => {
      await page.goto(origin + '/');
      await ready(page);
      await page.locator('.kms-card__link').first().click();
      await page.waitForFunction(() => document.getElementById('artDlg').open);
      await axe(page, '기사 창');
      await page.keyboard.press('Escape');
      await page.locator('#searchBtn').click();
      await page.locator('#q').fill('AI');
      await axe(page, '찾기 창');
      await page.keyboard.press('Escape');
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await axe(page, '어두운 첫 화면');
    });

    await check('오프라인일 때 마지막으로 연 호를 보관본으로', { serviceWorkers: true, init: () => localStorage.setItem('kj-sw-test', 'true') }, async (page) => {
      await page.goto(origin + '/');
      await ready(page);
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await ready(page);
      await page.waitForFunction(() => caches.keys().then((names) => names.some((name) => name.startsWith('kj-offline-'))));
      offline = true;
      try {
        await page.reload();
        await ready(page);
        assert.ok((await page.locator('#leadH').innerText()).length > 0);
      } finally { offline = false; }
    });

    for (const [route, label] of [['/', 'IT 첫 화면'], ['/about/how/', '작동 원리'], ['/it/', 'IT 모음'], ['/embed/it/', '임베드 위젯']]) {
      await check('접근성 자동 검사(axe) · ' + label, { axe: true }, async (page) => {
        await page.goto(origin + route);
        if (route === '/') await ready(page);
        await axe(page, label);
      });
    }

    await check('첫 화면 성능 예산(전송량·요청 수·요소 수)', {}, async (page) => {
      const responses = [];
      page.on('response', (response) => { if (response.url().startsWith(origin)) responses.push(response); });
      await page.goto(origin + '/', { waitUntil: 'load' });
      await ready(page);
      await page.waitForLoadState('networkidle');
      let bytes = 0;
      for (const response of responses) bytes += (await response.body().catch(() => Buffer.alloc(0))).length;
      const elements = await page.evaluate(() => document.getElementsByTagName('*').length);
      console.log(`  측정: 요청 ${responses.length}개 · ${Math.round(bytes / 1024)}KB · 요소 ${elements}개`);
      assert.ok(responses.length <= budget.requests, `요청 ${responses.length}개 > 예산 ${budget.requests}개`);
      assert.ok(bytes <= budget.kilobytes * 1024, `전송 ${Math.round(bytes / 1024)}KB > 예산 ${budget.kilobytes}KB`);
      assert.ok(elements <= budget.elements, `요소 ${elements}개 > 예산 ${budget.elements}개`);
    });

    assert.ok(checks >= 7);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });

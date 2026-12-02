'use strict';
// 독자 도구(읽음·저장·관심 분야·찾기·이어 읽기·데이터 카드)와 오프라인 읽기, 접근성 자동 검사(axe), 첫 화면 성능 예산을 본다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { openBrowser } = require('./browser.cjs');
const budget = require('./budget.json');

const repo = path.resolve(__dirname, '../../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jogan-reader-'));
const web = path.join(temp, 'web');
fs.cpSync(path.join(repo, 'frontend-vanilla-js'), web, { recursive: true });
// 운영 배포와 같은 순서로 지면을 만들고 CSS·JS를 묶는다(성능 예산은 묶은 결과로 잰다)
const build = path.join(repo, 'backend-python/pipeline/build');
execFileSync('python3', ['-c', 'import sys;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import build_pages as b;b.PUBLIC=Path(sys.argv[2]);b.ISSUES=b.PUBLIC/"data/issues";b.build()', build, web]);
const packed = path.join(temp, 'packed');
execFileSync('python3', [path.join(build, 'build_edition_assets.py'), web, packed]);
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml' };

// 서비스 워커는 보안 맥락(localhost)의 실제 HTTP 응답에서만 동작하므로 작은 정적 서버를 띄운다
let offline = false;
const server = http.createServer((request, response) => {
  if (offline) { request.socket.destroy(); return; }
  const url = new URL(request.url, 'http://localhost');
  let file = path.join(packed, decodeURIComponent(url.pathname));
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  else if (!path.extname(file)) file += '.html';
  if (!file.startsWith(packed) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
  response.end(fs.readFileSync(file));
});

let browser;
let origin;
let checks = 0;

async function surface(options = {}) {
  const context = await browser.newContext({ viewport: { width: options.width || 1280, height: 900 }, reducedMotion: 'reduce', serviceWorkers: options.serviceWorkers ? 'allow' : 'block', bypassCSP: Boolean(options.axe) });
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
    const latest = JSON.parse(fs.readFileSync(path.join(packed, 'it/today.json'), 'utf8'));
    const hasIt = latest.items.length > 1;

    await check('읽음 표시·새 기사만·저장·내보내기·이어 읽기', {}, async (page) => {
      await page.goto(origin + '/');
      await ready(page);
      if (!hasIt) return;
      const headlines = page.locator('#natHeadlines .nat-headline');
      await headlines.nth(1).click();
      assert.equal(await headlines.nth(1).getAttribute('data-read'), '');
      assert.equal(await page.locator('#kjReaderBar [data-kit="unread"] .kj-count').innerText(), String(latest.items.length - 1));
      await page.locator('#kjReaderBar [data-kit="unread"]').click();
      assert.equal(await page.locator('#kjReaderBar [data-kit="unread"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('#natHeadlines li').nth(1).isVisible(), false);
      const title = await page.locator('#natArticleTitle').innerText();
      await page.locator('#natArticle [data-kit-save]').click();
      assert.equal(await page.locator('#natArticle [data-kit-save]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('#kjReaderBar [data-kit="saved"] .kj-count').innerText(), '1');
      await page.locator('#kjReaderBar [data-kit="saved"]').click();
      const dialog = page.locator('#kjSaved');
      assert.equal(await dialog.isVisible(), true);
      assert.equal(await dialog.locator('.kj-saved a').innerText(), title);
      const download = page.waitForEvent('download');
      await dialog.getByRole('button', { name: '마크다운으로 받기' }).click();
      // 전체 검사는 원격 연결이라 path()를 쓸 수 없어 임시 폴더에 저장해 읽는다
      const file = path.join(temp, 'saved.md');
      await (await download).saveAs(file);
      // 마크다운 링크가 깨지지 않게 내보낼 때 제목의 대괄호를 뺀다. [현장] 같은 말머리가 붙은 제목도 같은 기준으로 견준다
      const exported = title.replace(/[[\]]/g, '');
      assert.match(fs.readFileSync(file, 'utf8'), new RegExp('^# 대한민국 조간 · 저장한 기사[\\s\\S]*' + exported.replace(/[.*+?^${}()|\\]/g, '\\$&')));
      await page.keyboard.press('Escape');
      // 다시 열면 같은 호에서 읽던 기사로 돌아갈 수 있다
      await page.reload();
      await ready(page);
      const resume = page.locator('#kjReaderBar [data-kit="resume"]');
      assert.equal(await resume.count(), 1);
      await resume.click();
      assert.equal(await page.locator('#natArticleTitle').innerText(), title);
      assert.equal(await page.locator('#natHeadlines li').nth(1).isVisible(), false, '새 기사만 보기 설정 유지');
    });

    await check('관심 분야를 고르면 그 분야 기사가 먼저', {}, async (page) => {
      await page.goto(origin + '/');
      await ready(page);
      if (!hasIt) return;
      const cats = [...new Set(latest.items.map((item) => item.category))];
      const pick = cats[cats.length - 1];
      await page.locator('#kjReaderBar [data-kit="interests"]').click();
      await page.locator('#kjInterests').getByLabel(pick, { exact: true }).check();
      await page.locator('#kjInterests').getByRole('button', { name: '저장' }).click();
      assert.equal(await page.locator('#kjInterests').isVisible(), false);
      assert.match(await page.locator('#natHeadlines .nat-headline').first().locator('.nat-headline__meta').innerText(), new RegExp('^' + pick));
      assert.match(await page.locator('#kjReaderStatus').innerText(), new RegExp(pick));
    });

    await check('찾기 팔레트·단축키와 판례 검색 전달', {}, async (page) => {
      await page.goto(origin + '/');
      await ready(page);
      await page.keyboard.press('Control+k');
      const palette = page.locator('#kjPalette');
      assert.equal(await palette.isVisible(), true);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'kjPaletteInput');
      await page.keyboard.type('지난 호');
      assert.ok(await palette.locator('[role="option"]').count() >= 1);
      assert.equal(await page.locator('#kjPaletteInput').getAttribute('aria-activedescendant'), 'kjPaletteOption0');
      await page.locator('#kjPaletteInput').fill('전세금');
      await palette.locator('[role="option"]').last().click();
      await page.waitForURL(/\/law\/$/);
      await page.goBack();
      await ready(page);
      if (!hasIt) return;
      const first = await page.locator('#natArticleTitle').innerText();
      await page.locator('body').press('j');
      assert.notEqual(await page.locator('#natArticleTitle').innerText(), first);
      await page.locator('body').press('k');
      assert.equal(await page.locator('#natArticleTitle').innerText(), first);
      await page.locator('body').press('s');
      assert.equal(await page.locator('#natArticle [data-kit-save]').getAttribute('aria-pressed'), 'true');
      await page.locator('body').press('?');
      assert.equal(await page.locator('#kjPaletteKeys').isVisible(), true);
    });

    await check('IT 데이터 카드: 매체 분포·키워드·복습 문제·용어 풀이', {}, async (page) => {
      await page.goto(origin + '/');
      await ready(page);
      if (!hasIt) return;
      const section = page.locator('#itInsights');
      await section.waitFor();
      assert.match(await section.innerText(), /매체 \d+곳/);
      const insights = JSON.parse(fs.readFileSync(path.join(packed, 'data/it-insights.json'), 'utf8'));
      if (insights.trend.keywords.length) assert.equal(await section.locator('.kj-trend li').count(), insights.trend.keywords.length);
      if (insights.quiz) {
        const quiz = section.locator('.kj-quiz');
        await quiz.getByRole('button', { name: '정답 확인' }).click();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'kjQuiz0');
        await quiz.getByLabel(insights.quiz.answer, { exact: true }).check();
        await quiz.getByRole('button', { name: '정답 확인' }).click();
        assert.match(await quiz.locator('[role="status"]').innerText(), /^정답입니다/);
      }
      // 용어 풀이는 지면 격자 아래에 따로 그리고, 기사 덱은 고른 기사 높이만 차지해 아래에 빈칸을 남기지 않는다
      for (let i = 0; i < latest.items.length; i++) {
        await page.locator('body').press('j');
        assert.ok(await page.locator('.nat-deck').evaluate((node) => Math.abs(node.offsetHeight - node.querySelector('#natArticle').offsetHeight)) <= 1);
      }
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
        assert.ok((await page.locator('#natH').innerText()).length > 0);
      } finally { offline = false; }
    });

    for (const [route, label] of [['/', 'IT 첫 화면'], ['/about/how/', '작동 원리'], ['/it/', 'IT 모음'], ['/embed/it/', '임베드 위젯']]) {
      await check('접근성 자동 검사(axe) · ' + label, { axe: true }, async (page) => {
        await page.goto(origin + route);
        if (route === '/') {
          await ready(page);
          await page.locator('#itInsights').waitFor({ state: 'attached' }).catch(() => {});
        }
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

    assert.ok(checks >= 9);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });

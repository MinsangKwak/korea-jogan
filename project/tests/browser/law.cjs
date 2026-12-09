'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildPages, copySite, openBrowser } = require('./browser.cjs');

const origin = 'https://jogan.test';
const production = 'https://korea-jogan.com';
const dataPath = '/law/data/';
const manifestPath = dataPath + 'catalogue-status.json';
const privateMarker = 'local-only-reader-7341';
const source = id => 'https://www.law.go.kr/LSW/precInfoP.do?precSeq=' + id;
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.webp': 'image/webp' };

async function surface(browser, web, width, options = {}) {
  const { siteOrigin = origin, automated = false, ...contextOptions } = options;
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width, height: 844 }, reducedMotion: 'reduce', ...contextOptions });
  // 기존 검사는 전국 지면을 고른 독자의 화면을 본다. IT 첫 화면은 smoke.cjs가 따로 검사한다
  await context.addInitScript(flag => Object.defineProperty(navigator, 'webdriver', { get: () => flag }), automated);
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push({ url: request.url(), body: request.postData(), referrer: request.headers().referer }));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== siteOrigin) return route.fulfill({ body: '', contentType: 'application/javascript' });
    const routePath = /^\/\d{4}-\d{2}-\d{2}$/.test(url.pathname) ? url.pathname + '.html' : url.pathname;
    const filename = path.join(web, routePath, routePath.endsWith('/') ? 'index.html' : '');
    try {
      const body = await fs.promises.readFile(filename);
      return route.fulfill({ body, contentType: types[path.extname(filename)] || 'application/octet-stream' });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  return { page, requests, context, errors };
}

async function press(locator, key = 'Enter') {
  await locator.focus();
  await locator.press(key);
}

async function checkLawPrivacy(page, requests) {
  const state = await page.evaluate(() => ({
    page: location.href, history: history.state, events: window.dataLayer || [],
    local: Object.entries(localStorage), session: Object.entries(sessionStorage),
  }));
  assert.ok(!JSON.stringify([state, requests]).includes(privateMarker), '입력한 사연이 주소·요청·저장소·분석 이벤트에 포함됨');
  assert.equal(requests.some(request => new URL(request.url).origin !== origin), false, '법률면의 외부 자동 요청');
  assert.equal(await page.locator('meta[name="referrer"]').getAttribute('content'), 'no-referrer');
  assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /(?:^|; )connect-src 'self'(?:;|$)/);
}

async function lawAnalytics(browser, web) {
  const { context, page, requests, errors } = await surface(browser, web, 390, { siteOrigin: production });
  const helper = '/src/core/law-pageview.html';
  const tag = 'https://www.googletagmanager.com/gtag/js?id=G-RNLCEWH9M6';
  const readerCookie = 'GA1.1.123456789.1234567890';
  const outbound = start => requests.slice(start).filter(request => new URL(request.url).origin !== production);
  try {
    await context.addCookies([{ name: '_ga', value: readerCookie, url: production }]);
    for (const [pathname, field] of [['/law/', '#lawQuery'], ['/law/calendar/', '#cal-q']]) {
      const start = requests.length;
      const tagLoaded = page.waitForRequest(tag);
      await page.goto(production + pathname + '?q=' + privateMarker + '&utm_campaign=' + privateMarker + '#private', {
        referer: 'https://search.example/term/' + privateMarker + '?source=private',
      });
      const frameElement = page.locator('iframe[src="' + helper + '"]');
      await frameElement.waitFor({ state: 'attached' });
      assert.equal(await frameElement.count(), 1);
      assert.equal(await frameElement.getAttribute('referrerpolicy'), 'no-referrer');
      await tagLoaded;
      const frame = await (await frameElement.elementHandle()).contentFrame();
      assert.equal(frame.url(), production + helper);
      assert.equal(await frame.locator('form, input, textarea, select, a[href], [contenteditable]').count(), 0);
      assert.equal(await frame.evaluate(() => document.referrer), '');
      assert.ok(await frame.evaluate(value => document.cookie.split('; ').includes('_ga=' + value), readerCookie),
        '기존 독자의 동일한 GA 쿠키를 두 지면에서도 사용 가능');
      const policy = await frame.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
      assert.ok(!policy.includes('doubleclick') && !policy.includes('googlesyndication') && !policy.includes('gc.zgo.at'));
      assert.equal(await frame.locator('meta[name="referrer"]').getAttribute('content'), 'no-referrer');
      await frame.waitForFunction(() => (window.dataLayer || []).some(entry => entry[0] === 'event'));
      await page.locator(field).fill(privateMarker + '-typed');
      await page.locator(field).press('Enter');
      const queue = await frame.evaluate(() => window.dataLayer.map(entry => Array.from(entry)));
      const config = queue.find(([action]) => action === 'config');
      assert.ok(config && config[2].send_page_view === false, '자동 페이지뷰와 중복 집계 방지');
      const events = queue.filter(([action]) => action === 'event');
      assert.deepEqual(events.map(entry => entry[1]), ['page_view']);
      assert.equal(events[0][2].page_location, production + pathname);
      assert.equal(events[0][2].page_referrer, 'https://search.example');
      assert.equal(events[0][2].page_title, await page.title());
      assert.equal(await page.evaluate(() => typeof window.gtag), 'undefined');
      const external = outbound(start);
      assert.deepEqual(external.map(request => request.url), [tag]);
      assert.ok(external.every(request => !request.referrer), 'Google 스크립트 요청의 리퍼러 제외');
      assert.ok(!JSON.stringify([queue, external]).includes(privateMarker), '법률 검색어·입력·리퍼러 상세 경로 제외');
    }
    const before = requests.length;
    await page.goto(production + helper);
    await page.goto(production + '/law/?kj-internal=1');
    await page.goto(production + '/law/calendar/');
    assert.deepEqual(outbound(before), [], '직접 연 측정 프레임과 운영자 방문 제외');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
  const automated = await surface(browser, web, 390, { siteOrigin: production, automated: true });
  try {
    await automated.page.goto(production + '/law/');
    assert.ok(automated.requests.every(request => new URL(request.url).origin === production), '자동화 방문 제외');
    console.log('통과: 판례·캘린더 직접 유입 1회, 검색어·개인 입력 비공개, 운영자·자동화 방문 제외');
  } finally {
    await automated.context.close();
  }
}

async function readerFlow(browser, web) {
  const { context, page, requests, errors } = await surface(browser, web, 320);
  try {
    await page.goto(origin + '/law/?theme=property');
    const result = page.locator('#lawOutput');
    await result.locator('.desk-record').first().waitFor();
    const input = page.locator('#lawQuery');
    await input.fill('문');
    await input.press('Enter');
    assert.equal(await input.getAttribute('aria-invalid'), 'true');
    assert.equal(await input.evaluate(node => node === document.activeElement), true);

    await input.fill('보증금 ' + privateMarker);
    await input.press('Enter');
    await page.locator('#lawStatus').filter({ hasText: privateMarker }).waitFor();
    assert.equal(await page.locator('#lawResultTitle:focus').count(), 1);
    await checkLawPrivacy(page, requests);
    await input.fill('2024마8598');
    await input.press('Enter');
    const original = result.getByRole('link', { name: /공식 판례 원문 · 2024마8598/ });
    await original.waitFor();
    assert.equal(await original.getAttribute('href'), source(612117));
    const first = page.locator('[data-law-save-id="612117"]');
    await press(first, 'Space');
    assert.equal(await first.getAttribute('aria-pressed'), 'true');
    await checkLawPrivacy(page, requests);

    await press(page.getByRole('link', { name: '생활 법률 이슈', exact: true }));
    const topics = page.getByRole('list', { name: '생활 쟁점 목록' });
    await topics.waitFor();
    assert.ok(await topics.getByRole('link').count() >= 6);
    await press(topics.locator('a[href="?issue=rental-deposit"]'));
    assert.equal(await first.getAttribute('aria-pressed'), 'true');
    await press(page.locator('[data-law-save-id="207484"]'));
    await press(page.getByRole('link', { name: '보관한 판례 비교하기' }));
    await page.reload();
    const left = page.getByRole('combobox', { name: '첫 번째 판례' });
    const right = page.getByRole('combobox', { name: '두 번째 판례' });
    await left.selectOption('612117');
    assert.equal(await right.locator('option[value="612117"]').count(), 0);
    await right.selectOption('207484');
    const pair = page.getByRole('region', { name: '두 판례 비교' });
    assert.deepEqual(await pair.getByRole('link').evaluateAll(links => links.map(link => link.href)), [source(612117), source(207484)]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '모바일 비교 화면 넘침');
    await press(pair.getByRole('button', { name: '비교 선택 초기화' }));
    assert.equal(await left.evaluate(node => node === document.activeElement), true);
    assert.equal(await pair.getByRole('article').count(), 0);

    await page.goBack();
    const calendar = page.getByRole('link', { name: '입법 일정 보기' });
    assert.equal(new URL(await calendar.getAttribute('href'), origin).searchParams.get('q'), '주택임대차보호법');
    await press(calendar);
    await page.locator('#cal-records li > a').first().waitFor();
    assert.equal(await page.locator('#cal-q').inputValue(), '주택임대차보호법');
    assert.match(await page.locator('#cal-records li > a').first().getAttribute('href'), /^https:\/\/(?:[\w-]+\.)*(?:assembly|law|lawmaking)\.go\.kr\//);
    await page.locator('#cal-q').fill(privateMarker);
    await page.locator('#cal-q').press('Enter');
    assert.equal(await page.locator('#cal-result-title:focus').count(), 1);
    await checkLawPrivacy(page, requests);
    await press(page.locator('#cal-today'));
    const today = page.locator('#cal-days [aria-current="date"]');
    const seoulDate = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()));
    assert.equal(await today.getAttribute('data-date'), seoulDate);
    await press(page.locator('#cal-prev'));
    assert.notEqual(await page.locator('#cal-month').inputValue(), seoulDate.slice(0, 7));
    await press(page.locator('#cal-next'));
    assert.equal(await page.locator('#cal-month').inputValue(), seoulDate.slice(0, 7));
    await press(today, 'ArrowRight');
    const next = new Date(seoulDate + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    assert.equal(await page.locator('#cal-days [aria-pressed="true"]:focus').getAttribute('data-date'), next.toISOString().slice(0, 10));
    assert.deepEqual(errors, []);
    console.log('통과: 사건번호 검색 → 생활 쟁점 → 보관·비교 → 입법 캘린더, 키보드·사연 비공개');
  } finally {
    await context.close();
  }
}

async function adminIntegrity(browser, web) {
  const { context, page, requests, errors } = await surface(browser, web, 1440);
  const manifest = JSON.parse(fs.readFileSync(path.join(web, manifestPath), 'utf8'));
  const expected = manifest.files.map(entry => dataPath + entry.file).sort();
  const dataRequests = () => requests.map(request => new URL(request.url).pathname).filter(url => url.startsWith(dataPath));
  try {
    assert.equal(expected.length, 18);
    await page.route(origin + manifestPath, route => route.fulfill({ status: 503, body: '' }), { times: 1 });
    await page.goto(origin + '/admin/');
    await page.locator('#retryLaw:visible').waitFor();
    assert.deepEqual(dataRequests(), [manifestPath]);
    await press(page.locator('#retryLaw'));
    await page.locator('#lawDetails:not([hidden])').waitFor();
    assert.deepEqual(dataRequests(), [manifestPath, manifestPath], '검사 버튼을 누르기 전에 원자료를 내려받음');
    assert.match(await page.locator('#lawStatusMessage').textContent(), /18개 파일/);
    assert.equal(await page.locator('#lawFileRows tr').count(), 18);
    await press(page.locator('#lawDetails summary'));

    const entry = manifest.files.find(item => item.file === 'gazette-preview.json');
    const bytes = fs.readFileSync(path.join(web, dataPath, entry.file));
    bytes[bytes.length - 1] ^= 1;
    await page.route(origin + dataPath + entry.file, route => route.fulfill({ body: bytes, contentType: 'application/json' }), { times: 1 });
    const verify = page.locator('#verifyLaw');
    await press(verify);
    const status = page.locator('#lawVerification');
    await status.filter({ hasText: '일치 17개 / 확인 실패 1개' }).waitFor();
    assert.deepEqual(dataRequests().slice(2).sort(), expected);
    const failed = page.locator('#lawFileRows tr').filter({ has: page.locator('[data-failed="true"]') });
    assert.equal(await failed.count(), 1);
    assert.equal(await failed.getByRole('rowheader').textContent(), entry.label);

    await press(verify);
    await status.filter({ hasText: '일치 18개 / 확인 실패 0개' }).waitFor();
    assert.deepEqual(dataRequests().slice(2 + expected.length).sort(), expected);
    assert.equal(await page.locator('#lawFileRows td[data-failed]').count(), 0);
    assert.equal(await page.locator('#lawFileRows').getByRole('cell', { name: '일치', exact: true }).count(), 18);
    assert.deepEqual(errors, []);
    console.log('통과: 관리자 수록 목록 자동 조회·재시도, 동일 길이 파일 변경 감지와 18개 SHA-256 복구');
  } finally {
    await context.close();
  }
}

(async () => {
  const { temp, web } = copySite('jogan-law-');
  let browser;
  try {
    buildPages(web);
    browser = await openBrowser();
    await readerFlow(browser, web);
    await lawAnalytics(browser, web);
    await adminIntegrity(browser, web);
  } finally {
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

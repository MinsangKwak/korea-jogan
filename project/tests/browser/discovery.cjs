'use strict';
// 검색 도착 페이지는 스크립트 없이 읽히고 모바일과 측정 제외 기준도 유지해야 한다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { MIME, buildPages, contentType, copySite, openBrowser, siteFile } = require('./browser.cjs');
const { checkQuestionRecall } = require('./question-recall.cjs');
const { temp, web } = copySite('jogan-discovery-');
const pages = buildPages(web);
const origin = 'http://jogan.test';
let browser;
let checks = 0;
// 생성 페이지는 날마다 늘어 CI는 번호/조각수(JOGAN_DISCOVERY_SHARD)로 순회를 나눈다. 순회가 아닌 검사는 0번만 돌린다
const [shardIndex, shardCount] = (process.env.JOGAN_DISCOVERY_SHARD || '0/1').split('/').map(Number);
const swept = pages.filter((_, index) => index % shardCount === shardIndex);

async function surface(options = {}) {
  const context = await browser.newContext({ locale: options.locale || 'ko-KR', viewport: { width: options.width || 390, height: 844 }, reducedMotion: 'reduce', colorScheme: options.dark ? 'dark' : 'light', javaScriptEnabled: options.javaScriptEnabled !== false });
  if (options.human) await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  if (options.internal) await context.addInitScript(() => localStorage.setItem('kj-internal', '1'));
  await context.addInitScript(() => {
    window.discoveryCspEvents = [];
    addEventListener('securitypolicyviolation', (event) => window.discoveryCspEvents.push(event.effectiveDirective + ': ' + event.blockedURI));
  });
  const page = await context.newPage();
  const errors = [], missing = [], external = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      external.push(url.href);
      return route.fulfill({ status: 200, body: '', contentType: route.request().resourceType() === 'script' ? MIME['.js'] : MIME['.css'] });
    }
    // 원문 사진 목록은 배포 때 만들어 저장소에는 없다. 없을 때 패턴만 보이는 것이 정상이다
    if (url.pathname === '/data/images.json') return route.fulfill({ status: 404, body: '' });
    const file = siteFile(web, url.pathname);
    try { return route.fulfill({ body: fs.readFileSync(file), contentType: contentType(file) }); }
    catch { missing.push(url.pathname); return route.fulfill({ status: 404, body: '' }); }
  });
  return { page, context, errors, missing, external };
}

// 좁은 화면은 설정 단추 대신 ☰ 안의 '읽기 설정'으로 연다
async function openSettings(page) {
  if (await page.locator('#settingsBtn').isVisible()) await page.locator('#settingsBtn').click();
  else { await page.locator('#menuBtn').click(); await page.locator('#mainNav .hd-set button').click(); }
}

async function check(name, options, run, everyShard = false) {
  if (shardIndex !== 0 && !everyShard) return;
  const state = await surface(options);
  try {
    await run(state);
    assert.deepEqual(state.errors, [], '처리되지 않은 브라우저 오류');
    assert.deepEqual(state.missing, [], '정적 파일 누락');
    if (options.javaScriptEnabled !== false) assert.deepEqual(await state.page.evaluate(() => window.discoveryCspEvents), [], 'CSP 위반');
    console.log('통과:', name);
    checks += 1;
  } finally { await state.context.close(); }
}

// 같은 맥락에서 탭 몇 개로 생성 페이지를 나눠 읽는다. 첫 탭은 check()가 오류·누락을 모으는 그 탭이다
const SWEEP_TABS = 3;
async function sweep(state, visit) {
  const tabs = [state.page];
  for (let index = 1; index < SWEEP_TABS; index += 1) {
    const page = await state.context.newPage();
    page.on('pageerror', (error) => state.errors.push(error.message));
    tabs.push(page);
  }
  let next = 0;
  await Promise.all(tabs.map(async (page) => {
    while (next < swept.length) await visit(page, swept[next++]);
  }));
}

(async () => {
  browser = await openBrowser();
  try {
    assert.ok(pages.length >= 3, '검색 도착 페이지가 생성되지 않음');
    if (shardIndex === 0) await checkQuestionRecall(check, origin);
    // 제목 중복은 조각을 나누면 서로 못 보므로 파일에서 전체를 한 번에 대조한다
    const fileTitles = new Map();
    for (const routePath of pages) {
      const title = fs.readFileSync(siteFile(web, routePath), 'utf8').match(/<title>([^<]*)<\/title>/)?.[1];
      assert.ok(title, '제목 없음: ' + routePath);
      assert.ok(!fileTitles.has(title), '중복 제목: ' + title + ' ' + fileTitles.get(title) + ' ' + routePath);
      fileTitles.set(title, routePath);
    }
    await check('고른 언어가 없으면 브라우저 언어로: 한국어 아니면 영어, ?lang=ko는 기억', { locale: 'en-US', width: 1280 }, async ({ page }) => {
      // 첫 화면은 짝 영어 지면(/en/)으로 옮긴다
      await page.goto(origin + '/');
      await page.waitForURL(origin + '/en/');
      assert.equal(await page.getAttribute('.kms-lang__opt[data-lang="en"]', 'aria-current'), 'true');
      await page.goto(origin + '/?lang=ko');
      await page.goto(origin + '/');
      assert.equal(await page.getAttribute('.kms-lang__opt[data-lang="ko"]', 'aria-current'), 'true');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.uiLang), undefined);
    });
    await check('지면 간 같은 제호·도구 위치와 키보드 조작', { width: 1400 }, async ({ page }) => {
      await page.route('**/data/live.json', (route) => route.fulfill({ json: { items: [] } }));
      const routes = ['/', '/indicators/', '/topics/', '/law/', '/law/calendar/', '/archive/'];
      for (const [width, big] of [[1400, false], [768, false], [320, true]]) {
        await page.setViewportSize({ width, height: 844 });
        let reference;
        for (const route of routes) {
          await page.goto(origin + route);
          await openSettings(page);
          const toggle = page.locator('#settings [data-big-toggle]:enabled');
          if ((await toggle.getAttribute('aria-checked') === 'true') !== big) await toggle.click();
          await page.keyboard.press('Escape');
          await page.evaluate(() => document.fonts.ready);
          const geometry = await page.evaluate(() =>
            [...document.querySelectorAll('.hd-bar, .hd, .hd-brand, #catNav a, .hd-tool')].filter((node) => node.getClientRects().length).map((node) => {
              const rect = node.getBoundingClientRect();
              return [rect.x, rect.y + scrollY, rect.width, rect.height].map(Math.round);
            }));
          if (reference) assert.equal(JSON.stringify(geometry), JSON.stringify(reference), route + ' ' + width);
          else reference = geometry;
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
      }
      // 좁은 화면에서는 메뉴 단추로 지면 메뉴를 열고 Esc로 닫는다
      const menu = page.locator('#menuBtn');
      await menu.press('Enter');
      assert.equal(await page.locator('#mainNav a:visible').count(), 14);
      await page.keyboard.press('Escape');
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('#mainNav a:visible').count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'menuBtn');
    });
    const questionPaths = ['/topics/lee-jae-myung-trials/', '/politics/regional-student-loan-interest/', '/politics/reversal-and-remand/'];
    await check('세 질문에 자바스크립트 없이 사용 가능한 고정 주소 제공', { javaScriptEnabled: false, width: 320 }, async ({ page }) => {
      for (const routePath of questionPaths) {
        await page.goto(origin + routePath + '?utm_source=test#main');
        const field = page.getByLabel('이 질문의 고정 주소');
        assert.equal(await field.isVisible(), true);
        assert.equal(await field.getAttribute('readonly'), '');
        assert.equal(await field.inputValue(), 'https://korea-jogan.com' + routePath);
        assert.equal(await page.locator('#questionLinkCopy').isHidden(), true);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      }
    });
    await check('질문 링크는 추적 매개변수 없이 복사하며 차단된 환경에서 직접 선택', { width: 390 }, async ({ page }) => {
      const routePath = questionPaths[1];
      await page.goto(origin + routePath + '?utm_source=test&private=value#main');
      const button = page.getByRole('button', { name: '질문 링크 복사' });
      const field = page.getByLabel('이 질문의 고정 주소');
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async (text) => { window.copiedPermalink = text; } },
      }));
      await button.focus();
      await button.press('Enter');
      await page.waitForFunction(() => document.getElementById('questionCopyStatus').textContent === '질문 링크를 복사했습니다.');
      assert.equal(await field.isHidden(), true);
      assert.equal(await page.evaluate(() => window.copiedPermalink), 'https://korea-jogan.com' + routePath);
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
      await button.press('Space');
      await page.waitForFunction(() => document.getElementById('questionCopyStatus').textContent.includes('직접 복사'));
      assert.ok(await field.evaluate((input) => document.activeElement === input && input.selectionStart === 0 && input.selectionEnd === input.value.length));
      assert.equal(await page.locator('#questionCopyStatus').getAttribute('role'), 'status');
    });
    await check('검색 진입 페이지에서 스크립트 없이 RSS 주소와 읽기 안내 제공', { javaScriptEnabled: false, width: 320 }, async ({ page }) => {
      for (const routePath of ['/topics/muan-airport/', '/indicators/usd-krw/']) {
        await page.goto(origin + routePath);
        assert.equal(await page.locator('[data-reader-tools]').count(), 1);
        await page.locator('#readerSubscribe > summary').click();
        assert.equal(await page.locator('#readerFeed').inputValue(), 'https://korea-jogan.com/feed.xml');
        assert.equal(await page.locator('#readerFeedCopy').isDisabled(), true);
        assert.equal(await page.locator('[data-reader-action="feed_open"]').getAttribute('href'), '/feed.xml');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      }
    });
    await check('검색 진입 페이지의 받아보기와 복사 도구 연결', { width: 390 }, async ({ page }) => {
      await page.goto(origin + '/topics/muan-airport/');
      await page.locator('#readerSubscribe > summary').click();
      await page.waitForFunction(() => document.getElementById('readerSubscribe').open);
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.readerFeedCopied = text; } } }));
      await page.locator('#readerFeedCopy:enabled').click();
      await page.waitForFunction(() => document.getElementById('readerFeedStatus').textContent.includes('복사했습니다'));
      assert.equal(await page.evaluate(() => window.readerFeedCopied), 'https://korea-jogan.com/feed.xml');
      assert.ok(await page.locator('main h1').isVisible());
    });
    // 생성 페이지 전체 순회는 가장 느린 검사라 네 조건을 동시에 돌리고 한 페이지의 확인을 한 번의 evaluate로 묶는다
    await Promise.all([
      check('전체 검색 페이지의 본문·근거가 JavaScript 없이 밝게 읽힘', { javaScriptEnabled: false, dark: true }, (state) => sweep(state, async (page, routePath) => {
        const response = await page.goto(origin + routePath);
        assert.equal(response.status(), 200, routePath);
        const facts = await page.evaluate(() => {
          const visible = (node) => { if (!node) return false; const rect = node.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
          const h1 = document.querySelectorAll('main h1');
          const kind = document.querySelector('meta[name="kj-page-kind"]');
          const main = document.querySelector('main');
          return {
            scheme: getComputedStyle(document.documentElement).colorScheme,
            h1: h1.length, h1Text: h1[0] ? h1[0].textContent.trim() : '', h1Visible: visible(h1[0]),
            canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
            title: document.title,
            internal: document.querySelectorAll('main a[href^="/"]').length,
            kind: kind && kind.getAttribute('content'),
            timeline: visible(document.getElementById('timeline')), sources: visible(document.getElementById('sources')),
            sourceLinks: document.querySelectorAll('main .issue-sources a[href^="http"]').length,
            history: visible(document.getElementById('history')), rows: document.querySelectorAll('main tbody tr').length,
            mainText: main ? main.innerText : '', head: document.querySelector('main table thead')?.innerText || '',
          };
        });
        assert.equal(facts.scheme, 'light', routePath);
        assert.equal(facts.h1, 1, routePath);
        assert.ok(facts.h1Text, routePath);
        assert.equal(facts.h1Visible, true, routePath);
        assert.equal(facts.canonical, 'https://korea-jogan.com' + routePath);
        assert.ok(facts.internal, '내부 링크 없음: ' + routePath);
        if (facts.kind === 'topic') {
          assert.equal(facts.timeline, true, routePath);
          assert.equal(facts.sources, true, routePath);
          assert.ok(facts.sourceLinks, routePath);
        }
        if (facts.kind === 'indicator') {
          assert.equal(facts.history, true, routePath);
          assert.ok(facts.rows, routePath);
          assert.match(facts.mainText, /실시간 시세가 아닌 호별 수록 기록/);
          assert.match(facts.head, /자료 기준·발표/);
        }
      }), true),
      // 너비마다 새로 여는 대신 한 번 연 페이지의 창 너비만 바꿔 같은 확인을 한다
      check('전체 검색 페이지의 모바일·PC 너비 320·390·1440', { width: 320 }, (state) => sweep(state, async (page, routePath) => {
        await page.setViewportSize({ width: 320, height: 844 });
        await page.goto(origin + routePath);
        await page.locator('#discoveryTheme:enabled').waitFor({ state: 'attached' });
        for (const width of [320, 390, 1440]) {
          if (width !== 320) await page.setViewportSize({ width, height: 844 });
          const size = await page.evaluate(() => {
            const h1 = document.querySelector('main h1');
            const rect = h1 && h1.getBoundingClientRect();
            return { width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, h1: Boolean(rect && rect.width > 0 && rect.height > 0 && getComputedStyle(h1).visibility !== 'hidden') };
          });
          assert.ok(size.scroll <= size.width + 1, JSON.stringify({ routePath, width, size }));
          assert.equal(size.h1, true, routePath + ' ' + width);
        }
      }), true),
    ]);

    await check('읽기 설정의 영어 스위치로 영어 지면과 화면 번역 오가기', { width: 390 }, async ({ page }) => {
      await page.route('**/data/live.json', (route) => route.fulfill({ json: { items: [] } }));
      await page.goto(origin + '/en/');
      await page.locator('html[data-load-state="ready"]').waitFor({ state: 'attached' });
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.locator('#itTitle').textContent(), 'IT briefing');
      assert.match(await page.locator('.dateline time').textContent(), /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), /);
      assert.equal(await page.locator('.hd-tools .kms-lang').count(), 0);
      assert.equal(await page.locator('#langToggle').getAttribute('aria-checked'), 'true');
      // 영어를 고른 독자는 한국어 첫 화면에 와도 영어 지면으로 옮긴다
      await page.goto(origin + '/');
      await page.waitForURL(origin + '/en/');
      // 영어 지면이 따로 없는 페이지는 화면 문구를 바꾸고 번역 안내 띠를 보인다
      await page.goto(origin + '/archive/');
      await page.locator('.kj-lang-bar').waitFor();
      assert.equal(await page.locator('#catNav a[href="/archive/"]').textContent(), 'Past Issues');
      assert.match(await page.locator('.kj-lang-bar a').getAttribute('href'), /^https:\/\/translate\.google\.com\/translate\?sl=ko&tl=en&u=/);
      // 읽기 설정 창에서 영어 스위치를 끄면 한국어로 돌아오고 고른 언어를 기억한다
      await openSettings(page);
      await page.locator('#langToggle').click();
      await page.waitForURL(origin + '/archive/');
      assert.equal(await page.locator('#catNav a[href="/archive/"]').textContent(), '지난 호');
      assert.equal(await page.locator('.kj-lang-bar').count(), 0);
      await page.goto(origin + '/');
      await page.locator('html[data-load-state="ready"]').waitFor({ state: 'attached' });
      assert.equal(new URL(page.url()).pathname, '/');
      assert.equal(await page.locator('html').getAttribute('lang'), 'ko');
    });
    await check('어두운 화면 기본·화면과 글자 크기 저장·정적 본문 유지', { dark: true }, async ({ page }) => {
      await page.goto(origin + '/indicators/');
      await page.locator('#discoveryTheme:enabled').waitFor({ state: 'attached' });
      const heading = await page.locator('main h1').textContent();
      // 설정 창이 닫혀 있어도 상태를 읽도록 id로 찾고, 처음 한 번은 이름으로 역할을 확인한다
      const theme = page.locator('#discoveryTheme');
      const size = page.locator('#discoveryBig');
      const headingSize = () => page.locator('main h1').evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
      const normal = await headingSize();
      await openSettings(page);
      assert.equal(await page.getByRole('switch', { name: '어두운 화면', exact: true }).getAttribute('id'), 'discoveryTheme');
      assert.equal(await page.locator('html').getAttribute('data-color-mode'), 'light');
      assert.equal(await theme.getAttribute('aria-checked'), 'false');
      await theme.press('Space');
      await size.press('Enter');
      assert.ok(await headingSize() > normal);
      assert.equal(await page.locator('html').getAttribute('data-color-mode'), 'dark');
      assert.equal(await page.evaluate(() => localStorage.getItem('jogan-theme')), 'dark');
      await page.reload();
      await page.locator('#discoveryTheme:enabled').waitFor({ state: 'attached' });
      assert.equal(await theme.getAttribute('aria-checked'), 'true');
      assert.equal(await size.getAttribute('aria-checked'), 'true');
      await openSettings(page);
      await theme.click();
      assert.equal(await page.locator('html').getAttribute('data-color-mode'), 'light');
      assert.equal(await page.evaluate(() => localStorage.getItem('jogan-theme')), null);
      await page.reload();
      await page.locator('#discoveryTheme:enabled').waitFor({ state: 'attached' });
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
      assert.equal(await theme.getAttribute('aria-checked'), 'false');
      assert.equal(await page.locator('main h1').textContent(), heading);
    });

    for (const options of [{}, { human: true, internal: true }]) {
      await check(options.internal ? '내부 방문은 새 페이지에서도 측정 제외' : '자동화 방문은 새 페이지에서도 측정 제외', options, async ({ page, external }) => {
        await page.goto(origin + '/topics/');
        assert.equal(await page.evaluate(() => typeof window.gtag), 'undefined');
        assert.equal(external.some((url) => /googletagmanager|google-analytics/.test(url)), false);
      });
    }

    await check('사람 방문은 실제 경로와 제목으로 page_view 한 번 기록', { human: true }, async ({ page, external }) => {
      const url = origin + '/indicators/kospi/?utm_source=test';
      assert.ok(pages.includes('/indicators/kospi/'));
      await page.goto(url + '&q=example-text&utm_term=sample&utm_medium=contains+spaces#section', {
        referer: 'https://referrer.example/visit?q=local-query',
      });
      const configuration = await page.evaluate(() => window.dataLayer.find((entry) => entry[0] === 'config')[2]);
      assert.equal(configuration.page_location, url);
      assert.equal(configuration.page_referrer, 'https://referrer.example');
      const events = await page.evaluate(() => window.dataLayer.filter((entry) => entry[0] === 'event').map((entry) => ({ name: entry[1], params: entry[2] })));
      const views = events.filter((event) => event.name === 'page_view');
      assert.equal(views.length, 1);
      assert.equal(views[0].params.page_location, url);
      assert.equal(views[0].params.page_referrer, configuration.page_referrer);
      assert.equal(views[0].params.page_title, await page.title());
      assert.equal(events.filter((event) => event.name === 'discovery_open').length, 1);
      assert.ok(external.some((endpoint) => endpoint.startsWith('https://www.googletagmanager.com/gtag/js?id=')));
    });
    console.log('검색 페이지 브라우저 검사 ' + checks + '개 통과 · 생성 페이지 ' + swept.length + '/' + pages.length + '개');
  } finally {
    await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });

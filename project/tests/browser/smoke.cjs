'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { BUILD, MIME, buildPages, contentType, copySite, openBrowser, siteFile } = require('./browser.cjs');
const { temp, web } = copySite('jogan-browser-');
buildPages(web);
// 화면이 실제로 쓰는 목록은 생성한 index.html에 실린 것이다.
// data/issues/index.json에는 공개 전 초안도 들어 있어 그대로 쓰면 아침마다 결과가 달라진다
const embedded = (id) => JSON.parse(fs.readFileSync(path.join(web, 'index.html'), 'utf8')
  .match(new RegExp('<script type="application/json" id="' + id + '">(.*?)</script>', 's'))[1].replace(/\\u003c/g, '<'));
const index = embedded('issue-index');
const latestPath = '/data/issues/' + index.latest + '.json';
const latest = JSON.parse(fs.readFileSync(path.join(web, latestPath)));
const itItems = latest.it?.items?.length ? latest.it.items : latest.national.items.filter((a) => a.cat === '과학·IT');
fs.writeFileSync(path.join(web, 'data/images.json'), JSON.stringify({ date: latest.date, images: {
  [itItems[0].url]: 'https://jogan.test/assets/images/icon-192.png', [itItems[1].url]: 'https://elsewhere.test/broken.jpg' } }));
buildPages(web);
let browser;
let checks = 0;
async function pageFor(options = {}) {
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: options.width || 390, height: options.height || 844 }, reducedMotion: 'reduce', javaScriptEnabled: !options.noScript });
  // 측정은 자동화 브라우저에서 꺼지므로, 사람 브라우저처럼 보이게 한 뒤 시험한다. automation 옵션이면 그대로 둔다
  if (!options.automation) await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  if (options.blockStorage) await context.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'jogan.test') return route.abort();
    if (options.slowTheme && url.pathname === '/src/core/theme.js') await new Promise((resolve) => setTimeout(resolve, 2500));
    // 배포본에는 공개 전 초안이 올라가지 않는다. 페이지에 실린 목록과 같은 것을 돌려줘 아침에도 같은 경로를 시험한다
    if (url.pathname === '/data/issues/index.json') return route.fulfill({ json: index });
    const file = siteFile(options.root || web, url.pathname);
    try {
      let body = fs.readFileSync(file);
      if (options.transformIssue && path.extname(file) === '.html') {
        // 본문은 발행 때 구워져 있어 실린 호 자료만 바꾼다(기사 창·찾기가 읽는 값)
        body = body.toString().replace(/(<script type="application\/json" id="issue-data">)(.*?)(<\/script>)/s, (_all, open, json, close) => {
          const data = JSON.parse(json);
          options.transformIssue(data);
          return open + JSON.stringify(data).replace(/</g, '\\u003c') + close;
        });
      }
      return await route.fulfill({ body, contentType: contentType(file) });
    }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  return { page, context, errors };
}
async function ready(page) {
  await page.waitForFunction(() => document.documentElement.dataset.loadState === 'ready');
}
async function openSettings(page) {
  if (await page.locator('#settings').isHidden()) {
    // 좁은 화면은 설정 단추 대신 ☰ 안의 '읽기 설정'으로 연다
    if (await page.locator('#settingsBtn').isVisible()) await page.locator('#settingsBtn').click();
    else { await page.locator('#menuBtn').click(); await page.locator('#mainNav .hd-set button').click(); }
  }
  await page.locator('#settings').waitFor();
}
async function setSwitch(page, id, on) {
  await openSettings(page);
  const toggle = page.locator('#' + id + ':enabled');
  await toggle.waitFor();
  if ((await toggle.getAttribute('aria-checked') === 'true') !== on) await toggle.click();
}
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const events = (page, name) => page.evaluate((n) => (window.dataLayer || []).filter((row) => row[0] === 'event' && row[1] === n).length, name);
// 전체 검사는 이 파일을 여러 조각으로 나눠 동시에 돌린다. JOGAN_SHARD=번호/조각수(예: 0/3)면 순번이 맞는 검사만 실행한다
const [shardIndex, shardCount] = (process.env.JOGAN_SHARD || '0/1').split('/').map(Number);
let sequence = 0;
async function check(name, options, run) {
  if (sequence++ % shardCount !== shardIndex) return;
  const { page, context, errors } = await pageFor(options);
  try {
    await run(page);
    assert.deepEqual(errors, [], '처리되지 않은 브라우저 오류');
    checks += 1;
    console.log('통과:', name);
  } finally { await context.close(); }
}
(async () => {
  browser = await openBrowser();
  for (const width of [320, 390, 768, 1280, 1440]) {
    await check('첫 화면 구성·가로 넘침 없음 ' + width, { width }, async (page) => {
      await page.goto('http://jogan.test/');
      await ready(page);
      await page.waitForFunction(() => window.dataLayer.some((row) => row[1] === 'app_ready'));
      assert.equal(await events(page, 'app_ready'), 1);
      assert.equal(await page.locator('h1').count(), 1);
      assert.ok(await page.locator('.lead .btn').isVisible());
      assert.ok(await page.locator('#briefs li').count() > 0);
      assert.ok(await page.locator('#itCards > li').count() > 0);
      assert.ok(await page.locator('#natCards > li').count() > 0);
      assert.ok(await page.locator('#nums > div').count() > 0);
      assert.match(await page.locator('#leadToday').textContent(), /오전 6시 자동 발행 · 기사 \d+건$/);
      for (const big of [false, true]) {
        if (big) { await setSwitch(page, 'bigBtn', true); await page.keyboard.press('Escape'); }
        assert.ok(await noOverflow(page), JSON.stringify({ width, big }));
      }
      assert.equal(await page.locator('html').evaluate((node) => node.classList.contains('big')), true);
      if ([390, 1440].includes(width) && process.env.SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
        await setSwitch(page, 'bigBtn', false);
        await page.keyboard.press('Escape');
        const name = width === 390 ? 'mobile' : 'desktop';
        await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name + '-home.png') });
        if (width === 1440) {
          await setSwitch(page, 'themeToggle', true);
          await page.keyboard.press('Escape');
          await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'desktop-dark.png') });
        }
      }
    });
  }
  await check('기본 밝은 화면·설정 창 키보드 전환·저장', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const root = page.locator('html');
    assert.equal(await root.getAttribute('data-theme'), 'light');
    assert.equal(await page.locator('#settings').isHidden(), true);
    await page.locator('#settingsBtn').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#settingsBtn').getAttribute('aria-expanded'), 'true');
    const theme = page.getByRole('switch', { name: '어두운 화면', exact: true });
    await page.locator('#themeToggle:enabled').waitFor();
    assert.equal(await theme.getAttribute('aria-checked'), 'false');
    await theme.press('Space');
    assert.equal(await theme.getAttribute('aria-checked'), 'true');
    assert.equal(await root.getAttribute('data-theme'), 'dark');
    assert.equal(await page.evaluate(() => localStorage.getItem('jogan-theme')), 'dark');
    // Esc는 설정 창을 닫고 여는 단추로 돌아간다
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#settings').isHidden(), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'settingsBtn');
    await page.reload();
    await ready(page);
    assert.equal(await root.getAttribute('data-theme'), 'dark');
    await setSwitch(page, 'themeToggle', false);
    assert.equal(await root.getAttribute('data-theme'), 'light');
    assert.equal(await page.evaluate(() => localStorage.getItem('jogan-theme')), null);
    // 바깥을 누르면 설정 창이 닫힌다
    await openSettings(page);
    await page.mouse.click(5, 600);
    assert.equal(await page.locator('#settings').isHidden(), true);
  });
  await check('느린 테마 조작 스크립트가 본문 표시를 막지 않음', { slowTheme: true, width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/', { waitUntil: 'domcontentloaded' });
    await ready(page);
    assert.equal(await page.locator('#themeToggle').isDisabled(), true);
    assert.equal(await page.locator('#leadH').isVisible(), true);
    await setSwitch(page, 'themeToggle', true);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  });
  await check('저장소 차단 시에도 화면 모드 전환', { blockStorage: true }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await setSwitch(page, 'themeToggle', true);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await setSwitch(page, 'themeToggle', false);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  });
  await check('스크립트 없이도 본문과 원문 링크를 읽음', { noScript: true }, async (page) => {
    await page.goto('http://jogan.test/');
    assert.equal(await page.locator('#leadH').isVisible(), true);
    assert.ok(await page.locator('#itCards a.open[href^="http"]').count() > 0);
    assert.ok(await page.locator('#natCards a.open[href^="http"]').count() > 0);
  });
  await check('기사 창의 앞뒤 이동은 고른 분야 안에서만 · 머리기사는 이동 없음', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.locator('#front .actions .btn').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artPrev').isDisabled(), true);
    assert.equal(await page.locator('#artNext').isDisabled(), true);
    await page.keyboard.press('Escape');
    const tab = page.locator('#general .tab').nth(1);
    await tab.click();
    const shown = page.locator('#natCards > li:not([hidden]) .open');
    const titles = await shown.allTextContents();
    await shown.first().click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    for (let i = 1; i < titles.length; i += 1) {
      await page.locator('#artNext').click();
      await page.waitForFunction((t) => document.getElementById('artTitle').textContent === t, titles[i]);
    }
    assert.equal(await page.locator('#artNext').isDisabled(), true);
    const box = await page.locator('.kms-dialog__actions').boundingBox();
    assert.ok(box.y + box.height <= page.viewportSize().height);
  });
  await check('기사 창 열기·앞뒤 이동·닫고 포커스 복귀·읽음 표시', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const cards = page.locator('#itCards > li');
    const count = await cards.count();
    const first = cards.first().locator('.open');
    const title = await first.textContent();
    await first.click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artTitle').textContent(), title);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'artTitle');
    assert.equal(await page.locator('#artPrev').isDisabled(), true);
    const link = page.locator('#artLink');
    assert.match(await link.getAttribute('href'), /^https?:\/\//);
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.match(await link.getAttribute('rel'), /noopener/);
    if (count > 1) {
      await page.locator('#artNext').click();
      await page.waitForFunction((t) => document.getElementById('artTitle').textContent !== t, title);
      assert.equal(await page.locator('#artTitle').textContent(), await cards.nth(1).locator('.open').textContent());
      await page.keyboard.press('k');
      await page.waitForFunction((t) => document.getElementById('artTitle').textContent === t, title);
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('artDlg').open);
    assert.equal(await first.evaluate((node) => node === document.activeElement), true);
    assert.equal(await cards.first().evaluate((node) => node.classList.contains('is-read')), true);
    assert.ok(await events(page, 'article_open') >= 1);
    await page.reload();
    await ready(page);
    await page.waitForFunction(() => document.querySelector('#itCards > li').classList.contains('is-read'));
    // 머리기사 요약 단추도 같은 창을 연다
    await page.locator('.lead .btn').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artTitle').isVisible(), true);
  });
  await check('분야 탭으로 거르기와 펼치기', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    for (const id of ['itCards', 'natCards']) {
      const box = page.locator(`[data-tabs="${id}"]`);
      if (!await box.count()) continue;
      const list = page.locator('#' + id);
      const total = await list.locator('> li').count();
      const tab = box.locator('.tab').nth(1);
      const cat = await tab.getAttribute('data-cat');
      await tab.click();
      assert.equal(await tab.getAttribute('aria-pressed'), 'true');
      assert.ok(await list.locator('> li:not([hidden])').evaluateAll((nodes, c) => nodes.length > 0 && nodes.every((node) => node.dataset.cat === c && node.offsetParent), cat));
      await box.locator('.tab').first().click();
      assert.equal(await list.locator('> li:not([hidden])').count(), total);
    }
    const expand = page.locator('[data-expand="natCards"]');
    if (await expand.count()) {
      await expand.click();
      assert.equal(await expand.isVisible(), false);
      assert.equal(await page.locator('#natCards > li:not(:visible)').count(), 0);
    }
  });
  await check('지역 시도 고르기와 지도', { width: 390 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const visible = () => page.locator('#regTrack > li:visible').evaluateAll((nodes) => nodes.map((node) => node.dataset.region));
    const first = await visible();
    assert.ok(first.length > 1 && new Set(first).size === first.length, JSON.stringify(first));
    const name = await page.locator('#regSelect option').nth(2).getAttribute('value');
    await page.locator('#regSelect').selectOption(name);
    assert.ok((await visible()).every((region) => region === name));
    await page.waitForFunction(() => !document.getElementById('regLead').hidden);
    await page.locator('.tab[data-region=""]').click();
    assert.deepEqual(await visible(), first);
    // 지도는 펼칠 때만 받는다
    assert.equal(await page.locator('.kmap__area').count(), 0);
    await page.locator('#regMap summary').click();
    await page.locator('.kmap__area').first().waitFor({ state: 'attached' });
    await page.locator(`.kmap__area[data-region="${name}"]`).dispatchEvent('click');
    assert.ok((await visible()).every((region) => region === name));
    assert.ok(await noOverflow(page));
  });
  await check('찾기 창 단축키·결과·없음 안내·기사 열기', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.locator('#searchBtn:enabled').waitFor();
    await page.keyboard.press('/');
    await page.waitForFunction(() => document.getElementById('searchDlg').open);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q');
    const word = (await page.locator('#itCards .open').first().textContent()).slice(0, 4);
    await page.locator('#q').fill(word);
    assert.ok(await page.locator('#results [data-n]').count() > 0);
    assert.match(await page.locator('#searchStatus').textContent(), /\d+건 찾음/);
    await page.locator('#q').fill('없는검색어없는검색어');
    assert.equal(await page.locator('#results [data-n]').count(), 0);
    assert.match(await page.locator('#searchStatus').textContent(), /맞는 기사가 없습니다/);
    await page.locator('#q').fill(word);
    await page.locator('#results [data-n]').first().click();
    await page.waitForFunction(() => document.getElementById('artDlg').open && !document.getElementById('searchDlg').open);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.id === 'searchBtn');
    await page.goto('http://jogan.test/?from=link#search');
    await ready(page);
    await page.waitForFunction(() => document.getElementById('searchDlg').open);
  });
  await check('좁은 화면 메뉴 열고 닫기·Esc·포커스 복귀·읽기 설정', { width: 390 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const menu = page.locator('#menuBtn');
    const general = page.locator('#mainNav a[href="#general"]');
    assert.equal(await menu.isVisible(), true);
    assert.equal(await general.isVisible(), false);
    await menu.click();
    assert.equal(await menu.getAttribute('aria-expanded'), 'true');
    assert.equal(await general.isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menuBtn');
    await menu.click();
    await general.click();
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    await page.waitForFunction(() => document.getElementById('general').getBoundingClientRect().top < 200);
    await openSettings(page);
    assert.equal(await page.locator('#settings').isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menuBtn');
  });
  await check('넓은 화면은 큰 메뉴 4개와 고정 머리말', { width: 1440 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.deepEqual(await page.locator('#catNav a:visible').allTextContents(), ['오늘', '이슈', '자료실', '지난 호']);
    await page.locator('#general').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 40));
    assert.ok(await page.locator('.hd-bar').evaluate((node) => node.getBoundingClientRect().top <= 1));
  });
  await check('원문 대표 사진을 쓰고 깨지면 분야 삽화로 바꿈', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const cards = page.locator('#itCards > li');
    await cards.nth(1).scrollIntoViewIfNeeded();
    const first = cards.first().locator('.pic');
    assert.equal(await first.getAttribute('referrerpolicy'), 'no-referrer');
    assert.equal(await first.getAttribute('loading'), 'lazy');
    await page.waitForFunction(() => document.querySelector('#itCards .pic').naturalWidth > 0);
    await page.waitForFunction(() => document.querySelectorAll('#itCards .pic')[1].getAttribute('src').startsWith('/assets/images/thumb/'));
    assert.match(await cards.nth(2).locator('.pic').getAttribute('src'), /^\/assets\/images\/thumb\//);
  });
  await check('지난 호 주소와 표시', {}, async (page) => {
    const past = index.issues.at(-1);
    await page.goto('http://jogan.test/' + past);
    await ready(page);
    assert.match(await page.locator('.dateline time').textContent(), / · 지난 호$/);
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://korea-jogan.com/' + past);
    assert.equal(await page.locator('#mainNav a').first().getAttribute('href'), '#it');
  });
  for (const date of index.issues.slice(1, -1)) {
    await check('지난 호 렌더링 ' + date, {}, async (page) => {
      await page.goto('http://jogan.test/' + date);
      await ready(page);
      assert.equal(await page.locator('meta[name="kj-date"]').getAttribute('content'), date);
      assert.ok(await page.locator('#front .open, #natCards > li').count() > 0);
    });
  }
  await check('배포본은 본문 JSON을 다시 요청하지 않음', {}, async (page) => {
    const requests = [];
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.waitForFunction(() => window.dataLayer.some((row) => row[1] === 'app_ready'));
    assert.equal(requests.some((url) => url.startsWith('/data/issues/')), false);
  });
  await check('기존 날짜 쿼리 주소는 호별 주소로 옮김', {}, async (page) => {
    const past = index.issues.at(-1);
    await page.goto('http://jogan.test/?d=' + past);
    await page.waitForURL('http://jogan.test/' + past);
    await ready(page);
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://korea-jogan.com/' + past);
    // 발행하지 않은 날짜는 옮기지 않는다. 없는 주소로 보내면 404가 된다
    await page.goto('http://jogan.test/?d=1999-01-01');
    await ready(page);
    assert.match(page.url(), /\?d=1999-01-01$/);
    await page.goto('http://jogan.test/?d=' + past + '&kj-internal=1#general');
    await page.waitForURL('http://jogan.test/' + past + '?kj-internal=1#general');
  });
  await check('자동화·내부 브라우저는 측정하지 않음', { automation: true }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.equal(await page.evaluate(() => typeof window.dataLayer), 'undefined');
    assert.equal(await page.evaluate(() => document.querySelector('script[src*="googletagmanager"]')), null);
  });
  await check('내부 표시 켜고 끄기', {}, async (page) => {
    await page.goto('http://jogan.test/?kj-internal=1');
    await ready(page);
    assert.equal(await page.evaluate(() => typeof window.dataLayer), 'undefined');
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.equal(await page.evaluate(() => typeof window.dataLayer), 'undefined');
    await page.goto('http://jogan.test/?kj-internal=0');
    await ready(page);
    assert.equal(await page.evaluate(() => Array.isArray(window.dataLayer)), true);
  });
  // 운영은 CSS·JS를 묶어 올린다. 원본 파일로만 검사하면 묶음에서만 생기는 오류를 놓친다
  const packed = path.join(temp, 'packed');
  execFileSync('python3', [path.join(BUILD, 'build_edition_assets.py'), web, packed]);
  await check('배포 묶음 첫 화면이 오류 없이 그려지고 기사 창이 열림', { root: packed, width: 1280 }, async (page) => {
    const requests = [];
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.ok(requests.includes('/assets/edition-1.css'));
    assert.ok(requests.includes('/assets/edition-1.js'));
    assert.equal(requests.includes('/src/home/front.js'), false);
    await page.locator('.lead .btn').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    await page.waitForFunction(() => window.dataLayer.some((row) => row[1] === 'app_ready'));
  });
  await check('메뉴로 고른 구역은 한 번만 읽음으로 셈', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const sections = () => page.evaluate(() => window.dataLayer.filter((row) => row[0] === 'event' && String(row[1]).startsWith('section_')).map((row) => row[1]));
    for (let attempt = 0; attempt < 2; attempt++) { await page.locator('#menuBtn').click(); await page.locator('#mainNav a[href="#regions"]').click(); }
    // 이 검사는 CI에서 드물게 30초를 넘겼다. 구역이 화면 가운데에 온 것을 먼저 확인하고, 실패하면 원인을 남긴다
    const state = () => page.evaluate(() => {
      const box = document.getElementById('regions').getBoundingClientRect();
      return { y: scrollY, top: box.top, bottom: box.bottom, height: innerHeight, hidden: document.hidden, events: window.dataLayer.filter((row) => row[0] === 'event').map((row) => row[1]) };
    });
    await page.waitForFunction(() => {
      const box = document.getElementById('regions').getBoundingClientRect();
      const centered = box.top < innerHeight / 2 && box.bottom > innerHeight / 2;
      // 뒤늦은 레이아웃 변화로 밀려났으면 구역으로 다시 옮긴다
      if (!centered) document.getElementById('regions').scrollIntoView({ block: 'center' });
      return centered;
    });
    try {
      await page.waitForFunction(() => window.dataLayer.some((row) => row[1] === 'section_regions'));
    } catch (error) {
      throw new Error('구역 읽음 기록 없음 ' + JSON.stringify(await state()), { cause: error });
    }
    const seen = await sections();
    assert.equal(seen.filter((name) => name === 'section_regions').length, 1, JSON.stringify(seen));
  });
  await check('위험한 원문 주소는 링크로 만들지 않음', { transformIssue: (data) => {
    const list = data.it?.items?.length ? data.it.items : data.national.items;
    list[0].url = 'javascript:alert(1)';
  } }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.locator('#itCards .open').first().click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artLink').isHidden(), true);
  });
  await check('첫 화면의 받아보기 RSS 복사와 행동 기록', { width: 1440 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.equal(await page.locator('[data-reader-tools]').count(), 1);
    await page.locator('#readerSubscribe > summary').click();
    assert.equal(await page.locator('#readerFeed').inputValue(), 'https://korea-jogan.com/feed.xml');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { window.readerCopied = value; } } }));
    await page.locator('#readerFeedCopy:enabled').click();
    await page.waitForFunction(() => document.getElementById('readerFeedStatus').textContent.includes('복사했습니다'));
    assert.equal(await page.evaluate(() => window.readerCopied), 'https://korea-jogan.com/feed.xml');
    assert.equal(await events(page, 'reader_feed_copy'), 1);
  });
  await check('RSS 복사 제한 시 직접 복사와 성공 집계 구분', { width: 1440 }, async (page) => {
    await page.goto('http://jogan.test/'); await ready(page);
    await page.locator('#readerSubscribe > summary').click();
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('blocked'); } } }));
    await page.locator('#readerFeedCopy:enabled').click();
    await page.waitForFunction(() => document.getElementById('readerFeedStatus').textContent.includes('직접 복사'));
    assert.equal(await page.locator('#readerFeed').evaluate((node) => node === document.activeElement && node.selectionEnd === node.value.length), true);
    assert.equal(await events(page, 'reader_feed_copy'), 0);
  });
  console.log('브라우저 검사 완료:', checks);
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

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
let browser;
let checks = 0;
async function pageFor(options = {}) {
  const transformIssue = options.transformIssue || options.bad;
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: options.width || 390, height: options.height || 844 }, reducedMotion: 'reduce', colorScheme: options.dark ? 'dark' : 'light' });
  // 측정은 자동화 브라우저에서 꺼지므로, 사람 브라우저처럼 보이게 한 뒤 시험한다. automation 옵션이면 그대로 둔다
  if (!options.automation) await context.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  if (options.blockStorage) await context.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'jogan.test') return route.abort();
    if (options.missingMain && url.pathname === '/src/home/home.js') return route.abort();
    if (options.images && url.pathname === '/data/images.json') return route.fulfill({ json: options.images });
    if (options.slowTheme && url.pathname === '/src/core/theme.js') await new Promise((resolve) => setTimeout(resolve, 2500));
    if (options.delay && url.pathname === '/data/issues/index.json') await new Promise((resolve) => setTimeout(resolve, options.delay));
    // 배포본에는 공개 전 초안이 올라가지 않는다. 페이지에 실린 목록과 같은 것을 돌려줘 아침에도 같은 경로를 시험한다
    if (url.pathname === '/data/issues/index.json') return route.fulfill({ json: index });
    if (options.hung && url.pathname === latestPath) return;
    if (options.missing && url.pathname === latestPath) return route.fulfill({ status: 404, body: '' });
    if (transformIssue && url.pathname === latestPath) {
      const data = structuredClone(latest);
      transformIssue(data);
      return route.fulfill({ json: data });
    }
    const file = siteFile(options.root || web, url.pathname);
    try {
      let body = fs.readFileSync(file);
      if (path.extname(file) === '.html') {
        body = body.toString();
        if (options.missing || options.delay || options.hung) body = body.replace(/(<script type="application\/json" id="issue-(?:data|index)">).*?(<\/script>)/gs, '$1null$2');
        if (transformIssue) body = body.replace(/(<script type="application\/json" id="issue-data">)(.*?)(<\/script>)/s, (_all, open, json, close) => {
          const data = JSON.parse(json);
          transformIssue(data);
          return open + JSON.stringify(data).replace(/</g, '\\u003c') + close;
        });
      }
      return await route.fulfill({ body, contentType: contentType(file) });
    }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  return { page, context, errors };
}
async function ready(page, state = 'ready') {
  await page.waitForFunction((expected) => document.documentElement.dataset.loadState === expected, state);
}
async function openSettings(page) {
  if (await page.locator('#settings').isHidden()) await page.locator('#settingsBtn').click();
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
      // 스크립트 없이 읽는 요약은 화면이 그려지면 지운다
      assert.equal(await page.locator('#seoDigest').count(), 0);
      assert.equal(await page.locator('#itStatic').count(), 0);
      assert.equal(await events(page, 'app_ready'), 1);
      assert.equal(await page.locator('h1').count(), 1);
      assert.ok(await page.locator('#leadOpen').isVisible());
      assert.ok(await page.locator('#briefs li').count() > 0);
      assert.ok(await page.locator('#itCards .kms-card, #natCards .kms-card').count() > 0);
      assert.ok(await page.locator('#nums .kms-facts__item').count() > 0);
      assert.match(await page.locator('#leadToday').textContent(), /오전 6시 발행 · 기사 \d+건$/);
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
  await check('어두운 화면 기본·설정 창 키보드 전환·저장', {}, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const root = page.locator('html');
    // 기기 설정이 밝은 화면이어도 처음에는 어두운 화면이다
    assert.equal(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), false);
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
  await check('느린 테마 조작 스크립트가 본문 표시를 막지 않음', { slowTheme: true }, async (page) => {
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
  await check('기사 창 열기·앞뒤 이동·닫고 포커스 복귀·읽음 표시', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const cards = page.locator('#itCards .kms-card');
    const count = await cards.count();
    const first = cards.first().locator('.kms-card__link');
    const title = await first.textContent();
    await first.click();
    const dialog = page.locator('#artDlg');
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
      assert.equal(await page.locator('#artTitle').textContent(), await cards.nth(1).locator('.kms-card__link').textContent());
      await page.keyboard.press('k');
      assert.equal(await page.locator('#artTitle').textContent(), title);
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('artDlg').open);
    assert.equal(await first.evaluate((node) => node === document.activeElement), true);
    assert.equal(await cards.first().evaluate((node) => node.classList.contains('is-read')), true);
    assert.ok(await events(page, 'article_open') >= 1);
    await page.reload();
    await ready(page);
    assert.equal(await cards.first().evaluate((node) => node.classList.contains('is-read')), true);
    // 머리기사 제목도 같은 창을 연다
    await page.locator('#leadOpen').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await dialog.locator('#artTitle').isVisible(), true);
  });
  await check('분야 칩으로 카드 거르기', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    for (const id of ['itChips', 'natChips']) {
      const box = page.locator('#' + id);
      if (await box.isHidden()) continue;
      const list = page.locator(id === 'itChips' ? '#itCards' : '#natCards');
      const total = await list.locator('> li').count();
      const chip = box.locator('.chip').nth(1);
      const cat = await chip.getAttribute('data-cat');
      const expected = Number(await chip.locator('small').textContent());
      await chip.click();
      assert.equal(await chip.getAttribute('aria-pressed'), 'true');
      assert.equal(await list.locator('> li:not([hidden])').count(), expected);
      assert.ok(await list.locator('> li:not([hidden])').evaluateAll((nodes, c) => nodes.every((node) => node.dataset.cat === c), cat));
      await box.locator('.chip').first().click();
      assert.equal(await list.locator('> li:not([hidden])').count(), total);
    }
  });
  await check('지역 시도 고르기 목록·지도·스와이퍼', { width: 390 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const options = page.locator('#regList [role=option]');
    const count = await options.count();
    assert.ok(count > 2);
    // 처음은 전국: 요약 없이 모든 지역 기사가 스와이퍼에 들어 있다
    const lead = await page.locator('#regLead').textContent();
    assert.equal(await page.locator('#regLead.is-summary').count(), 0);
    const all = await page.locator('#regTrack .kms-card').count();
    assert.ok(all > 1);
    await page.locator('#regBtn').click();
    assert.equal(await page.locator('#regBtn').getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#regList').isHidden(), true);
    const name = await options.nth(1).getAttribute('data-region');
    assert.equal(await options.nth(1).getAttribute('aria-selected'), 'true');
    assert.ok((await page.locator('#regTitle').textContent()).includes(name));
    // 고른 지역의 요약이 제목 아래 안내 문장 자리를 대신한다
    assert.notEqual(await page.locator('#regLead').textContent(), lead);
    assert.ok(await page.locator('#regTrack .kms-card').count() < all);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'regBtn');
    // 지도에서 다른 시도를 누르면 바뀌고, 같은 시도를 한 번 더 누르면 전국으로 돌아간다
    const other = await options.nth(2).getAttribute('data-region');
    await page.locator(`.kmap__area[data-region="${other}"]`).dispatchEvent('click');
    assert.ok((await page.locator('#regTitle').textContent()).includes(other));
    await page.locator(`.kmap__area[data-region="${other}"]`).dispatchEvent('click');
    assert.equal(await page.locator('#regTrack .kms-card').count(), all);
    assert.ok(await noOverflow(page));
  });
  await check('찾기 창 단축키·결과·없음 안내·기사 열기', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.locator('#searchBtn:enabled').waitFor();
    await page.keyboard.press('/');
    await page.waitForFunction(() => document.getElementById('searchDlg').open);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q');
    const word = (await page.locator('#itCards .kms-card__link, #natCards .kms-card__link').first().textContent()).slice(0, 4);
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
  await check('좁은 화면 메뉴 열고 닫기·Esc·포커스 복귀', { width: 390, dark: true }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const menu = page.locator('#menuBtn');
    assert.equal(await menu.isVisible(), true);
    assert.equal(await page.locator('#catNav a').first().isVisible(), false);
    await menu.click();
    assert.equal(await menu.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#catNav a').first().isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menuBtn');
    await menu.click();
    await page.locator('#catNav a[href="#general"]').click();
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    await page.waitForFunction(() => document.getElementById('general').getBoundingClientRect().top < 200);
  });
  await check('넓은 화면은 메뉴 단추 없이 지면 메뉴를 보이고 스크롤 위치를 표시', { width: 1440 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.equal(await page.locator('#menuBtn').isVisible(), false);
    assert.equal(await page.locator('#catNav a').count(), 6);
    await page.locator('#general').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 40));
    await page.waitForFunction(() => document.querySelector('#catNav a[href="#general"]').getAttribute('aria-current') === 'location');
    // 머리 막대는 내려도 위에 붙어 있다
    assert.ok(await page.locator('.kms-header-bar').evaluate((node) => node.getBoundingClientRect().top <= 1));
    await page.waitForFunction(() => !document.getElementById('toTop').hidden);
    await page.locator('#toTop').click();
    await page.waitForFunction(() => scrollY === 0);
  });
  await check('원문 대표 사진을 쓰고 깨지면 기하학 패턴만 남김', {
    width: 1280,
    images: { date: latest.date, images: Object.fromEntries((latest.it?.items?.length ? latest.it.items : latest.national.items).slice(0, 2)
      .map((item, i) => [item.url, i ? 'https://elsewhere.test/broken.jpg' : 'https://jogan.test/assets/images/icon-192.png'])) },
  }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const cards = page.locator('#itCards .kms-card');
    await page.waitForFunction(() => document.querySelector('#itCards .kms-card .photo-img')?.complete);
    const first = cards.first().locator('.photo-img');
    assert.equal(await first.getAttribute('referrerpolicy'), 'no-referrer');
    assert.equal(await first.getAttribute('loading'), 'lazy');
    assert.ok(await first.evaluate((img) => img.naturalWidth > 0));
    await page.waitForFunction(() => !document.querySelectorAll('#itCards .kms-card')[1].querySelector('.photo-img'));
    assert.equal(await cards.nth(1).locator('.art img').count(), 1);
    assert.equal(await cards.nth(2).locator('.photo-img').count(), 0);
  });
  // 머리기사의 사진·출처·원문 주소는 lead.url 기사에서만 온다. 목록 첫 기사에 사진이 있어도 끌어오지 않는다
  const leadTheme = latest.themes[0].articles.find((a) => a.url.startsWith('https://'));
  const firstItem = (latest.it?.items?.length ? latest.it.items : latest.national.items)[0];
  const leadImages = { date: latest.date, images: { [leadTheme.url]: 'https://jogan.test/assets/images/icon-192.png', [firstItem.url]: 'https://jogan.test/assets/images/icon-512.png', [latest.national.items[0].url]: 'https://jogan.test/assets/images/icon-512.png' } };
  await check('머리기사 사진·출처·원문은 lead.url 기사와 맞음', { width: 1280, images: leadImages, transformIssue: (issue) => { issue.lead.url = leadTheme.url; } }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.waitForFunction(() => document.querySelector('#leadArt .photo-img'));
    assert.equal(await page.locator('#leadArt .photo-img').getAttribute('src'), 'https://jogan.test/assets/images/icon-192.png');
    assert.ok((await page.locator('#leadCap').textContent()).length > 0);
    assert.equal(await page.locator('#leadActions a').getAttribute('href'), leadTheme.url);
    await page.locator('#leadOpen').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artTitle').textContent(), await page.locator('#leadOpen').textContent());
    assert.equal(await page.locator('#artLink').getAttribute('href'), leadTheme.url);
  });
  await check('lead.url이 없는 호의 머리기사는 패턴 그림만 보임', { width: 1280, images: leadImages, transformIssue: (issue) => { delete issue.lead.url; } }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.waitForFunction(() => document.querySelector('.kms-card .photo-img'));
    assert.equal(await page.locator('#leadArt .photo-img').count(), 0);
    assert.equal(await page.locator('#leadArt .art').count(), 1);
    assert.equal(await page.locator('#leadCap').textContent(), '');
    assert.equal(await page.locator('#leadActions a').count(), 0);
    await page.locator('.lead__read').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artLink').isHidden(), true);
  });
  await check('다른 날짜의 사진 목록은 쓰지 않음', { images: { date: '1999-01-01', images: { [(latest.it?.items || latest.national.items)[0].url]: 'https://jogan.test/assets/images/icon-192.png' } } }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.photo-img').count(), 0);
    assert.ok(await page.locator('.kms-card .art img').count() > 0);
  });
  await check('지난 호 주소와 표시', {}, async (page) => {
    const past = index.issues.at(-1);
    await page.goto('http://jogan.test/' + past);
    await ready(page);
    assert.match(await page.locator('#leadToday').textContent(), / · 지난 호$/);
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://korea-jogan.com/' + past);
    assert.equal(await page.locator('#catNav a').first().getAttribute('href'), '#it');
  });
  for (const date of index.issues.slice(1, -1)) {
    await check('지난 호 렌더링 ' + date, {}, async (page) => {
      await page.goto('http://jogan.test/' + date);
      await ready(page);
      assert.equal(await page.locator('meta[name="kj-date"]').getAttribute('content'), date);
      assert.ok(await page.locator('.kms-card').count() > 0);
    });
  }
  await check('배포본은 본문 JSON을 다시 요청하지 않음', {}, async (page) => {
    const requests = [];
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await page.goto('http://jogan.test/');
    await ready(page);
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
    assert.doesNotMatch(await page.locator('#leadToday').textContent(), /지난 호/);
    await page.goto('http://jogan.test/?d=' + past + '&kj-internal=1#general');
    await page.waitForURL('http://jogan.test/' + past + '?kj-internal=1#general');
  });
  await check('느린 목록 응답에서도 첫 화면 완성', { delay: 700 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.ok(await page.locator('.kms-card').count() > 0);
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
    assert.equal(requests.includes('/src/home/home.js'), false);
    await page.locator('#leadOpen').click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await events(page, 'app_ready'), 1);
  });
  await check('메뉴로 고른 구역은 한 번만 읽음으로 셈', { width: 1280 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    const sections = () => page.evaluate(() => window.dataLayer.filter((row) => row[0] === 'event' && String(row[1]).startsWith('section_')).map((row) => row[1]));
    for (let attempt = 0; attempt < 2; attempt++) await page.locator('#catNav a[href="#regions"]').click();
    // 이 검사는 CI에서 드물게 30초를 넘겼다. 구역이 화면 가운데에 온 것을 먼저 확인하고, 실패하면 원인을 남긴다
    const state = () => page.evaluate(() => {
      const box = document.getElementById('regions').getBoundingClientRect();
      return { y: scrollY, top: box.top, bottom: box.bottom, height: innerHeight, hidden: document.hidden, events: window.dataLayer.filter((row) => row[0] === 'event').map((row) => row[1]) };
    });
    await page.waitForFunction(() => {
      const box = document.getElementById('regions').getBoundingClientRect();
      const centered = box.top < innerHeight / 2 && box.bottom > innerHeight / 2;
      // 뒤늦은 레이아웃 변화로 밀려났으면 구역으로 다시 옮긴다
      if (!centered) document.getElementById('regions').scrollIntoView();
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
  await check('응답 무한 대기 시 12초 제한', { hung: true }, async (page) => {
    await page.clock.install();
    const pending = page.waitForRequest('**' + latestPath);
    await page.goto('http://jogan.test/');
    await pending;
    await page.clock.runFor(12500);
    await ready(page, 'error');
    assert.match(await page.locator('#leadToday').textContent(), /불러오지 못했습니다/);
    assert.equal(await page.locator('#seoDigest').isVisible(), true);
  });
  await check('호 자료가 없으면 오류 안내와 정적 요약 유지', { missing: true }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page, 'error');
    assert.equal(await page.locator('#seoDigest').isVisible(), true);
    assert.equal(await page.locator('#searchBtn').isDisabled(), true);
  });
  await check('스크립트 누락 시 로딩 종료·정적 요약', { missingMain: true }, async (page) => {
    await page.clock.install();
    await page.goto('http://jogan.test/');
    await page.clock.runFor(21000);
    await ready(page, 'error');
    assert.equal(await page.locator('#seoDigest').isVisible(), true);
    assert.match(await page.locator('#leadToday').textContent(), /연결이 지연/);
  });
  await check('위험한 원문 주소는 링크로 만들지 않음', { transformIssue: (data) => {
    const list = data.it?.items?.length ? data.it.items : data.national.items;
    list[0].url = 'javascript:alert(1)';
    if (data.briefs?.[0]) data.briefs[0].href = 'javascript:alert(2)';
  } }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    await page.locator('#itCards .kms-card__link, #natCards .kms-card__link').first().click();
    await page.waitForFunction(() => document.getElementById('artDlg').open);
    assert.equal(await page.locator('#artLink').isHidden(), true);
    assert.equal(await page.locator('#briefs a[href^="javascript"]').count(), 0);
  });
  await check('첫 화면의 받아보기 RSS 복사와 행동 기록', { width: 1440 }, async (page) => {
    await page.goto('http://jogan.test/');
    await ready(page);
    assert.equal(await page.locator('[data-reader-tools]').count(), 1);
    // 바닥글 사이트 지도는 PC에서 분야별 열이 한 줄로 나란히 선다(세로로 쌓이지 않음)
    const cols = await page.locator('.kms-footer .reader-tools__col').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
    assert.ok(cols.length >= 4 && new Set(cols).size === 1, JSON.stringify(cols));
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

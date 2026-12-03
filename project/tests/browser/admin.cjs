'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openBrowser } = require('./browser.cjs');
const web = path.resolve(__dirname, '../../../frontend-vanilla-js');

function publishedIndex() {
  const issues = path.join(web, 'data/issues');
  const index = JSON.parse(fs.readFileSync(path.join(issues, 'index.json'), 'utf8'));
  const published = index.issues.filter((date) => JSON.parse(fs.readFileSync(path.join(issues, date + '.json'), 'utf8')).status === 'published');
  return { ...index, latest: published[0], issues: published };
}
const clientId = '123456789-test.apps.googleusercontent.com';
const storageKey = 'jogan.admin.oauth-client-id';
const scope = 'https://www.googleapis.com/auth/analytics.readonly';
const searchScope = 'https://www.googleapis.com/auth/webmasters.readonly';
const gis = `window.google={accounts:{oauth2:{initTokenClient(options){return {requestAccessToken(){
  window.testScope=options.scope;
  window.testAuth=(overrides={})=>options.callback({access_token:'test-only-token',expires_in:3600,scope:options.scope,...overrides});
  window.testDeny=()=>options.callback({error:'access_denied'});
  window.testPopup=()=>options.error_callback({type:'popup_closed'});
}}},hasGrantedAllScopes:(result,...scopes)=>scopes.every(scope=>(result.scope||'').split(' ').includes(scope)),revoke:()=>{window.testRevoked=true}}}};`;
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
let browser;
let count = 0;
const row = (metrics, dimension) => ({ metricValues: metrics.map((value) => ({ value: String(value) })), dimensionValues: dimension === undefined ? [] : [].concat(dimension).map((value) => ({ value })) });
const report = (metrics, dimension) => ({ rows: [row(metrics, dimension)], metadata: { timeZone: 'Asia/Seoul' } });
// 요청한 차원·기간에 맞춰 GA4 응답을 흉내 낸다
function fake(item, state) {
  const dimension = item.dimensions?.[0]?.name;
  // 이전 같은 길이 기간(지표 5개)과 참여율(지표 1개)
  if (!dimension && item.metrics.length === 5) return report([6, 20, 10, 900, 0.5]);
  if (!dimension && item.metrics[0].name === 'engagementRate') return report([0.625]);
  if (!dimension) return item.dateRanges[0].startDate === 'today' ? report([4, 480, 8]) : item.metrics.length === 4 ? report([12, 39, 15, 1800]) : report([12, 2160, 39]);
  if (dimension === 'sessionSource') return { rows: [row([6, 5], '(direct)'), row([4, 3], 'google'), row([2, 2], 'chatgpt.com'), row([1, 1], '<img src=x onerror=alert(1)>')] };
  if (dimension === 'dayOfWeek') return { rows: [row([5], ['1', '06']), row([3], ['1', '07']), row([2], ['0', '22'])] };
  if (dimension === 'eventName' && !item.dimensionFilter.andGroup) return { rows: [row([9, 4], 'app_ready'), row([1, 1], 'app_load_error'), row([3, 2], 'palette_run'), row([6, 6], 'vitals_lcp_good'), row([2, 2], 'vitals_lcp_poor'), row([2, 1], 'section_media')] };
  if (dimension === 'pagePath' && item.dimensionFilter.andGroup?.expressions[1].filter?.inListFilter) return {
    rows: [row([4], ['/it/2026-11-30-01/', 'page_view']), row([1], ['/it/2026-11-30-01/', 'read_end']), row([2], ['/it/2026-11-30-01/', 'source_open'])],
  };
  if (dimension === 'date') return { rows: state.trendRows || ['20261019', '20261020', '20261021'].map((date, index) => row([index + 2, index * 3], date)) };
  if (dimension === 'dateHour') return { rows: state.trendRows || ['2026110600', '2026110608', '2026110614'].map((date, index) => row([index * 2, index * 3], date)) };
  if (dimension === 'sessionSourceMedium') return { ...report([7, 5, 210], 'naver_cafe / referral'), metadata: { subjectToThresholding: !!state.threshold } };
  if (dimension === 'sessionCampaignName') return report([4, 3, 180], ['202611_readership', 'threads / social']);
  if (dimension === 'landingPage') return report([3, 2, 0], '/topics/muan-airport/');
  if (dimension === 'newVsReturning') return { rows: [row([5, 4, 100], 'new'), row([2, 1, 80], 'returning')] };
  if (dimension === 'eventName' && item.metrics[0].name === 'eventCount') return {
    rows: [row([3, 2], 'reader_feed_copy'), row([4, 3], 'reader_law_edition_view'), row([1, 1], 'reader_law_edition_entry'),
      row([2, 1], 'reader_law_from_search'), row([2, 1], 'reader_law_official_open'), row([2, 1], 'reader_law_open')],
    metadata: { subjectToThresholding: !!state.threshold },
  };
  if (dimension === 'eventName') return { rows: [row([7, 7, 0], 'section_media'), row([5, 9, 600], 'dwell_media'), row([2, 2, 0], 'section_fiscal'), row([2, 2, 90], 'dwell_fiscal')] };
  if (dimension === 'pagePath' && item.dimensions[1]?.name === 'eventName') return {
    rows: [row([4], ['/topics/lee-jae-myung-trials/', 'question_source']), row([2], ['/topics/lee-jae-myung-trials/', 'question_term'])],
    metadata: { subjectToThresholding: !!state.threshold },
  };
  if (dimension === 'pagePath') return report([22, 10, 1200], '<img src=x onerror=alert(1)> 조간');
  if (dimension === 'sessionDefaultChannelGroup') return report([10], 'Organic Search');
  if (dimension === 'region') return report([5], 'Busan');
  if (dimension === 'deviceCategory') return report([4], 'mobile');
  throw new Error('예상하지 못한 보고서: ' + dimension);
}

async function fixture(options = {}) {
  const context = await browser.newContext({ viewport: { width: options.width || 390, height: 844 }, hasTouch: !!options.touch, colorScheme: options.dark ? 'dark' : 'light', reducedMotion: 'reduce' });
  if (!options.noConfig) await context.addInitScript(({ key, id }) => localStorage.setItem(key, id), { key: storageKey, id: clientId });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  const searchRequests = [];
  const realtime = [];
  const state = { error: options.error, empty: options.empty, trendRows: options.trendRows, threshold: options.threshold, hang: false, delay: false, batchError: false, noSite: options.noSite, searchError: options.searchError, searchEmpty: false, searchDelay: false };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'accounts.google.com') {
      if (options.gisFailed) return route.abort();
      return route.fulfill({ body: gis, contentType: 'application/javascript' });
    }
    if (url.hostname === 'analyticsdata.googleapis.com' && url.pathname.endsWith(':runRealtimeReport')) {
      realtime.push(route.request());
      assert.equal(route.request().headers().authorization, 'Bearer test-only-token');
      if (state.hang) return;
      return route.fulfill(state.error ? { status: state.error, json: { error: { status: 'ERROR' } } } : { json: { rows: [row([2])] } });
    }
    if (url.hostname === 'analyticsdata.googleapis.com') {
      requests.push(route.request());
      assert.equal(route.request().headers().authorization, 'Bearer test-only-token');
      assert.equal(route.request().method(), 'POST');
      assert.ok(url.pathname.includes('properties/559927668:'));
      if (state.hang) return;
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, 200));
      if (state.error || (state.batchError && url.pathname.endsWith(':batchRunReports'))) {
        const status = state.error || 500;
        return route.fulfill({ status, json: { error: { status: status === 403 ? 'PERMISSION_DENIED' : 'ERROR', ...(options.disabledApi ? { details: [{ reason: 'SERVICE_DISABLED' }] } : {}) } } });
      }
      const body = route.request().postDataJSON();
      assert.ok(url.pathname.endsWith(':batchRunReports'));
      return route.fulfill({ json: { reports: body.requests.map((item) => (state.empty ? {} : fake(item, state))) } });
    }
    if (url.hostname === 'www.googleapis.com' || url.hostname === 'searchconsole.googleapis.com') {
      searchRequests.push(route.request());
      assert.equal(route.request().headers().authorization, 'Bearer test-only-token');
      if (state.searchDelay) await new Promise((resolve) => setTimeout(resolve, 200));
      if (state.searchError) return route.fulfill({ status: state.searchError, json: { error: { status: 'ERROR' } } });
      if (url.pathname === '/webmasters/v3/sites') return route.fulfill({ json: { siteEntry: state.noSite ? [{ siteUrl: 'https://other.test/', permissionLevel: 'siteOwner' }] : [{ siteUrl: 'https://korea-jogan.com/', permissionLevel: 'siteFullUser' }] } });
      if (url.pathname.endsWith('/sitemaps')) return route.fulfill({ json: { sitemap: [{ path: 'https://korea-jogan.com/sitemap.xml', errors: '0', warnings: '0' }] } });
      assert.equal(route.request().method(), 'POST');
      const body = route.request().postDataJSON();
      if (url.pathname.endsWith('/searchAnalytics/query')) {
        if (body.dimensionFilterGroups[0].filters.some((item) => item.operator === 'excludingRegex')) {
          return route.fulfill({ json: state.searchEmpty ? {} : { rows: [{ keys: ['https://korea-jogan.com/topics/lee-jae-myung-trials/'], clicks: 2, impressions: 9 }] } });
        }
        const keys = { query: ['환율 기준일 <img src=x onerror=alert(1)>'], page: ['https://korea-jogan.com/indicators/usd-krw/'], date: [body.endDate] }[body.dimensions[0]];
        return route.fulfill({ json: state.searchEmpty ? {} : { rows: [{ ...(keys ? { keys } : {}), clicks: 3, impressions: 100, ctr: 0.03, position: 8.5 }] } });
      }
      assert.equal(url.pathname, '/v1/urlInspection/index:inspect');
      return route.fulfill({ json: { inspectionResult: { indexStatusResult: { verdict: 'PASS', coverageState: '색인에 등록됨', googleCanonical: body.inspectionUrl, userCanonical: body.inspectionUrl, lastCrawlTime: '2026-11-01T00:00:00Z' } } } });
    }
    if (url.hostname !== 'jogan.test') return route.abort();
    if (url.pathname === '/data/trackers.json' && options.trackerResponse) return route.fulfill(options.trackerResponse);
    if (url.pathname === '/api/v1/index.json') {
      const current = publishedIndex();
      const date = options.staleCatalog ? current.issues[1] : current.latest;
      return options.catalogFailure ? route.fulfill({ status: 503, body: '' }) :
        route.fulfill({ json: { version: 1, latest: date, editions: [{ date, articleCount: 67 }] } });
    }
    if (options.publishFailed && url.pathname === '/data/issues/index.json') return route.fulfill({ status: 404, body: '' });
    // 배포용 기본 클라이언트 ID와 상관없이 미설정 상태부터 검사한다
    // 배포본에는 공개된 호만 올라가므로, 아침 발행 전 dev의 초안은 색인에서 뺀다
    if (url.pathname === '/data/issues/index.json') return route.fulfill({ json: publishedIndex() });
    if (url.pathname === '/admin/config.js') return route.fulfill({ body: fs.readFileSync(path.join(web, 'admin/config.js'), 'utf8').replace(/clientId: '[^']*'/, "clientId: ''"), contentType: mime['.js'] });
    let file = path.join(web, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
    try { return await route.fulfill({ body: fs.readFileSync(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://jogan.test/admin/');
  return { context, page, errors, requests, searchRequests, realtime, state };
}

async function connect(page) {
  await page.waitForFunction(() => !!window.google?.accounts?.oauth2);
  await page.locator('#connect').click();
  await page.evaluate(() => window.testAuth());
}

async function settled(page) {
  await page.waitForFunction(() => !document.getElementById('refresh').disabled);
}

async function connectSearch(page) {
  await page.waitForFunction(() => !!window.google?.accounts?.oauth2);
  await page.locator('#searchConnect').click();
  await page.evaluate(() => window.testAuth());
  await page.waitForFunction(() => !document.getElementById('searchRefresh').disabled || !document.getElementById('searchConnect').disabled);
}

async function check(name, options, fn) {
  const fixtureData = await fixture(options);
  try {
    await fn(fixtureData);
    assert.deepEqual(fixtureData.errors, []);
    count += 1;
    console.log('통과:', name);
  } finally { await fixtureData.context.close(); }
}

(async () => {
  // 배포 설정의 클라이언트 ID는 비어 있거나 공개 웹 클라이언트 ID 꼴이어야 한다(보안 비밀번호 금지)
  const deployed = /clientId: '([^']*)'/.exec(fs.readFileSync(path.join(web, 'admin/config.js'), 'utf8'))[1];
  assert.ok(deployed === '' || /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(deployed), deployed);
  browser = await openBrowser();
  await check('인증 토큰은 등록된 조회 주소에만 전달', {}, async ({ page }) => {
    await page.locator('#publishData').waitFor({ state: 'visible' });
    await page.locator('#catalogStatus').filter({ hasText: '발행일 일치' }).waitFor();
    const result = await page.evaluate(async () => {
      const { request, sitesUrl } = await import('/admin/api.js');
      const original = window.fetch;
      const calls = [];
      window.fetch = async (url, options) => {
        calls.push([url, options.redirect, options.credentials]);
        return new Response('{}');
      };
      try {
        const blocked = await request('/api/v1/index.json', { token: 'only-for-test' }).catch((error) => error.code);
        await request(sitesUrl, { token: 'only-for-test' });
        return { blocked, calls };
      } finally {
        window.fetch = original;
      }
    });
    assert.equal(result.blocked, 'INVALID_REPORT_URL');
    assert.deepEqual(result.calls, [['https://www.googleapis.com/webmasters/v3/sites', 'error', 'omit']]);
  });
  await check('검색 읽기 권한과 태평양 날짜·국가 필터·모바일 표', { width: 320 }, async ({ page, searchRequests, requests }) => {
    assert.equal(searchRequests.length, 0);
    assert.equal(await page.locator('#searchData').isVisible(), false);
    await connectSearch(page);
    assert.equal(await page.evaluate(() => window.testScope), searchScope);
    assert.equal(requests.length, 0);
    assert.equal(await page.locator('#searchClicks').innerText(), '3');
    assert.equal(await page.locator('#searchImpressions').innerText(), '100');
    assert.equal(await page.locator('#searchCtr').innerText(), '3%');
    assert.equal(await page.locator('#searchPosition').innerText(), '8.5');
    assert.equal(await page.locator('#searchQueries img').count(), 0);
    assert.match(await page.locator('#searchQueries').innerText(), /환율 기준일 <img/);
    assert.match(await page.locator('#searchSitemap').innerText(), /오류 0건/);
    assert.ok(await page.locator('#searchQueries').evaluate((element) => element.scrollWidth > element.clientWidth));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await page.locator('#searchDays').selectOption('7');
    await page.waitForFunction(() => document.getElementById('searchState').textContent === '조회 완료');
    await page.locator('#searchCountry').selectOption('kor');
    await page.waitForFunction(() => document.getElementById('searchState').textContent === '조회 완료');
    const requested = searchRequests.filter((item) => item.url().endsWith('/searchAnalytics/query')).map((item) => item.postDataJSON());
    const pilot = requested.findLast((body) => body.dimensionFilterGroups[0].filters.some((item) => item.operator === 'excludingRegex'));
    assert.deepEqual(pilot.dimensions, ['page']);
    const filters = pilot.dimensionFilterGroups[0].filters;
    assert.equal(filters.find((item) => item.dimension === 'country').expression, 'kor');
    const paths = new RegExp(filters.find((item) => item.dimension === 'page').expression);
    assert.ok(paths.test('https://korea-jogan.com/topics/lee-jae-myung-trials/'));
    assert.ok(paths.test('https://korea-jogan.com/politics/regional-student-loan-interest/'));
    assert.ok(!paths.test('https://korea-jogan.com/topics/other/'));
    const brand = new RegExp(filters.find((item) => item.dimension === 'query').expression.replace('(?i)', ''), 'i');
    assert.ok(brand.test('오늘정치한장') && brand.test('Korea-Jogan'));
    assert.ok(!brand.test('재판 다음 기일'));
    assert.equal(await page.locator('#searchPilot tbody tr').count(), 3);
    assert.match(await page.locator('#searchPilot tbody tr').first().innerText(), /9\s+2$/);
    const reports = requested.filter((body) => !body.dimensionFilterGroups[0].filters.some((item) => item.operator === 'excludingRegex')).slice(-4);
    assert.equal(reports.length, 4);
    assert.ok(reports.every((body) => body.type === 'web' && body.dataState === 'final'));
    assert.ok(reports.every((body) => (new Date(body.endDate) - new Date(body.startDate)) / 86400000 === 6));
    assert.ok(reports.every((body) => body.dimensionFilterGroups[0].filters[0].expression === '^https://korea-jogan[.]com/'));
    assert.ok(reports.every((body) => body.dimensionFilterGroups[0].filters[1].expression === 'kor'));
    assert.match(await page.locator('#searchRange').innerText(), /미국 태평양 시간.*노출 기록 1일/);
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'admin-search-mobile.png'), fullPage: true });
  });
  await check('검색 속성 권한이 없어도 GA4 조회 결과 유지', { noSite: true }, async ({ page, searchRequests }) => {
    await connect(page); await settled(page);
    await connectSearch(page);
    assert.match(await page.locator('#searchMessage').innerText(), /조회 권한이 없습니다/);
    assert.equal(await page.locator('#searchData').isVisible(), false);
    assert.equal(await page.locator('#todayUsers').innerText(), '4');
    assert.equal(searchRequests.length, 1);
  });
  await check('검색 API 설정·권한 오류의 안내와 재연결', { searchError: 403 }, async ({ page, state }) => {
    await connectSearch(page);
    assert.match(await page.locator('#searchMessage').innerText(), /API 사용 설정.*조회 권한/);
    assert.equal(await page.locator('#searchData').isVisible(), false);
    state.searchError = 0;
    await connectSearch(page);
    assert.equal(await page.locator('#searchClicks').innerText(), '3');
  });
  await check('검색 0건·서버 오류·필터 교체의 결과 구분', {}, async ({ page, state }) => {
    await connectSearch(page);
    state.searchError = 500;
    await page.locator('#searchRefresh').click();
    await page.waitForFunction(() => document.getElementById('searchState').textContent === '조회 실패');
    assert.equal(await page.locator('#searchClicks').innerText(), '3');
    assert.match(await page.locator('#searchError').innerText(), /마지막 조회 결과/);
    await page.locator('#searchDays').selectOption('7');
    await page.waitForFunction(() => document.getElementById('searchState').textContent === '조회 실패');
    assert.equal(await page.locator('#searchData').isVisible(), false);
    assert.equal(await page.locator('#searchClicks').innerText(), '—');
    state.searchError = 0; state.searchEmpty = true;
    await page.locator('#searchRefresh').click();
    await page.waitForFunction(() => document.getElementById('searchState').textContent === '조회 완료');
    assert.equal(await page.locator('#searchClicks').innerText(), '0');
    assert.equal(await page.locator('#searchImpressions').innerText(), '0');
    assert.equal(await page.locator('#searchPosition').innerText(), '—');
    assert.match(await page.locator('#searchQueries').innerText(), /집계된 데이터가 없습니다/);
  });
  await check('색인 조회 대상이 바뀌면 이전 응답을 폐기', {}, async ({ page, state, searchRequests }) => {
    await connectSearch(page);
    const publishedTopics = JSON.parse(fs.readFileSync(path.join(web, 'data/trackers.json'), 'utf8')).items;
    for (const { id } of publishedTopics) {
      await page.locator('#searchTopics option[value="https://korea-jogan.com/topics/' + id + '/"]').waitFor({ state: 'attached' });
    }
    state.searchDelay = true;
    await page.locator('#searchInspect').click();
    await page.locator('#searchTarget').selectOption('https://korea-jogan.com/indicators/usd-krw/');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#searchInspectData').innerText(), '');
    state.searchDelay = false;
    await page.locator('#searchInspect').click();
    await page.waitForFunction(() => document.getElementById('searchInspectMessage').textContent.includes('통과'));
    assert.match(await page.locator('#searchInspectData').innerText(), /https:\/\/korea-jogan.com\/indicators\/usd-krw\//);
    assert.equal(searchRequests.at(-1).postDataJSON().inspectionUrl, 'https://korea-jogan.com/indicators/usd-krw/');
    assert.equal(searchRequests.at(-1).postDataJSON().languageCode, 'ko-KR');
  });
  const topicRecord = { id: 'new-trial', title: '새로 등록한 재판 기록', summary: '다음 기일 확인', steps: [{ t: '기일 미정' }] };
  await check('새 추적 이슈를 한 번만 표시하고 발행 경로로 색인 조회', { trackerResponse: { json: { items: [
    topicRecord, topicRecord, { ...topicRecord, id: '../unpublished' }, { ...topicRecord, id: 'missing-records', steps: [] },
  ] } } }, async ({ page, searchRequests }) => {
    await connectSearch(page);
    const target = 'https://korea-jogan.com/topics/new-trial/';
    await page.locator('#searchTarget').selectOption(target);
    assert.deepEqual(await page.locator('#searchTopics option').allTextContents(), ['무안공항 참사 기록', topicRecord.title]);
    await page.locator('#searchInspect').click();
    await page.waitForFunction(() => document.getElementById('searchInspectMessage').textContent.includes('통과'));
    assert.equal(searchRequests.at(-1).postDataJSON().inspectionUrl, target);
  });
  await check('추적 자료를 읽지 못해도 기존 색인 조회 유지', { trackerResponse: { status: 503, body: '' } }, async ({ page, searchRequests }) => {
    await connectSearch(page);
    const target = 'https://korea-jogan.com/topics/muan-airport/';
    await page.locator('#searchTarget').selectOption(target);
    await page.locator('#searchInspect').click();
    await page.waitForFunction(() => document.getElementById('searchInspectMessage').textContent.includes('통과'));
    assert.equal(searchRequests.at(-1).postDataJSON().inspectionUrl, target);
  });
  await check('Google 연결 해제 시 검색·GA4 자료와 늦은 응답 정리', {}, async ({ page, state }) => {
    await connect(page); await settled(page); await connectSearch(page);
    state.searchDelay = true;
    await page.locator('#searchRefresh').click();
    await page.locator('#disconnect').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#searchData').isVisible(), false);
    assert.equal(await page.locator('#searchQueries').innerText(), '');
    assert.equal(await page.locator('#privateData').isVisible(), false);
    assert.equal(await page.locator('#searchConnect').isEnabled(), true);
    assert.equal(await page.evaluate(() => window.testRevoked), true);
    const data = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
    assert.deepEqual(data.local, { [storageKey]: clientId, 'kj-internal': '1' });
    assert.deepEqual(data.session, {});
  });
  await check('검색 인증 팝업 종료·미동의·잘못된 범위는 조회하지 않음', {}, async ({ page, searchRequests }) => {
    await page.waitForFunction(() => !!window.google?.accounts?.oauth2);
    for (const action of ['popup', 'deny', 'scope']) {
      await page.locator('#searchConnect').click();
      await page.evaluate((action) => action === 'scope' ? window.testAuth({ scope: '' }) : action === 'deny' ? window.testDeny() : window.testPopup(), action);
      assert.equal(await page.locator('#searchConnect').isEnabled(), true);
      assert.equal(await page.locator('#searchData').isVisible(), false);
    }
    assert.equal(searchRequests.length, 0);
    await connectSearch(page);
    assert.equal(await page.locator('#searchClicks').innerText(), '3');
  });
  await check('검색 날짜의 월 경계와 허용 대상 밖 주소 차단', {}, async ({ page, searchRequests }) => {
    const data = await page.evaluate(async () => {
      const api = await import('/admin/search-api.js');
      const range = api.searchRange(7, new Date('2026-03-01T02:00:00Z'));
      let invalid = false;
      try { await api.inspectSearchUrl('test-only-token', 'https://korea-jogan.com/', 'https://other.test/'); }
      catch (error) { invalid = error.code === 'INVALID_TARGET'; }
      return { range, invalid };
    });
    assert.deepEqual(data, { range: { startDate: '2026-02-19', endDate: '2026-02-25' }, invalid: true });
    assert.equal(searchRequests.length, 0);
  });
  await check('로그인 없이 주제별 소개와 채널별 추적 링크 생성', { noConfig: true, width: 320 }, async ({ page, requests }) => {
    // 추적 링크 도구는 접혀 있다가 제목을 누르면 펼쳐진다
    assert.equal(await page.locator('#campaignUrl').isVisible(), false);
    await page.locator('#campaignToolsTitle').click();
    await page.locator('#campaignUrl').waitFor();
    await page.waitForFunction(() => document.getElementById('campaignUrl').value.includes('utm_source='));
    assert.equal(await page.locator('#privateData').isVisible(), false);
    await page.locator('#campaignTopic').selectOption('exchange');
    await page.locator('#campaignChannel').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('#campaignName').fill('readership_test');
    await page.locator('#campaignContent').fill('exchange_b');
    await page.locator('#campaignForm button').click();
    const url = new URL(await page.locator('#campaignUrl').inputValue());
    assert.equal(url.origin, 'https://korea-jogan.com');
    assert.equal(url.pathname, '/indicators/usd-krw/');
    assert.deepEqual(Object.fromEntries(url.searchParams), { utm_source: 'threads', utm_medium: 'social', utm_campaign: 'readership_test', utm_content: 'exchange_b' });
    assert.match(await page.locator('#campaignDraft').inputValue(), /환율 기사마다 숫자가 다르다면/);
    assert.equal((await page.locator('#campaignDraft').inputValue()).split('\n').filter(Boolean).length, 5);
    assert.equal(requests.length, 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  });
  await check('잘못된 캠페인 입력을 차단하고 첫 오류에 포커스', {}, async ({ page }) => {
    await page.waitForFunction(() => !!document.getElementById('campaignUrl').value);
    await page.locator('#campaignToolsTitle').click();
    await page.locator('#campaignName').fill('<img src=x onerror=alert(1)>');
    await page.locator('#campaignForm button').click();
    assert.equal(await page.locator('#campaignName').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#campaignName').evaluate((field) => field === document.activeElement), true);
    assert.equal(await page.locator('#copyCampaignDraft').isDisabled(), true);
    assert.equal(await page.locator('#campaignUrl').inputValue(), '');
    assert.equal(await page.locator('#campaignForm img').count(), 0);
    await page.locator('#campaignName').fill('readership_1');
    assert.equal(await page.locator('#campaignName').getAttribute('aria-invalid'), null);
    assert.equal(await page.locator('#copyCampaignDraft').isEnabled(), true);
  });
  await check('홍보 글 복사 성공과 제한 환경의 직접 복사 안내', {}, async ({ page, requests }) => {
    await page.waitForFunction(() => !!document.getElementById('campaignUrl').value);
    await page.locator('#campaignToolsTitle').click();
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { window.testCopiedText = value; } } }));
    await page.locator('#copyCampaignDraft').click();
    await page.waitForFunction(() => document.getElementById('campaignStatus').textContent.includes('복사했습니다'));
    assert.equal(await page.evaluate(() => window.testCopiedText), await page.locator('#campaignDraft').inputValue());
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('blocked'); } } }));
    await page.locator('#copyCampaignLink').click();
    await page.waitForFunction(() => document.getElementById('campaignStatus').textContent.includes('직접 복사'));
    assert.equal(await page.locator('#campaignUrl').evaluate((field) => field === document.activeElement && field.selectionEnd === field.value.length), true);
    assert.equal(await page.locator('#copyCampaignLink').isEnabled(), true);
    assert.equal(requests.length, 0);
  });
  await check('미설정 안내와 공개 발행 현황, 로그인 전 비공개 통계 없음', { noConfig: true }, async ({ page, requests }) => {
    assert.equal(await page.locator('#setup').getAttribute('open'), '');
    assert.equal(await page.locator('#privateData').isVisible(), false);
    await page.locator('#publishData').waitFor({ state: 'visible' });
    assert.equal(requests.length, 0);
    await page.locator('#connect').click();
    assert.equal(await page.locator('#clientId').evaluate((element) => element === document.activeElement), true);
    await page.locator('#clientId').fill('client-secret');
    await page.locator('#configForm button').click();
    assert.equal(await page.locator('#clientId').getAttribute('aria-invalid'), 'true');
    await page.locator('#clientId').fill(clientId);
    await page.locator('#configForm button').click();
    await connect(page);
    await settled(page);
    assert.equal(await page.locator('#todayUsers').innerText(), '4');
  });
  for (const width of [320, 390, 768, 1440]) {
    await check('통계·토큰 비저장·전체 폭 ' + width, { width, dark: width === 768 }, async ({ page, requests }) => {
      await connect(page); await settled(page);
      assert.equal(await page.locator('#todayUsers').innerText(), '4');
      assert.equal(await page.locator('#todayTime').innerText(), '2분');
      assert.equal(await page.locator('#todayNote').innerText(), '오늘 0시부터 · 조회수 8');
      assert.equal(await page.locator('#weekUsers').innerText(), '12');
      assert.equal(await page.locator('#weekTime').innerText(), '3분');
      assert.equal(await page.locator('#reportUsers').innerText(), '12');
      assert.equal(await page.locator('#reportTimeAvg').innerText(), '2분 30초');
      assert.ok((await page.locator('#topPages').innerText()).includes('<img src=x onerror=alert(1)>'));
      assert.equal(await page.locator('#topPages img').count(), 0);
      const data = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage }, width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
      assert.deepEqual(data.local, { [storageKey]: clientId, 'kj-internal': '1' });
      assert.deepEqual(data.session, {});
      assert.ok(data.scroll <= data.width, JSON.stringify(data));
      assert.equal(requests.length, 5);
      assert.equal(await page.locator('#trendChart .admin-bar').count(), 3);
      assert.ok((await page.locator('#trendAxis').innerText()).includes('최고 10/21'));
      // 섹션은 총 체류 시간 순서로, 읽은 사람·1인 평균·총 체류를 함께 보인다
      const sectionRows = await page.locator('#sections tbody tr').allInnerTexts();
      assert.equal(sectionRows.length, 2);
      assert.match(sectionRows[0], /언론\s+7\s+2분\s+10분/);
      assert.match(sectionRows[1], /재정\s+2\s+45초\s+1분 30초/);
      assert.ok((await page.locator('#regions').innerText()).includes('부산'));
      assert.ok((await page.locator('#devices').innerText()).includes('모바일'));
      const batches = requests.map((item) => item.postDataJSON());
      const main = batches.find((item) => item.requests.length === 5 && !item.requests[0].dimensions).requests;
      assert.deepEqual(main[4].dimensionFilter.andGroup.expressions[1].orGroup.expressions.map((item) => item.filter.stringFilter.value), ['section_', 'dwell_']);
      assert.deepEqual(main.slice(0, 3).map((item) => item.dateRanges[0].startDate), ['6daysAgo', 'today', '6daysAgo']);
      assert.equal(main[0].dimensionFilter.filter.stringFilter.value, 'korea-jogan.com');
      if (process.env.SCREENSHOT_DIR && [390, 1440].includes(width)) {
        fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'admin-' + width + '.png'), fullPage: true });
      }
      await page.locator('#disconnect').click();
      assert.equal(await page.locator('#privateData').isVisible(), false);
      assert.equal(await page.locator('#todayUsers').innerText(), '—');
      assert.equal(await page.locator('#topPages').innerText(), '');
      assert.equal(await page.locator('#todayNote').innerText(), '오늘 0시부터 · 고유 사용자');
      assert.equal(await page.locator('#weekNote').innerText(), '오늘 포함 7일 · 고유 사용자');
      assert.equal(await page.evaluate(() => window.testRevoked), true);
      assert.equal(await page.locator('#connect').evaluate((element) => element === document.activeElement), true);
    });
  }
  await check('질문 근거·용어 열기와 내부 접속 제외', {}, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    await page.route((url) => url.pathname === '/topics/lee-jae-myung-trials/', (route) => route.fulfill({ contentType: 'text/html', body: `
      <meta charset="utf-8"><meta name="jg-ga4" content="G-EXAMPLE"><main data-question-id="lee-jae-myung-trials">
      <a href="#evidence" data-question-action="source">근거</a><a href="#term" data-question-action="term">용어</a>
      <a href="#private" data-question-action="other">기타</a></main>
      <script src="/src/core/metrics.js" defer></script><script src="/src/core/discovery.js" defer></script>` }));
    const open = (internal) => page.goto('http://jogan.test/topics/lee-jae-myung-trials/?q=private-text&utm_source=blog&kj-internal=' + internal);
    await open(0);
    await page.getByText('근거').click();
    await page.getByText('근거').click();
    await page.getByText('용어').focus();
    await page.keyboard.press('Enter');
    await page.getByText('기타').click();
    const recorded = await page.evaluate(() => window.dataLayer.map((args) => [...args]));
    assert.deepEqual(recorded.filter((args) => args[1]?.startsWith?.('question_')).map((args) => args[1]), ['question_source', 'question_source', 'question_term']);
    assert.ok(!JSON.stringify(recorded).includes('private-text'));
    assert.equal(recorded.find((args) => args[1] === 'page_view')[2].page_location, 'http://jogan.test/topics/lee-jae-myung-trials/?utm_source=blog');
    await open(1);
    await page.getByText('근거').click();
    assert.equal(await page.evaluate(() => (window.dataLayer || []).length), 0);
  });
  await check('신문 기획 지면 노출·경로별 클릭·내부 접속 제외', { width: 390 }, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    // 이 검사는 전국 지면을 고른 독자의 화면을 본다. IT 첫 화면은 smoke.cjs가 따로 검사한다
    await page.addInitScript(() => history.replaceState({ joganView: 'national', ...history.state }, ''));
    const loadCover = async (flag) => {
      await page.goto('http://jogan.test/?d=2026-11-19&kj-internal=' + flag);
      await page.locator('#casePairRuling[href]').waitFor();
      await page.locator('#caseEditionTitle').scrollIntoViewIfNeeded();
      await page.evaluate(() => {
        document.addEventListener('click', (event) => {
          if (event.target.closest('a[href]')) event.preventDefault();
        });
      });
    };
    const eventCount = (name) => page.evaluate((key) =>
      (window.dataLayer || []).filter((item) => item[0] === 'event' && item[1] === key).length, name);
    await loadCover(0);
    await page.waitForFunction(() => window.dataLayer.some((item) => item[1] === 'reader_law_edition_view'));
    await page.locator('#casePairSearch').click();
    await page.locator('#casePairSearch').click();
    await page.locator('#casePairRuling').click();
    await page.locator('a[href="/law/"]:not([data-law-entry])').first().evaluate((link) => link.click());
    const headline = page.locator('#natHeadlines button').filter({ hasText: '수능 집행정지' });
    if (!await headline.isVisible()) await page.locator('button[aria-controls="natHeadlines"]').click();
    await headline.click();
    await page.locator('#natArticle .article-law-link').click();
    assert.equal(await eventCount('reader_law_edition_view'), 1);
    assert.equal(await eventCount('reader_law_edition_entry'), 1);
    assert.equal(await eventCount('reader_law_from_edition'), 2);
    assert.equal(await eventCount('reader_law_from_article'), 1);
    assert.equal(await eventCount('reader_law_from_navigation'), 1);
    assert.equal(await eventCount('reader_law_official_open'), 1);
    assert.equal(await eventCount('reader_law_open'), 4);
    await loadCover(1);
    await page.locator('#casePairSearch').click();
    assert.equal(await eventCount('reader_law_edition_view'), 0);
    assert.equal(await eventCount('reader_law_open'), 0);
  });
  await check('유입·캠페인·첫 페이지·재방문의 기간 일치와 실제 단위', { width: 320 }, async ({ page, requests }) => {
    await connect(page); await settled(page);
    assert.match(await page.locator('#sources').innerText(), /naver_cafe \/ referral\s+7\s+5\s+30초/);
    assert.match(await page.locator('#campaigns').innerText(), /202611_readership · threads \/ social\s+4\s+3\s+45초/);
    assert.match(await page.locator('#landings').innerText(), /\/topics\/muan-airport\/\s+3\s+2\s+0초/);
    assert.match(await page.locator('#returning').innerText(), /재방문\s+2\s+1\s+40초/);
    assert.equal(await page.locator('#pilotActions tbody tr').count(), 3);
    assert.match(await page.locator('#pilotActions tbody tr').first().innerText(), /4\s+2\s+0$/);
    assert.match(await page.locator('#readerActions').innerText(), /RSS 주소 복사\s+3\s+2/);
    assert.match(await page.locator('#lawEditionRate').innerText(), /진입률 25% · 노출 4회 중 첫 진입 1회/);
    assert.match(await page.locator('#lawEntryActions').innerText(), /1면 검색창에서 검색\s+2\s+1/);
    assert.match(await page.locator('#lawEntryActions').innerText(), /공식 판결문 바로 열기\s+2\s+1/);
    assert.doesNotMatch(await page.locator('#readerActions').innerText(), /reader_law_|검색창/);
    assert.ok(await page.locator('#sources').evaluate((element) => element.scrollWidth > element.clientWidth));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await page.locator('#period').selectOption('28daysAgo'); await settled(page);
    const acquisition = requests.map((item) => item.postDataJSON()).findLast((item) => item.requests[0].dimensions?.[0]?.name === 'sessionSourceMedium');
    assert.equal(acquisition.requests.length, 5);
    assert.ok(acquisition.requests.every((item) => item.dateRanges[0].startDate === '27daysAgo'));
    assert.deepEqual(acquisition.requests.map((item) => item.limit), ['10', '10', '10', '5', '40']);
    await page.locator('#disconnect').click();
    for (const id of ['sources', 'campaigns', 'landings', 'returning', 'readerActions', 'pilotActions', 'lawEntryActions', 'lawEditionRate']) assert.equal(await page.locator('#' + id).textContent(), '');
  });
  await check('Google의 소규모 자료 생략과 빈 유입 보고서를 구분', { threshold: true }, async ({ page, state }) => {
    await connect(page); await settled(page);
    assert.match(await page.locator('#acquisitionNote').innerText(), /일부 소규모 자료가 생략/);
    assert.match(await page.locator('#pilotActions tbody tr').first().innerText(), /4\s+2\s+—$/);
    assert.match(await page.locator('#lawEditionRate').innerText(), /비율을 표시할 수 없습니다/);
    state.empty = true;
    await page.locator('#refresh').click(); await settled(page);
    assert.match(await page.locator('#sources').innerText(), /집계된 데이터가 없습니다/);
    assert.match(await page.locator('#readerActions').innerText(), /집계된 데이터가 없습니다/);
    assert.match(await page.locator('#lawEditionRate').innerText(), /지면 노출 기록이 없습니다/);
    assert.match(await page.locator('#pilotActions tbody tr').first().innerText(), /0\s+0\s+0$/);
  });
  await check('추이 툴팁의 실제 수치·0명·호버 유지·Esc 닫기', { width: 1440, trendRows: [row([12, 89], '20261106'), row([1234, 2345], '20261104'), row([0, 0], '20261105')] }, async ({ page, requests }) => {
    await connect(page); await settled(page);
    const points = page.locator('#trendChart button');
    const tooltip = page.getByRole('tooltip');
    await points.first().hover({ position: { x: 8, y: 180 } });
    assert.equal(await tooltip.isVisible(), true);
    assert.equal(await page.locator('#trendTooltipDate').innerText(), '2026년 11월 4일');
    assert.equal(await page.locator('#trendTooltipUsers').innerText(), '1,234명');
    assert.equal(await page.locator('#trendTooltipViews').innerText(), '2,345회');
    await tooltip.hover();
    assert.equal(await tooltip.isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await tooltip.isVisible(), false);
    // 툴팁이 사라진 자리에 멈춰 있는 포인터가 아래 점을 다시 열지 않아야 한다
    await page.waitForTimeout(300);
    assert.equal(await tooltip.isVisible(), false);
    await points.nth(1).hover({ position: { x: 8, y: 180 } });
    assert.equal(await page.locator('#trendTooltipUsers').innerText(), '0명');
    assert.equal(await page.locator('#trendTooltipViews').innerText(), '0회');
    await points.last().hover({ position: { x: 8, y: 180 } });
    assert.equal(await page.locator('#trendTooltipDate').innerText(), '2026년 11월 6일');
    assert.equal(await page.locator('#trendTooltipViews').innerText(), '89회');
    assert.equal(requests.length, 5);
    if (process.env.SCREENSHOT_DIR) await page.locator('#trendPlot').locator('..').screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'admin-tooltip-desktop.png') });
    await page.locator('h1').hover();
    assert.equal(await tooltip.isVisible(), false);
  });
  await check('추이 키보드 이동·기간별 시간·재조회와 연결 해제 정리', {}, async ({ page, state }) => {
    await connect(page); await settled(page);
    const points = page.locator('#trendChart button');
    const tooltip = page.getByRole('tooltip');
    await points.first().focus();
    assert.match(await points.first().getAttribute('aria-label'), /2026년 10월 19일 · 방문자 2명 · 조회수 0회/);
    assert.equal(await tooltip.isVisible(), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#trendTooltipDate').innerText(), '2026년 10월 20일');
    await page.keyboard.press('Escape');
    assert.equal(await tooltip.isVisible(), false);
    assert.equal(await points.nth(1).evaluate((point) => point === document.activeElement), true);
    await page.keyboard.press('Enter');
    assert.equal(await tooltip.isVisible(), true);
    state.delay = true;
    await page.locator('#period').selectOption('today');
    assert.equal(await tooltip.isVisible(), false);
    await settled(page);
    await points.first().focus();
    assert.equal(await page.locator('#trendTooltipDate').innerText(), '2026년 11월 6일 0시');
    assert.equal(await page.locator('#trendTooltipUsers').innerText(), '0명');
    state.empty = true;
    await page.locator('#refresh').click(); await settled(page);
    assert.equal(await tooltip.isVisible(), false);
    assert.equal(await points.count(), 0);
    state.empty = false;
    await page.locator('#refresh').click(); await settled(page);
    await points.first().focus();
    await page.locator('#disconnect').click();
    assert.equal(await tooltip.isVisible(), false);
    assert.equal(await page.locator('#trendTooltipDate').textContent(), '');
    assert.equal(await page.locator('#trendTooltipUsers').textContent(), '');
    assert.equal(await page.locator('#trendTooltipViews').textContent(), '');
    assert.equal(await points.count(), 0);
  });
  await check('320px 터치·28개 열 가로 이동·다크 화면 툴팁 경계', { width: 320, touch: true, trendRows: Array.from({ length: 28 }, (_, index) => row([index, index * 3], new Date(Date.UTC(2026, 9, 10 + index)).toISOString().slice(0, 10).replaceAll('-', ''))) }, async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('jogan-theme', 'dark'));
    await page.reload();
    await connect(page); await settled(page);
    await page.locator('#period').selectOption('28daysAgo'); await settled(page);
    const points = page.locator('#trendChart button');
    const tooltip = page.getByRole('tooltip');
    assert.ok((await points.first().boundingBox()).width >= 24);
    for (const point of [points.first(), points.last()]) {
      await point.scrollIntoViewIfNeeded();
      await point.tap({ position: { x: 12, y: 180 } });
      assert.equal(await tooltip.isVisible(), true);
      const tip = await tooltip.boundingBox();
      const plot = await page.locator('#trendPlot').boundingBox();
      assert.ok(tip.x >= plot.x - 1 && tip.x + tip.width <= plot.x + plot.width + 1, JSON.stringify({ tip, plot }));
    }
    assert.equal(await page.locator('#trendTooltipDate').innerText(), '2026년 11월 6일');
    assert.equal(await page.locator('#trendTooltipUsers').innerText(), '27명');
    assert.equal(await page.locator('#trendTooltipViews').innerText(), '81회');
    assert.ok(await page.locator('#trendViewport').evaluate((viewport) => viewport.scrollLeft > 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    if (process.env.SCREENSHOT_DIR) await page.locator('#trendPlot').locator('..').screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'admin-tooltip-mobile-dark.png') });
    await page.locator('h1').tap();
    assert.equal(await tooltip.isVisible(), false);
  });
  await check('기간 비교·자동 해석·독자 이해·실시간·CSV', { width: 390 }, async ({ page, requests, realtime }) => {
    await connect(page); await settled(page);
    await page.waitForFunction(() => document.getElementById('realtime').textContent === '지금 접속 2명');
    assert.equal(realtime.length, 1);
    assert.equal(await page.locator('#reportUsersDelta').innerText(), '이전 기간보다 100% 늘었음');
    assert.equal(await page.locator('#reportUsersDelta').getAttribute('data-direction'), '1');
    assert.equal(await page.locator('#reportDepth').innerText(), '2.60');
    assert.equal(await page.locator('#reportEngagement').innerText(), '63%');
    const notes = await page.locator('#notes').innerText();
    assert.match(notes, /12명이라/);
    assert.match(notes, /AI 답변 도구에서 2번 들어왔습니다\(chatgpt.com\)/);
    assert.match(notes, /실패가 10%/);
    assert.match(notes, /월요일 4~7시/);
    assert.match(await page.locator('#sourceGroups').innerText(), /직접·북마크\s+6/);
    assert.match(await page.locator('#sourceGroups').innerText(), /AI 답변 도구 · chatgpt.com\s+2/);
    assert.equal(await page.locator('#sourceGroups img').count(), 0);
    assert.equal(await page.locator('#heatmap tbody tr').count(), 7);
    assert.match(await page.locator('#heatmap tbody tr').first().innerText(), /월\s+0\s+8/);
    assert.match(await page.locator('#pageDepth').innerText(), /\/it\/2026-11-30-01\/\s+4\s+25%\s+50%/);
    assert.match(await page.locator('#features').innerText(), /빠른 이동\(Ctrl\+K\) 실행\s+3\s+2/);
    assert.match(await page.locator('#vitals').innerText(), /첫 화면 표시\(LCP\)\s+75%\s+0\s+2/);
    assert.equal(await page.locator('#loadHealth').innerText(), '성공 9회 · 실패 1회 · 실패율 10%');
    const insight = requests.map((item) => item.postDataJSON()).find((item) => item.requests[0].metrics.length === 5);
    assert.deepEqual(insight.requests[0].dateRanges[0], { startDate: '13daysAgo', endDate: '7daysAgo' });
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportCsv').click()]);
    assert.match(download.suggestedFilename(), /^korea-jogan-stats-7daysAgo-\d{4}-\d{2}-\d{2}\.csv$/);
    // 전체 검사는 원격 브라우저에 연결하므로 download.path() 대신 스트림으로 읽는다
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    assert.ok(text.startsWith('\ufeff구분,항목'));
    assert.match(text, /유입 갈래,AI 답변 도구,2,chatgpt.com/);
    assert.match(text, /그 밖의 사이트,1/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    if (process.env.SCREENSHOT_DIR) await page.locator('#readerTitle').locator('../../..').screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'admin-readers-mobile.png') });
    await page.locator('#disconnect').click();
    assert.equal(await page.locator('#realtime').innerText(), '지금 접속 —');
    assert.equal(await page.locator('#exportCsv').isDisabled(), true);
    assert.equal(await page.locator('#notes').innerText(), '통계를 불러오면 여기에 먼저 볼 점을 적습니다.');
  });
  await check('0명과 빈 목록을 정상 데이터로 표시', { empty: true }, async ({ page }) => {
    await connect(page); await settled(page);
    assert.equal(await page.locator('#todayUsers').innerText(), '0');
    assert.equal(await page.locator('#todayTime').innerText(), '—');
    assert.ok((await page.locator('#topPages').innerText()).includes('데이터가 없습니다'));
    assert.ok((await page.locator('#sections').innerText()).includes('데이터가 없습니다'));
  });
  for (const status of [401, 403, 429, 500]) {
    await check('Google API ' + status + ' 처리', { error: status }, async ({ page }) => {
      await connect(page); await settled(page);
      if (status === 401 || status === 403) {
        assert.equal(await page.locator('#privateData').isVisible(), false);
        assert.ok((await page.locator('#authMessage').innerText()).includes(status === 401 ? '만료' : '권한'));
      } else {
        assert.ok((await page.locator('#reportError').innerText()).includes(status === 429 ? '한도' : '불러오지 못했습니다'));
        assert.equal(await page.locator('#todayUsers').innerText(), '—');
      }
    });
  }
  await check('API 비활성화 안내', { error: 403, disabledApi: true }, async ({ page }) => {
    await connect(page); await settled(page);
    assert.ok((await page.locator('#authMessage').innerText()).includes('사용 설정'));
  });
  await check('조회 도중 권한 회수 시 이전 통계 제거', {}, async ({ page, state }) => {
    await connect(page); await settled(page);
    assert.equal(await page.locator('#todayUsers').innerText(), '4');
    state.error = 403;
    await page.locator('#refresh').click(); await settled(page);
    assert.equal(await page.locator('#privateData').isVisible(), false);
    assert.equal(await page.locator('#todayUsers').innerText(), '—');
    assert.equal(await page.locator('#topPages').innerText(), '');
  });
  await check('팝업 종료·동의 거절 후 재시도', {}, async ({ page }) => {
    await page.waitForFunction(() => !!window.google);
    for (const action of ['testPopup', 'testDeny']) {
      await page.locator('#connect').click();
      await page.evaluate((name) => window[name](), action);
      assert.equal(await page.locator('#connect').isEnabled(), true);
      assert.equal(await page.locator('#privateData').isVisible(), false);
    }
    await connect(page); await settled(page);
    assert.equal(await page.locator('#todayUsers').innerText(), '4');
  });
  await check('기간 변경·중복 클릭 방지·조회 실패와 재시도', {}, async ({ page, requests, state }) => {
    await connect(page); await settled(page);
    state.delay = true;
    await page.locator('#period').selectOption('28daysAgo');
    assert.equal(await page.locator('#refresh').isEnabled(), false);
    assert.equal(await page.locator('#reportUsers').innerText(), '—');
    await settled(page);
    const batches = requests.filter((item) => item.url().endsWith(':batchRunReports'));
    assert.equal(batches.at(-1).postDataJSON().requests[0].dateRanges[0].startDate, '27daysAgo');
    state.batchError = true;
    await page.locator('#refresh').click(); await settled(page);
    assert.equal(await page.locator('#reportUsers').innerText(), '12');
    assert.ok((await page.locator('#reportError').innerText()).includes('마지막 조회 결과'));
    state.batchError = false;
    await page.locator('#refresh').click(); await settled(page);
    assert.equal(await page.locator('#reportError').innerText(), '');
  });
  await check('연결 해제 뒤 늦게 온 응답 차단', {}, async ({ page, state }) => {
    await connect(page); await settled(page);
    state.delay = true;
    await page.locator('#refresh').click();
    await page.locator('#disconnect').click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('#privateData').isVisible(), false);
    assert.equal(await page.locator('#todayUsers').innerText(), '—');
    assert.equal(await page.locator('#connection').innerText(), '연결 전');
  });
  await check('5분 갱신·숨긴 탭 중지', {}, async ({ page, requests }) => {
    await page.clock.install();
    await connect(page); await settled(page);
    const firstCount = requests.length;
    await page.clock.runFor(60010);
    assert.equal(requests.length, firstCount);
    await page.clock.runFor(240010); await settled(page);
    assert.equal(requests.length, firstCount + 5);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.clock.runFor(300010);
    assert.equal(requests.length, firstCount + 5);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    await settled(page);
    assert.equal(requests.length, firstCount + 10);
  });
  await check('12초 요청 중단 후 재시도', {}, async ({ page, state, requests }) => {
    await page.clock.install();
    await connect(page); await settled(page);
    state.hang = true;
    await page.locator('#refresh').click();
    await page.waitForFunction(() => document.getElementById('refresh').disabled);
    while (requests.length < 6) await page.waitForTimeout(10);
    await page.clock.runFor(12010); await settled(page);
    assert.ok((await page.locator('#reportError').innerText()).includes('초과'));
    assert.equal(await page.locator('#todayUsers').innerText(), '4');
    state.hang = false;
    await page.locator('#refresh').click(); await settled(page);
    assert.equal(await page.locator('#reportError').innerText(), '');
  });
  await check('인증 만료 시 수치 제거', {}, async ({ page }) => {
    await page.clock.install();
    await connect(page); await settled(page);
    await page.clock.fastForward(3600000);
    assert.equal(await page.locator('#privateData').isVisible(), false);
    assert.equal(await page.locator('#reportUsers').innerText(), '—');
    assert.ok((await page.locator('#authMessage').innerText()).includes('만료'));
  });
  for (const [mode, expected] of [['match', '발행일 일치'], ['stale', '발행일 불일치'], ['error', '기사 API를 확인하지 못했습니다.']]) {
    await check('Google 연결 전 발행 정보와 기사 API 독립 확인 ' + mode,
      { noConfig: true, staleCatalog: mode === 'stale', catalogFailure: mode === 'error' }, async ({ page, requests }) => {
        await page.locator('#publishData').waitFor({ state: 'visible' });
        await page.locator('#catalogStatus').filter({ hasText: expected }).waitFor();
        assert.equal(await page.locator('#latestIssue').textContent(), publishedIndex().latest);
        assert.equal(await page.locator('#retryCatalog').isVisible(), mode !== 'match');
        if (mode !== 'error') assert.match(await page.locator('#catalogStatus').textContent(), /기사 67건/);
        assert.equal(requests.length, 0);
      });
  }
  await check('발행 정보 실패와 복구 동작', { publishFailed: true }, async ({ page }) => {
    await page.locator('#retryPublish').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#publishData').isVisible(), false);
    await page.locator('#retryPublish').click();
    await page.locator('#retryPublish').waitFor({ state: 'visible' });
  });
  await check('Google 인증 스크립트 차단 안내', { gisFailed: true }, async ({ page }) => {
    await page.locator('#connect').click();
    await page.waitForFunction(() => !document.getElementById('connect').disabled);
    await page.waitForFunction(() => document.getElementById('authMessage').textContent.includes('불러오지 못했습니다'));
    assert.equal(await page.locator('#privateData').isVisible(), false);
  });
  await check('신문에서 저장한 화면 모드를 관리자에도 적용', {}, async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('jogan-theme', 'dark'));
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.colorMode === 'dark');
    assert.equal(await page.locator('html').evaluate((e) => getComputedStyle(e).colorScheme), 'dark');
    await page.evaluate(() => localStorage.setItem('jogan-theme', 'light'));
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.colorMode === 'light');
    assert.equal(await page.locator('html').evaluate((e) => getComputedStyle(e).colorScheme), 'light');
  });
  console.log('관리자 브라우저 검사 ' + count + '건 통과');
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => { await browser?.close(); });

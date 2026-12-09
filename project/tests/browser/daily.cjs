'use strict';
// 실제 초안이 있으면 그 호를 임시 시안으로 그리며 원본 상태와 사람 확인 기록은 바꾸지 않는다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MIME, buildPages, contentType, copySite, openBrowser, siteFile } = require('./browser.cjs');
const { temp, web } = copySite('jogan-daily-browser-');
const issues = path.join(web, 'data/issues');
const sourceIndex = JSON.parse(fs.readFileSync(path.join(issues, 'index.json'), 'utf8'));
const sourceIssue = JSON.parse(fs.readFileSync(path.join(issues, sourceIndex.latest + '.json'), 'utf8'));
assert.equal(sourceIssue.date, sourceIndex.latest, '최신 호 색인과 후보 날짜 불일치');
assert.ok(sourceIndex.issues.includes(sourceIndex.latest), '최신 후보가 발행 목록에 없음');
const actualDraft = sourceIssue.status === 'draft';
const candidate = structuredClone(sourceIssue);
if (!actualDraft) {
  const tomorrow = new Date(candidate.date + 'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  candidate.date = tomorrow.toISOString().slice(0, 10);
  candidate.status = 'draft';
  delete candidate.review;
  sourceIndex.latest = candidate.date;
  sourceIndex.issues.unshift(candidate.date);
}
// draft를 제외하는 배포 빌드에서도 후보 자체를 검사하도록 임시 복사본만 시안으로 바꾼다
candidate.status = 'prototype';
fs.writeFileSync(path.join(issues, candidate.date + '.json'), JSON.stringify(candidate));
fs.writeFileSync(path.join(issues, 'index.json'), JSON.stringify(sourceIndex));
buildPages(web);
const builtHome = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
const builtIndex = JSON.parse(builtHome.match(/<script type="application\/json" id="issue-index">(.*?)<\/script>/s)[1]);
assert.equal(builtIndex.latest, candidate.date, '후보 대신 이전 공개 호를 빌드함');
const builtIssue = JSON.parse(builtHome.match(/<script type="application\/json" id="issue-data">(.*?)<\/script>/s)[1]);
assert.deepEqual(builtIssue, candidate, '빌드에 실제 후보 내용이 실리지 않음');
const origin = 'http://jogan.test';
let browser;
let checks = 0;

async function surface(options = {}) {
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: options.width || 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => {
    window.dailyCspEvents = [];
    addEventListener('securitypolicyviolation', (event) => window.dailyCspEvents.push(event.effectiveDirective + ': ' + event.blockedURI));
  });
  const page = await context.newPage();
  const errors = [], telemetry = [], missing = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      if (/googletagmanager|google-analytics/.test(url.hostname)) telemetry.push(url.href);
      return route.fulfill({ status: 200, body: '', contentType: route.request().resourceType() === 'script' ? MIME['.js'] : MIME['.css'] });
    }
    const file = siteFile(web, url.pathname);
    try {
      let body = fs.readFileSync(file);
      if (options.brokenRender && path.extname(file) === '.html') {
        body = body.toString().replace(/(<script type="application\/json" id="issue-data">)(.*?)(<\/script>)/s, (_all, start, json, end) => {
          const broken = JSON.parse(json);
          broken.briefs = {};
          return start + JSON.stringify(broken).replace(/</g, '\\u003c') + end;
        });
      }
      return route.fulfill({ body, contentType: contentType(file) });
    } catch {
      // 원문 사진 목록은 배포 때 만든다. 없으면 패턴만 보인다
      if (!['/data/live.json', '/data/images.json'].includes(url.pathname)) missing.push(url.pathname);
      return route.fulfill({ status: 404, body: '' });
    }
  });
  return { page, context, errors, telemetry, missing };
}

async function candidateReady(page) {
  await page.waitForFunction(() => ['ready', 'error'].includes(document.documentElement.dataset.loadState));
  assert.equal(await page.locator('html').getAttribute('data-load-state'), 'ready', '후보 호 렌더링 실패');
}

async function check(name, options, run) {
  const state = await surface(options);
  try {
    await state.page.goto(origin + '/');
    await run(state.page);
    assert.deepEqual(state.errors, [], '처리되지 않은 후보 브라우저 오류');
    assert.deepEqual(state.telemetry, [], '자동화 검사가 운영 조회를 생성함');
    assert.deepEqual(state.missing, [], '후보의 정적 파일 누락');
    assert.deepEqual(await state.page.evaluate(() => window.dailyCspEvents), [], '후보 CSP 위반');
    console.log('통과:', name);
    checks += 1;
  } finally { await state.context.close(); }
}

(async () => {
  try {
    console.log('일일 후보 검사:', actualDraft ? '실제 draft ' + candidate.date : '실제 draft 없음 · 모의 초안 ' + candidate.date + ' (원본 ' + sourceIssue.date + ' 복사)');
    browser = await openBrowser();
    await check('후보의 실제 날짜·머리기사와 첫 화면 구역 전체 초기화', {}, async (page) => {
      await candidateReady(page);
      assert.deepEqual(await page.evaluate(() => D), candidate);
      assert.equal(await page.evaluate(() => INDEX.latest), candidate.date);
      assert.equal(await page.locator('meta[name="kj-date"]').count(), 0);
      assert.equal(await page.locator('#leadOpen').textContent(), candidate.lead.headline);
      assert.equal(await page.locator('#leadStand').textContent(), candidate.lead.standfirst.split('\n')[0]);
      assert.equal(await page.locator('#leadFacts > li').count(), Math.min(3, candidate.lead.facts.length));
      assert.equal(await page.locator('#briefs > li').count(), (candidate.briefs || []).length);
      const it = candidate.it?.items?.length ? candidate.it.items : candidate.national.items.filter((item) => item.cat === '과학·IT');
      assert.equal(await page.locator('#itCards .kms-card').count(), it.length);
      assert.equal(await page.locator('#natCards .kms-card').count(), candidate.national.items.length);
      assert.ok((await page.locator('#natCards').textContent()).includes(candidate.national.items[0].title));
      assert.equal(await page.locator('#regList [role=option]').count(), Object.keys(candidate.regions.summary || {}).length + 1);
      assert.equal(await page.locator('#agenda > li').count(), Math.min(6, (candidate.agenda || []).length));
      assert.deepEqual(await page.locator('#nums dd:not(.dir)').allTextContents(), candidate.nums.map((item) => item.v));
      // 오른쪽 이슈 추적 카드는 호 자료가 아니라 추적 기록(trackers.json)으로 발행 때 채운다
      assert.equal(await page.locator('#themes > li').count(), JSON.parse(fs.readFileSync(path.join(web, 'data', 'trackers.json'), 'utf8')).items.length);
      assert.equal(await page.locator('#themes a[href^="/topics/"]').count(), await page.locator('#themes > li').count());
      for (const id of ['front', 'it', 'general', 'regions', 'numbers', 'issues']) assert.equal(await page.locator('#' + id).isVisible(), true, id);
      assert.equal(await page.locator('#seoDigest').count(), 0);
      assert.equal(await page.evaluate(() => typeof window.gtag), 'undefined');
    });

    for (const width of [320, 1440]) {
      await check('후보 지면의 모바일·PC 너비 ' + width, { width }, async (page) => {
        await candidateReady(page);
        const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
        assert.ok(size.scroll <= size.width + 1, JSON.stringify({ date: candidate.date, width, size }));
        assert.equal(await page.locator('#leadH').textContent(), candidate.lead.headline);
      });
    }

    await check('JSON을 읽어도 렌더링이 깨진 후보는 성공 판정하지 않음', { brokenRender: true }, async (page) => {
      await assert.rejects(candidateReady(page), /후보 호 렌더링 실패/);
      assert.match(await page.locator('#leadToday').textContent(), /불러오지 못했습니다/);
      assert.equal(await page.locator('#seoDigest').count(), 1);
    });
    console.log('일일 후보 브라우저 검사 ' + checks + '개 통과 · ' + (actualDraft ? '실제 초안' : '모의 초안 경로') + ' · 원본 JSON 변경 없음');
  } finally {
    if (browser) await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });

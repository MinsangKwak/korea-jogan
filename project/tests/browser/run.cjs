'use strict';
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { run } = require('node:test');
const { spec } = require('node:test/reporters');
const { chromium } = require('playwright');
const { launchOptions } = require('./browser.cjs');
const SMOKE_SHARDS = 3;

(async () => {
  const server = await chromium.launchServer({ ...launchOptions(), host: '127.0.0.1' });
  try {
    process.env.JOGAN_BROWSER_WS = server.wsEndpoint();
    const first = await chromium.connect(server.wsEndpoint());
    const second = await chromium.connect(server.wsEndpoint());
    try {
      const left = await first.newContext();
      const right = await second.newContext();
      await left.addCookies([{ name: 'isolation', value: 'private', domain: 'jogan.test', path: '/' }]);
      assert.deepEqual(await right.cookies(), []);
      await first.close();
      assert.equal(second.isConnected(), true);
      await right.close();
    } finally {
      await first.close();
      await second.close();
    }
    console.log('브라우저 엔진 1회 시작 · 검사 연결과 저장소 격리 확인');
    // 가장 긴 smoke.cjs는 조각으로 나누고, 실행 환경의 코어 수만큼 파일을 동시에 돌린다
    const shards = Array.from({ length: SMOKE_SHARDS }, (_, index) => path.join(__dirname, 'shards', 'smoke-' + index + '.cjs'));
    const files = [...shards, ...['discovery.cjs', 'admin.cjs', 'preview.cjs', 'law.cjs', 'reader.cjs', 'daily.cjs', 'security.cjs'].map((file) => path.join(__dirname, file))];
    const stream = run({ files, concurrency: Math.max(2, os.availableParallelism()) });
    stream.on('test:fail', () => { process.exitCode = 1; });
    const completed = new Promise((resolve, reject) => { stream.once('end', resolve); stream.once('error', reject); });
    stream.compose(spec).pipe(process.stdout, { end: false });
    await completed;
  } finally {
    delete process.env.JOGAN_BROWSER_WS;
    await server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });

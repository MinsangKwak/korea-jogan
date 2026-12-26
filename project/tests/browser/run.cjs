'use strict';
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { run } = require('node:test');
const { spec } = require('node:test/reporters');
const { chromium } = require('playwright');
const { launchOptions } = require('./browser.cjs');
const SMOKE_SHARDS = 3;
const smoke = Array.from({ length: SMOKE_SHARDS }, (_, index) => path.join('shards', 'smoke-' + index + '.cjs'));
// CI는 묶음마다 다른 실행기에서 동시에 돌린다. 묶음 이름이 없으면(로컬·일일 복구) 전부 한 번에 돌린다
// 새 검사 파일은 반드시 한 묶음에 넣는다. 묶음 목록은 .github/workflows의 matrix와 같아야 한다
const GROUPS = {
  smoke: { files: smoke },
  pages: { files: ['admin.cjs', 'law.cjs', 'reader.cjs', 'daily.cjs', 'security.cjs'] },
  'discovery-0': { files: ['discovery.cjs'], shard: '0/2' },
  'discovery-1': { files: ['discovery.cjs'], shard: '1/2' },
};
const group = process.env.JOGAN_BROWSER_GROUP || '';
if (group && !Object.hasOwn(GROUPS, group)) throw new Error('알 수 없는 브라우저 검사 묶음: ' + group);
if (group && GROUPS[group].shard) process.env.JOGAN_DISCOVERY_SHARD = GROUPS[group].shard;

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
    const names = group ? GROUPS[group].files : [...smoke, 'discovery.cjs', ...GROUPS.pages.files];
    const files = names.map((file) => path.join(__dirname, file));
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

'use strict';
// 추적 요청 API(backend-worker/src/worker.js)를 D1 대신 메모리 SQLite로 돌려 로그인·표·집계·관리자 규칙을 확인한다
// 실행: node --test project/tests/frontend/favorites-worker.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

const worker = await import('../../../backend-worker/src/worker.js');
const { default: app, storyKey, signSession, readSession, safeNext, safeArticleUrl, kstDay, tally, addVote, userFor, displayProfile } = worker;
const SCHEMA = readFileSync(new URL('../../../backend-worker/schema.sql', import.meta.url), 'utf8');
const SITE = 'https://korea-jogan.com';

// D1 바인딩과 같은 모양(prepare·bind·first·all·run·batch)만 흉내 낸다
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const stmt = (sql, args = []) => ({
    bind: (...values) => stmt(sql, values),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { db, prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); } };
}

function makeEnv() {
  return { DB: fakeD1(), SESSION_SECRET: 's'.repeat(32), UID_SECRET: 'u'.repeat(32), TALLY_TOKEN: 'tally-token', SITE_ORIGIN: SITE, API_ORIGIN: 'https://jogan-api.minsangkwak.com', ALLOWED_ORIGINS: SITE, KAKAO_REST_KEY: 'rest', ADMIN_UIDS: '' };
}

async function user(env, uid, createdAt) {
  env.DB.db.prepare('INSERT INTO users (uid, created_at) VALUES (?, ?)').run(uid, createdAt);
  env.DB.db.prepare('INSERT INTO identities (provider, subject, uid, created_at) VALUES (?, ?, ?, ?)').run('kakao', 'sub-' + uid, uid, createdAt);
  return signSession(env, uid);
}

const call = (env, method, path, { token, body, origin = SITE } = {}) => app.fetch(new Request(`https://jogan-api.minsangkwak.com${path}`, {
  method,
  headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}), env);

test('기사 키는 주소 SHA-256 앞 16자리', async () => {
  const { createHash } = await import('node:crypto');
  assert.equal(await storyKey('https://example.com/a'), createHash('sha256').update('https://example.com/a').digest('hex').slice(0, 16));
  assert.match(await storyKey('https://example.com/a'), /^[0-9a-f]{16}$/);
  assert.notEqual(await storyKey('https://example.com/a'), await storyKey('https://example.com/b'));
});

test('세션 토큰은 위조·만료·다른 비밀값을 받지 않는다', async () => {
  const env = makeEnv();
  const token = await signSession(env, 'abc', 1000);
  assert.equal(await readSession(env, token, 1001), 'abc');
  assert.equal(await readSession(env, token, 1000 + 31 * 86400), null);
  assert.equal(await readSession({ SESSION_SECRET: 'x'.repeat(32) }, token, 1001), null);
  const [bodyPart, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ uid: 'admin', exp: 9e9 })).toString('base64url');
  assert.equal(await readSession(env, `${forged}.${sig}`, 1001), null);
  assert.equal(await readSession(env, bodyPart, 1001), null);
  assert.equal(await readSession(env, 'x'.repeat(500), 1001), null);
});

test('돌아갈 경로와 기사 주소 검사', () => {
  assert.equal(safeNext('/topics/a/'), '/topics/a/');
  for (const bad of ['//evil.com', 'https://evil.com', '/a?b=1', '', null, '/\\evil']) assert.equal(safeNext(bad), '/', String(bad));
  assert.equal(safeArticleUrl('https://news.example.com/1'), 'https://news.example.com/1');
  for (const bad of ['javascript:alert(1)', 'https://a b', 'https://u:p@x.com', 'ftp://x.com/a', 'x'.repeat(700)]) assert.equal(safeArticleUrl(bad), '', bad);
});

test('하루 경계는 한국 시간 자정', () => {
  assert.equal(kstDay(Date.UTC(2026, 11, 9, 14, 59, 59) / 1000), '2026-12-09');
  assert.equal(kstDay(Date.UTC(2026, 11, 9, 15, 0, 0) / 1000), '2026-12-10');
});

test('표는 로그인이 필요하고 한 사람 한 기사 한 표, 주소와 키가 맞아야 한다', async () => {
  const env = makeEnv();
  const url = 'https://news.example.com/story';
  const key = await storyKey(url);
  assert.equal((await call(env, 'POST', '/votes', { body: { key, url, title: '제목' } })).status, 401);
  const token = await user(env, 'u1', 0);
  for (let i = 0; i < 3; i += 1) assert.equal((await call(env, 'POST', '/votes', { token, body: { key, url, title: '제목' } })).status, 200);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM votes').get().n, 1);
  assert.equal((await call(env, 'POST', '/votes', { token, body: { key: 'ffffffffffffffff', url, title: '제목' } })).status, 400);
  assert.equal((await call(env, 'POST', '/votes', { token, body: { key, url, title: '' } })).status, 400);
  const me = await (await call(env, 'GET', '/me', { token })).json();
  assert.deepEqual(me.votes, [key]);
  assert.equal(me.admin, false);
  assert.equal((await call(env, 'DELETE', `/votes/${key}`, { token })).status, 200);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM votes').get().n, 0);
});

test('하루 상한을 넘긴 표와 새 계정 표는 집계에서 빠진다', async () => {
  const env = makeEnv();
  env.DB.db.prepare('UPDATE settings SET daily_cap = 2, threshold = 2').run();
  const at = Date.UTC(2026, 11, 10, 3) / 1000;
  await user(env, 'old', at - 3 * 86400);
  await user(env, 'new', at - 3600);
  const urls = ['https://a.com/1', 'https://a.com/2', 'https://a.com/3'];
  for (const url of urls) assert.equal((await addVote(env, 'old', { key: await storyKey(url), url, title: url }, at)).ok, true);
  await addVote(env, 'new', { key: await storyKey(urls[0]), url: urls[0], title: urls[0] }, at);
  const result = await tally(env, at);
  const count = Object.fromEntries(result.stories.map((s) => [s.url, s.count]));
  assert.deepEqual(count, { [urls[0]]: 1, [urls[1]]: 1 });
  assert.equal(result.threshold, 2);
  // 하루가 지나면 새 계정 표도 센다
  const later = await tally(env, at + 86400);
  assert.equal(later.stories.find((s) => s.url === urls[0]).count, 2);
  // 집계 기간이 지나면 빠진다
  assert.equal((await tally(env, at + 15 * 86400)).stories.length, 0);
});

test('추적 따라보기는 기사 후보와 따로 센다', async () => {
  const env = makeEnv();
  const at = Date.UTC(2026, 11, 10) / 1000;
  await user(env, 'a', at - 2 * 86400);
  assert.equal((await addVote(env, 'a', { key: 't:muan-airport', kind: 'tracker' }, at)).ok, true);
  assert.equal((await addVote(env, 'a', { key: 't:Bad Id', kind: 'tracker' }, at)).ok, false);
  const result = await tally(env, at);
  assert.deepEqual(result.trackers, { 'muan-airport': 1 });
  assert.equal(result.stories.length, 0);
});

test('집계 API는 토큰이 맞아야 하고 관리자 API는 관리자만', async () => {
  const env = makeEnv();
  assert.equal((await call(env, 'GET', '/tally')).status, 401);
  assert.equal((await call(env, 'GET', '/tally', { token: 'wrong' })).status, 401);
  assert.equal((await call(env, 'GET', '/tally', { token: 'tally-token' })).status, 200);
  const token = await user(env, 'boss', 0);
  assert.equal((await call(env, 'GET', '/admin/state', { token })).status, 403);
  env.ADMIN_UIDS = 'someone, boss';
  assert.equal((await call(env, 'GET', '/admin/state', { token })).status, 200);
  assert.equal((await call(env, 'PUT', '/admin/settings', { token, body: { threshold: 0, window_days: 14, daily_cap: 20 } })).status, 400);
  assert.equal((await call(env, 'PUT', '/admin/settings', { token, body: { threshold: 7, window_days: 10, daily_cap: 20 } })).status, 400);
  assert.equal((await call(env, 'PUT', '/admin/settings', { token, body: { threshold: 7, window_days: 30, daily_cap: 10 } })).status, 200);
  assert.deepEqual({ ...env.DB.db.prepare('SELECT threshold, window_days, daily_cap FROM settings').get() }, { threshold: 7, window_days: 30, daily_cap: 10 });
  const key = await storyKey('https://a.com/x');
  assert.equal((await call(env, 'POST', '/admin/candidates', { token, body: { key, status: 'merged' } })).status, 400);
  assert.equal((await call(env, 'POST', '/admin/candidates', { token, body: { key, status: 'merged', tracker_id: 'muan-airport' } })).status, 200);
  assert.equal((await call(env, 'POST', '/admin/candidates', { token, body: { key, status: 'approved' } })).status, 200);
  assert.equal(env.DB.db.prepare('SELECT status FROM candidates').get().status, 'approved');
  // 표가 기간 밖이어도 정한 후보는 집계 결과에 남는다
  const state = await (await call(env, 'GET', '/admin/state', { token })).json();
  assert.deepEqual(state.stories.map((s) => [s.key, s.status]), [[key, 'approved']]);
  assert.equal((await call(env, 'POST', '/admin/candidates', { token, body: { key, status: 'pending' } })).status, 200);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM candidates').get().n, 0);
});

test('1회용 로그인 코드는 한 번만, 2분 안에만 토큰으로 바뀐다', async () => {
  const env = makeEnv();
  const at = Math.floor(Date.now() / 1000);
  await user(env, 'u', at);
  env.DB.db.prepare('INSERT INTO login_codes VALUES (?, ?, ?, ?)').run('good', 'u', at + 120, JSON.stringify({ provider: 'kakao', name: '민상', image: '' }));
  env.DB.db.prepare('INSERT INTO login_codes VALUES (?, ?, ?, NULL)').run('old', 'u', at - 1);
  const first = await call(env, 'POST', '/auth/exchange', { body: { code: 'good' } });
  assert.equal(first.status, 200);
  const data = await first.json();
  assert.equal(await readSession(env, data.token), 'u');
  assert.deepEqual(data.profile, { provider: 'kakao', name: '민상', image: '' });
  assert.equal((await call(env, 'POST', '/auth/exchange', { body: { code: 'good' } })).status, 400);
  assert.equal((await call(env, 'POST', '/auth/exchange', { body: { code: 'old' } })).status, 400);
});

test('로그인 시작은 state 쿠키와 함께 카카오로, 콜백은 state가 다르면 오류로 돌아간다', async () => {
  const env = makeEnv();
  const start = await call(env, 'GET', '/auth/kakao/start?next=/topics/');
  assert.equal(start.status, 302);
  const location = new URL(start.headers.get('Location'));
  assert.equal(location.origin + location.pathname, 'https://kauth.kakao.com/oauth/authorize');
  assert.equal(location.searchParams.get('redirect_uri'), 'https://jogan-api.minsangkwak.com/auth/kakao/callback');
  const state = location.searchParams.get('state');
  assert.match(start.headers.get('Set-Cookie'), new RegExp(`kj_state=${state}\\.%2Ftopics%2F;.*HttpOnly; Secure; SameSite=Lax`));
  const bad = await app.fetch(new Request('https://jogan-api.minsangkwak.com/auth/kakao/callback?code=c&state=other', { headers: { Cookie: `kj_state=${state}.%2Ftopics%2F` } }), env);
  assert.equal(bad.headers.get('Location'), `${SITE}/topics/#kj-login-error`);
  const cancel = await app.fetch(new Request('https://jogan-api.minsangkwak.com/auth/kakao/callback?error=access_denied', { headers: { Cookie: `kj_state=${state}.%2F` } }), env);
  assert.equal(cancel.headers.get('Location'), `${SITE}/#kj-login-cancel`);
});

test('탈퇴하면 표와 계정이 지워지고 남은 토큰도 쓸 수 없다', async () => {
  const env = makeEnv();
  const token = await user(env, 'bye', 0);
  const url = 'https://a.com/q';
  await call(env, 'POST', '/votes', { token, body: { key: await storyKey(url), url, title: 't' } });
  assert.equal((await call(env, 'DELETE', '/me', { token })).status, 200);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM votes').get().n, 0);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM identities').get().n, 0);
  assert.equal((await call(env, 'GET', '/me', { token })).status, 401);
});

test('허용한 지면에만 CORS 헤더를 준다', async () => {
  const env = makeEnv();
  const ok = await call(env, 'OPTIONS', '/votes');
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), SITE);
  const other = await call(env, 'OPTIONS', '/votes', { origin: 'https://evil.example' });
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
});

test('계정은 사이트 번호에 연결되고 같은 계정은 같은 번호, 다른 제공자는 새 번호', async () => {
  const env = makeEnv();
  const a = await userFor(env, 'kakao', '123', 10);
  assert.equal(await userFor(env, 'kakao', '123', 20), a);
  assert.notEqual(await userFor(env, 'google', '123', 30), a);
  // 계정 번호 원문은 어디에도 저장하지 않는다
  const dump = JSON.stringify(env.DB.db.prepare('SELECT * FROM identities').all());
  assert.ok(!dump.includes('"123"'));
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM users').get().n, 2);
});

test('표시용 이름·사진은 길이와 https 주소만 통과', () => {
  assert.deepEqual(displayProfile({ name: '  민상  ', image: 'https://k.kakaocdn.net/a.jpg' }), { name: '민상', image: 'https://k.kakaocdn.net/a.jpg' });
  assert.deepEqual(displayProfile({ name: 'x'.repeat(80), image: 'http://a.com/x.jpg' }), { name: 'x'.repeat(40), image: '' });
  assert.deepEqual(displayProfile({ image: 'https://a.com/"onerror' }), { name: '', image: '' });
  assert.deepEqual(displayProfile(null), { name: '', image: '' });
});

test('설정이 없는 제공자(구글)는 열리지 않고, 열린 제공자 목록에 카카오만', async () => {
  const env = makeEnv();
  const google = await call(env, 'GET', '/auth/google/start');
  assert.equal(google.headers.get('Location'), `${SITE}/#kj-login-error`);
  assert.deepEqual((await (await call(env, 'GET', '/auth/providers')).json()).providers, ['kakao']);
  env.GOOGLE_CLIENT_ID = 'g';
  const started = new URL((await call(env, 'GET', '/auth/google/start')).headers.get('Location'));
  assert.equal(started.searchParams.get('scope'), 'openid profile');
  assert.equal(started.searchParams.get('redirect_uri'), 'https://jogan-api.minsangkwak.com/auth/google/callback');
  assert.equal((await call(env, 'GET', '/auth/unknown/start')).headers.get('Location'), `${SITE}/#kj-login-error`);
});

test('카카오 콜백: 코드로 토큰·회원 정보를 받아 1회용 코드로 돌려보내고, 닉네임만 저장한다', async () => {
  const env = makeEnv();
  env.KAKAO_CLIENT_SECRET = 'secret';
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init]);
    if (String(url).startsWith('https://kauth.kakao.com/oauth/token')) return Response.json({ access_token: 'kakao-token' });
    return Response.json({ id: 987654, kakao_account: { profile: { nickname: '민상', thumbnail_image_url: 'https://k.kakaocdn.net/t.jpg' } } });
  };
  try {
    const res = await app.fetch(new Request('https://jogan-api.minsangkwak.com/auth/kakao/callback?code=c1&state=st', { headers: { Cookie: 'kj_state=st.%2Ftopics%2F' } }), env);
    const location = res.headers.get('Location');
    assert.match(location, /^https:\/\/korea-jogan\.com\/topics\/#kj-login=[\w-]+$/);
    assert.equal(new URLSearchParams(calls[0][1].body).get('client_secret'), 'secret');
    assert.equal(calls[1][1].headers.Authorization, 'Bearer kakao-token');
    const code = location.split('#kj-login=')[1];
    const data = await (await call(env, 'POST', '/auth/exchange', { body: { code } })).json();
    assert.deepEqual(data.profile, { provider: 'kakao', name: '민상', image: 'https://k.kakaocdn.net/t.jpg' });
    const stored = JSON.stringify([env.DB.db.prepare('SELECT * FROM users').all(), env.DB.db.prepare('SELECT * FROM identities').all(), env.DB.db.prepare('SELECT * FROM login_codes').all()]);
    assert.ok(!stored.includes('987654') && !stored.includes('kakaocdn'));
    assert.equal(env.DB.db.prepare('SELECT name FROM users').get().name, '민상');
  } finally {
    globalThis.fetch = original;
  }
});

test('관리자 회원 목록: 회원마다 닉네임·가입 시각·표를 준 기사, 관리자만', async () => {
  const env = makeEnv();
  const admin = await user(env, 'boss', 100);
  const reader = await user(env, 'reader', 200);
  env.DB.db.prepare('UPDATE users SET name = ? WHERE uid = ?').run('독자', 'reader');
  const url = 'https://news.example.com/a';
  await call(env, 'POST', '/votes', { token: reader, body: { key: await storyKey(url), kind: 'story', url, title: '기사 A' } });
  await call(env, 'POST', '/votes', { token: reader, body: { key: 't:muan-airport', kind: 'tracker' } });
  assert.equal((await call(env, 'GET', '/admin/members', { token: reader })).status, 403);
  env.ADMIN_UIDS = 'boss';
  const data = await (await call(env, 'GET', '/admin/members', { token: admin })).json();
  assert.deepEqual(data.members.map((m) => [m.uid, m.name, m.count, m.provider]), [['reader', '독자', 2, 'kakao'], ['boss', '', 0, 'kakao']]);
  assert.deepEqual(data.members[0].votes.map((v) => [v.kind, v.title]).sort(), [['story', '기사 A'], ['tracker', '']]);
});

test('관리자 후보 목록에는 기사마다 표를 준 회원 닉네임이 붙는다', async () => {
  const env = makeEnv();
  const admin = await user(env, 'boss', 0);
  env.DB.db.prepare('UPDATE users SET name = ? WHERE uid = ?').run('운영', 'boss');
  env.ADMIN_UIDS = 'boss';
  const url = 'https://news.example.com/b';
  await call(env, 'POST', '/votes', { token: admin, body: { key: await storyKey(url), kind: 'story', url, title: '기사 B' } });
  const state = await (await call(env, 'GET', '/admin/state', { token: admin })).json();
  assert.deepEqual(state.stories.map((s) => [s.title, s.voters]), [['기사 B', ['운영']]]);
  const tallied = await (await call(env, 'GET', '/tally', { token: 'tally-token' })).json();
  assert.equal(tallied.stories[0].voters, undefined);
});

test('관리자 후보 목록에는 집계 전 표(새 회원)만 받은 기사도 raw 수와 함께 보인다', async () => {
  const env = makeEnv();
  const now = Math.floor(Date.now() / 1000);
  const admin = await user(env, 'boss', now - 10);
  env.ADMIN_UIDS = 'boss';
  const url = 'https://news.example.com/new';
  await call(env, 'POST', '/votes', { token: admin, body: { key: await storyKey(url), kind: 'story', url, title: '새 회원 표' } });
  const state = await (await call(env, 'GET', '/admin/state', { token: admin })).json();
  assert.deepEqual(state.stories.map((s) => [s.title, s.count, s.raw]), [['새 회원 표', 0, 1]]);
  assert.equal((await (await call(env, 'GET', '/tally', { token: 'tally-token' })).json()).stories.length, 0);
});

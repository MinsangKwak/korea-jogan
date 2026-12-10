'use strict';
// 독자 추적 요청 API(Cloudflare Worker + D1)
// 소셜 로그인(지금은 카카오, 나중에 구글)으로 한 사람 한 표를 보장하고, 관리자가 정한 기준 수에 닿은 기사를 이슈 추적 후보로 올린다
// 지면은 정적 파일이라 숫자는 배포 때 /tally를 한 번 읽어 data/favorites.json으로 굽는다
// 저장 정보: 사이트 자체 번호(uid), 계정 번호의 HMAC(subject), 닉네임(관리자 회원 목록용), 표. 사진은 로그인 때 브라우저로만 넘긴다

const DAY = 86400;
const SESSION_DAYS = 30;
const CODE_SECONDS = 120;
const STATE_SECONDS = 600;
const NEW_USER_SECONDS = DAY;
const TITLE_MAX = 200;
const URL_MAX = 600;
const WINDOWS = [7, 14, 30];
const STATUSES = ['pending', 'approved', 'merged', 'held'];
const STORY_KEY = /^[0-9a-f]{16}$/;
const TRACKER_KEY = /^t:[a-z0-9-]{1,60}$/;
const NAME_MAX = 40;
const MEMBER_MAX = 300;
const MEMBER_VOTES = 100;

// 로그인 제공자. 새 제공자는 여기에 한 칸을 더하고 Worker 변수(클라이언트 ID·비밀값)를 넣으면 /auth/<이름>/start가 열린다
// profile()은 제공자 응답에서 계정 번호와 화면 표시용 이름·사진만 꺼낸다
export const PROVIDERS = {
  kakao: {
    authorize: 'https://kauth.kakao.com/oauth/authorize',
    token: 'https://kauth.kakao.com/oauth/token',
    me: 'https://kapi.kakao.com/v2/user/me',
    clientId: (env) => env.KAKAO_REST_KEY,
    secret: (env) => env.KAKAO_CLIENT_SECRET,
    scope: '',
    profile: (me) => ({ id: me?.id, name: me?.kakao_account?.profile?.nickname, image: me?.kakao_account?.profile?.thumbnail_image_url }),
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    me: 'https://openidconnect.googleapis.com/v1/userinfo',
    clientId: (env) => env.GOOGLE_CLIENT_ID,
    secret: (env) => env.GOOGLE_CLIENT_SECRET,
    scope: 'openid profile',
    profile: (me) => ({ id: me?.sub, name: me?.name, image: me?.picture }),
  },
};

const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);

// 한국 시간 날짜(YYYY-MM-DD). 하루 표 상한은 한국 자정 기준이다
export function kstDay(seconds) {
  return new Date((seconds + 9 * 3600) * 1000).toISOString().slice(0, 10);
}

function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(text) {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, enc.encode(text));
}

// 기사 키: 원문 주소 SHA-256 앞 16자리. 지면(favorites.js)과 배포 스크립트(build_favorites.py)도 같은 규칙을 쓴다
export async function storyKey(url) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(url))).slice(0, 16);
}

// 같은 길이 비교로 토큰 위조 시도에 시간 차를 주지 않는다
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signSession(env, uid, at = now()) {
  const body = b64url(enc.encode(JSON.stringify({ uid, exp: at + SESSION_DAYS * DAY })));
  return `${body}.${b64url(await hmac(env.SESSION_SECRET, body))}`;
}

export async function readSession(env, token, at = now()) {
  if (typeof token !== 'string' || token.length > 400) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  if (!same(sig, b64url(await hmac(env.SESSION_SECRET, body)))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return typeof data.uid === 'string' && data.exp > at ? data.uid : null;
  } catch {
    return null;
  }
}

// 돌아갈 지면 경로는 같은 사이트의 절대 경로만 받는다(열린 리다이렉트 방지)
export function safeNext(value) {
  return typeof value === 'string' && /^\/(?!\/)[\w\-./]*$/.test(value) && value.length < 200 ? value : '/';
}

export function safeArticleUrl(value) {
  if (typeof value !== 'string' || value.length > URL_MAX || /[\s\\]/.test(value)) return '';
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? value : '';
  } catch {
    return '';
  }
}

function origins(env) {
  return (env.ALLOWED_ORIGINS || env.SITE_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function cors(env, request) {
  const origin = request.headers.get('Origin') || '';
  const headers = { 'Vary': 'Origin' };
  if (origins(env).includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function json(env, request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(env, request) },
  });
}
const fail = (env, request, status, error) => json(env, request, { error }, status);

function redirect(location, extra = {}) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...extra } });
}

function cookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return '';
}

async function body(request) {
  try {
    const data = await request.json();
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

async function settings(env) {
  return (await env.DB.prepare('SELECT threshold, window_days, daily_cap FROM settings WHERE id = 1').first()) || { threshold: 5, window_days: 14, daily_cap: 20 };
}

async function signedIn(env, request) {
  const auth = request.headers.get('Authorization') || '';
  const uid = await readSession(env, auth.startsWith('Bearer ') ? auth.slice(7) : '');
  if (!uid) return null;
  // 탈퇴한 계정의 남은 토큰은 받지 않는다
  return (await env.DB.prepare('SELECT uid FROM users WHERE uid = ?').bind(uid).first()) ? uid : null;
}

function isAdmin(env, uid) {
  return !!uid && (env.ADMIN_UIDS || '').split(',').map((s) => s.trim()).includes(uid);
}

// 표 한 건. 기사 표는 키가 주소 해시와 맞는지 서버에서 다시 확인한다
export async function addVote(env, uid, item, at = now()) {
  const key = String(item?.key || '');
  const kind = item?.kind === 'tracker' ? 'tracker' : 'story';
  if (kind === 'tracker' ? !TRACKER_KEY.test(key) : !STORY_KEY.test(key)) return { ok: false, error: 'bad_key' };
  let url = '';
  let title = '';
  if (kind === 'story') {
    url = safeArticleUrl(item.url);
    title = typeof item.title === 'string' ? item.title.trim().slice(0, TITLE_MAX) : '';
    if (!url || !title || (await storyKey(url)) !== key) return { ok: false, error: 'bad_story' };
  }
  const day = kstDay(at);
  const { daily_cap: cap } = await settings(env);
  const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE uid = ? AND day = ? AND capped = 0').bind(uid, day).first();
  const capped = (used?.n || 0) >= cap ? 1 : 0;
  const statements = [
    env.DB.prepare('INSERT OR IGNORE INTO votes (uid, key, kind, created_at, day, capped) VALUES (?, ?, ?, ?, ?, ?)').bind(uid, key, kind, at, day, capped),
  ];
  if (kind === 'story') statements.push(env.DB.prepare('INSERT OR IGNORE INTO stories (key, url, title, first_at) VALUES (?, ?, ?, ?)').bind(key, url, title, at));
  await env.DB.batch(statements);
  return { ok: true, capped: !!capped };
}

// 집계: 하루 상한을 넘긴 표와 가입 24시간이 안 된 계정의 표는 뺀다. 기사 표는 집계 기간 안의 것만 센다
export async function tally(env, at = now()) {
  const conf = await settings(env);
  const since = at - conf.window_days * DAY;
  const mature = at - NEW_USER_SECONDS;
  const stories = await env.DB.prepare(
    `SELECT v.key AS key, COUNT(*) AS count, MIN(v.created_at) AS first_at, s.url AS url, s.title AS title, c.status AS status, c.tracker_id AS tracker_id
       FROM votes v JOIN users u ON u.uid = v.uid LEFT JOIN stories s ON s.key = v.key LEFT JOIN candidates c ON c.key = v.key
      WHERE v.kind = 'story' AND v.capped = 0 AND v.created_at >= ? AND u.created_at <= ?
      GROUP BY v.key ORDER BY count DESC, first_at ASC LIMIT 500`).bind(since, mature).all();
  const trackers = await env.DB.prepare(
    `SELECT v.key AS key, COUNT(*) AS count FROM votes v JOIN users u ON u.uid = v.uid
      WHERE v.kind = 'tracker' AND v.capped = 0 AND u.created_at <= ? GROUP BY v.key`).bind(mature).all();
  // 기간이 지나 숫자가 줄어도 관리자가 이미 정한 후보는 목록에 남긴다
  const decided = await env.DB.prepare(
    `SELECT c.key AS key, c.status AS status, c.tracker_id AS tracker_id, s.url AS url, s.title AS title FROM candidates c LEFT JOIN stories s ON s.key = c.key`).all();
  const items = (stories.results || []).map((row) => ({ key: row.key, count: row.count, first_at: row.first_at, url: row.url || '', title: row.title || '', status: row.status || 'pending', tracker_id: row.tracker_id || '' }));
  const seen = new Set(items.map((item) => item.key));
  for (const row of decided.results || []) {
    if (!seen.has(row.key)) items.push({ key: row.key, count: 0, first_at: 0, url: row.url || '', title: row.title || '', status: row.status, tracker_id: row.tracker_id || '' });
  }
  return {
    generated_at: new Date(at * 1000).toISOString(),
    threshold: conf.threshold,
    window_days: conf.window_days,
    daily_cap: conf.daily_cap,
    stories: items,
    trackers: Object.fromEntries((trackers.results || []).map((row) => [row.key.slice(2), row.count])),
  };
}

// 화면 표시용 이름·사진은 길이와 https 주소만 확인해 1회용 코드에 잠시 붙인다
export function displayProfile(raw) {
  const name = typeof raw?.name === 'string' ? raw.name.trim().slice(0, NAME_MAX) : '';
  const image = typeof raw?.image === 'string' && raw.image.length < URL_MAX && /^https:\/\/[^\s"'<>\\]+$/.test(raw.image) ? raw.image : '';
  return { name, image };
}

const provider = (env, name) => (Object.hasOwn(PROVIDERS, name) && PROVIDERS[name].clientId(env) ? PROVIDERS[name] : null);
const callbackUrl = (env, name) => `${env.API_ORIGIN}/auth/${name}/callback`;

async function loginStart(env, name, url) {
  const p = provider(env, name);
  if (!p) return redirect(`${env.SITE_ORIGIN}/#kj-login-error`);
  const state = random(24);
  const next = safeNext(url.searchParams.get('next'));
  const target = new URL(p.authorize);
  target.search = new URLSearchParams({ client_id: p.clientId(env), redirect_uri: callbackUrl(env, name), response_type: 'code', state, ...(p.scope ? { scope: p.scope } : {}) }).toString();
  return redirect(target.toString(), { 'Set-Cookie': `kj_state=${state}.${encodeURIComponent(next)}; Path=/auth/${name}; Max-Age=${STATE_SECONDS}; HttpOnly; Secure; SameSite=Lax` });
}

// 계정 번호(subject)로 사이트 번호(uid)를 찾고, 처음이면 새 번호를 만든다
export async function userFor(env, name, accountId, at = now()) {
  const subject = hex(await hmac(env.UID_SECRET, `${name}:${accountId}`)).slice(0, 32);
  const found = await env.DB.prepare('SELECT uid FROM identities WHERE provider = ? AND subject = ?').bind(name, subject).first();
  if (found) return found.uid;
  const uid = random(16);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (uid, created_at) VALUES (?, ?)').bind(uid, at),
    env.DB.prepare('INSERT INTO identities (provider, subject, uid, created_at) VALUES (?, ?, ?, ?)').bind(name, subject, uid, at),
  ]);
  return uid;
}

async function loginCallback(env, name, request, url) {
  const clear = { 'Set-Cookie': `kj_state=; Path=/auth/${name}; Max-Age=0; HttpOnly; Secure; SameSite=Lax` };
  const [state, rawNext = ''] = cookie(request, 'kj_state').split('.');
  let next = '/';
  try { next = safeNext(decodeURIComponent(rawNext || '%2F')); } catch { /* 깨진 쿠키는 첫 화면으로 */ }
  const back = (hash) => redirect(`${env.SITE_ORIGIN}${next}#${hash}`, clear);
  const p = provider(env, name);
  if (!p) return back('kj-login-error');
  if (url.searchParams.get('error')) return back('kj-login-cancel');
  const code = url.searchParams.get('code');
  if (!state || !code || !same(state, url.searchParams.get('state') || '')) return back('kj-login-error');
  const tokenResponse = await fetch(p.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    // 클라이언트 시크릿을 켜지 않은 앱은 빈 값을 보내지 않는다
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: p.clientId(env), ...(p.secret(env) ? { client_secret: p.secret(env) } : {}), redirect_uri: callbackUrl(env, name), code }),
  });
  const token = tokenResponse.ok ? await tokenResponse.json() : null;
  if (!token?.access_token) return back('kj-login-error');
  const meResponse = await fetch(p.me, { headers: { Authorization: `Bearer ${token.access_token}` } });
  const raw = p.profile(meResponse.ok ? await meResponse.json() : null);
  if (raw.id === undefined || raw.id === null || raw.id === '') return back('kj-login-error');
  const at = now();
  const uid = await userFor(env, name, String(raw.id), at);
  const shown = displayProfile(raw);
  const once = random(24);
  await env.DB.batch([
    // 닉네임은 로그인할 때마다 최신 값으로 바꿔 둔다(관리자 회원 목록)
    env.DB.prepare('UPDATE users SET name = ? WHERE uid = ?').bind(shown.name || null, uid),
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?').bind(at),
    env.DB.prepare('INSERT INTO login_codes (code, uid, expires_at, profile) VALUES (?, ?, ?, ?)').bind(once, uid, at + CODE_SECONDS, JSON.stringify({ provider: name, ...shown })),
  ]);
  return back(`kj-login=${once}`);
}

async function exchange(env, request) {
  const { code } = await body(request);
  if (typeof code !== 'string' || code.length > 64) return fail(env, request, 400, 'bad_code');
  const row = await env.DB.prepare('DELETE FROM login_codes WHERE code = ? RETURNING uid, expires_at, profile').bind(code).first();
  if (!row || row.expires_at < now()) return fail(env, request, 400, 'expired');
  let profile = {};
  try { profile = JSON.parse(row.profile || '{}'); } catch { /* 표시 정보 없이 로그인 */ }
  return json(env, request, { token: await signSession(env, row.uid), profile });
}

// 관리자 후보 목록: 집계에 기사마다 표를 준 회원 닉네임(최근순 10명)을 붙인다
export async function adminState(env, at = now()) {
  const data = await tally(env, at);
  const rows = await env.DB.prepare(
    `SELECT v.key AS key, u.name AS name FROM votes v JOIN users u ON u.uid = v.uid WHERE v.kind = 'story' ORDER BY v.created_at DESC`).all();
  const voters = new Map();
  for (const row of rows.results || []) {
    const list = voters.get(row.key) || [];
    if (list.length < 10) list.push(row.name || '이름 없음');
    voters.set(row.key, list);
  }
  for (const item of data.stories) item.voters = voters.get(item.key) || [];
  // 가입 24시간 안이거나 상한을 넘긴 표만 받은 기사도 관리자에게는 보인다(집계 0, raw에 전체 표 수)
  const raw = await env.DB.prepare(
    `SELECT v.key AS key, COUNT(*) AS raw, MIN(v.created_at) AS first_at, s.url AS url, s.title AS title FROM votes v LEFT JOIN stories s ON s.key = v.key
      WHERE v.kind = 'story' GROUP BY v.key`).all();
  const byKey = new Map(data.stories.map((item) => [item.key, item]));
  for (const row of raw.results || []) {
    const item = byKey.get(row.key);
    if (item) item.raw = row.raw;
    else data.stories.push({ key: row.key, count: 0, raw: row.raw, first_at: row.first_at, url: row.url || '', title: row.title || '', status: 'pending', tracker_id: '', voters: voters.get(row.key) || [] });
  }
  return data;
}

// 관리자 회원 목록: 가입 순서 최신부터, 회원마다 표를 준 기사(최근순)
export async function members(env) {
  const users = await env.DB.prepare(
    `SELECT u.uid AS uid, u.name AS name, u.created_at AS created_at, i.provider AS provider, COUNT(v.key) AS votes
       FROM users u LEFT JOIN identities i ON i.uid = u.uid LEFT JOIN votes v ON v.uid = u.uid
      GROUP BY u.uid ORDER BY u.created_at DESC LIMIT ?`).bind(MEMBER_MAX).all();
  const list = (users.results || []).map((row) => ({ uid: row.uid, name: row.name || '', provider: row.provider || '', created_at: row.created_at, count: row.votes, votes: [] }));
  const byUid = new Map(list.map((item) => [item.uid, item]));
  const votes = await env.DB.prepare(
    `SELECT v.uid AS uid, v.key AS key, v.kind AS kind, v.created_at AS created_at, v.capped AS capped, s.url AS url, s.title AS title
       FROM votes v LEFT JOIN stories s ON s.key = v.key ORDER BY v.created_at DESC`).all();
  for (const row of votes.results || []) {
    const member = byUid.get(row.uid);
    if (!member || member.votes.length >= MEMBER_VOTES) continue;
    member.votes.push({ key: row.key, kind: row.kind, created_at: row.created_at, capped: !!row.capped, url: row.url || '', title: row.title || '' });
  }
  return { members: list };
}

async function me(env, request, uid) {
  const rows = await env.DB.prepare('SELECT key, kind FROM votes WHERE uid = ?').bind(uid).all();
  return json(env, request, { uid, admin: isAdmin(env, uid), votes: (rows.results || []).map((r) => r.key) });
}

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname: path } = url;
  const method = request.method;
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, request) });
  if (method === 'GET' && path === '/') return json(env, request, { service: 'korea-jogan favorites', ok: true });
  const auth = path.match(/^\/auth\/([a-z]+)\/(start|callback)$/);
  if (method === 'GET' && auth) return auth[2] === 'start' ? loginStart(env, auth[1], url) : loginCallback(env, auth[1], request, url);
  if (method === 'GET' && path === '/auth/providers') return json(env, request, { providers: Object.keys(PROVIDERS).filter((name) => provider(env, name)) });
  if (method === 'POST' && path === '/auth/exchange') return exchange(env, request);
  if (method === 'GET' && path === '/tally') {
    const bearer = request.headers.get('Authorization') || '';
    if (!env.TALLY_TOKEN || !same(bearer, `Bearer ${env.TALLY_TOKEN}`)) return fail(env, request, 401, 'unauthorized');
    return json(env, request, await tally(env));
  }
  const uid = await signedIn(env, request);
  if (!uid) return fail(env, request, 401, 'login_required');
  if (method === 'GET' && path === '/me') return me(env, request, uid);
  if (method === 'DELETE' && path === '/me') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM votes WHERE uid = ?').bind(uid),
      env.DB.prepare('DELETE FROM login_codes WHERE uid = ?').bind(uid),
      env.DB.prepare('DELETE FROM identities WHERE uid = ?').bind(uid),
      env.DB.prepare('DELETE FROM users WHERE uid = ?').bind(uid),
    ]);
    return json(env, request, { ok: true });
  }
  if (method === 'POST' && path === '/votes') {
    const result = await addVote(env, uid, await body(request));
    return result.ok ? json(env, request, result) : fail(env, request, 400, result.error);
  }
  if (method === 'DELETE' && path.startsWith('/votes/')) {
    const key = decodeURIComponent(path.slice(7));
    if (!STORY_KEY.test(key) && !TRACKER_KEY.test(key)) return fail(env, request, 400, 'bad_key');
    await env.DB.prepare('DELETE FROM votes WHERE uid = ? AND key = ?').bind(uid, key).run();
    return json(env, request, { ok: true });
  }
  if (!path.startsWith('/admin/')) return fail(env, request, 404, 'not_found');
  if (!isAdmin(env, uid)) return fail(env, request, 403, 'admin_only');
  if (method === 'GET' && path === '/admin/state') return json(env, request, await adminState(env));
  if (method === 'GET' && path === '/admin/members') return json(env, request, await members(env));
  if (method === 'PUT' && path === '/admin/settings') {
    const data = await body(request);
    const threshold = Number(data.threshold);
    const windowDays = Number(data.window_days);
    const cap = Number(data.daily_cap);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100 || !WINDOWS.includes(windowDays) || !Number.isInteger(cap) || cap < 1 || cap > 100) {
      return fail(env, request, 400, 'bad_settings');
    }
    await env.DB.prepare('UPDATE settings SET threshold = ?, window_days = ?, daily_cap = ? WHERE id = 1').bind(threshold, windowDays, cap).run();
    return json(env, request, { ok: true, threshold, window_days: windowDays, daily_cap: cap });
  }
  if (method === 'POST' && path === '/admin/candidates') {
    const data = await body(request);
    const key = String(data.key || '');
    const trackerId = typeof data.tracker_id === 'string' ? data.tracker_id.trim() : '';
    if (!STORY_KEY.test(key) || !STATUSES.includes(data.status)) return fail(env, request, 400, 'bad_candidate');
    if (data.status === 'merged' && !/^[a-z0-9-]{1,60}$/.test(trackerId)) return fail(env, request, 400, 'tracker_required');
    if (data.status === 'pending') await env.DB.prepare('DELETE FROM candidates WHERE key = ?').bind(key).run();
    else await env.DB.prepare('INSERT INTO candidates (key, status, tracker_id, decided_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET status = excluded.status, tracker_id = excluded.tracker_id, decided_at = excluded.decided_at').bind(key, data.status, trackerId || null, now()).run();
    return json(env, request, { ok: true });
  }
  return fail(env, request, 404, 'not_found');
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      console.error(error);
      return fail(env, request, 500, 'server_error');
    }
  },
};

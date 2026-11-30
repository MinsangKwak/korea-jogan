'use strict';
// 오프라인 읽기(N6). 최근에 연 지면 몇 개와 화면 자원만 이 기기에 보관해 연결이 끊겨도 마지막 호를 읽게 한다
// 알림·백그라운드 동기화는 쓰지 않는다. 관리자·API·외부 주소는 손대지 않고 그대로 네트워크로 보낸다

const VERSION = 'kj-offline-v1';
const PAGES = VERSION + '-pages';
const ASSETS = VERSION + '-assets';
// 보관 개수 상한. 오래된 것부터 지운다
const PAGE_LIMIT = 6;
const ASSET_LIMIT = 60;
const OFFLINE_HTML = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>연결 끊김 | 대한민국 조간</title><body style="font:16px/1.7 system-ui,sans-serif;padding:24px;max-width:36rem;margin:auto"><h1>지금은 연결되어 있지 않습니다</h1><p>이 기기에 보관한 호가 없습니다. 연결되면 다시 열어 주세요.</p><p><a href="/">다시 시도</a></p></body></html>';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('kj-offline-') && !name.startsWith(VERSION)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function trim(name, limit) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - limit)).map((key) => cache.delete(key)));
}

function cacheable(url) {
  if (url.origin !== self.location.origin) return false;
  return !/^\/(admin|api)\//.test(url.pathname) && url.pathname !== '/sw.js';
}

// 지면·호 JSON·해시 없는 스크립트는 네트워크를 먼저 써서 새 호를 놓치지 않고, 실패할 때만 보관본을 낸다
async function networkFirst(request, name, limit, navigate) {
  const cache = await caches.open(name);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
      trim(name, limit);
    }
    return response;
  } catch {
    const kept = await cache.match(request, { ignoreSearch: navigate }) || (navigate ? await cache.match('/') : null);
    if (kept) return kept;
    return navigate ? new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }) : Response.error();
  }
}

// 배포 때 내용 해시를 붙인 /assets/ 묶음은 보관본을 먼저 내고 뒤에서 새로 받아 둔다
async function asset(request) {
  const cache = await caches.open(ASSETS);
  const kept = await cache.match(request);
  const fresh = fetch(request).then(async (response) => {
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
      trim(ASSETS, ASSET_LIMIT);
    }
    return response;
  }).catch(() => kept || Response.error());
  return kept || fresh;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!cacheable(url)) return;
  if (request.mode === 'navigate') event.respondWith(networkFirst(request, PAGES, PAGE_LIMIT, true));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request));
  else if (/^\/(src|data)\//.test(url.pathname)) event.respondWith(networkFirst(request, ASSETS, ASSET_LIMIT, false));
});

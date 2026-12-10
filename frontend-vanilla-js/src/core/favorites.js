'use strict';
// 독자 즐겨찾기: 기사 카드·기사 창·이슈 추적 띠의 별 단추, 로그인 창, 독자가 올린 후보 줄
// 즐겨찾기는 카카오로 로그인한 사람만 할 수 있다(2026-12-10 결정). 비로그인으로 누르면 로그인 창을 열고, 돌아오면 그 표를 올린다
// 숫자는 배포 때 만든 data/favorites.json(하루 1회)을 읽고, 이번에 누른 표만 화면에서 바로 더한다
// 로그인 제공자는 PROVIDERS에 한 줄씩 둔다. 구글을 붙일 때는 Worker 설정 뒤 여기에 'google'을 더한다
// API: backend-worker/src/worker.js (jogan-api.minsangkwak.com)
(function () {
  // 기사 키를 만들 SHA-256(crypto.subtle)은 https 지면에만 있다. 없으면 별 단추를 숨긴 채 아무것도 하지 않는다
  if (!window.crypto?.subtle) return;
  const API = 'https://jogan-api.minsangkwak.com';
  const TOKEN_KEY = 'kj-fav-token';
  const PROFILE_KEY = 'kj-fav-profile';
  const PENDING_KEY = 'kj-fav-pending';
  const PROVIDERS = [{ id: 'kakao', ko: '카카오 로그인', en: 'Log in with Kakao' }];
  const EN = () => document.documentElement.lang === 'en';
  const L = (ko, en) => (EN() ? en : ko);
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* 저장이 막혀도 화면은 계속 */ } }
  };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const metric = (name, label) => { if (typeof window.track === 'function') window.track(name, label); };
  // 이슈 제보 깃발. 방문자가 적은 동안은 표 숫자를 화면에 띄우지 않는다(SHOW_COUNTS)
  const FLAG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-1.6 4L16 12H5"/></svg>';
  const SHOW_COUNTS = false;
  const LOGO = { kakao: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#191919" d="M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7l-1 3.6c-.1.3.3.6.6.4l4.2-2.8c.5.1 1 .1 1.5.1 5.5 0 10-3.6 10-8S17.5 3 12 3z"/></svg>' };

  const readJSON = (key, fallback) => { try { return JSON.parse(store.get(key) || '') ?? fallback; } catch { return fallback; } };
  const session = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch { /* 막혀도 계속 */ } }
  };
  const state = {
    token: store.get(TOKEN_KEY) || '',
    profile: readJSON(PROFILE_KEY, {}),
    admin: false,
    mine: new Set(),
    delta: new Map(),
    counts: {},
    trackers: {},
    stories: [],
    threshold: 5,
    windowDays: 14,
    loaded: false
  };
  const loggedIn = () => !!state.token;

  // 기사 키: 원문 주소 SHA-256 앞 16자리(worker.js storyKey와 같은 규칙)
  const keyCache = new Map();
  async function storyKey(url) {
    if (keyCache.has(url)) return keyCache.get(url);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
    const key = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
    keyCache.set(url, key);
    return key;
  }

  async function api(method, path, body) {
    const response = await fetch(API + path, {
      method,
      headers: { ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000)
    });
    if (response.status === 401 && state.token) signOut(true);
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }

  const saved = (key) => loggedIn() && state.mine.has(key);
  const base = (key) => (key.startsWith('t:') ? state.trackers[key.slice(2)] : state.counts[key]) || 0;
  const shown = (key) => Math.max(0, base(key) + (state.delta.get(key) || 0));

  // 단추 하나를 지금 상태로 칠한다. 키 계산은 비동기라 처음 한 번만 기다린다
  async function paint(button) {
    let key = button.dataset.favKey;
    if (!key) {
      if (button.dataset.favTracker) key = 't:' + button.dataset.favTracker;
      else if (button.dataset.favUrl) key = await storyKey(button.dataset.favUrl);
      else return;
      button.dataset.favKey = key;
    }
    const on = saved(key);
    const n = shown(key);
    button.setAttribute('aria-pressed', String(on));
    const tracker = key.startsWith('t:');
    const what = tracker ? L('이 추적 따라보기', 'Follow this tracker') : L('이 기사를 이슈로 제보', 'Report this as an issue');
    button.setAttribute('aria-label', `${what}${SHOW_COUNTS ? ', ' + L(`${n}표`, `${n} votes`) : ''}${loggedIn() ? '' : L(' · 로그인 필요', ' · log-in required')}`);
    const text = tracker ? '' : on ? L('제보함', 'Reported') : L('이슈 제보', 'Report');
    button.innerHTML = '<span class="kms-fav__ring" aria-hidden="true"></span>' + FLAG + (text ? `<span class="kms-fav__txt">${text}</span>` : '') + (SHOW_COUNTS ? `<span>${n}</span>` : '');
  }
  const paintAll = (root = document) => Promise.all([...root.querySelectorAll('.kms-fav')].map(paint)).then(paintPanel);

  // 새로 그려진 카드(분야 거르기·지역 넘김)도 칠한다
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches('.kms-fav')) paint(node);
      else for (const button of node.querySelectorAll?.('.kms-fav:not([data-fav-key])') || []) paint(button);
    }
  }).observe(document.body, { childList: true, subtree: true });

  // 알림 띠
  let toastTimer = 0;
  function toast(text, withLogin) {
    let box = document.getElementById('favToast');
    if (!box) {
      box = document.createElement('div');
      box.id = 'favToast';
      box.className = 'kms-fav-toast';
      box.setAttribute('role', 'status');
      box.innerHTML = '<span></span><button type="button" class="kms-fav-toast__act"></button>';
      box.querySelector('button').addEventListener('click', () => { box.hidden = true; openLogin(); });
      document.body.append(box);
    }
    box.querySelector('span').textContent = text;
    const act = box.querySelector('button');
    act.textContent = L('카카오 로그인', 'Log in with Kakao');
    act.hidden = !withLogin;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 5000);
  }

  async function toggle(button) {
    const key = button.dataset.favKey;
    if (!key) return;
    const tracker = key.startsWith('t:');
    const item = tracker ? { key, kind: 'tracker' } : { key, kind: 'story', url: button.dataset.favUrl, title: button.dataset.favTitle || '' };
    if (!loggedIn()) {
      // 로그인하고 돌아오면 이 표를 바로 올린다(이 탭에서만 기억)
      session.set(PENDING_KEY, JSON.stringify(item));
      metric('favorite_login_prompt', tracker ? 'tracker' : 'story');
      return openLogin();
    }
    const on = state.mine.has(key);
    // 먼저 바꿔 보이고, 실패하면 되돌린다
    if (on) { state.mine.delete(key); state.delta.set(key, (state.delta.get(key) || 0) - 1); }
    else { state.mine.add(key); state.delta.set(key, (state.delta.get(key) || 0) + 1); }
    await paintAll();
    // 제보할 때만 깃발이 흔들리고 둥근 물결이 퍼진다
    if (!on) for (const same of document.querySelectorAll('.kms-fav')) {
      if (same.dataset.favKey !== key) continue;
      same.classList.remove('is-pop'); void same.offsetWidth; same.classList.add('is-pop');
      same.addEventListener('animationend', () => same.classList.remove('is-pop'), { once: true });
    }
    try {
      if (on) await api('DELETE', '/votes/' + encodeURIComponent(key));
      else {
        const result = await api('POST', '/votes', item);
        toast(result.capped
          ? L('오늘 제보 상한을 넘어 저장만 했어요. 내일부터 다시 셉니다.', 'Saved, but today’s report limit is reached. It will count from tomorrow.')
          : L('제보했어요. 여러 독자가 제보한 기사는 이슈 추적 후보가 됩니다.', 'Reported. Stories many readers report become issue tracker candidates.'));
      }
      metric(on ? 'favorite_remove' : 'favorite_vote', tracker ? 'tracker' : 'story');
    } catch {
      if (on) { state.mine.add(key); state.delta.set(key, (state.delta.get(key) || 0) + 1); }
      else { state.mine.delete(key); state.delta.set(key, (state.delta.get(key) || 0) - 1); }
      toast(L('제보를 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.', 'Could not save the report. Please try again.'));
      paintAll();
    }
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('.kms-fav');
    if (button) { event.preventDefault(); event.stopPropagation(); toggle(button); return; }
    if (event.target.closest('[data-fav-login]')) openLogin();
  }, true);

  // 기사 창 안의 즐겨찾기 구역: home.js가 기사를 열 때 kj:article을 알린다
  let current = null;
  function meter(key) {
    if (!SHOW_COUNTS) return '';
    const n = shown(key);
    const left = Math.max(0, state.threshold - n);
    const pct = Math.min(100, Math.round((n / Math.max(1, state.threshold)) * 100));
    return `<div class="kms-fav-meter"><div class="kms-fav-meter__bar"><i style="width:${pct}%"></i></div>`
      + `<p class="kms-fav-meter__txt"><span>${L('이슈 추적 후보까지', 'To issue tracker candidate')}</span><b>${left ? L(`${left}표 남음 (${n}/${state.threshold})`, `${left} to go (${n}/${state.threshold})`) : L(`후보 도달 (${n}/${state.threshold})`, `Reached (${n}/${state.threshold})`)}</b></p></div>`;
  }
  async function paintPanel() {
    const panel = document.getElementById('artFav');
    if (!panel || !current) return;
    const key = await storyKey(current.url);
    const mine = loggedIn() && state.mine.has(key);
    panel.hidden = false;
    panel.innerHTML = `<div class="kms-fav-panel__row"><button type="button" class="kms-fav kms-fav--lg" data-fav-url="${esc(current.url)}" data-fav-title="${esc(current.title)}"></button>`
      + (loggedIn()
        ? (mine ? `<span class="kms-tag kms-fav-tag--ok">${L('내 제보 반영됨', 'Your report counted')}</span>` : '')
        : `<button type="button" class="kms-btn kms-btn--sm" data-fav-login>${L('로그인하고 이슈 제보', 'Log in to report')}</button>`)
      + `</div>${meter(key)}<p class="kms-fav-panel__note">${loggedIn()
        ? L('제보는 하루 한 번 모아 이슈 추적 후보를 정합니다.', 'Reports are gathered once a day to pick issue tracker candidates.') + ` <button type="button" class="kms-fav-link" data-fav-login>${esc(state.profile.name || L('로그인 정보', 'Account'))}</button>`
        : L('이슈 제보는 카카오로 로그인한 분만 할 수 있습니다. 한 사람이 기사마다 한 번, 여러 독자가 제보한 기사는 이슈 추적 후보가 됩니다.', 'Reporting needs a Kakao log-in. One report per person per story; stories many readers report become issue tracker candidates.')}</p>`;
    const button = panel.querySelector('.kms-fav');
    button.dataset.favKey = key;
    paint(button);
  }
  document.addEventListener('kj:article', (event) => {
    const url = event.detail?.url;
    current = typeof url === 'string' && /^https?:\/\//.test(url) ? { url, title: String(event.detail.title || '') } : null;
    const panel = document.getElementById('artFav');
    if (panel && !current) panel.hidden = true;
    paintPanel();
  });

  // 로그인 창
  function dialog() {
    let box = document.getElementById('favDlg');
    if (box) return box;
    box = document.createElement('dialog');
    box.id = 'favDlg';
    box.className = 'kms-dialog kms-fav-login';
    box.setAttribute('aria-labelledby', 'favDlgTitle');
    document.body.append(box);
    box.addEventListener('click', (event) => {
      if (event.target === box || event.target.closest('[data-fav-close]')) box.close();
      const start = event.target.closest('[data-fav-start]');
      if (start && PROVIDERS.some((p) => p.id === start.dataset.favStart)) {
        const next = location.pathname.replace(/[^\w\-./]/g, '') || '/';
        metric('favorite_login_start', start.dataset.favStart);
        location.href = `${API}/auth/${start.dataset.favStart}/start?next=${encodeURIComponent(next)}`;
      }
      if (event.target.closest('[data-fav-logout]')) { signOut(); box.close(); toast(L('로그아웃했어요.', 'Logged out.')); }
      const wipe = event.target.closest('[data-fav-delete]');
      if (wipe) {
        // 두 번 눌러야 지운다
        if (wipe.dataset.armed !== '1') { wipe.dataset.armed = '1'; wipe.textContent = L('한 번 더 누르면 지웁니다', 'Press again to delete'); return; }
        api('DELETE', '/me').then(() => { signOut(); box.close(); toast(L('로그인 정보와 표를 모두 지웠어요.', 'Your account and votes were deleted.')); })
          .catch(() => toast(L('지우지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'Could not delete. Please try again.')));
      }
    });
    return box;
  }
  // 로그인한 사람 표시: 사진을 동의했으면 사진, 아니면 이름 첫 글자
  function avatar() {
    const name = state.profile.name || '';
    const letter = esc(Array.from(name)[0] || '?');
    const image = /^https:\/\//.test(state.profile.image || '') ? state.profile.image : '';
    return `<span class="kms-fav-avatar" aria-hidden="true">${image ? `<img src="${esc(image)}" alt="" width="40" height="40" referrerpolicy="no-referrer" data-letter="${letter}">` : letter}</span>`;
  }
  function openLogin() {
    const box = dialog();
    const close = `<button class="kms-icon-btn" type="button" data-fav-close aria-label="${L('닫기', 'Close')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
    const providerName = (id) => (id === 'kakao' ? L('카카오', 'Kakao') : id === 'google' ? 'Google' : id);
    box.innerHTML = loggedIn()
      ? `<div class="kms-fav-login__top"><span class="kms-tag">${L('로그인됨', 'Logged in')}</span>${close}</div><div class="kms-fav-login__body">`
        + `<div class="kms-fav-who">${avatar()}<div><h2 id="favDlgTitle">${esc(state.profile.name || L('이름 없음', 'No name'))}</h2>`
        + `<p>${L(`${providerName(state.profile.provider || 'kakao')} 계정으로 로그인됨 · 내 표 ${state.mine.size}개`, `Logged in with ${providerName(state.profile.provider || 'kakao')} · ${state.mine.size} votes`)}</p></div></div>`
        + `<p>${L('표는 한 사람이 기사마다 한 번만 셉니다. 닉네임과 즐겨찾기 기록은 운영 관리에만 쓰고 공개하지 않으며, 사진은 저장하지 않습니다.', 'Each person counts once per story. Your nickname and votes are used only to run the site and never published. Your photo is not stored.')}</p>`
        + `<button class="kms-btn kms-btn--outline" type="button" data-fav-logout>${L('로그아웃', 'Log out')}</button>`
        + `<button class="kms-btn kms-btn--outline kms-fav-danger" type="button" data-fav-delete>${L('로그인 정보·표 모두 지우기', 'Delete account and votes')}</button>`
        + `<p class="kms-fav-login__fine"><a href="/about/privacy/">${L('개인정보 처리방침', 'Privacy policy')}</a></p></div>`
      : `<div class="kms-fav-login__top"><span class="kms-tag">${L('로그인', 'Log in')}</span>${close}</div><div class="kms-fav-login__body">`
        + `<h2 id="favDlgTitle">${L('로그인하고 즐겨찾기하세요', 'Log in to save favorites')}</h2>`
        + `<p>${L('즐겨찾기는 로그인한 분만 할 수 있습니다. 즐겨찾기가 기준 수에 닿은 기사는 관리자 확인을 거쳐 이슈 추적에 올라갑니다.', 'Favorites need a log-in. Stories that reach the vote threshold go to issue tracking after an editor reviews them.')}</p>`
        + `<ul><li>${L('저장하는 정보: 계정을 구분하는 내부 번호, 닉네임, 내가 준 표', 'Stored: an internal account number, your nickname and your votes')}</li><li>${L('누가 어떤 기사에 표를 줬는지는 운영자만 보고 공개하지 않습니다. 사진은 저장하지 않습니다', 'Only the site operator sees who voted for what. Your photo is not stored')}</li></ul>`
        + `<div class="kms-fav-providers">${PROVIDERS.map((p) => `<button class="kms-fav-provider kms-fav-provider--${p.id}" type="button" data-fav-start="${p.id}">${LOGO[p.id] || ''}${L(p.ko, p.en)}</button>`).join('')}</div>`
        + `<p class="kms-fav-login__fine">${L('로그인하면 <a href="/about/privacy/">개인정보 처리방침</a>에 동의하는 것으로 봅니다. 언제든 이 창에서 로그인 정보와 표를 지울 수 있습니다.', 'By logging in you agree to the <a href="/about/privacy/">privacy policy</a>. You can delete your account and votes here at any time.')}</p>`
        + `<button class="kms-fav-link" type="button" data-fav-close>${L('다음에 할게요', 'Not now')}</button></div>`;
    for (const img of box.querySelectorAll('.kms-fav-avatar img')) img.addEventListener('error', () => { img.parentElement.textContent = img.dataset.letter; }, { once: true });
    if (!box.open) box.showModal();
    box.querySelector('[data-fav-start], [data-fav-logout]')?.focus();
  }

  function signOut(quiet) {
    state.token = '';
    state.profile = {};
    state.admin = false;
    state.mine.clear();
    state.delta.clear();
    store.set(TOKEN_KEY, null);
    store.set(PROFILE_KEY, null);
    if (!quiet) paintAll();
  }

  async function loadMine() {
    if (!state.token) return;
    try {
      const me = await api('GET', '/me');
      state.mine = new Set(Array.isArray(me.votes) ? me.votes : []);
      state.admin = !!me.admin;
    } catch { /* 연결이 안 되면 기기 상태로 둔다 */ }
  }

  // 로그인에서 돌아오면 주소의 1회용 코드를 토큰으로 바꾸고, 로그인 전에 누른 별 하나를 표로 올린다
  async function finishLogin() {
    const hash = location.hash;
    if (!/^#kj-login/.test(hash)) return;
    history.replaceState(null, '', location.pathname + location.search);
    const pending = (() => { try { return JSON.parse(session.get(PENDING_KEY) || 'null'); } catch { return null; } })();
    session.set(PENDING_KEY, null);
    if (hash === '#kj-login-cancel') return toast(L('로그인을 취소했어요.', 'Login cancelled.'));
    const code = hash.startsWith('#kj-login=') ? hash.slice(10) : '';
    if (!code) return toast(L('로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'Login failed. Please try again.'));
    try {
      const { token, profile } = await api('POST', '/auth/exchange', { code });
      state.token = token;
      state.profile = profile && typeof profile === 'object' ? { provider: String(profile.provider || ''), name: String(profile.name || ''), image: String(profile.image || '') } : {};
      store.set(TOKEN_KEY, token);
      store.set(PROFILE_KEY, JSON.stringify(state.profile));
      metric('favorite_login_done', state.profile.provider || 'kakao');
      if (pending && typeof pending.key === 'string') {
        await api('POST', '/votes', pending);
        state.delta.set(pending.key, (state.delta.get(pending.key) || 0) + 1);
        toast(L('로그인하고 누르신 즐겨찾기를 표로 올렸어요.', 'Logged in and added your vote.'));
      } else toast(L('로그인했어요. 이제 별을 누르면 이슈 추적 표로 셉니다.', 'Logged in. Stars now count as votes.'));
    } catch {
      toast(L('로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'Login failed. Please try again.'));
    }
  }

  // 이슈 추적 띠: 추적 카드마다 따라보기 별, 아래에 독자가 올린 후보 줄
  function decorateTrackers() {
    for (const link of document.querySelectorAll('#themes > li > a[href^="/topics/"]')) {
      const li = link.parentElement;
      const id = (link.getAttribute('href').match(/^\/topics\/([a-z0-9-]+)\/?$/) || [])[1];
      if (!id || li.querySelector('.kms-fav')) continue;
      li.classList.add('kms-fav-host');
      li.insertAdjacentHTML('beforeend', `<button type="button" class="kms-fav kms-fav--corner" data-fav-tracker="${esc(id)}"></button>`);
    }
    const band = document.getElementById('issues');
    if (!band) return;
    const half = Math.ceil(state.threshold / 2);
    const list = state.stories.filter((s) => s.title && s.url && (s.status === 'approved' || (s.status === 'pending' && s.count >= half))).slice(0, 8);
    let box = document.getElementById('favCands');
    if (!list.length) { if (box) box.hidden = true; return; }
    if (!box) {
      box = document.createElement('div');
      box.id = 'favCands';
      box.className = 'kms-fav-cands';
      band.append(box);
    }
    box.hidden = false;
    box.innerHTML = `<div class="kms-fav-cands__head"><h3>${L('독자가 올린 후보', 'Reader-picked candidates')}</h3><span>${L(`최근 ${state.windowDays}일 로그인 표 기준 · 하루 한 번 집계`, `Logged-in votes, last ${state.windowDays} days · counted daily`)}</span></div>`
      + '<ul class="band__row kms-fav-cands__row">' + list.map((s) => {
        const reached = s.status === 'approved' ? L('추적 준비 중', 'Tracker coming') : s.count >= state.threshold ? L('승인 대기', 'Awaiting review') : L('모으는 중', 'Collecting');
        return `<li class="kms-fav-host"><span class="kms-tag${s.count >= state.threshold || s.status === 'approved' ? ' kms-fav-tag--warn' : ''}">${reached}</span>`
          + `<a class="kms-fav-cands__title" href="${esc(window.safeSourceHref ? window.safeSourceHref(s.url) : s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`
          + `${meter(s.key)}<button type="button" class="kms-fav kms-fav--corner" data-fav-key="${esc(s.key)}" data-fav-url="${esc(s.url)}" data-fav-title="${esc(s.title)}"></button></li>`;
      }).join('') + '</ul>';
  }

  async function loadCounts() {
    try {
      const response = await fetch('/data/favorites.json', { cache: 'no-cache' });
      if (!response.ok) return;
      const data = await response.json();
      if (Number.isInteger(data.threshold) && data.threshold > 0) state.threshold = data.threshold;
      if (Number.isInteger(data.window_days)) state.windowDays = data.window_days;
      state.counts = data.counts && typeof data.counts === 'object' ? data.counts : {};
      state.trackers = data.trackers && typeof data.trackers === 'object' ? data.trackers : {};
      state.stories = Array.isArray(data.candidates) ? data.candidates.filter((s) => s && /^[0-9a-f]{16}$/.test(s.key) && Number.isInteger(s.count)) : [];
      for (const s of state.stories) if (!(s.key in state.counts)) state.counts[s.key] = s.count;
    } catch { /* 파일이 없으면 숫자 없이 동작 */ }
  }

  async function start() {
    await Promise.all([loadCounts(), finishLogin()]);
    await loadMine();
    decorateTrackers();
    await paintAll();
  }
  const ready = new Promise((resolve) => {
    const run = () => start().finally(resolve);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  });
  // 관리자 화면(admin/favorites.js)이 같은 로그인을 쓰도록 연다
  window.KJFavorites = { api, openLogin, ready, loggedIn, admin: () => state.admin };
})();

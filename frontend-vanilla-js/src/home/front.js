'use strict';
// 첫 화면과 호별 지면의 조작: 분야 거르기·펼치기·지역·기사 창·찾기. 본문은 발행 때 HTML로 구워져 있다(build_front.py)
// config.js(D·SECTIONS)와 metrics.js 다음에 읽는다. 호 JSON은 처음 필요할 때 한 번만 읽는다
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* 저장이 막혀도 화면은 계속 */ } }
  };
  const EN = document.documentElement.lang === 'en';
  const L = (ko, en) => (EN ? en : ko);
  let WORDS = {};
  const tr = (value) => (EN && value && Object.hasOwn(WORDS, value) ? WORDS[value] : value ?? '');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const shortDate = (iso) => {
    const [, m, d] = String(iso || '').split('-').map(Number);
    if (!m) return '';
    return EN ? `${MONTHS[m - 1]} ${d}` : `${m}.${d}`;
  };
  const sentences = (text) => String(text || '').match(/.+?[.!?]["”’)]*(?:\s+|$)|.+$/g) || [String(text || '')];

  // 깨진 원문 사진은 분야 삽화로 한 번만 바꾸고, 삽화도 실패하면 지운다
  const fallback = (img) => {
    const art = img.dataset.fallback;
    if (!art) { img.remove(); return; }
    delete img.dataset.fallback;
    img.classList.add('pic--art');
    img.src = art;
  };
  document.addEventListener('error', (event) => {
    if (!event.target.classList?.contains('pic')) return;
    // 기사 창은 삽화를 두지 않고 사진 칸을 접는다
    const art = event.target.closest('#artArt');
    if (art) art.hidden = true;
    else fallback(event.target);
  }, true);
  // 스크립트보다 먼저 깨진 사진은 오류 알림이 지나갔다. 지연 사진은 아직 안 받은 것과 구분되지 않아 같은 주소를 다시 넣어 알림을 받는다
  for (const img of document.querySelectorAll('.pic[data-fallback]')) {
    if (!img.complete || img.naturalWidth) continue;
    if (img.loading === 'lazy') img.src = img.getAttribute('src');
    else fallback(img);
  }

  // 영어 번역본의 글을 한국어 호 위에 덧씌운다. 번역이 없는 칸은 한국어 그대로 남는다
  function localize(issue, en) {
    const d = structuredClone(issue);
    if (!en) return d;
    const text = (value) => (typeof value === 'string' && value.trim() ? value : null);
    const put = (target, source, keys) => { for (const key of keys) if (target && source && text(source[key])) target[key] = source[key]; };
    d.lead = d.lead || {};
    put(d.lead, en.lead, ['kicker', 'headline', 'standfirst']);
    const byUrl = en.articles || {};
    for (const list of [d.it?.items, d.national?.items, d.regions?.items]) for (const a of list || []) {
      const t = byUrl[a.url];
      if (!t) continue;
      put(a, t, ['title', 'summary']);
      if (Array.isArray(t.figures) && t.figures.length) a.figures = t.figures;
    }
    if (d.regions?.summary) for (const [name, value] of Object.entries(en.regions?.summary || {})) if (text(value) && Object.hasOwn(d.regions.summary, name)) d.regions.summary[name] = value;
    return d;
  }

  const parse = (id) => { const box = $(id); return box ? JSON.parse(box.textContent) : null; };
  let loading = null;
  let ALL = [];
  let LEAD = null;
  // 번호는 build_front.py와 같은 순서(IT → 종합 → 지역)다
  function prepare(d) {
    ALL = [];
    const national = d.national?.items || [];
    const it = d.it?.items?.length ? d.it.items : national.filter((a) => a.cat === '과학·IT');
    for (const [group, items] of [['it', it], ['national', national], ['region', d.regions?.items || []]]) {
      for (const a of items) ALL.push({ ...a, group, n: ALL.length });
    }
    const lead = d.lead || {};
    const source = lead.url ? [...(d.themes || []).flatMap((t) => t.articles || []), ...ALL].find((a) => a.url === lead.url) : null;
    const url = source ? safeSourceHref(source.url) : '';
    LEAD = {
      n: -1, group: 'lead', cat: lead.kicker || '', title: lead.headline || d.headline,
      summary: String(lead.standfirst || '').split('\n').join(' '),
      outlet: url ? source.outlet : '', date: url ? source.date : '', url: url ? source.url : ''
    };
    return d;
  }
  // 이 지면이 보여 주는 호. 호별 지면은 kj-date, 첫 화면은 최신 호다
  const editionDate = () => document.querySelector('meta[name="kj-date"]')?.content || parse('issue-index')?.latest || '';
  // 호 JSON은 HTML에 싣지 않고 처음 필요할 때 받는다. 본문이 이미 구워져 있어 읽기에는 필요 없다
  const load = () => {
    loading = loading || (async () => {
      // 비어 있는 지면(개발용 원본)은 날짜를 발행 목록에서 받는다
      const date = editionDate() || (await (await fetch('/data/issues/index.json', { cache: 'no-cache' })).json()).latest;
      const response = await fetch(`/data/issues/${date}.json`, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`issue ${response.status}`);
      let issue = await response.json();
      if (EN) {
        const [english, words] = await Promise.all([
          fetch(`/data/issues/en/${issue.date}.json`, { cache: 'no-cache' }).then((r) => r.json()).catch(() => null),
          fetch('/src/core/i18n-en.json').then((r) => r.json()).then((data) => data.text || {}).catch(() => ({}))
        ]);
        WORDS = words;
        issue = localize(issue, english && english.date === issue.date ? english : null);
      }
      return prepare(issue);
    })().catch((error) => {
      // 실패한 요청을 남겨 두면 다시 시도할 수 없다
      loading = null;
      throw error;
    });
    return loading;
  };

  // 분야 거르기와 펼치기
  for (const box of document.querySelectorAll('[data-tabs]')) {
    const list = $(box.dataset.tabs);
    // 고른 분야의 결과 수를 화면낭독기에 알린다
    const status = document.createElement('p');
    status.className = 'sr-only';
    status.setAttribute('role', 'status');
    box.after(status);
    box.addEventListener('click', (event) => {
      const button = event.target.closest('.tab');
      if (!button) return;
      for (const other of box.querySelectorAll('.tab')) other.setAttribute('aria-pressed', String(other === button));
      const cat = button.dataset.cat;
      list.classList.toggle('is-filtered', !!cat);
      for (const li of list.children) li.hidden = !!cat && li.dataset.cat !== cat;
      const expand = document.querySelector(`[data-expand="${list.id}"]`);
      if (expand) expand.hidden = !!cat || list.classList.contains('is-open');
      const count = [...list.children].filter((li) => !li.hidden).length;
      status.textContent = L(`${cat ? button.textContent : '전체'} ${count}건`, `${cat ? button.textContent : 'All'}: ${count}`);
      track(`chip_${list.id === 'itCards' ? 'it' : 'national'}`, cat || '전체');
    });
  }
  for (const button of document.querySelectorAll('[data-expand]')) {
    button.addEventListener('click', () => {
      const open = $(button.dataset.expand).classList.toggle('is-open');
      button.setAttribute('aria-expanded', String(open));
      button.hidden = open;
      if (open) $(button.dataset.expand).querySelector('.more button')?.focus({ preventScroll: true });
    });
  }

  // 지역: 전국은 시도 세 곳의 첫 기사, 시도를 고르면 그 시도 기사와 요약
  const regions = $('regions');
  if (regions) {
    let region = '';
    const pick = (name) => {
      let count = 0;
      for (const li of $('regTrack').children) {
        li.hidden = name ? li.dataset.region !== name : !li.hasAttribute('data-default');
        count += li.hidden ? 0 : 1;
      }
      region = name;
      history.replaceState({ ...history.state, region: name }, '');
      $('regNone').hidden = !name || count > 0;
      for (const tab of regions.querySelectorAll('.tabs .tab')) tab.setAttribute('aria-pressed', String(tab.dataset.region === name));
      $('regSelect').value = name;
      for (const area of regions.querySelectorAll('.kmap__area')) area.classList.toggle('is-on', area.dataset.region === name);
      const lead = $('regLead');
      lead.hidden = true;
      // 늦게 온 응답이 방금 고른 지역을 덮지 않게 한다
      if (name) load().then((d) => { if (region !== name) return; lead.textContent = d.regions?.summary?.[name] || ''; lead.hidden = !lead.textContent; });
      track('region_pick', name || '전국');
    };
    const kept = history.state?.region;
    if (kept && [...$('regSelect').options].some((o) => o.value === kept)) pick(kept);
    $('regNone').querySelector('button').addEventListener('click', () => { pick(''); regions.querySelector('.tabs .tab').focus(); });
    regions.querySelector('.tabs').addEventListener('click', (event) => { const tab = event.target.closest('.tab'); if (tab) pick(tab.dataset.region); });
    $('regSelect').addEventListener('change', () => pick($('regSelect').value));
    // 지도는 펼칠 때만 받는다. 넓은 화면은 구역이 가까워지면 바로 펼쳐 둔다
    const map = $('regMap');
    const mark = () => { for (const area of map.querySelectorAll('.kmap__area')) area.classList.toggle('is-on', area.dataset.region === region); };
    map.addEventListener('toggle', async () => {
      const box = map.querySelector('div');
      if (!map.open || box.firstChild) return;
      // 지도를 못 받아도 선택 상자로 같은 지역을 고를 수 있다
      try {
        const response = await fetch('/assets/images/korea-map.svg');
        if (!response.ok) return;
        box.innerHTML = await response.text();
      } catch { return; }
      mark();
    });
    map.addEventListener('click', (event) => {
      const area = event.target.closest('.kmap__area');
      // 고른 지역을 다시 누르면 전국으로 돌아간다
      if (area && [...$('regSelect').options].some((o) => o.value === area.dataset.region)) pick(area.dataset.region === region ? '' : area.dataset.region);
    });
    const wide = matchMedia('(min-width: 1000px)');
    const showMap = () => {
      if (!wide.matches) return;
      const watcher = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        watcher.disconnect();
        map.open = true;
      }, { rootMargin: '400px' });
      watcher.observe(regions);
    };
    map.querySelector('summary').addEventListener('click', (event) => { if (wide.matches) event.preventDefault(); });
    wide.addEventListener('change', showMap);
    showMap();
  }

  // 창 열고 닫기
  const lockPage = () => document.documentElement.classList.toggle('dlg-open', !!document.querySelector('dialog[open]'));
  const openDlg = (d) => { if (!d.open) d.showModal(); lockPage(); };
  const dialog = $('artDlg');
  const searchDialog = $('searchDlg');
  for (const d of [dialog, searchDialog]) d.addEventListener('close', lockPage);

  // 기사 창
  const read = new Set((() => { try { return JSON.parse(store.get('yz-read') || '[]'); } catch { return []; } })());
  let current = null;
  let opener = null;
  const markRead = () => {
    for (const button of document.querySelectorAll('main .open[data-n]')) {
      // 원문 주소가 있는 카드는 링크라 호 JSON 없이도 읽음을 표시한다
      if (read.has(button.getAttribute('href'))) button.closest('li')?.classList.add('is-read');
    }
  };
  // 이전·다음은 처음 누른 목록 안에서만 움직인다. 거르기·접힘으로 안 보이는 카드는 뺀다
  let nav = [];
  let request = 0;
  const numbersIn = (box) => [...box.querySelectorAll('.open[data-n]')].map((el) => Number(el.dataset.n));
  function listOf(from, n) {
    const list = from.closest('#itCards, #natCards, #regTrack');
    if (list) {
      const open = list.matches('.is-open, .is-filtered');
      return [...list.children].filter((li) => !li.hidden && (open || !li.classList.contains('more'))).flatMap(numbersIn);
    }
    const box = from.closest('#briefs, #results');
    if (box) return [...box.querySelectorAll('[data-n]')].map((el) => Number(el.dataset.n));
    return [n];
  }
  // 「이름 숫자단위」 꼴의 짧은 값만 숫자 칸으로 나눈다. 문장은 목록 그대로 둔다
  const FIGURE = /^([^\d(),·]{2,16}?) (\d[\d,.]*(?:만|억|조)?\d*(?:건|명|곳|%|원|달러|석|편|개|㎞))$/;
  function paintFigures(figures) {
    const box = $('artFigs');
    const cells = figures.map((f) => String(f).match(FIGURE));
    const split = cells.length > 1 && cells.every(Boolean);
    box.classList.toggle('is-cells', split);
    box.innerHTML = split
      ? cells.map((m) => `<li><small>${esc(m[1])}</small> <b>${esc(m[2])}</b></li>`).join('')
      : figures.map((f) => `<li>${esc(f)}</li>`).join('');
    box.hidden = !figures.length;
  }
  // 같은 기사 번호를 단 사진을 쓴다. 분야 삽화뿐이면 사진 칸을 접는다
  function paintPhoto(n) {
    const box = $('artArt');
    box.textContent = '';
    const shown = document.querySelector(`main .pic[data-pic="${n}"]:not(.pic--art)`);
    box.hidden = !shown;
    if (!shown) return;
    const img = shown.cloneNode();
    for (const name of ['loading', 'fetchpriority', 'data-fallback', 'data-pic']) img.removeAttribute(name);
    // 세로에 가깝거나 정사각형인 사진(인물·도표)은 자르지 않는다
    const fit = () => img.classList.toggle('pic--whole', img.naturalWidth < img.naturalHeight * 1.2);
    img.addEventListener('load', fit);
    box.append(img);
  }
  const paragraph = (text) => { const p = document.createElement('p'); p.textContent = text.trim(); return p; };
  async function openArticle(n, from) {
    const mine = ++request;
    if (from) { opener = from; nav = listOf(from, n); }
    try {
      await load();
    } catch {
      // 기사 창을 못 채우면 원문으로 보낸다
      if (mine === request && from?.href) location.assign(from.href);
      return;
    }
    if (mine !== request) return;
    const a = n === -1 ? LEAD : ALL[n];
    if (!a) return;
    current = a;
    paintPhoto(n);
    $('artLink').hidden = true;
    $('artLink').removeAttribute('href');
    $('artCat').textContent = a.region ? `${tr(a.region)} · ${tr(a.cat)}` : tr(a.cat);
    $('artTitle').textContent = a.title;
    $('artMeta').textContent = a.outlet ? L(`${a.outlet} · ${shortDate(a.date)} 보도 · 자동 요약`, `${tr(a.outlet)} · reported ${shortDate(a.date)} · machine summary`) : '';
    // 첫 문장과 이어지는 두 문장은 사진 옆에, 나머지는 세 문장씩 아래에 둔다
    const parts = sentences(a.summary);
    $('artLead').replaceChildren(...[parts[0], parts.slice(1, 3).join('')].filter(Boolean).map(paragraph));
    const rest = [];
    for (let i = 3; i < parts.length; i += 3) rest.push(paragraph(parts.slice(i, i + 3).join('')));
    $('artText').replaceChildren(...rest);
    paintFigures(a.figures || []);
    const href = safeSourceHref(a.url);
    $('artLink').hidden = !href;
    if (href) $('artLink').href = href;
    $('artLink').setAttribute('aria-label', L(`${a.outlet} 원문 보기 (새 창)`, `Read the source at ${tr(a.outlet)} (new window)`));
    const i = nav.indexOf(n);
    $('artPrev').disabled = i <= 0;
    $('artNext').disabled = i < 0 || i >= nav.length - 1;
    // 추적 요청 구역(favorites.js)에 지금 기사를 알린다
    document.dispatchEvent(new CustomEvent('kj:article', { detail: { url: href ? a.url : '', title: a.title } }));
    openDlg(dialog);
    dialog.querySelector('.article__main').scrollTop = 0;
    $('artTitle').focus({ preventScroll: true });
    if (a.url) { read.add(a.url); store.set('yz-read', JSON.stringify([...read].slice(-300))); markRead(); }
    track('article_open', a.group);
  }
  const step = (delta) => {
    const i = nav.indexOf(current?.n);
    const next = i < 0 ? undefined : nav[i + delta];
    if (next !== undefined) openArticle(next);
  };
  // 처음 누른 단추가 사라졌으면 그 구역의 눌린 탭으로 돌아간다
  const restoreFocus = () => {
    const back = opener?.isConnected && opener.getClientRects().length ? opener : opener?.closest('.sec')?.querySelector('.tab[aria-pressed="true"]');
    back?.focus({ preventScroll: true });
  };
  $('artPrev').addEventListener('click', () => step(-1));
  $('artNext').addEventListener('click', () => step(1));
  $('artClose').addEventListener('click', () => dialog.close());
  $('artLink').addEventListener('click', () => track('source_open', current?.group));
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { request += 1; restoreFocus(); });
  dialog.addEventListener('keydown', (event) => {
    if (event.target.closest('a, button') && event.key.startsWith('Arrow')) return;
    if (event.key === 'j' || event.key === 'ArrowRight') step(1);
    if (event.key === 'k' || event.key === 'ArrowLeft') step(-1);
  });
  $('main').addEventListener('click', (event) => {
    if (event.target.closest('[data-source]')) track('source_open', 'lead');
    const button = event.target.closest('.open[data-n], .btn[data-n]');
    // 새 탭으로 열려는 누르기는 원문 링크에 맡긴다
    if (!button || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    openArticle(Number(button.dataset.n), button);
  });

  // 누르기 직전에 받기 시작해 창이 뜨는 시간을 줄인다
  const warm = () => { load().catch(() => {}); };
  for (const type of ['pointerdown', 'focusin']) $('main').addEventListener(type, (event) => { if (event.target.closest('.open[data-n], .btn[data-n]')) warm(); }, { passive: true });

  // 찾기 창
  const searchBtn = $('searchBtn');
  const q = $('q');
  function search() {
    // 기사를 받기 전에 친 글자는 받은 뒤 한 번에 찾는다
    if (!ready) return;
    const term = q.value.trim().toLowerCase();
    $('searchPop').hidden = !!term;
    if (!term) { $('results').innerHTML = ''; $('searchStatus').textContent = L(`이 호의 기사 ${ALL.length}건에서 찾습니다.`, `Searching ${ALL.length} stories in this issue.`); return; }
    const all = ALL.filter((a) => `${a.title} ${a.summary} ${a.outlet} ${a.cat} ${a.region || ''} ${tr(a.outlet)} ${tr(a.cat)} ${tr(a.region)}`.toLowerCase().includes(term));
    const hit = all.slice(0, 30);
    const word = q.value.trim().slice(0, 30);
    const shown = all.length > hit.length ? L(` · 앞 ${hit.length}건 표시`, ` · showing ${hit.length}`) : '';
    $('searchStatus').textContent = all.length ? L(`‘${word}’ · 이 호 ${ALL.length}건 중 ${all.length}건 찾음${shown}`, `“${word}” · ${all.length} of ${ALL.length} stories${shown}`)
      : L(`‘${word}’ · 맞는 기사가 없습니다. 이 호 안에서 다른 말로 찾아 보세요.`, `No stories match “${word}” in this issue. Try other words.`);
    $('results').innerHTML = hit.map((a) => `<li><button type="button" class="kms-search__option" data-n="${a.n}"><b>${esc(a.title)}</b><small>${esc(a.region ? `${tr(a.region)} · ` : '')}${esc(tr(a.cat))} · ${esc(tr(a.outlet))}</small></button></li>`).join('');
  }
  let ready = false;
  async function fillSearch() {
    ready = false;
    $('results').innerHTML = '';
    $('searchPop').hidden = true;
    $('searchStatus').textContent = L('기사를 불러오고 있습니다.', 'Loading stories.');
    try {
      await load();
    } catch {
      $('searchStatus').textContent = L('기사를 불러오지 못했습니다. ', 'Could not load the stories. ');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn--line';
      retry.textContent = L('다시 시도', 'Try again');
      retry.addEventListener('click', () => { q.focus(); fillSearch(); });
      $('searchStatus').append(retry);
      return;
    }
    ready = true;
    $('searchThemes').innerHTML = [...document.querySelectorAll('#themes > li > a')].map((link) =>
      `<li><a href="${esc(link.getAttribute('href'))}">${esc(link.querySelector('b')?.textContent)}<span>${esc(link.querySelector('.state')?.textContent || '')}</span></a></li>`).join('');
    $('searchThemes').hidden = $('searchThTitle').hidden = !$('searchThemes').children.length;
    const cats = [...new Set(ALL.map((a) => tr(a.cat)).filter(Boolean))].slice(0, 10);
    $('searchChips').innerHTML = cats.map((c) => `<li><button type="button" class="chip">${esc(c)}</button></li>`).join('');
    search();
  }
  async function openSearch() {
    if (searchDialog.open) return;
    if (dialog.open) dialog.close();
    openDlg(searchDialog);
    q.select();
    track('search_open');
    await fillSearch();
  }
  searchBtn?.addEventListener('click', openSearch);
  $('searchClose').addEventListener('click', () => searchDialog.close());
  searchDialog.addEventListener('close', () => searchBtn?.focus({ preventScroll: true }));
  searchDialog.addEventListener('click', (event) => { if (event.target === searchDialog) searchDialog.close(); });
  $('searchForm').addEventListener('submit', (event) => { event.preventDefault(); searchDialog.querySelector('.kms-search__option')?.focus(); });
  q.addEventListener('input', search);
  $('searchChips').addEventListener('click', (event) => { const b = event.target.closest('button'); if (b) { q.value = b.textContent; search(); q.focus(); } });
  $('results').addEventListener('click', (event) => {
    const b = event.target.closest('[data-n]');
    if (!b) return;
    // 목록은 창을 닫기 전에 잡는다
    const found = listOf(b, Number(b.dataset.n));
    searchDialog.close();
    openArticle(Number(b.dataset.n), searchBtn);
    nav = found;
  });
  document.addEventListener('keydown', (event) => {
    if (event.target.matches?.('input, textarea, select') || dialog.open || searchDialog.open) return;
    if (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) { event.preventDefault(); openSearch(); }
  });

  // 시작: 조작을 켜고, 측정은 첫 화면을 그린 뒤에 붙인다
  if (searchBtn) searchBtn.disabled = false;
  document.documentElement.dataset.loadState = 'ready';
  setupMetrics();
  const measured = () => {
    D = { date: editionDate() };
    markRead();
    trackLoad(true, Math.round(performance.now()));
    trackView(D.date, D.date !== (parse('issue-index')?.latest || D.date));
    trackSections();
    // 다시 온 독자(서비스 워커가 화면을 맡은 상태)는 끊겨도 기사 창이 열리게 호를 보관해 둔다
    if (navigator.serviceWorker?.controller) warm();
  };
  if (window.requestIdleCallback) requestIdleCallback(measured, { timeout: 2000 });
  else setTimeout(measured, 200);
  if (location.hash === '#search') openSearch();

  // 최근에 연 호와 화면 자원만 보관하는 서비스 워커(sw.js). 자동화 브라우저는 검사용 표시가 있을 때만 등록한다
  function registerOffline() {
    if (!('serviceWorker' in navigator)) return;
    const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!secure || (navigator.webdriver && store.get('kj-sw-test') !== 'true')) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (document.readyState === 'complete') registerOffline();
  else addEventListener('load', registerOffline, { once: true });
})();

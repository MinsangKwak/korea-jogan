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
  document.addEventListener('error', (event) => { if (event.target.classList?.contains('pic')) fallback(event.target); }, true);
  for (const img of document.querySelectorAll('.pic[data-fallback]')) if (img.complete && !img.naturalWidth && img.loading !== 'lazy') fallback(img);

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
  // 호 JSON은 지면에 실려 있다. 비어 있는 지면(개발용 원본)은 발행 목록에서 받는다
  const load = () => {
    loading = loading || (async () => {
      let issue = parse('issue-data');
      if (!issue) {
        const index = parse('issue-index') || await (await fetch('/data/issues/index.json', { cache: 'no-cache' })).json();
        issue = await (await fetch(`/data/issues/${index.latest}.json`, { cache: 'no-cache' })).json();
      }
      if (EN) {
        const [english, words] = await Promise.all([
          Promise.resolve(parse('issue-en')).then((own) => own || fetch(`/data/issues/en/${issue.date}.json`).then((r) => r.json())).catch(() => null),
          fetch('/src/core/i18n-en.json').then((r) => r.json()).then((data) => data.text || {}).catch(() => ({}))
        ]);
        WORDS = words;
        issue = localize(issue, english && english.date === issue.date ? english : null);
      }
      return prepare(issue);
    })();
    return loading;
  };

  // 분야 거르기와 펼치기
  for (const box of document.querySelectorAll('[data-tabs]')) {
    const list = $(box.dataset.tabs);
    box.addEventListener('click', (event) => {
      const button = event.target.closest('.tab');
      if (!button) return;
      for (const other of box.querySelectorAll('.tab')) other.setAttribute('aria-pressed', String(other === button));
      const cat = button.dataset.cat;
      list.classList.toggle('is-filtered', !!cat);
      for (const li of list.children) li.hidden = !!cat && li.dataset.cat !== cat;
      const expand = document.querySelector(`[data-expand="${list.id}"]`);
      if (expand) expand.hidden = !!cat || list.classList.contains('is-open');
      track(`chip_${list.id === 'itCards' ? 'it' : 'national'}`, cat || '전체');
    });
  }
  for (const button of document.querySelectorAll('[data-expand]')) {
    button.addEventListener('click', () => {
      const open = $(button.dataset.expand).classList.toggle('is-open');
      button.setAttribute('aria-expanded', String(open));
      button.hidden = open;
      if (open) $(button.dataset.expand).querySelector('.more .open')?.focus({ preventScroll: true });
    });
  }

  // 지역: 전국은 시도 세 곳의 첫 기사, 시도를 고르면 그 시도 기사와 요약
  const regions = $('regions');
  if (regions) {
    const pick = (name) => {
      for (const li of $('regTrack').children) li.hidden = name ? li.dataset.region !== name : !li.hasAttribute('data-default');
      for (const tab of regions.querySelectorAll('.tabs .tab')) tab.setAttribute('aria-pressed', String(tab.dataset.region === name));
      $('regSelect').value = name;
      for (const area of regions.querySelectorAll('.kmap__area')) area.classList.toggle('is-on', area.dataset.region === name);
      const lead = $('regLead');
      lead.hidden = true;
      if (name) load().then((d) => { if ($('regSelect').value !== name) return; lead.textContent = d.regions?.summary?.[name] || ''; lead.hidden = !lead.textContent; });
      track('region_pick', name || '전국');
    };
    regions.querySelector('.tabs').addEventListener('click', (event) => { const tab = event.target.closest('.tab'); if (tab) pick(tab.dataset.region); });
    $('regSelect').addEventListener('change', () => pick($('regSelect').value));
    const map = $('regMap');
    const box = map.querySelector('div');
    const desktop = matchMedia('(min-width: 768px)');
    map.addEventListener('toggle', async () => {
      if (!map.open || box.querySelector('svg') || box.dataset.loading) return;
      box.dataset.loading = '1';
      try {
        const response = await fetch('/assets/images/korea-map.svg');
        if (!response.ok) throw new Error('map');
        const svg = new DOMParser().parseFromString(await response.text(), 'image/svg+xml').documentElement;
        if (svg.localName !== 'svg') throw new Error('map');
        box.replaceChildren(svg);
        for (const area of box.querySelectorAll('.kmap__area')) {
          area.classList.toggle('is-on', area.dataset.region === $('regSelect').value);
        }
      } catch {
        box.textContent = L('지도를 불러오지 못했습니다. 위에서 지역을 선택하세요.', 'Map unavailable. Choose a region above.');
      } finally {
        delete box.dataset.loading;
      }
    });
    map.open = desktop.matches;
    desktop.addEventListener('change', (event) => { map.open = event.matches; });
    map.addEventListener('click', (event) => {
      const area = event.target.closest('.kmap__area');
      if (area && [...$('regSelect').options].some((o) => o.value === area.dataset.region)) {
        pick($('regSelect').value === area.dataset.region ? '' : area.dataset.region);
      }
    });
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
      const a = ALL[Number(button.dataset.n)];
      if (a && read.has(a.url)) button.closest('li')?.classList.add('is-read');
    }
  };
  function articleGroup(article) {
    const list = opener?.closest('#itCards, #natCards, #regTrack');
    if (!list) return ALL.filter((item) => item.group === article.group);
    return [...list.children].filter((li) => !li.hidden &&
      (!li.classList.contains('more') || list.matches('.is-open, .is-filtered')))
      .map((li) => ALL[Number(li.querySelector('.open').dataset.n)]).filter(Boolean);
  }
  async function openArticle(n, from) {
    await load();
    const a = n === -1 ? LEAD : ALL[n];
    if (!a) return;
    current = a;
    if (from) opener = from;
    const photo = n === -1 ? document.querySelector('.lead-pic img')
      : document.querySelector(`.story-card .open[data-n="${n}"]`)?.closest('.story-card').querySelector('.pic');
    const copy = photo?.cloneNode();
    $('artArt').replaceChildren();
    if (copy) {
      copy.loading = 'eager';
      copy.removeAttribute('fetchpriority');
      $('artArt').append(copy);
    }
    $('artCat').textContent = a.region ? `${tr(a.region)} · ${tr(a.cat)}` : tr(a.cat);
    $('artTitle').textContent = a.title;
    $('artMeta').textContent = a.outlet ? L(`${a.outlet} · ${shortDate(a.date)} 보도 · 자동 요약`, `${tr(a.outlet)} · reported ${shortDate(a.date)} · machine summary`) : '';
    const parts = sentences(a.summary);
    const paras = [];
    for (let i = 1; i < parts.length; i += 3) paras.push(parts.slice(i, i + 3).join(''));
    $('artText').innerHTML = `<p>${esc(parts[0])}</p>` + paras.map((t) => `<p>${esc(t)}</p>`).join('');
    $('artFigs').innerHTML = (a.figures || []).map((f) => `<li>${esc(f)}</li>`).join('');
    $('artFigs').hidden = !(a.figures || []).length;
    const href = safeSourceHref(a.url);
    $('artLink').hidden = !href;
    if (href) $('artLink').href = href;
    $('artLink').setAttribute('aria-label', L(`${a.outlet} 원문 보기 (새 창)`, `Read the source at ${tr(a.outlet)} (new window)`));
    const group = articleGroup(a);
    const i = group.indexOf(a);
    $('artPrev').disabled = i <= 0;
    $('artNext').disabled = i < 0 || i >= group.length - 1;
    // 추적 요청 구역(favorites.js)에 지금 기사를 알린다
    document.dispatchEvent(new CustomEvent('kj:article', { detail: { url: href ? a.url : '', title: a.title } }));
    openDlg(dialog);
    dialog.scrollTop = 0;
    $('artTitle').focus();
    if (a.url) { read.add(a.url); store.set('yz-read', JSON.stringify([...read].slice(-300))); markRead(); }
    track('article_open', a.group);
  }
  const step = (delta) => {
    const group = articleGroup(current);
    const next = group[group.indexOf(current) + delta];
    if (next) openArticle(next.n);
  };
  $('artPrev').addEventListener('click', () => step(-1));
  $('artNext').addEventListener('click', () => step(1));
  $('artClose').addEventListener('click', () => dialog.close());
  $('artLink').addEventListener('click', () => track('source_open', current?.group));
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));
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

  // 찾기 창
  const searchBtn = $('searchBtn');
  const q = $('q');
  function search() {
    const term = q.value.trim().toLowerCase();
    $('searchPop').hidden = !!term;
    if (!term) { $('results').innerHTML = ''; $('searchStatus').textContent = L(`이 호의 기사 ${ALL.length}건에서 찾습니다.`, `Searching ${ALL.length} stories in this issue.`); return; }
    const hit = ALL.filter((a) => `${a.title} ${a.summary} ${a.outlet} ${a.cat} ${a.region || ''} ${tr(a.outlet)} ${tr(a.cat)} ${tr(a.region)}`.toLowerCase().includes(term)).slice(0, 30);
    $('searchStatus').textContent = hit.length ? L(`${hit.length}건 찾음`, `${hit.length} found`) : L('맞는 기사가 없습니다. 다른 말로 찾아 보세요.', 'No matching stories. Try other words.');
    $('results').innerHTML = hit.map((a) => `<li><button type="button" class="kms-search__option" data-n="${a.n}"><b>${esc(a.title)}</b><small>${esc(a.region ? `${tr(a.region)} · ` : '')}${esc(tr(a.cat))} · ${esc(tr(a.outlet))}</small></button></li>`).join('');
  }
  async function openSearch() {
    if (searchDialog.open) return;
    await load();
    if (dialog.open) dialog.close();
    $('searchThemes').innerHTML = [...document.querySelectorAll('#themes > li > a')].map((link) =>
      `<li><a href="${esc(link.getAttribute('href'))}">${esc(link.querySelector('b')?.textContent)}<span>${esc(link.querySelector('.state')?.textContent || '')}</span></a></li>`).join('');
    $('searchThemes').hidden = $('searchThTitle').hidden = !$('searchThemes').children.length;
    const cats = [...new Set(ALL.map((a) => tr(a.cat)).filter(Boolean))].slice(0, 10);
    $('searchChips').innerHTML = cats.map((c) => `<li><button type="button" class="chip">${esc(c)}</button></li>`).join('');
    openDlg(searchDialog);
    q.select();
    search();
    track('search_open');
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
    if (b) { searchDialog.close(); openArticle(Number(b.dataset.n), searchBtn); }
  });
  document.addEventListener('keydown', (event) => {
    if (event.target.matches?.('input, textarea, select') || dialog.open || searchDialog.open) return;
    if (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) { event.preventDefault(); openSearch(); }
  });

  // 시작: 조작을 켜고, 측정은 첫 화면을 그린 뒤에 붙인다
  if (searchBtn) searchBtn.disabled = false;
  document.documentElement.dataset.loadState = 'ready';
  setupMetrics();
  const measured = async () => {
    try { D = await load(); } catch { trackLoad(false, Math.round(performance.now())); return; }
    markRead();
    trackLoad(true, Math.round(performance.now()));
    trackView(D.date, document.querySelector('meta[name="kj-date"]') !== null && D.date !== parse('issue-index')?.latest);
    trackSections();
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

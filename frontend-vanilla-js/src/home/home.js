'use strict';
// 첫 화면과 호별 지면: 머리기사·꼭 볼 소식·카드 격자·지역 탭·보조 기둥·기사 창·찾기 창
// config.js(D·INDEX·SECTIONS)와 metrics.js 다음에 읽는다
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* 저장이 막혀도 화면은 계속 */ } }
  };
  const safeHref = (value) => safeSourceHref(value);

  // 분야별 그림 색. 없는 분야는 이름으로 고른다
  const CAT_COLOR = {
    'AI': '#7c3aed', '보안·개인정보': '#dc2626', '반도체·기기': '#0d9488', '통신·정책': '#2563eb',
    '플랫폼·서비스': '#ea580c', '개발·오픈소스': '#16a34a', '과학·IT': '#0891b2', '사회': '#4f46e5', '안보·외교': '#0369a1',
    '사건·안전': '#be123c', '생활·물가': '#d97706', '문화·스포츠': '#db2777', '날씨·재난': '#0891b2'
  };
  const SPARE = ['#7c3aed', '#0d9488', '#2563eb', '#ea580c', '#db2777', '#16a34a', '#0891b2', '#d97706'];
  const hash = (text) => { let h = 2166136261; for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const colorOf = (cat) => CAT_COLOR[cat] || SPARE[hash(cat) % SPARE.length];
  const mix = (hex, other, share) => {
    const a = parseInt(hex.slice(1), 16);
    const b = parseInt(other.slice(1), 16);
    const ch = (shift) => Math.round(((a >> shift) & 255) * share + ((b >> shift) & 255) * (1 - share));
    return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
  };

  // 디자인 가이드의 육각 표시를 아이소메트릭 블록으로 쌓은 장식 그림
  // 같은 제목이면 늘 같은 그림이고, 요소 수를 늘리지 않게 data: 주소의 그림 한 장으로 넣는다
  function art(seedText, color, width = 320, height = 200) {
    let seed = hash(seedText) || 1;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const size = Math.round(height / 8.5);
    const n = 6;
    const k = 0.866 * size;
    const cx = width / 2 + (rand() - 0.5) * size;
    const top = height * 0.32;
    const accent = Math.floor(rand() * n * n);
    const faces = { t: mix(color, '#ffffff', 0.62), l: color, r: mix(color, '#000000', 0.66), at: '#ffffff', al: mix(color, '#ffffff', 0.3), ar: mix(color, '#ffffff', 0.45) };
    const cells = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const edge = Math.min(i, j, n - 1 - i, n - 1 - j);
        const stack = rand() < 0.42 ? 0 : 1 + Math.floor(rand() * (edge > 0 ? 4 : 2));
        cells.push({ i, j, stack, accent: i * n + j === accent });
      }
    }
    cells.sort((a, b) => (a.i + a.j) - (b.i + b.j) || a.i - b.i);
    const r = (v) => Math.round(v * 10) / 10;
    let floor = '';
    let paths = '';
    for (const c of cells) {
      const x = r(cx + (c.i - c.j) * k);
      const base = top + (c.i + c.j) * size * 0.5;
      floor += `M${x} ${r(base - size / 2)}l${r(k)} ${size / 2}l${r(-k)} ${size / 2}l${r(-k)} ${-size / 2}z`;
      for (let z = 0; z < c.stack; z++) {
        const y = r(base - z * size);
        const lit = c.accent && z === c.stack - 1;
        paths += `<path fill="${lit ? faces.at : faces.t}" d="M${x} ${r(y - size)}l${r(k)} ${size / 2}l${r(-k)} ${size / 2}l${r(-k)} ${-size / 2}z"/>`
          + `<path fill="${lit ? faces.al : faces.l}" d="M${r(x - k)} ${r(y - size / 2)}l${r(k)} ${size / 2}v${size}l${r(-k)} ${-size / 2}z"/>`
          + `<path fill="${lit ? faces.ar : faces.r}" d="M${x} ${y}l${r(k)} ${-size / 2}v${size}l${r(-k)} ${size / 2}z"/>`;
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">`
      + `<path d="${floor}" fill="${color}" fill-opacity=".07" stroke="${color}" stroke-opacity=".22" stroke-width=".6"/>${paths}</svg>`;
    return `<span class="art" style="--c:${color}"><img alt="" width="${width}" height="${height}" decoding="async" src="data:image/svg+xml,${encodeURIComponent(svg)}"></span>`;
  }

  // 원문 대표 사진(data/images.json). 사진은 원문 주소 그대로 보이고, 못 불러오면 패턴 그림이 남는다
  const photos = new Map();
  const photoImg = (src, width, height) => `<img class="photo-img" alt="" width="${width}" height="${height}" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(src)}">`;
  function thumb(a, width, height) {
    const src = photos.get(a.url);
    return `<span class="photo">${art(a.title, colorOf(a.cat), width, height)}${src ? photoImg(src, width, height) : ''}</span>`;
  }
  // 사진이 깨지면(삭제·핫링크 차단) 그 사진만 지워 아래 패턴 그림을 보인다
  document.addEventListener('error', (event) => {
    if (event.target.classList?.contains('photo-img')) event.target.remove();
  }, true);
  async function loadPhotos(date) {
    try {
      const data = await fetchJSON('/data/images.json');
      if (data.date !== date) return;
      for (const [url, src] of Object.entries(data.images || {})) if (safeHref(src).startsWith('https:')) photos.set(url, src);
    } catch { return; }
    for (const box of document.querySelectorAll('.kms-card[data-n]')) {
      const a = ALL[Number(box.dataset.n)];
      const photo = box.querySelector('.photo');
      if (a && photo && photos.has(a.url) && !photo.querySelector('.photo-img')) photo.insertAdjacentHTML('beforeend', photoImg(photos.get(a.url), 640, 400));
    }
    const lead = ALL[Number($('leadOpen')?.dataset.n)];
    if (lead && photos.has(lead.url) && !$('leadArt').querySelector('.photo-img')) $('leadArt').firstElementChild.insertAdjacentHTML('beforeend', photoImg(photos.get(lead.url), 1200, 525));
  }

  const dateLabel = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return `${y}년 ${m}월 ${d}일 ${'일월화수목금토'[new Date(y, m - 1, d).getDay()]}요일`;
  };
  const shortDate = (iso) => { const [, m, d] = String(iso || '').split('-').map(Number); return m ? `${m}월 ${d}일` : ''; };
  const sentences = (text) => String(text || '').match(/.+?[.!?]["”’)]*(?:\s+|$)|.+$/g) || [String(text || '')];

  const ALL = [];
  const groups = {};
  let current = null;
  const read = new Set((() => { try { return JSON.parse(store.get('yz-read') || '[]'); } catch { return []; } })());

  // 카드 한 장. 3열에서 빈칸이 남지 않을 때만 첫 카드를 넓게 둔다
  function card(a, wide) {
    return `<li data-cat="${esc(a.cat)}"${wide ? ' class="is-wide"' : ''}><article class="kms-card${read.has(a.url) ? ' is-read' : ''}" data-n="${a.n}">`
      + `<div class="kms-card__thumb">${thumb(a, wide ? 640 : 320, wide ? 324 : 200)}</div>`
      + `<div class="kms-card__body"><p class="kms-tag kms-tag--brand">${esc(a.cat)}</p>`
      + `<h3 class="kms-card__title"><button type="button" class="kms-card__link" aria-haspopup="dialog">${esc(a.title)}</button></h3>`
      + `<p class="kms-card__desc">${esc(sentences(a.summary)[0])}</p>`
      + `<p class="kms-card__meta">${esc(a.outlet)} · ${esc(shortDate(a.date))}</p></div></article></li>`;
  }

  // 분야 칩으로 카드 거르기
  function chips(box, list, items, key) {
    const cats = [...new Set(items.map((a) => a.cat))];
    box.innerHTML = [`<button type="button" class="chip" aria-pressed="true" data-cat="">전체 <small>${items.length}</small></button>`]
      .concat(cats.map((c) => `<button type="button" class="chip" aria-pressed="false" data-cat="${esc(c)}">${esc(c)} <small>${items.filter((a) => a.cat === c).length}</small></button>`)).join('');
    box.hidden = cats.length < 2;
    box.addEventListener('click', (event) => {
      const button = event.target.closest('.chip');
      if (!button) return;
      for (const other of box.querySelectorAll('.chip')) other.setAttribute('aria-pressed', String(other === button));
      const cat = button.dataset.cat;
      for (const li of list.children) li.hidden = !!cat && li.dataset.cat !== cat;
      groups[key] = cat ? items.filter((a) => a.cat === cat) : items;
      track('chip_' + key, cat || '전체');
    });
  }

  function renderDesk(key, box, list, items) {
    groups[key] = items;
    const wide = (items.length + 1) % 3 === 0;
    list.innerHTML = items.map((a, i) => card(a, wide && i === 0)).join('');
    chips(box, list, items, key);
  }

  // 지역 탭
  function renderRegions(summary, items) {
    const names = Object.keys(summary || {});
    const tabs = $('regTabs');
    if (!names.length) { $('regions').hidden = true; return; }
    tabs.innerHTML = names.map((name, i) => {
      const count = items.filter((a) => a.region === name).length;
      return `<button type="button" role="tab" class="kms-tabs__tab" id="rt${i}" aria-controls="regPanel" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(name)}<small>${count}</small></button>`;
    }).join('');
    const show = (i) => {
      const name = names[i];
      const own = items.filter((a) => a.region === name);
      groups.region = own;
      $('regPanel').setAttribute('aria-labelledby', `rt${i}`);
      $('regPanel').innerHTML = `<p class="reg-sum">${esc(summary[name])}</p><ul class="kms-entries">`
        + own.map((a) => `<li class="kms-entry"><p class="kms-entry__date">${esc(a.cat)}<br>${esc(a.outlet)}</p><div><h3><button type="button" class="kms-entry__link" data-n="${a.n}" aria-haspopup="dialog">${esc(a.title)}</button></h3><p>${esc(sentences(a.summary)[0])}</p></div></li>`).join('')
        + '</ul>';
      for (const [k, button] of [...tabs.children].entries()) { button.setAttribute('aria-selected', String(k === i)); button.tabIndex = k === i ? 0 : -1; }
    };
    tabs.addEventListener('click', (event) => {
      const button = event.target.closest('[role=tab]');
      if (button) { show([...tabs.children].indexOf(button)); track('region_tab', button.firstChild.textContent); }
    });
    tabs.addEventListener('keydown', (event) => {
      const i = [...tabs.children].indexOf(document.activeElement);
      if (i < 0) return;
      const last = names.length - 1;
      const j = { ArrowRight: i === last ? 0 : i + 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last }[event.key];
      if (j === undefined) return;
      event.preventDefault();
      show(j);
      tabs.children[j].focus();
      tabs.children[j].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    show(0);
  }

  // 기사 창
  const dialog = $('artDlg');
  let opener = null;
  function openArticle(n, from) {
    const a = ALL[n];
    if (!a) return;
    current = a;
    if (from) opener = from;
    $('artArt').innerHTML = thumb(a, 640, 360);
    $('artCat').textContent = a.region ? `${a.region} · ${a.cat}` : a.cat;
    $('artTitle').textContent = a.title;
    $('artMeta').textContent = `${a.outlet} · ${shortDate(a.date)} 보도`;
    const parts = sentences(a.summary);
    $('artText').innerHTML = `<p>${esc(parts[0])}</p>` + (parts.length > 1 ? `<p>${esc(parts.slice(1).join(''))}</p>` : '');
    $('artFigs').innerHTML = (a.figures || []).map((f) => `<li class="kms-tag">${esc(f)}</li>`).join('');
    $('artFigs').hidden = !(a.figures || []).length;
    const href = safeHref(a.url);
    $('artLink').hidden = !href;
    if (href) $('artLink').href = href;
    $('artLink').setAttribute('aria-label', `${a.outlet} 원문 보기 (새 창)`);
    const list = groups[a.group] || [];
    const i = list.indexOf(a);
    $('artPrev').disabled = i <= 0;
    $('artNext').disabled = i < 0 || i >= list.length - 1;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    $('artTitle').focus();
    read.add(a.url);
    store.set('yz-read', JSON.stringify([...read].slice(-300)));
    document.querySelector(`.kms-card[data-n="${a.n}"]`)?.classList.add('is-read');
    track('article_open', a.group);
  }
  const step = (delta) => {
    const list = groups[current?.group] || [];
    const next = list[list.indexOf(current) + delta];
    if (next) openArticle(next.n);
  };
  $('artPrev').addEventListener('click', () => step(-1));
  $('artNext').addEventListener('click', () => step(1));
  $('artClose').addEventListener('click', () => dialog.close());
  $('artLink').addEventListener('click', () => track('source_open', current?.group));
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => opener?.focus());
  dialog.addEventListener('keydown', (event) => {
    if (event.target.closest('a, button') && event.key.startsWith('Arrow')) return;
    if (event.key === 'j' || event.key === 'ArrowRight') step(1);
    if (event.key === 'k' || event.key === 'ArrowLeft') step(-1);
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('.kms-card__link, .kms-entry__link[data-n], #leadOpen');
    if (!button) return;
    const n = button.dataset.n ?? button.closest('[data-n]')?.dataset.n;
    if (n !== undefined) openArticle(Number(n), button);
  });

  // 찾기 창
  const searchDialog = $('searchDlg');
  const searchBtn = $('searchBtn');
  const q = $('q');
  function search() {
    const term = q.value.trim().toLowerCase();
    $('searchPop').hidden = !!term;
    if (!term) { $('results').innerHTML = ''; $('searchStatus').textContent = `오늘 기사 ${ALL.length}건에서 찾습니다.`; return; }
    const hit = ALL.filter((a) => `${a.title} ${a.summary} ${a.outlet} ${a.cat} ${a.region || ''}`.toLowerCase().includes(term)).slice(0, 30);
    $('searchStatus').textContent = hit.length ? `${hit.length}건 찾음` : '맞는 기사가 없습니다. 다른 말로 찾아 보세요.';
    $('results').innerHTML = hit.map((a) => `<li><button type="button" class="kms-search__option" data-n="${a.n}"><b>${esc(a.title)}</b><small>${esc(a.region ? `${a.region} · ` : '')}${esc(a.cat)} · ${esc(a.outlet)}</small></button></li>`).join('');
  }
  const openSearch = () => {
    if (searchDialog.open || !ALL.length) return;
    dialog.open && dialog.close();
    searchDialog.showModal();
    q.select();
    search();
    track('search_open');
  };
  searchBtn?.addEventListener('click', openSearch);
  $('searchClose').addEventListener('click', () => searchDialog.close());
  searchDialog.addEventListener('close', () => searchBtn?.focus());
  searchDialog.addEventListener('click', (event) => { if (event.target === searchDialog) searchDialog.close(); });
  $('searchForm').addEventListener('submit', (event) => { event.preventDefault(); searchDialog.querySelector('.kms-search__option')?.focus(); });
  q.addEventListener('input', search);
  $('searchChips').addEventListener('click', (event) => { const b = event.target.closest('button'); if (b) { q.value = b.textContent; search(); q.focus(); } });
  $('results').addEventListener('click', (event) => {
    const b = event.target.closest('[data-n]');
    if (b) { searchDialog.close(); openArticle(Number(b.dataset.n), searchBtn); }
  });
  document.addEventListener('keydown', (event) => {
    const t = event.target;
    if (t.matches?.('input, textarea, select') || dialog.open || searchDialog.open) return;
    if (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) { event.preventDefault(); openSearch(); }
  });

  // 읽기 진행 막대·맨 위로·지금 구역 표시
  const bar = $('readBar');
  const toTop = $('toTop');
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    toTop.hidden = scrollY < innerHeight;
    let at = null;
    for (const id of ['it', 'general', 'regions']) { const box = $(id); if (box && !box.hidden && box.getBoundingClientRect().top < 140) at = id; }
    for (const a of document.querySelectorAll('.kms-nav a')) {
      if (a.getAttribute('href') === `#${at}`) a.setAttribute('aria-current', 'location');
      else if (a.getAttribute('aria-current') === 'location') a.removeAttribute('aria-current');
    }
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  addEventListener('resize', onScroll);
  toTop.addEventListener('click', () => { scrollTo({ top: 0 }); $('main').focus({ preventScroll: true }); });

  // 호 데이터: 페이지에 실린 것을 먼저 쓰고, 없으면 발행 목록에서 고른다
  // 일정에는 기사 주소가 따로 없어 확인 기록(agendaSrc)의 문장과 주소를 묶어 둔다
  // 문장마다 [낱말 목록, 첫 주소]로 돌려준다
  function agendaSources(text) {
    const rows = [];
    String(text || '').replace(/([^]*?)((?:https?:\/\/\S+\s*)+)/g, (_, words, urls) => {
      const href = safeHref(urls.trim().split(/\s+/)[0]);
      if (href) rows.push([words.match(/[가-힣A-Za-z0-9]{2,}/g) || [], href]);
      return '';
    });
    return rows;
  }
  // 일정 문장과 낱말이 가장 많이 겹치는 확인 기록의 주소. 두 낱말 이상 겹쳐야 링크로 쓴다
  function agendaHref(text, rows) {
    const words = new Set(String(text || '').match(/[가-힣A-Za-z0-9]{2,}/g) || []);
    let best = null, score = 1;
    for (const [list, href] of rows) {
      const hit = new Set(list.filter((word) => words.has(word))).size;
      if (hit > score) { best = href; score = hit; }
    }
    return best;
  }

  async function fetchJSON(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(path, { cache: 'no-cache', signal: controller.signal });
      if (!response.ok) throw new Error('자료 응답 오류: ' + response.status);
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  async function loadIssue() {
    const parse = (id) => { const box = $(id); return box ? JSON.parse(box.textContent) : null; };
    const inline = parse('issue-data');
    INDEX = parse('issue-index') || await fetchJSON('/data/issues/index.json');
    const page = document.querySelector('meta[name="kj-date"]');
    const want = new URLSearchParams(location.search).get('d') || (page && page.content);
    const date = want && INDEX.issues.includes(want) ? want : INDEX.latest;
    VIEWING_PAST = date !== INDEX.latest;
    const issue = inline && inline.date === date ? inline : await fetchJSON('/data/issues/' + date + '.json');
    if (issue.date !== date) throw new Error('요청한 호와 응답 날짜 불일치');
    return issue;
  }

  function render(d) {
    const push = (group, items) => (items || []).map((a) => { const x = { ...a, group, n: ALL.length }; ALL.push(x); return x; });
    // IT 항목이 없는 지난 호는 전국 뉴스의 과학·IT 기사를 IT 브리핑에 보인다
    const itSource = d.it?.items?.length ? d.it.items : (d.national?.items || []).filter((a) => a.cat === '과학·IT');
    const it = push('it', itSource);
    const nat = push('national', d.national?.items);
    const regionItems = push('region', d.regions?.items);

    $('leadToday').textContent = `${dateLabel(d.date)} · 오전 6시 발행 · 기사 ${ALL.length}건${VIEWING_PAST ? ' · 지난 호' : ''}`;
    const lead = d.lead || {};
    $('leadArt').innerHTML = `<span class="photo">${art(lead.headline || d.headline, '#7c3aed', 800, 350)}</span>`;
    $('leadKicker').textContent = lead.kicker || '';
    $('leadKicker').hidden = !lead.kicker;
    const leadArticle = nat[0] || it[0];
    $('leadH').innerHTML = `<button type="button" class="lead__link" id="leadOpen" aria-haspopup="dialog"${leadArticle ? ` data-n="${leadArticle.n}"` : ''}>${esc(lead.headline || d.headline)}</button>`;
    $('leadStand').textContent = String(lead.standfirst || '').split('\n')[0];
    $('leadFacts').innerHTML = (lead.facts || []).slice(0, 3).map((f) => `<li><span>${esc(f.t)}</span><b>${esc(f.v)}</b></li>`).join('');
    $('briefs').innerHTML = (d.briefs || []).map((b, i) => {
      const href = safeHref(b.href);
      const title = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(b.k)}</a>` : `<b>${esc(b.k)}</b>`;
      return `<li><span class="kms-numbered__num">${String(i + 1).padStart(2, '0')}</span>${title}<p>${esc(b.m)}</p></li>`;
    }).join('');

    $('cIt').textContent = it.length;
    $('cNat').textContent = nat.length;
    $('cReg').textContent = regionItems.length;

    $('itFlow').textContent = sentences((d.it?.flow || [])[0])[0];
    $('natFlow').textContent = sentences((d.national?.flow || [])[0])[0];
    $('it').hidden = !it.length;
    $('nextDesk').hidden = !it.length || !nat.length;
    renderDesk('it', $('itChips'), $('itCards'), it);
    renderDesk('national', $('natChips'), $('natCards'), nat);
    $('general').hidden = !nat.length;
    if (nat.length) $('nextDeskM').textContent = `${nat[0].title} 외 ${nat.length - 1}건`;
    renderRegions(d.regions?.summary, regionItems);

    $('nums').innerHTML = (d.nums || []).map((x) => `<div class="kms-facts__item"><dt>${esc(x.k)}</dt><dd>${esc(x.v)}</dd><dd class="dir dir--${x.dir === 'down' ? 'down' : x.dir === 'up' ? 'up' : 'flat'}">${esc(x.d)}</dd></div>`).join('');
    const agendaLinks = agendaSources(d.agendaSrc);
    $('agenda').innerHTML = (d.agenda || []).slice(0, 6).map((x) => {
      const href = agendaHref(x.t, agendaLinks);
      const text = href ? `<a class="agenda__link" href="${esc(href)}" target="_blank" rel="noopener">${esc(x.t)}</a>` : esc(x.t);
      return `<li class="kms-entry agenda__item"><p class="kms-entry__date">${esc(x.day)} ${esc(x.dow)}<span>${esc(x.cat)}</span></p><h3>${text}</h3></li>`;
    }).join('');
    $('agenda').closest('.kms-panel').hidden = !(d.agenda || []).length;
    $('notes').textContent = d.notes || '';
    $('footEdition').textContent = `대한민국 조간 · ${dateLabel(d.date)}호`;

    const cats = [...new Set(ALL.map((a) => a.cat))].slice(0, 6);
    const words = (d.themes || []).flatMap((t) => (t.keywords || []).slice(0, 1)).slice(0, 2);
    $('searchChips').innerHTML = [...new Set([...words, ...cats])].slice(0, 6).map((c) => `<li><button type="button" class="chip">${esc(c)}</button></li>`).join('');
    if (searchBtn) searchBtn.disabled = false;
    // 스크립트 없이 읽는 요약은 화면이 그려지면 지운다
    $('seoDigest')?.remove();
    $('itStatic')?.remove();
    if (location.hash === '#search') openSearch();
    onScroll();
  }

  function releaseBootCover() {
    const root = document.documentElement;
    if (root.dataset.boot) return;
    const done = () => { root.dataset.boot = 'done'; };
    const fonts = document.fonts && document.fonts.ready;
    if (!fonts) { done(); return; }
    Promise.race([fonts, new Promise((resolve) => setTimeout(resolve, 1200))]).then(done, done);
  }

  async function boot() {
    const started = performance.now();
    let ok = false;
    try {
      setupMetrics();
      D = await loadIssue();
      render(D);
      ok = true;
    } catch (error) {
      $('leadToday').textContent = '호를 불러오지 못했습니다. 새로 고침해 주세요. 아래 요약은 계속 읽을 수 있습니다.';
    } finally {
      clearTimeout(window.kjLoadTimer);
      document.documentElement.dataset.loadState = ok ? 'ready' : 'error';
      releaseBootCover();
    }
    trackLoad(ok, Math.round(performance.now() - started));
    trackView(ok ? D.date : '', ok && VIEWING_PAST);
    if (ok) { trackSections(); loadPhotos(D.date); }
  }
  // 최근에 연 호와 화면 자원만 보관하는 서비스 워커(sw.js). 자동화 브라우저는 검사용 표시가 있을 때만 등록한다
  function registerOffline() {
    if (!('serviceWorker' in navigator)) return;
    const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!secure || (navigator.webdriver && store.get('kj-sw-test') !== 'true')) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (document.readyState === 'complete') registerOffline();
  else addEventListener('load', registerOffline, { once: true });
  boot();
})();

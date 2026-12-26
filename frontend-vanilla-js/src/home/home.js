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
  // 영어 지면(/en/)이면 화면 문구를 영어로 쓰고, 호의 영어 번역본(data/issues/en/날짜.json)을 덧씌운다
  const EN = document.documentElement.lang === 'en';
  const L = (ko, en) => (EN ? en : ko);
  let WORDS = {};
  // 분야·시도·언론사 이름. 사전에 없으면 한국어 그대로 둔다
  const tr = (value) => (EN && value && Object.hasOwn(WORDS, value) ? WORDS[value] : value ?? '');
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // 분야별 그림 색. 없는 분야는 이름으로 고른다
  const CAT_COLOR = {
    'AI': '#1f6fb2', '보안·개인정보': '#dc2626', '반도체·기기': '#0d9488', '통신·정책': '#2563eb',
    '플랫폼·서비스': '#ea580c', '개발·오픈소스': '#16a34a', '과학·IT': '#0891b2', '사회': '#4f46e5', '안보·외교': '#0369a1',
    '사건·안전': '#be123c', '생활·물가': '#d97706', '문화·스포츠': '#db2777', '날씨·재난': '#0891b2'
  };
  const SPARE = ['#1f6fb2', '#0d9488', '#2563eb', '#ea580c', '#db2777', '#16a34a', '#0891b2', '#d97706'];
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
  // 사진이 오면 부드럽게 나타나고, 오는 동안은 칸 가운데 도는 고리와 빛 띠가 "곧 사진이 나온다"를 알린다
  document.addEventListener('error', (event) => {
    if (event.target.classList?.contains('photo-img')) event.target.remove();
  }, true);
  document.addEventListener('load', (event) => {
    if (event.target.classList?.contains('photo-img')) event.target.classList.add('is-loaded');
  }, true);
  const markLoaded = () => { for (const img of document.querySelectorAll('.photo-img:not(.is-loaded)')) if (img.complete && img.naturalWidth) img.classList.add('is-loaded'); };
  async function loadPhotos(date) {
    try {
      const data = await fetchJSON('/data/images.json');
      if (data.date !== date) { document.documentElement.classList.remove('photos-wait'); return; }
      for (const [url, src] of Object.entries(data.images || {})) if (safeHref(src).startsWith('https:')) photos.set(url, src);
    } catch { document.documentElement.classList.remove('photos-wait'); return; }
    document.documentElement.classList.remove('photos-wait');
    for (const box of document.querySelectorAll('.kms-card[data-n]')) {
      const a = ALL[Number(box.dataset.n)];
      const photo = box.querySelector('.photo');
      if (a && photo && photos.has(a.url) && !photo.querySelector('.photo-img')) photo.insertAdjacentHTML('beforeend', photoImg(photos.get(a.url), 640, 400));
    }
    const lead = LEAD;
    if (lead && photos.has(lead.url) && !$('leadArt').querySelector('.photo-img')) $('leadArt').firstElementChild.insertAdjacentHTML('beforeend', photoImg(photos.get(lead.url), 1200, 525));
    markLoaded();
  }

  const dateLabel = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const day = new Date(y, m - 1, d).getDay();
    return EN ? `${DAYS[day]}, ${MONTHS[m - 1]} ${d}, ${y}` : `${y}년 ${m}월 ${d}일 ${'일월화수목금토'[day]}요일`;
  };
  const shortDate = (iso) => {
    const [, m, d] = String(iso || '').split('-').map(Number);
    if (!m) return '';
    return EN ? `${MONTHS[m - 1].slice(0, 3)} ${d}` : `${m}월 ${d}일`;
  };
  // 추천 키워드: 오늘 기사 제목에 두 번 넘게 나온 짧은 낱말(조사·숫자·흔한 말 제외)을 많이 나온 차례로
  const STOP = new Set(['단독', '속보', '종합', '오늘', '내일', '정부', '관련', '이번', '위해', '대한', '통해', '것으로', '있는', '없는', '발표', '공개', '추진', '확대', '기자', '사진', '영상', '내년', '올해', '반영', '전망', '가능', '이후', '최대', '역대']);
  const keywords = (items, en) => {
    if (en) return [...new Set(items.map((a) => tr(a.cat)))].slice(0, 8);
    const count = new Map();
    for (const a of items) {
      const seen = new Set();
      for (let w of String(a.title || '').split(/[\s,·…"'“”‘’()[\]<>!?:;/|~-]+/)) {
        w = w.replace(/(으로|에서|에게|까지|부터|이다|했다|한다|하고|하는|하며|의|에|을|를|이|가|은|는|과|와|도|로)$/u, '');
        if (w.length < 2 || w.length > 8 || /^\d/.test(w) || STOP.has(w) || seen.has(w)) continue;
        seen.add(w);
        count.set(w, (count.get(w) || 0) + 1);
      }
    }
    const top = [...count].filter(([, n]) => n >= 2).sort((x, y) => y[1] - x[1]).map(([w]) => w);
    return [...new Set([...top.slice(0, 8), ...items.map((a) => tr(a.cat))])].slice(0, 10);
  };
  const sentences = (text) => String(text || '').match(/.+?[.!?]["”’)]*(?:\s+|$)|.+$/g) || [String(text || '')];

  const ALL = [];
  const groups = {};
  let current = null;
  // 머리기사 창에 띄울 항목. 기사 목록(ALL)과 따로 둬 사진·출처가 다른 기사로 어긋나지 않게 한다
  let LEAD = null;
  const read = new Set((() => { try { return JSON.parse(store.get('yz-read') || '[]'); } catch { return []; } })());

  // 추적 요청 뱃지. 사진 오른쪽 위에 두고 눌림 상태는 favorites.js가 칠한다. 원문 주소가 없으면 두지 않는다
  const favButton = (a) => (safeHref(a.url) ? `<button type="button" class="kms-fav kms-fav--photo" data-fav-url="${esc(a.url)}" data-fav-title="${esc(a.title)}" aria-pressed="false" aria-label="${L('이 기사를 이슈로 제보', 'Report this as an issue')}"></button>` : '');

  // 카드 한 장. 3열에서 빈칸이 남지 않을 때만 첫 카드를 넓게 둔다
  function card(a, tag = '') {
    return `<li data-cat="${esc(a.cat)}"><article class="kms-card${read.has(a.url) ? ' is-read' : ''}" data-n="${a.n}">`
      + `<div class="kms-card__thumb">${thumb(a, 320, 200)}${favButton(a)}</div>`
      + `<div class="kms-card__body"><p class="kms-tag kms-tag--brand">${esc(tag || tr(a.cat))}</p>`
      + `<h3 class="kms-card__title"><button type="button" class="kms-card__link" aria-haspopup="dialog">${esc(a.title)}</button></h3>`
      + `<p class="kms-card__desc">${esc(sentences(a.summary)[0])}</p>`
      + `<div class="kms-card__foot"><p class="kms-card__meta">${esc(tr(a.outlet))} · ${esc(shortDate(a.date))}</p></div></div></article></li>`;
  }

  // 분야 칩으로 카드 거르기
  function chips(box, list, items, key) {
    const cats = [...new Set(items.map((a) => a.cat))];
    box.innerHTML = [`<button type="button" class="chip" aria-pressed="true" data-cat="">${L('전체', 'All')} <small>${items.length}</small></button>`]
      .concat(cats.map((c) => `<button type="button" class="chip" aria-pressed="false" data-cat="${esc(c)}">${esc(tr(c))} <small>${items.filter((a) => a.cat === c).length}</small></button>`)).join('');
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
    // 모든 카드는 같은 크기로 한 칸씩 놓는다
    list.innerHTML = items.map((a) => card(a)).join('');
    chips(box, list, items, key);
  }

  // 지역 소식: 왼쪽 지도와 시도 고르기(펼침 목록), 오른쪽 요약과 기사 스와이퍼
  // 처음에는 전국 기사를 서울부터 제주까지 차례로 자동으로 넘기고, 시도를 고르면 그 시도 기사만 보인다
  function renderRegions(summary, items) {
    const names = Object.keys(summary || {});
    if (!names.length) { $('regions').hidden = true; return; }
    const map = $('regMap');
    const btn = $('regBtn');
    const list = $('regList');
    const trackBox = $('regTrack');
    const ordered = names.flatMap((name) => items.filter((a) => a.region === name));
    const countOf = (name) => items.filter((a) => a.region === name).length;
    const most = Math.max(1, ...names.map(countOf));
    let picked = '';
    let at = 0;

    // 지도: 기사가 있는 시도만 누를 수 있고, 기사 수가 많을수록 진하게 칠한다
    for (const area of map.querySelectorAll('.kmap__area')) {
      const k = names.indexOf(area.dataset.region);
      area.classList.toggle('is-empty', k < 0);
      if (k < 0) continue;
      area.style.setProperty('--share', (countOf(area.dataset.region) / most).toFixed(2));
      area.insertAdjacentHTML('afterbegin', `<title>${esc(tr(area.dataset.region))}</title>`);
    }
    const option = (name, i) => `<li role="option" id="ro${i}" tabindex="-1" data-region="${esc(name)}" aria-selected="${name === picked}">`
      + `${esc(name ? tr(name) : L('전국', 'All regions'))}<small>${name ? countOf(name) : items.length}</small></li>`;
    list.innerHTML = ['', ...names].map(option).join('');
    const options = () => [...list.children];

    const mark = (name, cls) => { for (const area of map.querySelectorAll('.kmap__area')) area.classList.toggle(cls, area.dataset.region === name); };
    const shown = () => (picked ? items.filter((a) => a.region === picked) : ordered);
    const slides = () => [...trackBox.children];
    const sync = () => {
      const all = slides();
      if (!all.length) return;
      const step = all[1] ? all[1].offsetLeft - all[0].offsetLeft : trackBox.clientWidth;
      at = Math.max(0, Math.min(all.length - 1, Math.round(trackBox.scrollLeft / Math.max(1, step))));
      const a = shown()[at];
      $('regCount').textContent = `${a && !picked ? `${tr(a.region)} · ` : ''}${at + 1} / ${all.length}`;
      if (!picked) mark(a?.region, 'is-near');
      $('regPrev').disabled = at === 0;
      $('regNext').disabled = trackBox.scrollLeft + trackBox.clientWidth >= trackBox.scrollWidth - 4;
    };
    const go = (i) => {
      const all = slides();
      if (!all.length) return;
      const k = (i + all.length) % all.length;
      trackBox.scrollTo({ left: all[k].offsetLeft - all[0].offsetLeft, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    const leadDefault = $('regLead').textContent;
    const show = (name) => {
      picked = name;
      const own = shown();
      groups.region = own;
      $('regPick').textContent = name ? ` - ${tr(name)}` : '';
      $('regBtnLabel').textContent = name ? tr(name) : L('전국', 'All regions');
      // 고른 지역의 요약은 제목 아래 안내 문장 자리에 바로 보인다
      $('regLead').textContent = name && summary[name] ? summary[name] : leadDefault;
      $('regLead').classList.toggle('is-summary', !!(name && summary[name]));
      trackBox.innerHTML = own.map((a) => card(a, name ? '' : `${tr(a.region)} · ${tr(a.cat)}`)).join('');
      $('regSwiper').classList.toggle('is-single', own.length < 2);
      $('regPause').hidden = !!name;
      trackBox.scrollLeft = 0;
      mark(name, 'is-on');
      mark('', 'is-near');
      for (const li of options()) li.setAttribute('aria-selected', String(li.dataset.region === name));
      requestAnimationFrame(sync);
    };

    // 시도 고르기 펼침 목록(디자인 가이드 combobox처럼 단추 + 목록)
    const open = (state) => {
      list.hidden = !state;
      btn.setAttribute('aria-expanded', String(state));
      if (state) (options().find((li) => li.getAttribute('aria-selected') === 'true') || options()[0]).focus();
    };
    const choose = (li) => { show(li.dataset.region); open(false); btn.focus(); track('region_pick', li.dataset.region || '전국'); };
    btn.addEventListener('click', () => open(list.hidden));
    btn.addEventListener('keydown', (event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(true); } });
    list.addEventListener('click', (event) => { const li = event.target.closest('[role=option]'); if (li) choose(li); });
    list.addEventListener('keydown', (event) => {
      const all = options();
      const i = all.indexOf(document.activeElement);
      const j = { ArrowDown: Math.min(all.length - 1, i + 1), ArrowUp: Math.max(0, i - 1), Home: 0, End: all.length - 1 }[event.key];
      if (j !== undefined) { event.preventDefault(); all[j].focus(); return; }
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (i >= 0) choose(all[i]); }
      if (event.key === 'Escape' || event.key === 'Tab') { open(false); if (event.key === 'Escape') btn.focus(); }
    });
    document.addEventListener('click', (event) => { if (!list.hidden && !event.target.closest('.reg-select')) open(false); });

    map.addEventListener('click', (event) => {
      const area = event.target.closest('.kmap__area:not(.is-empty)');
      if (!area) return;
      show(area.dataset.region === picked ? '' : area.dataset.region);
      track('region_map', area.dataset.region);
    });
    $('regPrev').addEventListener('click', () => { stop(); go(at - 1); });
    $('regNext').addEventListener('click', () => { stop(); go(at + 1); });
    let queued = false;
    trackBox.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; sync(); }); } }, { passive: true });

    // 전국 보기에서만 자동으로 넘긴다. 마우스·초점이 있거나 화면 밖이거나 멈춤을 눌렀으면 쉰다
    const pause = $('regPause');
    let held = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let hover = false;
    let visible = false;
    const stop = () => { held = true; pause.setAttribute('aria-pressed', 'true'); pause.textContent = L('자동 넘김 켜기', 'Play'); };
    pause.addEventListener('click', () => {
      held = !held;
      pause.setAttribute('aria-pressed', String(held));
      pause.textContent = held ? L('자동 넘김 켜기', 'Play') : L('자동 넘김 멈춤', 'Pause');
    });
    if (held) stop();
    const swiper = $('regSwiper');
    swiper.addEventListener('pointerenter', () => { hover = true; });
    swiper.addEventListener('pointerleave', () => { hover = false; });
    if ('IntersectionObserver' in window) new IntersectionObserver((entries) => { visible = entries.some((e) => e.isIntersecting); }).observe(swiper);
    setInterval(() => {
      if (picked || held || hover || !visible || document.hidden || swiper.contains(document.activeElement)) return;
      go(at + 1);
    }, 4500);
    show('');
  }

  // 창 열고 닫기: 열 때 뒤 페이지 스크롤을 막고, 닫을 때는 가라앉는 움직임 뒤에 닫는다
  const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const lockPage = () => document.documentElement.classList.toggle('dlg-open', !!document.querySelector('dialog[open]:not(.is-closing)'));
  const openDlg = (d) => { d.classList.remove('is-closing'); if (!d.open) d.showModal(); lockPage(); };
  const closeDlg = (d) => {
    if (!d.open || d.classList.contains('is-closing')) return;
    if (calmMotion.matches) { d.close(); return; }
    d.classList.add('is-closing');
    lockPage();
    setTimeout(() => { if (d.classList.contains('is-closing')) { d.classList.remove('is-closing'); d.close(); } }, 200);
  };
  for (const d of document.querySelectorAll('#artDlg, #searchDlg')) {
    d.addEventListener('cancel', (event) => { event.preventDefault(); closeDlg(d); });
    d.addEventListener('close', () => { d.classList.remove('is-closing'); lockPage(); });
  }

  // 기사 창
  const dialog = $('artDlg');
  let opener = null;
  // 사실 한 줄을 이름과 값으로 나눈다: 숫자가 없는 앞 낱말들이 이름(굵게), 첫 숫자 낱말부터 값
  //   예) '발의 의원 180명' → ['발의 의원', '180명'], '87개 노선' → ['', '87개 노선']
  function factParts(text) {
    const words = text.split(' ');
    const at = words.findIndex((w) => /\d/.test(w));
    if (at <= 0) return ['', text];
    return [words.slice(0, at).join(' '), words.slice(at).join(' ')];
  }
  function openArticle(n, from) {
    const a = n === -1 ? LEAD : ALL[n];
    if (!a) return;
    current = a;
    if (from) opener = from;
    $('artArt').innerHTML = thumb(a, 640, 360);
    $('artCat').textContent = a.region ? `${tr(a.region)} · ${tr(a.cat)}` : tr(a.cat);
    $('artTitle').textContent = a.title;
    $('artMeta').textContent = a.outlet ? L(`${a.outlet} · ${shortDate(a.date)} 보도`, `${tr(a.outlet)} · reported ${shortDate(a.date)}`) : '';
    const parts = sentences(a.summary);
    // 첫 문장은 굵은 머리글, 나머지는 세 문장씩 문단으로 나눈다
    const rest = parts.slice(1);
    const paras = [];
    for (let i = 0; i < rest.length; i += 3) paras.push(rest.slice(i, i + 3).join(''));
    $('artText').innerHTML = `<p>${esc(parts[0])}</p>` + paras.map((t) => `<p>${esc(t)}</p>`).join('');
    $('artFigs').innerHTML = (a.figures || []).map((f) => { const [k, v] = factParts(String(f)); return `<li>${k ? `<b>${esc(k)}</b> ` : ''}${esc(v)}</li>`; }).join('');
    $('artFigs').hidden = !(a.figures || []).length;
    const href = safeHref(a.url);
    $('artLink').hidden = !href;
    if (href) $('artLink').href = href;
    $('artLink').setAttribute('aria-label', L(`${a.outlet} 원문 보기 (새 창)`, `Read the source at ${tr(a.outlet)} (new window)`));
    const list = groups[a.group] || [];
    const i = list.indexOf(a);
    $('artPrev').disabled = i <= 0;
    $('artNext').disabled = i < 0 || i >= list.length - 1;
    // 즐겨찾기 구역(favorites.js)에 지금 기사를 알린다
    document.dispatchEvent(new CustomEvent('kj:article', { detail: { url: href ? a.url : '', title: a.title } }));
    openDlg(dialog);
    dialog.scrollTop = 0;
    dialog.querySelector('.article__main').scrollTop = 0;
    $('artTitle').focus();
    if (a.url) read.add(a.url);
    store.set('yz-read', JSON.stringify([...read].slice(-300)));
    if (a.n >= 0) document.querySelector(`.kms-card[data-n="${a.n}"]`)?.classList.add('is-read');
    track('article_open', a.group);
  }
  const step = (delta) => {
    const list = groups[current?.group] || [];
    const next = list[list.indexOf(current) + delta];
    if (next) openArticle(next.n);
  };
  $('artPrev').addEventListener('click', () => step(-1));
  $('artNext').addEventListener('click', () => step(1));
  $('artClose').addEventListener('click', () => closeDlg(dialog));
  $('artLink').addEventListener('click', () => track('source_open', current?.group));
  dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDlg(dialog); });
  dialog.addEventListener('close', () => opener?.focus());
  dialog.addEventListener('keydown', (event) => {
    if (event.target.closest('a, button') && event.key.startsWith('Arrow')) return;
    if (event.key === 'j' || event.key === 'ArrowRight') step(1);
    if (event.key === 'k' || event.key === 'ArrowLeft') step(-1);
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('.kms-card__link, .kms-entry__link[data-n], #leadOpen, .lead__read');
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
    if (!term) { $('results').innerHTML = ''; $('searchStatus').textContent = L(`오늘 기사 ${ALL.length}건에서 찾습니다.`, `Searching ${ALL.length} stories from today.`); return; }
    const hit = ALL.filter((a) => `${a.title} ${a.summary} ${a.outlet} ${a.cat} ${a.region || ''} ${tr(a.outlet)} ${tr(a.cat)} ${tr(a.region)}`.toLowerCase().includes(term)).slice(0, 30);
    $('searchStatus').textContent = hit.length ? L(`${hit.length}건 찾음`, `${hit.length} found`) : L('맞는 기사가 없습니다. 다른 말로 찾아 보세요.', 'No matching stories. Try other words.');
    $('results').innerHTML = hit.map((a) => `<li><button type="button" class="kms-search__option" data-n="${a.n}"><b>${esc(a.title)}</b><small>${esc(a.region ? `${tr(a.region)} · ` : '')}${esc(tr(a.cat))} · ${esc(tr(a.outlet))}</small></button></li>`).join('');
  }
  const openSearch = () => {
    if (searchDialog.open || !ALL.length) return;
    dialog.open && dialog.close();
    openDlg(searchDialog);
    q.select();
    search();
    track('search_open');
  };
  searchBtn?.addEventListener('click', openSearch);
  $('searchClose').addEventListener('click', () => closeDlg(searchDialog));
  searchDialog.addEventListener('close', () => searchBtn?.focus());
  searchDialog.addEventListener('click', (event) => { if (event.target === searchDialog) closeDlg(searchDialog); });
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
  // 맨 위로 단추는 부드럽게 떠오르고, … 빠른 메뉴 단추는 그 자리를 내주며 위로 밀려 올라간다
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let topOn = false;
  let topTimer = 0;
  const showTop = (on) => {
    if (on === topOn) return;
    topOn = on;
    clearTimeout(topTimer);
    document.documentElement.classList.toggle('top-on', on);
    if (on) {
      toTop.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => toTop.classList.add('is-in')));
    } else {
      toTop.classList.remove('is-in');
      topTimer = setTimeout(() => { if (!topOn) toTop.hidden = true; }, calm.matches ? 0 : 320);
    }
  };
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleY(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    flashChapter(max > 0 ? scrollY / max : 0);
    showTop(scrollY >= innerHeight);
    let at = null;
    for (const id of ['it', 'general', 'regions']) { const box = $(id); if (box && !box.hidden && box.getBoundingClientRect().top < 140) at = id; }
    for (const a of document.querySelectorAll('.kms-nav a')) {
      if (a.getAttribute('href') === `#${at}`) a.setAttribute('aria-current', 'location');
      else if (a.getAttribute('aria-current') === 'location') a.removeAttribute('aria-current');
    }
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  addEventListener('resize', onScroll);
  // 진행 막대 장 구분(화면 왼쪽 세로): IT 브리핑(첫 화면 머리 포함) · 종합뉴스 · 지역
  // 마우스는 올리면 칸 이름과 위치가 뜨고 누르면 그 자리로 간다. 터치는 막대를 누른 채 끌면 이름이 따라오고, 손을 떼면 그 자리로 간다
  // 터치 화면은 스크롤하다 새 칸에 들어설 때 칸 이름을 잠깐 보인다
  const prog = $('readProg');
  const marks = $('readMarks');
  const tip = $('readTip');
  let chapters = [];
  let tipTimer = 0;
  let lastChapter = -1;
  const coarse = matchMedia('(hover: none), (pointer: coarse)');
  const layoutChapters = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    if (max <= 0) { chapters = []; marks.innerHTML = ''; return; }
    const at = (id) => { const box = $(id); return box && !box.hidden ? Math.min(1, Math.max(0, (box.getBoundingClientRect().top + scrollY - 120) / max)) : null; };
    const cuts = [['it', 0], ['general', at('general')], ['regions', at('regions')]].filter(([, x]) => x !== null);
    chapters = cuts.map(([id, x], i) => ({ id, from: x, to: i + 1 < cuts.length ? cuts[i + 1][1] : 1, name: $(id)?.querySelector('h2')?.firstChild?.textContent?.trim() || id }));
    marks.innerHTML = chapters.map((c, i) => `${i ? `<i style="top:${(c.from * 100).toFixed(2)}%"></i>` : ''}<b style="top:${(c.from * 100).toFixed(2)}%;height:${((c.to - c.from) * 100).toFixed(2)}%"></b>`).join('');
  };
  const chapterAt = (y) => chapters.findIndex((c) => y >= c.from && y <= c.to);
  const ratioOf = (event) => { const box = prog.getBoundingClientRect(); return Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)); };
  const showTip = (y, i) => {
    [...marks.querySelectorAll('b')].forEach((b, k) => b.classList.toggle('is-hover', k === i));
    if (i < 0) { tip.hidden = true; return; }
    const box = prog.getBoundingClientRect();
    tip.innerHTML = `${esc(chapters[i].name)}<small>${Math.round(y * 100)}%</small>`;
    tip.hidden = false;
    tip.style.top = `${Math.min(box.height - 40, Math.max(90, y * box.height))}px`;
  };
  const hideTip = (delay = 0) => {
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { tip.hidden = true; marks.querySelectorAll('b').forEach((b) => b.classList.remove('is-hover')); }, delay);
  };
  function flashChapter(y) {
    if (!coarse.matches || !chapters.length || prog.classList.contains('is-dragging')) return;
    const i = chapterAt(y);
    if (i === lastChapter) return;
    const first = lastChapter === -1;
    lastChapter = i;
    if (first || i < 0) return;
    showTip(y, i);
    hideTip(1200);
  }
  const jump = (y) => {
    const max = document.documentElement.scrollHeight - innerHeight;
    scrollTo({ top: y * max, behavior: calm.matches ? 'auto' : 'smooth' });
  };
  prog.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return;
    if (!chapters.length) layoutChapters();
    prog.setPointerCapture(event.pointerId);
    prog.classList.add('is-dragging');
    clearTimeout(tipTimer);
    const y = ratioOf(event);
    showTip(y, chapterAt(y));
  });
  prog.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' && !prog.classList.contains('is-dragging')) return;
    if (!chapters.length) layoutChapters();
    const y = ratioOf(event);
    showTip(y, chapterAt(y));
  });
  prog.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'mouse') { jump(ratioOf(event)); return; }
    if (!prog.classList.contains('is-dragging')) return;
    prog.classList.remove('is-dragging');
    jump(ratioOf(event));
    hideTip(900);
  });
  prog.addEventListener('pointercancel', () => { prog.classList.remove('is-dragging'); hideTip(); });
  prog.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') hideTip(); });
  // 화면 아래 가운데 고정 화살표: 지금 읽는 구역의 다음 구역 이름을 보이고, 누르면 그 구역으로 내려간다
  const STOPS = ['it', 'general', 'issues', 'regions'];
  const nextDesk = $('nextDesk');
  let nextTimer = 0;
  const updateNext = () => {
    nextTimer = 0;
    const stops = STOPS.map((id) => $(id)).filter((el) => el && !el.hidden && el.getClientRects().length);
    const line = innerHeight * 0.4;
    const foot = document.querySelector('.kms-footer');
    const nearEnd = foot && foot.getBoundingClientRect().top < innerHeight;
    const next = stops.find((el) => el.getBoundingClientRect().top > line);
    if (!next || nearEnd || document.documentElement.classList.contains('dlg-open')) { nextDesk.hidden = true; return; }
    nextDesk.hidden = false;
    nextDesk.href = '#' + next.id;
    const title = next.querySelector('h2');
    $('nextDeskT').textContent = (title?.childNodes[0]?.textContent || title?.textContent || '').trim();
  };
  const queueNext = () => { if (!nextTimer) nextTimer = requestAnimationFrame(updateNext); };
  addEventListener('scroll', queueNext, { passive: true });
  addEventListener('resize', queueNext);
  addEventListener('load', queueNext);
  nextDesk.addEventListener('click', (event) => {
    const target = document.querySelector(nextDesk.getAttribute('href'));
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    history.replaceState(history.state, '', nextDesk.getAttribute('href'));
  });
  addEventListener('resize', layoutChapters);
  addEventListener('load', layoutChapters);
  if ('ResizeObserver' in window) new ResizeObserver(() => layoutChapters()).observe(document.body);
  toTop.addEventListener('click', () => { scrollTo({ top: 0 }); $('main').focus({ preventScroll: true }); });


  // 오늘 꼭 볼 소식: 머리 막대 둘째 줄 왼쪽의 펼침 목록으로 옮긴다(스크립트가 없으면 본문에 그대로 보인다)
  const briefDrop = $('briefDrop');
  const briefBtn = $('briefBtn');
  const briefPanel = $('briefPanel');
  const subnav = document.querySelector('.kms-subnav');
  if (subnav) { subnav.prepend(briefDrop); briefDrop.classList.add('is-docked'); }
  const setBrief = (open) => {
    briefPanel.hidden = !open;
    briefBtn.setAttribute('aria-expanded', String(open));
  };
  setBrief(false);
  briefBtn.addEventListener('click', () => { setBrief(briefPanel.hidden); if (!briefPanel.hidden) track('brief_open', ''); });
  briefPanel.addEventListener('click', (event) => { if (event.target.closest('a')) setBrief(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !briefPanel.hidden) { setBrief(false); briefBtn.focus(); } });
  document.addEventListener('click', (event) => { if (!briefPanel.hidden && !briefDrop.contains(event.target)) setBrief(false); });

  // 맨 위로 단추 위의 … 단추: 바로가기·오늘의 경제 지표·뉴스레터를 한 판에 모아 연다
  const quickBtn = $('quickBtn');
  const quick = $('quickPanel');
  const setQuick = (open) => {
    quick.hidden = !open;
    quickBtn.setAttribute('aria-expanded', String(open));
    if (open) quick.querySelector('a, button')?.focus();
  };
  quickBtn.addEventListener('click', () => { setQuick(quick.hidden); if (!quick.hidden) track('quick_open', ''); });
  quick.addEventListener('click', (event) => {
    if (event.target.closest('a')) setQuick(false);
    if (event.target.closest('#quickClose')) { setQuick(false); quickBtn.focus(); }
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !quick.hidden) { setQuick(false); quickBtn.focus(); } });
  document.addEventListener('click', (event) => { if (!quick.hidden && !quick.contains(event.target) && !quickBtn.contains(event.target)) setQuick(false); });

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
    if (!EN) return issue;
    const [english, words] = await Promise.all([
      Promise.resolve(parse('issue-en')).then((own) => (own && own.date === date ? own : fetchJSON('/data/issues/en/' + date + '.json'))).catch(() => null),
      fetchJSON('/src/core/i18n-en.json').then((data) => data.text || {}).catch(() => ({}))
    ]);
    WORDS = words;
    return localize(issue, english && english.date === date ? english : null);
  }

  // 영어 번역본의 글을 한국어 호 위에 덧씌운다. 번역이 없는 칸은 한국어 그대로 남는다
  function localize(issue, en) {
    const d = structuredClone(issue);
    d.translated = !!en;
    if (!en) return d;
    const text = (value) => (typeof value === 'string' && value.trim() ? value : null);
    const put = (target, source, keys) => { for (const key of keys) if (target && source && text(source[key])) target[key] = source[key]; };
    const zip = (list, from, keys) => (from || []).forEach((x, i) => list && list[i] && put(list[i], x, keys));
    if (text(en.headline)) d.headline = en.headline;
    d.lead = d.lead || {};
    put(d.lead, en.lead, ['kicker', 'headline', 'standfirst']);
    zip(d.lead.facts, en.lead?.facts, ['t', 'v']);
    zip(d.briefs, en.briefs, ['k', 'm']);
    for (const key of ['it', 'national']) if (d[key] && Array.isArray(en[key]?.flow) && en[key].flow.length) d[key].flow = en[key].flow;
    if (d.regions?.summary) for (const [name, value] of Object.entries(en.regions?.summary || {})) if (text(value) && Object.hasOwn(d.regions.summary, name)) d.regions.summary[name] = value;
    const byUrl = en.articles || {};
    for (const list of [d.it?.items, d.national?.items, d.regions?.items]) for (const a of list || []) {
      const t = byUrl[a.url];
      if (!t) continue;
      put(a, t, ['title', 'summary']);
      if (Array.isArray(t.figures) && t.figures.length) a.figures = t.figures;
    }
    zip(d.nums, en.nums, ['k', 'v', 'd']);
    zip(d.agenda, en.agenda, ['t', 'cat']);
    for (const t of d.themes || []) if (text(en.themes?.[t.id])) t.title = en.themes[t.id];
    if (text(en.notes)) d.notes = en.notes;
    if (Array.isArray(en.limits) && en.limits.length) d.limits = en.limits;
    return d;
  }

  function render(d) {
    const push = (group, items) => (items || []).map((a) => { const x = { ...a, group, n: ALL.length }; ALL.push(x); return x; });
    // IT 항목이 없는 지난 호는 전국 뉴스의 과학·IT 기사를 IT 브리핑에 보인다
    const itSource = d.it?.items?.length ? d.it.items : (d.national?.items || []).filter((a) => a.cat === '과학·IT');
    const it = push('it', itSource);
    const nat = push('national', d.national?.items);
    const regionItems = push('region', d.regions?.items);

    $('leadToday').textContent = EN
      ? `${dateLabel(d.date)} · Published 6 a.m. KST · ${ALL.length} stories${VIEWING_PAST ? ' · past issue' : ''}${d.translated ? '' : ' · English translation not available for this issue, showing Korean'}`
      : `${dateLabel(d.date)} · 오전 6시 발행 · 기사 ${ALL.length}건${VIEWING_PAST ? ' · 지난 호' : ''}`;
    const lead = d.lead || {};
    $('leadArt').innerHTML = `<span class="photo">${art(lead.headline || d.headline, '#1f6fb2', 800, 350)}</span>`;
    $('leadKicker').textContent = lead.kicker || '';
    $('leadKicker').hidden = !lead.kicker;
    // 머리기사의 사진·출처·원문 주소는 호가 적어 둔 lead.url 기사에서만 가져온다. 없으면 패턴 그림만 보인다
    const leadSource = lead.url ? [...(d.themes || []).flatMap((t) => t.articles || []), ...ALL].find((a) => a.url === lead.url) : null;
    const leadSrc = leadSource ? safeHref(leadSource.url) : '';
    LEAD = {
      n: -1, group: 'lead', cat: lead.kicker || '', title: lead.headline || d.headline,
      summary: String(lead.standfirst || '').split('\n').join(' '),
      outlet: leadSrc ? leadSource.outlet : '', date: leadSrc ? leadSource.date : '', url: leadSrc ? leadSource.url : '',
    };
    $('leadH').innerHTML = `<button type="button" class="lead__link" id="leadOpen" aria-haspopup="dialog" data-n="-1">${esc(lead.headline || d.headline)}</button>`;
    $('leadStand').textContent = String(lead.standfirst || '').split('\n')[0];
    $('leadFacts').innerHTML = (lead.facts || []).slice(0, 3).map((f) => `<li><span>${esc(f.t)}</span><b>${esc(f.v)}</b></li>`).join('');
    $('leadFacts').hidden = !(lead.facts || []).length;
    $('leadCap').textContent = leadSrc ? `${tr(leadSource.outlet)} · ${shortDate(leadSource.date)}` : '';
    $('leadActions').innerHTML = (lead.standfirst ? `<button type="button" class="kms-btn lead__read" data-n="-1" aria-haspopup="dialog">${L('요약 읽기', 'Read summary')}</button>` : '')
      + (leadSrc ? `<a class="kms-btn kms-btn--outline" href="${esc(leadSrc)}" target="_blank" rel="noopener">${L('원문 보기', 'Original')} <span aria-hidden="true">↗</span></a>` : '');
    $('briefs').innerHTML = (d.briefs || []).map((b, i) => {
      const href = safeHref(b.href);
      const title = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(b.k)}</a>` : `<b>${esc(b.k)}</b>`;
      return `<li><span class="kms-numbered__num">${String(i + 1).padStart(2, '0')}</span>${title}<p>${esc(b.m)}</p></li>`;
    }).join('');
    $('briefPeek').textContent = d.briefs?.[0]?.k ? `01 ${d.briefs[0].k}` : '';
    $('briefDrop').hidden = !(d.briefs || []).length && !(d.agenda || []).length;


    $('itFlow').textContent = sentences((d.it?.flow || [])[0])[0];
    $('natFlow').textContent = sentences((d.national?.flow || [])[0])[0];
    $('it').hidden = !it.length;
    renderDesk('it', $('itChips'), $('itCards'), it);
    renderDesk('national', $('natChips'), $('natCards'), nat);
    $('general').hidden = !nat.length;
    renderRegions(d.regions?.summary, regionItems);

    $('nums').innerHTML = (d.nums || []).map((x) => `<div class="kms-facts__item"><dt>${esc(x.k)}</dt><dd>${esc(x.v)}</dd><dd class="dir dir--${x.dir === 'down' ? 'down' : x.dir === 'up' ? 'up' : 'flat'}">${esc(x.d)}</dd></div>`).join('');
    const agendaLinks = agendaSources(d.agendaSrc);
    $('agenda').innerHTML = (d.agenda || []).slice(0, 6).map((x) => {
      const href = agendaHref(x.t, agendaLinks);
      const text = href ? `<a class="agenda__link" href="${esc(href)}" target="_blank" rel="noopener">${esc(x.t)}</a>` : esc(x.t);
      return `<li class="agenda__item"><span class="agenda__when">${esc(x.day)} ${esc(tr(x.dow))}<i>${esc(tr(x.cat))}</i></span><span class="agenda__what">${text}</span></li>`;
    }).join('');
    // 일정은 따로 띠를 두지 않고 '오늘 꼭 볼 소식' 펼침 아래에 모은다(사용자 지시 2026-12-10)
    $('briefAgendaBox').hidden = !(d.agenda || []).length;
    // … 빠른 메뉴에서도 이슈 추적을 계속 볼 수 있게 발행 때 채운 목록을 옮겨 담는다
    $('quickThemes').innerHTML = [...$('themes').children].map((li) => {
      const link = li.querySelector('a');
      return link ? `<li><a href="${esc(link.getAttribute('href'))}">${esc(link.querySelector('b')?.textContent || link.textContent)}</a><span>${esc(link.querySelector('.themes__status')?.textContent || '')}</span></li>` : '';
    }).join('');
    $('quickNums').innerHTML = (d.nums || []).slice(0, 3).map((x) => `<li><span>${esc(x.k)}</span><b>${esc(x.v)}</b></li>`).join('');
    $('notes').textContent = d.notes || '';
    $('footEdition').textContent = L(`대한민국 조간 · ${dateLabel(d.date)}호`, `Korea Jogan · ${dateLabel(d.date)} issue`);

    // 찾기 창: 이슈 추적을 먼저 보이고, 그 아래 오늘 기사 제목에 여러 번 나온 짧은 낱말을 추천 키워드로 보인다
    $('searchThemes').innerHTML = [...$('themes').children].map((li) => {
      const link = li.querySelector('a');
      return link ? `<li><a href="${esc(link.getAttribute('href'))}">${esc(link.querySelector('b')?.textContent || link.textContent)}<span>${esc(link.querySelector('.themes__status')?.textContent || '')}</span></a></li>` : '';
    }).join('');
    $('searchThemes').hidden = $('searchThTitle').hidden = !$('searchThemes').children.length;
    $('searchChips').innerHTML = keywords(ALL, EN).map((c) => `<li><button type="button" class="chip">${esc(c)}</button></li>`).join('');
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

  // 영어 화면에서 번역본이 없는 한국어 자료 글(확인 못 한 것·이슈 추적 최근 기록)은 영어 안내로 바꾸거나 숨긴다
  function englishLeftovers(d) {
    const ko = /[가-힣]/;
    const list = $('limits');
    if (list) {
      const rows = (d.limits || []).filter((x) => typeof x === 'string' && !ko.test(x));
      list.removeAttribute('lang');
      list.innerHTML = rows.length
        ? rows.map((x) => `<li>${esc(x)}</li>`).join('')
        : '<li>The detailed notes for this issue are in Korean only. Switch to KO to read them.</li>';
      if ($('footLimitCount')) $('footLimitCount').textContent = rows.length ? `(${rows.length})` : '';
    }
    for (const p of document.querySelectorAll('#themes li > p')) if (ko.test(p.textContent)) p.hidden = true;
  }

  async function boot() {
    const started = performance.now();
    let ok = false;
    try {
      setupMetrics();
      D = await loadIssue();
      render(D);
      queueNext();
      if (EN) englishLeftovers(D);
      ok = true;
    } catch (error) {
      $('leadToday').textContent = L('호를 불러오지 못했습니다. 새로 고침해 주세요. 아래 요약은 계속 읽을 수 있습니다.', 'Could not load the issue. Please refresh; the summary below is still readable.');
    } finally {
      clearTimeout(window.kjLoadTimer);
      document.documentElement.dataset.loadState = ok ? 'ready' : 'error';
      releaseBootCover();
    }
    trackLoad(ok, Math.round(performance.now() - started));
    trackView(ok ? D.date : '', ok && VIEWING_PAST);
    if (ok) { trackSections(); document.documentElement.classList.add('photos-wait'); loadPhotos(D.date); }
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

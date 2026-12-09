'use strict';
// IT 브리핑과 전국 뉴스. 같은 그리기 함수로 두 구역(#itNews, #national)을 따로 그린다

// 기사 카드 그림. 디자인 가이드의 육각 표시를 아이소메트릭 블록으로 쌓은 장식이며 분야마다 색이 다르다
const ART_COLORS = {
  'AI': '#7c3aed', '보안·개인정보': '#dc2626', '반도체·기기': '#0d9488', '통신·정책': '#2563eb',
  '플랫폼·서비스': '#ea580c', '개발·오픈소스': '#16a34a', '과학·IT': '#0891b2', '사회': '#4f46e5', '안보·외교': '#0369a1',
  '사건·안전': '#be123c', '생활·물가': '#d97706', '문화·스포츠': '#db2777', '날씨·재난': '#0891b2',
};
const ART_SPARE = ['#7c3aed', '#0d9488', '#2563eb', '#ea580c', '#db2777', '#16a34a', '#0891b2', '#d97706'];

function artHash(text) {
  let h = 2166136261;
  for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function artColor(category) {
  return ART_COLORS[category] || ART_SPARE[artHash(category) % ART_SPARE.length];
}

function mixHex(hex, other, share) {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(other.slice(1), 16);
  const ch = (shift) => Math.round(((a >> shift) & 255) * share + ((b >> shift) & 255) * (1 - share));
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
}

// 같은 제목이면 늘 같은 그림이 나오도록 제목으로 난수를 정한다
// 요소 수를 늘리지 않게 SVG를 data: 주소의 그림 한 장으로 넣는다. 바탕색은 감싼 칸이 화면 모드에 맞춰 칠한다
function cubeArt(seedText, color, width = 320, height = 200) {
  let seed = artHash(seedText) || 1;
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
  const faces = {
    t: mixHex(color, '#ffffff', 0.62), l: color, r: mixHex(color, '#000000', 0.66),
    at: '#ffffff', al: mixHex(color, '#ffffff', 0.3), ar: mixHex(color, '#ffffff', 0.45),
  };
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
  const box = document.createElement('span');
  box.className = 'kj-art';
  box.setAttribute('aria-hidden', 'true');
  box.style.setProperty('--c', color);
  const img = document.createElement('img');
  img.alt = '';
  img.width = width;
  img.height = height;
  img.decoding = 'async';
  img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  box.append(img);
  return box;
}
window.kjCubeArt = (text, category) => cubeArt(text, artColor(category));

function itEdition() {
  if (D.it && D.it.items.length) return D.it;
  const items = D.national ? D.national.items.filter((i) => i.cat === '과학·IT') : [];
  return items.length ? { flow: [], items } : null;
}

// 한 화면에 IT 브리핑을 먼저, 그 아래 종합뉴스를 잇는다. 머리 메뉴와 위치 표시는 지금 읽는 구역을 따른다
function markNewsView(view) {
  if (document.body.dataset.reading === view) return;
  document.body.dataset.reading = view;
  $('paperSection').textContent = view === 'it' ? 'IT 브리핑' : '종합뉴스';
  document.querySelectorAll('[data-view-tab]').forEach((link) => {
    if (link.dataset.viewTab === view) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

function setupNewsView() {
  const hasIt = Boolean(itEdition());
  $('itNews').hidden = !hasIt;
  if (hasIt) renderNational('it');
  renderNational('national');
  document.querySelector('[data-view-tab="it"]')?.closest('li')?.toggleAttribute('hidden', !hasIt);
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-view-tab]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    track('view-tab', link.dataset.viewTab);
    // IT 브리핑은 지면 맨 위라 고정 머리 아래로 가리지 않게 맨 위로 올린다
    if (link.dataset.viewTab !== 'it') return;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(history.state, '', link.hash);
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
}

let newsPlaybackController;
// IT 브리핑은 읽는 도중 넘어가지 않게 자동 넘김을 기본으로 끈다(독자가 켜면 유지)
let itAutoplayPreference = false;

function renderNational(view) {
  const it = view === 'it';
  if (it) newsPlaybackController?.abort();
  const N = it ? itEdition() : D.national;
  // 두 구역의 요소 id는 앞머리만 다르다(it…, nat…)
  const prefix = it ? 'it' : 'nat';
  const part = (name) => $(prefix + name);
  const section = it ? $('itNews') : $('national');
  // 독자가 고른 관심 분야가 있으면 그 분야를 앞에 둔다(reader-kit.js, 브라우저에만 저장)
  const order = it ? (window.kjReader?.itOrder(IT_CATS) || IT_CATS) : NAT_CATS;
  const name = it ? 'IT' : '전국';
  section.hidden = false;
  part('Flow').hidden = !N?.flow?.length;
  if (!N) {
    part('Meta').textContent = '수록 기사 0건';
    part('Category').closest('.nat-mobile-tools').hidden = true;
    part('Ctrl').replaceChildren();
    const empty = el('p', { class: 'nat-empty' }, '이 호에는 ' + name + ' 기사가 없습니다. ');
    empty.append(el('a', { href: it ? '#home' : '/archive/' }, it ? '종합뉴스 읽기' : '지난 호 보기'));
    part('List').replaceChildren(empty);
    return;
  }
  part('Category').closest('.nat-mobile-tools').hidden = false;
  const categoryCount = new Set(N.items.map((item) => item.cat)).size;
  part('Meta').textContent = N.items.length + '건 · ' + (it ? categoryCount + '개 분야' : asOfText());
  const flow = part('Flow');
  flow.hidden = !N.flow.length;
  flow.textContent = '';
  flow.append(el('summary', {}, '오늘의 흐름 ' + N.flow.length + '가지'));
  const ol = el('ol');
  N.flow.forEach((t) => ol.append(el('li', {}, t)));
  flow.append(ol);
  responsiveDisclosure(flow);

  const cats = ['전체'].concat(order.filter((c) => N.items.some((i) => i.cat === c)));
  const ctrl = part('Ctrl');
  const selectCategory = (category) => {
    if (newsCat[view] === category) return;
    newsCat[view] = category;
    renderNational(view);
  };
  const mobileCategory = part('Category');
  if (!ctrl.childNodes.length) {
    cats.forEach((c) => {
      const n = c === '전체' ? N.items.length : N.items.filter((i) => i.cat === c).length;
      const b = el('button', { class: 'kj-chip', type: 'button', 'aria-pressed': String(c === newsCat[view]) }, c + ' ');
      b.append(el('span', { class: 'kj-count' }, String(n)));
      b.dataset.category = c;
      b.addEventListener('click', () => selectCategory(c));
      mobileCategory.append(el('option', { value: c }, c + ' · ' + n + '건'));
      ctrl.append(b);
    });
  }
  ctrl.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.category === newsCat[view])));
  mobileCategory.value = newsCat[view];
  mobileCategory.onchange = () => selectCategory(mobileCategory.value);
  const box = part('List');
  const sorted = N.items.filter((i) => newsCat[view] === '전체' || i.cat === newsCat[view])
    .sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat));
  // 전체 지면에서는 한 분야가 첫 목록을 채우지 않도록 분야별 첫 기사를 앞에 둔다
  const seen = new Set();
  const leadItems = [];
  const remaining = [];
  sorted.forEach((item) => {
    (seen.has(item.cat) ? remaining : leadItems).push(item);
    seen.add(item.cat);
  });
  const list = leadItems.concat(remaining);
  part('Jump').hidden = list.length < 2;
  if (it && N.items.length > 1) {
    const indexLink = el('a', { class: 'nat-index-link', href: '#' + prefix + 'ChooserTitle' }, '기사 목록 ↓');
    indexLink.inert = list.length < 2;
    part('Meta').append(indexLink);
  }
  box.replaceChildren();
  box.classList.toggle('nat-board--single', list.length < 2);
  if (!list.length) {
    box.append(el('p', {}, '이 분야에 표시할 뉴스가 없습니다.'));
    return;
  }

  const reading = el('div', { id: prefix + 'Article', class: 'nat-reading' });
  const headlines = el('ul', { id: prefix + 'Headlines', class: 'nat-headlines' });
  const buttons = [];
  let illustration;
  if (it) {
    illustration = el('figure', { class: 'nat-cover-art' });
    illustration.append(cubeArt(list[0].title, artColor(list[0].cat)));
  }
  let current = 0;
  let playback;
  const deck = el('div', { class: 'nat-deck', role: 'group', 'aria-label': 'IT 브리핑 기사' });
  const articles = new Map();
  const previous = el('button', { type: 'button', 'aria-label': '이전 기사' });
  const next = el('button', { type: 'button', 'aria-label': '다음 기사' });
  const toggle = el('button', { type: 'button', class: 'nat-playback' });
  const position = el('span', { class: 'nat-position' });
  const pager = el('div', { class: 'nat-pager', role: 'group', 'aria-label': '기사 이동' });
  previous.append(svgIcon('m14 6-6 6 6 6'));
  next.append(svgIcon('m10 6 6 6-6 6'));
  if (it) pager.append(toggle);
  pager.append(previous, position, next);

  function articleFor(item) {
    const label = item.cat + (item.region && item.region !== '전국' ? ' · ' + item.region : '');
    const article = newsItem(item, label, { byline: true });
    const title = article.querySelector('h3');
    const link = title.querySelector('a');
    const actions = el('div', { class: 'nat-actions' });
    if (link) {
      title.textContent = item.title;
      link.className = 'nat-original';
      link.textContent = '기사 원문 보기';
      link.setAttribute('aria-label', item.title + ' 기사 원문 보기');
      link.append(svgIcon('M13 5h6v6M19 5l-9 9M11 5H5v14h14v-6'));
      actions.append(link);
    }
    article.append(actions);
    if (it) {
      const head = el('header', { class: 'nat-cover-head' });
      const body = el('div', { class: 'nat-cover-body' });
      head.append(article.querySelector('.kj-newscard__cat'), title);
      body.append(...article.childNodes);
      article.append(head, el('div', { class: 'nat-cover-size', 'aria-hidden': 'true' }), body);
    }
    return article;
  }
  function select(index, focusTitle = false, manual = false) {
    current = index;
    if (manual && playback) { itAutoplayPreference = false; playback.pause(); }
    const selected = list[index];
    let active;
    if (it) {
      for (const [item, wrapper] of articles) {
        const chosen = item === selected;
        wrapper.inert = !chosen;
        wrapper.toggleAttribute('data-selected', chosen);
        wrapper.removeAttribute('id');
        wrapper.querySelector('h3').removeAttribute('id');
        wrapper.querySelector('article').removeAttribute('aria-labelledby');
      }
      active = articles.get(selected);
      active.id = prefix + 'Article';
      active.querySelector('.nat-cover-size').after(illustration);
    } else {
      reading.replaceChildren(articleFor(selected));
      active = reading;
    }
    const title = active.querySelector('h3');
    title.id = prefix + 'ArticleTitle';
    title.tabIndex = -1;
    active.querySelector('.kj-newscard').setAttribute('aria-labelledby', title.id);
    if (list.length > 1 || (it && N.items.length > 1)) {
      if (!it) active.querySelector('.nat-actions').append(pager);
      position.replaceChildren(el('span', { 'aria-hidden': 'true' }, (index + 1) + ' / ' + list.length),
        el('span', { class: 'paper-state' }, list.length + '건 중 ' + (index + 1) + '번째 기사'));
      previous.disabled = list.length === 1 || (!it && index === 0);
      next.disabled = list.length === 1 || (!it && index === list.length - 1);
      if (list.length > 1 && (manual || !it)) expandFor(buttons[index].parentElement);
    }
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    document.dispatchEvent(new CustomEvent('kj:news-select', { detail: { view, item: selected, index, article: active, manual } }));
    if (focusTitle) {
      title.focus({ preventScroll: true });
      const bounds = title.getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > window.innerHeight) title.scrollIntoView({ block: 'start' });
    }
  }
  function step(by, manual) {
    select((current + by + list.length) % list.length, !it, manual);
  }
  previous.addEventListener('click', () => step(-1, true));
  next.addEventListener('click', () => step(1, true));
  if (it) {
    N.items.forEach((item) => {
      const wrapper = el('div', { class: 'nat-reading' });
      wrapper.inert = true;
      wrapper.append(articleFor(item));
      articles.set(item, wrapper);
      deck.append(wrapper);
    });
    box.append(deck);
    if (N.items.length > 1) {
      part('Meta').append(pager);
      toggle.disabled = list.length < 2;
      newsPlaybackController = new AbortController();
      playback = editionPlayback(section, deck, toggle, () => step(1, false), newsPlaybackController.signal, itAutoplayPreference);
      playback.setAvailable(list.length > 1);
      if (list.length > 1) {
        deck.tabIndex = 0;
        deck.setAttribute('aria-roledescription', '캐러셀');
        setupSlideGestures(deck, deck, () => true, (by) => step(by, true), () => {
          itAutoplayPreference = false;
          playback.pause();
        }, newsPlaybackController.signal);
      }
      toggle.addEventListener('click', () => { itAutoplayPreference = toggle.getAttribute('aria-pressed') === 'true'; });
    }
    // 브리핑을 다 읽은 자리에서 바로 받아보기로 이어 준다(받아보기 안내가 있는 지면만)
    if ($('readerSubscribe')) {
      box.append(el('a', { class: 'nat-subscribe', href: '#readerSubscribe', 'data-reader-subscribe': 'it' }, '이 IT 브리핑을 매일 아침 6시에 받아보기'));
    }
  } else box.append(reading);
  if (list.length > 1) {
    const chooser = el('section', { class: 'nat-chooser', 'aria-labelledby': prefix + 'ChooserTitle' });
    const chooserTitle = el('h3', { id: prefix + 'ChooserTitle', tabindex: '-1' }, '기사 목록');
    chooserTitle.append(el('span', { class: 'nat-total' }, list.length + '건'));
    chooser.append(chooserTitle, headlines);
    box.append(chooser);
    list.forEach((item, index) => {
      const row = el('li');
      const button = el('button', { class: 'nat-headline', type: 'button', 'aria-controls': reading.id, 'aria-pressed': 'false' });
      const meta = el('span', { class: 'nat-headline__meta' });
      meta.append(el('span', {}, item.cat + ' · ' + item.outlet), el('span', { class: 'nat-headline__state', 'aria-hidden': 'true' }, '읽는 중'));
      button.append(cubeArt(item.title, artColor(item.cat)), meta, el('strong', {}, item.title));
      button.addEventListener('click', () => select(index, true, true));
      buttons.push(button);
      row.append(button);
      headlines.append(row);
    });
    collapse(headlines, { limit: it ? 6 : 5, noun: '건', start: true });
  }
  // 읽음 표시·이어 읽기·단축키가 같은 목록과 이동 함수를 쓴다(reader-kit.js, palette.js)
  document.dispatchEvent(new CustomEvent('kj:news', { detail: { view, list, buttons, select: (index) => select(index, true, true), step: (by) => step(by, true) } }));
  select(0);
}

// 다른 날짜로 여는 예전 주소에도 그 호의 정적 지면과 같은 자료를 쓴다
async function showEditionWeather(issue) {
  const issueDate = issue.date;
  const section = $('weatherSpread');
  if (!section) return;
  if (section.dataset.issueDate === issueDate) {
    section.hidden = !section.querySelector('.weather-spread__source[href]');
    return;
  }
  section.hidden = true;
  const editions = await fetchJSON('data/edition-weather.json');
  const report = editions[issueDate];
  if (!report || !issue.national?.items?.some((item) => item.url === report.url)) return;

  const url = safeSourceHref(report.url);
  if (!url) return;
  const field = (name) => section.querySelector('.weather-spread__' + name);
  const date = el('time', { datetime: issueDate }, longDate(issueDate) + '호');
  field('meta').replaceChildren(date, report.region ? ' · ' + report.region : '');
  field('summary').textContent = report.headline;
  field('facts').replaceChildren(...report.facts.map((fact) => el('li', {}, fact)));
  const source = field('source');
  source.href = url;
  const sourceDate = el('time', { datetime: report.sourceDate }, longDate(report.sourceDate) + ' 보도');
  source.replaceChildren(report.outlet + ' 원문 · ', sourceDate);
  section.dataset.issueDate = issueDate;
  section.hidden = false;
}

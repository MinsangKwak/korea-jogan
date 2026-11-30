'use strict';
// 여러 컴포넌트가 함께 쓰는 DOM 조각: 요소 생성, 목록 접기, 아이콘, 출처, 뉴스 항목

function el(tag, attrs, text) {
  const n = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v));
  if (text !== undefined) n.textContent = text;
  return n;
}

// 기사 데이터의 원문 주소는 절대 HTTP(S) 주소로만 연결한다
// 정적 페이지(build_discovery.safe_url)와 같은 규칙: 유니코드 공백·제어·서식 문자와 호스트의 %는 받지 않는다
function safeSourceHref(value) {
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#%]+(?:[/?#]|$)/i.test(value) || /[\\\u0000-\u0020\u007f\p{Z}\p{C}]/u.test(value)) return '';
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? value : '';
  } catch {
    return '';
  }
}

function newsSourceLink(value, title, attributes = {}) {
  const href = safeSourceHref(value);
  if (!href) return el('span', attributes.lang ? { lang: attributes.lang } : {}, title);
  return el('a', { ...attributes, href, ...(attributes.target === '_blank' ? { rel: 'noopener noreferrer' } : {}) }, title);
}

// 화면 크기별 기본 펼침과 사용자가 고른 상태를 따로 기억한다
const responsiveDisclosures = new WeakSet();
function responsiveDisclosure(details, options = {}) {
  if (!details || responsiveDisclosures.has(details)) return details;
  responsiveDisclosures.add(details);
  const media = window.matchMedia('(min-width: ' + ((options.breakpoint ?? 900) + 1) + 'px)');
  const states = { wide: options.wideOpen !== false, narrow: options.narrowOpen === true };
  let mode = media.matches ? 'wide' : 'narrow';
  details.open = states[mode];
  details.addEventListener('toggle', () => { states[mode] = details.open; });
  media.addEventListener('change', () => {
    states[mode] = details.open;
    mode = media.matches ? 'wide' : 'narrow';
    details.open = states[mode];
  });
  return details;
}

// 긴 요약은 첫 결론과 나머지 설명을 나눠 읽는다. 원문 문자열의 순서와 내용은 유지한다
function readingText(text, className = '') {
  const p = el('p', { class: ('kj-reading ' + className).trim() });
  const value = String(text || '');
  const match = value.length > 100 && /다[.!?]\s+/.exec(value);
  if (!match) { p.textContent = value; return p; }
  const end = match.index + match[0].length;
  p.append(el('strong', { class: 'kj-reading__lead' }, value.slice(0, end)), el('span', { class: 'kj-reading__detail' }, value.slice(end)));
  return p;
}

// 목록 항목이 COLLAPSE_AT개를 넘으면 앞의 몇 개만 보이고, 목록 바로 뒤 '더보기' 단추로 펼친다
// 같은 목록을 다시 그린 뒤 또 불러도 된다. 펼침 상태는 목록의 data-open에 남는다
const COLLAPSE_AT = 3;
let collapseSeq = 0;
function collapse(list, opts = {}) {
  const limit = opts.limit || COLLAPSE_AT;
  const items = Array.from(list.children);
  let bar = list.nextElementSibling && list.nextElementSibling.classList.contains('kj-more') ? list.nextElementSibling : null;
  if (items.length <= limit) {
    items.forEach((x) => { x.hidden = false; });
    if (bar) bar.remove();
    return;
  }
  if (!list.id) list.id = 'cl' + (++collapseSeq);
  if (!bar) {
    bar = el('div', { class: 'kj-more' + (opts.start ? ' kj-more--start' : '') });
    const btn = el('button', { class: 'kj-btn kj-btn--secondary', type: 'button', 'aria-controls': list.id });
    btn.addEventListener('click', () => {
      const open = list.dataset.open !== '1';
      list.dataset.open = open ? '1' : '';
      applyCollapse(list, bar, limit, opts.noun || '건');
      track('more', (opts.name || list.id) + (open ? ' 펼침' : ' 접음'));
      // 접을 때 목록 머리가 화면 위로 지나갔으면 목록 처음으로 돌아간다
      if (!open && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
    });
    bar.append(btn);
    list.after(bar);
  }
  applyCollapse(list, bar, limit, opts.noun || '건');
}

function applyCollapse(list, bar, limit, noun) {
  const open = list.dataset.open === '1';
  const items = Array.from(list.children);
  items.forEach((x, i) => { x.hidden = !open && i >= limit; });
  const btn = bar.querySelector('button');
  btn.textContent = '';
  btn.append(document.createTextNode(open ? '접기' : '더보기 (' + (items.length - limit) + noun + ')'), svgIcon('M6 9l6 6 6-6'));
  btn.setAttribute('aria-expanded', String(open));
}

// 접힌 목록 안의 항목으로 바로 가야 할 때(전체 메뉴, 홈 카드) 그 목록을 펼친다
function expandFor(item) {
  const list = item.parentElement;
  if (!item.hidden || !list) return;
  const bar = list.nextElementSibling;
  if (bar && bar.classList.contains('kj-more')) bar.querySelector('button').click();
}

function svgIcon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}

// 이름 · 기준 · 값 목록(kj-kv)
function kvRows(ul, rows) {
  rows.forEach((r) => {
    const li = el('li');
    li.append(el('span', { class: 'k' }, r.k));
    if (r.m) li.append(el('span', { class: 'm' }, r.m));
    li.append(el('span', { class: 'v' }, r.v));
    ul.append(li);
  });
}

// 오류 신고는 GitHub 이슈 양식으로 연다. 호 날짜와 위치를 미리 채운다
function reportUrl(where) {
  const q = new URLSearchParams({ template: 'correction.yml', title: ('[오류] ' + D.date + ' ' + where).trim(), issue: D.date });
  if (where) q.set('where', where);
  return REPO + '/issues/new?' + q.toString();
}

// 출처는 네이티브 details로 접어 두고 누르면 펼친다
function srcDisclosure(s, where) {
  const det = el('details', { class: 'kj-src' });
  det.append(el('summary', {}, '출처 · ' + s.name.split(' ')[0]));
  const panel = el('div', { class: 'kj-src__panel' });
  const dl = el('dl');
  [['기관', s.name], ['확인 자료', s.title], ['발표일', s.pub], ['기준', s.base]].forEach(([a, b]) => dl.append(el('dt', {}, a), el('dd', {}, b || '미확인')));
  dl.append(el('dt', {}, '링크'));
  const dd = el('dd');
  dd.append(safeSourceHref(s.url) ? newsSourceLink(s.url, '원문 열기', { target: '_blank' }) : el('span', {}, '원문 주소 미확인'));
  dl.append(dd);
  panel.append(dl);
  if (where) {
    const rep = el('a', { class: 'report', href: reportUrl(where), target: '_blank', rel: 'noopener' }, '이 숫자 오류 신고');
    rep.addEventListener('click', () => track('report', where));
    panel.append(rep);
  }
  det.append(panel);
  det.addEventListener('toggle', () => { if (det.open) track('src-open', s.name); });
  return det;
}

function gradeBadge(g) {
  const s = el('span', { class: 'kj-grade kj-grade--' + String(g).toLowerCase(), title: '출처 신뢰도 ' + g });
  s.append(el('b', {}, g), document.createTextNode('신뢰도'));
  return s;
}

// 기사에 등장한 구체적인 쟁점만 자료실의 공개 주제나 검색 결과와 잇는다.
const ARTICLE_LAW_TOPICS = [
  { words: /전세\s*보증금|임차권\s*등기|(?:임대|임차|월세|전세|세입자).{0,24}보증금\s*반환|보증금\s*반환.{0,24}(?:임대|임차|월세|전세|세입자)/, label: '임대차 보증금', route: '?issue=rental-deposit' },
  { words: /퇴직금|평균\s*임금/, label: '퇴직금 산정', route: '?issue=retirement-pay' },
  { words: /휴대폰.{0,22}청약\s*철회|통신.{0,22}청약\s*철회/, label: '통신계약 청약철회', route: '?issue=mobile-contract' },
  { words: /개인\s*정보.{0,12}유출|CCTV.{0,8}열람/i, label: '개인정보 제공·유출', route: '?issue=personal-information' },
  { words: /수술.{0,8}동의|의사.{0,8}설명\s*의무/, label: '환자 설명과 동의', route: '?issue=medical-consent' },
  { words: /직무\s*발명/, label: '직무발명 보상', route: '?issue=employee-invention' },
  { words: /집행\s*정지/, exclude: /(?:형|강제|민사)\s*집행\s*정지/, label: '집행정지', route: '?theme=administration&q=집행정지' },
];

function attachEditionLink(article, articleUrl) {
  const pair = window.newsCaseEdition?.find(articleUrl, D?.date);
  if (!pair) return false;
  const target = new URLSearchParams({ theme: pair.theme, q: pair.caseNumber });
  const anchor = article.querySelector('.article-law-link') || el('a', { class: 'article-law-link' });
  anchor.href = '/law/?' + target;
  anchor.textContent = '기사와 함께 읽는 판례 · ' + pair.caseNumber;
  if (!anchor.parentNode) article.append(anchor);
  return true;
}

window.addEventListener('news-case-ready', () => {
  document.querySelectorAll('.kj-newscard').forEach(article => {
    const source = article.querySelector('.nat-original, h3 a');
    if (source) attachEditionLink(article, source.getAttribute('href'));
  });
});

function newsItem(it, label, { byline = false } = {}) {
  const a = el('article', { class: 'kj-newscard' });
  const cat = el('span', { class: 'kj-newscard__cat' });
  cat.append(el('span', { class: 'news-category' }, label));
  if (byline) {
    cat.append(el('span', { class: 'nat-outlet' }, it.outlet),
      el('time', { datetime: it.date }, it.date.replaceAll('-', '. ')));
  }
  if (!it.body_read) cat.append(el('span', { class: 'kj-badge kj-badge--muted' }, '본문 미확인'));
  a.append(cat);
  const h = el('h3');
  h.append(newsSourceLink(it.url, it.title, { target: '_blank' }));
  a.append(h, readingText(it.summary));
  if (it.figures && it.figures.length) {
    const f = el('ul', { class: 'kj-figs', 'aria-label': '기사 속 수치' });
    it.figures.forEach((x) => f.append(el('li', {}, x)));
    a.append(f);
  }
  const src = el('div', { class: 'kj-newscard__src' });
  if (!byline) src.append(el('span', {}, it.outlet + ' · ' + it.date.slice(5).replace('-', '/')));
  if (it.figure_source) src.append(el('span', {}, '수치 출처 ' + it.figure_source));
  if (src.childElementCount) a.append(src);
  if (attachEditionLink(a, it.url)) return a;
  const material = [it.title, it.summary].join(' ');
  const topic = ARTICLE_LAW_TOPICS.find((item) => item.words.test(material) && !item.exclude?.test(material));
  if (topic) {
    a.append(el('a', { class: 'article-law-link', href: '/law/' + topic.route }, '같은 주제의 판례 · ' + topic.label));
  }
  return a;
}

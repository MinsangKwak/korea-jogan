'use strict';

const questionPage = document.querySelector('main[data-question-id]');
if (questionPage) {
  function countAction(event) {
    if (event.type === 'auxclick' && event.button !== 1) return;
    const link = event.target.closest?.('a[href][data-question-action]');
    const action = link?.dataset.questionAction;
    if (['source', 'term', 'calendar'].includes(action)) track('question_' + action);
  }
  questionPage.addEventListener('click', countAction);
  questionPage.addEventListener('auxclick', countAction);
}

setupMetrics();
trackView('', false);
track('discovery_open', metaContent('kj-page-kind'));

// 방문당 페이지가 1에 가까워(2026-11 GA4) 독자가 어디서 멈추는지 본다
// - source_open: 이 페이지에서 원문 기사(다른 사이트)를 연 횟수
// - read_end: 본문 끝(꼬리말)이 화면에 들어온 방문. 페이지마다 한 번만 보낸다
function countSourceOpen(event) {
  if (event.type === 'auxclick' && event.button !== 1) return;
  const link = event.target.closest?.('main a[href]');
  if (!link) return;
  try {
    const url = new URL(link.href, location.href);
    if (/^https?:$/.test(url.protocol) && url.origin !== location.origin) track('source_open', metaContent('kj-page-kind'));
  } catch { /* 잘못된 주소는 세지 않는다 */ }
}
document.addEventListener('click', countSourceOpen);
document.addEventListener('auxclick', countSourceOpen);
{
  const pageEnd = document.querySelector('.discovery-footer');
  if (pageEnd && 'IntersectionObserver' in window) {
    const watcher = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      watcher.disconnect();
      track('read_end', metaContent('kj-page-kind'));
    });
    // 내용이 짧아 처음부터 꼬리말이 보이는 페이지는 끝까지 읽었다고 보지 않도록 첫 스크롤 뒤에 관찰한다
    window.addEventListener('scroll', () => watcher.observe(pageEnd), { once: true, passive: true });
  }
}

// 이슈 추적 상세: 구역 이동 탭은 머리 막대 바로 아래에 붙는다. 머리 막대 높이(두 줄·글자 크기)에 맞춰 잰다
{
  const bar = document.querySelector('.hd-bar');
  const root = document.documentElement;
  if (bar && document.querySelector('.topic-tabs')) {
    const place = () => {
      const top = parseFloat(getComputedStyle(bar).top) || 0;
      root.style.setProperty('--topic-tabs-top', `${Math.round(top + bar.offsetHeight)}px`);
    };
    place();
    addEventListener('resize', place);
    if ('ResizeObserver' in window) new ResizeObserver(place).observe(bar);
  }
}

// 이슈 추적 상세: 탭 모양 구역 이동에서 지금 읽는 구역을 표시한다
{
  const tabs = [...document.querySelectorAll('.topic-tabs a[href^="#"]')];
  const targets = tabs.map((tab) => document.getElementById(tab.hash.slice(1))).filter(Boolean);
  if (tabs.length && targets.length === tabs.length) {
    const mark = () => {
      const line = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topic-tabs-top')) || 120) + 80;
      let current = 0;
      targets.forEach((target, index) => { if (target.getBoundingClientRect().top <= line) current = index; });
      if (tabs[current].hasAttribute('aria-current')) return;
      tabs.forEach((tab, index) => {
        if (index === current) tab.setAttribute('aria-current', 'location');
        else tab.removeAttribute('aria-current');
      });
      // 칩 줄이 넘치는 좁은 화면에서는 지금 칩이 보이도록 줄만 옆으로 민다
      const list = tabs[current].parentElement;
      const chip = tabs[current];
      if (list.scrollWidth > list.clientWidth) list.scrollTo({ left: chip.offsetLeft - list.offsetLeft - 16, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    let queued = false;
    window.addEventListener('scroll', () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; mark(); });
    }, { passive: true });
    mark();
  }
}

// 긴 목록(보도 비교·지표 기록)은 data-paged 수만큼 나눠 보인다. 줄은 모두 HTML에 있어 검색과 링크는 그대로다
// 주소의 ?page=N에 쪽을 남겨 상세에서 돌아오면 같은 쪽이 열린다
{
  const list = document.querySelector('[data-paged]');
  const rows = list ? [...list.children] : [];
  const size = Number(list?.dataset.paged) || 20;
  if (rows.length > size) {
    const total = Math.ceil(rows.length / size);
    const nav = document.createElement('nav');
    nav.className = 'pager';
    nav.setAttribute('aria-label', '쪽 이동');
    const button = (text) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'btn';
      el.textContent = text;
      nav.append(el);
      return el;
    };
    const prev = button('← 이전');
    const count = document.createElement('p');
    count.setAttribute('role', 'status');
    nav.append(count);
    const next = button('다음 →');
    let page = 1;
    const show = (wanted) => {
      page = Math.min(Math.max(Math.trunc(wanted) || 1, 1), total);
      rows.forEach((row, index) => { row.hidden = Math.floor(index / size) !== page - 1; });
      count.textContent = `${page} / ${total}`;
      prev.disabled = page === 1;
      next.disabled = page === total;
    };
    const move = (step) => {
      show(page + step);
      const url = new URL(location.href);
      url.searchParams.set('page', String(page));
      history.replaceState(history.state, '', url);
      list.scrollIntoView({ block: 'start' });
    };
    prev.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    (list.closest('.discovery-table-wrap') || list).after(nav);
    show(Number(new URL(location.href).searchParams.get('page')));
  }
}

// 좁은 화면의 지표 기록은 날짜와 값을 먼저 보이고 발표일·근거는 줄마다 펼친다
for (const row of document.querySelectorAll('.discovery-table--history tbody tr')) {
  const date = row.querySelector('th time')?.textContent || '';
  const cell = row.querySelector('td');
  if (!cell) continue;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'btn btn--line table-more';
  more.textContent = `${date} 발표일·근거`;
  more.setAttribute('aria-expanded', 'false');
  row.classList.add('is-closed');
  cell.append(more);
  more.addEventListener('click', () => more.setAttribute('aria-expanded', String(!row.classList.toggle('is-closed'))));
}

// 원문 사진이 열리지 않으면 분야 삽화로 한 번만 바꾼다
for (const img of document.querySelectorAll('img[data-fallback]')) {
  const swap = () => { img.src = img.dataset.fallback; img.removeAttribute('data-fallback'); };
  img.addEventListener('error', swap, { once: true });
  if (!img.complete || img.naturalWidth) continue;
  // 지연 사진은 아직 안 받은 것과 구분되지 않아 같은 주소를 다시 넣어 오류 알림을 받는다
  if (img.loading === 'lazy') img.src = img.getAttribute('src');
  else swap();
}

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
  const bar = document.querySelector('.kms-header-bar');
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
      tabs.forEach((tab, index) => {
        if (index === current) tab.setAttribute('aria-current', 'location');
        else tab.removeAttribute('aria-current');
      });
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

// 긴 상세 페이지에도 첫 화면처럼 맨 위로 단추를 둔다. 한 화면 넘게 내려가면 보인다
{
  const up = document.createElement('button');
  up.type = 'button';
  up.className = 'kms-to-top';
  up.hidden = true;
  up.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Back to top' : '맨 위로');
  up.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  document.body.append(up);
  let queued = false;
  const sync = () => { queued = false; up.hidden = scrollY < innerHeight; };
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(sync); } }, { passive: true });
  up.addEventListener('click', () => {
    scrollTo({ top: 0 });
    const main = document.getElementById('main');
    if (main) { main.setAttribute('tabindex', '-1'); main.focus({ preventScroll: true }); }
  });
  sync();
}

// 이슈 추적 사진 칸: 관련 기사 원문이 공유용으로 내건 대표 사진(data/images.json)을 그 주소 그대로 보인다
// 후보 주소 중 사진이 있는 첫 기사를 쓰고, 없거나 깨지면 무늬 칸이 그대로 남는다
{
  const boxes = [...document.querySelectorAll('[data-photo]')];
  const usable = (src) => { try { return new URL(src).protocol === 'https:'; } catch { return false; } };
  if (boxes.length) {
    fetch('/data/images.json').then((response) => (response.ok ? response.json() : null)).then((data) => {
      const images = data?.images || {};
      for (const box of boxes) {
        const src = box.dataset.photo.split(' ').map((url) => images[url]).find((value) => value && usable(value));
        if (!src) continue;
        const img = document.createElement('img');
        img.className = 'topic-photo__img';
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => img.remove(), { once: true });
        img.addEventListener('load', () => box.classList.add('has-photo'), { once: true });
        img.src = src;
        box.append(img);
      }
    }).catch(() => { /* 사진 목록이 없으면 무늬 칸으로 둔다 */ });
  }
}

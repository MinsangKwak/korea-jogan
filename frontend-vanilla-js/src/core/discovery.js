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
  // 보일 때는 부드럽게 떠오르고, 숨을 때는 가라앉은 뒤 숨긴다
  let shown = false;
  let timer = 0;
  const sync = () => {
    queued = false;
    const on = scrollY >= innerHeight;
    if (on === shown) return;
    shown = on;
    clearTimeout(timer);
    if (on) {
      up.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => up.classList.add('is-in')));
    } else {
      up.classList.remove('is-in');
      timer = setTimeout(() => { if (!shown) up.hidden = true; }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 320);
    }
  };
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
    // 사진 목록과 사진이 오는 동안은 칸에 도는 고리와 빛 띠를 보인다
    for (const box of boxes) box.classList.add('is-waiting');
    const settle = (box) => box.classList.remove('is-waiting');
    fetch('/data/images.json').then((response) => (response.ok ? response.json() : null)).then((data) => {
      const images = data?.images || {};
      for (const box of boxes) {
        const src = box.dataset.photo.split(' ').map((url) => images[url]).find((value) => value && usable(value));
        if (!src) { settle(box); continue; }
        const img = document.createElement('img');
        img.className = 'topic-photo__img';
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => { img.remove(); settle(box); }, { once: true });
        img.addEventListener('load', () => { box.classList.add('has-photo'); settle(box); }, { once: true });
        img.src = src;
        box.append(img);
      }
    }).catch(() => { boxes.forEach(settle); /* 사진 목록이 없으면 무늬 칸으로 둔다 */ });
  }
}

// 이슈 추적 목록: 3건 이상이면 한 화면 2장 스와이퍼로 자동으로 넘기고, 끝에서 처음으로 끊김 없이 이어 붙인다
// - 앞쪽 카드 두 장을 복제해 뒤에 붙이고, 복제본에 닿으면 같은 위치의 원본으로 순간 이동한다
// - 마우스를 올리거나 안에 초점이 있거나 화면 밖·탭 숨김·동작 줄이기 설정이면 넘기지 않는다
{
  const box = document.querySelector('[data-topic-swiper]');
  const list = box?.querySelector('.topic-cards');
  const items = list ? [...list.children] : [];
  if (box && items.length >= 3) {
    const n = items.length;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    items.slice(0, 2).forEach((item) => {
      const copy = item.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      copy.inert = true;
      copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
      copy.dataset.clone = '';
      list.append(copy);
    });
    box.classList.add('is-on');
    const bar = box.querySelector('.topic-swiper__bar');
    const count = box.querySelector('[data-topic-count]');
    const pause = box.querySelector('[data-topic-pause]');
    bar.hidden = false;
    const all = () => [...list.children];
    const left = (i) => all()[i].offsetLeft - all()[0].offsetLeft;
    const at = () => {
      const x = list.scrollLeft;
      let best = 0;
      all().forEach((_, i) => { if (Math.abs(left(i) - x) < Math.abs(left(best) - x)) best = i; });
      return best;
    };
    const jump = (i) => list.scrollTo({ left: left(i), behavior: 'instant' });
    const sync = () => {
      const i = at();
      count.textContent = `${(i % n) + 1} / ${n}`;
    };
    const go = (i) => {
      if (i < 0) { jump(n); i = n - 1; }
      list.scrollTo({ left: left(i), behavior: reduce.matches ? 'instant' : 'smooth' });
    };
    // 복제본에 멈추면 같은 모습의 원본 자리로 옮겨 다음 넘김이 이어지게 한다
    let settle = 0;
    list.addEventListener('scroll', () => {
      sync();
      clearTimeout(settle);
      settle = setTimeout(() => { const i = at(); if (i >= n) jump(i - n); }, 140);
    }, { passive: true });
    box.querySelector('[data-topic-prev]').addEventListener('click', () => go(at() - 1));
    box.querySelector('[data-topic-next]').addEventListener('click', () => go(at() + 1));
    let held = reduce.matches, hover = false, seen = true;
    const label = () => {
      pause.setAttribute('aria-pressed', String(held));
      pause.textContent = held ? '자동 넘김 켜기' : '자동 넘김 멈춤';
    };
    pause.addEventListener('click', () => { held = !held; label(); });
    box.addEventListener('pointerenter', () => { hover = true; });
    box.addEventListener('pointerleave', () => { hover = false; });
    if ('IntersectionObserver' in window) new IntersectionObserver((entries) => { seen = entries.some((e) => e.isIntersecting); }).observe(box);
    setInterval(() => {
      if (held || hover || !seen || document.hidden || box.contains(document.activeElement)) return;
      go(at() + 1);
    }, 5000);
    label();
    sync();
  }
}

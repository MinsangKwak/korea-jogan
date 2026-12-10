'use strict';
// 모든 지면의 머리 막대: 읽기 설정 창과 좁은 화면 메뉴를 열고 닫는다
// 스위치 자체(어두운 화면·글자 크게)는 theme.js가 맡는다
(function () {
  // 지면 안 구역 이동 칩(이슈 상세·지난 호·판례·입법)은 머리 막대 둘째 줄 왼쪽 빈자리로 옮겨 모든 지면이 같은 자리에서 쓴다
  const dock = document.querySelector('[data-dock]');
  const subnav = document.querySelector('.kms-subnav');
  if (dock && subnav) { subnav.prepend(dock); dock.classList.add('kms-dock'); }
  const settings = document.getElementById('settings');
  const settingsBtn = document.getElementById('settingsBtn');
  const nav = document.getElementById('mainNav');
  const menuBtn = document.getElementById('menuBtn');
  if (!settings || !settingsBtn) return;
  const setSettings = (open) => {
    settings.hidden = !open;
    settingsBtn.setAttribute('aria-expanded', String(open));
  };
  const setMenu = (open) => {
    if (!nav || !menuBtn) return;
    nav.classList.toggle('is-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };
  settingsBtn.addEventListener('click', () => {
    setMenu(false);
    setSettings(settings.hidden);
  });
  menuBtn?.addEventListener('click', () => {
    setSettings(false);
    setMenu(!nav.classList.contains('is-open'));
  });
  nav?.addEventListener('click', (event) => { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('click', (event) => {
    if (!settings.hidden && !event.target.closest('#settings, #settingsBtn')) setSettings(false);
    if (nav?.classList.contains('is-open') && !event.target.closest('#mainNav, #menuBtn')) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!settings.hidden) { setSettings(false); settingsBtn.focus(); }
    if (nav?.classList.contains('is-open')) { setMenu(false); menuBtn.focus(); }
  });
})();

// 한국어·영어 세그먼트: ?lang=로 고른 언어를 기억하고, 짝 영어(한국어) 지면이 있으면 그 주소로 옮긴다
// 영어 지면이 따로 없는 페이지는 lang.js가 화면 문구를 바꾸고 본문 번역을 돕는다. 관리자 화면은 그대로 둔다
(function () {
  const KEY = 'kj-lang';
  const root = document.documentElement;
  const pageLang = root.lang.startsWith('en') ? 'en' : 'ko';
  const params = new URLSearchParams(location.search);
  const asked = params.get('lang');
  // 고른 적이 없으면 기본은 영어, 브라우저 언어 목록에 한국어가 있으면 한국어. 검색 로봇은 원문 한국어로 둔다
  const browserLang = () => {
    if (/bot|crawl|spider|slurp|yeti|daum|bing|google-inspection/i.test(navigator.userAgent)) return 'ko';
    const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
    return list.some((code) => /^ko\b/i.test(code)) ? 'ko' : 'en';
  };
  let want;
  try {
    if (asked === 'ko' || asked === 'en') localStorage.setItem(KEY, asked);
    // 영어 정적 지면에 바로 들어온 독자는 영어를 고른 것으로 본다
    else if (pageLang === 'en') localStorage.setItem(KEY, 'en');
    const saved = localStorage.getItem(KEY);
    want = saved === 'en' || saved === 'ko' ? saved : browserLang();
  } catch { want = asked === 'en' || asked === 'ko' ? asked : browserLang(); }
  if (asked) {
    params.delete('lang');
    const rest = params.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }
  // 영어는 주소를 /en/으로 바꾸지 않고 지금 페이지에서 바꾼다. 영어 정적 지면에서 한국어를 고르면 한국어 주소로 간다
  if (want === 'ko' && pageLang === 'en') {
    const twin = document.querySelector(`link[rel="alternate"][hreflang="${want}"]`);
    // 짝 주소는 운영 도메인 절대 주소라 경로만 써서 지금 사이트 안에서 옮긴다
    if (twin) { location.replace(new URL(twin.href).pathname + location.hash); return; }
  }
  for (const option of document.querySelectorAll('.kms-lang__opt')) {
    if (option.dataset.lang === want) option.setAttribute('aria-current', 'true');
    else option.removeAttribute('aria-current');
  }
  // 읽기 설정 창의 영어 스위치: 켜짐 = 영어. 누르면 숨겨 둔 반대 언어 링크(영어 정적 지면이면 짝 주소)로 옮긴다
  for (const toggle of document.querySelectorAll('[data-lang-toggle]')) {
    toggle.setAttribute('aria-checked', String(want === 'en'));
    toggle.disabled = false;
    toggle.addEventListener('click', () => {
      const to = document.querySelector(`.kms-lang__opt[data-lang="${want === 'en' ? 'ko' : 'en'}"]`);
      toggle.setAttribute('aria-checked', String(want !== 'en'));
      if (to) location.assign(to.href);
    });
  }
  if (want === 'en' && pageLang === 'ko' && !location.pathname.startsWith('/admin/')) {
    // 첫 화면·호별 지면은 home.js가 영어 번역본(data/issues/en)으로 그리도록 문서 언어를 먼저 영어로 둔다
    if (document.getElementById('issue-data')) { root.lang = 'en'; root.dataset.enEdition = 'home'; }
    const script = document.createElement('script');
    script.src = '/src/core/lang.js';
    script.defer = true;
    document.head.append(script);
  }
})();

// 제목 앞 표식을 정육면체로 바꾸고, 제목이 화면에 처음 들어올 때 한 바퀴 돌린다
(function () {
  'use strict';
  const HEADS = '.kms-section-head h2, .band__title, .news-edition .kj-sechead h2, .discovery-main .topic-head h2, .law-paper .desk-sidebar h2, .law-paper .desk-result-head h2, .cal-page .cal-sources h2';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = typeof IntersectionObserver === 'function' && !still ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      seen.unobserve(entry.target);
      entry.target.classList.add('is-spin');
      entry.target.addEventListener('animationend', () => entry.target.classList.remove('is-spin'), { once: true });
    }
  }, { rootMargin: '0px 0px -20% 0px' }) : null;
  function cube(head) {
    if (head.classList.contains('has-cube')) return;
    const box = document.createElement('span');
    box.className = 'kj-cube';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = '<span class="kj-cube__body"><i></i><i></i><i></i><i></i><i></i><i></i></span>';
    head.prepend(box);
    head.classList.add('has-cube');
    if (seen) seen.observe(head);
  }
  const run = () => document.querySelectorAll(HEADS).forEach(cube);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
})();

// 바닥글 지난 호 상자: 고르면 그 호 지면으로 옮긴다
document.addEventListener('change', (event) => {
  const box = event.target.closest?.('[data-issue-jump]');
  if (box && /^\/\d{4}-\d{2}-\d{2}$/.test(box.value)) location.assign(box.value);
});

// 설명 툴팁: 누르면 열고 닫는다(터치 화면). Esc는 연 단추로 포커스를 남긴 채 닫고, 바깥을 누르면 닫는다
(() => {
  'use strict';
  const close = (tip) => { tip.classList.remove('is-open'); tip.querySelector('.kms-tip__btn')?.setAttribute('aria-expanded', 'false'); };
  document.addEventListener('click', (event) => {
    const button = event.target.closest('.kms-tip__btn');
    for (const tip of document.querySelectorAll('.kms-tip.is-open')) if (!button || !tip.contains(button)) close(tip);
    if (!button) return;
    const tip = button.closest('.kms-tip');
    const open = !tip.classList.contains('is-open');
    tip.classList.toggle('is-open', open);
    tip.classList.remove('is-closed');
    button.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const tip of document.querySelectorAll('.kms-tip')) {
      if (!tip.matches('.is-open, :hover, :focus-within')) continue;
      close(tip);
      // 마우스·포커스가 남아 있어도 Esc 뒤에는 숨긴다(WCAG 1.4.13)
      tip.classList.add('is-closed');
      tip.addEventListener('mouseleave', () => tip.classList.remove('is-closed'), { once: true });
      tip.addEventListener('focusout', () => tip.classList.remove('is-closed'), { once: true });
    }
  });
})();

'use strict';
// 분야 메뉴, 하단 탭바, 오른쪽 세로 메뉴, 전체 메뉴 서랍, 맨 위로 단추

function renderNav() {
  TABS.forEach(([name, secs, icon]) => {
    const li = el('li');
    const a = el('a', { href: '#' + secs[0], 'data-sec': secs[0], 'data-group': secs.join(' ') });
    a.append(svgIcon(icon), document.createTextNode(name));
    li.append(a);
    $('tabNav').append(li);
  });
  // 좁은 화면에서는 탭바 마지막 칸이 전체 메뉴를 연다
  const li = el('li');
  const more = el('button', { type: 'button', id: 'tabMenu', 'aria-controls': 'drawer', 'aria-expanded': 'false', 'aria-haspopup': 'dialog' });
  more.append(svgIcon(MENU_ICON), document.createTextNode('메뉴'));
  li.append(more);
  $('tabNav').append(li);
  // 넓은 화면 오른쪽 세로 메뉴
  SECTIONS.forEach(([sid, name]) => {
    const item = el('li');
    item.append(el('a', { href: '#' + sid, 'data-sec': sid, 'data-group': sid }, name));
    $('railNav').append(item);
  });
  // 첫 화면 위쪽 지면 차례. 아래에 무엇이 얼마나 이어지는지 처음부터 보이게 한다
  SECTIONS.forEach(([sid, name]) => {
    const item = el('li');
    item.append(el('a', { class: 'kj-chip', href: '#' + sid, 'data-sec': sid, 'data-group': sid }, name));
    $('deskIndex')?.append(item);
  });
  // 전체 메뉴의 섹션 목록. 하위 항목은 데이터를 읽은 뒤 renderDrawerSubs가 채운다
  SECTIONS.forEach(([sid, name, desc]) => {
    const item = el('li', { id: 'dn-' + sid });
    const a = el('a', { class: 'kj-drawer__sec', href: '#' + sid, 'data-sec': sid, 'data-group': sid });
    a.append(el('b', {}, name), el('span', {}, desc));
    item.append(a);
    $('drawerNav').append(item);
  });
}

// 비어 있거나 지난 호라 감춘 섹션은 메뉴에서도 뺀다. 눌러도 아무 데도 가지 않는 링크를 남기지 않는다
function toggleSectionNav(sid, shown) {
  document.querySelectorAll('[data-sec="' + sid + '"]').forEach((a) => {
    const li = a.closest('li');
    if (li) li.hidden = !shown;
  });
}

// 전체 메뉴에서 섹션 안의 항목(언론 주제, 전국 분야, 시도)으로 바로 간다
function renderDrawerSubs() {
  const add = (sid, items) => {
    if (!items.length) return;
    const ul = el('ul', { class: 'kj-drawer__subs' });
    items.forEach(([label, go]) => {
      const li = el('li');
      const b = el('button', { type: 'button' }, label);
      b.addEventListener('click', () => { closeDrawer(false); go(); track('menu-sub', sid + ' · ' + label); });
      li.append(b);
      ul.append(li);
    });
    $('dn-' + sid).append(ul);
  };
  const jump = (id) => () => {
    const target = $(id);
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    target.scrollIntoView({ block: 'start' });
  };
  add('home', [['오늘 꼭 볼 숫자', jump('briefH')]].concat($('splitBox').hidden ? [] : [['기준이 갈린 숫자', jump('splitBox')]]));
  add('media', D.themes.map((t) => [t.title, () => { setQuery(''); showTheme(t.id); $('tresult').scrollIntoView({ block: 'start' }); }]));
  if (D.national) {
    const cats = NAT_CATS.filter((c) => D.national.items.some((i) => i.cat === c));
    add('national', cats.map((c) => [c, () => {
      const chip = Array.from($('natCtrl').querySelectorAll('button')).find((x) => x.firstChild.textContent.trim() === c);
      if (chip) chip.click();
      $('national').scrollIntoView({ block: 'start' });
    }]));
  }
  if (D.regions) add('regions', REGIONS.map(([name]) => [name, () => { selectRegion(name); $('regions').scrollIntoView({ block: 'start' }); }]));
  $('drawerReport').href = reportUrl('');
}

let drawerOpener = null;
let drawerFrame = 0;

function openDrawer(opener) {
  const dr = $('drawer');
  drawerOpener = opener;
  dr.hidden = false;
  document.body.classList.add('is-locked');
  ['menuBtn', 'tabMenu', 'railMenu'].forEach((id) => $(id).setAttribute('aria-expanded', 'true'));
  // 숨김을 푼 다음 프레임에 열림 상태를 줘야 미끄러지는 전환이 보인다
  cancelAnimationFrame(drawerFrame);
  drawerFrame = window.requestAnimationFrame(() => dr.classList.add('is-open'));
  dr.querySelector('.kj-drawer__close').focus();
  track('menu-open', opener ? opener.id : '');
}

// 섹션으로 이동하며 닫을 때는 포커스를 연 단추로 돌리지 않는다
function closeDrawer(restoreFocus = true) {
  const dr = $('drawer');
  if (dr.hidden) return;
  cancelAnimationFrame(drawerFrame);
  dr.classList.remove('is-open');
  document.body.classList.remove('is-locked');
  ['menuBtn', 'tabMenu', 'railMenu'].forEach((id) => $(id).setAttribute('aria-expanded', 'false'));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.setTimeout(() => { if (!dr.classList.contains('is-open')) dr.hidden = true; }, reduce ? 0 : 230);
  if (restoreFocus && drawerOpener) drawerOpener.focus();
}

function setupDrawer() {
  const dr = $('drawer');
  const panel = dr.querySelector('.kj-drawer__panel');
  $('menuBtn').disabled = false;
  $('menuBtn').addEventListener('click', (e) => openDrawer(e.currentTarget));
  $('tabMenu').addEventListener('click', (e) => openDrawer(e.currentTarget));
  $('railMenu').addEventListener('click', (e) => openDrawer(e.currentTarget));
  dr.querySelectorAll('[data-close]').forEach((x) => x.addEventListener('click', () => closeDrawer()));
  dr.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    closeDrawer(false);
    $(a.dataset.jump).scrollIntoView({ block: 'start' });
  }));
  // Esc로 닫고, Tab은 서랍 안에서만 돈다
  dr.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); return; }
    if (e.key !== 'Tab') return;
    const items = Array.from(panel.querySelectorAll('a[href], button, select')).filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}

function setupToTop() {
  $('toTop').addEventListener('click', () => {
    window.scrollTo({ top: 0 });
    // 맨 위로 간 뒤에는 키보드 사용자가 길을 잃지 않게 제호로 포커스를 옮긴다
    document.querySelector('.kj-mast__logo').focus({ preventScroll: true });
    track('to-top', '');
  });
}

// IT 브리핑을 다 읽은 자리의 종합뉴스 예고와 첫 화면 아래쪽 "더 보기" 표시
function setupScrollCues() {
  const shown = SECTIONS.filter(([id]) => id !== 'itNews' && $(id) && !$(id).hidden);
  // 머리기사 뒤로는 분야가 겹치지 않게 전국 기사를 고른다(같은 사건 제목이 연달아 보이지 않게)
  const seen = new Set();
  const picks = NAT_CATS.flatMap((cat) => (D.national?.items || []).filter((item) => item.cat === cat).slice(0, 1))
    .filter((item) => !seen.has(item.cat) && seen.add(item.cat));
  const titles = [D.lead?.headline, ...picks.slice(1).map((item) => item.title)].filter(Boolean).slice(0, 3);
  if (!$('itNews').hidden && titles.length) {
    $('nextDeskTitles').replaceChildren(...titles.map((title) => el('li', {}, title)));
    $('nextDeskMore').textContent = '↓ 종합뉴스 ' + shown.length + '개 지면 계속 · ' + shown.map(([, name]) => name).join(' · ');
    $('nextDesk').hidden = false;
    $('nextDesk').querySelector('a').addEventListener('click', () => track('next-desk', 'click'));
  }
  // 바로가기 주소로 들어왔거나 이미 내려간 독자에게는 띄우지 않는다
  const hint = $('foldHint');
  if (location.hash || window.scrollY > 40) return;
  hint.hidden = false;
  const hide = () => {
    if (window.scrollY < 120) return;
    hint.hidden = true;
    window.removeEventListener('scroll', hide);
  };
  window.addEventListener('scroll', hide, { passive: true });
  hint.addEventListener('click', () => {
    track('fold-hint', 'click');
    window.scrollBy({ top: Math.round(window.innerHeight * 0.8) });
  });
}

function setupNav() {
  const links = Array.from(document.querySelectorAll('[data-sec]'));
  const targets = Array.from(document.querySelectorAll('main > section')).filter((section) => SECTIONS.some(([id]) => id === section.id));
  const cats = $('cats');
  links.forEach((a) => a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    closeDrawer(false);
    const section = $(a.dataset.sec);
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
    // 메뉴로 고른 섹션은 머문 시간과 상관없이 읽은 섹션으로 센다
    noteSection(a.dataset.sec);
  }));
  let current = '';
  let ticking = false;
  const toTop = $('toTop');
  // 고정 머리 아래 가는 읽기 진행 막대. 지면 전체 중 어디쯤인지 보여 준다
  const progress = el('div', { class: 'read-progress', 'aria-hidden': 'true' });
  progress.append(el('span'));
  document.querySelector('.paper-header')?.append(progress);
  const narrow = window.matchMedia('(max-width: 860px)');
  const update = () => {
    ticking = false;
    // 위치를 모두 읽은 뒤에 클래스를 바꾼다. 쓰고 읽으면 스크롤 프레임마다 레이아웃을 강제로 다시 계산한다
    const far = window.scrollY > window.innerHeight;
    const room = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = room > 0 ? Math.min(1, Math.max(0, window.scrollY / room)) : 0;
    const stuck = cats.getBoundingClientRect().top <= 0 && window.scrollY > 0;
    // 화면 위쪽 기준선을 지난 섹션 중 마지막 것을 지금 읽는 분야로 본다
    // 고정 머리 높이(theme.js가 인라인으로 적어 둠)보다 아래로 기준선을 내려, 메뉴로 옮긴 구역이 바로 지금 위치가 되게 한다
    const stuckHeight = parseFloat(document.documentElement.style.getPropertyValue('--paper-stuck-h')) || 0;
    const line = Math.max(narrow.matches ? 80 : 140, stuckHeight + 48);
    const shown = targets.filter((t) => !t.hidden);
    let cur = shown[0]?.id || 'home';
    shown.forEach((t) => { if (t.getBoundingClientRect().top <= line) cur = t.id; });
    // 한 화면 넘게 내려가면 맨 위로 단추를 보인다. 숨었을 때는 키보드 순서에서도 뺀다
    progress.style.setProperty('--read', ratio.toFixed(4));
    toTop.classList.toggle('is-shown', far);
    toTop.tabIndex = far ? 0 : -1;
    // 분야 메뉴가 화면 위에 붙으면 그림자로 본문과 나눈다
    cats.classList.toggle('is-stuck', stuck);
    if (cur === current) return;
    current = cur;
    // 머리 메뉴(IT 브리핑 / 종합뉴스)는 IT 구역을 지나면 종합뉴스를 지금 위치로 표시한다
    if (typeof markNewsView === 'function') markNewsView(cur === 'itNews' ? 'it' : 'national');
    // 탭바는 묶은 섹션 중 하나만 읽어도 현재 칸으로 표시한다
    links.forEach((a) => {
      if (a.dataset.group.split(' ').includes(cur)) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  };
  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
  }, { passive: true });
  // 처음 관찰할 때도 레이아웃이 끝난 뒤 한 번 불리므로 여기서 바로 부르지 않는다(부팅 중 강제 레이아웃 방지)
  new ResizeObserver(update).observe($('main'));
}

'use strict';
// 왼쪽 목차: 지금 보고 있는 구역을 표시하고, 고정 헤더 높이를 CSS 변수로 넘긴다
const rail = document.getElementById('adminRail');
const header = document.querySelector('.paper-header');
const menus = [rail, ...document.querySelectorAll('.hd-bar--admin :is(#catNav, #mainNav)')].filter(Boolean);

function syncHeader() {
  if (header) document.documentElement.style.setProperty('--admin-head', header.offsetHeight + 'px');
}

syncHeader();
if (header && 'ResizeObserver' in window) new ResizeObserver(syncHeader).observe(header);

// 목차 링크는 제목 id를 가리키므로 그 제목을 감싼 구역 전체를 관찰한다
// 연결 전 숨겨진 통계 구역은 교차하지 않아 자연스럽게 건너뛴다
const pairs = menus.flatMap((menu) => [...menu.querySelectorAll('a[href^="#"]')])
  .map((link) => ({ link, section: document.getElementById(link.getAttribute('href').slice(1))?.closest('section') }))
  .filter((pair) => pair.section);

if (pairs.length && 'IntersectionObserver' in window) {
  const seen = new Set();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) seen.add(entry.target);
      else seen.delete(entry.target);
    }
    const current = pairs.find((pair) => seen.has(pair.section));
    if (!current) return;
    for (const { link, section } of pairs) {
      if (section === current.section) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }, { rootMargin: '-25% 0px -60% 0px' });
  for (const { section } of pairs) observer.observe(section);
}

// 통계를 연결하기 전에는 보고서가 숨어 있다. 그 목차를 누르면 연결 안내로 옮기고, 연결되면 고른 보고서를 연다
{
  const reports = document.getElementById('privateData');
  const message = document.getElementById('authMessage');
  const connect = document.getElementById('connect');
  let wanted = null;
  for (const menu of menus) menu.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || !reports?.hidden) return;
    const target = document.getElementById(link.getAttribute('href').slice(1));
    if (!target || !reports.contains(target)) return;
    event.preventDefault();
    wanted = target;
    if (message) message.textContent = `‘${link.textContent.trim()}’ 보고서는 Google 계정을 연결하면 열립니다.`;
    connect?.scrollIntoView({ block: 'center' });
    connect?.focus({ preventScroll: true });
  });
  if (reports && 'MutationObserver' in window) {
    new MutationObserver(() => {
      if (reports.hidden || !wanted) return;
      wanted.scrollIntoView({ block: 'start' });
      wanted = null;
    }).observe(reports, { attributes: true, attributeFilter: ['hidden'] });
  }
}

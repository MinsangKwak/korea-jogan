'use strict';
// 왼쪽 목차: 지금 보고 있는 구역을 표시하고, 고정 헤더 높이를 CSS 변수로 넘긴다
const rail = document.getElementById('adminRail');
const header = document.querySelector('.paper-header');

function syncHeader() {
  if (header) document.documentElement.style.setProperty('--admin-head', header.offsetHeight + 'px');
}

syncHeader();
if (header && 'ResizeObserver' in window) new ResizeObserver(syncHeader).observe(header);

// 목차 링크는 제목 id를 가리키므로 그 제목을 감싼 구역 전체를 관찰한다
// 연결 전 숨겨진 통계 구역은 교차하지 않아 자연스럽게 건너뛴다
const pairs = [...(rail?.querySelectorAll('a[href^="#"]') || [])]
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
    for (const { link } of pairs) {
      if (link === current.link) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }, { rootMargin: '-25% 0px -60% 0px' });
  for (const { section } of pairs) observer.observe(section);
}

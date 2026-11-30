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

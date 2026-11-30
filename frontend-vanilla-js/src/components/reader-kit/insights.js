'use strict';
// IT 브리핑 데이터 기능: 주간 키워드 흐름(N8), 관련 지난 기사(N9), 용어 풀이(N10), 복습 문제(N11), 원문 링크 상태(N12), 매체 분포(N13)
// 배포 때 만든 data/it-insights.json(build_it_extras.py)과 편집자가 쓴 data/it-glossary.json을 본문을 다 그린 뒤 한 번만 읽는다

const kjInsights = (() => {
  let data = null;
  let glossary = [];
  let loading = null;
  let news = null;
  const section = el('section', { class: 'kj-insights', id: 'itInsights', 'aria-labelledby': 'itInsightsTitle', hidden: '' });

  function load() {
    loading ||= Promise.all([
      fetchJSON('data/it-insights.json').catch(() => null),
      fetchJSON('data/it-glossary.json').catch(() => null)
    ]).then(([insights, terms]) => {
      data = insights && insights.version === 1 ? insights : null;
      glossary = Array.isArray(terms?.terms) ? terms.terms.filter((row) => row && row.term && row.def) : [];
    });
    return loading;
  }

  const slugFor = (item) => {
    const index = (D?.it?.items || []).indexOf(item);
    return index < 0 ? '' : D.date + '-' + String(index + 1).padStart(2, '0');
  };

  // 매체 분포는 지금 호의 기사로 화면에서 바로 센다
  function outletMix() {
    const items = D?.it?.items || [];
    const counts = new Map();
    items.forEach((item) => counts.set(item.outlet || '매체 미기록', (counts.get(item.outlet || '매체 미기록') || 0) + 1));
    const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
    const box = el('div', { class: 'kj-insights__card' });
    box.append(el('h3', {}, '오늘 기사의 매체'));
    if (!rows.length) return null;
    box.append(el('p', {}, items.length + '건 · 매체 ' + rows.length + '곳 · 가장 많은 곳 ' + rows[0][0] + ' ' + rows[0][1] + '건'));
    const bar = el('div', { class: 'kj-mix', 'aria-hidden': 'true' });
    rows.forEach(([, count], index) => {
      const part = el('span', { class: 'kj-mix__part kj-mix__part--' + (index % 6) });
      part.style.flexGrow = String(count);
      bar.append(part);
    });
    const legend = el('ul', { class: 'kj-mix__legend' });
    rows.forEach(([name, count], index) => {
      const li = el('li');
      li.append(el('span', { class: 'kj-mix__dot kj-mix__part--' + (index % 6), 'aria-hidden': 'true' }), name + ' ' + count + '건');
      legend.append(li);
    });
    box.append(bar, legend);
    return box;
  }

  function sparkline(counts) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const width = 84;
    const height = 24;
    const top = Math.max(1, ...counts);
    const step = counts.length > 1 ? width / (counts.length - 1) : width;
    const points = counts.map((value, index) => (index * step).toFixed(1) + ',' + (height - 3 - (value / top) * (height - 6)).toFixed(1));
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'kj-spark');
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('points', points.join(' '));
    svg.append(line);
    return svg;
  }

  function trend() {
    const rows = data?.trend?.keywords || [];
    const dates = data?.trend?.dates || [];
    if (!rows.length || data.date !== D?.date) return null;
    const box = el('div', { class: 'kj-insights__card' });
    box.append(el('h3', {}, '이번 주 IT 키워드'), el('p', { class: 'kj-insights__note' }, '최근 ' + dates.length + '개 호 제목에 나온 기사 수'));
    const list = el('ol', { class: 'kj-trend' });
    rows.forEach((row) => {
      const li = el('li');
      const today = row.counts[row.counts.length - 1] || 0;
      li.append(el('strong', {}, row.word), sparkline(row.counts), el('span', {}, row.total + '건 · 오늘 ' + today + '건'));
      li.setAttribute('aria-label', row.word + ', 최근 ' + dates.length + '개 호 ' + row.total + '건, 날짜순 ' + row.counts.join(', ') + '건');
      list.append(li);
    });
    box.append(list);
    return box;
  }

  // 판결문 문제와 같은 방식: 라디오로 고르고, 고르지 않고 확인하면 첫 보기로 포커스를 보낸다
  function quiz() {
    const q = data?.quiz;
    if (!q || q.date !== D?.date || !Array.isArray(q.options)) return null;
    const box = el('form', { class: 'kj-insights__card kj-quiz', 'aria-labelledby': 'kjQuizTitle' });
    box.append(el('h3', { id: 'kjQuizTitle' }, '오늘의 복습 문제'));
    const fieldset = el('fieldset');
    fieldset.append(el('legend', {}, '빈칸에 들어갈 말은? “' + q.prompt + '”'));
    q.options.forEach((option, index) => {
      const label = el('label');
      label.append(el('input', { type: 'radio', name: 'kjQuiz', value: option, id: 'kjQuiz' + index }), ' ' + option);
      fieldset.append(label);
    });
    const submit = el('button', { class: 'kj-btn kj-btn--secondary kj-btn--sm', type: 'submit' }, '정답 확인');
    const result = el('div', { class: 'kj-quiz__result', role: 'status' });
    box.append(fieldset, submit, result);
    box.addEventListener('submit', (event) => {
      event.preventDefault();
      const picked = box.querySelector('input:checked');
      if (!picked) {
        result.textContent = '보기 하나를 골라 주세요.';
        box.querySelector('input').focus();
        return;
      }
      const right = picked.value === q.answer;
      result.replaceChildren(el('strong', {}, right ? '정답입니다.' : '정답은 “' + q.answer + '”입니다.'), ' ' + q.summary + ' ');
      result.append(el('a', { href: '/it/' + q.slug + '/' }, '기사 요약 다시 읽기'));
      track('quiz-answer', right ? 'right' : 'wrong');
    });
    return box;
  }

  function renderSection() {
    if (news?.view !== 'it') { section.hidden = true; extras.hidden = true; return; }
    const cards = [outletMix(), trend(), quiz()].filter(Boolean);
    section.replaceChildren(el('h2', { id: 'itInsightsTitle', class: 'kj-insights__title' }, 'IT 브리핑 더 보기'));
    const grid = el('div', { class: 'kj-insights__grid' });
    grid.append(...cards);
    section.append(grid);
    section.hidden = !cards.length;
    const national = document.getElementById('national');
    if (national && section.previousElementSibling !== national) national.after(section);
  }

  function terms(item) {
    const text = (item.title + ' ' + item.summary).toLowerCase();
    return glossary.filter((row) => [row.term, ...(row.aliases || [])].some((word) => word && text.includes(String(word).toLowerCase()))).slice(0, 4);
  }

  // 기사 덱(.nat-deck)은 모든 카드의 높이를 맞춰 두므로, 기사별 덧붙임은 지면 격자(#natList) 바로 아래에 따로 그린다
  const extras = el('div', { class: 'kj-article-extras', id: 'kjArticleExtras', 'aria-label': '지금 기사 더 보기', role: 'region' });
  function decorate(article, item) {
    const board = document.getElementById('natList');
    if (!board?.querySelector('.nat-deck') || !item) return;
    if (extras.dataset.url === item.url && extras.isConnected) { extras.hidden = !extras.childElementCount; return; }
    extras.dataset.url = item.url;
    extras.replaceChildren();
    if (board.nextElementSibling !== extras) board.after(extras);
    const place = (node) => extras.append(node);
    if (data?.broken?.includes(item.url)) {
      place(el('p', { class: 'kj-note kj-note--warn' }, '배포 때 확인한 결과 이 원문 주소가 열리지 않았습니다. 매체 사이트에서 제목으로 찾아 주세요.'));
    }
    const found = terms(item);
    if (found.length) {
      const details = el('details', { class: 'kj-terms' });
      details.append(el('summary', {}, '용어 풀이 ' + found.length + '개'));
      const list = el('dl');
      found.forEach((row) => list.append(el('dt', {}, row.term), el('dd', {}, row.def)));
      details.append(list);
      place(details);
    }
    const related = data?.related?.[slugFor(item)];
    if (related?.length) {
      const box = el('div', { class: 'kj-related' });
      box.append(el('h4', {}, '관련 지난 기사'));
      const list = el('ul');
      related.forEach((row) => {
        const li = el('li');
        li.append(el('a', { href: row.href }, row.title), el('small', {}, ' ' + row.date.replaceAll('-', '. ')));
        list.append(li);
      });
      box.append(list);
      place(box);
    }
    extras.hidden = !extras.childElementCount;
  }

  document.addEventListener('kj:news', (event) => {
    news = event.detail;
    renderSection();
    if (news.view === 'it') load().then(() => {
      renderSection();
      const article = document.getElementById('natArticle');
      const item = window.kjReader?.current();
      if (article && item) decorate(article, item);
    });
  });
  document.addEventListener('kj:news-select', (event) => {
    if (event.detail.view !== 'it') return;
    if (data || glossary.length) decorate(event.detail.article, event.detail.item);
  });

  return { load, data: () => data };
})();
window.kjInsights = kjInsights;

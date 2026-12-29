import { issues } from './topics-data.js';
import { officialCaseUrl } from './search-core.js';
import { createSaveButton, loadCatalogue } from './library.js';
import { element, link, readingHeader, disclosure } from './reading-dom.js';

function topicList() {
  const list = element('ul', 'law-topic-index');
  list.setAttribute('aria-label', '생활 쟁점 목록');
  for (const issue of issues) {
    const item = element('li');
    const entry = link('', '?issue=' + issue.slug, 'law-topic-card');
    entry.append(element('span', 'law-reading-kicker', issue.category),
      element('h2', '', issue.title), element('span', 'law-topic-terms', issue.terms.join(' · ')));
    item.append(entry);
    list.append(item);
  }
  return list;
}

async function readSummary(body, id, theme) {
  const text = element('p', '', '판시사항을 불러오고 있습니다.');
  text.setAttribute('role', 'status');
  body.replaceChildren(text);
  try {
    const found = (await loadCatalogue(theme)).get(id);
    text.textContent = found ? found.summary : '수록한 판시사항이 없습니다. 판결문 원문에서 확인해 주세요.';
  } catch {
    text.textContent = '판시사항을 불러오지 못했습니다.';
    const retry = element('button', 'law-clear', '다시 시도');
    retry.type = 'button';
    retry.addEventListener('click', () => readSummary(body, id, theme));
    body.append(retry);
  }
}

// 쟁점에 쓴 말로 판례 검색을 이어 가는 링크
function termLinks(issue) {
  const box = element('p', 'law-topic-terms');
  for (const term of issue.terms) {
    box.append(link(term + ' 검색', '/law/?theme=' + issue.theme + '&q=' + encodeURIComponent(term), 'law-reading-source'));
  }
  return box;
}

function caseFile(record, theme) {
  const row = element('li', 'law-reading-case');
  const title = element('h3', '', record.question);
  const metadata = element('p', 'law-reading-meta', '대법원 · ');
  const date = element('time', '', record.date.replace(/-/g, '.'));
  date.dateTime = record.date;
  metadata.append(date, ' · ' + record.number);
  const actions = element('div', 'law-reading-actions');
  const source = link(record.title + ' 원문', officialCaseUrl(record), 'law-reading-source');
  source.rel = 'noreferrer';
  source.setAttribute('aria-label', record.title + ' 원문 · ' + record.number);
  const [toggle, panel] = disclosure('판시사항 읽기', 'law-topic-case-' + record.id, body => readSummary(body, record.id, theme));
  actions.append(toggle, source, createSaveButton(record, theme));
  row.append(title, metadata, actions, panel);
  return row;
}

export function renderTopics(root, slug = '') {
  const issue = issues.find(item => item.slug === slug);
  if (!issue) {
    const intro = readingHeader('생활 법률 이슈', slug
      ? '요청한 쟁점을 찾을 수 없습니다. 아래 목록에서 살펴볼 질문을 고르세요.'
      : '일상의 질문에서 시작해 대법원 판례와 관련 법률의 공포·시행 일정을 읽습니다.');
    root.replaceChildren(intro, topicList());
    document.title = '생활 법률 이슈 | 대한민국 조간';
    return;
  }

  const header = readingHeader(issue.title, issue.description);
  header.prepend(link('생활 법률 이슈 전체', '?view=issues', 'law-reading-back'), element('p', 'law-reading-kicker', issue.category));
  const layout = element('div', 'law-topic-layout');
  const cases = element('section', 'law-topic-cases');
  const heading = element('h2', '', '연결 판례');
  const list = element('ol', 'law-reading-cases');
  for (const record of issue.cases) list.append(caseFile(record, issue.theme));
  if (!issue.cases.length) list.append(element('li', '', '연결한 판례가 아직 없습니다. 위 검색어로 찾아보세요.'));
  cases.append(heading, list, link('보관한 판례 비교하기', '?view=saved', 'law-reading-source'));

  const related = element('aside', 'law-topic-related');
  related.setAttribute('aria-label', '공식 근거');
  const searchLink = link('입법 일정 보기', '/law/calendar/?q=' + encodeURIComponent(issue.law), 'law-reading-primary');
  const official = link('국가법령정보센터에서 법령 보기 ↗', 'https://www.law.go.kr/' + encodeURIComponent('법령') + '/' + encodeURIComponent(issue.law.replaceAll(' ', '')), 'law-reading-source');
  official.rel = 'noreferrer';
  related.append(element('h2', '', '공식 근거'), element('h3', '', issue.law), official,
    element('p', '', '이 법률명이 들어간 법률안과 공포·시행 일정을 확인하세요.'), searchLink);
  layout.append(cases, related);
  const point = element('section', 'law-topic-point');
  point.append(element('h2', '', '핵심 쟁점'), element('p', '', issue.description), termLinks(issue));
  header.lastElementChild.remove();
  root.replaceChildren(header, point, layout);
  document.title = issue.title + ' | 대한민국 조간';
}

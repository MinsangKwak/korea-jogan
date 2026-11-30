'use strict';
// 관리자 화면의 통계 해석 도우미. DOM과 네트워크 없이 숫자만 받아 판단하므로 node:test로 바로 검사한다

// GA4 sessionSource 값을 유입 갈래로 나눈다. AI 답변 도구는 GEO 전략의 성과라 따로 센다
const AI_SOURCES = [/chatgpt\.com$/, /^chatgpt/, /openai\.com$/, /perplexity/, /claude\.ai$/, /^claude/, /gemini\.google\.com$/, /^gemini/, /copilot\.microsoft\.com$/, /^copilot/, /^you\.com$/, /phind/, /wrtn/, /clova-x|clova\.ai/, /deepseek/, /grok|x\.ai$/, /meta\.ai$/];
const SEARCH_SOURCES = [/^google$/, /^naver$/, /^bing$/, /^daum$/, /^yahoo$/, /^duckduckgo$/, /^zum$/, /^yandex$/, /^ecosia$/, /search\.naver\.com$/, /^www\.google\./, /^google\./, /^bing\.com$/, /search\.daum\.net$/];
const SOCIAL_SOURCES = [/facebook|fb\.com|instagram|threads|t\.co$|twitter|x\.com$|linkedin|reddit|kakao|band\.us|youtube|tiktok|cafe\.naver|blog\.naver|tistory|velog|brunch|disquiet|okky|clien|ppomppu|dcinside|theqoo|fmkorea|news\.hada\.io/];
export const SOURCE_GROUPS = Object.freeze({ ai: 'AI 답변 도구', search: '검색엔진', social: '커뮤니티·SNS', direct: '직접·북마크', email: '메일·RSS', other: '그 밖의 사이트' });

export function sourceGroup(source) {
  const value = String(source || '').trim().toLowerCase();
  if (!value || value === '(direct)' || value === '(not set)' || value === '(none)') return 'direct';
  if (AI_SOURCES.some((pattern) => pattern.test(value))) return 'ai';
  if (SEARCH_SOURCES.some((pattern) => pattern.test(value))) return 'search';
  if (/buttondown|newsletter|mail|feed|rss|feedly|inoreader/.test(value)) return 'email';
  if (SOCIAL_SOURCES.some((pattern) => pattern.test(value))) return 'social';
  return 'other';
}

// [{label, value(세션), second(사용자)}] → 갈래별 합계(세션 많은 순). 사용자는 겹칠 수 있어 세션만 더한다
export function groupSources(rows) {
  const totals = {};
  for (const row of rows) {
    const group = sourceGroup(row.label);
    const entry = totals[group] ||= { group, label: SOURCE_GROUPS[group], value: 0, sources: [] };
    entry.value += row.value;
    if (row.value && group !== 'direct' && entry.sources.length < 3) entry.sources.push(row.label);
  }
  return Object.values(totals).sort((a, b) => b.value - a.value);
}

// 선택한 기간의 바로 앞 같은 길이 기간. GA4 상대 날짜 문법으로 돌려준다
export function previousRange(period) {
  return { today: ['yesterday', 'yesterday'], '7daysAgo': ['13daysAgo', '7daysAgo'], '28daysAgo': ['55daysAgo', '28daysAgo'] }[period] || null;
}

// 이전 기간 대비 증감 문구. 이전 값이 0이면 비율 대신 '새로 생김'
export function delta(current, previous) {
  const now = Number(current) || 0;
  const before = Number(previous) || 0;
  if (!before && !now) return { text: '변화 없음', direction: 0 };
  if (!before) return { text: '이전 기간 0 → 새로 생김', direction: 1 };
  const change = (now - before) / before;
  const percent = Math.round(Math.abs(change) * 100);
  if (!percent) return { text: '이전 기간과 같음', direction: 0 };
  return { text: '이전 기간보다 ' + percent + '% ' + (change > 0 ? '늘었음' : '줄었음'), direction: change > 0 ? 1 : -1 };
}

// 방문 한 번에 본 페이지 수. 세션이 없으면 0
export const pagesPerSession = (views, sessions) => (sessions > 0 ? views / sessions : 0);

// 요일(0=일)·시(0~23) 행을 7×6칸(4시간 묶음)으로 모은다. 좁은 화면에서도 한눈에 보이도록 24칸을 쓰지 않는다
export const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
export const HOUR_BLOCKS = ['0~3시', '4~7시', '8~11시', '12~15시', '16~19시', '20~23시'];
export function heatmap(rows) {
  const grid = Array.from({ length: 7 }, () => Array(6).fill(0));
  for (const row of rows) {
    const day = Number(row.dimensions?.[0]);
    const hour = Number(row.dimensions?.[1]);
    if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    grid[day][Math.floor(hour / 4)] += Number(row.value) || 0;
  }
  // 월요일부터 보이도록 일요일을 맨 뒤로 보낸다
  const order = [1, 2, 3, 4, 5, 6, 0];
  let peak = { day: -1, block: -1, value: 0 };
  for (const day of order) grid[day].forEach((value, block) => { if (value > peak.value) peak = { day, block, value }; });
  return { rows: order.map((day) => ({ day, label: DAY_NAMES[day], cells: grid[day] })), peak, max: Math.max(1, ...grid.flat()) };
}

// 실사용 성능 등급 이벤트(vitals_<지표>_<등급>)를 지표별 좋음 비율로 묶는다
const VITALS = { lcp: '첫 화면 표시(LCP)', inp: '반응 속도(INP)', cls: '화면 밀림(CLS)' };
const RATINGS = ['good', 'ni', 'poor'];
export function vitals(rows) {
  const counts = {};
  for (const row of rows) {
    const match = /^vitals_(lcp|inp|cls)_(good|ni|poor)$/.exec(row.label);
    if (!match) continue;
    (counts[match[1]] ||= { good: 0, ni: 0, poor: 0 })[match[2]] += row.value;
  }
  return Object.keys(VITALS).filter((key) => counts[key]).map((key) => {
    const entry = counts[key];
    const total = RATINGS.reduce((sum, rating) => sum + entry[rating], 0);
    return { key, label: VITALS[key], total, good: entry.good, ni: entry.ni, poor: entry.poor, goodRate: total ? entry.good / total : 0 };
  });
}

// 독자 기능 이벤트 이름 → 운영자가 읽는 이름. 여기 없는 이벤트는 기능 표에 넣지 않는다
export const FEATURE_NAMES = Object.freeze({
  palette_run: '빠른 이동(Ctrl+K) 실행', quiz_answer: '복습 문제 풀기', search: '지면 검색', share: '공유', menu_open: '전체 메뉴 열기', menu_sub: '메뉴에서 분야 이동',
  view_tab: 'IT·종합 화면 전환', src_open: '출처 펼치기', more: '목록 더 보기', to_top: '맨 위로', split_open: '보도 비교 펼치기', split_home: '1면에서 보도 비교 열기',
  archive: '지난 호 열기', report: '오류 신고 열기', discovery_open: '고정 페이지 열기', source_open: '원문 기사로 이동', read_end: '페이지 끝까지 읽음',
  reader_feed_copy: 'RSS 주소 복사', reader_feed_open: 'RSS 열기', reader_subscribe_open: '메일 받아보기 안내 열기', reader_share: '독자 안내에서 공유',
});
export function features(rows) {
  return rows.filter((row) => FEATURE_NAMES[row.label]).map((row) => ({ ...row, name: FEATURE_NAMES[row.label] })).sort((a, b) => b.value - a.value);
}

// 읽기 준비 성공·실패 이벤트로 실패율을 구한다. 둘 다 없으면 null
export function loadHealth(rows) {
  const count = (name) => rows.find((row) => row.label === name)?.value || 0;
  const ready = count('app_ready');
  const failed = count('app_load_error');
  if (!ready && !failed) return null;
  return { ready, failed, rate: failed / (ready + failed) };
}

// 페이지별 조회(page_view)·끝까지 읽음(read_end)·원문 이동(source_open)을 묶어 비율을 낸다. 조회가 적은 페이지도 표시하되 정렬은 조회 순
export function pageDepth(rows) {
  const pages = {};
  for (const row of rows) {
    const [path, name] = row.dimensions || [];
    if (!path || !['page_view', 'read_end', 'source_open'].includes(name)) continue;
    (pages[path] ||= { path, views: 0, ends: 0, sources: 0 })[{ page_view: 'views', read_end: 'ends', source_open: 'sources' }[name]] += row.value;
  }
  return Object.values(pages).filter((page) => page.views > 0)
    .map((page) => ({ ...page, endRate: Math.min(1, page.ends / page.views), sourceRate: Math.min(1, page.sources / page.views) }))
    .sort((a, b) => b.views - a.views || a.path.localeCompare(b.path));
}

// 숫자를 보고 운영자에게 먼저 알려 줄 문장을 고른다. 표본이 작으면 판단을 미루고 그렇다고 말한다
export function interpret(input) {
  const notes = [];
  const { users = 0, views = 0, sessions = 0, previousUsers, engagementRate, groups = [], load, vitalsRows = [], peak } = input;
  if (!users) return ['이 기간에 집계된 방문이 없습니다. 기간을 늘리거나 GA4 수집 상태를 확인해 주세요.'];
  if (users < 30) notes.push('방문자가 ' + users + '명이라 비율은 몇 명의 행동으로도 크게 흔들립니다. 추세는 28일 기준으로 보세요.');
  const depth = pagesPerSession(views, sessions);
  if (sessions && depth < 1.3) notes.push('방문 한 번에 ' + depth.toFixed(2) + '페이지를 봅니다. 대부분 첫 페이지만 읽고 떠나므로 다음 기사·관련 기사 연결이 가장 효과가 큽니다.');
  else if (sessions && depth >= 2) notes.push('방문 한 번에 ' + depth.toFixed(1) + '페이지를 봅니다. 지면 안 이동이 잘 되고 있습니다.');
  if (Number.isFinite(previousUsers)) {
    const change = delta(users, previousUsers);
    if (change.direction) notes.push('방문자가 ' + change.text.replace('이전 기간보다 ', '이전 같은 기간보다 ') + '.');
  }
  if (Number.isFinite(engagementRate) && engagementRate > 0 && engagementRate < 0.4) notes.push('참여율이 ' + Math.round(engagementRate * 100) + '%입니다. 10초 안에 떠나는 방문이 많으니 첫 화면 맨 위 3줄 요약을 점검하세요.');
  const total = groups.reduce((sum, group) => sum + group.value, 0);
  const ai = groups.find((group) => group.group === 'ai');
  const search = groups.find((group) => group.group === 'search');
  if (total && ai?.value) notes.push('AI 답변 도구에서 ' + ai.value + '번 들어왔습니다(' + ai.sources.join(', ') + '). llms.txt·구조화 데이터가 일하고 있습니다.');
  else if (total) notes.push('아직 AI 답변 도구에서 들어온 방문이 없습니다. GEO 효과는 몇 주 단위로 확인하세요.');
  if (total && search && search.value / total >= 0.3) notes.push('유입의 ' + Math.round(search.value / total * 100) + '%가 검색엔진입니다. 검색 실적 표에서 클릭이 나는 검색어를 확인하세요.');
  if (load && load.failed && load.rate >= 0.05) notes.push('지면 불러오기 실패가 ' + Math.round(load.rate * 100) + '%(' + load.failed + '회)입니다. 배포 기록과 브라우저 오류를 먼저 확인하세요.');
  const slow = vitalsRows.find((row) => row.total >= 5 && row.goodRate < 0.75);
  if (slow) notes.push(slow.label + '가 좋음 기준을 만족한 방문이 ' + Math.round(slow.goodRate * 100) + '%입니다. 성능 예산을 다시 확인하세요.');
  if (peak && peak.value > 0) notes.push('가장 많이 읽는 때는 ' + DAY_NAMES[peak.day] + '요일 ' + HOUR_BLOCKS[peak.block] + '입니다.');
  return notes;
}

// 표를 CSV 문자열로. 엑셀이 한글을 깨뜨리지 않게 BOM을 붙이고, 수식으로 읽히는 첫 글자는 작은따옴표로 막는다
export function csv(rows) {
  const cell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  return '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

// /it/<날짜-번호>/ 같은 경로를 사람이 읽는 제목으로 바꾼다. feed는 공개 feed.json
export function pageTitles(feed) {
  const titles = new Map([['/', '첫 화면'], ['/it/', 'IT 브리핑 모아보기'], ['/archive/', '지난 호'], ['/topics/', '이슈 추적'], ['/indicators/', '경제 지표'], ['/law/', '판례·입법'], ['/law/calendar/', '입법 캘린더'], ['/about/how/', '작동 원리']]);
  for (const item of feed?.items || []) {
    try {
      const path = new URL(item.url).pathname;
      if (item.title) titles.set(path, item.title);
    } catch { /* 주소가 아니면 건너뛴다 */ }
  }
  return (path) => {
    if (titles.has(path)) return titles.get(path);
    const issue = /^\/(\d{4}-\d{2}-\d{2})(?:\.html)?\/?$/.exec(path);
    return issue ? issue[1] + '호' : '';
  };
}

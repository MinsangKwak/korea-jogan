import { CONFIG } from './config.js';
import { request, loadReports, loadRealtime, values, rows, explain } from './api.js';
import { groupSources, delta, pagesPerSession, heatmap, HOUR_BLOCKS, vitals, features, loadHealth, pageDepth, interpret, csv, pageTitles } from './insights.js';
import { loadPilotQuestions } from './question-pilot.js';
import { initSearch } from './search.js';

const $ = (id) => document.getElementById(id);
const number = (value) => new Intl.NumberFormat('ko-KR').format(value);
const clock = (value = new Date()) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(value) + ' KST';
const stamp = (value) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(value) + ' KST';
const kstToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const scope = 'https://www.googleapis.com/auth/analytics.readonly';
const storageKey = 'jogan.admin.oauth-client-id';
// 이 브라우저로 신문을 열어도 방문자로 세지 않게 표시한다. 운영자 접속이 통계에 섞이지 않는다
try { localStorage.setItem('kj-internal', '1'); } catch {}
let clientId = CONFIG.clientId;
try { clientId ||= localStorage.getItem(storageKey) || ''; } catch {}
let token = '';
let expiry = 0;
let epoch = 0;
let controller;
let timer;
let expiryTimer;
let busy = false;
let paused = false;
let googleLoading;
let authPending = false;
let searchController;

// 신문 화면의 섹션 id → 메뉴 이름. 이벤트 이름은 section_<id>로 들어온다
// 2026-12-09 프로토타입 개편부터 front·it·general·regions·numbers·issues, 그 앞의 id는 지난 기록 이름표로 남긴다
const SECTION_NAMES = { front: '머리기사', it: 'IT 브리핑', general: '종합뉴스', numbers: '오늘의 경제 지표', issues: '이슈 추적', itBriefing: 'IT 브리핑(옛)', home: '종합 1면', track: '추적', media: '언론', national: '전국', regions: '지역', politics: '정치', economy: '경제', industry: '산업', fiscal: '재정' };
const LIST_IDS = ['devices', 'topPages', 'channels', 'sections', 'regions', 'sources', 'campaigns', 'landings', 'returning', 'readerActions', 'pilotActions', 'lawEntryActions', 'lawEditionRate', 'sourceGroups', 'heatmap', 'pageDepth', 'features', 'vitals'];
const DELTA_IDS = ['reportUsersDelta', 'reportViewsDelta', 'reportSessionsDelta', 'reportTimeDelta'];
// 오늘·최근 7일 칸의 기본 설명. 조회 뒤에는 '고유 사용자' 자리에 조회수가 들어간다
const NOTES = { today: '오늘 0시부터 · 고유 사용자', week: '오늘 포함 7일 · 고유 사용자' };
const GOAL_USERS = CONFIG.goalUsers28;
const GOAL_HINT = '기간을 최근 28일로 고르면 4주 목표(외부 방문자 ' + GOAL_USERS + '명) 진행률을 함께 보여 줍니다.';
const STAT_IDS = ['todayUsers', 'todayTime', 'weekUsers', 'weekTime', 'reportUsers', 'reportViews', 'reportSessions', 'reportTimeAvg', 'reportDepth', 'reportEngagement'];
const percent = (value) => new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 0 }).format(value);
// 마지막으로 그린 표를 CSV로 내보낼 때 쓴다. 연결을 끊으면 비운다
let lastExport = null;
// 공개 feed.json으로 IT 기사 경로를 제목으로 바꾼다. 실패하면 경로만 보인다
let titlesLoading;
function loadTitles() {
  titlesLoading ||= request('/feed.json').then(pageTitles).catch(() => { titlesLoading = null; return pageTitles(null); });
  return titlesLoading;
}
// GA4는 지역·도시 이름을 영어로 준다. 국내 시·도와 그 도시 이름만 한국어로 바꾸고 나머지는 그대로 둔다
const PLACE_NAMES = {
  Seoul: '서울', Busan: '부산', Incheon: '인천', Daegu: '대구', Daejeon: '대전', Gwangju: '광주', Ulsan: '울산',
  'Sejong-si': '세종', Sejong: '세종', 'Gyeonggi-do': '경기', 'Gangwon-do': '강원', 'Gangwon State': '강원',
  'Chungcheongbuk-do': '충북', 'North Chungcheong': '충북', 'Chungcheongnam-do': '충남', 'South Chungcheong': '충남',
  'Jeollabuk-do': '전북', 'North Jeolla': '전북', 'Jeonbuk State': '전북', 'Jeollanam-do': '전남', 'South Jeolla': '전남',
  'Gyeongsangbuk-do': '경북', 'North Gyeongsang': '경북', 'Gyeongsangnam-do': '경남', 'South Gyeongsang': '경남',
  'Jeju-do': '제주', Jeju: '제주', 'Jeju-si': '제주'
};
const placeRows = (data) => data.map((item) => ({ ...item, label: PLACE_NAMES[item.label] || item.label }));
// 초 → '1분 12초'처럼 읽기 쉬운 길이. 값이 없으면 '—'
function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const s = Math.round(seconds);
  if (s < 60) return s + '초';
  if (s < 3600) return Math.floor(s / 60) + '분' + (s % 60 ? ' ' + (s % 60) + '초' : '');
  return Math.floor(s / 3600) + '시간' + (Math.floor(s % 3600 / 60) ? ' ' + Math.floor(s % 3600 / 60) + '분' : '');
}
const perUser = (total, users) => (users ? total / users : 0);

let activeTrendPoint;
function hideTrendTooltip() {
  $('trendTooltip').hidden = true;
  for (const id of ['trendTooltipDate', 'trendTooltipUsers', 'trendTooltipViews']) $(id).textContent = '';
  activeTrendPoint?.removeAttribute('data-active');
  activeTrendPoint = null;
}

// 양 끝 열과 가로 스크롤 뒤에도 툴팁이 패널 밖으로 넘치지 않게 한다
function positionTrendTooltip() {
  if (!activeTrendPoint) return;
  const plot = $('trendPlot').getBoundingClientRect();
  const point = activeTrendPoint.getBoundingClientRect();
  const width = $('trendTooltip').offsetWidth;
  const left = point.left + point.width / 2 - plot.left - width / 2;
  $('trendTooltip').style.left = Math.max(0, Math.min(left, plot.width - width)) + 'px';
}

function showTrendTooltip(point) {
  hideTrendTooltip();
  activeTrendPoint = point;
  point.dataset.active = '';
  $('trendTooltipDate').textContent = point.dataset.date;
  $('trendTooltipUsers').textContent = point.dataset.users + '명';
  $('trendTooltipViews').textContent = point.dataset.views + '회';
  $('trendTooltip').hidden = false;
  positionTrendTooltip();
}

function validClient(value) { return /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(value); }
function message(text) { $('authMessage').textContent = text; }
function connection(text) { $('connection').textContent = text; }

function emptyPanels() {
  hideTrendTooltip();
  $('trendViewport').style.removeProperty('--n');
  for (const id of STAT_IDS) $(id).textContent = '—';
  for (const id of DELTA_IDS) $(id).textContent = '';
  resetNotes();
  $('realtime').textContent = '지금 접속 —';
  $('loadHealth').textContent = '—';
  $('exportCsv').disabled = true;
  lastExport = null;
  $('todayNote').textContent = NOTES.today;
  $('weekNote').textContent = NOTES.week;
  for (const id of [...LIST_IDS, 'trendChart', 'trendAxis']) $(id).replaceChildren();
  $('trendChart').setAttribute('aria-label', '연결 전');
  inflow = { channels: [], sources: [], landings: [] };
  channel = '';
  $('channelScope').textContent = '';
  $('reportClock').textContent = '불러오기 전';
  $('reportTime').textContent = '기간별 보고서는 GA4 속성 시간대를 따르며, 오늘의 수치는 집계가 늦을 수 있습니다.';
  $('reportError').textContent = '';
}

function disconnect(text = '연결을 해제했습니다. 다시 연결하면 최신 통계를 조회합니다.') {
  searchController?.reset('Google 연결을 해제했습니다. 검색에 다시 연결해 주세요.');
  token = '';
  expiry = 0;
  authPending = false;
  epoch += 1;
  controller?.abort();
  clearTimeout(timer);
  clearTimeout(expiryTimer);
  busy = false;
  $('privateData').hidden = true;
  $('disconnect').hidden = true;
  $('connect').hidden = false;
  $('connect').disabled = false;
  $('refresh').disabled = false;
  $('refresh').textContent = '새로고침';
  $('reportSection').removeAttribute('aria-busy');
  emptyPanels();
  $('authTitle').textContent = 'Google 계정으로 통계 연결';
  connection('연결 전');
  message(text);
}

function googleLibrary() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (googleLoading) return googleLoading;
  googleLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const finish = (error) => {
      clearTimeout(timeout);
      script.onload = script.onerror = null;
      if (error) { script.remove(); reject(error); } else resolve();
    };
    const timeout = setTimeout(() => finish(new Error('Google 인증 도구 시간 초과')), CONFIG.timeoutMs);
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => finish(window.google?.accounts?.oauth2 ? null : new Error('Google 인증 도구 오류'));
    script.onerror = () => finish(new Error('Google 인증 도구 연결 실패'));
    document.head.append(script);
  }).catch((error) => { googleLoading = null; throw error; });
  return googleLoading;
}

function showEmpty(target) {
  const empty = document.createElement('p');
  empty.className = 'admin-empty';
  empty.textContent = '이 기간에 집계된 데이터가 없습니다.';
  target.append(empty);
}

// 목록 표. columns는 숫자 열 이름들, 각 항목의 cells가 그 열에 들어갈 글자다(없으면 value)
function table(target, data, heading, columns) {
  target.replaceChildren();
  if (!data.length) {
    showEmpty(target);
    return;
  }
  const labels = [].concat(columns);
  const element = document.createElement('table');
  element.className = 'admin-table kms-table';
  const caption = document.createElement('caption');
  caption.className = 'kj-sr';
  caption.textContent = [heading, ...labels].join(' · ');
  element.append(caption);
  const head = element.createTHead().insertRow();
  for (const label of [heading, ...labels]) {
    const th = document.createElement('th');
    th.scope = 'col'; th.textContent = label; head.append(th);
  }
  const body = element.createTBody();
  // 막대 길이는 목록의 가장 큰 value 대비 비율. 값은 오른쪽 숫자 열이 그대로 읽힌다
  const max = Math.max(1, ...data.map((entry) => entry.value));
  for (const entry of data) {
    const row = body.insertRow();
    const name = row.insertCell();
    const label = document.createElement('span');
    label.textContent = entry.label === '(not set)' ? '분류되지 않음' : entry.label;
    const meter = document.createElement('span');
    meter.className = 'admin-meter';
    meter.setAttribute('aria-hidden', 'true');
    meter.style.setProperty('--w', Math.max(2, entry.value / max * 100) + '%');
    name.append(label, meter);
    for (const cell of entry.cells || [number(entry.value)]) {
      const td = row.insertCell();
      td.className = 'kms-table__num';
      td.textContent = cell;
    }
  }
  target.append(element);
}

// 섹션 이벤트를 섹션마다 읽은 사람·평균 체류·총 체류로 묶는다. 막대와 순서는 총 체류 시간 기준
function sectionStats(data) {
  const by = {};
  for (const item of data) {
    const match = /^(section|dwell)_(.+)$/.exec(item.label);
    if (!match) continue;
    const entry = by[match[2]] ||= { readers: 0, seconds: 0, dwellers: 0 };
    if (match[1] === 'section') entry.readers = item.metrics[0];
    else { entry.dwellers = item.metrics[0]; entry.seconds = item.metrics[2]; }
  }
  return Object.entries(by)
    .map(([id, entry]) => ({ label: SECTION_NAMES[id] || id, value: entry.seconds, readers: entry.readers, cells: [number(entry.readers), duration(perUser(entry.seconds, entry.dwellers)), duration(entry.seconds)] }))
    .sort((a, b) => b.value - a.value || b.readers - a.readers);
}

// 기간 추이의 열 전체를 선택해 날짜·방문자·조회수를 마우스·터치·키보드로 읽는다
function trend(data, hourly) {
  const points = data.map((item) => {
    const key = item.label;
    const text = hourly ? Number(key.slice(8, 10)) + '시' : Number(key.slice(4, 6)) + '/' + Number(key.slice(6, 8));
    const date = `${key.slice(0, 4)}년 ${Number(key.slice(4, 6))}월 ${Number(key.slice(6, 8))}일` + (hourly ? ` ${Number(key.slice(8, 10))}시` : '');
    return { key, text, date, users: item.value, views: item.second };
  }).sort((a, b) => a.key.localeCompare(b.key));
  const box = $('trendChart');
  hideTrendTooltip();
  $('trendViewport').style.setProperty('--n', Math.max(1, points.length));
  box.replaceChildren();
  $('trendAxis').replaceChildren();
  if (!points.length) {
    showEmpty(box);
    box.setAttribute('aria-label', '이 기간에 집계된 데이터가 없습니다');
    return;
  }
  const max = Math.max(1, ...points.map((point) => point.users));
  $('trendViewport').scrollLeft = 0;
  for (const point of points) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'admin-chart-point';
    button.dataset.date = point.date;
    button.dataset.users = number(point.users);
    button.dataset.views = number(point.views);
    button.setAttribute('aria-label', `${point.date} · 방문자 ${number(point.users)}명 · 조회수 ${number(point.views)}회`);
    const bar = document.createElement('span');
    bar.className = 'admin-bar';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.setProperty('--h', Math.max(2, point.users / max * 100) + '%');
    if (!point.users) bar.dataset.zero = '';
    button.append(bar);
    box.append(button);
  }
  box.setAttribute('aria-label', '방문자 추이');
  const peak = points.reduce((a, b) => (b.users > a.users ? b : a));
  for (const text of [points[0].text, '최고 ' + peak.text + ' · ' + number(peak.users) + '명', points.at(-1).text]) {
    const span = document.createElement('span');
    span.textContent = text;
    $('trendAxis').append(span);
  }
}

function resetNotes(text = '통계를 불러오면 여기에 먼저 볼 점을 적습니다.') {
  const item = document.createElement('li');
  item.textContent = text;
  $('notes').replaceChildren(item);
}

// 요일×4시간 조회수 표. 칸의 진하기(--a)는 가장 많은 칸 대비 비율이고 숫자는 그대로 읽힌다
function renderHeatmap(data) {
  const target = $('heatmap');
  target.replaceChildren();
  if (!data.rows.some((row) => row.cells.some(Boolean))) {
    showEmpty(target);
    return;
  }
  const element = document.createElement('table');
  element.className = 'admin-heatmap';
  const caption = document.createElement('caption');
  caption.className = 'kj-sr';
  caption.textContent = '요일·시간대별 조회수';
  element.append(caption);
  const head = element.createTHead().insertRow();
  for (const label of ['요일', ...HOUR_BLOCKS]) {
    const th = document.createElement('th');
    th.scope = 'col'; th.textContent = label; head.append(th);
  }
  const body = element.createTBody();
  for (const row of data.rows) {
    const tr = body.insertRow();
    const th = document.createElement('th');
    th.scope = 'row'; th.textContent = row.label; tr.append(th);
    for (const value of row.cells) {
      const td = tr.insertCell();
      td.textContent = number(value);
      td.style.setProperty('--a', (value / data.max).toFixed(2));
      if (!value) td.dataset.zero = '';
    }
  }
  target.append(element);
}

// 통합 유입 표: 채널을 고르면 소스·매체와 첫 지면을 그 채널로 좁힌다
const CHANNEL_NAMES = { 'Organic Search': '검색', Direct: '직접 방문', Referral: '다른 사이트 링크', 'Organic Social': '커뮤니티·SNS', 'Paid Search': '검색 광고', Email: '이메일', Unassigned: '분류되지 않음' };
let inflow = { channels: [], sources: [], landings: [] };
let channel = '';

// 같은 항목이 여러 채널에 나뉘어 오면 세션과 참여 시간을 더한다. 방문자는 겹칠 수 있어 더하지 않는다
function narrowed(list) {
  const by = new Map();
  for (const item of list) {
    if (channel && item.dimensions[1] !== channel) continue;
    const entry = by.get(item.label) || { label: item.label, value: 0, seconds: 0 };
    entry.value += item.value;
    entry.seconds += item.metrics[2] || 0;
    by.set(item.label, entry);
  }
  return [...by.values()].sort((a, b) => b.value - a.value).slice(0, 10).map(sessionCells);
}

function sessionCells(entry) {
  return { ...entry, cells: [number(entry.value), entry.value && !entry.seconds ? '0초' : duration(perUser(entry.seconds, entry.value))] };
}

function renderChannels() {
  if (channel && !inflow.channels.some((item) => item.label === channel)) channel = '';
  const columns = ['세션', '세션당 참여'];
  const name = (label) => CHANNEL_NAMES[label] || label;
  table($('channels'), inflow.channels.map((item) => sessionCells({ label: item.label, value: item.value, seconds: item.metrics[1] || 0 })), '채널', columns);
  $('channels').querySelectorAll('tbody tr th, tbody tr td:first-child').forEach((cell, index) => {
    const item = inflow.channels[index];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'admin-pick';
    button.textContent = name(item.label);
    button.setAttribute('aria-pressed', String(channel === item.label));
    button.addEventListener('click', () => {
      channel = channel === item.label ? '' : item.label;
      renderChannels();
      $('channels').querySelectorAll('.admin-pick')[index]?.focus();
    });
    cell.firstChild.replaceWith(button);
  });
  $('channelScope').textContent = channel ? name(channel) + ' 채널만 보는 중 · 다시 누르면 전체' : '전체 채널 · 채널 이름을 누르면 아래 두 표가 좁혀집니다.';
  table($('sources'), narrowed(inflow.sources), '소스 / 매체', columns);
  table($('landings'), narrowed(inflow.landings), '처음 들어온 페이지', columns);
}

function renderReports(reports, periodLabel, questions, titleOf = () => '') {
  const [summary, today, week, trendReport, sections, pages, channels, regions, devices, questionActions, sources, campaigns, landings, returning, readerActions, previous, engagement, sourceRows, dayHour, events, depthReport] = reports;
  const totals = values(summary);
  const before = values(previous);
  const engagementRate = values(engagement)[0];
  $('reportUsers').textContent = number(totals[0] || 0);
  $('reportViews').textContent = number(totals[1] || 0);
  $('reportSessions').textContent = number(totals[2] || 0);
  $('reportTimeAvg').textContent = duration(perUser(totals[3], totals[0]));
  $('reportDepth').textContent = totals[2] ? pagesPerSession(totals[1] || 0, totals[2]).toFixed(2) : '—';
  $('reportEngagement').textContent = Number.isFinite(engagementRate) && totals[2] ? percent(engagementRate) : '—';
  // 이전 같은 길이 기간 대비. 체류는 1인 평균끼리 비교한다
  const pairs = [[totals[0], before[0]], [totals[1], before[1]], [totals[2], before[2]], [perUser(totals[3], totals[0]), perUser(before[3], before[0])]];
  DELTA_IDS.forEach((id, index) => {
    const change = delta(...pairs[index]);
    $(id).textContent = change.text;
    $(id).dataset.direction = String(change.direction);
  });
  // 28일 목표(외부 방문자 CONFIG.goalUsers28명, planning/growth.md). 이 브라우저 같은 내부 접속은 GA4에서 이미 빠진다
  $('goalProgress').textContent = $('period').value === '28daysAgo'
    ? '4주 목표 · 외부 방문자 ' + number(totals[0] || 0) + '명 / ' + number(GOAL_USERS) + '명 (' + Math.min(100, Math.round((totals[0] || 0) / GOAL_USERS * 100)) + '%)'
    : GOAL_HINT;
  for (const [key, report] of [['today', today], ['week', week]]) {
    const [users = 0, seconds = 0, views = 0] = values(report);
    $(key + 'Users').textContent = number(users);
    $(key + 'Time').textContent = duration(perUser(seconds, users));
    $(key + 'Note').textContent = NOTES[key].replace('고유 사용자', '조회수 ' + number(views));
  }
  trend(rows(trendReport), $('period').value === 'today');
  table($('sections'), sectionStats(rows(sections)), '섹션', ['읽은 사람', '1인 평균', '총 체류']);
  const named = (path) => (titleOf(path) ? titleOf(path) + ' · ' + path : path);
  table($('topPages'), rows(pages).map((item) => ({ ...item, label: named(item.label), cells: [number(item.value), duration(perUser(item.metrics[2], item.metrics[1]))] })), '페이지', ['조회수', '1인 평균']);
  table($('regions'), placeRows(rows(regions)), '지역', '방문자');
  const deviceNames = { desktop: '데스크톱', mobile: '모바일', tablet: '태블릿' };
  table($('devices'), rows(devices).map((item) => ({ ...item, label: deviceNames[item.label] || item.label })), '기기', '방문자');
  const acquisitionRows = (report) => rows(report).map((item) => ({ ...item, cells: [number(item.value), number(item.second), item.value && !item.metrics[2] ? '0초' : duration(perUser(item.metrics[2], item.value))] }));
  const columns = ['세션', '방문자', '세션당 참여'];
  table($('campaigns'), acquisitionRows(campaigns).map((item) => ({ ...item, label: (item.label === '(not set)' ? '캠페인 미지정' : item.label) + ' · ' + (item.dimensions[1] || '매체 미기록') })), '캠페인 · 소스 / 매체', columns);
  inflow = { channels: rows(channels), sources: rows(sources), landings: rows(landings) };
  renderChannels();
  const visitorTypes = { new: '첫 방문', returning: '재방문', '(not set)': '분류되지 않음' };
  table($('returning'), acquisitionRows(returning).map((item) => ({ ...item, label: visitorTypes[item.label] || item.label })), '방문 유형', columns);
  if (questions) {
    const actionRows = rows(questionActions);
    const incomplete = questionActions.metadata?.subjectToThresholding || questionActions.metadata?.dataLossFromOtherRow || questionActions.rowCount > actionRows.length;
    const questionRows = questions.map(({ label, path }) => {
      const counts = ['question_source', 'question_term', 'question_calendar'].map((name) => actionRows.find((item) => item.label === path && item.dimensions[1] === name)?.value);
      return { label, value: counts[0] || 0, cells: counts.map((count) => count == null && incomplete ? '—' : number(count || 0)) };
    });
    table($('pilotActions'), questionRows, '질문', ['근거 원문', '용어 풀이', '캘린더']);
  } else {
    $('pilotActions').textContent = '질문 목록을 불러오지 못했습니다. 새로고침으로 다시 조회해 주세요.';
  }
  const actionNames = { reader_law_open: '신문에서 법률면 열기 · 전체', reader_feed_copy: 'RSS 주소 복사', reader_feed_open: 'RSS 열기', reader_subscribe_open: '받아보기 안내 열기', reader_subscribe_link_it: 'IT 브리핑 끝에서 받아보기', reader_subscribe_link_it_page: 'IT 기사 페이지에서 받아보기', reader_topic_open: '이슈 기록으로 이동', reader_indicator_open: '경제 지표로 이동', reader_share: '공유 실행' };
  const actions = rows(readerActions);
  renderLawEntry(readerActions, actions);
  const general = actions.filter((item) => item.label === 'reader_law_open' || !item.label.startsWith('reader_law_'));
  table($('readerActions'), general.map((item) => ({ ...item, label: actionNames[item.label] || item.label, cells: [number(item.value), number(item.second)] })), '읽기·받아보기 행동', ['횟수', '사용자']);
  $('acquisitionNote').textContent = [sources, campaigns, landings, returning, readerActions].some((report) => report.metadata?.subjectToThresholding)
    ? 'Google의 개인정보 보호 기준으로 일부 소규모 자료가 생략될 수 있습니다. 유입 표는 상위 10개이므로 전체 합계와 다를 수 있습니다.'
    : '유입 표는 상위 10개 기준입니다. 방문자는 여러 유입·방문 유형에 겹칠 수 있어 합산하지 않습니다. 적은 표본에서는 인원과 참여 시간을 함께 비교하세요.';
  renderReaders({ totals, before, engagementRate, sourceRows, dayHour, events, depthReport, named });
  $('reportClock').textContent = clock() + ' 갱신';
  $('reportTime').textContent = `${periodLabel} · ${summary.metadata?.timeZone || 'GA4 속성 시간대'} 기준 · 오늘의 수치는 집계가 늦을 수 있습니다.`;
}

// 03 독자 이해: 유입 갈래·시간대·읽기 깊이·기능·성능·불러오기 상태와 자동 해석
function renderReaders({ totals, before, engagementRate, sourceRows, dayHour, events, depthReport, named }) {
  const groups = groupSources(rows(sourceRows));
  table($('sourceGroups'), groups.map((group) => ({ label: group.label + (group.sources.length ? ' · ' + group.sources.join(', ') : ''), value: group.value })), '유입 갈래', '세션');
  const grid = heatmap(rows(dayHour));
  renderHeatmap(grid);
  const depth = pageDepth(rows(depthReport));
  table($('pageDepth'), depth.slice(0, 10).map((page) => ({ label: named(page.path), value: page.views, cells: [number(page.views), percent(page.endRate), percent(page.sourceRate)] })), '페이지', ['조회', '끝까지', '원문 이동']);
  const eventRows = rows(events);
  table($('features'), features(eventRows).slice(0, 12).map((item) => ({ ...item, label: item.name, cells: [number(item.value), number(item.second)] })), '기능', ['횟수', '사용자']);
  const vitalRows = vitals(eventRows);
  table($('vitals'), vitalRows.map((row) => ({ label: row.label, value: row.good, cells: [percent(row.goodRate), number(row.ni), number(row.poor)] })), '지표', ['좋음 비율', '개선 필요', '나쁨']);
  const health = loadHealth(eventRows);
  $('loadHealth').textContent = health ? '성공 ' + number(health.ready) + '회 · 실패 ' + number(health.failed) + '회 · 실패율 ' + percent(health.rate) : '이 기간에 지면 불러오기 기록이 없습니다.';
  const notes = interpret({ users: totals[0] || 0, views: totals[1] || 0, sessions: totals[2] || 0, previousUsers: before.length ? before[0] || 0 : undefined, engagementRate, groups, load: health, vitalsRows: vitalRows, peak: grid.peak });
  $('notes').replaceChildren(...notes.map((text) => { const item = document.createElement('li'); item.textContent = text; return item; }));
  lastExport = [
    ['구분', '항목', '값1', '값2', '값3'],
    ['요약', '방문자·조회수·세션', totals[0] || 0, totals[1] || 0, totals[2] || 0],
    ['요약', '이전 기간 방문자·조회수·세션', before[0] || 0, before[1] || 0, before[2] || 0],
    ...groups.map((group) => ['유입 갈래', group.label, group.value, group.sources.join(' '), '']),
    ...grid.rows.map((row) => ['요일·시간대', row.label, ...row.cells]),
    ...depth.map((page) => ['읽기 깊이', page.path, page.views, page.ends, page.sources]),
    ...features(eventRows).map((item) => ['기능', item.name, item.value, item.second, '']),
    ...vitalRows.map((row) => ['성능', row.label, row.good, row.ni, row.poor]),
  ];
  $('exportCsv').disabled = false;
}

function exportCsv() {
  if (!lastExport) return;
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([csv(lastExport)], { type: 'text/csv;charset=utf-8' }));
  link.href = url;
  link.download = 'korea-jogan-stats-' + $('period').value + '-' + kstToday() + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('exportCsv').addEventListener('click', exportCsv);

const LAW_PATHS = new Map([
  ['reader_law_from_search', '1면 검색창에서 검색'],
  ['reader_law_from_edition', '1면 기획에서 법률면 열기'],
  ['reader_law_from_article', '기사에서 관련 판례 열기'],
  ['reader_law_from_navigation', '메뉴·그 밖의 법률면 링크'],
  ['reader_law_official_open', '1면에서 공식 판결문 바로 열기'],
]);

function renderLawEntry(report, actions) {
  const count = (key) => actions.find((item) => item.label === key)?.value || 0;
  const viewed = count('reader_law_edition_view');
  const entered = count('reader_law_edition_entry');
  const partial = report.metadata?.subjectToThresholding || report.rowCount > actions.length;
  let summary = '선택 기간의 기획 지면 노출 기록이 없습니다.';
  if (partial || entered > viewed) {
    summary = '선택 기간의 노출·첫 진입 집계가 완전하지 않아 비율을 표시할 수 없습니다.';
  } else if (viewed) {
    const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
    summary = '진입률 ' + percent.format(entered / viewed) + ' · 노출 ' + number(viewed) + '회 중 첫 진입 ' + number(entered) + '회';
  }
  $('lawEditionRate').textContent = summary;
  const paths = actions.filter((item) => LAW_PATHS.has(item.label)).map((item) => ({
    ...item, label: LAW_PATHS.get(item.label), cells: [number(item.value), number(item.second)],
  }));
  table($('lawEntryActions'), paths, '경로', ['횟수', '사용자']);
}

function schedule() {
  clearTimeout(timer);
  if (!token || paused || document.hidden) return;
  timer = setTimeout(() => refresh(), CONFIG.reportRefreshMs);
}

async function refresh() {
  if (!token || busy || document.hidden) return;
  if (Date.now() >= expiry) return disconnect('인증이 만료되었습니다. Google 계정으로 다시 연결해 주세요.');
  const currentEpoch = epoch;
  controller = new AbortController();
  const signal = controller.signal;
  busy = true;
  $('refresh').disabled = true;
  $('refresh').textContent = '불러오는 중…';
  $('reportSection').setAttribute('aria-busy', 'true');
  connection('갱신 중');
  const period = $('period').value;
  const label = $('period').selectedOptions[0].textContent;
  try {
    const [data, questions, titleOf] = await Promise.all([loadReports(token, period, signal), loadPilotQuestions().catch(() => null), loadTitles()]);
    if (currentEpoch !== epoch) return;
    renderReports(data, label, questions, titleOf);
    // 실시간 숫자는 보조 정보라 실패해도 보고서 표시는 그대로 둔다
    loadRealtime(token, signal).then((active) => {
      if (currentEpoch === epoch) $('realtime').textContent = '지금 접속 ' + number(active) + '명';
    }).catch(() => {
      if (currentEpoch === epoch) $('realtime').textContent = '지금 접속 확인 실패';
    });
    $('reportError').textContent = '';
  } catch (error) {
    if (currentEpoch !== epoch) return;
    if (error.status === 401 || error.status === 403) return disconnect(explain(error));
    if (error.status === 429) paused = true;
    $('reportError').textContent = explain(error) + ' 표시된 기존 수치는 마지막 조회 결과입니다.';
  }
  busy = false;
  $('refresh').disabled = false;
  $('refresh').textContent = '새로고침';
  $('reportSection').removeAttribute('aria-busy');
  connection($('reportError').textContent ? '조회 실패' : '연결됨 · 자동 갱신');
  schedule();
}

function authorize() {
  if (!validClient(clientId)) {
    $('setup').open = true;
    message('최초 연결에 필요한 OAuth 클라이언트 ID를 설정해 주세요.');
    $('clientId').focus();
    return;
  }
  if (!window.google?.accounts?.oauth2) {
    $('connect').disabled = true;
    message('Google 인증 도구를 준비하고 있습니다.');
    googleLibrary().then(() => {
      $('connect').disabled = false;
      message('준비되었습니다. 연결 버튼을 눌러 Google 계정을 선택해 주세요.');
    }).catch(() => {
      $('connect').disabled = false;
      message('Google 인증 도구를 불러오지 못했습니다. 광고 차단 설정과 네트워크를 확인하고 다시 눌러 주세요.');
    });
    return;
  }
  const authEpoch = ++epoch;
  authPending = true;
  $('connect').disabled = true;
  message('Google 창에서 조회할 계정을 선택해 주세요.');
  const fail = () => {
    if (authEpoch !== epoch) return;
    authPending = false;
    $('connect').disabled = false;
    message('연결이 완료되지 않았습니다. 팝업 허용과 Google 동의 화면을 확인하고 다시 연결해 주세요.');
  };
  const client = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId, scope, include_granted_scopes: false,
    callback: (result) => {
      if (authEpoch !== epoch) return;
      if (result.error || !result.access_token || !window.google.accounts.oauth2.hasGrantedAllScopes(result, scope)) return fail();
      authPending = false;
      token = result.access_token;
      expiry = Date.now() + Math.max(0, Number(result.expires_in) * 1000 - 30000);
      if (!Number.isFinite(expiry) || expiry <= Date.now()) return disconnect('인증 유효 시간을 확인할 수 없습니다. 다시 연결해 주세요.');
      expiryTimer = setTimeout(() => disconnect('인증이 만료되었습니다. Google 계정으로 다시 연결해 주세요.'), expiry - Date.now());
      $('privateData').hidden = false;
      $('connect').hidden = true;
      $('disconnect').hidden = false;
      $('setup').open = false;
      paused = false;
      $('authTitle').textContent = 'Google 통계 연결됨';
      message('대한민국 조간의 통계를 조회합니다. 연결 해제 시 이 화면의 통계를 지웁니다.');
      refresh();
    }, error_callback: fail
  });
  try { client.requestAccessToken({ prompt: 'select_account' }); } catch { fail(); }
}

$('connect').addEventListener('click', authorize);
$('disconnect').addEventListener('click', () => {
  const previousToken = token;
  disconnect();
  if (previousToken) window.google?.accounts?.oauth2.revoke(previousToken, () => {});
  $('connect').focus();
});
$('refresh').addEventListener('click', () => { paused = false; refresh(); });
// 화면 배치만 바뀌어 멈춘 포인터 아래로 점이 들어온 경우는 사용자의 이동이 아니다
let lastPointerX = NaN;
let lastPointerY = NaN;
const rememberPointer = (event) => { lastPointerX = event.clientX; lastPointerY = event.clientY; };
for (const type of ['pointermove', 'pointerdown']) document.addEventListener(type, rememberPointer, { capture: true, passive: true });
$('trendChart').addEventListener('pointerover', (event) => {
  if (event.pointerType === 'touch') return;
  if (event.clientX === lastPointerX && event.clientY === lastPointerY) return;
  const point = event.target.closest('.admin-chart-point');
  if (point && !point.contains(event.relatedTarget)) showTrendTooltip(point);
});
$('trendChart').addEventListener('focusin', (event) => {
  const point = event.target.closest('.admin-chart-point');
  if (point) showTrendTooltip(point);
});
$('trendChart').addEventListener('click', (event) => {
  const point = event.target.closest('.admin-chart-point');
  if (point) showTrendTooltip(point);
});
$('trendChart').addEventListener('focusout', hideTrendTooltip);
$('trendPlot').addEventListener('pointerleave', () => {
  if (document.activeElement !== activeTrendPoint) hideTrendTooltip();
});
$('trendViewport').addEventListener('scroll', positionTrendTooltip, { passive: true });
window.addEventListener('resize', positionTrendTooltip);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hideTrendTooltip();
});
document.addEventListener('pointerdown', (event) => {
  if (!$('trendPlot').contains(event.target)) hideTrendTooltip();
});
$('period').addEventListener('change', () => {
  hideTrendTooltip();
  $('trendViewport').style.removeProperty('--n');
  epoch += 1;
  controller?.abort();
  busy = false;
  for (const id of ['reportUsers', 'reportViews', 'reportSessions', 'reportTimeAvg', 'reportDepth', 'reportEngagement']) $(id).textContent = '—';
  for (const id of DELTA_IDS) $(id).textContent = '';
  resetNotes('선택한 기간의 통계를 불러오고 있습니다.');
  $('loadHealth').textContent = '—';
  $('exportCsv').disabled = true;
  lastExport = null;
  $('goalProgress').textContent = GOAL_HINT;
  for (const id of [...LIST_IDS, 'trendChart', 'trendAxis']) $(id).replaceChildren();
  $('trendChart').setAttribute('aria-label', '선택한 기간의 통계를 불러오는 중');
  $('reportTime').textContent = '선택한 기간의 통계를 불러오고 있습니다.';
  paused = false;
  refresh();
});
$('configForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('clientId').value.trim();
  if (!validClient(value)) {
    $('clientId').setAttribute('aria-invalid', 'true');
    $('configError').textContent = 'apps.googleusercontent.com으로 끝나는 OAuth 클라이언트 ID를 입력해 주세요.';
    $('clientId').focus(); return;
  }
  disconnect('설정을 적용했습니다. Google 계정으로 연결해 주세요.');
  clientId = value;
  let saved = true;
  try { localStorage.setItem(storageKey, value); } catch { saved = false; }
  $('clientId').removeAttribute('aria-invalid');
  $('configError').textContent = '';
  if (!saved) message('이 브라우저에서 저장이 제한되어 이번 창에서만 설정을 유지합니다. Google 계정으로 연결해 주세요.');
  googleLibrary().catch(() => {});
  $('connect').focus();
});
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer);
  if (document.hidden) { if (token) connection('자동 갱신 일시 정지'); }
  else if (token && !paused) refresh();
});
window.addEventListener('pagehide', () => disconnect());
window.addEventListener('pageshow', (event) => { if (event.persisted) disconnect('Google 계정으로 다시 연결해 주세요.'); });
window.addEventListener('focus', () => {
  if (authPending) $('connect').disabled = false;
});
$('clientId').value = clientId;
if (!validClient(clientId)) {
  $('setup').open = true;
  message('최초 연결에는 Google OAuth 설정이 필요합니다. 아래 안내에서 클라이언트 ID를 등록해 주세요.');
} else googleLibrary().catch(() => {});

let publishedDate = '';
let catalogEdition = null;

function compareCatalog() {
  if (!catalogEdition) return;
  const date = catalogEdition.date;
  const comparison = publishedDate ? (date === publishedDate ? '발행일 일치' : '발행일 불일치') : '발행일 대조 대기';
  $('catalogStatus').textContent = '기사 API · ' + date + '호 · 기사 ' + number(catalogEdition.articleCount) + '건 · ' + comparison;
  $('retryCatalog').hidden = !publishedDate || publishedDate === date;
}

async function loadCatalog() {
  catalogEdition = null;
  $('retryCatalog').hidden = true;
  $('catalogStatus').textContent = '기사 API의 최신 호를 확인하고 있습니다.';
  try {
    const catalog = await request('/api/v1/index.json');
    const latest = catalog.editions.find((item) => item.date === catalog.latest);
    if (catalog.version !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(catalog.latest) || !latest || !Number.isSafeInteger(latest.articleCount) || latest.articleCount < 0) throw new Error('기사 색인 오류');
    catalogEdition = latest;
    compareCatalog();
  } catch {
    $('catalogStatus').textContent = '기사 API를 확인하지 못했습니다.';
    $('retryCatalog').hidden = false;
  }
}

// 오늘을 포함한 최근 7일(KST 날짜 문자열)
function recentDays(today) {
  const base = new Date(today + 'T00:00:00Z');
  return Array.from({ length: 7 }, (_, offset) => new Date(base.getTime() - offset * 86400000).toISOString().slice(0, 10));
}

// 실제 공개본의 배포 시각. 없거나 실패해도 발행 현황 표시는 그대로 둔다
async function loadDeployTime() {
  $('deployTime').textContent = '확인 중';
  try {
    const info = await request('/build-info.json');
    const date = new Date(info.builtAt);
    if (Number.isNaN(date.getTime())) throw new Error('배포 시각 없음');
    $('deployTime').textContent = stamp(date);
  } catch {
    $('deployTime').textContent = '확인하지 못함';
  }
}

// 배포 때 확인한 IT 원문 링크 중 열리지 않는 주소 수(공개 it-insights.json)
async function loadLinkHealth() {
  $('linkHealth').textContent = '확인 중';
  try {
    const data = await request('/data/it-insights.json');
    if (!Array.isArray(data.broken)) throw new Error('링크 점검 없음');
    $('linkHealth').textContent = data.broken.length ? '열리지 않는 원문 ' + number(data.broken.length) + '건' : '모두 열림';
  } catch {
    $('linkHealth').textContent = '확인하지 못함';
  }
}

async function loadPublishing() {
  publishedDate = '';
  compareCatalog();
  $('retryPublish').hidden = true;
  $('publishMessage').textContent = '공개된 최신 호를 확인하고 있습니다.';
  try {
    const index = await request('/data/issues/index.json');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(index.latest) || !Array.isArray(index.issues) || !index.issues.includes(index.latest)) throw new Error('잘못된 색인');
    const issue = await request('/data/issues/' + index.latest + '.json');
    if (issue.status !== 'published' || issue.date !== index.latest) throw new Error('공개 상태 불일치');
    publishedDate = index.latest;
    compareCatalog();
    $('latestIssue').textContent = index.latest;
    $('issueCount').textContent = number(index.issues.length) + '개';
    const review = issue.review || {};
    $('reviewMode').textContent = review.auto === true ? '자동 발행' : review.by ? '편집자 확인 기록' : '확인 기록 없음';
    const date = new Date(review.at);
    $('reviewTime').textContent = Number.isNaN(date.getTime()) ? '기록 없음' : stamp(date);
    const today = kstToday();
    // 지난 날짜를 나중에 공개한 호만 복구 발행으로 본다. 오늘 호를 06시에 공개하면 정상 자동 발행
    const recovery = issue.publicationRecovery;
    $('publishRoute').textContent = recovery ? '복구 발행 · ' + String(recovery.at || '').slice(0, 10) : review.auto === true ? '06시 자동 발행' : '편집자 발행';
    $('publishWeek').textContent = '7일 중 ' + recentDays(today).filter((day) => index.issues.includes(day)).length + '일';
    $('publishData').hidden = false;
    loadDeployTime();
    loadLinkHealth();
    $('publishMessage').textContent = (today === index.latest ? '오늘 호가 공개되어 있습니다.' : '최신 공개 호는 ' + index.latest + '입니다. 오늘 호 발행 여부를 확인해 주세요.') + ' · ' + clock() + ' 확인';
  } catch {
    $('publishData').hidden = true;
    $('publishMessage').textContent = '공개 호 정보를 확인하지 못했습니다. 배포 기록과 네트워크를 확인해 주세요.';
    $('retryPublish').hidden = false;
  }
}
$('retryPublish').addEventListener('click', loadPublishing);
searchController = initSearch({ getClientId: () => clientId, validClient, prepareGoogle: googleLibrary, renderTable: table, missingClient: () => { $('setup').open = true; $('clientId').focus(); }, disconnected: () => disconnect('Google 연결을 해제했습니다.') });
$('retryCatalog').addEventListener('click', loadCatalog);
loadPublishing();
loadCatalog();

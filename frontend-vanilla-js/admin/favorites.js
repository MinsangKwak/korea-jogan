'use strict';
// 독자 후보 구역: 즐겨찾기 승격 기준(기준 표 수·집계 기간·하루 상한)을 바꾸고 후보를 승인·합치기·보류한다
// 로그인과 API 호출은 지면과 같은 /src/core/favorites.js(window.KJFavorites)를 쓴다
// 관리자 여부는 API가 정한다(Worker 변수 ADMIN_UIDS). 등록 전이면 넣을 uid를 보여 준다
const $ = (id) => document.getElementById(id);
const STATUS = { pending: '모으는 중', reached: '승인 대기', approved: '새 추적 승인', merged: '추적에 합침', held: '보류' };
let state = null;
let trackers = [];

function text(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function button(label, onClick, secondary = true) {
  const element = text('button', label, 'kj-btn ' + (secondary ? 'kj-btn--secondary' : 'kj-btn--primary'));
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

function day(seconds) {
  if (!seconds) return '—';
  const date = new Date((seconds + 9 * 3600) * 1000);
  return `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일`;
}

async function decide(key, status, trackerId) {
  const fav = window.KJFavorites;
  try {
    await fav.api('POST', '/admin/candidates', { key, status, ...(trackerId ? { tracker_id: trackerId } : {}) });
    await load();
  } catch {
    $('favMessage').textContent = '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  }
}

function actions(item) {
  const box = document.createElement('div');
  box.className = 'fav-admin__acts';
  if (item.status !== 'pending') {
    box.append(button('되돌리기', () => decide(item.key, 'pending')));
    return box;
  }
  box.append(button('새 추적으로', () => decide(item.key, 'approved'), false));
  if (trackers.length) {
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', '합칠 이슈 추적');
    for (const tracker of trackers) pick.append(new Option(tracker.shortTitle || tracker.title, tracker.id));
    box.append(pick, button('기존 추적에 합치기', () => decide(item.key, 'merged', pick.value)));
  }
  box.append(button('보류', () => decide(item.key, 'held')));
  return box;
}

function render() {
  $('favThreshold').value = state.threshold;
  $('favWindow').value = String(state.window_days);
  $('favCap').value = state.daily_cap;
  const rows = $('favRows');
  rows.replaceChildren();
  const list = state.stories || [];
  const reached = list.filter((s) => s.status === 'pending' && s.count >= state.threshold).length;
  $('favReached').textContent = `${reached}건 도달`;
  // 승인할 후보가 있으면 왼쪽 목차에도 숫자를 붙인다
  $('favRail').textContent = reached ? `독자 후보 (${reached})` : '독자 후보';
  if (!list.length) {
    const tr = document.createElement('tr');
    const td = text('td', '아직 표를 받은 기사가 없습니다.');
    td.colSpan = 5;
    tr.append(td);
    rows.append(tr);
    return;
  }
  for (const item of list) {
    const tr = document.createElement('tr');
    const title = document.createElement('td');
    const href = typeof safeSourceHref === 'function' ? safeSourceHref(item.url) : '';
    if (href) {
      const link = text('a', item.title || item.key);
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener';
      title.append(link);
    } else title.textContent = item.title || item.key;
    // 누가 눌렀는지(최근 10명 닉네임)는 관리자 화면에만 보인다
    if (Array.isArray(item.voters) && item.voters.length) {
      title.append(document.createElement('br'), text('small', `누른 회원: ${item.voters.join(', ')}${item.count > item.voters.length ? ' 외' : ''}`, 'fav-admin__voters'));
    }
    const statusKey = item.status === 'pending' && item.count >= state.threshold ? 'reached' : item.status;
    const status = text('td', '');
    status.append(text('span', STATUS[statusKey] + (item.tracker_id ? ` · ${item.tracker_id}` : ''), 'kj-badge ' + (statusKey === 'reached' ? 'kj-badge--hl' : 'kj-badge--muted')));
    const act = document.createElement('td');
    act.append(actions(item));
    const votes = text('td', `${item.count}/${state.threshold}`);
    // 집계에서 빠진 표(가입 24시간 안·하루 상한 초과)가 있으면 따로 적는다
    if (item.raw > item.count) votes.append(document.createElement('br'), text('small', `집계 전 ${item.raw - item.count}`, 'fav-admin__pending'));
    tr.append(title, votes, text('td', day(item.first_at)), status, act);
    rows.append(tr);
  }
}

const PROVIDER_KO = { kakao: '카카오', google: '구글' };
const TRACKER_PREFIX = 't:';

// 회원별 즐겨찾기: 닉네임·가입일·표 수, 기사 목록은 접어 둔다
function renderMembers(list) {
  const rows = $('favMembers');
  rows.replaceChildren();
  $('favMemberCount').textContent = `${list.length}명`;
  if (!list.length) {
    const tr = document.createElement('tr');
    const td = text('td', '아직 로그인한 회원이 없습니다.');
    td.colSpan = 4;
    tr.append(td);
    rows.append(tr);
    return;
  }
  for (const member of list) {
    const tr = document.createElement('tr');
    const who = document.createElement('td');
    who.append(text('strong', member.name || '이름 없음'));
    who.append(document.createElement('br'), text('small', `${PROVIDER_KO[member.provider] || member.provider || '—'} · ${member.uid}`));
    const items = document.createElement('td');
    if (!member.votes.length) items.textContent = '—';
    else {
      const box = document.createElement('details');
      box.append(text('summary', `${member.votes.length}건 보기`));
      const ol = document.createElement('ol');
      for (const vote of member.votes) {
        const li = document.createElement('li');
        if (vote.kind === 'tracker') li.append(text('span', `이슈 추적 따라보기: ${vote.key.slice(TRACKER_PREFIX.length)}`));
        else {
          const href = typeof safeSourceHref === 'function' ? safeSourceHref(vote.url) : '';
          if (href) {
            const link = text('a', vote.title || vote.key);
            link.href = href;
            link.target = '_blank';
            link.rel = 'noopener';
            li.append(link);
          } else li.append(text('span', vote.title || vote.key));
        }
        li.append(text('small', ` · ${day(vote.created_at)}${vote.capped ? ' · 상한 초과' : ''}`));
        ol.append(li);
      }
      box.append(ol);
      items.append(box);
    }
    tr.append(who, text('td', day(member.created_at)), text('td', String(member.count)), items);
    rows.append(tr);
  }
}

async function load() {
  const fav = window.KJFavorites;
  const [tallied, people] = await Promise.all([fav.api('GET', '/admin/state'), fav.api('GET', '/admin/members').catch(() => ({ members: [] }))]);
  state = tallied;
  render();
  renderMembers(Array.isArray(people.members) ? people.members : []);
  $('favMessage').textContent = `카카오 로그인 사용자 표 기준 · 최근 ${state.window_days}일 · 지금 시각으로 다시 센 값입니다.`;
}

async function start() {
  const fav = window.KJFavorites;
  if (!fav) {
    $('favMessage').textContent = '즐겨찾기 스크립트를 불러오지 못했습니다.';
    $('favState').textContent = '연결 실패';
    return;
  }
  await fav.ready;
  $('favLoginBtn').addEventListener('click', () => fav.openLogin());
  if (!fav.loggedIn()) {
    $('favState').textContent = '로그인 전';
    $('favMessage').textContent = '카카오로 로그인하면 관리자 계정인지 확인합니다.';
    $('favLogin').hidden = false;
    return;
  }
  if (!fav.admin()) {
    $('favState').textContent = '관리자 아님';
    let uid = '';
    try { uid = (await fav.api('GET', '/me')).uid || ''; } catch { /* 아래 안내만 보인다 */ }
    const message = $('favMessage');
    message.replaceChildren('이 카카오 계정은 관리자로 등록되지 않았습니다. Cloudflare Worker korea-jogan-favorites의 변수 ADMIN_UIDS에 다음 값을 넣으세요: ', text('code', uid || '확인 실패'));
    return;
  }
  $('favState').textContent = '관리자';
  $('favAdmin').hidden = false;
  try {
    const response = await fetch('/data/trackers.json', { cache: 'no-cache' });
    if (response.ok) trackers = ((await response.json()).items || []).filter((item) => /^[a-z0-9-]+$/.test(item.id || ''));
  } catch { /* 합치기 목록 없이 동작 */ }
  $('favRules').addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = { threshold: Number($('favThreshold').value), window_days: Number($('favWindow').value), daily_cap: Number($('favCap').value) };
    try {
      await fav.api('PUT', '/admin/settings', body);
      $('favRulesStatus').textContent = '저장했습니다. 지면 숫자는 다음 배포 때 바뀝니다.';
      await load();
    } catch {
      $('favRulesStatus').textContent = '저장하지 못했습니다. 기준 표 수와 상한은 1~100 사이 정수입니다.';
    }
  });
  try {
    await load();
  } catch {
    $('favMessage').textContent = '후보 목록을 불러오지 못했습니다.';
  }
}

start();

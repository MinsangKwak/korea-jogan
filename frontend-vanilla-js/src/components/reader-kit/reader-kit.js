'use strict';
// 독자 도구: 읽음 표시와 새 기사만 보기(N1), 관심 분야 순서(N2), 기사 저장·내보내기(N5), 오프라인 읽기(N6), 이어 읽기(N7)
// 모든 기록은 이 브라우저의 localStorage에만 두고 서버나 측정 도구로 보내지 않는다

const kjStore = {
  get(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value ?? fallback;
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
};

const KJ_KEYS = { read: 'kj-read', saved: 'kj-saved', interests: 'kj-interests', resume: 'kj-resume', unread: 'kj-unread-only', swTest: 'kj-sw-test' };
// 읽음 기록과 저장 목록이 끝없이 늘지 않게 최근 것만 남긴다
const KJ_READ_LIMIT = 600;
const KJ_SAVED_LIMIT = 200;
// 기사를 화면에 3초 넘게 두면 읽은 것으로 본다. 직접 고른 기사는 바로 읽음으로 센다
const KJ_READ_AFTER_MS = 3000;

const kjReader = (() => {
  let news = null;
  let current = null;
  let readTimer = 0;
  let resumeOffered = false;
  const bar = el('div', { class: 'kj-readerbar', id: 'kjReaderBar', role: 'toolbar', 'aria-label': '읽기 도구' });
  const status = el('p', { class: 'paper-state', role: 'status', id: 'kjReaderStatus' });

  const readMap = () => kjStore.get(KJ_KEYS.read, {});
  const isRead = (url) => Boolean(url && readMap()[url]);
  const savedList = () => kjStore.get(KJ_KEYS.saved, []).filter((row) => row && safeSourceHref(row.url));
  const isSaved = (url) => savedList().some((row) => row.url === url);
  const say = (text) => { status.textContent = ''; requestAnimationFrame(() => { status.textContent = text; }); };

  function itOrder(cats) {
    const picked = kjStore.get(KJ_KEYS.interests, []).filter((cat) => cats.includes(cat));
    return picked.length ? picked.concat(cats.filter((cat) => !picked.includes(cat))) : cats;
  }

  function markRead(url) {
    if (!url || isRead(url)) return;
    const map = readMap();
    map[url] = D ? D.date : '';
    const keys = Object.keys(map);
    keys.slice(0, Math.max(0, keys.length - KJ_READ_LIMIT)).forEach((key) => delete map[key]);
    kjStore.set(KJ_KEYS.read, map);
    paintRead();
  }

  // 기사 목록 단추에 읽음 상태를 표시한다. 보조기기에는 '읽음'을 글로 알린다
  function paintRead() {
    if (!news || news.view !== 'it') return;
    let unread = 0;
    news.buttons.forEach((button, index) => {
      const read = isRead(news.list[index]?.url);
      if (!read) unread += 1;
      button.toggleAttribute('data-read', read);
      button.closest('li')?.toggleAttribute('data-read', read);
      let mark = button.querySelector('.kj-read-mark');
      if (read && !mark) {
        mark = el('span', { class: 'kj-read-mark' }, '읽음');
        button.querySelector('.nat-headline__meta')?.append(mark);
      } else if (!read && mark) mark.remove();
    });
    const toggle = bar.querySelector('[data-kit="unread"]');
    if (toggle) toggle.querySelector('.kj-count').textContent = String(unread);
  }

  function applyUnreadOnly() {
    const on = kjStore.get(KJ_KEYS.unread, false) === true;
    const toggle = bar.querySelector('[data-kit="unread"]');
    if (toggle) toggle.setAttribute('aria-pressed', String(on));
    $('itHeadlines')?.toggleAttribute('data-unread-only', on && news?.view === 'it');
  }

  function toolButton(kind, label, onClick, extra = {}) {
    const button = el('button', { class: 'kj-chip kj-readerbar__btn', type: 'button', 'data-kit': kind, ...extra }, label);
    button.addEventListener('click', onClick);
    return button;
  }

  function renderBar() {
    const it = news?.view === 'it';
    bar.replaceChildren();
    if (it) {
      const unread = toolButton('unread', '새 기사만 ', () => {
        kjStore.set(KJ_KEYS.unread, !(kjStore.get(KJ_KEYS.unread, false) === true));
        applyUnreadOnly();
        say(unread.getAttribute('aria-pressed') === 'true' ? '읽은 기사를 목록에서 숨겼습니다' : '읽은 기사도 목록에 보입니다');
      }, { 'aria-pressed': 'false' });
      unread.append(el('span', { class: 'kj-count' }, '0'));
      bar.append(unread, toolButton('interests', '관심 분야', openInterests, { 'aria-haspopup': 'dialog' }));
    }
    const saved = toolButton('saved', '저장한 기사 ', openSaved, { 'aria-haspopup': 'dialog' });
    saved.append(el('span', { class: 'kj-count' }, String(savedList().length)));
    bar.append(saved);
    document.dispatchEvent(new CustomEvent('kj:readerbar', { detail: { bar, news } }));
    // 기사 목록 칸 안, 목록 바로 위에 둔다. 읽음 표시와 새 기사만 보기가 그 목록에 적용되고 지면 격자는 그대로 둔다
    const list = $('itList');
    const headlines = list?.querySelector('#itHeadlines');
    if (headlines) headlines.before(bar);
    else list?.after(bar);
    if (!status.isConnected) bar.after(status);
    applyUnreadOnly();
    paintRead();
    offerResume();
  }

  // 같은 호를 다시 열면 마지막으로 보던 기사로 돌아갈 수 있게 한다
  function offerResume() {
    if (resumeOffered || news?.view !== 'it' || !D) return;
    const last = kjStore.get(KJ_KEYS.resume, null);
    const index = last && last.date === D.date ? news.list.findIndex((item) => item.url === last.url) : -1;
    if (index < 1) return;
    resumeOffered = true;
    const button = toolButton('resume', '이어 읽기 · ' + news.list[index].title.slice(0, 18) + (news.list[index].title.length > 18 ? '…' : ''), () => {
      button.remove();
      news.select(index);
    });
    button.setAttribute('aria-label', '지난번에 읽던 기사로 이어 읽기: ' + news.list[index].title);
    bar.append(button);
  }

  function saveButton(item) {
    const saved = isSaved(item.url);
    const button = el('button', { class: 'nat-save', type: 'button', 'aria-pressed': String(saved), 'data-kit-save': '' }, saved ? '저장됨' : '저장');
    button.setAttribute('aria-label', item.title + (saved ? ' 저장 해제' : ' 저장'));
    button.addEventListener('click', () => toggleSave(item));
    return button;
  }

  function toggleSave(item) {
    if (!item || !safeSourceHref(item.url)) return;
    let rows = savedList();
    const saved = rows.some((row) => row.url === item.url);
    if (saved) rows = rows.filter((row) => row.url !== item.url);
    else rows.unshift({ url: item.url, title: item.title, outlet: item.outlet || '', cat: item.cat || '', date: item.date || '', issue: D ? D.date : '', summary: String(item.summary || '').slice(0, 300) });
    kjStore.set(KJ_KEYS.saved, rows.slice(0, KJ_SAVED_LIMIT));
    document.querySelectorAll('[data-kit-save]').forEach((button) => {
      const article = button.closest('article');
      if (article?.dataset.kitUrl === item.url) button.replaceWith(saveButton(item));
    });
    const count = bar.querySelector('[data-kit="saved"] .kj-count');
    if (count) count.textContent = String(savedList().length);
    say(saved ? '저장을 해제했습니다' : '저장했습니다. 저장한 기사에서 다시 볼 수 있습니다');
  }

  // 대화상자 틀. 제목과 닫기 단추를 같은 형식으로 쓴다
  function dialogFrame(id, title) {
    let dialog = $(id);
    if (!dialog) {
      dialog = el('dialog', { class: 'kj-dialog', id, 'aria-labelledby': id + 'Title' });
      const head = el('form', { method: 'dialog', class: 'kj-dialog__head' });
      head.append(el('h2', { id: id + 'Title' }, title), el('button', { class: 'kj-btn kj-btn--ghost kj-btn--sm', type: 'submit' }, '닫기'));
      dialog.append(head, el('div', { class: 'kj-dialog__body' }));
      document.body.append(dialog);
    }
    return dialog;
  }

  function download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = el('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function asMarkdown(rows) {
    return '# 대한민국 조간 · 저장한 기사\n\n' + rows.map((row) =>
      '- [' + row.title.replace(/[[\]]/g, '') + '](' + row.url + ') · ' + [row.outlet, row.date].filter(Boolean).join(' · ') + (row.summary ? '\n  ' + row.summary : '')).join('\n') + '\n';
  }

  function openSaved() {
    const dialog = dialogFrame('kjSaved', '저장한 기사');
    const body = dialog.querySelector('.kj-dialog__body');
    const rows = savedList();
    body.replaceChildren();
    if (!rows.length) {
      body.append(el('p', {}, '아직 저장한 기사가 없습니다. 기사 아래 저장 단추나 S 키로 저장할 수 있습니다.'));
    } else {
      const list = el('ul', { class: 'kj-saved' });
      rows.forEach((row) => {
        const li = el('li');
        const remove = el('button', { class: 'kj-btn kj-btn--ghost kj-btn--sm', type: 'button' }, '삭제');
        remove.setAttribute('aria-label', row.title + ' 저장 삭제');
        remove.addEventListener('click', () => { toggleSave(row); openSaved(); });
        li.append(newsSourceLink(row.url, row.title, { target: '_blank' }), el('small', {}, [row.cat, row.outlet, row.date].filter(Boolean).join(' · ')), remove);
        list.append(li);
      });
      const tools = el('p', { class: 'kj-dialog__tools' });
      const md = el('button', { class: 'kj-btn kj-btn--secondary kj-btn--sm', type: 'button' }, '마크다운으로 받기');
      const json = el('button', { class: 'kj-btn kj-btn--secondary kj-btn--sm', type: 'button' }, 'JSON으로 받기');
      md.addEventListener('click', () => download('korea-jogan-saved.md', 'text/markdown;charset=utf-8', asMarkdown(savedList())));
      json.addEventListener('click', () => download('korea-jogan-saved.json', 'application/json;charset=utf-8', JSON.stringify(savedList(), null, 2)));
      tools.append(md, json);
      body.append(el('p', { class: 'kj-dialog__note' }, rows.length + '건 · 이 브라우저에만 저장됩니다.'), list, tools);
    }
    if (!dialog.open) dialog.showModal();
  }

  function openInterests() {
    const dialog = dialogFrame('kjInterests', '관심 분야');
    const body = dialog.querySelector('.kj-dialog__body');
    const picked = kjStore.get(KJ_KEYS.interests, []);
    const form = el('form', { class: 'kj-interests' });
    const fieldset = el('fieldset');
    fieldset.append(el('legend', {}, '고른 분야의 기사를 IT 브리핑 앞쪽에 둡니다. 고른 순서대로 앞에 옵니다.'));
    IT_CATS.forEach((cat) => {
      const label = el('label');
      const box = el('input', { type: 'checkbox', name: 'cat', value: cat });
      box.checked = picked.includes(cat);
      label.append(box, ' ' + cat);
      fieldset.append(label);
    });
    const save = el('button', { class: 'kj-btn kj-btn--primary kj-btn--sm', type: 'submit' }, '저장');
    const reset = el('button', { class: 'kj-btn kj-btn--ghost kj-btn--sm', type: 'button' }, '편집 순서로 되돌리기');
    reset.addEventListener('click', () => { fieldset.querySelectorAll('input').forEach((box) => { box.checked = false; }); });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const chosen = [...fieldset.querySelectorAll('input:checked')].map((box) => box.value);
      const ordered = picked.filter((cat) => chosen.includes(cat)).concat(chosen.filter((cat) => !picked.includes(cat)));
      kjStore.set(KJ_KEYS.interests, ordered);
      dialog.close();
      if (itEdition()) renderNational('it');
      say(ordered.length ? '관심 분야 ' + ordered.join(', ') + ' 기사를 앞에 둡니다' : '편집 순서로 되돌렸습니다');
    });
    const tools = el('p', { class: 'kj-dialog__tools' });
    tools.append(save, reset);
    form.append(fieldset, tools);
    body.replaceChildren(form);
    if (!dialog.open) dialog.showModal();
  }

  // 저장 단추는 기사 단추 줄에 붙여 카드 높이를 바꾸지 않는다
  function attachSave(wrapper, item) {
    const card = wrapper?.querySelector('article') || wrapper;
    if (!card || !item || card.dataset.kitUrl === item.url) return;
    card.dataset.kitUrl = item.url;
    card.querySelector('[data-kit-save]')?.remove();
    card.querySelector('.nat-actions')?.append(saveButton(item));
  }

  // 읽기 도구는 IT 브리핑 구역에만 붙인다. 아래 전국 뉴스 구역의 목록 알림은 건너뛴다
  document.addEventListener('kj:news', (event) => {
    if (event.detail.view !== 'it') return;
    news = event.detail;
    current = null;
    renderBar();
    // IT 지면은 모든 기사 카드를 한 덱에 미리 그리므로(national.js) 처음부터 같은 단추를 단다
    if (news.view === 'it') {
      const items = itEdition()?.items || [];
      document.querySelectorAll('.nat-deck > .nat-reading').forEach((wrapper, index) => attachSave(wrapper, items[index]));
    }
  });

  document.addEventListener('kj:news-select', (event) => {
    const { item, article, manual, view } = event.detail;
    attachSave(article, item);
    if (view !== 'it') return;
    current = item;
    clearTimeout(readTimer);
    if (manual) markRead(item.url);
    else readTimer = setTimeout(() => { if (current === item) markRead(item.url); }, KJ_READ_AFTER_MS);
    if (D && news && news.list.indexOf(item) >= 0) kjStore.set(KJ_KEYS.resume, { date: D.date, url: item.url });
  });

  // 오늘 호 하나와 화면 자원만 캐시하는 서비스 워커(sw.js). 자동화 브라우저는 검사용 표시가 있을 때만 등록한다
  function registerOffline() {
    if (!('serviceWorker' in navigator)) return;
    const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!secure || (navigator.webdriver && kjStore.get(KJ_KEYS.swTest, false) !== true)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (document.readyState === 'complete') registerOffline();
  else window.addEventListener('load', registerOffline, { once: true });

  return { itOrder, isRead, markRead, toggleSave, openSaved, openInterests, current: () => current, news: () => news, say };
})();
window.kjReader = kjReader;

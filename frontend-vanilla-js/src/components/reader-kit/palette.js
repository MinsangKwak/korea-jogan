'use strict';
// 찾기 팔레트와 단축키(N4): Ctrl/⌘+K 또는 / 로 지면·섹션·지난 호·판례 검색·읽기 도구를 한 입력창에서 고른다
// j/k 다음·이전 기사, s 저장, l 듣기, ? 단축키 안내. 입력 중이거나 대화상자가 열려 있으면 단축키를 쓰지 않는다

const kjPalette = (() => {
  const LIMIT = 12;
  let news = null;
  let opener = null;
  let commands = [];
  let shown = [];
  let active = 0;

  const SHORTCUTS = [
    ['Ctrl+K · ⌘K · /', '찾기 열기'],
    ['J · K', '다음 · 이전 IT 기사'],
    ['S', '지금 기사 저장'],
    ['L', '듣기 시작 · 멈춤'],
    ['?', '단축키 안내']
  ];

  function build() {
    const list = [];
    const add = (group, label, run, words = '') => list.push({ group, label, run, words: (label + ' ' + words).toLowerCase() });
    if (news?.view === 'it') news.list.forEach((item, index) => add('오늘 IT 기사', item.title, () => news.select(index), item.cat + ' ' + item.outlet));
    document.querySelectorAll('#catNav a').forEach((link) => add('지면', link.textContent.trim(), () => link.click(), link.getAttribute('href')));
    SECTIONS.forEach(([id, name, hint]) => {
      if (document.getElementById(id) && !document.getElementById(id).hidden) add('종합 뉴스 섹션', name, () => { location.hash = id; }, hint);
    });
    add('도구', '저장한 기사 보기', () => window.kjReader?.openSaved(), '북마크 내보내기');
    if (news?.view === 'it') {
      add('도구', '관심 분야 고르기', () => window.kjReader?.openInterests(), '순서 개인화');
      add('도구', '새 기사만 보기 켜고 끄기', () => document.querySelector('[data-kit="unread"]')?.click(), '읽음');
      if (window.kjListen?.supported()) add('도구', '듣기 시작 · 멈춤', () => window.kjListen.toggle(), '음성 읽기');
    }
    const theme = document.getElementById('themeToggle');
    if (theme && !theme.disabled) add('도구', '어두운 화면 켜고 끄기', () => theme.click(), '다크 모드 테마');
    const big = document.getElementById('bigBtn');
    if (big && !big.disabled) add('도구', '글자 크게 켜고 끄기', () => big.click(), '글자 크기');
    add('안내', '작동 원리 보기', () => location.assign('/about/how/'), '구조 파이프라인');
    (typeof INDEX !== 'undefined' && INDEX?.issues ? INDEX.issues : []).slice(0, 30).forEach((date) =>
      add('지난 호', date.replaceAll('-', '.') + '호', () => location.assign('/' + date), date));
    return list;
  }

  function dialog() {
    let box = document.getElementById('kjPalette');
    if (box) return box;
    box = el('dialog', { class: 'kj-dialog kj-palette', id: 'kjPalette', 'aria-labelledby': 'kjPaletteTitle' });
    const head = el('form', { method: 'dialog', class: 'kj-dialog__head' });
    head.append(el('h2', { id: 'kjPaletteTitle' }, '찾기'), el('button', { class: 'kj-btn kj-btn--ghost kj-btn--sm', type: 'submit' }, '닫기'));
    const label = el('label', { class: 'paper-state', for: 'kjPaletteInput' }, '이동할 곳이나 판례 검색어');
    const input = el('input', { id: 'kjPaletteInput', type: 'search', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'kjPaletteList', 'aria-autocomplete': 'list', autocomplete: 'off', placeholder: '지면, 기사, 날짜, 판례 검색어', maxlength: '50' });
    const list = el('ul', { id: 'kjPaletteList', role: 'listbox', 'aria-label': '찾은 항목' });
    const count = el('p', { class: 'paper-state', role: 'status', id: 'kjPaletteCount' });
    const help = el('dl', { class: 'kj-palette__keys', id: 'kjPaletteKeys' });
    SHORTCUTS.forEach(([keys, text]) => { const row = el('div'); row.append(el('dt', {}, keys), el('dd', {}, text)); help.append(row); });
    const body = el('div', { class: 'kj-dialog__body' });
    body.append(label, input, count, list, el('h3', { class: 'kj-palette__help' }, '단축키'), help);
    box.append(head, body);
    input.addEventListener('input', () => { active = 0; render(); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!shown.length) return;
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
        paintActive();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (shown[active]) choose(shown[active]);
      }
    });
    box.addEventListener('close', () => { if (opener?.isConnected) opener.focus(); });
    document.body.append(box);
    return box;
  }

  function render() {
    const box = dialog();
    const input = box.querySelector('input');
    const query = input.value.trim();
    const needle = query.toLowerCase();
    shown = (needle ? commands.filter((command) => command.words.includes(needle)) : commands).slice(0, LIMIT);
    if (query) {
      shown.push({ group: '판례', label: '판례·입법에서 “' + query + '” 찾기', run: () => {
        try { sessionStorage.setItem('jg:law-search-once', query); } catch { /* 저장소를 못 쓰면 판례면에서 다시 입력한다 */ }
        location.assign('/law/');
      } });
    }
    const list = box.querySelector('ul');
    list.replaceChildren();
    shown.forEach((command, index) => {
      const option = el('li', { role: 'option', id: 'kjPaletteOption' + index, 'aria-selected': 'false' });
      option.append(el('span', { class: 'kj-palette__group' }, command.group), el('span', {}, command.label));
      option.addEventListener('click', () => choose(command));
      option.addEventListener('mousemove', () => { if (active !== index) { active = index; paintActive(); } });
      list.append(option);
    });
    box.querySelector('#kjPaletteCount').textContent = shown.length + '개 항목';
    paintActive();
  }

  function paintActive() {
    const box = dialog();
    const input = box.querySelector('input');
    box.querySelectorAll('[role="option"]').forEach((option, index) => {
      option.setAttribute('aria-selected', String(index === active));
      if (index === active) option.scrollIntoView({ block: 'nearest' });
    });
    if (shown.length) input.setAttribute('aria-activedescendant', 'kjPaletteOption' + active);
    else input.removeAttribute('aria-activedescendant');
  }

  function choose(command) {
    dialog().close();
    opener = null;
    command.run();
    track('palette-run', command.group);
  }

  function open(help = false) {
    const box = dialog();
    if (box.open) return;
    opener = document.activeElement;
    commands = build();
    box.querySelector('input').value = '';
    active = 0;
    render();
    box.showModal();
    if (help) box.querySelector('#kjPaletteKeys').scrollIntoView({ block: 'nearest' });
    box.querySelector('input').focus();
  }

  function typing(target) {
    return target instanceof Element && (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null);
  }

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      open();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || typing(event.target) || document.querySelector('dialog[open]')) return;
    const key = event.key;
    if (key === '/') { event.preventDefault(); open(); }
    else if (key === '?') { event.preventDefault(); open(true); }
    else if ((key === 'j' || key === 'k') && news?.list.length > 1) { event.preventDefault(); news.step(key === 'j' ? 1 : -1); }
    else if (key === 's' && window.kjReader?.current()) { event.preventDefault(); window.kjReader.toggleSave(window.kjReader.current()); }
    else if (key === 'l' && window.kjListen?.supported() && news?.view === 'it') { event.preventDefault(); window.kjListen.toggle(); }
  });

  document.addEventListener('kj:news', (event) => { news = event.detail; });
  document.addEventListener('kj:readerbar', (event) => {
    const button = el('button', { class: 'kj-chip kj-readerbar__btn kj-readerbar__find', type: 'button', 'data-kit': 'palette', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'Control+K Meta+K /' }, '찾기');
    button.append(el('kbd', { 'aria-hidden': 'true' }, 'Ctrl K'));
    button.addEventListener('click', () => open());
    event.detail.bar.append(button);
  });

  return { open };
})();
window.kjPalette = kjPalette;

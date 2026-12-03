'use strict';
// 같은 읽기 설정을 첫 화면, 메뉴, 기록 페이지에 적용한다
(function () {
  const themeKey = 'jogan-theme';
  const bigKey = 'jg_big';
  const root = document.documentElement;
  const valid = (value) => value === 'dark' ? 'dark' : 'light';
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {}
  };
  let mode = valid(read(themeKey));
  let big = read(bigKey) === '1';
  const setSwitch = (button, state, on) => {
    button.setAttribute('aria-checked', String(on));
    const label = button.querySelector(state);
    if (label) label.textContent = on ? '켬' : '끔';
  };
  const syncSwitches = () => {
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => setSwitch(button, '[data-theme-state]', mode === 'dark'));
    document.querySelectorAll('[data-big-toggle]').forEach((button) => setSwitch(button, '[data-big-state]', big));
  };
  const syncThemeColor = () => {
    const meta = document.querySelector('meta[name="theme-color"]');
    const background = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (meta && background) meta.content = background;
  };
  const applyTheme = () => {
    root.dataset.theme = mode;
    root.dataset.colorMode = mode;
    root.style.colorScheme = mode;
    syncSwitches();
    syncThemeColor();
  };
  const applyBig = () => {
    root.classList.toggle('big', big);
    syncSwitches();
  };
  const setMode = (value) => {
    mode = valid(value);
    write(themeKey, mode === 'dark' ? 'dark' : null);
    applyTheme();
  };
  const connect = (selector, event, handler) => {
    document.querySelectorAll(selector).forEach((control) => {
      control.disabled = false;
      control.addEventListener(event, () => handler(control));
    });
  };
  applyTheme();
  applyBig();
  // 따라오는 헤더: 스크롤로 사라질 제호 높이와 화면에 남는 높이를 CSS 변수로 알린다
  // 앵커 이동 여백(--nav-h)이 이 값을 써서 제목이 헤더 밑에 숨지 않는다
  const pinHeader = () => {
    const header = document.querySelector('.paper-header');
    if (!header) return;
    const mast = header.querySelector('.paper-mast');
    const wide = window.matchMedia('(min-width: 1200px)');
    const measure = () => {
      const border = parseFloat(getComputedStyle(header).borderTopWidth) || 0;
      const hidden = wide.matches ? 0 : Math.round(border + (mast ? mast.offsetHeight : 0));
      root.style.setProperty('--paper-mast-h', hidden + 'px');
      root.style.setProperty('--paper-stuck-h', Math.max(0, header.offsetHeight - hidden) + 'px');
    };
    // ResizeObserver는 관찰을 시작한 프레임의 레이아웃 뒤에 한 번 불리므로 바로 재지 않는다
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(header);
    else { measure(); window.addEventListener('resize', measure); }
    wide.addEventListener?.('change', measure);
  };
  const bind = () => {
    pinHeader();
    connect('[data-theme-toggle]', 'click', () => setMode(mode === 'dark' ? 'light' : 'dark'));
    connect('[data-big-toggle]', 'click', () => {
      big = !big;
      write(bigKey, big ? '1' : '0');
      applyBig();
    });
    // 머리에서 먼저 실행돼 아직 없던 단추의 켬·끔 표시만 맞춘다. 테마는 이미 적용했다
    syncSwitches();
    // CSS가 늦게 오면 처음 읽은 배경색이 비어 있다. 다음 프레임은 어차피 스타일을 계산하므로 그때 다시 읽는다
    requestAnimationFrame(syncThemeColor);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
  window.addEventListener('storage', (event) => {
    if (event.key === themeKey || event.key === null) { mode = valid(read(themeKey)); applyTheme(); }
    if (event.key === bigKey || event.key === null) { big = read(bigKey) === '1'; applyBig(); }
  });
})();

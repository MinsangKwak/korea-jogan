'use strict';
// 모든 지면의 머리 막대: 읽기 설정 창과 좁은 화면 메뉴를 열고 닫는다
// 스위치 자체(어두운 화면·글자 크게)는 theme.js가 맡는다
(function () {
  const settings = document.getElementById('settings');
  const settingsBtn = document.getElementById('settingsBtn');
  const nav = document.getElementById('mainNav');
  const menuBtn = document.getElementById('menuBtn');
  if (!settings || !settingsBtn) return;
  const setSettings = (open) => {
    settings.hidden = !open;
    settingsBtn.setAttribute('aria-expanded', String(open));
  };
  const setMenu = (open) => {
    if (!nav || !menuBtn) return;
    nav.classList.toggle('is-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };
  settingsBtn.addEventListener('click', () => {
    setMenu(false);
    setSettings(settings.hidden);
  });
  menuBtn?.addEventListener('click', () => {
    setSettings(false);
    setMenu(!nav.classList.contains('is-open'));
  });
  nav?.addEventListener('click', (event) => { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('click', (event) => {
    if (!settings.hidden && !event.target.closest('#settings, #settingsBtn')) setSettings(false);
    if (nav?.classList.contains('is-open') && !event.target.closest('#mainNav, #menuBtn')) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!settings.hidden) { setSettings(false); settingsBtn.focus(); }
    if (nav?.classList.contains('is-open')) { setMenu(false); menuBtn.focus(); }
  });
})();

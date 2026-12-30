'use strict';

import { copyField } from './clipboard.js';

// 공개 지면의 독자 행동을 기존 내부 접속 제외 기준에 따라 기록한다
function note(action) {
  if (typeof window.track === 'function') window.track('reader_' + action);
}

// 구독 신청은 Buttondown 규칙대로 일반 폼 제출로 새 창에 보낸다
// 보안 확인(CAPTCHA)이나 주소 오류 안내를 독자가 그 창에서 이어서 처리해야 해서 fetch를 쓰지 않는다
function subscribe(form) {
  note('email_submit');
  form.querySelector('#readerEmailStatus').textContent = '새 창에서 신청 결과를 확인해 주세요. 받은편지함의 확인 메일에서 링크를 누르면 구독이 완료됩니다.';
}

const panel = document.querySelector('[data-reader-tools]');
if (panel) {
  // RSS 복사 칸은 바닥글 받아보기 열에 있어 문서에서 찾는다
  const details = document.getElementById('readerSubscribe');
  const field = document.getElementById('readerFeed');
  const button = document.getElementById('readerFeedCopy');
  const status = document.getElementById('readerFeedStatus');
  button.disabled = false;
  button.addEventListener('click', async () => {
    if (await copyField(field, button, status)) note('feed_copy');
  });
  details.querySelectorAll('[data-reader-action]').forEach((link) => link.addEventListener('click', () => note(link.dataset.readerAction)));
  details.addEventListener('toggle', () => { if (details.open) note('subscribe_open'); });
  const emailForm = panel.querySelector('#readerEmail');
  if (emailForm) {
    emailForm.addEventListener('submit', () => subscribe(emailForm));
    // 잘못된 주소는 브라우저 말풍선 대신 입력 칸 바로 아래에 알린다
    const input = emailForm.querySelector('#readerEmailInput');
    const error = document.createElement('p');
    error.id = 'readerEmailError';
    error.className = 'reader-tools__error';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    input.after(error);
    input.addEventListener('invalid', (event) => {
      event.preventDefault();
      const en = document.documentElement.lang === 'en';
      error.textContent = input.value ? (en ? 'Check the email address format.' : '이메일 주소 형식을 확인해 주세요.') : (en ? 'Enter your email address.' : '이메일 주소를 입력해 주세요.');
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      input.focus();
    });
    input.addEventListener('input', () => {
      error.hidden = true;
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    });
  }
  // 지면 스크립트가 나중에 그린 링크(IT 브리핑 끝 등)도 받도록 문서에서 한 번에 받는다
  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-reader-subscribe]');
    if (!link) return;
    event.preventDefault();
    details.open = true;
    details.querySelector('summary').focus();
    details.scrollIntoView({ block: 'nearest' });
    if (link.dataset.readerSubscribe) note('subscribe_link_' + link.dataset.readerSubscribe);
  });
}

const questionCopy = document.getElementById('questionLinkCopy');
if (questionCopy) {
  const permalink = document.getElementById('questionPermalink');
  const status = document.getElementById('questionCopyStatus');
  // 주소 칸은 평소 감추고, 자동 복사가 막힌 때만 펼쳐 직접 고르게 한다
  const share = permalink.closest('.question-share');
  share.classList.add('is-quiet');
  questionCopy.addEventListener('click', async () => {
    if (await copyField(permalink, questionCopy, status)) { status.textContent = '질문 링크를 복사했습니다.'; return; }
    share.classList.remove('is-quiet');
    permalink.focus();
    permalink.select();
  });
  questionCopy.hidden = false;
}

const edition = document.getElementById('caseEdition');
let editionSeen = false;
let editionEntered = false;
let editionInView = false;
let editionObserver;

function noteEditionView() {
  if (!editionObserver || editionSeen || document.hidden) return;
  editionSeen = true;
  note('law_edition_view');
  editionObserver.disconnect();
  document.removeEventListener('visibilitychange', onVisibility);
}

function onVisibility() {
  if (editionInView) noteEditionView();
}

if (edition && 'IntersectionObserver' in window) {
  editionObserver = new IntersectionObserver(([entry]) => {
    editionInView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
    onVisibility();
  }, { threshold: 0.5 });
  editionObserver.observe(document.getElementById('caseEditionTitle') || edition);
  document.addEventListener('visibilitychange', onVisibility);
}

function noteLawEntry(source) {
  note('law_open');
  note('law_from_' + source);
  if (source === 'edition' || source === 'search') {
    noteEditionView();
    if (editionSeen && !editionEntered) {
      editionEntered = true;
      note('law_edition_entry');
    }
  }
}

document.addEventListener('click', (event) => {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link) return;
  if (edition?.contains(link) && link.dataset.lawEntry === 'ruling' && link.origin === 'https://www.law.go.kr') {
    noteEditionView();
    note('law_official_open');
    return;
  }
  if (link.origin !== location.origin || !link.pathname.startsWith('/law/')) return;
  if (edition?.contains(link) && link.dataset.lawEntry === 'edition') noteLawEntry('edition');
  else if (link.classList.contains('article-law-link') || link.dataset.lawEntry === 'article') noteLawEntry('article');
  else noteLawEntry('navigation');
});

document.addEventListener('jogan:law-search-open', (event) => {
  if (event.target instanceof HTMLFormElement && event.target.matches('form[data-law-entry="search"]') && edition?.contains(event.target)) {
    noteLawEntry('search');
  }
});

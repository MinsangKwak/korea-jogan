'use strict';
// 듣기 모드(N3): 브라우저 내장 음성 합성(Web Speech API)으로 IT 브리핑 제목과 요약을 차례로 읽는다
// 음성은 기기 안에서 만들고 외부로 보내지 않는다. 지원하지 않는 브라우저에서는 단추를 만들지 않는다

const kjListen = (() => {
  const supported = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
  let news = null;
  let playing = false;
  let advancing = false;
  let button = null;

  function articleText() {
    const article = document.getElementById('natArticle');
    if (!article) return '';
    const title = article.querySelector('h3')?.textContent || '';
    const summary = article.querySelector('.kj-reading')?.textContent || '';
    return (title + '. ' + summary).trim();
  }

  function paint() {
    if (!button) return;
    button.setAttribute('aria-pressed', String(playing));
    button.textContent = playing ? '듣기 멈춤' : '듣기';
    document.getElementById('natArticle')?.classList.toggle('is-speaking', playing);
  }

  function speakCurrent() {
    const text = articleText();
    if (!text) { stop(); return; }
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ko-KR';
    utterance.rate = 1;
    utterance.addEventListener('end', () => {
      if (!playing) return;
      const index = news ? news.list.findIndex((item) => item === window.kjReader?.current()) : -1;
      if (!news || index < 0 || index >= news.list.length - 1) { stop(); window.kjReader?.say('IT 브리핑을 끝까지 읽었습니다'); return; }
      advancing = true;
      news.step(1);
      advancing = false;
      setTimeout(() => { if (playing) speakCurrent(); }, 300);
    });
    speechSynthesis.speak(utterance);
    paint();
  }

  function start() {
    if (!supported || !news || news.view !== 'it') return;
    playing = true;
    speakCurrent();
    window.kjReader?.say('듣기를 시작합니다');
  }

  function stop() {
    playing = false;
    if (supported) speechSynthesis.cancel();
    paint();
  }

  function toggle() { if (playing) stop(); else start(); }

  document.addEventListener('kj:readerbar', (event) => {
    news = event.detail.news;
    if (!supported || news?.view !== 'it') { stop(); button = null; return; }
    button = el('button', { class: 'kj-chip kj-readerbar__btn', type: 'button', 'data-kit': 'listen', 'aria-pressed': 'false' }, '듣기');
    button.addEventListener('click', toggle);
    event.detail.bar.append(button);
    paint();
  });

  // 독자가 직접 다른 기사로 옮기면 그 기사부터 다시 읽는다
  document.addEventListener('kj:news-select', (event) => {
    if (!playing || advancing || !event.detail.manual) return;
    setTimeout(() => { if (playing) speakCurrent(); }, 50);
  });
  window.addEventListener('pagehide', stop);

  return { toggle, stop, supported: () => supported, playing: () => playing };
})();
window.kjListen = kjListen;

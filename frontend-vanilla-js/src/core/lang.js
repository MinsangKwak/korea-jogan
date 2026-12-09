'use strict';
// 영어 정적 지면이 없는 한국어 페이지를 영어로 보여 준다. site.js가 영어를 고른 독자에게만 불러온다
// 1) 화면 문구는 i18n-en.json 사전으로 바꾼다(통째로 같은 글자 덩어리만)
// 2) 남은 본문은 브라우저 내장 번역기(Translator API, 기기 안에서 번역, 서버 비용 없음)로 화면에 보이는 부분부터 옮긴다
// 3) 내장 번역기가 없으면 Google 번역으로 여는 링크를 안내한다
(function () {
  const HANGUL = /[가-힣]/;
  const SKIP = 'script, style, noscript, textarea, code, pre, [translate="no"], .kms-lang, .kj-lang-bar';
  const ATTRS = ['aria-label', 'placeholder', 'title', 'alt'];
  const root = document.documentElement;
  let dict = {};
  let patterns = [];
  let translator = null;
  const cache = new Map();
  const seen = new WeakSet();

  // 사전에 없는 언론사·기관 이름은 흔한 낱말을 영어로 바꾸고 남은 한글은 로마자로 옮긴다(국어의 로마자 표기법 단순형)
  const WORDS = [['정책브리핑', ' Policy Briefing '], ['내 손안에 서울', ' Seoul Hand '], ['뉴스통신', ' News Agency '], ['보도자료', ' press release '], ['일보', ' Ilbo '], ['신문', ' Shinmun '], ['뉴스', ' News '], ['방송', ' Broadcasting '], ['타임즈', ' Times '], ['타임스', ' Times '], ['데일리', ' Daily ']];
  const SUFFIX = [['부', ' Ministry'], ['청', ' Agency'], ['처', ' Office']];
  const INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
  const VOWEL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
  const FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
  const romanize = (word) => word.replace(/[가-힣]+/g, (run) => {
    const out = [...run].map((ch) => {
      const code = ch.charCodeAt(0) - 0xac00;
      return INITIAL[Math.floor(code / 588)] + VOWEL[Math.floor((code % 588) / 28)] + FINAL[code % 28];
    }).join('');
    return out.charAt(0).toUpperCase() + out.slice(1);
  });
  const nameOf = (name) => {
    if (Object.hasOwn(dict, name)) return dict[name];
    if (!HANGUL.test(name)) return name;
    return name.split('·').map((part) => {
      let out = part.trim();
      if (Object.hasOwn(dict, out)) return dict[out];
      for (const [ko, en] of SUFFIX) if (/[가-힣]{2}.$/.test(out) && out.endsWith(ko)) { out = out.slice(0, -1) + en; break; }
      for (const [ko, en] of WORDS) out = out.split(ko).join(en);
      return romanize(out).replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
    }).join(' · ');
  };

  const lookup = (text) => {
    if (Object.hasOwn(dict, text)) return dict[text];
    for (const [rx, to] of patterns) {
      const m = text.match(rx);
      if (m) return to.replace(/\$(\d)/g, (_, i) => (Object.hasOwn(dict, m[i]) ? dict[m[i]] : m[i]));
    }
    // 카드의 '언론사 · 날짜' 줄
    const credit = text.match(/^(.+?) · ((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2})$/);
    if (credit) return nameOf(credit[1]) + ' · ' + credit[2];
    return null;
  };
  window.kjName = nameOf;

  // 앞뒤 공백은 그대로 두고 가운데 글자만 바꾼다
  const swap = (value, next) => value.replace(value.trim(), next);

  function skipped(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !el || !!el.closest(SKIP);
  }

  // 사전 번역. 사전에 없고 한글이 남은 글자 덩어리는 기기 번역 대기열에 넣는다
  function applyDict(scope) {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    const rest = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (!text || !HANGUL.test(text) || skipped(node)) continue;
      const hit = lookup(text);
      if (hit !== null) node.nodeValue = swap(node.nodeValue, hit);
      else rest.push(node);
    }
    const elements = scope.nodeType === 1 ? [scope, ...scope.querySelectorAll('*')] : [...scope.querySelectorAll('*')];
    for (const el of elements) {
      if (el.closest(SKIP)) continue;
      for (const name of ATTRS) {
        const value = el.getAttribute(name);
        if (!value || !HANGUL.test(value)) continue;
        const hit = lookup(value.trim());
        if (hit !== null) el.setAttribute(name, hit);
      }
    }
    return rest;
  }

  // 기기 번역은 화면 근처에 온 요소만 한다. 판례처럼 긴 페이지도 처음부터 전부 옮기지 않는다
  const pending = new Map();
  const watcher = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      watcher.unobserve(entry.target);
      const nodes = pending.get(entry.target) || [];
      pending.delete(entry.target);
      for (const node of nodes) translateNode(node);
    }
  }, { rootMargin: '600px 0px' }) : null;

  function queue(nodes) {
    if (!translator) return;
    for (const node of nodes) {
      if (seen.has(node)) continue;
      seen.add(node);
      const el = node.parentElement;
      if (!watcher) { translateNode(node); continue; }
      if (!pending.has(el)) { pending.set(el, []); watcher.observe(el); }
      pending.get(el).push(node);
    }
  }

  // 같은 문장은 한 번만 번역하고 동시에 하나씩 보낸다
  let chain = Promise.resolve();
  function translateNode(node) {
    const text = node.nodeValue.trim();
    if (!text || !HANGUL.test(text)) return;
    let job = cache.get(text);
    if (!job) {
      job = chain.then(() => translator.translate(text)).catch(() => null);
      chain = job;
      cache.set(text, job);
    }
    job.then((out) => {
      if (out && node.isConnected && node.nodeValue.trim() === text) node.nodeValue = swap(node.nodeValue, out);
    });
  }

  function googleUrl() {
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    return 'https://translate.google.com/translate?sl=ko&tl=en&u=' + encodeURIComponent(url.href);
  }

  // 머리 막대 아래 안내 띠. 본문 번역 상태와 다른 번역 방법을 알린다
  function bar() {
    const box = document.createElement('div');
    box.className = 'kj-lang-bar';
    box.setAttribute('role', 'status');
    box.lang = 'en';
    const header = document.querySelector('.kms-header-bar');
    (header ? header.after(box) : document.body.prepend(box));
    return box;
  }
  function message(box, text, actions) {
    box.textContent = '';
    const p = document.createElement('p');
    p.textContent = text;
    box.append(p);
    for (const action of actions) box.append(action);
  }
  function link() {
    const a = document.createElement('a');
    a.href = googleUrl();
    a.rel = 'noopener';
    a.target = '_blank';
    a.textContent = 'Open in Google Translate ↗';
    return a;
  }

  async function startTranslator(box) {
    message(box, 'Translating this page on your device…', []);
    try {
      translator = await window.Translator.create({ sourceLanguage: 'ko', targetLanguage: 'en' });
    } catch {
      message(box, 'Menus are in English. Article text on this page is in Korean.', [link()]);
      return;
    }
    root.dataset.translated = 'device';
    root.lang = 'en';
    translator.translate(document.title).then((out) => { if (out) document.title = out; }).catch(() => {});
    message(box, 'Article text is machine-translated on your device. Original is Korean.', [link()]);
    queue(applyDict(document.body));
  }

  async function main() {
    root.dataset.uiLang = 'en';
    try {
      const data = await (await fetch('/src/core/i18n-en.json', { cache: 'force-cache' })).json();
      dict = data.text || {};
      patterns = (data.patterns || []).map(([rx, to]) => [new RegExp(rx), to]);
    } catch { /* 사전이 없어도 기기 번역은 계속 */ }
    applyDict(document.body);
    if (document.title && HANGUL.test(document.title)) {
      const hit = lookup(document.title.split(' | ')[0].trim());
      if (hit) document.title = hit + ' | Korea Jogan';
    }
    // 스크립트가 나중에 그리는 목록(판례·캘린더 등)도 같은 규칙으로 옮긴다
    let timer = 0;
    const dirty = new Set();
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') dirty.add(r.target.parentElement);
        for (const n of r.addedNodes) dirty.add(n.nodeType === 1 ? n : n.parentElement);
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        const scopes = [...dirty].filter((el) => el && el.isConnected && !skipped(el));
        dirty.clear();
        for (const el of scopes) queue(applyDict(el));
      }, 60);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });

    // 첫 화면·호별 지면은 기사도 영어 번역본으로 그리므로 번역 안내 띠를 두지 않는다
    if (root.dataset.enEdition === 'home') return;
    const box = bar();
    message(box, 'Menus are in English. Article text on this page is in Korean.', [link()]);
    const api = window.Translator;
    if (!api || typeof api.availability !== 'function') {
      message(box, 'Menus are in English. Article text on this page is in Korean.', [link()]);
      return;
    }
    let state = 'unavailable';
    // 응답이 늦으면 내장 번역기가 없는 것으로 본다
    const late = new Promise((resolve) => setTimeout(() => resolve('unavailable'), 3000));
    try { state = await Promise.race([api.availability({ sourceLanguage: 'ko', targetLanguage: 'en' }), late]); } catch { state = 'unavailable'; }
    if (state === 'available') { startTranslator(box); return; }
    if (state === 'unavailable') { message(box, 'Menus are in English. Article text on this page is in Korean.', [link()]); return; }
    // 번역 모델을 받아야 하면 독자가 누를 때만 받는다(브라우저가 사용자 동작을 요구한다)
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Translate on this device';
    button.addEventListener('click', () => startTranslator(box), { once: true });
    message(box, 'Menus are in English. Article text is in Korean.', [button, link()]);
  }

  main();
})();

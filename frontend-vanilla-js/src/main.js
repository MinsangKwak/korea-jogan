'use strict';
// 전체 초기화와 렌더링을 같은 오류 경계에서 처리한다

function finishLoading(ok) {
  clearTimeout(window.kjLoadTimer);
  document.documentElement.classList.remove('is-loading', 'load-timeout');
  $('pageLoading').hidden = true;
  $('main').setAttribute('aria-busy', 'false');
  document.documentElement.dataset.loadState = ok ? 'ready' : 'error';
  releaseBootCover();
}

// 첫 화면 가림막은 글꼴이 준비되거나 1.2초가 지나면 걷는다
// 글꼴이 늦어도 지면을 오래 가리지 않고, 실패해도 CSS가 4초 뒤 스스로 걷는다
function releaseBootCover() {
  const root = document.documentElement;
  if (root.dataset.boot) return;
  const done = () => { root.dataset.boot = 'done'; };
  const fonts = document.fonts && document.fonts.ready;
  if (!fonts) { done(); return; }
  Promise.race([fonts, new Promise((resolve) => setTimeout(resolve, 1200))]).then(done, done);
}

function renderLoadError() {
  delete document.body.dataset.reading;
  document.documentElement.classList.remove('js');
  document.title = '호를 불러오지 못했습니다 | 대한민국 조간';
  $('noticeBox').hidden = false;
  $('notice').textContent = '호를 불러오지 못했습니다. 아래에 요약이 있으면 먼저 읽을 수 있습니다.';
  $('heroGrid').hidden = true;
  $('splitBox').hidden = true;
  $('live').hidden = true;
  $('statusChip').hidden = true;
  document.querySelectorAll('main .kj-sec').forEach((section) => { section.hidden = true; });
  const state = el('div', { class: 'kj-state kj-state--error', role: 'alert' });
  state.append(el('h4', {}, '호를 불러오지 못했습니다'), el('p', {}, '연결 상태를 확인한 뒤 다시 불러와 주세요. 요약은 계속 읽을 수 있습니다.'));
  const retry = el('button', { class: 'kj-btn kj-btn--primary kj-btn--sm', type: 'button' }, '다시 불러오기');
  retry.addEventListener('click', () => location.reload());
  state.append(retry);
  $('loadError').replaceChildren(state);
  $('loadError').hidden = false;
}

async function boot() {
  const started = performance.now();
  $('main').setAttribute('aria-busy', 'true');
  const requested = new URLSearchParams(location.search).get('d');
  const weather = $('weatherSpread');
  if (requested && weather && requested !== weather.dataset.issueDate) weather.hidden = true;
  let ok = false;
  try {
    setupMetrics();
    renderNav();
    toggleSectionNav('track', false);
    setupShare();
    setupDrawer();
    setupToTop();
    setupNav();
    D = await loadIssue();
    ISSUE = parseDate(D.date);
    window.newsCaseEdition?.showIssue(D.date, INDEX.issues);
    showPoliticsFront(D).catch(() => { $('politicsFront').hidden = true; });
    renderHead();
    renderStale();
    renderNotice();
    renderAsOf();
    renderLead();
    renderSplits();
    renderMediaMeta();
    setupNewsView();
    showEditionWeather(D).catch(() => { $('weatherSpread').hidden = true; });
    setupEditionSearch(D.date);
    renderRegions();
    renderPolitics();
    renderNums();
    renderIndustry();
    renderFiscal();
    showTheme(D.themes[0].id);
    renderLimits();
    renderArchive();
    setupControls();
    renderDrawerSubs();
    setupScrollCues();
    if ($('seoDigest')) $('seoDigest').remove();
    ok = true;
  } catch (error) {
    renderLoadError();
  } finally {
    finishLoading(ok);
  }
  trackLoad(ok, Math.round(performance.now() - started));
  trackView(ok ? D.date : '', ok && VIEWING_PAST);
  if (ok) trackSections();
  if (ok) {
    loadTrackers().then(renderTrack).catch(() => renderTrack(null));
    loadCorrections().then(renderCorrections, () => renderCorrections(null));
    renderLive().catch(() => { $('live').hidden = true; });
  }
}

boot();

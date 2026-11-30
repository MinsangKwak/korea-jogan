'use strict';
// 관리자 화면 통계 해석 도우미(admin/insights.js)의 분류·비율·CSV를 확인한다
// 실행: node --test project/tests/frontend/admin-insights.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const insights = await import('../../../frontend-vanilla-js/admin/insights.js');
const { sourceGroup, groupSources, previousRange, delta, pagesPerSession, heatmap, vitals, features, loadHealth, pageDepth, interpret, csv, pageTitles } = insights;
const row = (label, value, second = 0, dimensions = [label]) => ({ label, value, second, dimensions, metrics: [value, second] });

test('유입 출처를 AI·검색·SNS·메일·직접·기타로 나눈다', () => {
  for (const source of ['chatgpt.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com']) assert.equal(sourceGroup(source), 'ai', source);
  for (const source of ['google', 'naver', 'bing', 'daum', 'search.naver.com']) assert.equal(sourceGroup(source), 'search', source);
  for (const source of ['threads.net', 'cafe.naver.com', 'news.hada.io', 't.co']) assert.equal(sourceGroup(source), 'social', source);
  assert.equal(sourceGroup('buttondown.email'), 'email');
  assert.equal(sourceGroup('(direct)'), 'direct');
  assert.equal(sourceGroup(''), 'direct');
  assert.equal(sourceGroup('github.com'), 'other');
});

test('갈래별 세션을 더하고 많은 순으로, 대표 출처는 세 개까지', () => {
  const groups = groupSources([row('google', 5), row('chatgpt.com', 2), row('(direct)', 7), row('naver', 3), row('bing', 1), row('daum', 1)]);
  assert.deepEqual(groups.map((group) => [group.group, group.value]), [['search', 10], ['direct', 7], ['ai', 2]]);
  assert.deepEqual(groups[0].sources, ['google', 'naver', 'bing']);
});

test('이전 같은 길이 기간과 증감 문구', () => {
  assert.deepEqual(previousRange('7daysAgo'), ['13daysAgo', '7daysAgo']);
  assert.deepEqual(previousRange('28daysAgo'), ['55daysAgo', '28daysAgo']);
  assert.deepEqual(previousRange('today'), ['yesterday', 'yesterday']);
  assert.equal(previousRange('1yearAgo'), null);
  assert.deepEqual(delta(15, 10), { text: '이전 기간보다 50% 늘었음', direction: 1 });
  assert.deepEqual(delta(5, 10), { text: '이전 기간보다 50% 줄었음', direction: -1 });
  assert.equal(delta(3, 0).direction, 1);
  assert.equal(delta(0, 0).direction, 0);
  assert.equal(delta(100, 100).text, '이전 기간과 같음');
  assert.equal(pagesPerSession(113, 108).toFixed(2), '1.05');
  assert.equal(pagesPerSession(5, 0), 0);
});

test('요일×시간은 월요일부터 7×6칸으로 묶고 잘못된 값은 버린다', () => {
  const grid = heatmap([row('', 4, 0, ['1', '06']), row('', 2, 0, ['1', '07']), row('', 9, 0, ['0', '23']), row('', 5, 0, ['9', '01']), row('', 5, 0, ['2', '24'])]);
  assert.deepEqual(grid.rows.map((item) => item.label), ['월', '화', '수', '목', '금', '토', '일']);
  assert.deepEqual(grid.rows[0].cells, [0, 6, 0, 0, 0, 0]);
  assert.equal(grid.rows[6].cells[5], 9);
  assert.deepEqual(grid.peak, { day: 0, block: 5, value: 9 });
  assert.equal(grid.max, 9);
});

test('성능 등급·기능·불러오기 실패율', () => {
  const events = [row('vitals_lcp_good', 6), row('vitals_lcp_poor', 2), row('vitals_cls_good', 8), row('vitals_x_good', 3), row('palette_run', 4, 2), row('read_end', 1, 1), row('section_home', 9), row('app_ready', 19), row('app_load_error', 1)];
  const result = vitals(events);
  assert.deepEqual(result.map((item) => [item.key, item.total, item.goodRate]), [['lcp', 8, 0.75], ['cls', 8, 1]]);
  assert.deepEqual(features(events).map((item) => item.name), ['빠른 이동(Ctrl+K) 실행', '페이지 끝까지 읽음']);
  assert.deepEqual(loadHealth(events), { ready: 19, failed: 1, rate: 0.05 });
  assert.equal(loadHealth([row('section_home', 1)]), null);
});

test('페이지별 끝까지 읽음·원문 이동 비율은 0~1이고 조회 없는 경로는 뺀다', () => {
  const depth = pageDepth([
    row('', 4, 0, ['/it/a/', 'page_view']), row('', 2, 0, ['/it/a/', 'read_end']), row('', 9, 0, ['/it/a/', 'source_open']),
    row('', 1, 0, ['/it/b/', 'read_end']), row('', 3, 0, ['/', 'page_view']), row('', 3, 0, ['/', 'scroll']),
  ]);
  assert.deepEqual(depth.map((page) => [page.path, page.endRate, page.sourceRate]), [['/it/a/', 0.5, 1], ['/', 0, 0]]);
});

test('해석 문장: 방문 없음·적은 표본·얕은 읽기·AI 유입·실패율·많이 읽는 때', () => {
  assert.match(interpret({ users: 0 })[0], /집계된 방문이 없습니다/);
  const notes = interpret({ users: 12, views: 13, sessions: 12, previousUsers: 6, engagementRate: 0.3,
    groups: [{ group: 'ai', value: 2, sources: ['chatgpt.com'] }, { group: 'search', value: 6, sources: ['google'] }],
    load: { ready: 9, failed: 1, rate: 0.1 }, vitalsRows: [{ label: '첫 화면 표시(LCP)', total: 8, goodRate: 0.5 }], peak: { day: 1, block: 1, value: 4 } }).join('\n');
  for (const pattern of [/12명이라/, /1\.08페이지/, /100% 늘었음/, /참여율이 30%/, /AI 답변 도구에서 2번/, /검색엔진입니다/, /실패가 10%/, /LCP/, /월요일 4~7시/]) assert.match(notes, pattern);
  assert.match(interpret({ users: 40, views: 100, sessions: 40, groups: [{ group: 'direct', value: 40, sources: [] }] }).join('\n'), /AI 답변 도구에서 들어온 방문이 없습니다/);
});

test('CSV는 BOM·따옴표·수식 주입을 처리한다', () => {
  const text = csv([['이름', '값'], ['=HYPERLINK("x")', '1,2'], ['줄\n바꿈', -3]]);
  assert.ok(text.startsWith('﻿'));
  assert.equal(text.slice(1), '이름,값\r\n"\'=HYPERLINK(""x"")","1,2"\r\n"줄\n바꿈",\'-3\r\n');
});

test('IT 기사 경로와 호 경로를 제목으로 바꾼다', () => {
  const titleOf = pageTitles({ items: [{ url: 'https://korea-jogan.com/it/2026-11-30-01/', title: '반도체 수출' }, { url: 'not a url', title: 'x' }] });
  assert.equal(titleOf('/it/2026-11-30-01/'), '반도체 수출');
  assert.equal(titleOf('/2026-11-28'), '2026-11-28호');
  assert.equal(titleOf('/'), '첫 화면');
  assert.equal(titleOf('/unknown/'), '');
  assert.equal(pageTitles(null)('/it/'), 'IT 브리핑 모아보기');
});

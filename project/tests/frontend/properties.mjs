'use strict';
// 지면 스크립트의 불변 조건을 fast-check 무작위 입력으로 확인한다
// 실행: node --test project/tests/frontend/properties.mjs (fast-check는 project/tests/browser에 설치)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const require = createRequire(new URL('../browser/package.json', import.meta.url));
const fc = require('fast-check');
const { parseCases, searchCases } = await import('../../../frontend-vanilla-js/law/search-core.js');

// 같은 예제로 재현되게 시드를 고정한다
const runs = { seed: 20261130, numRuns: Number(process.env.JOGAN_PROPERTY_EXAMPLES || 200) };

// ui.js는 브라우저 전역 스크립트라 빈 전역에서 읽어 함수만 꺼낸다
const ui = { URL, window: { addEventListener() {} } };
vm.createContext(ui);
vm.runInContext(readFileSync(new URL('../../../frontend-vanilla-js/src/core/ui.js', import.meta.url), 'utf8') + '\nthis.safeSourceHref = safeSourceHref;', ui);

const prefix = fc.constantFrom('https://', 'http://', 'HTTPS://', 'javascript:', 'data:', '//', 'https://u:p@', ' https://', 'https:/', 'ftp://');
const rest = fc.string({ unit: fc.constantFrom(...'aZ0.-/?#:@%가 ‮ \\'.split('')), maxLength: 16 });
const candidate = fc.oneof(fc.string({ maxLength: 20 }), fc.tuple(prefix, rest).map(([head, tail]) => head + tail));

test('원문 링크는 http(s) 절대 주소이고 자격 증명이 없을 때만 그대로 쓴다', () => {
  fc.assert(fc.property(candidate, (value) => {
    const href = ui.safeSourceHref(value);
    if (!href) return;
    assert.equal(href, value);
    const url = new URL(href);
    assert.ok(['http:', 'https:'].includes(url.protocol));
    assert.equal(url.username + url.password, '');
  }), runs);
});

test('파이썬 정적 페이지와 지면 스크립트가 같은 원문 주소를 링크로 인정한다', () => {
  // 같은 기사 주소가 정적 페이지에서는 링크이고 지면에서는 글자만 나오는 불일치를 막는다
  const samples = fc.sample(candidate, { ...runs, numRuns: runs.numRuns * 5 });
  const script = 'import json,sys;sys.path.insert(0,sys.argv[1]);import build_discovery as b;print(json.dumps([bool(b.safe_url(v)) for v in json.load(sys.stdin)]))';
  const python = JSON.parse(execFileSync('python3', ['-c', script, new URL('../../../backend-python/pipeline/build', import.meta.url).pathname], { input: JSON.stringify(samples), encoding: 'utf8' }));
  const mismatches = samples.filter((value, index) => python[index] !== Boolean(ui.safeSourceHref(value)));
  assert.deepEqual(mismatches, []);
});

const cases = parseCases(JSON.parse(readFileSync(new URL('../../../frontend-vanilla-js/law/data/precedents.json', import.meta.url))));
const topics = ['전체', ...new Set(cases.flatMap((item) => item.topics))];
const words = [...new Set(cases.slice(0, 200).flatMap((item) => item.keywords))].slice(0, 80);
const query = fc.oneof(fc.string({ maxLength: 12 }), fc.array(fc.constantFrom(...words, '보증금', '2019다12345', '대법원', ' '), { maxLength: 4 }).map((parts) => parts.join(' ')));

test('판례 검색 결과는 수록 판례의 부분집합이고 중복 없이 고른 분야만 담는다', () => {
  fc.assert(fc.property(query, fc.constantFrom(...topics), (text, topic) => {
    const results = searchCases(cases, text, topic);
    assert.equal(new Set(results).size, results.length);
    for (const item of results) {
      assert.ok(cases.includes(item));
      if (topic !== '전체') assert.ok(item.topics.includes(topic));
    }
    // 분야를 고르면 결과는 전체 분야 결과를 넘지 않는다
    if (topic !== '전체') assert.ok(results.length <= cases.filter((item) => item.topics.includes(topic)).length);
  }), { ...runs, numRuns: Math.min(runs.numRuns, 60) });
});

test('공백만 있는 검색어는 분야 안의 모든 판례를 원래 순서로 돌려준다', () => {
  fc.assert(fc.property(fc.string({ unit: fc.constantFrom(' ', '\t', '\n', '　'), maxLength: 5 }), fc.constantFrom(...topics), (blank, topic) => {
    assert.deepEqual(searchCases(cases, blank, topic), cases.filter((item) => topic === '전체' || item.topics.includes(topic)));
  }), runs);
});

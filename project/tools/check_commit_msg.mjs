#!/usr/bin/env node
'use strict';
// 커밋 제목 한 줄이 규칙(project/docs/dev/commits.md)에 맞는지 본다
// 메시지 파일 하나(commit-msg 훅) 또는 커밋 범위(--range, PR 검사)를 받는다
// 병합 커밋(Merge …)과 되돌림(Revert "…")은 git이 제목을 정하므로 건너뛴다
// 작성자 메일은 GitHub noreply 주소만 받는다(개인 메일 노출 방지)
// 공동 작성자·세션 꼬리말은 두지 않는다(작성자 한 명 저장소)
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const TYPES = ['feat', 'fix', 'style', 'refactor', 'docs', 'test', 'data', 'ci', 'release', 'sync', 'chore'];
const SCOPES = ['site', 'issue', 'scripts', 'docs', 'infra'];
const MAX = 72;
const HEAD_RE = new RegExp(`^(${TYPES.join('|')})(?:\\(([a-z0-9-]+)\\))?: (.+)$`);

export function checkSubject(subject) {
  const line = subject.trimEnd();
  if (/^(Merge |Revert ")/.test(line)) return [];
  const problems = [];
  const hit = HEAD_RE.exec(line);
  if (!hit) {
    problems.push(`'종류(범위): 제목' 꼴이 아닙니다. 종류는 ${TYPES.join(' · ')}`);
    return problems;
  }
  const [, , scope, title] = hit;
  if (scope && !SCOPES.includes(scope)) problems.push(`범위 '${scope}'는 없습니다. ${SCOPES.join(' · ')} 중 하나이거나 비웁니다`);
  if (line.length > MAX) problems.push(`제목이 ${line.length}자입니다. ${MAX}자 안으로 줄입니다`);
  if (/[.。]$/.test(title)) problems.push('제목 끝에 마침표를 두지 않습니다');
  return problems;
}

const NOREPLY_RE = /@users\.noreply\.github\.com$/i;
const TRAILER_RE = /^(co-authored-by|[a-z]+-session):/im;

export function checkIdentity(email) {
  return NOREPLY_RE.test(email.trim()) ? [] : [`작성자 메일 '${email}'은 GitHub noreply 주소가 아닙니다`];
}

export function checkBody(message) {
  const hit = TRAILER_RE.exec(message);
  return hit ? [`'${hit[1]}:' 꼬리말을 지웁니다`] : [];
}

function report(label, subject, problems) {
  if (!problems.length) return true;
  console.error(`✗ ${label}: ${subject}`);
  problems.forEach((one) => console.error(`  - ${one}`));
  return false;
}

function main(argv) {
  if (argv[0] === '--range') {
    const range = argv[1];
    if (!range) { console.error('사용: check_commit_msg.mjs --range <from>..<to>'); return 2; }
    // 병합 커밋은 --no-merges로 빼고 제목만 한 줄씩 받는다
    // 커밋마다 해시·작성자 메일·커미터 메일·제목·본문을 NUL로 나누고 RS(0x1e)로 끝낸다
    const out = execFileSync('git', ['log', '--no-merges', '--format=%h%x00%ae%x00%ce%x00%s%x00%B%x1e', range], { encoding: 'utf8' });
    const rows = out.split('\x1e').map((row) => row.replace(/^\n/, '')).filter(Boolean).map((row) => row.split('\0'));
    let ok = true;
    rows.forEach(([hash, author, committer, subject, body]) => {
      const problems = [...checkSubject(subject), ...checkIdentity(author), ...checkBody(body)];
      // 웹 편집 커밋은 커미터가 GitHub(noreply@github.com)라 작성자만 본다
      if (committer !== 'noreply@github.com') problems.push(...checkIdentity(committer));
      ok = report(hash, subject, [...new Set(problems)]) && ok;
    });
    console.log(ok ? `✓ 커밋 ${rows.length}개 제목이 규칙에 맞습니다` : 'project/docs/dev/commits.md를 보세요');
    return ok ? 0 : 1;
  }
  const file = argv[0];
  if (!file) { console.error('사용: check_commit_msg.mjs <메시지 파일> | --range <from>..<to>'); return 2; }
  // 주석(#) 줄을 뺀 첫 줄이 제목이다
  const text = readFileSync(file, 'utf8');
  const subject = text.split('\n').find((row) => row.trim() && !row.startsWith('#')) ?? '';
  const body = text.split('\n').filter((row) => !row.startsWith('#')).join('\n');
  // 훅에서는 이번 커밋에 쓸 작성자 메일을 git var로 읽는다
  const ident = execFileSync('git', ['var', 'GIT_AUTHOR_IDENT'], { encoding: 'utf8' });
  const email = (/<([^>]*)>/.exec(ident) ?? ['', ''])[1];
  const ok = report('commit-msg', subject, [...checkSubject(subject), ...checkIdentity(email), ...checkBody(body)]);
  if (!ok) console.error('project/docs/dev/commits.md를 보세요');
  return ok ? 0 : 1;
}

if (process.argv[1] && process.argv[1].endsWith('check_commit_msg.mjs')) process.exit(main(process.argv.slice(2)));

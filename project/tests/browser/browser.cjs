'use strict';
// 브라우저 검사들이 함께 쓰는 엔진 연결, 임시 사이트 준비, 정적 파일 응답
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const repo = path.resolve(__dirname, '../../..');
const BUILD = path.join(repo, 'backend-python/pipeline/build');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml' };
// 생성 페이지 중 사이트 맨 위가 아닌 것의 주소를 돌려준다(지난 호·사안·지역 등)
const BUILD_PAGES = 'import json,sys;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import build_pages as b;b.PUBLIC=Path(sys.argv[2]);b.ISSUES=b.PUBLIC/"data/issues";written=b.build();print(json.dumps(["/"+str(p.relative_to(b.PUBLIC)).removesuffix("index.html") for p in written if p.parent!=b.PUBLIC]))';

const launchOptions = () => ({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });

// 전체 검사에서는 이미 실행한 엔진에 연결하고 단독 검사에서는 직접 시작한다
const openBrowser = () => process.env.JOGAN_BROWSER_WS ? chromium.connect(process.env.JOGAN_BROWSER_WS) : chromium.launch(launchOptions());

// 공개 폴더를 임시 폴더에 복사한다. 검사가 데이터를 바꿔도 저장소는 그대로다
function copySite(prefix) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const web = path.join(temp, 'web');
  fs.cpSync(path.join(repo, 'frontend-vanilla-js'), web, { recursive: true });
  return { temp, web };
}

const buildPages = (web) => JSON.parse(execFileSync('python3', ['-c', BUILD_PAGES, BUILD, web], { encoding: 'utf8' }));

// 주소를 배포본과 같은 규칙으로 파일에 잇는다. 폴더는 index.html, 확장자 없는 주소는 .html
function siteFile(web, pathname) {
  const file = path.join(web, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
  return path.extname(file) ? file : file + '.html';
}

const contentType = (file) => MIME[path.extname(file)] || 'application/octet-stream';

module.exports = { BUILD, MIME, buildPages, contentType, copySite, launchOptions, openBrowser, repo, siteFile };

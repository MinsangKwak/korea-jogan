# 대한민국 조간

대한민국 조간은 매일 아침 6시에 IT 뉴스 12건을 요약해 발행하는 광고 없는 데이터 신문입니다. 종합 뉴스와 경제 지표, 판례와 입법 일정도 제공하며, 각 자료에서 보도·통계·판결문 원문으로 이동할 수 있습니다.

조사·편집부터 검사·배포·공개 확인까지 매일 자동으로 돌아가는 1인 프로젝트입니다.

**[오늘 신문 보기](https://korea-jogan.com/)** · [IT 기사 모음](https://korea-jogan.com/it/) · [작동 원리](https://korea-jogan.com/about/how/) · [기사 API · Swagger](https://korea-jogan-backend.vercel.app/api/docs/) · [Notion 소개](https://app.notion.com/p/3ffcbbdd109b8167a28dd65769e55676)

## 할 수 있는 일

| 기능 | 이용 방법 |
| --- | --- |
| IT 브리핑 | AI·반도체·보안 등 6개 분야에서 기사를 고릅니다. 기사마다 언론사, 보도일, 원문 링크와 고정 주소(`/it/발행일-번호/`)가 있습니다. |
| 종합 뉴스·이슈 추적 | 전국과 17개 시도 뉴스를 읽고, 진행 중인 이슈를 결론이 날 때까지 단계별로 따라갑니다. 경제 지표에는 기준일을 함께 표시합니다. |
| 판례·정치 질문·입법 | ‘전세보증금’ 같은 생활어로 판례 18,000여 건을 검색합니다. 정치 질문에는 한 줄 답·확인일·근거 원문을 붙이고, 입법 일정은 제안·공포·시행으로 나눠 보여 줍니다. |
| 읽기 도구 | 로그인 없이 읽음 표시, 관심 분야 정렬, 기사 저장, 이어 읽기, 음성 듣기, Ctrl+K 찾기, 오프라인 읽기를 이용합니다. 기록은 독자의 브라우저에만 남습니다. |
| 추적 요청 | 카카오 로그인 후 카드 사진의 ‘추적 요청’을 누릅니다. 요청이 기준을 넘은 기사는 관리자가 승인하면 이슈 추적에 오릅니다. |
| 영어판 | 읽기 설정에서 ‘영어로 보기’를 켭니다. 첫 화면과 호별 지면은 호마다 만든 영어 번역본으로 바뀝니다. |
| 구독·공유 | 이메일(Buttondown), 텔레그램, RSS·JSON Feed로 새 호를 받거나 블로그에 ‘오늘의 IT 3줄’ 위젯을 붙입니다. |
| AI 인용 | AI 도구가 출처로 인용할 수 있도록 배포 때 `llms.txt`, 기사별 마크다운, `NewsArticle` 구조화 데이터를 만듭니다. |

## 기술 스택

| 구간 | 쓰는 것 |
| --- | --- |
| 화면 | HTML · CSS · JavaScript(ES 모듈). 프레임워크와 번들러 없음, 디자인 토큰 JSON → CSS 생성 |
| 수집 · 발행 | Python 3.12(RSS·한국은행 ECOS 수집, 데이터 검사, 호별 HTML·RSS·사이트맵 생성) |
| 기사 API | Python WSGI + SQLite(읽기 전용), OpenAPI 3.1 · Swagger UI, Vercel(API만) |
| 추적 요청 | Cloudflare Workers + D1(무료 범위), 카카오 로그인, 지면에는 배포 때 집계 JSON만 |
| 자동화 · 배포 | GitHub Actions, GitHub Pages, 매일 00:20·05:55 예약 작업 |
| 측정 | GA4(관리자 화면에서 Google 읽기 권한으로 조회), 방문 수는 공개하지 않음 |
| 테스트 | `unittest` · hypothesis, Node.js 22 · fast-check, Playwright · axe-core |

## 구조

화면, 발행 파이프라인, 추적 요청 API는 각각 별도 폴더에서 관리합니다.

| 폴더 | 내용 |
| --- | --- |
| `frontend-vanilla-js/` | 독자 지면(`src/`), 판례·입법(`law/`), 관리자(`admin/`), 호별 원본 데이터(`data/issues/`) |
| `backend-python/` | 수집(`pipeline/collect`)·생성(`build`)·검사와 발행(`publish`), 판례 자료(`law`), 기사 API(`api/`) |
| `backend-worker/` | 추적 요청 API(Cloudflare Worker, D1 스키마) |
| `project/` | `docs/`(문서), `tests/`(파이프라인·백엔드·프런트엔드·브라우저·속성 검사), `tools/`(커밋 훅·브라우저 준비) |

```mermaid
flowchart LR
    R["00:20 조사·초안"] --> D["daily/날짜 브랜치 · verify-ci"]
    D -->|"06:00 publish.yml · 오늘 데이터만"| M["main"]
    F["작업 브랜치 · PR verify-ci"] -->|"병합"| M
    M -->|"검사 증거 확인 → 생성"| P["GitHub Pages · korea-jogan.com"]
    P --> V["build-info.json으로 날짜·커밋 대조"]
    V --> N["이메일·텔레그램 알림"]
```

![12월 10일호 PC 첫 화면. 흰 머리 막대에 한반도 심벌과 굵은 "대한민국 조간", 작은 파란 "KOREA JOGAN" 두 줄 제호, 지면 메뉴와 EN·KO 전환, 찾기·설정 아이콘이 있고, 둘째 줄에 오늘 꼭 볼 소식 펼침과 이슈 추적·판례·입법·지난 호 링크가 있다. 아래에 원문 사진을 단 큰 머리기사와 파란 요약 읽기 단추가 있다](project/docs/assets/it-briefing-desktop.webp)

## 설계에서 지킨 것

- **서버와 비용을 늘리지 않습니다.** 지면은 GitHub Pages 정적 파일이고, 수집은 하루 1회, 지표 갱신 배포도 평일 하루 1회입니다. 새 기능은 배포 때 만드는 정적 파일로 해결합니다.
- **검사를 통과한 커밋만 공개합니다.** 배포할 `main` 커밋에 전체 검사 성공 증거(같은 커밋, 또는 파일 트리가 같은 PR 검사)가 없으면 다시 검사한 뒤 배포합니다.
- **일일 발행은 데이터만 옮깁니다.** `daily/날짜` 브랜치에서 오늘 호 JSON·색인·추적 자료만 가져오고, 코드·과거 호가 섞이면 멈춥니다. 공개 뒤 `build-info.json`의 날짜와 커밋을 대조해야 완료로 봅니다.
- **사람 확인과 자동 발행을 구분합니다.** 06시까지 원문 대조가 없으면 `review.auto`로 표시해 공개하고, 확인자 이름을 만들지 않습니다. 공개 뒤 오류는 정정 기록에 전후 값과 이유를 남깁니다.
- **화면은 자바스크립트 없이도 읽힙니다.** 호별 HTML에 제목·요약·원문 링크를 미리 넣고, 기사 문자열은 `textContent`로만 그립니다. CSP는 인라인 스크립트 해시로 생성합니다.
- **기록은 독자 브라우저에 둡니다.** 테마·읽음·저장 기사는 localStorage에만 두고, 측정은 경로와 형식이 맞는 UTM만 보냅니다.

## 검증

- **데이터**는 `validate.py`가 호별 필수값·상태·링크 형식·수치 일관성을 검사하고, 배포 검사에서는 초안을 걸러냅니다.
- **속성 테스트**가 고친 버그를 무작위 입력으로 다시 봅니다. 도입 때 반례 3건을 찾아 고쳤습니다. [속성 검사](project/docs/dev/testing.md)
- **브라우저 검사**는 Playwright로 판례 검색·키보드 조작·로딩 실패 복구·관리자 권한별 상태를 조작하고, axe 위반 0과 첫 화면 성능 예산을 확인합니다.
- **기사 API**는 SQLite 저장소와 JSON 응답, 오류 코드(400·404·405·503)를 임시 DB로 확인합니다.
- **공개본**은 배포 뒤 색인·호 JSON·홈·`build-info.json`이 오늘 호와 배포 커밋인지 대조합니다.

## 로컬 실행

Python 3.12와 Node.js 22가 필요합니다. 지면 폴더를 그대로 띄우면 `http://localhost:8001`에서 열립니다.

```sh
python3 project/tools/setup_git.py
python3 -m http.server -d frontend-vanilla-js 8001
```

PR의 `verify-ci`에서 수행하는 검사를 로컬에서도 실행할 수 있습니다.

```sh
python3 backend-python/pipeline/publish/validate.py
python3 backend-python/pipeline/build/build_tokens.py --check
python3 -m pip install -r project/tests/requirements.txt
python3 project/tests/run_python.py
cd project/tests/browser && npm ci && npx playwright install chromium && npm test
```

## 만든 사람

**곽민상** · 서비스 기획, 반응형 UI 설계·퍼블리싱, 프론트엔드 구현, 발행 자동화와 배포

[포트폴리오](https://kwakminsang.notion.site/overview) · [GitHub](https://github.com/MinsangKwak) · minsangwork0821@gmail.com

## 문서

[문서 안내](project/docs/README.md) · [기술 구조](project/docs/dev/architecture.md) · [화면·접근성](project/docs/design/guide.md) · [기사 API](project/docs/dev/article-api.md) · [보안](project/docs/dev/security.md) · [발행 런북](project/docs/planning/runbook.md) · [브랜치·배포](project/docs/dev/branches.md) · [업데이트 노트](project/docs/dev/updates.md) · [기여 안내](project/docs/CONTRIBUTING.md)

코드는 [MIT](LICENSE), 직접 작성한 글은 CC BY 4.0입니다. 기사·통계 등 원자료의 이용 조건은 각 권리자·기관을 따릅니다.

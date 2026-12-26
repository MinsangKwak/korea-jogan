# 브랜치·환경·배포

장기 브랜치는 `main` 하나이고, `main`에 병합하면 곧바로 Cloudflare Pages 운영 배포가 시작됩니다.

- **기능 변경** — 작업 브랜치에서 `main` 대상 PR을 열고 `verify-ci`를 확인한 뒤 병합합니다. 화면은 로컬에서 지면 폴더를 띄워 확인합니다.
- **일일 발행** — `main`에서 만든 `daily/YYYY-MM-DD` 브랜치에서 발행 데이터만 선별합니다.

`dev`·`deploy` 브랜치는 2026년 11월 21일, Vercel 지면 미리보기는 11월 30일에 정리했습니다. 일일 발행 절차는 [런북](../planning/runbook.md), 커밋 형식은 [커밋 기준](commits.md)에 있습니다.

[문서 안내](../README.md) · [기여 안내](../CONTRIBUTING.md) · [기술 구조](architecture.md) · [변경 기록](changelog.md)

## 브랜치와 환경

| 브랜치 | 역할 | 반영 경로 | 공개·접근 |
| --- | --- | --- | --- |
| `feat/`·`fix/`·`docs/`·`chore/` + 영어 kebab-case 작업 브랜치(예: `chore/security-hardening`) | 기능 하나의 구현·검증. 병합하면 GitHub가 자동 삭제 | 목적별 커밋, 기능 하나의 PR로 `main`에 제안 | 공개 없음 |
| `main` | 운영 코드 + 공개 데이터 | 검사를 통과한 PR 병합, 일일 데이터의 제한된 반영 | push마다 [korea-jogan.com](https://korea-jogan.com/) 배포 |
| `daily/YYYY-MM-DD` | 그날의 조사·초안·색인·실제 추적 갱신 | `main`에서 생성, 허용 데이터만 가져오기. `main`에 공개됐거나 7일 복구 범위를 지나면 `publish.yml`이 삭제 | 공개 없음 |

`frontend-vanilla-js/`는 브랜치가 아닌 디렉터리이며 모든 브랜치에서 같은 경로를 사용합니다. 미완성·배포 보류 기능은 작업 브랜치에 남기고 PR을 병합하지 않습니다.

병합이 곧 운영 배포이므로 PR의 `verify-ci`가 마지막 확인 단계입니다. 자동 검사로 판단하기 어려운 화면 변경은 병합 전에 [로컬에서 띄워](#화면-확인) 확인합니다. 공개된 이력을 다시 쓰거나 강제 push하지 않습니다.

```mermaid
flowchart LR
    F["작업 브랜치"] -->|"PR"| P["check.yml(verify-ci)"]
    P -->|"병합"| M["main"]
    M -->|"push · PR과 같은 내용이면 검사 재사용"| G["Cloudflare Pages 운영"]
    M -->|"00시 생성"| Y["daily/YYYY-MM-DD"]
    Y -->|"06시 데이터만 · publish.yml"| M
```

## 기능 반영 순서

1. 최신 `main`에서 작업 브랜치를 만들고 목적·폴더·역할별 커밋을 나눕니다. PR은 기능 하나로 묶습니다.
2. `main` 대상 PR을 엽니다. `check.yml`이 [공통 검사 작업](../../../.github/actions/verify/action.yml)을 묶음(`core`·`smoke`·`pages`·`discovery-0`·`discovery-1`)별로 동시에 돌립니다. 모두 성공하면 `verify-ci`가 성공하고 검사한 병합 결과의 트리 해시를 `verified-tree-<해시>` 아티팩트(7일 보관)로 남깁니다.
3. `verify-ci`가 성공이면 병합합니다. 화면을 봐야 하면 [화면 확인](#화면-확인)을 먼저 거칩니다.
4. `main` push로 `deploy-pages.yml`이 시작됩니다. 병합 커밋의 트리가 같은 저장소 PR 검사가 남긴 트리와 같으면(파일 내용이 바이트 단위로 같으면) 그 검사를 증거로 쓰고, 다르면(PR 검사 뒤 `main`이 바뀐 경우) 병합 커밋을 다시 전체 검사합니다. 통과한 경우에만 Cloudflare Pages에 배포하고(`CLOUDFLARE_API_TOKEN` 비밀값) 공개 `build-info.json`의 `sourceSha`·날짜를 대조합니다.
5. Pages 성공과 공개 `build-info.json`을 확인한 뒤 완료로 기록합니다. 병합만으로 완료라고 하지 않습니다.

병합 전 검사를 필수로 만들려면 GitHub 저장소 설정의 `main` 보호 규칙(Require status checks)에 `verify-ci`를 지정합니다. 이 규칙은 저장소 설정이라 이 문서의 변경으로 켜지지 않습니다.

문제가 있는 배포는 Cloudflare 대시보드의 `korea-jogan` Pages 프로젝트에서 직전 배포로 되돌립니다. Cloudflare는 `Python-urllib` 기본 User-Agent를 403으로 막으므로 공개본을 읽는 스크립트는 User-Agent를 지정합니다.

### 화면 확인

레이아웃·글꼴처럼 실제 화면을 봐야 판단할 수 있는 변경은 작업 브랜치에서 지면 폴더를 그대로 띄워 봅니다. 묶음 CSS·JS 대신 원본 파일을 읽고 호 데이터는 `data/issues/`에서 받습니다.

```bash
python3 -m http.server -d frontend-vanilla-js 8001
```

## 워크플로와 실행 환경

| 파일 | 트리거 | 책임 |
| --- | --- | --- |
| [check.yml](../../../.github/workflows/check.yml) | `main` 대상 PR, `daily/**` push | 쓰기 권한 없이 [공통 검사 작업](../../../.github/actions/verify/action.yml) 실행 = `verify-ci` |
| Vercel Git 연동(기사 API `korea-jogan-backend`) | `main` push만 | [backend-python/vercel.json](../../../backend-python/vercel.json)의 `git.deploymentEnabled`로 운영 기사 API·Swagger만 갱신. 지면은 Vercel을 쓰지 않으며 새 기능도 Vercel에 의존하지 않음 |
| [deploy-pages.yml](../../../.github/workflows/deploy-pages.yml) | `main` push, 수동(고정 SHA), 평일 KST 17:17 하루 1회 | 배포 SHA 고정 → 같은 SHA 또는 같은 트리의 PR 전체 검사 성공 증거가 없으면 전체 검사 → `validate --deploy` → RSS·사이트맵·호별 HTML·`live.json`·`build-info.json` 생성, 비공개 `visits.json`(하루 1회)은 아티팩트로 보관 → Pages → 공개 확인. 검사나 배포가 실패하면 같은 소스로 최대 두 번 재시도 |
| [publish.yml](../../../.github/workflows/publish.yml) | KST 06:00·06:07·06:37·07:17·08:17 (`main` 참조) | 오늘 `daily` SHA의 CI 확인 → 허용 데이터만 준비 → 자동 승인 → `main` 반영 → Pages 호출 → 공개 `build-info.json` 오늘 호·SHA 대조 → 반영을 마친 `daily/*` 삭제 |
| [daily.yml](../../../.github/workflows/daily.yml) | 매일 04:30 KST·수동 | RSS 원자료·이슈 추적 편집 후보. ECOS는 수동 실행 시 수집 |

공통 검사 작업은 데이터 검사·토큰 CSS 일치·Python 시험·PR 커밋 제목·브라우저 검사를 한 실행 환경에서 수행합니다. 검사를 삭제하거나 경로 필터로 건너뛰지 않습니다.

`GITHUB_TOKEN` push는 후속 Actions를 자동 시작하지 않으므로 일일 발행은 `main` 반영 뒤 같은 SHA로 `deploy-pages.yml`을 명시적으로 호출합니다([auto_release.py](../../../backend-python/pipeline/publish/auto_release.py)). `deploy-pages.yml`은 이벤트 종류와 상관없이 배포할 `main` SHA에 성공한 `verify`·`verify-ci`도, 같은 트리를 검사한 같은 저장소 PR의 성공 기록도 없으면 그 SHA를 다시 전체 검사한 뒤에만 배포합니다(2026.11.30 사용자 결정으로 트리 일치 재사용 추가, 병합 배포 약 5분 → 1분). 그래서 병합 push의 검사가 실패한 코드가 다음 예약이나 수동 실행으로 공개되지 않고, 일일 발행 커밋도 배포 전에 한 번 검사합니다(묶음 동시 실행, 약 2~3분 추가). 예약 배포는 SHA가 같아도 `builtAt`이 이번 결과와 같아야 공개 완료로 봅니다([verify_publication.py](../../../backend-python/pipeline/publish/verify_publication.py)).

2026.11.21 이전의 `dev` 통합 → `integration.yml`·`promote.yml`의 태그·`main`·`deploy` 자동 승격 경로는 브랜치 정리와 함께 없앴습니다. 기존 `release-*` 태그는 당시 기록으로 남깁니다.

## 일일 발행 경로의 보호 조건

[prepare_daily.py](../../../backend-python/pipeline/publish/prepare_daily.py)가 안정 `main` 작업본에서 고정 소스 SHA의 오늘 JSON·색인·추적 자료만 가져옵니다. 다음이면 중단합니다.

- 변경 파일이 오늘 호·`index.json`·`trackers.json` 밖에 있음(코드·과거 호·검사 스크립트 혼입)
- 색인이 `main`의 기존 날짜를 보존하지 않거나 `latest`가 오늘이 아님
- 조사 시작 뒤 `main`의 오늘 호·추적 자료가 바뀜(동시 변경)
- 추적 자료가 `updated`만 바꿨거나 `updated`가 발행일과 다름
- 같은 날짜가 이미 `published`로 공개됨(중복 발행 안 함)

`publish.yml`은 확인 중 `main`·`daily`가 바뀌었거나 둘이 조상 관계가 아니면 push하지 않습니다. 일일 브랜치의 소스 코드는 실행하지 않습니다.

## 실패와 복구

| 증상 | 먼저 확인할 내용 |
| --- | --- |
| 병합했는데 배포 안 됨 | `deploy-pages.yml`의 `plan` 로그(검사 증거 있음·없음) → `verify` 작업 실패 여부 → `deploy` 작업 |
| 브랜치 반영 뒤 화면이 그대로임 | Pages 실행·배포 대상 SHA·공개 색인·`build-info.json` |
| 배포 소스 불일치로 중단 | 실행 중 `main`이 바뀜. 최신 `main`으로 다시 실행 |
| 오늘 호가 없거나 공개 안 됨 | [런북의 장애 추적 순서](../planning/runbook.md#장애-추적-순서) |

강제 push·일일 브랜치 전체 병합·빈 커밋으로 검사를 우회하지 않습니다.


일일 누락 복구는 안정 `publish.yml`의 `publish_pending.py`가 최근 7일에 실제 존재하는 일일 원본만 선별합니다. 기존 과거 호는 덮어쓰지 않으며 최신 날짜·운영 코드·더 최근 추적 기록을 보존합니다. 오늘 원본이 없으면 확인 범위를 밝힌 RSS 보조 초안을 생성하고 같은 원본 SHA의 전체 검사를 거쳐 발행합니다. 상세는 [런북](../planning/runbook.md#자동-발행-누락-복구--20261112)을 따릅니다.

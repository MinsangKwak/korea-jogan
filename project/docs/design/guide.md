# 현재 지면과 공통 UI 기준

첫 화면에서는 머리기사와 분야별 목록으로 오늘의 뉴스를 고르고, 기사 창에서 요약을 읽습니다. 모든 독자 지면은 2026년 12월 28일 A안(먹색과 흰 여백, 선과 활자)을 따릅니다. 편집국은 같은 색과 활자를 쓰고 일부 부품만 `kit.css`에서 가져옵니다.

[첫 화면](https://korea-jogan.com/) · [판례 검색](https://korea-jogan.com/law/) · [입법 캘린더](https://korea-jogan.com/law/calendar/) · [지난 호](https://korea-jogan.com/archive/)

## 첫 화면의 순서와 배치

| 순서 | 구역 | 넓은 화면 | 좁은 화면 |
| --- | --- | --- | --- |
| 1 | 머리 막대(`#top`) | 제호·큰 메뉴(오늘·이슈·자료실·지난 호)·찾기·읽기 설정·☰(전체 지면) | 제호·찾기·☰. 읽기 설정은 ☰ 안 |
| 2 | 머리기사(`#front`) | 제목·요약, 사진, 주요 소식 3건의 세 열 | 한 열 |
| 3 | 경제 지표(`#numbers`) | 코스피·코스닥·환율·기준금리 띠 | 두 칸 격자 |
| 4 | IT 브리핑(`#it`) | 분야 탭, 3열 사진 카드, 6건 뒤는 펼치기 | 작은 사진 + 제목·추적 요청 |
| 5 | 종합뉴스(`#general`) | IT 브리핑과 같은 사진 카드 | 작은 사진 + 제목·추적 요청 |
| 6 | 이슈 추적(`#issues`) | 상태·제목·기록 수 표 | 쌓기 |
| 7 | 지역(`#regions`)·보도 비교(`#compare`) | 지역은 지도와 사진 목록 두 열, 보도 비교는 다음 줄. 지도는 구역이 가까워지면 받음 | 한 열. 지도는 ‘지도에서 고르기’를 펼침 |
| 8 | 판례 검색(`#law`)·입법 캘린더(`#calendar`) | 두 열 | 한 열 |
| 9 | 지난 호(`#archive`) | 3열 | 한 열 |
| 10 | 바닥글 | 구독 띠·RSS → 링크 → 확인하지 못한 항목 | 한 열 |

본문은 발행할 때 HTML로 만듭니다([build_front.py](../../../backend-python/pipeline/build/build_front.py)). 기사 제목은 원문 링크이고, 스크립트가 있으면 눌렀을 때 기사 창을 엽니다. 화면 스크립트는 [front.js](../../../frontend-vanilla-js/src/home/front.js), 첫 화면 모양은 [ink.css](../../../frontend-vanilla-js/src/styles/ink.css), 모든 지면이 함께 쓰는 머리 막대와 구독 띠는 [shell.css](../../../frontend-vanilla-js/src/styles/shell.css)·[site.js](../../../frontend-vanilla-js/src/core/site.js)·[site_header.py](../../../backend-python/pipeline/build/site_header.py)입니다.

본문과 머리말의 바깥 폭은 1200px로 맞춥니다. 자료실(판례·입법·지표·시도별 뉴스)은 머리말을 청색으로 구분합니다.

## 카드 사진

카드와 머리기사 사진은 각 기사 원문이 걸어 둔 대표 사진(`og:image`, 없으면 `twitter:image`)입니다. 배포할 때 [build_images.py](../../../backend-python/pipeline/build/build_images.py)가 최신 호 기사 원문의 앞부분만 읽어 사진 주소를 `data/images.json`에 모으고, 화면은 그 주소를 언론사 서버에서 바로 불러옵니다. 사진 파일은 내려받거나 다시 올리지 않습니다.

- robots.txt가 막은 기사는 읽지 않고, 로고·기본 공유 그림으로 보이는 주소는 버립니다.
- 사진은 `loading="lazy"`·`referrerpolicy="no-referrer"`로 불러오고 카드마다 원문 링크를 둡니다.
- 사진이 없거나 열리지 않으면 분야별 삽화(`assets/images/thumb/`)를 보입니다. 머리기사 사진은 호의 `lead.url` 기사에서만 가져옵니다.
- 첫 화면과 호별 지면의 CSP `img-src`만 `https:`를 허용합니다.

## 추적 요청

| 상태 | 화면과 동작 |
| --- | --- |
| 로그인 전 | 카드 아래 ‘추적 요청’을 누르면 카카오 로그인 안내 창이 열립니다. |
| 로그인 후 | 누르면 깃발이 튀어 오르고 단추가 ‘요청함’으로 바뀝니다. 독자가 아직 적어 요청 수는 숨깁니다. |
| 요청 집계 후 | 요청은 [Cloudflare Worker](../../../backend-worker/src/worker.js)에 저장합니다. 기준을 넘은 기사는 관리자 화면의 ‘독자 후보’에 오르고, 관리자가 승인하면 이슈 추적을 시작합니다. |

첫 화면과 `/topics/`의 ‘이슈 추적’ 제목 옆 도움말(`.kms-tip`)에서 선정 기준을 확인할 수 있습니다. 지면에는 닉네임을 표시하지 않습니다. 로그인 상태는 읽기 설정 창 맨 아래의 ‘로그아웃’과 ‘내 기록 지우기’로만 드러납니다.

[요청 수 표시 설정(`SHOW_COUNTS`)](../../../frontend-vanilla-js/src/core/favorites.js) · [배지 스타일](../../../frontend-vanilla-js/src/components/favorites/favorites.css)

## 기사 창과 찾기 창

### 기사 읽기

기사 제목, 머리기사의 ‘요약 읽기’, 지역 기사는 같은 기사 창(`dialog#artDlg`)을 엽니다.

1. **제목과 출처** — 분야·제목·언론사를 왼쪽에, 작은 사진을 오른쪽에 놓습니다.
2. **본문과 핵심 사실** — 구분선 아래에 첫 문장을 굵게 표시하고, 나머지 본문은 세 문장씩 나눕니다. 핵심 사실은 두 칸 목록으로 놓고, 숫자 앞의 항목명을 굵게 표시합니다.
3. **요청과 이동** — 추적 요청 단추와 안내 문구 아래에 이전·다음 기사와 원문 단추를 둡니다.

이전·다음 단추나 J·K, ←·→ 키로 같은 묶음(IT·종합·지역, 분야 칩으로 거른 결과) 안에서 넘깁니다. Esc를 누르거나 창 바깥을 클릭하면 닫히고, 포커스는 창을 연 단추로 돌아갑니다. 열어 본 기사는 이 기기에 읽음으로 남아 카드가 흐려집니다.

### 기사 찾기

찾기는 머리 막대 단추, `/`, Ctrl·⌘+K, 또는 `/#search` 주소로 엽니다. 오늘 호 기사의 제목·요약·언론사·분야·시도에서 찾고, 결과를 고르면 기사 창으로 이어집니다. 입력창 안과 창이 열린 동안에는 단축키가 동작하지 않습니다.

## 읽기 설정

머리 막대의 설정 단추(좁은 화면은 ☰ 안의 ‘읽기 설정’)가 ‘어두운 화면’·‘글자 크게’·‘영어로 보기’ 스위치 세 개를 담은 작은 창을 엽니다. 상태는 `aria-checked`로 알리고, Esc나 바깥을 누르면 닫습니다. 기기 설정과 관계없이 처음에는 밝은 화면이고, 어두운 화면을 켰을 때만 `jogan-theme`에 저장합니다. 글자 크게는 `jg_big`에 저장하고 뿌리 글자 크기를 17px에서 20px로 키웁니다. 머리 막대는 지면마다 위치가 같도록 간격·글자를 px로 고정합니다. 작은 초기 코드가 CSS 전에 모드만 적용하고 비동기 `core/theme.js`가 조작·저장을 연결합니다.

하위 지면(이슈·지표·판례·입법 캘린더·지난 호·관리자)은 같은 머리 막대·색·모서리를 쓰고 본문은 각 지면의 읽기 폭을 유지합니다. 상세 페이지 문단은 본문 폭(`--measure`, 42rem)으로 읽고 비교 표처럼 열이 많은 자료만 전체 폭을 씁니다. 2026-12-28부터 이슈·비교·지표·지난 호·IT·지역·정치 질문·안내·판례·입법 지면은 [pages.css](../../../frontend-vanilla-js/src/styles/pages.css) 한 장을 씁니다. 목록은 왼쪽 막대 라벨과 제목·한 줄 설명으로 만들고 사진 카드와 자동 넘김은 두지 않습니다.

## 문구와 숫자의 표현

결론을 첫 문장에 쓰고 수치·근거·배경을 이어 설명합니다. 카드에는 요약의 첫 문장만, 기사 창에는 첫 문장과 나머지를 두 문단으로 나눠 보이며 문자열의 순서·내용은 바꾸지 않습니다. 가독성을 이유로 제목·본문의 한정어나 수사 상태를 지우지 않습니다. 작성 원칙은 [발행 런북](../planning/editorial.md#글을-읽을-이유를-첫-문장에-두기)을 따릅니다.

상승·하락은 기호와 글자로 전달하고 오류색 `danger`를 하락에 사용하지 않습니다. 출처는 A~E 문자로, 결산·전망은 배지와 선 형태로 구분합니다. 미확인 값을 추정해 채우지 않고, '약'은 원자료가 제공한 정밀도에 맞춰 사용합니다.

추적의 단계는 보도에 따른 편집상 정리이며 공식 해결률이 아닙니다. 최종 발표일이 미확정인 사안은 기간 백분율을 표시하지 않습니다. 경과 기간과 확인된 단계, 예정과 완료를 구분합니다. 산업의 핵심 지표와 품목 그래프도 각각의 기준월을 유지합니다. 자동 발행 표시는 사람의 원문 대조 표시와 구분합니다.

## 시각 기준과 토큰

첫 화면은 2026-12-28 A안의 먹색 토큰([ink.css](../../../frontend-vanilla-js/src/styles/ink.css))을 쓰고 모서리는 5px입니다. 제목은 명조 700, 본문은 기기 고딕이며, 명조는 지면 제목 글자만 담은 부분 글꼴을 발행 때 만들고 나머지는 빈도순 조각 글꼴([serif.css](../../../frontend-vanilla-js/src/styles/serif.css))로 받습니다.

아래는 관리자 지면 기준입니다. 2026-12-09부터 지면 전체를 [디자인 가이드](https://design-guide.minsangkwak.com/)의 모서리·컴포넌트(`kms-` 접두사)에 맞춘 카드형으로 바꿨습니다. 1px 구분선과 둥근 판·카드로 구역을 나누고, 섹션 제목 앞에는 화면에 들어올 때 한 번 도는 작은 정육면체(`.kj-cube`)를 붙입니다. 움직임 줄이기 설정에서는 돌지 않습니다. 공통 토큰과 머리 막대는 [site.css](../../../frontend-vanilla-js/src/styles/site.css), 하위 지면의 개편 규칙은 [magazine.css](../../../frontend-vanilla-js/src/styles/magazine.css)에 있습니다.

2026-12-10부터 제목과 본문 모두 명조(Noto Serif KR 보통 400·굵게 700, SIL OFL)를 씁니다. KS X 1001 한글 2,350자와 라틴만 남긴 부분 글꼴 네 개(약 635KB)를 같은 출처에 두고 `font-display: swap`으로 불러, 글꼴이 오기 전과 그 밖의 글자는 고딕(Pretendard → Apple SD Gothic Neo → 맑은 고딕 → `Jogan Korean`)으로 보입니다. 굵기는 400과 700 두 단계만 쓰고 가짜 굵게(`font-synthesis`)는 끕니다. 숫자는 `tabular-nums`로 자리를 맞춥니다. 글꼴 이름표와 변수는 [site.css](../../../frontend-vanilla-js/src/styles/site.css) 끝의 `--font-serif`·`--font-sans`입니다.

[한글 완성형 글꼴 원본](https://github.com/google/fonts/tree/1c96438dec81b2b5078557d91315e31fb29b9462/ofl/nanumgothic) · [자모·한자 글꼴 원본](https://github.com/google/fonts/tree/b38c5c93af322c45f633e17ac440ec1e6c94d489/ofl/notosanskr) · [명조 글꼴 원본(Noto Serif KR)](https://github.com/notofonts/noto-cjk/tree/main/Serif) · [배포 글꼴과 SIL OFL 1.1 라이선스](../../../frontend-vanilla-js/assets/fonts/)

신문·판례·입법 캘린더·관리자는 밝은 테마에서 배경 `#fafaf8`·판 `#ffffff`·글자 `#161616`·구분선 `#e3e3de`, 어두운 테마에서 남색 배경 `#0a1a2b`·판 `#163049`·안쪽 면 `#10243a`·구분선 `#2a4561`을 사용합니다. 기사 면·도구·모달은 `surface-raised`로 구분합니다. 기본 화면 모드는 라이트이며 다크를 켰을 때만 `jogan-theme`에 저장합니다. 제호·전체 메뉴·목록 페이지와 관리자 화면이 저장한 색상 선택을 적용하고, 저장소가 막혀도 현재 페이지 전환은 동작합니다. 작은 초기 코드가 CSS 전에 모드만 적용하고 비동기 `core/theme.js`가 조작·저장을 연결합니다.

공개 신문과 법률면의 지면색·제호 서체는 [press.css](../../../frontend-vanilla-js/src/styles/press.css)에서 정의합니다. 공통 컨트롤·그래프의 기본 색·글자·간격 원본은 [tokens.json](../../../frontend-vanilla-js/src/styles/tokens.json)입니다. 생성 CSS를 직접 편집하지 않고 아래 명령으로 갱신합니다.

```bash
python3 backend-python/pipeline/build/build_tokens.py
python3 backend-python/pipeline/build/build_tokens.py --check
```

| 색 토큰 | 역할 |
| --- | --- |
| `bg`, `surface`, `surface-raised` | 본문·구분 영역·상위 패널 |
| `ink`, `ink-2`, `ink-3` | 제목·본문·보조 정보 |
| `line`, `line-strong` | 구분선·조작 경계 |
| `brand`, `brand-strong`, `brand-soft`, `on-brand` | 주요 행동·선택·강조와 그 위 글자 |
| `hl`, `hl-soft` | 전통 산업·안내 |
| `head`, `head-ink`, `head-line` | 제호와 그 안의 글자·경계 |
| `danger`, `danger-soft` | 불러오기 실패 등 오류 |
| `bar`, `chart-1`~`chart-6` | 그래프 계열과 문자 범례 |
| `focus`, `scrim` | 포커스·서랍 가림막 |

주요 행동·선택·포커스는 Classic Blue `#0F4C81`(진한 `#0b3a63`, 어두운 테마 `#1f6fb2`·글자 `#9cc3eb`), 선택 바탕은 옅은 파랑 `#e6eef6`, 산업 강조는 `#8a5200`입니다. 어두운 테마 값은 토큰 원본에 따로 정의하며 화면 모드 스위치로 적용합니다.

| 글자 토큰 | 크기 | 용도 |
| --- | --- | --- |
| `display-1`, `display-2` | 최대 2.6rem, 1.9rem | 머리기사·섹션 제목 |
| `title-lg`, `title`, `title-sm` | 1.5rem, 1.25rem, 1.05rem | 제호·패널·기사 제목 |
| `num-xl`, `num-lg`, `num-md` | 2.2rem, 1.8rem, 1.3rem | 대표 숫자·D-Day |
| `lead`, `body`, `body-sm` | 1.1rem, 1rem, 0.92rem | 요약·본문·표 |
| `label`, `meta`, `caption` | 0.9rem, 0.85rem, 0.8rem | 메뉴·출처·범례 |

간격은 `space-1`~`space-10`을 사용합니다. 공통 카드 안은 `space-4`, 섹션 위아래는 `space-10`이 기준이며 공개 지면의 별도 값은 앞의 지면 규칙을 따릅니다. 모서리는 버튼·입력 6px, 배지·작은 판 10px, 카드·판 12px, 칩·메뉴는 알약형입니다. 선은 1px 구분선을 기준으로 하고 포커스만 3px로 표시합니다. 그림자는 고정 메뉴·서랍 등 떠 있는 요소에 사용합니다.

## 공통 컴포넌트와 상태

| 역할 | 클래스·함수 | 유지할 동작 |
| --- | --- | --- |
| 제목·숫자 | `kj-sec`, `kj-sechead`, `kj-label`, `kj-stat`, `kj-num`, `kj-dir` | 분류·값·기준과 방향 구분 |
| 출처·배지 | `kj-src`, `kj-grade--a`~`--e`, `kj-badge` | 기관·원문, 결산·전망 상태 |
| 그래프 | `kj-bars`, `kj-bar--forecast`, `kj-bar--unknown` | 전망·미확인 구별 |
| 조작·탐색 | `kj-btn`, `kj-chip`, `kj-cats`, `kj-tabbar`, `kj-drawer` | 같은 섹션 정보와 상태·포커스 |
| 안내·비동기 | `kj-notice`, `kj-status`, `kj-skel`, `kj-state` | 발행 상태·로딩·오류·재시도 |

첫 접속은 제호와 진행 막대로 읽기 준비를 알리고 4초 뒤에는 스스로 걷힙니다. 데이터 요청은 최대 12초 뒤 중단하며, 실패하거나 스크립트가 실행되지 않으면 날짜 줄에 안내를 쓰고 미리 만든 호 요약을 그대로 둡니다. 정정·최신 숫자 요청은 본문 준비를 지연시키지 않습니다. 860px 이하의 긴 수치·비교 표·주제 선택은 아래로 흐르게 하며 페이지 전체를 숨겨 가로 넘침을 덮지 않습니다.

접근성 확인 목표는 본문 대비 4.5:1·주요 비문자 요소 3:1·조작 영역 44px 이상입니다. 색 외에 문자·기호·형태를 쓰고 키보드 포커스와 `aria-current`·버튼의 `aria-expanded`·기본 `details` 동작을 유지합니다. 동작 줄이기 설정에서는 스크롤·서랍·로딩 애니메이션을 줄이거나 끕니다. 확인할 때는 밝은 화면과 어두운 화면, 큰 글자, 오류 상태에서 글자가 읽히고 키보드로 조작되는지 점검합니다. [공개 지면 브라우저 검사](../../tests/browser/smoke.cjs)

## 관리자와 공유 이미지

관리자는 디자인 가이드 CSS 키트에서 필요한 부품만 옮긴 [kit.css](../../../frontend-vanilla-js/admin/kit.css)와 같은 토큰을 쓰고, 본문 폭을 머리 막대와 맞춥니다. 키트를 고칠 때는 디자인 가이드 원본을 고친 뒤 다시 옮깁니다. 연결 전에는 비공개 통계를 숨기고 공개 발행 현황과 설정 안내만 표시합니다. 0건과 조회 실패를 구분하고, 인증 만료·권한 오류·연결 해제 시 수치를 제거합니다. 760px 이하에서 그래프·목록을 아래로 흘리고 긴 표 제목을 줄바꿈합니다. 실제 계정 연결 조건과 검증 범위는 [관리자 문서](../dev/ga4-admin.md)를 따릅니다.

공유 미리보기와 제호·파비콘·앱 아이콘은 태극 색을 살린 한반도 심벌을 씁니다. 그림은 [og 빌드 스크립트](../../../project/tools/og/build.mjs)로 만듭니다. [공유 이미지](../../../frontend-vanilla-js/assets/images/og-share.jpg) · [제호 심벌](../../../frontend-vanilla-js/assets/images/jogan-symbol.svg)

머리 막대는 독자 지면 메뉴 대신 운영·독자 분석·도구·연결 관리를 보이고, 좁은 화면에서는 ☰ 맨 위에 둡니다. 유입 표는 세션 기준(세션·세션당 참여)과 방문자 기준을 나눕니다. 추적 후보 처리는 누른 뒤 한 번 더 확인합니다.

독자 지면은 한 화면 넘게 내려가면 오른쪽 아래에 맨 위로 단추(46px)를 보입니다. 누르면 맨 위로 옮기고 초점을 본문에 둡니다. 편집국에는 두지 않습니다.

## 관리자의 입력과 독자의 복사 동작

관리자의 기간·주제·채널 선택에는 네이티브 `select`를 사용합니다. 입력 필드와 읽기 전용 결과는 `admin-field` 스타일을 공유합니다. 제출할 때 오류가 있으면 한국어 안내를 필드에 연결하고 첫 오류로 포커스를 옮깁니다. [관리자 스타일](../../../frontend-vanilla-js/admin/admin.css)

RSS 주소는 첫 화면과 지난 호, 주제·지표 기록에서 펼쳐 볼 수 있습니다. 자바스크립트를 끄면 주소와 직접 열기 링크를 읽을 수 있습니다. 복사 결과는 `role="status"`로 알리고 자동 복사가 제한되면 직접 선택할 수 있게 합니다. [구독 영역 생성](../../../backend-python/pipeline/build/reader_panel.py) · [공통 복사 동작](../../../frontend-vanilla-js/src/core/clipboard.js)

## 이메일 구독 폼과 메일 본문

구독 폼은 이메일 주소 한 칸으로 받습니다. [구독 영역 생성](../../../backend-python/pipeline/build/reader_panel.py) · [폼 동작](../../../frontend-vanilla-js/src/core/reader.js)

**메일 본문은 표와 인라인 여백으로만 배치합니다.** 네이버 메일·Gmail 앱은 `flex`·`grid`·`<style>`·CSS 변수를 지우거나 무시하고, `<p>` 기본 여백과 `a`의 `padding`·`inline-block`도 앱마다 다르게 그립니다. 그래서 블록마다 `<tr><td>` 한 줄을 쓰고 간격은 `td`의 `padding`으로 잡습니다. 버튼은 배경색을 `td`의 `bgcolor`로 칠하고 `a`에는 글자만 둡니다. 화면 가장자리와 본문 사이에는 8px 여백을 두고, 본문 폭은 최대 600px, 한글은 `word-break:keep-all`로 어절 단위로 줄바꿈합니다. 색은 사이트 토큰 값을 그대로 적습니다. 메일에는 `<style>`·자바스크립트를 한 줄도 넣지 않고, 발송 직전에 `script`·`style` 태그와 `class`·`on*` 속성을 한 번 더 걷어 냅니다. [메일 본문 생성](../../../backend-python/pipeline/publish/notify_email.py)

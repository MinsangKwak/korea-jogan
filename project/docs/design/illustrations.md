# 지면 이미지와 앱 아이콘

카드와 머리기사에는 2026년 12월 9일부터 기사 원문의 대표 사진을 쓰고, 사진이 없거나 열리지 않으면 첫 화면은 분야별 삽화를, 하위 지면은 코드로 그린 무늬를 보입니다. 제호와 앱 아이콘은 태극 색을 살린 한반도 심벌입니다.

[운영 지면](https://korea-jogan.com/) · [디자인 가이드](guide.md)

## 자산과 용도

| 사용하는 곳 | 파일 | 표시 기준 |
| --- | --- | --- |
| 기사 카드·머리기사 사진 | 원문 대표 사진 주소(`data/images.json`, 배포 때 [build_images.py](../../../backend-python/pipeline/build/build_images.py)가 생성) | `og:image`·`twitter:image`의 https 주소만, 로고·기본 그림은 제외. 파일은 내려받지 않고 언론사 주소에서 `referrerpolicy="no-referrer"`로 불러오며 저작권은 언론사에 있습니다. [기준](guide.md#카드-사진) |
| 사진이 없을 때(첫 화면) | [assets/images/thumb/](../../../frontend-vanilla-js/assets/images/thumb/) | 분야 낱말로 삽화를 고릅니다([build_front.py](../../../backend-python/pipeline/build/build_front.py) `ART`). |
| 링크 공유 | [og-share.jpg](../../../frontend-vanilla-js/assets/images/og-share.jpg) | 1,200×630px JPEG, [공유 이미지 원본](../../tools/og/share.html)에서 생성. OG·Twitter 미리보기와 기사의 구조화 데이터에서 사용합니다. |
| 제호·브라우저 탭 | [심벌 SVG](../../../frontend-vanilla-js/assets/images/jogan-symbol.svg) · [파비콘 SVG](../../../frontend-vanilla-js/assets/images/favicon.svg) · [favicon.ico](../../../frontend-vanilla-js/favicon.ico) | 벡터 심벌을 사용하고 ICO에는 16·32·48px 크기를 담습니다. |
| 앱과 홈 화면 | [512px](../../../frontend-vanilla-js/assets/images/icon-512.png) · [192px](../../../frontend-vanilla-js/assets/images/icon-192.png) · [Apple 180px](../../../frontend-vanilla-js/assets/images/apple-touch-icon.png) | 웹 앱 매니페스트와 홈 화면 아이콘 선언에 연결합니다. |

## OG·아이콘을 갱신할 때

공유 이미지를 교체하면 원본 크기와 대체 설명을 확인하고, 홈의 `og:image`·`twitter:image` 및 기사 생성기의 이미지 주소를 함께 바꿉니다. [홈 메타태그](../../../frontend-vanilla-js/index.html) · [호별 페이지 생성기](../../../backend-python/pipeline/build/build_pages.py)

앱 아이콘은 심벌 SVG를 읽는 [아이콘 원본](../../tools/og/icon.html), 공유 이미지는 [공유 이미지 원본](../../tools/og/share.html)에서 생성합니다. 심벌과 파비콘 SVG를 맞춘 뒤 저장소 루트에서 아래 명령을 실행합니다. [생성 도구](../../tools/og/build.mjs)

```bash
(cd project/tests/browser && npm ci && npx playwright install chromium)
node project/tools/og/build.mjs
```

생성 결과는 크기별 PNG 세 개, 공유 이미지 JPEG, ICO입니다. 브라우저 실행 파일은 `CHROMIUM_PATH`, Playwright 모듈은 `PLAYWRIGHT_MODULE`로 지정할 수 있습니다. 아이콘 주소가 바뀌면 홈과 관리자 페이지의 선언 및 매니페스트의 경로를 확인합니다. [관리자 메타태그](../../../frontend-vanilla-js/admin/index.html) · [앱 매니페스트](../../../frontend-vanilla-js/manifest.webmanifest)

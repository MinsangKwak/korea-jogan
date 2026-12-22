# AI 수집과 검색 등록

검색엔진과 AI 도구가 대한민국 조간을 찾아 원문을 인용할 수 있도록, 배포할 때 Cloudflare Pages에 검색용 정적 파일을 만듭니다. 서버·DB·유료 서비스나 추가 수집은 필요하지 않습니다.

2026년 11월 30일 이 방식을 선택했습니다. 커뮤니티 게시글 홍보는 곳마다 제약이 많고 내용을 줄여야 해서 하지 않습니다.

[검색·재방문 검증 계획](growth.md) · [작동 원리 페이지](https://korea-jogan.com/about/how/) · [생성 코드](../../../backend-python/pipeline/build/build_it_extras.py)

## 배포 때 만드는 파일

| 주소 | 누가 읽나 | 내용 |
| --- | --- | --- |
| `/llms.txt` | AI 검색·답변 도구 | 사이트 소개, 최신 호, 피드·API·기사별 마크다운 위치 |
| `/llms-full.txt` | AI 도구 | 최근 7개 호 IT 요약, 최신 호 종합 뉴스(머리기사·전국·지역), 이슈 추적 전문(원문·고정 주소 포함) |
| `/<발행일>.md` | AI 도구 | 최근 30개 호 전체(머리기사·IT·전국·지역)를 마크다운으로. 호 페이지가 `rel="alternate" type="text/markdown"`으로 가리킴 |
| `/it/<발행일>-<번호>/index.md` | AI 도구 | IT 기사 고정 페이지와 같은 내용의 마크다운. HTML이 `rel="alternate" type="text/markdown"`으로 가리킴 |
| `/it/<발행일>-<번호>/` | 검색엔진·AI | `NewsArticle` 구조화 데이터. `isBasedOn`·`citation`에 원문 주소와 매체, 보도일, CC BY 4.0 |
| `/feed.json` | 피드 리더·AI | JSON Feed 1.1, 최근 7개 호 IT 기사 |
| `/it/feed.xml` | 네이버 서치어드바이저·피드 리더 | RSS 2.0, 최근 7개 호 IT 기사. 링크는 원문이 아니라 고정 주소라 검색엔진이 피드로 새 기사 페이지를 찾음 |
| `/news-sitemap.xml` | Google | 최근 이틀 안에 공개한 호와 그 호의 IT 기사 고정 페이지 |
| `/it/today.json` | 블로그·노션·AI | 오늘의 IT 한 줄 공개 API(제목·한 줄 요약·분야·매체·원문·고정 주소). Cloudflare Pages가 CORS를 허용 |
| `/embed/it/` | 블로그·노션 | 오늘의 IT 3줄 위젯. 스크립트 없이 링크만, 검색 색인 제외 |

위젯은 블로그 HTML이나 노션의 `/embed` 블록에 아래를 붙입니다.

```html
<iframe src="https://korea-jogan.com/embed/it/" width="100%" height="260" title="대한민국 조간 IT 브리핑" loading="lazy"></iframe>
```

## 크롤러 정책

[robots.txt](../../../frontend-vanilla-js/robots.txt)에서 검색엔진과 모든 AI 봇(답변용 OAI-SearchBot·ChatGPT-User·Claude-SearchBot·PerplexityBot·DuckAssistBot, 학습용 GPTBot·ClaudeBot·Google-Extended·Applebot-Extended·CCBot·Bytespider·Diffbot 등)에 관리자 화면을 뺀 전부를 엽니다. 2026년 12월 15일부터는 AI 답변·학습으로 널리 퍼지는 것을 목표로, 예전에 막던 대량 수집 봇과 원본 호 데이터(`/data/issues/*.json`)도 열었습니다. SEO 분석 봇만 계속 막습니다. robots.txt는 권고라 지키지 않는 봇까지 막지는 못합니다.

## 직접 해야 하는 검색 등록

인증 표시는 이미 첫 화면과 모든 검색 도착 페이지에 들어 있습니다(Google·네이버 메타 태그). 아래는 계정으로 로그인해 한 번만 하면 되는 일입니다.

### Google Search Console

1. [Search Console](https://search.google.com/search-console)에서 `https://korea-jogan.com` 속성을 엽니다(이미 인증됨).
2. 색인 → Sitemaps에서 `sitemap.xml`과 `news-sitemap.xml`이 "성공"인지 확인하고, 없으면 제출합니다.
3. URL 검사에 `https://korea-jogan.com/it/`과 `https://korea-jogan.com/about/how/`를 넣고 "색인 생성 요청"을 누릅니다.

### 네이버 서치어드바이저

1. [서치어드바이저](https://searchadvisor.naver.com/) → 웹마스터 도구에서 사이트를 엽니다(이미 인증됨).
2. 요청 → 사이트맵 제출에 `https://korea-jogan.com/sitemap.xml`과 `https://korea-jogan.com/news-sitemap.xml`, RSS 제출에 `https://korea-jogan.com/it/feed.xml`을 넣습니다. RSS는 사이트당 하나라 기사마다 고정 주소가 있는 IT 피드를 씁니다(예전 `feed.xml`은 호별 머리기사뿐).
3. 요청 → 웹 페이지 수집에 `https://korea-jogan.com/it/`을 넣습니다.

### Bing 웹마스터 도구

ChatGPT 검색과 Microsoft Copilot이 Bing 색인을 쓰므로 AI 답변 노출에 가장 효과가 큽니다. 무료입니다.

1. [Bing Webmaster Tools](https://www.bing.com/webmasters)에 Microsoft 계정으로 로그인합니다.
2. "Google Search Console에서 가져오기"를 고르면 인증과 사이트맵이 그대로 넘어옵니다. 따로 인증하려면 Bing이 주는 `msvalidate.01` 메타 태그를 [index.html](../../../frontend-vanilla-js/index.html)의 Google·네이버 인증 태그 옆에 넣습니다. 배포 때 모든 검색 도착 페이지에 같이 복사됩니다.
3. 사이트맵에 `sitemap.xml`이 있는지 확인합니다. 새 주소는 배포 뒤 [IndexNow](../../../backend-python/pipeline/publish/indexnow.py)로 이미 알립니다. 2026-12-14부터 첫 화면·최근 두 호·모음 페이지에 더해 `/it/`, 최근 두 호의 IT 기사 고정 페이지, `/en/`과 영어 호도 알립니다(Bing·네이버·Yandex가 같은 알림을 나눠 받음).

## 효과 확인

- 4주 뒤 Search Console·Bing에서 `/it/` 주소의 노출·클릭과 색인 수를 봅니다.
- GA4 유입 경로에서 `chatgpt.com`·`perplexity.ai`·`copilot.microsoft.com` 같은 AI 답변 출처를 따로 셉니다.
- 수치는 실측 전까지 기대값으로만 적고, 측정한 날짜와 함께 [업데이트 노트](../dev/updates.md)에 남깁니다.

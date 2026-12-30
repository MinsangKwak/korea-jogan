# 구글 색인 점검

2026년 12월 30일 기준입니다. 색인 여부와 시점은 구글이 정하며, 아래 조치는 색인을 보장하지 않습니다.

## 현황

| Search Console 사유 | 쪽 |
| --- | --- |
| 발견됨 · 현재 색인이 생성되지 않음 | 651 |
| 리디렉션이 포함된 페이지 | 3 |
| 404 / robots.txt 차단 / 크롤링됨 · 미색인 | 각 1 |
| 색인됨 | 23 |

‘발견됨’은 구글이 주소는 알지만 아직 읽지 않은 상태입니다.

## 사이트 점검 결과

- 사이트맵 758개 주소는 모두 HTTP 200이고 canonical이 일치했으며, 제목 중복은 없었습니다. 첫 화면 응답은 0.2초 안팎이었습니다.
- 주소의 절반 이상(416개)이 IT 기사 페이지이고, 그중 334개는 본문이 800자 미만, 12개는 제목만 확인한 기사였습니다.
- 첫 화면에서 링크만 따라가면 영어 지면 23개에 닿지 않았고, 지난 IT 기사는 4~6번 눌러야 했습니다.
- 모든 지면의 `?lang=` 링크가 주소를 두 벌로 늘리고 있었습니다.

## 조치

- 한국어 첫 화면·호 지면의 EN 링크를 실제 `/en/` 주소로 연결
- 호 지면 아래에 그 호의 IT 기사 페이지 목록(접힘) 추가
- `?lang=` 링크에 `rel="nofollow"`
- 제목만 확인한 IT 기사는 사이트맵·뉴스 사이트맵에서 제외(페이지와 AI용 파일은 유지)

## 남은 판단

IT 기사 페이지는 짧은 자동 요약이라 구글이 가치를 낮게 볼 수 있습니다. 구글은 다른 글을 요약만 하고 더하는 것이 적은 지면을 낮게 평가한다고 안내합니다. 요약에 고유한 정리(흐름·숫자 비교)를 더하거나 오래된 기사 페이지를 사이트맵에서 빼는 방법이 있고, 2027년 1월 11일 재확인 때 수치를 보고 정합니다.

## 구글 공식 문서 대조

검색 작동 방식, 유용한 콘텐츠, 시작하기(일반·개발자), SEO 필요 여부, 크롤링·색인, SEO 기본 가이드 7개 문서를 사이트맵 전체 주소와 대조했습니다.

이미 맞던 항목: HTTPS, 정적 본문, 크롤링 가능한 링크, canonical, hreflang, 사이트맵, 지면마다 다른 제목·설명, h1, 이미지 alt 속성, 파비콘, 404 응답.

고친 항목:

- 호 지면의 검색 제목과 설명을 화면 h1과 같은 머리기사로 맞춤(종전에는 IT 첫 기사)
- 첫 화면 제목의 사이트 이름을 구조화 데이터와 같은 ‘대한민국 조간’으로 통일
- 검색어를 늘어놓은 `alternateName`·NewsArticle `keywords`·보도 비교의 ‘관련 검색어’ 줄 제거
- 호 지면과 판례·입법 지면에 BreadcrumbList 추가

그대로 둔 항목:

- meta keywords: 구글이 쓰지 않아 효과가 없습니다.
- 기사 카드 사진의 빈 alt: 옆 제목과 겹치는 장식이고 사진은 언론사 소유입니다.
- 작성 방식 안내: 2026년 12월 30일 서비스 소개에 AI 요약·번역 사실과 이유를 적었습니다.

## 검색 실적 (2026.12.20~26, 첫 화면)

| 항목 | 12.13~19 | 12.20~26 |
| --- | --- | --- |
| 노출 | 22 | 95 |
| 클릭 | 0 | 0 |
| 평균 순위 | 6.55 | 2.72 |

표시된 검색어는 주소를 넣은 검색이 대부분이고, ‘조간신문’은 67위였습니다. 표본이 작아 제목·설명만 바꿨습니다(종전 제목 ‘언론 중립, 데이터 기반 뉴스정보’). 2027년 1월 11일에 전체 지면 3개월 자료와 함께 다시 봅니다.

### 전체 지면 3개월

| 항목 | 값 |
| --- | --- |
| 합계 | 노출 약 784 · 클릭 약 4 · 평균 8.2위 |
| 한국 | 노출 52 · 클릭 4 · 평균 26위 |
| 미국 | 노출 537 · 클릭 0 |
| 옛 `?d=` 주소 | `?d=2026-10-20` 280 · `?d=2026-10-21` 95 |
| 지표 지면 | 기준금리 51(2.9위) · 원·달러 5(12.8위) |

- 노출은 10월 21일~11월 2일에 몰렸고 11월 3일부터 거의 0, 12월 18일부터 하루 9~27로 돌아왔습니다. 원인은 확인하지 못했습니다.
- 옛 `?d=` 주소는 12월 30일부터 Cloudflare 리디렉션 규칙이 날짜 주소로 301 이동합니다(`old ?d= issue address to dated address`, 저장소 밖 설정).

## 참고 자료

1. [Google · Crawl budget management](https://developers.google.com/crawling/docs/crawl-budget)
2. [Google · Page indexing report](https://support.google.com/webmasters/answer/7440203)
3. [Google · Build and submit a sitemap](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
4. [Google · Sitemaps ping 종료와 lastmod](https://developers.google.com/search/blog/2023/06/sitemaps-lastmod-ping)
5. [Google · News sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/news-sitemap)
6. [Google · Ask Google to recrawl](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)
7. [Google · Links crawlable](https://developers.google.com/search/docs/crawling-indexing/links-crawlable)
8. [Google · SEO Starter Guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide)
9. [Google · Creating helpful content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)
10. [Google · Spam policies](https://developers.google.com/search/docs/essentials/spam-policies)
11. [Google · Article structured data](https://developers.google.com/search/docs/appearance/structured-data/article)
12. [Google · Discover](https://developers.google.com/search/docs/appearance/google-discover)
13. [Onely · Discovered – currently not indexed](https://www.onely.com/blog/how-to-fix-discovered-currently-not-indexed-in-google-search-console/)
14. [Google · 검색 작동 방식](https://developers.google.com/search/docs/fundamentals/how-search-works?hl=ko)
15. [Google · 시작하기](https://developers.google.com/search/docs/fundamentals/get-started?hl=ko) · [개발자용](https://developers.google.com/search/docs/fundamentals/get-started-developers?hl=ko)
16. [Google · SEO가 필요한가](https://developers.google.com/search/docs/fundamentals/do-i-need-seo?hl=ko) · [크롤링 및 색인](https://developers.google.com/search/docs/crawling-indexing?hl=ko)
17. [Search Engine Journal · Mueller의 페이지 가치 언급](https://www.searchenginejournal.com/asked-about-backlinks-googles-mueller-points-to-page-value-tools/603001/)

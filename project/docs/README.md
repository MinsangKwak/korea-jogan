# 대한민국 조간 문서 안내

**궁금한 판단의 근거를 문서 하나로 찾을 수 있게 주제별로 나눴습니다.** 제품 소개와 실행 방법은 [README](../../README.md)에 있습니다.

## 먼저 볼 문서

| 궁금한 점 | 문서 | 담긴 내용 |
| --- | --- | --- |
| 무엇을 왜 만들었나 | [서비스 기획](planning/01-product.md) | IT 첫 화면과 기사·판례 연결, 읽기 흐름, 측정할 것과 하지 않는 것 |
| 코드는 어떻게 나뉘나 | [기술 구조](dev/architecture.md) | 화면·생성기·검사기의 책임, 데이터 지도, 로딩 실패 처리, 변경 영향 범위 |
| 화면은 어떤 기준으로 그렸나 | [화면·접근성](design/guide.md) | PC·모바일 배치, 펼침, 키보드·포커스, 자동 넘김, 테마 |
| 기사는 어떻게 저장·조회하나 | [기사 API](dev/article-api.md) | SQLite 동기화, OpenAPI, Swagger에서 직접 실행하는 순서 |
| 무엇을 막았나 | [보안](dev/security.md) | 화면·관리자·API·배포 단계별 조치와 회귀 검사 |
| 어떻게 검증하나 | [속성 검사·검사 속도](dev/testing.md) | 고친 버그의 속성, 찾은 반례, 지운 중복 검사, 검사 시간 |

## 운영

- [발행 런북](planning/runbook.md) · 00:20 초안, 06:00 발행, 공개 확인, 장애 추적 순서, 정정
- [브랜치·배포](dev/branches.md) · `main` 하나와 `daily/날짜`, 워크플로, 검사 재사용 조건
- [장애·검사 기록](dev/changelog.md) · 지난 장애의 증상·원인·복구 근거
- [업데이트 노트](dev/updates.md) · 첫 공개부터 날짜별 주요 기능
- [관리자 연결](dev/ga4-admin.md) · GA4·Search Console 권한, 관리자 지표 정의

## 편집과 데이터

- [초안 편집 기준](planning/editorial.md) · 결론부터 쓰는 문장, 사실 보존 검사
- [데이터 규격](planning/data-spec.md) · 호 JSON 필드와 검사 규칙
- [법률 자료](planning/law-data.md) · 판례·입법 자료원, 기사와 판례 선정 기록

## 유입과 측정

- [독자 유입과 측정](planning/growth.md) · 28일 목표, 검색 색인 점검, 재방문 알림
- [AI 수집과 검색 등록](planning/ai-discovery.md) · `llms.txt`·구조화 데이터, Google·네이버·Bing 등록
- [통계 기반 개선](planning/stats-improvements.md) · GA4 숫자에서 고른 공개·관리자 개선

## 디자인 자산과 작업 규칙

- [브랜드 자산](design/illustrations.md) · [Swiper 원본·라이선스](design/swiper.md)
- [기여 안내](CONTRIBUTING.md) · [커밋 기준](dev/commits.md)

노션에도 같은 내용을 둡니다. [프로젝트 소개](https://app.notion.com/p/3ffcbbdd109b8167a28dd65769e55676) · [검증·운영 기록](https://app.notion.com/p/40ecbbdd109b8192be79d2ad87e1b95d)

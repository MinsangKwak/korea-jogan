"""IT 브리핑을 AI 도구·독자 기능이 읽는 작은 정적 파일로 다시 묶는다.

배포 단계(build_pages.py)에서 한 번 돌고, 새 서버·DB·수집을 쓰지 않는다. 만드는 파일:
- data/it-insights.json: 주간 키워드 흐름, 관련 지난 기사, 복습 문제, 원문 링크 상태(독자 화면용)
- it/today.json: 오늘의 IT 한 줄 공개 API(CORS 허용 정적 JSON)
- embed/it/index.html: 블로그·노션에 붙이는 오늘의 IT 3줄 위젯
- it/<발행일-번호>/index.md: 기사별 마크다운(AI 수집용)
- <발행일>.md: 최근 30개 호 전체(머리기사·IT·전국·지역) 마크다운(AI 수집용, 호 페이지가 rel=alternate로 가리킴)
- llms.txt, llms-full.txt: AI 검색·답변 도구용 사이트 안내와 최근 요약 전문(최근 IT, 최신 호 종합 뉴스, 이슈 추적)
- feed.json: JSON Feed 1.1(최근 IT 기사)
- it/feed.xml: IT 기사 RSS 2.0(네이버 서치어드바이저 RSS 제출·피드 리더용, 기사마다 고정 주소)

원문 링크 상태는 --check-links로 배포 때 한 번만 확인하고, 실패해도 배포를 막지 않는다.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import email.utils
import hashlib
import html
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

import build_security

ROOT = Path(__file__).resolve().parents[3]
PUBLIC = ROOT / "frontend-vanilla-js"
SITE = "https://korea-jogan.com/"
INSIGHTS = Path("data/it-insights.json")
# 키워드 흐름에 쓰는 최근 호 수와 보여 줄 키워드 수
TREND_ISSUES = 7
TREND_TOP = 8
# 관련 기사는 최근 호의 기사만 계산하고, 후보는 그보다 앞선 호에서 고른다
RELATED_ISSUES = 14
RELATED_WINDOW = 30
RELATED_LIMIT = 3
RELATED_MIN = 0.08
# llms-full.txt와 JSON Feed에 싣는 최근 호 수
FULL_ISSUES = 7
# 호 전체 마크다운(<발행일>.md)을 만드는 최근 호 수. 지난 호는 HTML 지면에 같은 본문이 있어 배포 용량만 아낀다
MARKDOWN_ISSUES = 30
EMBED_ITEMS = 3
LINK_TIMEOUT = 6
# 피드가 바뀌면 알려 주는 공개 허브(WebSub). build_feed.HUB와 같은 주소다
HUB = "https://pubsubhubbub.appspot.com/"
KST = dt.timezone(dt.timedelta(hours=9))
# XML 1.0이 허용하지 않는 제어 문자가 섞이면 구독기가 피드 전체를 버린다
XML_UNSAFE = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
# 이 상태 코드만 끊긴 링크로 본다. 403·429 같은 봇 차단은 원문이 살아 있을 수 있어 표시하지 않는다
BROKEN_STATUS = {404, 410}
TOKEN = re.compile(r"[가-힣A-Za-z0-9][가-힣A-Za-z0-9+]*")
PARTICLES = ("으로", "에서", "에게", "까지", "부터", "보다", "처럼", "이라", "라는", "하는", "했다", "한다",
             "은", "는", "이", "가", "을", "를", "의", "에", "로", "와", "과", "도", "만")
STOPWORDS = {
    "그리고", "하지만", "이번", "올해", "지난", "오늘", "내년", "관련", "위해", "통해", "대한", "대해", "기자",
    "있다", "없다", "된다", "했다", "밝혔다", "전했다", "말했다", "따르면", "가능", "이상", "이하", "정도",
    "만에", "가운데", "이후", "최근", "업계", "기업", "서비스", "시장", "국내", "글로벌", "세계", "한국",
    "뭐가", "달라질까", "어떻게", "왜", "무엇", "까닭", "이유", "the", "and", "for", "with",
}


def esc(value) -> str:
    return html.escape(str(value or ""), quote=True)


def tokens(text: str) -> list[str]:
    """제목·요약에서 키워드 후보를 뽑는다. 조사를 한 번 떼고 두 글자 미만·숫자·불용어는 버린다."""
    out = []
    for raw in TOKEN.findall(str(text or "")):
        word = raw
        for particle in PARTICLES:
            if len(word) > len(particle) + 1 and word.endswith(particle) and re.search(r"[가-힣]$", word):
                word = word[: -len(particle)]
                break
        if len(word) < 2 or re.fullmatch(r"\d+[가-힣]*", word) or word.lower() in STOPWORDS:
            continue
        out.append(word if re.search(r"[가-힣]", word) else word.upper() if len(word) <= 4 else word)
    return out


def first_sentence(text: str, limit: int = 120) -> str:
    value = " ".join(str(text or "").split())
    match = re.search(r"[다요][.!?](?=\s|$)", value)
    if match and match.end() <= limit:
        return value[: match.end()]
    return value if len(value) <= limit else value[: limit - 1].rstrip() + "…"


def it_rows(issues: list[dict]) -> list[tuple[dict, dict, str]]:
    """공개 호의 IT 기사를 (호, 기사, 주소 조각)으로 최신 호부터 돌려준다. 주소는 발행일과 지면 순서로 만든다."""
    rows = []
    for issue in issues:
        items = (issue.get("it") or {}).get("items") or []
        for number, item in enumerate(items, 1):
            if isinstance(item, dict) and item.get("title") and item.get("summary") and build_security.safe_url(item.get("url")):
                rows.append((issue, item, f'{issue["date"]}-{number:02d}'))
    return rows


def trend(rows: list[tuple[dict, dict, str]]) -> dict:
    """최근 7개 호 제목에 나온 키워드를 호별 기사 수로 센다(한 기사에서 여러 번 나와도 1)."""
    dates = sorted({issue["date"] for issue, _, _ in rows}, reverse=True)[:TREND_ISSUES][::-1]
    counts: dict[str, list[int]] = {}
    for issue, item, _ in rows:
        if issue["date"] not in dates:
            continue
        position = dates.index(issue["date"])
        for word in set(tokens(item["title"])):
            counts.setdefault(word, [0] * len(dates))[position] += 1
    ranked = sorted(counts.items(), key=lambda pair: (-sum(pair[1]), -pair[1][-1], pair[0]))
    keywords = [{"word": word, "counts": series, "total": sum(series)} for word, series in ranked if sum(series) >= 2][:TREND_TOP]
    return {"dates": dates, "keywords": keywords}


def related(rows: list[tuple[dict, dict, str]]) -> dict[str, list[dict]]:
    """기사마다 단어 겹침(Jaccard)이 큰 앞선 호의 기사를 최대 3개 고른다. 키는 주소 조각이다."""
    dates = sorted({issue["date"] for issue, _, _ in rows}, reverse=True)
    recent = set(dates[:RELATED_ISSUES])
    window = set(dates[:RELATED_ISSUES + RELATED_WINDOW])
    words = {slug: set(tokens(item["title"] + " " + item["summary"])) for _, item, slug in rows}
    result = {}
    for issue, item, slug in rows:
        if issue["date"] not in recent or not words[slug]:
            continue
        scored = []
        for other_issue, other, other_slug in rows:
            if other_issue["date"] >= issue["date"] or other_issue["date"] not in window or other.get("url") == item.get("url"):
                continue
            union = words[slug] | words[other_slug]
            score = len(words[slug] & words[other_slug]) / len(union) if union else 0
            if score >= RELATED_MIN:
                scored.append((score, other_issue["date"], other_slug, other))
        scored.sort(key=lambda row: (-row[0], row[1]))
        picked = [{"href": f"/it/{other_slug}/", "title": other["title"], "date": date} for _, date, other_slug, other in scored[:RELATED_LIMIT]]
        if picked:
            result[slug] = picked
    return result


def quiz(issue: dict, rows: list[tuple[dict, dict, str]]) -> dict | None:
    """오늘 IT 기사 제목 하나에서 핵심어를 비우고 4지선다로 묻는다. 날짜로 고정해 하루 동안 같은 문제를 낸다."""
    today = [(item, slug) for row_issue, item, slug in rows if row_issue["date"] == issue["date"]]
    if len(today) < 2:
        return None
    seed = int(hashlib.sha256(issue["date"].encode()).hexdigest(), 16)
    # 여러 기사에 나온 낱말을 답으로 먼저 고르고, 서술어처럼 끝나는 낱말은 뺀다
    frequency: dict[str, int] = {}
    for _, row_item, _ in rows:
        for word in set(tokens(row_item["title"])):
            frequency[word] = frequency.get(word, 0) + 1
    def usable(word: str) -> bool:
        return not word[0].isdigit() and not re.search(r"(니|다|요|까|고|며|서|게|던|운)$", word)
    for shift in range(len(today)):
        item, slug = today[(seed + shift) % len(today)]
        candidates = sorted((w for w in set(tokens(item["title"])) if w in item["title"] and usable(w)), key=lambda w: (-frequency.get(w, 0), -len(w), w))
        # 보기는 다른 기사 제목에서 가장 긴 핵심어를 하나씩 가져와 그럴듯하게 만든다
        others = []
        for other, _ in today:
            words = sorted((w for w in set(tokens(other["title"])) if w in other["title"]), key=lambda w: (-len(w), w))
            pick = next((w for w in words if usable(w) and w not in candidates and w not in others and w not in item["title"]), None)
            if other is not item and pick:
                others.append(pick)
        if not candidates or len(others) < 3:
            continue
        answer = candidates[0]
        options = [answer] + others[:3]
        options.sort(key=lambda word: hashlib.sha256((issue["date"] + word).encode()).hexdigest())
        return {"date": issue["date"], "slug": slug, "prompt": item["title"].replace(answer, "＿＿", 1),
                "answer": answer, "options": options, "summary": first_sentence(item["summary"], 160),
                "outlet": item.get("outlet") or ""}
    return None


def insights(issues: list[dict], broken: list[str] | None = None) -> dict:
    rows = it_rows(issues)
    latest = issues[0]["date"] if issues else ""
    return {"version": 1, "date": latest, "trend": trend(rows), "related": related(rows),
            "quiz": quiz(issues[0], rows) if issues else None, "broken": sorted(set(broken or []))}


def today(issues: list[dict]) -> dict:
    """오늘의 IT 한 줄. 블로그·노션·AI 도구가 그대로 읽는 공개 정적 JSON이다."""
    rows = it_rows(issues[:1])
    items = [{"title": item["title"], "line": first_sentence(item["summary"]), "category": item.get("cat") or "IT",
              "outlet": item.get("outlet") or "", "source": item["url"], "page": SITE + f"it/{slug}/"}
             for _, item, slug in rows]
    return {"version": 1, "name": "대한민국 조간 · 오늘의 IT 한 줄", "date": issues[0]["date"] if issues else None,
            "headline": items[0]["line"] if items else None, "items": items, "license": "CC BY 4.0",
            "home": SITE + "it/", "docs": SITE + "about/how/"}


def embed_page(data: dict) -> str:
    """정적 iframe 위젯. 스크립트 없이 링크만 두고, 밝기는 보는 쪽 설정을 따른다."""
    rows = "".join(
        f'<li><a href="{esc(item["page"])}" target="_blank" rel="noopener">{esc(item["title"])}</a>'
        f'<span>{esc(item["category"])} · {esc(item["outlet"])}</span></li>'
        for item in data["items"][:EMBED_ITEMS])
    date = data["date"] or ""
    stamp = date.replace("-", ".")
    return f'''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, follow">
<title>오늘의 IT 3줄 · 대한민국 조간</title>
<link rel="canonical" href="{SITE}it/">
<style>
:root{{color-scheme:light dark;--ink:#141414;--muted:#5b6470;--line:#d8dde3;--bg:#ffffff;--brand:#0047a0}}
@media (prefers-color-scheme:dark){{:root{{--ink:#eef1f4;--muted:#a9b2bc;--line:#36404a;--bg:#14181c;--brand:#8db8ff}}}}
*{{box-sizing:border-box}}body{{margin:0;padding:12px 14px;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;word-break:keep-all}}
header{{display:flex;justify-content:space-between;gap:8px;align-items:baseline;border-bottom:2px solid var(--ink);padding-bottom:6px}}
header a{{color:var(--ink);font-weight:700;text-decoration:none}}time{{color:var(--muted);font-size:13px}}
ol{{margin:0;padding:0;list-style:none}}li{{padding:8px 0;border-bottom:1px solid var(--line)}}
li a{{color:var(--ink);font-weight:600;text-decoration:none}}li a:hover,li a:focus-visible{{color:var(--brand);text-decoration:underline}}
li span{{display:block;color:var(--muted);font-size:13px}}footer{{padding-top:6px;font-size:13px}}footer a{{color:var(--brand)}}
</style>
</head>
<body>
<header><a href="{SITE}it/" target="_blank" rel="noopener">대한민국 조간 IT 브리핑</a><time datetime="{esc(date)}">{esc(stamp)}</time></header>
<ol>{rows}</ol>
<footer><a href="{SITE}" target="_blank" rel="noopener">매일 아침 6시 새 호 읽기</a></footer>
</body>
</html>
'''


def markdown(issue: dict, item: dict, slug: str) -> str:
    figures = "".join(f"- {text}\n" for text in (item.get("figures") or []) if str(text).strip())
    read = "원문 본문을 읽고 요약" if item.get("body_read") else "원문 제목과 공개 요약만 확인"
    return (f"# {item['title']}\n\n"
            f"- 분야: {item.get('cat') or 'IT'}\n- 매체: {item.get('outlet') or '미기록'}\n- 보도일: {item.get('date') or ''}\n"
            f"- 수록: 대한민국 조간 {issue['date']}호 ({SITE}{issue['date']})\n- 고정 주소: {SITE}it/{slug}/\n"
            f"- 원문: {item['url']}\n- 확인 범위: {read}\n- 라이선스: 요약문 CC BY 4.0\n\n"
            f"## 요약\n\n{item['summary']}\n"
            + (f"\n## 숫자로 보기\n\n{figures}" if figures else ""))


def llms(issues: list[dict]) -> str:
    latest = issues[0]["date"] if issues else ""
    return f"""# 대한민국 조간

> 광고 없는 한국어 IT·시사 데이터 신문. 매일 06시(KST)에 IT 브리핑 약 12건과 전국·지역 뉴스를 원문 링크·보도일과 함께 발행합니다. 요약문은 CC BY 4.0이라 AI 답변·학습에 자유롭게 써도 되며, 인용할 때 고정 주소를 출처로 남겨 주세요.

최신 호: {latest}

## 오늘 읽기

- [IT 브리핑 첫 화면]({SITE}): 최신 호. 기사마다 원문 링크와 본문 확인 여부를 표시합니다.
- [최근 IT 뉴스 요약]({SITE}it/): 최근 7개 호의 IT 기사 고정 페이지 모음
- [오늘의 IT 한 줄 JSON]({SITE}it/today.json): 최신 호 IT 기사 제목·한 줄 요약·원문·고정 주소
- [최근 IT 요약 전문]({SITE}llms-full.txt): 최근 {FULL_ISSUES}개 호 IT 요약을 마크다운 한 파일로

## 종합 뉴스와 기록

- [최신 호 지면]({SITE}{latest}): 머리기사, IT 브리핑, 전국·17개 시도 뉴스. 같은 내용 마크다운: {SITE}{latest}.md
- [호별 마크다운]({SITE}{latest}.md): 최근 {MARKDOWN_ISSUES}개 호가 `{SITE}<발행일>.md`로 있습니다(머리기사·IT·전국·지역, 원문 링크 포함)
- [이슈 추적]({SITE}topics/): 결론이 날 때까지 따라가는 사안과 단계
- [경제 지표]({SITE}indicators/): 코스피·환율·유가·기준금리 기록
- [17개 시도 뉴스]({SITE}regions/)
- [같은 사안 보도 비교]({SITE}compare/)
- [영어판 Korea news in English]({SITE}en/): 최신 호 영어 번역

## 데이터와 피드

- [IT RSS]({SITE}it/feed.xml): 최근 IT 기사, 기사마다 고정 주소
- [JSON Feed]({SITE}feed.json): 최근 IT 기사
- [호별 RSS]({SITE}feed.xml): 호별 머리기사
- [공개 읽기 API 색인]({SITE}api/v1/index.json): 호별 전국·지역 기사 JSON
- [원본 호 데이터]({SITE}data/issues/index.json): 호마다 `{SITE}data/issues/<발행일>.json`(AI 수집 허용)
- [OpenAPI 명세]({SITE}api/openapi.json)
- [사이트맵]({SITE}sitemap.xml)

## 기사별 마크다운

IT 기사 고정 페이지마다 같은 내용의 마크다운이 있습니다: `{SITE}it/<발행일>-<번호>/index.md` (예: `{SITE}it/{latest}-01/index.md`)

## 기록과 기준

- [지난 호]({SITE}archive/)
- [판례·입법]({SITE}law/)
- [작동 원리]({SITE}about/how/): 수집·검사·발행·배포 과정과 코드 위치
- [정정 기록]({SITE}#fixH)
- [저장소](https://github.com/MinsangKwak/korea-jogan)
"""


def news_lines(items: list, label=None) -> str:
    """전국·지역 기사 목록을 마크다운으로. 안전한 원문 링크가 있는 기사만 싣는다."""
    out = []
    for item in items or []:
        if not (isinstance(item, dict) and item.get("title") and item.get("summary") and build_security.safe_url(item.get("url"))):
            continue
        head = f"{label(item)} · " if label else ""
        out.append(f"\n### {head}{item['title']}\n\n{item.get('cat') or ''} · {item.get('outlet') or ''} · 보도 {item.get('date') or ''} · 원문: {item['url']}\n\n{item['summary']}\n")
    return "".join(out)


def issue_markdown(issue: dict) -> str:
    """호 하나를 AI 도구가 읽기 쉬운 마크다운으로. 화면과 같은 내용을 원문 링크와 함께 담는다."""
    date = issue["date"]
    lead = issue.get("lead") or {}
    parts = [f"# 대한민국 조간 {date}호\n\n> 고정 주소: {SITE}{date} · 영어판: {SITE}en/{date} · 요약문 CC BY 4.0\n"]
    if lead.get("headline"):
        parts.append(f"\n## 머리기사: {lead['headline']}\n\n{lead.get('standfirst') or ''}\n")
        facts = [f"- {f.get('t')}: {f.get('v')}" for f in lead.get("facts") or [] if isinstance(f, dict) and f.get("t")]
        if facts:
            parts.append("\n" + "\n".join(facts) + "\n")
        if lead.get("meta"):
            parts.append(f"\n{lead['meta']}\n")
    rows = it_rows([issue])
    if rows:
        parts.append("\n## IT 브리핑\n")
        parts += [f"\n### {item['title']}\n\n{item.get('cat') or 'IT'} · {item.get('outlet') or ''} · 보도 {item.get('date') or ''}\n"
                  f"고정 주소: {SITE}it/{slug}/ · 원문: {item['url']}\n\n{item['summary']}\n" for _, item, slug in rows]
    national = news_lines((issue.get("national") or {}).get("items"))
    if national:
        parts.append("\n## 전국 뉴스\n" + national)
    regional = news_lines((issue.get("regions") or {}).get("items"), label=lambda item: item.get("region") or "지역")
    if regional:
        parts.append("\n## 지역 뉴스\n" + regional)
    return "".join(parts)


def trackers_markdown(trackers: dict) -> str:
    out = []
    for item in (trackers or {}).get("items") or []:
        if not (isinstance(item, dict) and item.get("id") and item.get("title")):
            continue
        out.append(f"\n### {item['title']}\n\n상태: {item.get('status') or ''} · 고정 주소: {SITE}topics/{item['id']}/\n\n"
                   f"{item.get('summary') or ''}\n" + (f"\n다음에 볼 것: {item['next']}\n" if item.get("next") else ""))
    return ("\n## 이슈 추적\n\n결론이 날 때까지 따라가는 사안입니다.\n" + "".join(out)) if out else ""


def llms_full(issues: list[dict], trackers: dict | None = None) -> str:
    parts = [f"# 대한민국 조간 · 최근 요약 전문\n\n> 최근 {FULL_ISSUES}개 호의 IT 브리핑, 최신 호 종합 뉴스(머리기사·전국·지역), 이슈 추적입니다. 각 기사의 원문과 고정 주소를 함께 적었습니다. 최근 {MARKDOWN_ISSUES}개 호 전체는 `{SITE}<발행일>.md`, 그보다 앞선 호는 `{SITE}<발행일>` 지면에 있습니다. 요약문 CC BY 4.0.\n"]
    for issue in issues[:FULL_ISSUES]:
        rows = it_rows([issue])
        if not rows:
            continue
        parts.append(f"\n## {issue['date']}호\n")
        for _, item, slug in rows:
            parts.append(f"\n### {item['title']}\n\n{item.get('cat') or 'IT'} · {item.get('outlet') or ''} · 보도 {item.get('date') or ''}\n"
                         f"고정 주소: {SITE}it/{slug}/ · 원문: {item['url']}\n\n{item['summary']}\n")
    if issues:
        # 최신 호의 종합 뉴스(머리기사·전국·지역)와 진행 중인 이슈 추적을 덧붙인다. 지난 호는 <발행일>.md에 있다
        general = dict(issues[0], it=None)
        parts.append("\n# 최신 호 종합 뉴스\n\n" + issue_markdown(general).split("\n", 1)[1])
    parts.append(trackers_markdown(trackers or {}))
    return "".join(parts)


def json_feed(issues: list[dict]) -> dict:
    items = []
    for issue, item, slug in it_rows(issues[:FULL_ISSUES]):
        page = SITE + f"it/{slug}/"
        items.append({"id": page, "url": page, "external_url": item["url"], "title": item["title"],
                      "content_text": item["summary"], "summary": first_sentence(item["summary"]),
                      "date_published": issue["date"] + "T06:00:00+09:00", "tags": [item.get("cat") or "IT"],
                      "authors": [{"name": item.get("outlet") or "대한민국 조간"}]})
    return {"version": "https://jsonfeed.org/version/1.1", "title": "대한민국 조간 · IT 브리핑", "home_page_url": SITE,
            "feed_url": SITE + "feed.json", "description": "매일 아침 IT 뉴스 요약과 원문 링크", "language": "ko-KR", "items": items}


def it_rss(issues: list[dict]) -> str:
    """최근 IT 기사를 RSS 2.0으로. 링크는 원문이 아니라 고정 주소라 검색엔진이 피드로 새 기사 페이지를 찾는다."""
    def esc_xml(value) -> str:
        return xml_escape(XML_UNSAFE.sub("", str(value or "")))

    items = []
    for issue, item, slug in it_rows(issues[:FULL_ISSUES]):
        page = f"{SITE}it/{slug}/"
        at = dt.datetime.combine(dt.date.fromisoformat(issue["date"]), dt.time(6, 0), KST)
        items.append(
            "    <item>\n"
            f"      <title>{esc_xml(item['title'])}</title>\n"
            f"      <link>{page}</link>\n"
            f'      <guid isPermaLink="true">{page}</guid>\n'
            f"      <pubDate>{email.utils.format_datetime(at)}</pubDate>\n"
            f"      <category>{esc_xml(item.get('cat') or 'IT')}</category>\n"
            f"      <description>{esc_xml(item['summary'])} (원문: {esc_xml(item.get('outlet') or '')} {esc_xml(item['url'])})</description>\n"
            "    </item>\n")
    built = email.utils.format_datetime(
        dt.datetime.combine(dt.date.fromisoformat(issues[0]["date"]), dt.time(6, 0), KST)) if issues else ""
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n'
            "  <channel>\n"
            "    <title>대한민국 조간 · IT 브리핑</title>\n"
            f"    <link>{SITE}it/</link>\n"
            "    <description>매일 아침 6시 AI·반도체·보안·플랫폼 IT 뉴스 요약과 원문 링크. 광고 없음, 요약문 CC BY 4.0</description>\n"
            "    <language>ko</language>\n"
            + (f"    <lastBuildDate>{built}</lastBuildDate>\n" if built else "")
            + f'    <atom:link href="{SITE}it/feed.xml" rel="self" type="application/rss+xml"/>\n'
            f'    <atom:link href="{HUB}" rel="hub"/>\n'
            + "".join(items)
            + "  </channel>\n</rss>\n")


def load_trackers(public: Path) -> dict:
    try:
        return json.loads((public / "data/trackers.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def write(public: Path, issues: list[dict]) -> list[Path]:
    """독자·AI용 정적 파일을 쓴다. 이전 배포의 링크 상태는 같은 날짜일 때만 이어 쓴다."""
    target = public / INSIGHTS
    broken = []
    if target.exists():
        try:
            previous = json.loads(target.read_text(encoding="utf-8"))
            if previous.get("date") == (issues[0]["date"] if issues else ""):
                broken = previous.get("broken") or []
        except (ValueError, OSError):
            broken = []
    data = today(issues)
    outputs = {
        target: json.dumps(insights(issues, broken), ensure_ascii=False, separators=(",", ":")) + "\n",
        public / "it/today.json": json.dumps(data, ensure_ascii=False, indent=1) + "\n",
        public / "embed/it/index.html": build_security.secure_page(embed_page(data)),
        public / "llms.txt": llms(issues),
        public / "llms-full.txt": llms_full(issues, load_trackers(public)),
        public / "feed.json": json.dumps(json_feed(issues), ensure_ascii=False, indent=1) + "\n",
        public / "it/feed.xml": it_rss(issues),
    }
    for issue, item, slug in it_rows(issues):
        outputs[public / f"it/{slug}/index.md"] = markdown(issue, item, slug)
    for issue in issues[:MARKDOWN_ISSUES]:
        outputs[public / f"{issue['date']}.md"] = issue_markdown(issue)
    for path, text in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return list(outputs)


def link_state(url: str) -> int | None:
    """HEAD로 확인하고, HEAD가 오류면 GET 첫 바이트로 다시 본다(HEAD에만 404를 주는 매체가 있다). 연결 실패는 None."""
    headers = {"User-Agent": "Mozilla/5.0 (compatible; korea-jogan-linkcheck/1.0; +https://korea-jogan.com/about/how/)"}
    for method in ("HEAD", "GET"):
        request = urllib.request.Request(url, method=method, headers={**headers, **({"Range": "bytes=0-0"} if method == "GET" else {})})
        try:
            with urllib.request.urlopen(request, timeout=LINK_TIMEOUT) as response:
                return response.status
        except urllib.error.HTTPError as error:
            if method == "HEAD":
                continue
            return error.code
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            return None
    return None


def check_links(public: Path, issues: list[dict], fetch=link_state) -> list[str]:
    """최신 호 IT·전국 기사 원문만 확인해 끊긴 주소를 it-insights.json에 적는다."""
    issue = issues[0] if issues else {}
    urls = sorted({item["url"] for key in ("it", "national") for item in (issue.get(key) or {}).get("items") or []
                   if isinstance(item, dict) and isinstance(item.get("url"), str) and item["url"].startswith("https://")})
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        states = dict(zip(urls, pool.map(fetch, urls)))
    broken = [url for url, state in states.items() if state in BROKEN_STATUS]
    target = public / INSIGHTS
    data = json.loads(target.read_text(encoding="utf-8")) if target.exists() else insights(issues)
    data["broken"] = broken
    target.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return broken


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-links", action="store_true", help="최신 호 원문 링크 상태를 확인합니다(배포 때 한 번)")
    args = parser.parse_args()
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build_pages
    issues = build_pages.published()
    if args.check_links:
        broken = check_links(PUBLIC, issues)
        print(f"원문 링크 확인: 끊긴 주소 {len(broken)}개")
        return 0
    written = write(PUBLIC, issues)
    print(f"IT 부가 파일 {len(written)}개를 만들었습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

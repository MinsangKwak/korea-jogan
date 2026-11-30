"""검색엔진이 읽을 수 있게 호마다 정적 페이지를 만든다. 배포 워크플로가 올리기 직전에 돌린다.

사용: python backend-python/pipeline/build/build_pages.py
- 첫 화면(frontend-vanilla-js/index.html): 최신 호 요약을 본문에 미리 넣고 NewsArticle 구조화 데이터를 더한다.
- 호별 페이지(frontend-vanilla-js/YYYY-MM-DD.html → 주소 /YYYY-MM-DD): 그 호의 제목·설명·대표 주소·요약을 넣는다.

화면은 JavaScript가 JSON을 읽어 그리므로, 이 요약은 JavaScript를 실행하지 않는 검색 로봇과
불러오기에 실패한 경우를 위한 것이다. 화면이 그려지면 지운다(index.html의 seoDigest).
승인 전 초안(draft)은 만들지 않는다. 여러 번 돌려도 결과가 같다.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import quote, urlencode

from build_security import secure_page
import build_change_strip
import build_politics
import build_case_edition
import build_discovery
import build_weather
import build_it_extras
import site_header
import reader_panel

ROOT = Path(__file__).resolve().parents[3]
PUBLIC = ROOT / "frontend-vanilla-js"
ISSUES = PUBLIC / "data" / "issues"
SITE = "https://korea-jogan.com/"
OG_IMAGE = "assets/images/og-first-light.png"
OG_IMAGE_ALT = "대한민국 조간 · 신문 지면 뒤로 떠오르는 해"
ICON_VERSION = "first-light-20261104"
DIGEST = re.compile(r"<!-- kj:digest -->.*?<!-- /kj:digest -->", re.S)
LDJSON = re.compile(r'<script type="application/ld\+json">\n(.*?)\n</script>', re.S)
DISCOVERY = re.compile(r"<!-- kj:discovery -->.*?<!-- /kj:discovery -->", re.S)
LEAD_H1 = re.compile(r'(<h1 id="leadH">).*?(</h1>)', re.S)
# 요약에 넣을 목록 길이. 검색 로봇이 읽기에 충분하고 페이지가 지나치게 길지 않게
NEWS_MAX = 12
REGION_MAX = 17
DESC_MAX = 150


def esc(s) -> str:
    return html.escape(str(s or ""), quote=True)


def clip(s: str, n: int = DESC_MAX) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def long_date(date: str) -> str:
    y, m, d = (int(x) for x in date.split("-"))
    return f"{y}년 {m}월 {d}일"


def published_at(issue: dict) -> str:
    review = issue.get("review") or {}
    return review.get("at") or f"{issue['date']}T06:00+09:00"


# 첫 화면에 늘 싣는 검색어. 사람들이 실제로 치는 꼴(오늘 ~, ~ 요약)로 적는다
BASE_KEYWORDS = [
    "대한민국 조간", "IT 뉴스", "오늘 IT 뉴스 요약", "AI 뉴스", "오늘의 뉴스", "오늘 뉴스 요약", "아침 뉴스", "경제 뉴스 요약",
    "오늘 코스피", "코스피 종가", "원달러 환율", "오늘 환율", "기준금리", "국가채무", "국민연금",
    "수출입 동향", "지역 뉴스", "17개 시도 뉴스", "언론 보도 비교", "숫자 팩트체크",
    "오늘의 주요 뉴스", "조간 신문", "아침 신문", "모닝 브리핑", "뉴스 브리핑", "오늘 경제 지표",
    "국가부채", "나라빚", "시도별 뉴스",
    "오늘 뉴스", "오늘 주요 뉴스", "오늘 아침 뉴스", "오늘 경제 뉴스", "오늘의 경제 뉴스", "오늘 신문",
    "오늘의 조간", "오늘 헤드라인",
    # 광고·회원 없이 공식 숫자로 쓰는 신문이라는 점을 찾는 말
    "광고 없는 뉴스", "광고없는 뉴스", "데이터 기반 뉴스", "데이터 뉴스", "숫자로 보는 뉴스", "통계로 보는 뉴스",
    "팩트 기반 뉴스",
    # 매체 이름이나 주제어 없이 치는 말
    "오늘 우리나라 뉴스", "오늘 우리나라 요약", "오늘 한국 뉴스", "오늘 한국 뉴스 요약", "우리나라 뉴스 요약", "오늘 뉴스 정리",
    "오늘 무슨 일", "오늘의 이슈", "하루 뉴스 요약",
]
LEAD_TODAY = re.compile(r'(<p class="kj-lead__today" id="leadToday">).*?(</p>)', re.S)
WEEKDAYS = "월화수목금토일"
KEYWORD_MAX = 60
THEME_KEYWORDS = 5


def keywords(issue: dict) -> list[str]:
    """그 호의 검색어. 날짜 변형 → 숫자 → 분야·지역 → 언론 주제 순으로, 겹치는 말은 한 번만."""
    y, m, d = (int(x) for x in issue["date"].split("-"))
    day = WEEKDAYS[dt.date(y, m, d).weekday()]
    words = [
        "대한민국 조간", f"{long_date(issue['date'])} 뉴스", f"{m}월 {d}일 뉴스", f"{m}월 {d}일 {day}요일 뉴스",
        f"{m}월 {d}일 주요 뉴스", f"{m}월 {d}일 뉴스 요약", f"{m}월 {d}일 경제 뉴스", f"{m}월 {d}일 코스피",
        f"{m}월 {d}일 환율", "오늘의 경제 숫자",
    ]
    # 핵심 숫자는 '오늘 ○○'과 '○○ 종가'처럼 검색하는 꼴을 함께 둔다
    for n in issue.get("nums", []):
        name = (n.get("k") or "").strip()
        if name:
            words += [name, f"오늘 {name}"]
    cats = {item.get("cat") for item in (issue.get("national") or {}).get("items", []) if item.get("cat")}
    words += [f"{c} 뉴스" for c in sorted(cats)]
    regions = []
    for item in (issue.get("regions") or {}).get("items", []):
        if item.get("region") and item["region"] not in regions:
            regions.append(item["region"])
    words += [f"{r} 뉴스" for r in regions]
    # 언론 주제 키워드는 주제마다 앞의 몇 개만 둬 한 주제가 자리를 다 차지하지 않게 한다
    for t in issue.get("themes", []):
        words += t.get("keywords", [])[:THEME_KEYWORDS]
    seen, out = set(), []
    for w in words:
        w = " ".join(str(w or "").split())
        if w and w not in seen:
            seen.add(w)
            out.append(w)
    return out[:KEYWORD_MAX]


def sections(issue: dict) -> list[str]:
    """구조화 데이터의 articleSection. 그 호에 실제로 내용이 있는 섹션만 적는다."""
    has = [
        ("언론 보도 비교", issue.get("themes")), ("머리기사", issue.get("lead")),
        ("전국 뉴스", (issue.get("national") or {}).get("items")), ("지역 뉴스", (issue.get("regions") or {}).get("items")),
        ("경제 숫자", issue.get("nums")), ("산업·수출입", issue.get("trade") or issue.get("industries")),
        ("국가 재정", issue.get("fiscal") or issue.get("debt")),
    ]
    return [name for name, value in has if value]


def digest(issue: dict) -> str:
    """JavaScript 없이도 읽히는 그 호의 요약 HTML."""
    lead = issue.get("lead", {})
    # 소제목 앞에 '10월 26일'을 붙여 날짜로 찾는 검색어와 맞춘다
    _, m, d = (int(x) for x in issue["date"].split("-"))
    md = f"{m}월 {d}일"
    parts = [
        '<section class="kj-wrap kj-digest" id="seoDigest" aria-label="이 호 요약">',
        f'  <p class="kj-digest__date"><time datetime="{esc(issue["date"])}">{esc(long_date(issue["date"]))}</time> 대한민국 조간</p>',
        f"  <h2>{esc(lead.get('headline') or issue.get('headline'))}</h2>",
        f"  <p>{esc(lead.get('standfirst'))}</p>",
    ]
    facts = lead.get("facts", [])
    if facts:
        parts.append("  <ul>" + "".join(f"<li>{esc(f['t'])}: {esc(f['v'])}</li>" for f in facts) + "</ul>")
    briefs = issue.get("briefs", [])
    if briefs:
        parts.append(f"  <h3>{esc(md)} 오늘 꼭 볼 숫자</h3>")
        parts.append("  <ul>" + "".join(f"<li><b>{esc(b['k'])}</b> {esc(b['m'])}</li>" for b in briefs) + "</ul>")
    nums = issue.get("nums", [])
    if nums:
        parts.append(f"  <h3>{esc(md)} 코스피·환율·기준금리 핵심 숫자</h3>")
        parts.append("  <ul>" + "".join(f"<li>{esc(n['k'])} {esc(n['v'])} ({esc(n['d'])}) · {esc(n.get('ref'))}</li>" for n in nums) + "</ul>")
    themes = issue.get("themes", [])
    if themes:
        parts.append(f"  <h3>{esc(md)} 언론 보도 비교</h3>")
        rows = []
        for t in themes:
            summary = " ".join(t.get("summary", []))
            qs = " / ".join(d["q"] for d in t.get("diffs", []))
            rows.append(f"<li><b>{esc(t['title'])}</b> {esc(clip(summary, 200))}" + (f" 기준이 갈린 숫자: {esc(qs)}" if qs else "") + "</li>")
        parts.append("  <ul>" + "".join(rows) + "</ul>")
    news = (issue.get("national") or {}).get("items", [])
    if news:
        parts.append(f"  <h3>{esc(md)} 전국 주요 뉴스</h3>")
        parts.append("  <ul>" + "".join(
            f"<li>[{esc(n.get('cat'))}] {build_discovery.source_link(n['url'], n['title'], new_window=False)} · {esc(n.get('outlet'))} — {esc(n.get('summary'))}</li>"
            for n in news[:NEWS_MAX]) + "</ul>")
    regions = (issue.get("regions") or {}).get("items", [])
    if regions:
        parts.append(f"  <h3>{esc(md)} 17개 시도 지역 뉴스</h3>")
        # 시도마다 첫 기사 하나씩
        seen, rows = set(), []
        for r in regions:
            if r["region"] in seen:
                continue
            seen.add(r["region"])
            rows.append(f"<li>{esc(r['region'])}: {build_discovery.source_link(r['url'], r['title'], new_window=False)} · {esc(r.get('outlet'))}</li>")
        parts.append("  <ul>" + "".join(rows[:REGION_MAX]) + "</ul>")
    parts.append("</section>")
    return "<!-- kj:digest -->\n  " + "\n  ".join(parts) + "\n  <!-- /kj:digest -->"


def article_ld(issue: dict, url: str, desc: str) -> dict:
    lead = issue.get("lead", {})
    return {
        "@type": "NewsArticle",
        "@id": url + "#article",
        "url": url,
        "mainEntityOfPage": url,
        "headline": clip(lead.get("headline") or issue.get("headline"), 110),
        "description": desc,
        "datePublished": published_at(issue),
        "dateModified": published_at(issue),
        "inLanguage": "ko-KR",
        "image": [SITE + OG_IMAGE],
        "keywords": keywords(issue),
        "articleSection": sections(issue),
        "isAccessibleForFree": True,
        "author": {"@id": SITE + "#org"},
        "publisher": {"@id": SITE + "#org"},
    }


def set_attr(page: str, pattern: str, value: str) -> str:
    """태그 하나의 content·href 값을 바꾼다. 태그가 없으면 실패로 알린다."""
    rx = re.compile(pattern)
    if not rx.search(page):
        raise ValueError(f"index.html에서 찾지 못함: {pattern}")
    return rx.sub(lambda m: m.group(1) + esc(value) + m.group(2), page, count=1)


def with_article(page: str, issue: dict, url: str, desc: str) -> str:
    m = LDJSON.search(page)
    if not m:
        raise ValueError("index.html에서 구조화 데이터(ld+json)를 찾지 못함")
    data = json.loads(m.group(1))
    data["@graph"] = [g for g in data["@graph"] if g.get("@type") != "NewsArticle"] + [article_ld(issue, url, desc)]
    # 데이터 안의 '</script>'가 태그를 닫지 못하게 '<'를 유니코드 이스케이프로 바꾼다
    body = json.dumps(data, ensure_ascii=False, indent=2).replace("<", "\\u003c")
    block = '<script type="application/ld+json">\n' + body + "\n</script>"
    return page[: m.start()] + block + page[m.end():]


def month_day(date: str) -> str:
    day = dt.date.fromisoformat(date)
    return f"{day.month}월 {day.day}일"


def with_today_line(page: str, text: str) -> str:
    """머리기사 위의 한 줄. 화면 스크립트가 같은 문구로 다시 채운다."""
    if not LEAD_TODAY.search(page):
        raise ValueError("index.html에서 오늘 요약 문구(p#leadToday)를 찾지 못함")
    return LEAD_TODAY.sub(lambda m: m.group(1) + esc(text) + m.group(2), page, count=1)


def with_lead_heading(page: str, issue: dict | None) -> str:
    """머리기사 제목을 h1에 미리 넣는다. 화면 스크립트가 같은 제목으로 다시 채운다.

    JavaScript를 실행하지 않는 검색 로봇에게도 페이지의 h1이 비어 있지 않게 한다.
    """
    if not LEAD_H1.search(page):
        raise ValueError('index.html에서 머리기사 제목(h1#leadH)을 찾지 못함')
    headline = ((issue or {}).get("lead") or {}).get("headline") or (issue or {}).get("headline") or ""
    return LEAD_H1.sub(lambda m: m.group(1) + esc(headline) + m.group(2), page, count=1)


def it_items(issue: dict) -> list:
    return (issue.get("it") or {}).get("items") or [
        item for item in (issue.get("national") or {}).get("items", []) if item.get("cat") == "과학·IT"
    ]


def it_summary(issue: dict) -> str:
    items = it_items(issue)
    if not items:
        return '<p class="paper-width">이 호에는 IT 기사가 없습니다. <a href="#home">종합 뉴스 읽기</a></p>'
    # 기사별 고정 페이지가 있는 기사는 그 주소로 잇고, 원문은 옆에 따로 둔다
    pages = {id(item): slug for _, item, slug in build_discovery.it_rows([issue])}
    rows = []
    for item in items:
        slug = pages.get(id(item))
        if slug:
            source = build_discovery.source_link(item["url"], "원문", new_window=False)
            rows.append(f'<li><h3><a href="/it/{slug}/">{esc(item["title"])}</a></h3><small>{esc(item.get("cat"))} · {esc(item.get("outlet"))} · {source}</small><p>{esc(item.get("summary"))}</p></li>')
            continue
        link = build_discovery.source_link(item["url"], item["title"], new_window=False)
        rows.append(f'<li><h3>{link}</h3><small>{esc(item.get("cat"))} · {esc(item.get("outlet"))}</small><p>{esc(item.get("summary"))}</p></li>')
    return (f'<section class="paper-width it-summary" aria-label="IT 브리핑"><h2>IT 브리핑</h2>'
            f'<p>{esc(issue["date"])}호 · 기사 {len(rows)}건</p><ol>{"".join(rows)}</ol></section>')


def embed_data(page: str, issue: dict, index: dict) -> str:
    page = re.sub(r'<!-- it-summary -->.*?<!-- /it-summary -->',
                  lambda _: '<!-- it-summary -->' + it_summary(issue) + '<!-- /it-summary -->', page, count=1, flags=re.S)
    section_label = "IT 브리핑" if it_items(issue) else "종합 뉴스"
    page = re.sub(r'(<span id="paperSection">).*?(</span>)', lambda m: m[1] + section_label + m[2], page, count=1)
    limits = issue.get("limits") or []
    rows = "".join(f"<li>{esc(text)}</li>" for text in limits)
    page = re.sub(r'(<ul id="limits">).*?(</ul>)', lambda m: m[1] + rows + m[2], page, count=1, flags=re.S)
    page = re.sub(r'(<span id="footLimitCount">).*?(</span>)', lambda m: m[1] + f"{len(limits)}건" + m[2], page, count=1)
    page = re.sub(r'(<p class="kj-foot__edition" id="footEdition">).*?(</p>)',
                  lambda m: m[1] + esc(long_date(issue["date"])) + "호" + m[2], page, count=1)
    for element_id, data in (("issue-data", issue), ("issue-index", index)):
        body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
        pattern = re.compile(r'(<script type="application/json" id="' + element_id + r'">).*?(</script>)', re.S)
        page = pattern.sub(lambda match: match[1] + body + match[2], page, count=1)
    return page


def home_page(template: str, issue: dict, index: dict) -> str:
    lead = issue.get("lead") or {}
    desc = clip(lead.get("standfirst") or lead.get("headline") or issue.get("headline"))
    page = with_today_line(template, f"오늘의 한국 뉴스 요약 · {month_day(issue['date'])}")
    page = with_lead_heading(DIGEST.sub(lambda _: digest(issue), page, count=1), issue)
    merged = list(dict.fromkeys(BASE_KEYWORDS + keywords(issue)))[:KEYWORD_MAX]
    page = set_attr(page, r'(<meta name="keywords" content=")[^"]*(">)', ", ".join(merged))
    page = with_discovery_links(page, issue, index)
    page = with_reader_tools(page)
    return secure_page(embed_data(with_article(page, issue, SITE, desc), issue, index))


def edition_heading(issue: dict) -> tuple[str, str]:
    """호별 페이지의 제목과 설명. 첫 화면이 IT 브리핑이므로 IT 기사가 있으면 그 머리기사와 흐름을 쓴다."""
    date = issue["date"]
    items = it_items(issue)
    if items:
        flow = (issue.get("it") or {}).get("flow") or []
        title = f"{build_discovery.short_title(items[0]['title'])} 외 IT 뉴스 | {long_date(date)} 대한민국 조간"
        return title, clip(f"{long_date(date)} IT 뉴스 요약 {len(items)}건. " + (flow[0] if flow else items[0].get("summary", "")))
    headline = (issue.get("lead") or {}).get("headline") or issue.get("headline", "")
    return f"{headline} | {long_date(date)} 대한민국 조간", clip(f"{long_date(date)} 대한민국 조간. " + (issue.get("lead") or {}).get("standfirst", ""))


def issue_page(template: str, issue: dict, index: dict) -> str:
    date = issue["date"]
    url = SITE + date
    title, desc = edition_heading(issue)
    page = re.sub(r"<title>.*?</title>", lambda _: f"<title>{esc(title)}</title>", template, count=1)
    page = set_attr(page, r'(<meta name="description" content=")[^"]*(">)', desc)
    page = set_attr(page, r'(<meta name="keywords" content=")[^"]*(">)', ", ".join(keywords(issue)))
    page = set_attr(page, r'(<link rel="canonical" href=")[^"]*(">)', url)
    page = set_attr(page, r'(<meta property="og:type" content=")[^"]*(">)', "article")
    page = set_attr(page, r'(<meta property="og:title" content=")[^"]*(">)', title)
    page = set_attr(page, r'(<meta property="og:description" content=")[^"]*(">)', desc)
    page = set_attr(page, r'(<meta property="og:url" content=")[^"]*(">)', url)
    page = set_attr(page, r'(<meta name="twitter:title" content=")[^"]*(">)', title)
    page = set_attr(page, r'(<meta name="twitter:description" content=")[^"]*(">)', desc)
    # 화면 스크립트가 이 날짜의 호를 열게 하고, 기사 발행 시각을 알린다
    extra = f'<meta name="kj-date" content="{esc(date)}">\n<meta property="article:published_time" content="{esc(published_at(issue))}">\n'
    page = page.replace('<link rel="canonical"', extra + '<link rel="canonical"', 1)
    page = with_today_line(page, f"{month_day(date)} 한국 뉴스 요약")
    page = with_lead_heading(DIGEST.sub(lambda _: digest(issue), page, count=1), issue)
    page = with_discovery_links(page, issue, index)
    page = with_reader_tools(page)
    return secure_page(embed_data(with_article(page, issue, url, desc), issue, index))


def with_discovery_links(page: str, issue: dict, index: dict) -> str:
    dates = index["issues"]
    position = dates.index(issue["date"])
    links = ['<a href="/it/">최근 IT 브리핑</a>'] if build_discovery.it_rows([issue]) else []
    links += [('<a href="/politics/">질문으로 읽는 정치 뉴스</a>'),
             ('<a href="/topics/">이슈별 진행 상황</a>'),
             ('<a href="/indicators/">경제 지표와 지난 기록</a>'),
             ('<a href="/regions/">시도별 지역 뉴스</a>'),
             ('<a href="/compare/">매체마다 갈린 숫자</a>'),
             ('<a href="/archive/">날짜별 뉴스 모아보기</a>'),
             ('<a href="/law/">판례 자료실</a>'),
             ('<a href="/about/how/">작동 원리</a>')]
    if position + 1 < len(dates):
        date = dates[position + 1]
        links.append(f'<a href="/{esc(date)}" rel="prev">이전 호 · {esc(long_date(date))}</a>')
    if position > 0:
        date = dates[position - 1]
        links.append(f'<a href="/{esc(date)}" rel="next">다음 호 · {esc(long_date(date))}</a>')
    block = '<!-- kj:discovery -->\n<nav class="kj-wrap discovery-links" aria-label="주제와 지난 호">' + "".join(links) + '</nav>\n<!-- /kj:discovery -->'
    return DISCOVERY.sub(lambda _: block, page, count=1)


def with_reader_tools(page: str) -> str:
    pattern = r'<aside\b[^>]*data-reader-tools\b[^>]*>.*?</aside>'
    block = reader_panel.markup(SITE)
    if re.search(pattern, page, flags=re.S):
        return re.sub(pattern, lambda _: block, page, count=1, flags=re.S)
    anchor = '<div class="kj-wrap kj-loading" id="pageLoading"'
    if anchor not in page:
        raise ValueError('독자 안내를 넣을 위치가 없습니다')
    return page.replace(anchor, block + '\n\n' + anchor, 1)


def discovery_page(template: str, item: dict) -> str:
    path = item["path"].removesuffix("index.html")
    url = SITE + path
    panel = reader_panel.markup(SITE, contained=True)
    body = item["body"]
    if item.get("questionId"):
        query = urlencode({"subject": item["title"], "body": url}, quote_via=quote)
        copy_link = (
            '<div class="question-share"><label for="questionPermalink">이 질문의 고정 주소</label>'
            f'<div class="reader-tools__copy"><input id="questionPermalink" type="text" inputmode="url" value="{esc(url)}" readonly>'
            '<button class="kj-btn kj-btn--secondary" type="button" id="questionLinkCopy" hidden>질문 링크 복사</button></div>'
            '<p class="reader-tools__status" id="questionCopyStatus" role="status"></p></div>'
        )
        body = body.replace("</header>", copy_link + "</header>", 1)
        share = f'<nav class="discovery-links" aria-label="질문 공유와 구독"><a href="mailto:?{esc(query)}">이 질문 메일로 공유</a><a href="/feed.xml">매일 새 호 RSS</a></nav>'
        body = body.replace("</main>", share + panel + "</main>", 1)
    else:
        body = body.replace("</main>", panel + "\n</main>", 1)
    match = LDJSON.search(template)
    graph = json.loads(match.group(1))["@graph"] if match else []
    graph = [node for node in graph if node.get("@type") in ("WebSite", "NewsMediaOrganization")]
    crumbs = [{"@type": "ListItem", "position": 1, "name": "대한민국 조간", "item": SITE}]
    parent = path.split("/")[0]
    labels = {"politics": "정치 질문", "topics": "이슈 추적", "indicators": "경제 지표", "archive": "지난 호", "regions": "지역 뉴스", "compare": "보도 비교", "it": "IT 브리핑", "about": "작동 원리"}
    if len(path.strip("/").split("/")) > 1 and parent != "about":
        crumbs.append({"@type": "ListItem", "position": 2, "name": labels[parent], "item": SITE + parent + "/"})
    crumbs.append({"@type": "ListItem", "position": len(crumbs) + 1, "name": item["title"].removesuffix(" | 대한민국 조간"), "item": url})
    graph += [{"@type": "BreadcrumbList", "@id": url + "#breadcrumb", "itemListElement": crumbs},
              {"@type": "CollectionPage" if item["kind"] in ("archive", "politics", "topics", "indicators", "regions", "compare", "it") else "WebPage",
               "@id": url + "#page", "url": url, "name": item["title"], "description": item["description"],
               "inLanguage": "ko-KR", "dateModified": item["modified"], "isAccessibleForFree": True,
               "isPartOf": {"@id": SITE + "#website"}, "breadcrumb": {"@id": url + "#breadcrumb"},
               "publisher": {"@id": SITE + "#org"}}]
    article = item.get("article")
    if article:
        # 요약 기사임을 밝히고 원문(isBasedOn)과 보도일을 남겨 AI 답변이 출처를 함께 인용하게 한다
        graph.append({"@type": "NewsArticle", "@id": url + "#article", "headline": article["headline"][:110],
                      "description": item["description"], "articleBody": article["summary"], "articleSection": article["section"],
                      "datePublished": article["datePublished"], "dateModified": article["issueDate"], "inLanguage": "ko-KR",
                      "url": url, "mainEntityOfPage": {"@id": url + "#page"}, "isBasedOn": article["isBasedOn"],
                      "citation": {"@type": "NewsArticle", "url": article["isBasedOn"], "publisher": {"@type": "Organization", "name": article["outlet"]}},
                      "isAccessibleForFree": True, "license": "https://creativecommons.org/licenses/by/4.0/",
                      "author": {"@id": SITE + "#org"}, "publisher": {"@id": SITE + "#org"},
                      "image": SITE + OG_IMAGE})
    data = json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, indent=2).replace("<", "\\u003c")
    ga = re.search(r'<meta name="jg-ga4" content="([^"]*)">', template)
    goat = re.search(r'<meta name="jg-goatcounter" content="([^"]*)">', template)
    verification = "\n".join(re.findall(r'<meta name="(?:google-site-verification|naver-site-verification|msvalidate\.01)" content="[^"]*">', template))
    alternate = f'<link rel="alternate" type="text/markdown" href="{esc(url + item["markdown"])}">' if item.get("markdown") else ""
    theme = next((script for script in re.findall(r'<script>.*?</script>', template, re.S) if "jogan-theme" in script), "")
    title, desc = esc(item["title"]), esc(item["description"])
    recall_assets = ""
    if item.get("questionId") == "reversal-and-remand":
        recall_assets = '<link rel="stylesheet" href="/src/components/question-recall/recall.css">\n<script src="/src/components/question-recall/recall.js" defer></script>'
    section = {"politics": "national", "regions": "national", "compare": "national"}.get(parent, parent)
    page = f'''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta name="kj-generated" content="discovery">
<meta name="kj-page-kind" content="{esc(item['kind'])}">
<meta name="kj-updated" content="{esc(item['modified'][:10])}">
<meta name="jg-ga4" content="{esc(ga[1] if ga else '')}">
<meta name="jg-goatcounter" content="{esc(goat[1] if goat else '')}">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#f8fafb">
<link rel="canonical" href="{esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="대한민국 조간">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{esc(url)}">
<meta property="og:image" content="{SITE}{OG_IMAGE}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:image:alt" content="{esc(OG_IMAGE_ALT)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{desc}">
<meta name="twitter:image" content="{SITE}{OG_IMAGE}">
<meta name="twitter:image:alt" content="{esc(OG_IMAGE_ALT)}">
<link rel="icon" href="/assets/images/favicon.svg?v={ICON_VERSION}" type="image/svg+xml">
<link rel="icon" href="/favicon.ico?v={ICON_VERSION}" sizes="any">
<link rel="apple-touch-icon" href="/assets/images/apple-touch-icon.png?v={ICON_VERSION}">
<link rel="alternate" type="application/rss+xml" title="대한민국 조간" href="/feed.xml">
<link rel="alternate" type="application/feed+json" title="대한민국 조간 IT 브리핑" href="/feed.json">
{alternate}
{verification}
{theme}
<link rel="stylesheet" href="/src/styles/korean-fallback.css">
<link rel="stylesheet" href="/src/styles/tokens.css">
<link rel="stylesheet" href="/src/styles/kj.css">
<link rel="stylesheet" href="/src/components/header/header.css">
<link rel="stylesheet" href="/src/styles/discovery.css">
<link rel="stylesheet" href="/src/components/reader/reader.css">
{recall_assets}
<link rel="stylesheet" href="/src/styles/press.css">
<link rel="stylesheet" href="/src/styles/paper.css">
<script type="application/ld+json">
{data}
</script>
<script src="/src/core/theme.js" defer></script>
<script src="/src/core/metrics.js" defer></script>
<script src="/src/core/discovery.js" defer></script>
<script src="/src/core/paper-tools.js" defer></script>
<script type="module" src="/src/core/reader.js"></script>
</head>
<body class="discovery-page">
<a class="skip" href="#main">본문으로 건너뛰기</a>
{site_header.markup(section, label=labels[parent], subscribe_here=True)}
{body}
<footer class="discovery-footer"><p><a href="/">대한민국 조간</a> · 출처와 기준일을 함께 읽습니다.</p><nav aria-label="운영 안내"><a href="/#limitsH">수집 방법과 한계</a><a href="/#fixH">정정 기록</a><a href="/feed.xml">RSS 구독</a><a href="https://github.com/MinsangKwak/korea-jogan/issues/new?template=correction.yml" rel="noopener">오류 신고</a><a href="/about/how/">작동 원리</a><a href="/llms.txt">AI 도구 안내</a></nav><p>코드 MIT · 글 CC BY 4.0 · <a href="https://github.com/MinsangKwak/korea-jogan">GitHub 저장소</a></p></footer>
</body>
</html>
'''
    return secure_page(page)


def published() -> list[dict]:
    index = json.loads((ISSUES / "index.json").read_text(encoding="utf-8"))
    out = []
    for date in index["issues"]:
        issue = json.loads((ISSUES / f"{date}.json").read_text(encoding="utf-8"))
        if issue.get("status") != "draft":
            out.append(issue)
    return sorted(out, key=lambda x: x["date"], reverse=True)


def published_index(issues: list[dict]) -> dict:
    """화면에 싣는 발행 목록. 아직 공개하지 않은 초안을 가리키지 않게 공개된 호만 담는다.

    index.json에는 오늘 초안이 먼저 올라오므로, 그대로 실으면 화면이 공개 전 초안을 내려받는다.
    배포 검사가 초안을 막지만, 생성한 페이지 자체도 초안을 가리키지 않도록 여기서 한 번 더 거른다.
    """
    dates = [i["date"] for i in issues]
    return {"latest": dates[0], "issues": dates}


def write_static_spec(source: Path, target: Path) -> None:
    """운영 지면은 정적 파일만 제공하므로 Python 서버 전용(x-runtime: server) 경로를 뺀 명세를 싣는다."""
    spec = json.loads(source.read_text(encoding="utf-8"))
    spec["paths"] = {path: methods for path, methods in spec["paths"].items()
                     if not any(op.get("x-runtime") == "server" for op in methods.values())}
    used = {tag for methods in spec["paths"].values() for op in methods.values() for tag in op.get("tags", [])}
    spec["tags"] = [tag for tag in spec.get("tags", []) if tag["name"] in used]
    target.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build() -> list[Path]:
    api_source = ROOT / "backend-python/public/api"
    api_output = PUBLIC / "api"
    shutil.copytree(api_source / "docs", api_output / "docs", dirs_exist_ok=True)
    write_static_spec(api_source / "openapi.json", api_output / "openapi.json")
    home = PUBLIC / "index.html"
    # 이미 한 번 돌린 index.html이어도 요약·기사 정보만 바뀌므로 그대로 틀로 쓴다
    template = home.read_text(encoding="utf-8")
    template = site_header.apply(template, edition=True)
    issues = published()
    weather = {}
    for issue in issues:
        report = build_weather.editorial_weather(issue)
        if report:
            weather[issue["date"]] = report
    (PUBLIC / "data" / "edition-weather.json").write_text(json.dumps(weather, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    trackers_file = PUBLIC / "data" / "trackers.json"
    trackers = json.loads(trackers_file.read_text(encoding="utf-8")) if trackers_file.exists() else {"items": []}
    questions = build_politics.load(PUBLIC)
    extra = build_politics.pages(issues, trackers, questions)
    public_ids = {item.get("questionId") for item in extra}
    questions = [q for q in questions if q["id"] in public_ids]
    expected = {PUBLIC / item["path"] for item in extra}
    for folder in build_discovery.FOLDERS:
        for stale in (PUBLIC / folder).rglob("*.html"):
            if stale not in expected and '<meta name="kj-generated" content="discovery">' in stale.read_text(encoding="utf-8"):
                stale.unlink()
    dates = {issue["date"] for issue in issues}
    pairs = build_case_edition.published_pairs(PUBLIC, dates)
    for stale in PUBLIC.glob("20??-??-??.html"):
        if stale.stem not in dates and '<meta name="kj-date"' in stale.read_text(encoding="utf-8"):
            stale.unlink()
    written = []
    for law_page in (PUBLIC / "law").rglob("index.html"):
        law_page.write_text(secure_page(site_header.apply(law_page.read_text(encoding="utf-8"), "law", label="입법 캘린더" if law_page.parent.name == "calendar" else "판례·입법"), law=True), encoding="utf-8")
    if not issues:
        template = build_weather.with_spread(template, "", None)
        template = build_politics.with_front(template, {}, [], "")
        template = build_change_strip.inject_change_strip(template, trackers, "", current=False)
        template = build_case_edition.with_edition(template, "", pairs)
        template = DIGEST.sub("<!-- kj:digest -->\n<!-- /kj:digest -->", template, count=1)
        template = DISCOVERY.sub("<!-- kj:discovery -->\n<!-- /kj:discovery -->", template, count=1)
        template = re.sub(r"<!-- it-summary -->.*?<!-- /it-summary -->", "<!-- it-summary --><!-- /it-summary -->", template, flags=re.S)
        template = with_lead_heading(template, None)
        template = with_today_line(template, "오늘의 한국 뉴스 요약")
        data = json.loads(LDJSON.search(template).group(1))
        data["@graph"] = [node for node in data["@graph"] if node.get("@type") != "NewsArticle"]
        template = LDJSON.sub(lambda _: '<script type="application/ld+json">\n' + json.dumps(data, ensure_ascii=False, indent=2).replace("<", "\\u003c") + '\n</script>', template, count=1)
        for element_id in ("issue-data", "issue-index"):
            template = re.sub(r'(<script type="application/json" id="' + element_id + r'">).*?(</script>)', r'\g<1>null\2', template, count=1, flags=re.S)
        home.write_text(secure_page(template), encoding="utf-8")
        return written
    index = published_index(issues)
    for issue in issues:
        out = PUBLIC / f"{issue['date']}.html"
        edition = build_case_edition.with_edition(template, issue["date"], pairs)
        edition = build_politics.with_front(edition, issue, questions, issue["date"], dated=True)
        edition = build_change_strip.inject_change_strip(edition, trackers, issue["date"], current=False)
        edition = build_weather.with_spread(edition, issue["date"], weather.get(issue["date"]))
        out.write_text(issue_page(edition, issue, index), encoding="utf-8")
        written.append(out)
    edition = build_case_edition.with_edition(template, index["latest"], pairs)
    edition = build_politics.with_front(edition, issues[0], questions, build_politics.today())
    edition = build_change_strip.inject_change_strip(edition, trackers, index["latest"], current=True)
    edition = build_weather.with_spread(edition, index["latest"], weather.get(index["latest"]))
    home.write_text(home_page(edition, issues[0], index), encoding="utf-8")
    written.append(home)
    for item in extra:
        out = PUBLIC / item["path"]
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(discovery_page(template, item), encoding="utf-8")
        written.append(out)
    # AI 수집·위젯·독자 기능이 읽는 정적 파일(llms.txt, feed.json, it/today.json, 기사별 .md 등)
    build_it_extras.write(PUBLIC, issues)
    admin = PUBLIC / "admin" / "index.html"
    if admin.exists():
        admin.write_text(secure_page(site_header.apply(admin.read_text(encoding="utf-8")), admin=True), encoding="utf-8")
    return written


def main() -> int:
    written = build()
    print(f"검색용 정적 페이지 {len(written)}개를 만들었습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

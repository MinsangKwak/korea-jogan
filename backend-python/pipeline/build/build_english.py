"""영어 지면(/en/, /en/YYYY-MM-DD)을 한국어 지면에서 만든다. build_pages.py가 부른다.

- 기사 영어는 호마다 따로 둔 번역본 data/issues/en/YYYY-MM-DD.json에서 온다(유료 번역 API를 부르지 않는다).
  일일 초안을 쓰는 예약 작업이 한국어 호와 함께 쓰고, 없으면 영어 화면 문구에 한국어 기사를 그대로 보인다.
- 화면 문구는 src/core/i18n-en.json 사전으로 바꾼다. 같은 사전을 화면 번역(lang.js)도 쓴다.
- /en/은 늘 만든다. 호별 영어 페이지는 번역본이 있는 호만 만든다.
- 한국어·영어 짝 페이지에는 hreflang을 서로 단다.

번역본 뼈대 만들기: python backend-python/pipeline/build/build_english.py --skeleton 2026-12-10
(한국어 원문을 각 칸에 넣은 JSON을 표준 출력으로 낸다. 칸마다 영어로 바꿔 data/issues/en/에 저장한다)
"""
from __future__ import annotations

import copy
import datetime as dt
import html
import json
import re
import sys
from pathlib import Path

from build_it_extras import esc
import build_front
import outlets
from build_security import secure_page
import build_discovery

ROOT = Path(__file__).resolve().parents[3]
PUBLIC = ROOT / "frontend-vanilla-js"
SITE = "https://korea-jogan.com/"
BRAND = "Korea Jogan"
HANGUL = re.compile(r"[가-힣]")
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
# 스크립트·스타일·주석은 건드리지 않고 나머지 글자 덩어리만 사전으로 바꾼다
PROTECTED = re.compile(r"<script\b.*?</script\s*>|<style\b.*?</style\s*>|<!--.*?-->", re.S | re.I)
TEXT_NODE = re.compile(r">([^<>]+)<")
ATTR = re.compile(r'\b(aria-label|placeholder|title|alt)="([^"]*)"')
RELATIVE = re.compile(r'\b(href|src)="(?!/|#|\?|[a-z][a-z0-9+.-]*:)([^"]+)"')
TEXT_FIELDS = ("title", "summary")


EN_IMAGE = "https://korea-jogan.com/assets/images/og/en.jpg"
EN_IMAGE_ALT = "Korea Jogan · Daily news from Korea, with sources"

def dictionary(public: Path = PUBLIC) -> tuple[dict, list]:
    data = json.loads((public / "src/core/i18n-en.json").read_text(encoding="utf-8"))
    return data["text"], [(re.compile(rx), to) for rx, to in data.get("patterns", [])]


def lookup(text: str, words: dict, patterns: list) -> str | None:
    if text in words:
        return words[text]
    for rx, to in patterns:
        m = rx.match(text)
        if m:
            return re.sub(r"\$(\d)", lambda g: words.get(m[int(g[1])], m[int(g[1])]), to)
    return None


def translate_markup(page: str, words: dict, patterns: list) -> str:
    """태그 사이 글자와 접근성 속성 값이 사전 항목과 통째로 같으면 영어로 바꾼다."""
    def text(m):
        raw = m[1]
        core = html.unescape(raw).strip()
        if not core or not HANGUL.search(core):
            return m[0]
        hit = lookup(core, words, patterns)
        if hit is None:
            return m[0]
        lead, tail = raw[: len(raw) - len(raw.lstrip())], raw[len(raw.rstrip()):]
        return ">" + lead + esc(hit) + tail + "<"

    def attr(m):
        value = html.unescape(m[2]).strip()
        hit = lookup(value, words, patterns) if HANGUL.search(value) else None
        return m[0] if hit is None else f'{m[1]}="{esc(hit)}"'

    out, last = [], 0
    for block in PROTECTED.finditer(page):
        chunk = page[last:block.start()]
        out.append(ATTR.sub(attr, TEXT_NODE.sub(text, chunk)))
        out.append(block[0])
        last = block.end()
    out.append(ATTR.sub(attr, TEXT_NODE.sub(text, page[last:])))
    return "".join(out)


def load(public: Path, date: str) -> dict | None:
    path = public / "data/issues/en" / f"{date}.json"
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return data if data.get("date") == date else None


def text(value) -> str | None:
    return value if isinstance(value, str) and value.strip() else None


def localize(issue: dict, en: dict | None) -> dict:
    """번역본 글을 한국어 호에 덧씌운다. front.js의 localize와 같은 규칙이다."""
    d = copy.deepcopy(issue)
    if not en:
        return d

    def put(target, source, keys):
        for key in keys:
            if isinstance(target, dict) and isinstance(source, dict) and text(source.get(key)):
                target[key] = source[key]

    def zip_rows(rows, source, keys):
        for i, row in enumerate(source or []):
            if rows and i < len(rows):
                put(rows[i], row, keys)

    if text(en.get("headline")):
        d["headline"] = en["headline"]
    d.setdefault("lead", {})
    put(d["lead"], en.get("lead"), ("kicker", "headline", "standfirst"))
    zip_rows(d["lead"].get("facts"), (en.get("lead") or {}).get("facts"), ("t", "v"))
    zip_rows(d.get("briefs"), en.get("briefs"), ("k", "m"))
    for key in ("it", "national"):
        flow = (en.get(key) or {}).get("flow")
        if d.get(key) and isinstance(flow, list) and flow:
            d[key]["flow"] = flow
    summary = (d.get("regions") or {}).get("summary")
    for name, value in ((en.get("regions") or {}).get("summary") or {}).items():
        if summary and name in summary and text(value):
            summary[name] = value
    by_url = en.get("articles") or {}
    for key in ("it", "national", "regions"):
        for item in (d.get(key) or {}).get("items") or []:
            t = by_url.get(item.get("url"))
            if t:
                put(item, t, TEXT_FIELDS)
                if isinstance(t.get("figures"), list) and t["figures"]:
                    item["figures"] = t["figures"]
    zip_rows(d.get("nums"), en.get("nums"), ("k", "v", "d"))
    zip_rows(d.get("agenda"), en.get("agenda"), ("t", "cat"))
    for theme in d.get("themes") or []:
        if text((en.get("themes") or {}).get(theme.get("id"))):
            theme["title"] = en["themes"][theme["id"]]
    if text(en.get("notes")):
        d["notes"] = en["notes"]
    if isinstance(en.get("limits"), list) and en["limits"]:
        d["limits"] = en["limits"]
    return d


def long_date(date: str) -> str:
    day = dt.date.fromisoformat(date)
    return f"{DAYS[day.weekday()]}, {MONTHS[day.month - 1]} {day.day}, {day.year}"


def clip(s, n=155) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def it_items(issue: dict) -> list:
    return (issue.get("it") or {}).get("items") or [
        item for item in (issue.get("national") or {}).get("items", []) if item.get("cat") == "과학·IT"]


def heading(issue: dict, translated: bool, home: bool) -> tuple[str, str]:
    date = issue["date"]
    items = it_items(issue)
    lead = issue.get("lead") or {}
    if not translated:
        title = f"Korea news today in English · {long_date(date)} | {BRAND}"
        return title, f"{long_date(date)} edition of {BRAND}, a daily ad-free briefing of South Korean IT and general news with sources."
    first = re.sub(r"^\[[^\]]*\]\s*", "", build_discovery.short_title(items[0]["title"])) if items else (lead.get("headline") or issue.get("headline"))
    title = (f"Korea IT news today: {first} | {BRAND}" if home
             else f"{first} and more · Korea news, {long_date(date)} | {BRAND}")
    flow = (issue.get("it") or {}).get("flow") or []
    return clip(title, 120), clip(f"South Korea news in English for {long_date(date)}. " + (flow[0] if flow else lead.get("standfirst") or ""))


def set_meta(page: str, pattern: str, value: str) -> str:
    rx = re.compile(pattern)
    if not rx.search(page):
        raise ValueError(f"영어 지면 틀에서 찾지 못함: {pattern}")
    return rx.sub(lambda m: m.group(1) + esc(value) + m.group(2), page, count=1)


def alternates(ko_url: str, en_url: str) -> str:
    return (f'<link rel="alternate" hreflang="ko" href="{esc(ko_url)}">\n'
            f'<link rel="alternate" hreflang="en" href="{esc(en_url)}">\n'
            f'<link rel="alternate" hreflang="x-default" href="{esc(ko_url)}">\n')


def strip_alternates(page: str) -> str:
    """이미 한 번 빌드한 index.html을 틀로 쓸 때 첫 화면의 짝 주소가 호별 페이지로 옮겨 가지 않게 뺀다."""
    return re.sub(r'<link rel="alternate" hreflang="[^"]*" href="[^"]*">\n', "", page)


def with_alternates(page: str, ko_url: str, en_url: str) -> str:
    """canonical 바로 뒤에 짝 주소를 단다. 머리 스크립트가 이 링크를 읽어 고른 언어로 옮긴다."""
    page = strip_alternates(page)
    m = re.search(r'<link rel="canonical" href="[^"]*">\n', page)
    if not m:
        raise ValueError("canonical이 없어 hreflang을 달 수 없음")
    return page[: m.end()] + alternates(ko_url, en_url) + page[m.end():]


def lang_switch(page: str, ko_href: str, en_href: str) -> str:
    """머리 막대 세그먼트를 실제 짝 주소로 잇고 EN을 현재 언어로 표시한다."""
    page = page.replace('href="?lang=ko" rel="nofollow" hreflang="ko" lang="ko" aria-current="true" data-lang="ko"',
                        f'href="{esc(ko_href)}" hreflang="ko" lang="ko" data-lang="ko"')
    return page.replace('href="?lang=en" rel="nofollow" hreflang="en" lang="en" data-lang="en"',
                        f'href="{esc(en_href)}" hreflang="en" lang="en" aria-current="true" data-lang="en"')


def link_english(page: str, en_href: str) -> str:
    """영어 짝이 있는 한국어 지면의 EN 링크를 실제 영어 주소로 잇는다. 검색 로봇이 ?lang= 주소 대신 /en/을 따라간다."""
    return page.replace('href="?lang=en" rel="nofollow" hreflang="en"', f'href="{esc(en_href)}" hreflang="en"')


def english_ld(page: str, issue: dict, url: str, title: str, desc: str, translated: bool) -> str:
    m = re.search(r'<script type="application/ld\+json">\n(.*?)\n</script>', page, re.S)
    data = json.loads(m.group(1))
    graph = []
    for node in data["@graph"]:
        if node.get("@type") == "WebSite":
            node = {**node, "@id": SITE + "en/#website", "url": SITE + "en/", "name": BRAND, "inLanguage": "en",
                    "description": "Daily ad-free English briefing of South Korean IT and general news, with sources."}
        elif node.get("@type") == "NewsArticle":
            if not translated:
                continue
            lead = issue.get("lead") or {}
            node = {**node, "@id": url + "#article", "url": url, "mainEntityOfPage": url, "inLanguage": "en",
                    "headline": clip(lead.get("headline") or issue.get("headline"), 110), "description": desc,
                    "keywords": ["Korea news", "Korea IT news", "South Korea news in English"], "articleSection": ["IT Briefing", "General News", "Regions"]}
        graph.append(node)
    body = json.dumps({**data, "@graph": graph}, ensure_ascii=False, indent=2).replace("<", "\\u003c")
    return page[: m.start()] + '<script type="application/ld+json">\n' + body + "\n</script>" + page[m.end():]


def discovery(issue_date: str, ko_href: str, dates: list[str], available: set[str]) -> str:
    links = [f'<a href="{esc(ko_href)}" hreflang="ko">한국어판 (Korean edition)</a>',
             '<a href="/archive/">Past issues</a>', '<a href="/topics/">Issue tracker</a>',
             '<a href="/indicators/">Economic indicators</a>', '<a href="/law/">Case Library</a>',
             '<a href="/about/how/">How it works</a>']
    english = [d for d in dates if d in available]
    if issue_date in english:
        i = english.index(issue_date)
        if i + 1 < len(english):
            links.append(f'<a href="/en/{english[i + 1]}" rel="prev">Previous issue · {esc(long_date(english[i + 1]))}</a>')
        if i > 0:
            links.append(f'<a href="/en/{english[i - 1]}" rel="next">Next issue · {esc(long_date(english[i - 1]))}</a>')
    return ('<!-- kj:discovery -->\n<nav class="kms-footer__links" aria-label="Topics and past issues">' + "".join(links)
            + '</nav>\n<!-- /kj:discovery -->')


def page(ko_page: str, issue: dict, en: dict | None, *, home: bool, dates: list[str], available: set[str],
         words: dict, patterns: list, options: dict | None = None) -> str:
    """한국어로 만든 지면을 영어 지면으로 옮긴다."""
    date = issue["date"]
    url = SITE + ("en/" if home else f"en/{date}")
    ko_url = SITE if home else SITE + date
    ko_href = "/?lang=ko" if home else f"/{date}?lang=ko"
    translated = en is not None
    merged = localize(issue, en)
    title, desc = heading(merged, translated, home)
    p = ko_page.replace('<html lang="ko"', '<html lang="en"', 1)
    p = re.sub(r"<title>.*?</title>", lambda _: f"<title>{esc(title)}</title>", p, count=1)
    for name, value in (("description", desc), ("twitter:title", title), ("twitter:description", desc)):
        p = set_meta(p, r'(<meta name="' + re.escape(name) + r'" content=")[^"]*(">)', value)
    p = set_meta(p, r'(<meta name="keywords" content=")[^"]*(">)',
                 "Korea news, South Korea news in English, Korea IT news, Korean tech news, Korea morning briefing, Korea news today")
    # 영어 지면은 영어 공유 그림을 쓴다
    for pattern in (r'<meta property="og:image" content="', r'<meta name="twitter:image" content="'):
        p = re.sub(f'({pattern})[^"]*(">)', lambda m: m[1] + EN_IMAGE + m[2], p, count=1)
    for pattern in (r'<meta property="og:image:alt" content="', r'<meta name="twitter:image:alt" content="'):
        p = re.sub(f'({pattern})[^"]*(">)', lambda m: m[1] + EN_IMAGE_ALT + m[2], p, count=1)
    for prop, value in (("og:title", title), ("og:description", desc), ("og:url", url), ("og:locale", "en_US"), ("og:site_name", BRAND)):
        p = set_meta(p, r'(<meta property="' + re.escape(prop) + r'" content=")[^"]*(">)', value)
    p = p.replace('<meta property="og:locale" content="en_US">', '<meta property="og:locale" content="en_US">\n<meta property="og:locale:alternate" content="ko_KR">', 1)
    p = set_meta(p, r'(<link rel="canonical" href=")[^"]*(">)', url)
    p = with_alternates(p, ko_url, SITE + ("en/" if home else f"en/{date}"))
    p = re.sub(r'(<meta name="(?:application-name|author)" content=")[^"]*(">)', lambda m: m[1] + BRAND + m[2], p)
    p = re.sub(r'(<meta name="apple-mobile-web-app-title" content=")[^"]*(">)', lambda m: m[1] + "Jogan" + m[2], p)
    for alt in re.findall(r'<meta (?:property|name)="(?:og|twitter):image:alt" content="([^"]*)">', p):
        p = p.replace(f'content="{alt}"', f'content="{esc(words.get(html.unescape(alt), "Korea Jogan"))}"')
    p = p.replace('title="대한민국 조간" href="feed.xml"', 'title="Korea Jogan (Korean)" href="feed.xml"')
    p = p.replace('title="대한민국 조간 IT 브리핑" href="/it/feed.xml"', 'title="Korea Jogan IT briefing (Korean)" href="/it/feed.xml"')
    p = p.replace("연결이 지연되고 있습니다. 새로 고침하거나 아래 요약을 읽어 주세요.", "The connection is slow. Refresh, or read the summary below.")
    p = english_ld(p, merged, url, title, desc, translated)
    p = build_front.apply(p, merged, lang="en", words=words, original=issue, **(options or {}))
    p = re.sub(r"<!-- kj:discovery -->.*?<!-- /kj:discovery -->", lambda _: discovery(date, ko_href, dates, available), p, count=1, flags=re.S)
    p = re.sub(r'(<span id="footEdition">).*?(</span>)', lambda m: m[1] + f"{BRAND} · {esc(long_date(date))} issue" + m[2], p, count=1)
    limits = merged.get("limits") or []
    p = re.sub(r'<ul id="limits">.*?</ul>', lambda _: ('<ul id="limits">' if translated and en.get("limits") else '<ul id="limits" lang="ko">')
               + "".join(f"<li>{esc(x)}</li>" for x in limits) + "</ul>", p, count=1, flags=re.S)
    p = re.sub(r'(<span id="footLimitCount">).*?(</span>)', lambda m: m[1] + f"({len(limits)})" + m[2], p, count=1)
    p = outlets.apply(p, "en")
    p = re.sub(r'<p class="ft-meta ft-photo">사진은.*?</p>',
               lambda _: ('<p class="ft-meta ft-photo">Card photos are loaded straight from each outlet\'s own lead image; copyright stays with the outlet. '
                          'Summaries are machine-assisted condensations of Korean reporting translated into English, so please check the original before relying on them. '
                          'Send corrections via <a href="https://github.com/MinsangKwak/korea-jogan/issues">GitHub issues</a>.</p>'), p, count=1, flags=re.S)
    p = p.replace('<a class="hd-brand" href="/">', '<a class="hd-brand" href="/en/">', 1).replace("logo-ko-", "logo-en-")
    p = lang_switch(p, ko_href, "/en/" if home else f"/en/{date}")
    # 하위 폴더(/en/)에서도 자원을 찾게 상대 주소를 사이트 기준 주소로 바꾼다
    p = RELATIVE.sub(lambda m: f'{m[1]}="/{m[2]}"', p)
    if en is not None:
        body = json.dumps(en, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
        p = p.replace('<script type="application/json" id="issue-data">', f'<script type="application/json" id="issue-en">{body}</script>\n<script type="application/json" id="issue-data">', 1)
    p = translate_markup(p, words, patterns)
    return secure_page(p)


def write(public: Path, issues: list[dict], index: dict, built: dict[str, str], options=lambda issue: {}) -> list[Path]:
    """built: 날짜(첫 화면은 'home') → 이미 만든 한국어 지면 HTML. 만든 영어 파일 목록을 돌려준다."""
    if not issues:
        return []
    words, patterns = dictionary(public)
    folder = public / "en"
    folder.mkdir(exist_ok=True)
    english = {i["date"]: load(public, i["date"]) for i in issues}
    available = {d for d, en in english.items() if en}
    dates = index["issues"]
    for stale in folder.glob("20??-??-??.html"):
        if stale.stem not in available:
            stale.unlink()
    written = []
    latest = issues[0]
    out = folder / "index.html"
    out.write_text(page(built["home"], latest, english[latest["date"]], home=True, dates=dates, available=available, words=words, patterns=patterns, options=options(latest)), encoding="utf-8")
    written.append(out)
    for issue in issues:
        if issue["date"] not in available:
            continue
        out = folder / f"{issue['date']}.html"
        out.write_text(page(built[issue["date"]], issue, english[issue["date"]], home=False, dates=dates, available=available, words=words, patterns=patterns, options=options(issue)), encoding="utf-8")
        written.append(out)
    return written


def available_dates(public: Path, issues: list[dict]) -> set[str]:
    return {i["date"] for i in issues if load(public, i["date"])}


def skeleton(issue: dict) -> dict:
    """번역할 칸만 모은 뼈대. 값은 한국어 원문이고, 번역하는 사람이 영어로 바꾼다."""
    lead = issue.get("lead") or {}
    items = [i for key in ("it", "national", "regions") for i in ((issue.get(key) or {}).get("items") or [])]
    return {
        "date": issue["date"],
        "headline": issue.get("headline", ""),
        "lead": {"kicker": lead.get("kicker", ""), "headline": lead.get("headline", ""), "standfirst": lead.get("standfirst", ""),
                 "facts": [{"t": f.get("t", ""), "v": f.get("v", "")} for f in lead.get("facts") or []]},
        "briefs": [{"k": b.get("k", ""), "m": b.get("m", "")} for b in issue.get("briefs") or []],
        "it": {"flow": (issue.get("it") or {}).get("flow") or []},
        "national": {"flow": (issue.get("national") or {}).get("flow") or []},
        "regions": {"summary": (issue.get("regions") or {}).get("summary") or {}},
        "articles": {i["url"]: {"title": i.get("title", ""), "summary": i.get("summary", ""), **({"figures": i["figures"]} if i.get("figures") else {})} for i in items},
        "nums": [{"k": n.get("k", ""), "d": n.get("d", "")} for n in issue.get("nums") or []],
        "agenda": [{"t": a.get("t", "")} for a in issue.get("agenda") or []],
        "themes": {t["id"]: t.get("title", "") for t in issue.get("themes") or []},
        "notes": issue.get("notes", ""),
    }


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "--skeleton":
        issue = json.loads((PUBLIC / "data/issues" / f"{argv[1]}.json").read_text(encoding="utf-8"))
        print(json.dumps(skeleton(issue), ensure_ascii=False, indent=1))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

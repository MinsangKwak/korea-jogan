"""첫 화면과 호별 지면의 본문을 발행 때 HTML로 굽는다.

화면 스크립트(front.js)는 거르기·펼치기·기사 창·찾기만 맡는다. 본문을 브라우저에서 다시 그리지 않는다.
data-n 번호는 front.js와 같은 순서(IT → 종합 → 지역)이고 머리기사는 -1이다.
"""
from __future__ import annotations

import datetime as dt
import functools
import hashlib
import html
import io
import json
from pathlib import Path
import re
import tempfile

from build_it_extras import esc
from build_security import safe_url
import build_discovery

ROOT = Path(__file__).resolve().parents[3]
PUBLIC = ROOT / "frontend-vanilla-js"
MARK = re.compile(r"<!-- kj:front -->.*?<!-- /kj:front -->", re.S)
THUMB = "/assets/images/thumb/{}.webp"
MONTHS = "January February March April May June July August September October November December".split()
DAYS = "Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split()
# 분야 → 삽화. 앞에서부터 처음 맞는 낱말을 쓴다
ART = (
    ("반도체", "chip"), ("AI", "ai"), ("보안", "security"), ("통신", "telecom"), ("플랫폼", "telecom"),
    ("개발", "chip"), ("과학", "ai"), ("날씨", "regions"), ("지역", "regions"), ("사건", "judgment"),
    ("법", "justice"), ("정치", "assembly"), ("국회", "assembly"), ("경제", "economy"), ("물가", "economy"),
    ("생활", "economy"), ("국제", "world"), ("안보", "world"), ("외교", "world"), ("사회", "justice"),
)
MAIN_REGIONS = ("서울", "경기", "인천")
ALL_REGIONS = ("서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주")
NUM_KEYS = (("코스피",), ("코스닥",), ("원·달러", "환율"), ("기준금리",))
# 둘째 줄은 해외 증시·부동산·대출금리. 호에 없으면 줄을 만들지 않는다
WORLD_KEYS = (("S&P",), ("나스닥",), ("아파트 매매",), ("코픽스",))


def art_of(cat: str) -> str:
    return next((name for word, name in ART if word in str(cat or "")), "news")


def sentences(text: str) -> list[str]:
    return re.findall(r".+?[.!?][\"”’)]*(?:\s+|$)|.+$", " ".join(str(text or "").split())) or [""]


def load_images(public: Path = PUBLIC, date: str = "") -> dict:
    """data/images.json(원문 대표 사진 주소). 다른 호의 것이거나 없으면 빈 값이다."""
    try:
        data = json.loads((public / "data" / "images.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    images = data.get("images") if isinstance(data, dict) and data.get("date") == date else None
    return {u: s for u, s in (images or {}).items() if safe_url(s).startswith("https:")}


def load_calendar(public: Path = PUBLIC) -> dict:
    try:
        return json.loads((public / "law" / "data" / "law-calendar.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


class Front:
    def __init__(self, issue: dict, *, lang: str = "ko", trackers: dict | None = None, images: dict | None = None,
                 calendar: dict | None = None, past: list[dict] | None = None, words: dict | None = None,
                 latest: bool = True, original: dict | None = None):
        self.d, self.en, self.words = issue, lang == "en", words or {}
        self.trackers, self.images, self.calendar = trackers or {}, images or {}, calendar or {}
        self.past, self.latest = past or [], latest
        # 삽화와 지표 고르기는 번역 전 분야·이름으로 한다
        self.original = original or issue
        self.date = dt.date.fromisoformat(issue["date"])
        national = (issue.get("national") or {}).get("items") or []
        it = (issue.get("it") or {}).get("items") or [a for a in national if a.get("cat") == "과학·IT"]
        regions = (issue.get("regions") or {}).get("items") or []
        self.it = list(enumerate(it))
        self.national = list(enumerate(national, len(it)))
        self.regions = list(enumerate(regions, len(it) + len(national)))

    def L(self, ko: str, en: str) -> str:
        return en if self.en else ko

    def tr(self, value) -> str:
        return self.words.get(value, value) if self.en else str(value or "")

    def short(self, iso: str) -> str:
        try:
            day = dt.date.fromisoformat(str(iso)[:10])
        except ValueError:
            return ""
        return f"{MONTHS[day.month - 1][:3]} {day.day}" if self.en else f"{day.month}.{day.day}"

    def weekday(self, day: dt.date) -> str:
        return DAYS[day.weekday()] if self.en else "월화수목금토일"[day.weekday()] + "요일"

    def long(self, day: dt.date) -> str:
        if self.en:
            return f"{DAYS[day.weekday()]}, {MONTHS[day.month - 1]} {day.day}, {day.year}"
        return f"{day.year}년 {day.month}월 {day.day}일 {self.weekday(day)}"

    def img(self, url: str, cat: str, width: int, height: int, eager: bool = False, art: str = "", key: int | None = None) -> str:
        """원문 사진이 있으면 그 주소를, 없으면 분야 삽화를 둔다. 사진이 깨지면 front.js가 삽화로 한 번 바꾼다."""
        art = THUMB.format(art or art_of(cat))
        photo = self.images.get(url)
        load = ' fetchpriority="high"' if eager else ' loading="lazy"'
        source = (f'src="{esc(photo)}" data-fallback="{art}" referrerpolicy="no-referrer"' if photo else f'src="{art}"')
        mark = "" if key is None else f' data-pic="{key}"'
        return f'<img class="pic{" pic--art" if not photo else ""}"{mark} alt="" width="{width}" height="{height}" decoding="async"{load} {source}>'

    def open(self, n: int, text: str, cls: str = "open", url: str = "") -> str:
        # 원문 주소가 있으면 링크로 굽는다. 스크립트 없이도, 검색·AI 수집기도 원문에 닿고 front.js는 기사 창을 연다
        href = safe_url(url)
        if href:
            return f'<a class="{cls}" href="{esc(href)}" data-n="{n}" aria-haspopup="dialog" rel="noopener">{text}</a>'
        return f'<button type="button" class="{cls}" data-n="{n}" aria-haspopup="dialog">{text}</button>'

    def source(self, a: dict) -> str:
        return f'{esc(self.tr(a.get("outlet")))} · {esc(self.short(a.get("date")))}'

    def request(self, a: dict) -> str:
        """추적 요청 단추. 글자와 상태는 favorites.js가 칠하며, 원문 주소가 없으면 두지 않는다."""
        url = safe_url(a.get("url"))
        if not url:
            return ""
        return f'<button type="button" class="kms-fav kms-fav--text" data-fav-url="{esc(url)}" data-fav-title="{esc(a.get("title"))}"></button>'

    def card(self, tag: str, n: int, a: dict, label: str, cls: str, attrs: str) -> str:
        """사진·분야·제목·매체·추적 요청을 담는 기사 카드. 순번과 거르기에 상관없이 구조가 같다."""
        return (f'<{tag} class="{cls}" {attrs}>{self.img(a.get("url"), a.get("cat"), 380, 200, key=n)}<div class="card-body">'
                f'<b>{label}</b><h3 class="serif">{self.open(n, esc(a["title"]), url=a.get("url"))}</h3>'
                f'<div class="card-foot"><small>{self.source(a)}</small>{self.request(a)}</div></div></{tag}>')

    def cards(self, ident: str, items: list, more_label: str) -> str:
        rows = [self.card("li", n, a, esc(self.tr(a.get("cat"))), "card more" if i >= 6 else "card", f'data-cat="{esc(a.get("cat"))}"')
                for i, (n, a) in enumerate(items)]
        more = (f'<button type="button" class="expand" data-expand="{ident}" aria-expanded="false">{more_label} <span aria-hidden="true">＋</span></button>'
                if len(items) > 6 else "")
        return f'<ul class="grid" id="{ident}">{"".join(rows)}</ul>{more}'

    def title(self, ident: str, text: str, href: str = "", more: str = "") -> str:
        link = f'<a href="{href}">{more} <span aria-hidden="true">→</span></a>' if href else ""
        return f'<div class="sec-head"><h2 id="{ident}">{text}</h2>{link}</div>'

    def tabs(self, ident: str, items: list, label: str) -> str:
        cats = list(dict.fromkeys(a.get("cat") for _, a in items if a.get("cat")))
        if len(cats) < 2:
            return ""
        rows = [f'<button type="button" class="tab" aria-pressed="true" data-cat="">{self.L("전체", "All")} {len(items)}</button>']
        rows += [f'<button type="button" class="tab" aria-pressed="false" data-cat="{esc(c)}">{esc(self.tr(c))}</button>' for c in cats]
        return f'<div class="tabs" role="group" aria-label="{label}" data-tabs="{ident}">{"".join(rows)}</div>'

    def trackers_items(self) -> list[dict]:
        return build_discovery.valid_trackers(self.trackers) if self.trackers.get("items") else []

    def lead(self) -> str:
        d, lead = self.d, self.d.get("lead") or {}
        headline = lead.get("headline") or d.get("headline") or ""
        kicker = str((self.original.get("lead") or {}).get("kicker") or "")
        pool = [a for t in d.get("themes") or [] for a in t.get("articles") or []] + [a for _, a in self.it + self.national + self.regions]
        source = next((a for a in pool if lead.get("url") and a.get("url") == lead.get("url")), None)
        href = safe_url(source.get("url")) if source else ""
        stand = "".join(sentences(str(lead.get("standfirst") or "").split("\n")[0])[:2]).strip()
        actions = self.open(-1, f'{self.L("요약 읽기", "Read summary")} <span aria-hidden="true">→</span>', "btn")
        if href:
            actions += f'<a class="plain" data-source href="{esc(href)}" target="_blank" rel="noopener" aria-label="{self.L("원문 보기 (새 창)", "Original (new window)")}">{self.L("원문 보기", "Original")} <span aria-hidden="true">↗</span></a>'
        meta = ""
        if href:
            meta = (f'<p class="meta">{esc(self.tr(source.get("outlet")))} · {esc(self.short(source.get("date")))}{self.L(" 보도", "")}</p>')
        picks = []
        if self.regions:
            n, a = self.regions[0]
            picks.append((self.tr(a.get("region")), self.open(n, esc(a["title"]), url=a.get("url"))))
        if self.it:
            n, a = self.it[0]
            picks.append((self.L("IT 브리핑", "IT briefing"), self.open(n, esc(a["title"]), url=a.get("url"))))
        items = self.trackers_items()
        if items:
            t = items[0]
            picks.append((self.L("이슈 추적", "Issue tracker"),
                          f'<a href="/topics/{t["id"]}/">{esc(t.get("shortTitle") or t["title"])}</a><small>{esc(self.tr(t.get("status")))}</small>'))
        picked = "".join(f'<li><small>{esc(k)}</small>{v}</li>' for k, v in picks)
        count = len(self.it) + len(self.national) + len(self.regions)
        past = "" if self.latest else self.L(" · 지난 호", " · past issue")
        # 지난 호는 발행일 옆에 오늘 호로 가는 링크를 두고 머리기사를 오늘 것처럼 부르지 않는다
        home = self.L("/", "/en/")
        back = "" if self.latest else f' <a class="back-today" href="{home}">{self.L("오늘로 돌아가기", "Back to today")}</a>'
        kicker = self.L("오늘의 머리기사", "Top story") if self.latest else self.L("이 호의 머리기사", "Top story of this issue")
        return (f'<p class="dateline"><time datetime="{esc(d["date"])}">{esc(self.long(self.date))}{past}</time>{back}'
                f'<span id="leadToday">{self.L("오전 6시 자동 발행", "Published 6 a.m. KST")} · {self.L(f"기사 {count}건", f"{count} stories")}</span></p>'
                f'<section class="lead" id="front" aria-labelledby="leadH">'
                f'<div class="lead-text"><p class="kicker">{kicker}</p>'
                f'<h1 id="leadH">{esc(headline)}</h1><p class="stand">{esc(stand)}</p>{meta}<div class="actions">{actions}</div></div>'
                f'<figure class="lead-pic">{self.img(lead.get("url") or "", kicker, 640, 360, eager=True, art="court" if "법" in kicker else "", key=-1)}</figure>'
                f'<aside class="picks" aria-labelledby="picksH"><h2 id="picksH">{self.L("주요 소식", "More to read")}</h2><ol id="briefs">{picked}</ol></aside></section>')

    def numbers(self) -> str:
        nums = self.d.get("nums") or []
        ko_names = [str(n.get("k")) for n in self.original.get("nums") or []]

        def pick(groups) -> list:
            found = []
            for keys in groups:
                hit = next((n for n, name in zip(nums, ko_names) if n not in found and any(k in name for k in keys)), None)
                if hit:
                    found.append(hit)
            return found

        chosen = pick(NUM_KEYS) or nums[:4]
        if not chosen:
            return ""
        world = pick(WORLD_KEYS)
        second = f'<dl class="ticket-world">{self.cells(world)}</dl>' if world else ""
        return (f'<section class="ticket" id="numbers" aria-labelledby="numTitle"><div class="ticket-head"><h2 id="numTitle">{self.L("경제 지표", "Markets")}</h2>'
                f'<a href="/indicators/">{self.L("기록 보기", "History")} <span aria-hidden="true">→</span></a></div>'
                f'<div class="ticket-rows"><dl id="nums">{self.cells(chosen)}</dl>{second}</div></section>')

    def cells(self, nums: list) -> str:
        cells = []
        for n in nums:
            move = re.search(r"\(([+−-][\d.]+%p?)\)", str(n.get("d") or ""))
            arrow = {"up": "▲", "down": "▼"}.get(n.get("dir"), "") if move else ""
            base = self.short(((n.get("src") or {}).get("base")) or "")
            note = f'<small>{self.L(f"{base} 기준", f"as of {base}")}</small>' if base else ""
            mark = f' <em><span aria-hidden="true">{arrow}</span> {esc(move[1])}</em>' if move else ""
            cells.append(f'<div><dt>{esc(n["k"])}</dt><dd>{esc(n["v"])}{mark}{note}</dd></div>')
        return "".join(cells)

    def briefing(self) -> str:
        if not self.it:
            return ""
        rest = len(self.it) - 6
        return (f'<section class="sec" id="it" aria-labelledby="itTitle">{self.title("itTitle", self.L("IT 브리핑", "IT briefing"), "/it/", self.L("최근 7개 호", "Last 7 issues"))}'
                f'{self.tabs("itCards", self.it, self.L("IT 분야 거르기", "Filter IT topics"))}'
                f'{self.cards("itCards", self.it, self.L(f"나머지 {rest}건 펼치기", f"Show {rest} more"))}</section>')

    def general(self) -> str:
        if not self.national:
            return ""
        total = len(self.national)
        return (f'<section class="sec" id="general" aria-labelledby="natTitle">{self.title("natTitle", self.L("종합뉴스", "General news"), "/compare/", self.L("보도 비교", "Coverage compared"))}'
                f'{self.tabs("natCards", self.national, self.L("종합뉴스 분야 거르기", "Filter news topics"))}'
                f'{self.cards("natCards", self.national, self.L(f"종합뉴스 {total}건 모두 보기", f"Show all {total} stories"))}</section>')

    def issues(self) -> str:
        rows = []
        for item in self.trackers_items():
            latest = build_discovery.latest_step(item)
            brief = build_discovery.step_brief(latest) if latest else sentences(item.get("summary"))[0]
            korean = self.en and re.search("[가-힣]", brief)
            rows.append(f'<li><a href="/topics/{item["id"]}/"><span class="state">{esc(self.tr(item.get("status") or "추적 중"))}</span>'
                        f'<span class="what"><b>{esc(item.get("shortTitle") or item["title"])}</b>'
                        + ("" if korean else f'<span>{esc(brief)}</span>')
                        + (f'<small>{self.L("최근 기록", "Latest")} {esc(str(latest.get("d") or "").replace("-", "."))}</small>' if latest else "")
                        + f'</span><span class="count">{self.L("기록", "Records")} {len(build_discovery.tracker_steps(item))}{self.L("건", "")} · '
                          f'{self.L("기사", "Articles")} {len(build_discovery.tracker_links(item))}{self.L("건", "")} <span aria-hidden="true">→</span></span></a></li>')
        return (f'<section class="sec" id="issues" aria-labelledby="thTitle">{self.title("thTitle", self.L("이슈 추적", "Issue tracker"), "/topics/", self.L("진행 기록 보기", "Timelines"))}'
                f'<ul class="issues" id="themes">{"".join(rows)}</ul></section>')

    def region_block(self) -> str:
        if not self.regions:
            return ""
        names = list(dict.fromkeys(a["region"] for _, a in self.regions if a.get("region")))
        first = {name: next(n for n, a in self.regions if a.get("region") == name) for name in names}
        main = [name for name in MAIN_REGIONS if name in names]
        default = (main + [name for name in names if name not in main])[:3]
        rows = []
        for n, a in self.regions:
            name = a.get("region")
            shown = name in default and first[name] == n
            label = f'{esc(self.tr(name))} · {esc(self.tr(a.get("cat")))}' if a.get("cat") else esc(self.tr(name))
            rows.append(self.card("li", n, a, label, "region-card", f'data-region="{esc(name)}"{" data-default" if shown else " hidden"}'))
        tabs = f'<button type="button" class="tab" aria-pressed="true" data-region="">{self.L("전국", "All")}</button>'
        tabs += "".join(f'<button type="button" class="tab" aria-pressed="false" data-region="{esc(n)}">{esc(self.tr(n))}</button>' for n in main)
        options = "".join(f'<option value="{esc(n)}">{esc(self.tr(n))}{"" if n in names else self.L(" (기사 없음)", " (no stories)")}</option>'
                          for n in list(dict.fromkeys([*ALL_REGIONS, *names])))
        label = self.L("지역 선택", "Choose region")
        return (f'<section class="sec" id="regions" aria-labelledby="regTitle">{self.title("regTitle", self.L("지역 소식", "Regions"), "/regions/", self.L("17개 시도", "17 regions"))}'
                f'<div class="tabs" role="group" aria-label="{label}">{tabs}<select id="regSelect" aria-label="{label}"><option value="">{label}</option>{options}</select></div>'
                f'<p class="reg-sum" id="regLead" hidden></p><div class="reg-cols">'
                f'<details class="reg-map" id="regMap"><summary>{self.L("지도에서 고르기", "Pick on the map")}</summary><div></div></details>'
                f'<div><p class="reg-none" id="regNone" hidden>{self.L("선택한 지역의 오늘 기사가 없습니다.", "No stories from this region today.")} <button type="button" class="btn btn--line" data-region="">{self.L("전국 보기", "Show all")}</button></p>'
                f'<ul id="regTrack">{"".join(rows)}</ul></div></div></section>')

    def compare(self) -> str:
        themes = [t for t in self.d.get("themes") or [] if t.get("id") and t.get("title")]
        if not themes:
            return ""
        rows = []
        for i, t in enumerate(themes[:3]):
            href = f'/compare/{self.d["date"]}-{t["id"]}/'
            name = esc(build_discovery.short_title(t["title"], 90 if self.en else 46))
            if i:
                rows.append(f'<li class="line"><h3><a href="{href}">{name}</a></h3></li>')
            else:
                rows.append(f'<li class="row">{self.img("", "", 118, 115, art="compare")}<div><b>{self.L("같은 사건, 다른 기준", "One story, different measures")}</b>'
                            f'<h3><a href="{href}">{name}</a></h3><small>{self.short(self.d["date"])}{self.L("호", " issue")}</small></div></li>')
        return (f'<section class="sec" id="compare" aria-labelledby="cmpTitle">{self.title("cmpTitle", self.L("보도 비교", "Coverage compared"), "/compare/", self.L("전체 보기", "All"))}'
                f'<ul>{"".join(rows)}</ul></section>')

    def law(self) -> str:
        chips = "".join(f'<a href="/law/?q={q}">{q}</a>' for q in ("전세보증금 반환", "퇴직금", "상속포기"))
        return (f'<section class="sec" id="law" aria-labelledby="lawTitle">{self.title("lawTitle", self.L("판례 검색", "Case law"), "/law/", self.L("자료실", "Library"))}'
                f'<div class="well"><form action="/law/" method="get" role="search"><label for="lawHomeQ">{self.L("검색어 또는 사건번호", "Phrase or case number")}</label><div class="field"><input id="lawHomeQ" name="q" type="search" placeholder="{self.L("예: 전세보증금", "Korean phrase or case number")}">'
                f'<button class="btn" type="submit">{self.L("검색", "Search")}</button></div></form><p class="chips" lang="ko">{chips}</p></div>'
                f'<ul><li class="line"><h3><a href="/law/?issue=rental-deposit" lang="ko">보증금을 받기 전에 이사했다면?</a></h3></li>'
                f'<li class="line"><h3><a href="/law/?issue=retirement-pay" lang="ko">퇴직금은 어떤 돈을 기준으로 계산할까?</a></h3></li></ul></section>')

    def law_calendar(self) -> str:
        iso = self.d["date"]
        laws = self.calendar.get("laws") or []
        today = [(x, self.L("시행", "Effective") if x.get("effective") == iso else self.L("공포", "Promulgated")) for x in laws if iso in (x.get("effective"), x.get("promulgated"))]
        upcoming = sorted(x["effective"] for x in laws if str(x.get("effective") or "") > iso)
        asof = self.short(self.calendar.get("asOf"))
        if today:
            body = "<ul>" + "".join(f'<li lang="ko">{kind} · {esc(x["title"])}</li>' for x, kind in today[:3]) + "</ul>"
        elif iso > str(self.calendar.get("asOf") or ""):
            body = f'<p>{self.L(f"자료 기준일({asof}) 이후라 일정이 아직 담기지 않았을 수 있습니다.", f"After the data date ({asof}); entries may be missing.")}</p>'
        else:
            body = f'<p>{self.L("이 날짜의 수록 일정은 0건입니다.", "No entries for this date.")}</p>'
        rows = ""
        if upcoming:
            day = dt.date.fromisoformat(upcoming[0])
            count = upcoming.count(upcoming[0])
            rows += (f'<li class="line"><h3><a href="/law/calendar/?date={upcoming[0]}">{self.L(f"{day.month}월 {day.day}일 시행 일정 {count}건 보기", f"{count} laws take effect {MONTHS[day.month - 1]} {day.day}")}</a></h3></li>')
        for x in (self.d.get("agenda") or [])[:3]:
            text = sentences(re.split(r"(?<!\d)·|·(?!\d)", str(x.get("t") or ""))[0])[0].strip()
            rows += f'<li class="line agenda"><small>{esc(x.get("day"))} {esc(self.tr(x.get("dow")))} · {esc(self.tr(x.get("cat")))}</small><p>{esc(text)}</p></li>'
        return (f'<section class="sec" id="calendar" aria-labelledby="calTitle">{self.title("calTitle", self.L("입법 캘린더", "Legislative calendar"), f"/law/calendar/?date={iso}", self.L("이달 일정 보기", "This month"))}'
                f'<div class="well"><small>{self.L("선택한 날짜 · 법률 공포와 시행", "Selected date · promulgation and effect")}</small><h3>{self.date.month}{self.L("월 ", "/")}{self.date.day}{self.L("일", "")} {self.weekday(self.date)}</h3>{body}'
                f'<small>{self.L("자료 기준일", "Data as of")} {asof}</small></div><ul>{rows}</ul></section>')

    def archive(self) -> str:
        rows = []
        for issue in self.past[:3]:
            day = dt.date.fromisoformat(issue["date"])
            count = sum(len((issue.get(k) or {}).get("items") or []) for k in ("it", "national", "regions"))
            lead = (issue.get("lead") or {}).get("headline") or issue.get("headline") or ""
            name = self.L(build_discovery.short_title(lead, 46), f"{MONTHS[day.month - 1]} {day.day} edition")
            rows.append(f'<li><a href="/{issue["date"]}"><b>{self.short(issue["date"])} {self.weekday(day)}</b><span>{esc(name)}</span>'
                        f'<small>{self.L(f"{count}건", f"{count} stories")} <span aria-hidden="true">→</span></small></a></li>')
        if not rows:
            return ""
        return (f'<section class="sec" id="archive" aria-labelledby="arcTitle">{self.title("arcTitle", self.L("지난 호", "Past issues"), "/archive/", self.L("날짜별 전체 보기", "All by date"))}'
                f'<ul class="past">{"".join(rows)}</ul></section>')

    def html(self) -> str:
        return ("<!-- kj:front -->\n" + self.lead() + self.numbers() + self.briefing() + self.general() + self.issues()
                + f'{self.region_block()}{self.compare()}<div class="two">{self.law()}{self.law_calendar()}</div>'
                + self.archive() + "\n<!-- /kj:front -->")


# 화면 스크립트가 나중에 붙이는 한글. 빠지면 글자 하나 때문에 조각 글꼴 하나를 통째로 받는다
# 첫 화면과 조간은 본문이 고딕이라 명조는 제목류에만 쓴다
SERIF_TEXT = re.compile(r'<(h1|h2)\b[^>]*>(.*?)</\1>|<h3 class="serif">(.*?)</h3>|<p class="ft-slogan">(.*?)</p>', re.S)
SCRIPT_TEXT = ("src/home/front.js", "src/core/favorites.js", "src/core/site.js", "src/core/reader.js", "src/core/discovery.js")
HANGUL = re.compile(r"[가-힣]")
# 앞선 빌드가 첫 화면에 붙인 글꼴 선언. 다시 만들 때 틀에서 걷어 낸다
FONT_RULE = re.compile(r'(?:<link rel="preload" href="/assets/fonts/serif-page-[^"]+" as="font" type="font/woff2" crossorigin>\n)?<style>@font-face\{font-family:"Jogan Serif Page"[^\n]*</style>\n')


# 글꼴 파일 이름에 내용 해시가 있어 이름이 같으면 같은 글꼴이다
@functools.lru_cache(maxsize=None)
def font_source(name: str, folder: Path) -> bytes:
    """조각 글꼴(serif.css) 하나를 압축만 풀어 둔다."""
    from fontTools.ttLib import TTFont
    font = TTFont(folder / name, recalcTimestamp=False)
    font.flavor = None
    data = io.BytesIO()
    font.save(data)
    return data.getvalue()


# 같은 조각과 같은 글자면 결과가 같아 다시 만들지 않는다
SUBSETS: dict = {}


def subset_font(folder: Path, points: tuple[int, ...]) -> tuple[bytes, tuple[int, ...]] | None:
    """조각 글꼴들에서 points만 골라 한 파일(woff2)로 합친다. (파일 내용, 담은 코드)를 돌려준다."""
    from fontTools import merge, subset
    from fontTools.ttLib import TTFont
    names = tuple(path.name for pattern in ("serif-700-*.woff2", "serif-latin-700.*.woff2") for path in sorted(folder.glob(pattern)))
    if (names, points) in SUBSETS:
        return SUBSETS[names, points]
    with tempfile.TemporaryDirectory() as temp:
        parts = []
        for number, name in enumerate(names):
            font = TTFont(io.BytesIO(font_source(name, folder)), recalcTimestamp=False)
            cmap = font.getBestCmap()
            wanted = [point for point in points if point in cmap]
            if not wanted:
                continue
            maker = subset.Subsetter(subset.Options(layout_features=["kern"]))
            maker.populate(unicodes=wanted)
            maker.subset(font)
            parts.append(str(Path(temp) / f"{number}.ttf"))
            font.save(parts[-1])
        if not parts:
            return None
        font = merge.Merger().merge(parts) if len(parts) > 1 else TTFont(parts[0])
        # 합친 글꼴은 저장 시각이 새로 찍힌다. 원본 값을 써서 같은 글자면 같은 파일이 되게 한다
        first = TTFont(parts[0])
        font["head"].created, font["head"].modified = first["head"].created, first["head"].modified
        font.recalcTimestamp = False
        font.flavor = "woff2"
        data = io.BytesIO()
        font.save(data)
    SUBSETS[names, points] = data.getvalue(), tuple(sorted(font.getBestCmap()))
    return SUBSETS[names, points]


def page_font(page: str, public: Path = PUBLIC, headings: bool = False, preload: bool = False) -> str:
    """이 지면에 나오는 글자만 담은 명조 700 글꼴 하나를 만든다. fontTools가 없으면 조각 글꼴(serif.css)을 그대로 쓴다."""
    try:
        import fontTools  # noqa: F401
    except ImportError:
        return page
    if headings:
        text = "".join(html.unescape(re.sub(r"<[^>]+>", "", "".join(filter(None, m[1:])))) for m in SERIF_TEXT.findall(page))
    else:
        body = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S)
        text = html.unescape(re.sub(r"<[^>]+>", "", body))
        for script in SCRIPT_TEXT:
            path = public / script
            if path.exists():
                text += "".join(HANGUL.findall(path.read_text(encoding="utf-8")))
    # 영문·숫자·기호는 화면 스크립트가 만드는 값에도 나와 모두 담는다
    points = tuple(sorted({ord(c) for c in text if not c.isspace()} | set(range(32, 127))))
    folder = public / "assets" / "fonts"
    made = subset_font(folder, points)
    if not made:
        return page
    data, codes = made
    name = f"serif-page-{hashlib.sha256(data).hexdigest()[:12]}.woff2"
    (folder / name).write_bytes(data)
    spans = ",".join(f"U+{p:X}" for p in codes)
    url = "/assets/fonts/" + name
    # 첫 화면 글꼴만 먼저 받는다. 다른 지면은 CSS를 밀어내지 않게 그려진 뒤에 받는다
    preload = f'<link rel="preload" href="{url}" as="font" type="font/woff2" crossorigin>\n' if preload else ""
    rule = (preload + f'<style>@font-face{{font-family:"Jogan Serif Page";src:url("{url}") format("woff2");font-weight:700;font-display:swap;unicode-range:{spans}}}</style>\n')
    return page.replace("</head>", rule + "</head>", 1)


def apply(page: str, issue: dict, **options) -> str:
    if not MARK.search(page):
        raise ValueError("index.html에서 본문 자리(kj:front)를 찾지 못함")
    front = Front(issue, **options)
    return MARK.sub(lambda _: front.html(), page, count=1)

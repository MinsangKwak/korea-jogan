"""공개 호와 추적 기록을 지난 호·사안·지표·지역·보도 비교별 정적 본문으로 묶는다."""
from __future__ import annotations

import datetime as dt
import html
import json
import pathlib
import re
from pathlib import Path
import build_it_extras
import reader_panel
from build_it_extras import it_rows
from build_security import safe_url


INDICATORS = (
    ("kospi", "코스피 종가", "코스피 종가"),
    ("kosdaq", "코스닥 종가", "코스닥 종가"),
    ("sp500", "S&P 500", "S&P 500 지수"),
    ("nasdaq", "나스닥 종합", "나스닥 종합지수"),
    ("dow", "다우 지수", "다우 지수"),
    ("usd-krw", "원·달러 환율", "원·달러 환율"),
    ("dubai-oil", "두바이유", "두바이유 가격"),
    ("gasoline", "휘발유 전국 평균", "전국 평균 휘발유 가격"),
    ("base-rate", "한국은행 기준금리", "한국은행 기준금리"),
    ("cofix", "코픽스(신규취급액)", "코픽스 신규취급액"),
    ("seoul-apt-price", "서울 아파트 매매가(주간)", "서울 아파트 주간 매매가"),
    ("seoul-apt-jeonse", "서울 아파트 전세가(주간)", "서울 아파트 주간 전세가"),
)
FEEDS = pathlib.Path(__file__).resolve().parent.parent / "collect" / "feeds.json"
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
# 시도 이름은 호 JSON의 regions.items[].region 표기 그대로, 주소는 로마자 표기
REGIONS = (
    ("seoul", "서울"), ("incheon", "인천"), ("gyeonggi", "경기"), ("gangwon", "강원"),
    ("daejeon", "대전"), ("sejong", "세종"), ("chungbuk", "충북"), ("chungnam", "충남"),
    ("busan", "부산"), ("daegu", "대구"), ("gwangju", "광주"), ("ulsan", "울산"),
    ("jeonbuk", "전북"), ("jeonnam", "전남"), ("gyeongbuk", "경북"), ("gyeongnam", "경남"), ("jeju", "제주"),
)
# build_pages.py가 지난 생성물을 정리하는 폴더
FOLDERS = ("archive", "politics", "topics", "indicators", "regions", "compare", "it", "about")
# IT 기사 모음에 싣는 최근 호의 수. 기사별 고정 주소는 모든 호에 만든다
IT_HUB_ISSUES = 7
# 검색 결과 제목이 잘리지 않게 <title>에 쓰는 주제명 길이
TITLE_MAX = 60
# 지역 페이지 하나에 싣는 호의 수. 오래된 기록은 지난 호에서 읽는다
REGION_ISSUES = 14


# 분야 → 삽화. build_front.ART와 같은 순서다
ART = (
    ("날씨", "regions"), ("지역", "regions"), ("사건", "judgment"), ("법", "justice"), ("정치", "assembly"),
    ("경제", "economy"), ("생활", "economy"), ("국제", "world"), ("사회", "justice"),
)


def art_of(cat) -> str:
    return next((name for word, name in ART if word in str(cat or "")), "news")


def esc(value) -> str:
    return html.escape(str(value if value is not None else ""), quote=True)


def date_value(value) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return ""
    try:
        dt.date.fromisoformat(value)
    except ValueError:
        return ""
    return value


def date_html(value) -> str:
    date = date_value(value)
    return f'<time datetime="{date}">{date}</time>' if date else esc(value or "날짜 미기록")


def source_link(url, label, *, new_window=True) -> str:
    href = safe_url(url)
    if not href:
        return esc(label)
    attributes = ' target="_blank" rel="noopener noreferrer"' if new_window else ''
    return f'<a href="{esc(href)}"{attributes}>{esc(label)}</a>'


def review_text(issue: dict) -> str:
    review = issue.get("review") or {}
    if review.get("auto"):
        return "자동 발행 · 사람의 원문 확인 전"
    if review and "nums" in (review.get("scope") or []):
        return "편집자 확인 · 핵심 숫자 포함"
    if review:
        return "편집자 확인 기록 · 숫자 확인 범위 별도 확인"
    return "사람의 원문 확인 기록 없음" if issue.get("status") != "prototype" else "시안 · 사람의 원문 확인 기록 없음"


def description(value) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= 155 else text[:154].rstrip() + "…"


def page(path: str, title: str, summary: str, content: str, modified: str, kind: str) -> dict:
    return {
        "path": path,
        "title": title + " | 대한민국 조간",
        "description": description(summary),
        "body": '<main id="main" class="discovery-main">\n' + content + "\n</main>",
        "modified": modified,
        "kind": kind,
    }


def with_toc(content: str) -> str:
    # 안내 문서는 제목·기준일 아래에서 원하는 절로 바로 간다
    links = "".join(f'<a href="#{anchor}">{title}</a>' for anchor, title in re.findall(r'<h2 id="([^"]+)">([^<]+)</h2>', content))
    return content.replace("</header>", f'</header><nav class="tabs" aria-label="이 문서의 절">{links}</nav>', 1)


# 이슈 추적과 추적 요청의 관계를 제목 오른쪽 툴팁으로 알린다(site.css .kms-tip, site.js)
TRACK_TIP = (
    '<span class="kms-tip"><button type="button" class="kms-tip__btn" aria-label="추적 요청과 이슈 추적" aria-expanded="false" aria-describedby="trackTip">i</button>'
    '<span class="kms-tip__bubble" role="tooltip" id="trackTip"><b>추적 요청과 이슈 추적</b>'
    '<ol><li>독자가 기사 카드의 ‘추적 요청’을 누릅니다.</li>'
    '<li>기준(지금은 14일 안 5명)을 넘으면 후보가 됩니다.</li>'
    '<li>운영자가 승인하면 이 페이지에 이슈 추적으로 올라와 결론까지 기록합니다.</li></ol></span></span>'
)


def heading(kicker: str, title: str, lead: str, meta: str = "", tip: str = "") -> str:
    # tip: 제목 오른쪽 설명 툴팁의 HTML(이미 이스케이프한 조각)
    h1 = f"<h1>{esc(title)}</h1>"
    if tip:
        h1 = f'<div class="discovery-titlebar">{h1}{tip}</div>'
    return (
        '<header class="discovery-head">'
        f'<p class="discovery-kicker">{esc(kicker)}</p>{h1}'
        f'<p class="discovery-lead">{esc(lead)}</p>'
        + (f'<p class="discovery-meta">{meta}</p>' if meta else "")
        + "</header>"
    )


def actions(*items: str) -> str:
    """한 묶음의 단추 줄. 첫 단추만 채우고 나머지는 외곽선이다(pages.css .page-actions)."""
    shown = [item for item in items if item]
    return '<p class="page-actions">' + "".join(shown) + "</p>" if shown else ""


def button(href: str, label: str, *, line: bool = False, extra: str = "") -> str:
    return f'<a class="btn{" btn--line" if line else ""}" href="{esc(href)}"{extra}>{label}</a>'


def outside_button(url, label: str, name: str, *, line: bool = False) -> str:
    href = safe_url(url)
    if not href:
        return ""
    return button(href, f'{label} <span aria-hidden="true">↗</span>', line=line,
                  extra=f' target="_blank" rel="noopener noreferrer" aria-label="{esc(name)} (새 창)"')


def lead_url(issue: dict) -> str:
    """호가 적어 둔 머리기사 원문 주소(lead.url). 없는 지난 호는 빈 값이라 사진 대신 패턴 그림이 나온다. build_images.lead_url과 같은 규칙."""
    own = str((issue.get("lead") or {}).get("url") or "")
    return own if own.startswith("https://") else ""


def row(label: str, body: str, cls: str = "") -> str:
    # A안 목록 한 줄: 왼쪽 막대 라벨, 오른쪽 제목과 작은 설명(pages.css .rows)
    extra = f" {cls}" if cls else ""
    return f'<li class="row{extra}"><p class="row__label">{label}</p><div class="row__body">{body}</div></li>'


def day_label(value) -> str:
    text = date_value(value)
    if not text:
        return date_html(value)
    day = dt.date.fromisoformat(text)
    return f'<time datetime="{text}">{day.month}.{day.day:02d} {"월화수목금토일"[day.weekday()]}</time>'


def archive(issues: list[dict]) -> dict:
    content = heading(
        "지난 호", "지난 호 찾기",
        "날짜와 머리기사 제목만 먼저 봅니다. 달을 고르거나 날짜를 눌러 그날의 조간을 여세요.",
        f'공개 호 {len(issues)}개 · 최신 호 {date_html(issues[0]["date"])}',
    )
    months: dict[str, list[dict]] = {}
    for issue in issues:
        months.setdefault(issue["date"][:7], []).append(issue)
    tabs = "".join(f'<a href="#m{ym.replace("-", "")}">{int(ym[:4]) % 100}.{int(ym[5:])}월 <small>{len(rows)}</small></a>' for ym, rows in months.items())
    content += '<nav class="tabs" aria-label="달별 이동">' + tabs + '</nav>'
    for ym, rows in months.items():
        anchor = "m" + ym.replace("-", "")
        lines = []
        for issue in rows:
            title = (issue.get("lead") or {}).get("headline") or issue.get("headline") or issue["date"] + "호"
            state = "최신 호 · " if issue is issues[0] else ""
            lines.append(row(day_label(issue["date"]), f'<h3><a href="/{issue["date"]}">{esc(title)}</a></h3>'
                             f'<p class="row__meta">{state}{esc(review_text(issue))}</p>'))
        content += (f'<section class="month" aria-labelledby="{anchor}"><h2 id="{anchor}">{ym[:4]}년 {int(ym[5:])}월</h2>'
                    '<ol class="rows">' + "".join(lines) + '</ol></section>')
    return page("archive/index.html", "지난 호 모아보기 · 날짜별 뉴스와 핵심 숫자", "대한민국 조간의 날짜별 머리기사와 경제 숫자, 언론 보도 비교를 당시 기록으로 읽습니다.", content, issues[0]["date"], "archive")


def tracker_steps(item: dict) -> list[dict]:
    return [step for step in item.get("steps", []) if isinstance(step, dict) and step.get("t")]


def tracker_links(item: dict) -> list[dict]:
    return [link for link in item.get("links", []) if isinstance(link, dict) and link.get("title")]


def latest_step(item: dict) -> dict | None:
    """날짜가 있는 기록 중 가장 최근 것. 같은 날이면 뒤에 적힌 기록을 고른다."""
    dated = [step for step in tracker_steps(item) if step.get("done") and date_value(step.get("d"))]
    return max(enumerate(dated), key=lambda pair: (pair[1]["d"], pair[0]))[1] if dated else None


def step_brief(step: dict) -> str:
    return str(step.get("brief") or step.get("t") or "")


def tracker_progress(item: dict, updated: str) -> str:
    """편집상 단계 또는 공식 기간을 막대로 보인다. 둘 다 없으면 빈 문자열."""
    phases = item.get("phases") or []
    index = item.get("phaseIndex")
    if phases and isinstance(index, int) and not isinstance(index, bool) and 0 <= index < len(phases):
        states = []
        for number, phase in enumerate(phases):
            state = "이전 단계" if number < index else "현재 확인" if number == index else "후속 확인"
            mark = "done" if number < index else "now" if number == index else "next"
            current = ' aria-current="step"' if number == index else ""
            marker = "✓" if number < index else str(number + 1)
            states.append(f'<li class="topic-step topic-step--{mark}"{current}><span class="topic-step__marker" aria-hidden="true">{marker}</span>'
                          f'<span class="topic-step__label">{esc(phase)}<span class="topic-step__desc">{state}</span></span></li>')
        return ('<div class="topic-progress"><ol class="topic-steps">' + "".join(states) + '</ol>'
                '<p class="topic-progress__note">단계는 편집상 정리이며 공식 완료율이 아닙니다.</p></div>')
    start, end, today = date_value(item.get("start")), date_value(item.get("end")), date_value(updated)
    if item.get("periodUnknown") or not (start and end and end > start):
        return ""
    total = (dt.date.fromisoformat(end) - dt.date.fromisoformat(start)).days
    passed = 0 if not today else min(max((dt.date.fromisoformat(today) - dt.date.fromisoformat(start)).days, 0), total)
    left = total - passed
    percent = round(passed * 100 / total)
    return ('<div class="topic-progress">'
            f'<div class="topic-period"><span>{date_html(start)}</span><span>{date_html(end)}</span></div>'
            f'<div class="topic-bar" role="img" aria-label="{esc(item.get("label") or "기간")} {total}일 중 {passed}일 지남">'
            f'<span style="--done:{percent}%"></span></div>'
            f'<p class="topic-progress__note">{esc(item.get("label") or "기록된 기간")} · {total}일 중 {passed}일 지남 · 남은 {left}일</p></div>')


def topic_row(item: dict, compact: bool = False) -> str:
    latest = latest_step(item)
    name = item.get("shortTitle") or item["title"]
    meta = f'진행 기록 {len(tracker_steps(item))}건 · 관련 기사 {len(tracker_links(item))}건'
    if latest:
        meta = f'{date_html(latest["d"])} 갱신 · ' + meta
    brief = "" if compact or not latest else f'<p>{esc(step_brief(latest))}</p>'
    return row(esc(item.get("status") or "추적 중"),
               f'<h2><a href="/topics/{item["id"]}/">{esc(name)}</a></h2>{brief}<p class="row__meta">{meta}</p>')


def topic_cards(items: list[dict], updated: str) -> dict:
    lead = "현재 상황과 다음 확인 과제를 먼저 읽고, 날짜별 진행 기록과 근거 기사를 함께 확인합니다."
    content = heading("이슈 추적", "이슈 추적", lead, f'추적 사안 {len(items)}건 · 최근 갱신순 · 기록 갱신 {date_html(updated)}', TRACK_TIP)
    # 최근 기록이 있는 사안부터. 자동 순환 없이 한 줄에 현재 단계와 마지막 변경만 둔다
    order = sorted(items, key=lambda item: str((latest_step(item) or {}).get("d", "")), reverse=True)
    content += '<ul class="rows">' + "".join(topic_row(item) for item in order) + "</ul>"
    return page("topics/index.html", "이슈 추적 · 현재 상황과 확인 기록", lead, content, updated, "topics")


def topic(item: dict, updated: str, others: list[dict] | None = None) -> dict:
    name = item.get("shortTitle") or item["title"]
    steps, links = tracker_steps(item), tracker_links(item)
    latest = latest_step(item)
    # 디자인 가이드: breadcrumb → figure+panel 머리 → description list → 탭(구역 이동) → 구역별 section heading
    content = (f'<nav class="topic-crumbs" aria-label="현재 위치"><ol><li><a href="/topics/">이슈 추적</a></li>'
               f'<li aria-current="page">{esc(name)}</li></ol></nav>')
    upcoming = sorted((s for s in steps if not s.get("done") and date_value(s.get("d")) and s["d"] >= updated), key=lambda s: s["d"])
    plan = f'{date_html(upcoming[0]["d"])} {esc(step_brief(upcoming[0]))}' if upcoming else "확정된 일정 없음"
    content += (
        '<header class="discovery-head">'
        f'<p class="discovery-kicker">{esc(item.get("status") or "추적 중")} · 기록 갱신 {date_html(updated)}</p>'
        f'<h1>{esc(name)}</h1>'
        + (f'<p class="discovery-lead"><strong>{date_html(latest["d"])} 최근 변경</strong> {esc(step_brief(latest))}</p>' if latest else "")
        + f'<p class="discovery-meta"><strong>다음 일정</strong> {plan}</p>'
        + actions(button("#timeline", f"진행 기록 {len(steps)}건") if steps else "",
                  button("#sources", f"근거 기사 {len(links)}건", line=bool(steps)) if links else "")
        + '</header>'
        f'<details class="topic-background"{"" if latest else " open"}><summary>배경과 경과 요약</summary>'
        + (f'<p><strong>{esc(item["title"])}</strong></p>' if item["title"] != name else "")
        + f'<p>{esc(item["summary"])}</p></details>'
    )
    if date_value(item.get("since")):
        content += (f'<p class="topic-facts__note">추적 시작 {date_html(item["since"])}'
                    + (f' · {esc(item["sinceLabel"])}' if item.get("sinceLabel") else "") + '</p>')
    content += topic_records(item, updated)
    rest = [other for other in (others or []) if other is not item]
    if rest:
        content += ('<section class="topic-section topic-more" aria-labelledby="topicOthers">'
                    '<div class="topic-head"><p class="topic-head__eyebrow">이어서 읽기</p><h2 id="topicOthers">다른 추적 이슈</h2></div>'
                    '<ul class="rows">' + "".join(topic_row(other, compact=True) for other in rest) + '</ul></section>')
    content += '<p class="discovery-links"><a href="/topics/">다른 이슈 읽기</a> · <a href="/">오늘의 조간 읽기</a></p>'
    return page(f'topics/{item["id"]}/index.html', f"{name} 진행 상황·일정·관련 기사", item["summary"], content, updated, "topic")


def section_head(anchor: str, eyebrow: str, title: str, lead: str = "") -> str:
    """디자인 가이드 section heading: 작은 머리말 + 육각 표시 제목 + 한 줄 설명."""
    return ('<div class="topic-head">' + f'<p class="topic-head__eyebrow">{esc(eyebrow)}</p><h2 id="{anchor}">{title}</h2>'
            + (f'<p class="topic-head__lead">{esc(lead)}</p>' if lead else "") + '</div>')


def notice(tone: str, icon: str, title: str, body: str, anchor: str = "") -> str:
    """디자인 가이드 notice box. tone: brand(기본)·note·warning."""
    heading_id = f' id="{anchor}"' if anchor else ""
    return (f'<div class="topic-notice topic-notice--{tone}"><span class="topic-notice__icon" aria-hidden="true">{icon}</span>'
            f'<div class="topic-notice__content"><h3 class="topic-notice__title"{heading_id}>{esc(title)}</h3><p class="topic-notice__body">{body}</p></div></div>')


def topic_event(step: dict, upcoming: bool) -> str:
    when = date_html(step["d"]) if step.get("d") else ("일정 미확정" if upcoming else "날짜 미기록")
    tags = '<span class="kms-tag kms-tag--brand">예정·후속 확인</span>' if upcoming else ""
    if step.get("contextOnly"):
        tags += '<span class="kms-tag">관련 맥락</span>'
    tag_row = f'<p class="topic-event__tags">{tags}</p>' if tags else ""
    kind = " topic-event--next" if upcoming else ""
    return (f'<li class="topic-event{kind}"><p class="topic-event__date">{when}</p>'
            f'<div class="topic-event__body">{tag_row}<p>{esc(step["t"])}</p></div></li>')


def topic_records(item: dict, updated: str = "") -> str:
    content = ""
    keywords = (item.get("trackingKeywords") or {}).get("exact", [])
    steps, links = tracker_steps(item), tracker_links(item)
    tabs = ['<a href="#now">현재 상황</a>']
    if steps:
        tabs.append(f'<a href="#timeline">진행 기록 <small>{len(steps)}</small></a>')
    if links:
        tabs.append(f'<a href="#sources">관련 기사 <small>{len(links)}</small></a>')
    if item.get("note"):
        tabs.append('<a href="#limits">읽을 때 구분할 점</a>')
    content += '<nav class="topic-tabs issue-sections" data-dock aria-label="이슈 기록 바로가기"><div class="topic-tabs__list">' + "".join(tabs) + '</div></nav>'

    # 현재 상황: 왼쪽 단계(stepper)·기간, 오른쪽 다음 확인(notice box)
    content += '<section class="topic-section" aria-labelledby="now">' + section_head("now", "지금", "현재 상황")
    left = tracker_progress(item, updated)
    if item.get("periodUnknown"):
        left += f'<p class="topic-flag">{esc(item.get("label") or "최종 일정 미확정")}</p>'
    elif item.get("start") and item.get("end") and not left:
        left += f'<p class="topic-meta">{esc(item.get("label") or "기록된 기간")} {date_html(item["start"])} ~ {date_html(item["end"])}</p>'
    if keywords:
        left += f'<p class="topic-meta"><strong>추적 키워드</strong> {esc(keywords[0])}</p>'
    left += notice("note", "i", "읽는 법", "보도에 따른 정리입니다. 주장·혐의·예정과 확인된 사실은 아래 근거와 확인 범위를 함께 읽어 주세요.")
    right = notice("brand", "→", "다음으로 확인할 내용", esc(item["next"]), "next") if item.get("next") else ""
    content += f'<div class="topic-now{" topic-now--split" if right else ""}"><div class="topic-now__main">{left}</div>{right}</div></section>'

    # 진행 기록: 디자인 가이드 entry list(날짜 2칸 + 내용 6칸). 예정 먼저, 지난 기록은 최근 순. 8건 뒤는 접어 둔다
    if steps:
        upcoming = [step for step in steps if not step.get("done")]
        done = list(reversed([step for step in steps if step.get("done")]))
        rows = [topic_event(step, True) for step in upcoming] + [topic_event(step, False) for step in done]
        content += ('<section class="topic-section" aria-labelledby="timeline">'
                    + section_head("timeline", "기록", "날짜별 진행 기록", "예정된 일정부터, 지난 기록은 최근 순으로 보입니다.")
                    + '<ol class="topic-timeline">' + "".join(rows[:8]) + '</ol>')
        if len(rows) > 8:
            content += (f'<details class="topic-more-box"><summary><span>이전 기록 {len(rows) - 8}건 더 보기</span><span class="topic-plus" aria-hidden="true"></span></summary>'
                        f'<ol class="topic-timeline" start="9">' + "".join(rows[8:]) + '</ol></details>')
        content += '</section>'

    # 관련 기사: 매체·날짜, 제목, 요약, 확인 범위를 한 줄씩. 8건 뒤는 접어 둔다
    if links:
        rows = []
        for link in sorted(links, key=lambda row: str(row.get("date", "")), reverse=True):
            rows.append('<li class="topic-source"><div class="topic-source__body"><p class="topic-source__meta"><span class="kms-tag">' + esc(link.get("outlet") or "매체 미기록") + '</span>'
                        + date_html(link.get("date")) + '</p>'
                        + '<h3>' + source_link(link.get("url"), link["title"]) + '</h3>'
                        + '<p class="topic-source__summary">' + esc(link.get("summary") or "요약 미기록") + '</p>'
                        + (f'<p class="topic-source__topic">{esc(link["topic"])}</p>' if link.get("topic") else "")
                        + '<p class="topic-source__check">확인 범위 · ' + esc(link.get("verification") or "미기록") + '</p></div></li>')
        content += ('<section class="topic-section" aria-labelledby="sources">'
                    + section_head("sources", "근거", f"관련 기사와 확인 범위 · {len(rows)}건", "제목을 누르면 원문 기사가 새 창으로 열립니다."))
        content += '<ol class="issue-sources topic-sources">' + ''.join(rows[:8]) + '</ol>'
        if len(rows) > 8:
            content += (f'<details class="topic-more-box"><summary><span>이전 보도 {len(rows) - 8}건 더 보기</span><span class="topic-plus" aria-hidden="true"></span></summary>'
                        '<ol class="issue-sources topic-sources" start="9">' + ''.join(rows[8:]) + '</ol></details>')
        content += '</section>'
    if item.get("note"):
        # 메모 뒤에 날짜별로 붙는 "추가 대조" 기록은 안내 상자 아래 접힌 목록으로 나눈다
        parts = re.split(r"\s*(?=\d{4}\.\d{1,2}\.\d{1,2} 추가 대조:)", item["note"].strip())
        content += ('<section class="topic-section" aria-labelledby="limits">' + section_head("limits", "주의", "읽을 때 구분할 점")
                    + notice("warning", "!", "확인된 사실과 주장을 나눠 읽어 주세요", esc(parts[0])))
        checks = [x for x in parts[1:] if x.strip()]
        if checks:
            rows = []
            for chunk in reversed(checks):
                day, _, body = chunk.partition(" 추가 대조:")
                rows.append(f'<li class="topic-event"><p class="topic-event__date">{esc(day.strip())}</p>'
                            f'<div class="topic-event__body"><p>{esc(body.strip())}</p></div></li>')
            content += (f'<details class="topic-more-box"><summary><span>원문 대조 기록 {len(rows)}건 보기</span><span class="topic-plus" aria-hidden="true"></span></summary>'
                        '<ol class="topic-timeline">' + ''.join(rows) + '</ol></details>')
        content += '</section>'
    return '<div class="topic-records">' + content + '</div>'


def indicator_rows(issues: list[dict], key: str) -> list[tuple[dict, dict]]:
    rows = []
    for issue in issues:
        for number in issue.get("nums", []):
            if isinstance(number, dict) and number.get("k") == key and str(number.get("v", "")).strip():
                rows.append((issue, number))
                break
    return rows


# 값에 단위가 없는 지수만 pt를 붙인다. 다른 지표의 값은 단위를 이미 담고 있다
UNITS = {"kospi": "pt", "kosdaq": "pt", "sp500": "pt", "nasdaq": "pt", "dow": "pt"}


def value_html(slug: str, value) -> str:
    unit = UNITS.get(slug)
    return esc(value) + (f' <span class="unit">{unit}</span>' if unit else "")


def indicator_cards(series: list[tuple[str, str, list]], modified: str) -> dict:
    lead = "호마다 수록한 값과 자료 기준일을 나란히 확인합니다. 발행일과 시세·통계의 기준일은 서로 다를 수 있습니다."
    content = heading("경제 숫자", "기준일과 출처로 읽는 핵심 지표", lead)
    lines = []
    for slug, title, rows in series:
        issue, number = rows[0]
        source = number.get("src") or {}
        lines.append(row(f'<a href="/indicators/{slug}/">{esc(title)}</a>',
                         f'<p class="discovery-value">{value_html(slug, number["v"])}</p><p>{esc(number.get("d") or "변동 미수집")}</p>'
                         f'<p class="row__meta">자료 기준 {esc(source.get("base") or "미기록")} · {date_html(issue["date"])}호 수록 · {len(rows)}개 호 기록</p>'))
    content += '<ul class="rows">' + "".join(lines) + '</ul>'
    return page("indicators/index.html", "경제 지표 기록 · 증시·환율·유가·금리·아파트값", lead, content, modified, "indicators")


CLOSING = ("kospi", "kosdaq", "usd-krw", "sp500", "nasdaq", "dow")


def indicator(slug: str, title: str, rows: list[tuple[dict, dict]]) -> dict:
    latest, number = rows[0]
    source = number.get("src") or {}
    lead = f'{latest["date"]}호 수록 값은 {number["v"]}입니다. 자료 기준: {source.get("base") or "미기록"}. 각 호의 근거와 확인 상태를 함께 읽으세요.'
    content = ('<header class="discovery-head"><p class="discovery-kicker">경제 숫자</p>'
               f'<h1>{esc(title)} · 기준일별 수록 기록</h1>'
               f'<p class="figure-now"><span class="discovery-value discovery-value--big">{value_html(slug, number["v"])}</span> <span>{esc(number.get("d") or "변동 미수집")}</span></p>'
               f'<p class="discovery-meta">자료 기준 {esc(source.get("base") or "미기록")} · {date_html(latest["date"])}호 수록 · 호별 기록이며 실시간 시세가 아닙니다.</p>'
               + actions(button("#history", '기준일별 기록 <span aria-hidden="true">↓</span>'),
                         outside_button(source.get("url"), "근거 보기", source.get("name") or "근거 링크", line=True))
               + '</header>')
    content += '<section class="discovery-card" aria-labelledby="latest-value"><h2 id="latest-value">최신 호에 수록한 값의 근거</h2>'
    content += '<dl class="discovery-facts">'
    content += f'<div><dt>자료 발표일</dt><dd>{date_html(source.get("pub"))}</dd></div>'
    content += f'<div><dt>기록된 출처</dt><dd>{source_link(source.get("url"), source.get("name") or "근거 링크")}</dd></div>'
    content += f'<div><dt>발행 확인 상태</dt><dd>{esc(review_text(latest))}</dd></div></dl>'
    content += f'<p>{esc(number.get("ref", ""))}</p>'
    if source.get("title"):
        content += f'<p class="discovery-meta">근거 설명: {esc(source["title"])}</p>'
    content += f'<p class="discovery-meta">{len(rows)}개 호 · {date_html(rows[-1][0]["date"])} ~ {date_html(latest["date"])} 발행 기록</p>'
    content += "</section>"
    content += '<p class="discovery-note">실시간 시세가 아닌 호별 수록 기록입니다. 같은 기준일의 값이 여러 호에 반복될 수 있으며 연속 거래일 시계열이 아닙니다. 시초가·지난주 종가처럼 항목명이 다른 값은 이 표에 섞지 않습니다. 잠정치·기사 인용 여부와 매체별 차이는 각 근거 설명을 확인하세요.</p>'
    table_rows = []
    for index, (issue, value) in enumerate(rows):
        src = value.get("src") or {}
        older = (rows[index + 1][1].get("src") or {}) if index + 1 < len(rows) else {}
        same = " · 앞 호와 같은 자료 기준일" if src.get("base") and src.get("base") == older.get("base") else ""
        detail = []
        if value.get("ref"):
            detail.append(f'<p>{esc(value["ref"])}</p>')
        if src.get("title"):
            detail.append(f'<p>근거 설명: {esc(src["title"])}</p>')
        if value.get("grade"):
            detail.append(f'<p>기록된 출처 등급: {esc(value["grade"])}</p>')
        details = '<details><summary>세부 근거 읽기</summary>' + "".join(detail) + "</details>" if detail else ""
        table_rows.append(
            f'<tr><th scope="row" data-label="발행 호"><a href="/{issue["date"]}">{date_html(issue["date"])}</a></th>'
            f'<td data-label="수록 값·변동"><strong>{esc(value["v"])}</strong><br>{esc(value.get("d", ""))}</td>'
            f'<td data-label="자료 기준·발표">{esc(src.get("base") or "기준 미기록")}{same}<p class="discovery-meta">발표 {date_html(src.get("pub"))}</p></td>'
            f'<td data-label="근거·확인 상태">{source_link(src.get("url"), src.get("name") or "근거 링크")}<p class="discovery-meta">{esc(review_text(issue))}</p>{details}</td></tr>'
        )
    content += '<section aria-labelledby="history"><h2 id="history">호별 값과 자료 기준</h2><div class="discovery-table-wrap"><table class="discovery-table discovery-table--history"><caption>최신 호부터 정리한 ' + esc(title) + ' 기록</caption><thead><tr><th scope="col">발행 호</th><th scope="col">수록 값·변동</th><th scope="col">자료 기준·발표</th><th scope="col">근거·확인 상태</th></tr></thead><tbody data-paged="20">' + "".join(table_rows) + "</tbody></table></div></section>"
    content += '<p class="discovery-links"><a href="/indicators/">다른 경제 지표 읽기</a> · <a href="/archive/">지난 호 모아보기</a></p>'
    # 검색하는 말에 맞춰 시장 값은 '최근 종가', 나머지는 '최근 값'으로 적는다
    latest_word = "종가" if slug in CLOSING else "값"
    name = title.removesuffix(" 종가")
    return page(f"indicators/{slug}/index.html", f"{name} 최근 {latest_word}·날짜별 기록", lead, content, latest["date"], "indicator")


def read_text(flag) -> str:
    return "본문 확인" if flag is True else "제목·링크만 확인"


def region_rows(issues: list[dict], name: str) -> list[tuple[dict, list[dict]]]:
    """그 시도의 기사가 있는 호와 기사 목록을 최신 호부터 돌려준다."""
    rows = []
    for issue in issues:
        items = [item for item in ((issue.get("regions") or {}).get("items") or [])
                 if isinstance(item, dict) and item.get("region") == name and item.get("title")]
        if items:
            rows.append((issue, items))
    return rows


def region_cards(series: list[tuple[str, str, list]], modified: str) -> dict:
    lead = "17개 시도의 소식을 지역별로 모아 날짜순으로 읽습니다. 기사마다 매체와 원문 링크, 본문 확인 여부를 함께 적습니다."
    content = heading("지역 뉴스", "시도별로 읽는 지역 소식", lead, f'{len(series)}개 시도 · 최신 호 {date_html(modified)}')
    lines = []
    for slug, name, rows in series:
        issue, items = rows[0]
        line = ((issue.get("regions") or {}).get("summary") or {}).get(name) or items[0]["title"]
        lines.append(row(esc(name), f'<h2><a href="/regions/{slug}/">{esc(name)} 뉴스</a></h2><p>{esc(line)}</p>'
                         f'<p class="row__meta">{date_html(issue["date"])}호 기준 · {sum(len(group) for _, group in rows)}건 기록</p>'))
    content += '<ul class="rows">' + "".join(lines) + '</ul>'
    return page("regions/index.html", "지역 뉴스 · 17개 시도별 주요 소식", lead, content, modified, "regions")


def region(slug: str, name: str, rows: list[tuple[dict, list[dict]]], areas: list[tuple[str, str]] | None = None) -> dict:
    latest, items = rows[0]
    line = ((latest.get("regions") or {}).get("summary") or {}).get(name) or ""
    lead = line or f'{latest["date"]}호에 실린 {name} 소식 {len(items)}건을 포함해 최근 기록을 날짜순으로 정리했습니다.'
    shown = rows[:REGION_ISSUES]
    others = "".join(f'<li><a href="/regions/{s}/"{" aria-current=\"page\"" if s == slug else ""}>{esc(n)}</a></li>' for s, n in areas or [])
    content = f'<details class="region-switch"><summary>지역 변경</summary><ul>{others}</ul></details>' if others else ""
    content += heading("시도별 뉴스", f"{name} 뉴스 · 날짜별 주요 소식", lead,
                       f'{date_html(latest["date"])}호 · 최근 {len(shown)}개 호')
    dates = "".join(f'<li><a href="#d{issue["date"]}">{day_label(issue["date"])}</a></li>' for issue, _ in shown)
    content += ('<div class="page-row">' + actions(button(f'#d{latest["date"]}', '최신 기사 보기 <span aria-hidden="true">↓</span>'))
                + f'<details class="region-switch"><summary>날짜 선택</summary><ul>{dates}</ul></details></div>')
    content += '<p class="discovery-note">각 호는 발행 전날까지 보도된 기사를 요약한 기록입니다. 요약은 원문을 대신하지 않으며, 본문을 읽지 못한 기사는 제목에서 확인되는 내용만 적었습니다.</p>'
    for index, (issue, group) in enumerate(shown):
        date = issue["date"]
        summary = ((issue.get("regions") or {}).get("summary") or {}).get(name)
        entries = []
        for item in group:
            figures = [str(f) for f in (item.get("figures") or []) if str(f).strip()]
            url = safe_url(item.get("url"))
            thumb = (f'<img class="region-thumb" src="/assets/images/thumb/{art_of(item.get("cat"))}.webp" alt="" width="100" height="86" loading="lazy" decoding="async"'
                     f'{f" data-story=" + chr(34) + esc(url) + chr(34) if url and index == 0 else ""}>')
            entries.append(
                f'<li class="region-entry">{thumb}<div><h3>' + source_link(item.get("url"), item["title"]) + '</h3>'
                + f'<p class="discovery-meta">{esc(item.get("cat") or "분류 미기록")} · {esc(item.get("outlet") or "매체 미기록")} · 보도 {date_html(item.get("date"))} · {read_text(item.get("body_read"))}</p>'
                + (f'<p>{esc(item["summary"])}</p>' if item.get("summary") else "")
                + (f'<p class="discovery-meta">기사에 실린 숫자: {esc(" / ".join(figures))}</p>' if figures else "")
                + '</div></li>'
            )
        body = '<ul class="discovery-timeline">' + "".join(entries) + '</ul><p class="discovery-meta">' + esc(review_text(issue)) + '</p>'
        title = f'<h2 id="d{date}"><a href="/{date}">{date_html(date)}호</a>에 실린 {esc(name)} 소식</h2>'
        if index == 0:
            content += f'<section aria-labelledby="d{date}">{title}{body}</section>'
        else:
            body = (f'<p>{esc(summary)}</p>' if summary else "") + body
            content += f'<section aria-labelledby="d{date}">{title}<details class="region-day"><summary>{day_label(date)} 기사 {len(group)}건 보기</summary>{body}</details></section>'
    content += '<p class="discovery-links"><a href="/regions/">다른 시도 읽기</a> · <a href="/archive/">지난 호 모아보기</a> · <a href="/">오늘의 조간 읽기</a></p>'
    return page(f"regions/{slug}/index.html", f"{name} 뉴스 · 날짜별 주요 소식과 원문 링크", lead, content, latest["date"], "region")


def short_title(value: str, limit: int = TITLE_MAX) -> str:
    text = " ".join(str(value or "").split())
    if len(text) <= limit:
        return text
    cut = text[: limit - 1]
    # 말 중간에서 자르지 않게 마지막 띄어쓰기나 구분 기호에서 끊는다
    for mark in (":", "…", "·", ",", " "):
        position = cut.rfind(mark)
        if position >= limit // 2:
            return cut[:position].rstrip(" :·,") + "…"
    return cut.rstrip() + "…"


def theme_rows(issues: list[dict]) -> list[tuple[dict, dict, str]]:
    """공개 호의 언론 주제를 (호, 주제, 주소 조각)으로 최신 호부터 돌려준다. 주소는 발행일과 주제 ID로 만든다."""
    rows, seen = [], set()
    for issue in issues:
        for theme in issue.get("themes") or []:
            if not isinstance(theme, dict) or not theme.get("title"):
                continue
            ident = theme.get("id")
            if not isinstance(ident, str) or not SLUG.fullmatch(ident):
                continue
            # RSS 보조 초안의 자동 목록은 매체 비교가 아니라 고정 주소를 만들지 않는다
            if ident == "rss-national":
                continue
            slug = f'{issue["date"]}-{ident}'
            if slug in seen:
                continue
            seen.add(slug)
            rows.append((issue, theme, slug))
    return rows


def diff_tables(theme: dict) -> str:
    out = ""
    for number, diff in enumerate(theme.get("diffs") or []):
        if not isinstance(diff, dict) or not diff.get("q"):
            continue
        cols = [col for col in (diff.get("cols") or [])]
        rows = [row for row in (diff.get("rows") or []) if isinstance(row, list) and len(row) == len(cols)]
        out += f'<section aria-labelledby="q{number}"><h3 id="q{number}">{esc(diff["q"])}</h3>'
        if diff.get("a"):
            out += f'<p>{esc(diff["a"])}</p>'
        if cols and rows:
            head = "".join(f'<th scope="col">{esc(col)}</th>' for col in cols)
            body = "".join(
                "<tr>" + "".join(
                    (f'<th scope="row" data-label="{esc(cols[i])}">{esc(cell)}</th>' if i == 0 else f'<td data-label="{esc(cols[i])}">{esc(cell or "확인되지 않음")}</td>')
                    for i, cell in enumerate(row)) + "</tr>"
                for row in rows)
            out += ('<div class="discovery-table-wrap"><table class="discovery-table"><caption>' + esc(diff["q"])
                    + f'</caption><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>')
        out += "</section>"
    return out


def outlets(theme: dict) -> int:
    return len({a.get("outlet") for a in theme.get("articles") or [] if isinstance(a, dict) and a.get("outlet")})


def compare_cards(rows: list[tuple[dict, dict, str]]) -> dict:
    lead = "같은 사안을 여러 매체가 어떻게 전했는지, 숫자의 기준이 어디서 갈렸는지 주제별로 읽습니다."
    content = heading("보도 비교", "매체마다 갈린 숫자와 기준", lead, f'주제 {len(rows)}건 · 최신 호 {date_html(rows[0][0]["date"])}')
    days: dict[str, list[str]] = {}
    for issue, theme, slug in rows:
        questions = [diff["q"] for diff in (theme.get("diffs") or []) if isinstance(diff, dict) and diff.get("q")]
        basis = f'비교 항목 {len(questions)}개 · {esc(questions[0])} · ' if questions else ""
        count = outlets(theme)
        source = "단일 출처" if count == 1 else f"매체 {count}곳"
        days.setdefault(issue["date"], []).append(
            f'<div class="row__item"><h2><a href="/compare/{slug}/">{esc(theme["title"])}</a></h2>'
            f'<p class="row__meta">{basis}{source} · 기사 {len(theme.get("articles") or [])}건</p></div>')
    content += ('<ol class="rows" data-paged="10">'
                + "".join(row(day_label(date), "".join(items), "row--day") for date, items in days.items()) + "</ol>")
    return page("compare/index.html", "언론 보도 비교 · 매체마다 다른 숫자와 기준", lead, content, rows[0][0]["date"], "compare")


def compare(issue: dict, theme: dict, slug: str) -> dict:
    date = issue["date"]
    paragraphs = [text for text in (theme.get("summary") or []) if str(text).strip()]
    lead = paragraphs[0] if paragraphs else theme["title"]
    articles = [a for a in (theme.get("articles") or []) if isinstance(a, dict) and a.get("title")]
    period = " ".join(str(theme.get("period") or "").split())
    basis, detail = (re.split(r"\. |: ", period, maxsplit=1) + [""])[:2]
    single = outlets(theme) == 1
    tables = "" if single else diff_tables(theme)
    content = ('<header class="discovery-head">'
               f'<p class="discovery-kicker">보도 비교 · <a href="/{date}">{date_html(date)}호</a></p>'
               f'<h1>{esc(theme["title"])}</h1>'
               f'<p class="discovery-lead"><strong>보도 기준</strong> {esc(basis or "기간 미기록")}</p>'
               f'<p class="discovery-meta">{"단일 출처" if single else f"매체 {outlets(theme)}곳"} · 기사 {len(articles)}건 · {esc(review_text(issue))}</p>'
               + actions(button("#articles", '출처별 비교 보기 <span aria-hidden="true">↓</span>') if articles else "",
                         button("#diffs", "갈린 기준 보기", line=True) if tables else "")
               + '</header>')
    content += '<p class="discovery-note">발행 전날까지의 보도를 정리한 당시 기록입니다. 이후 달라진 사실은 반영하지 않았으며, 주장·추정·전망과 확인된 사실의 구분은 본문 표기를 따릅니다.</p>'
    if tables:
        content += '<section aria-labelledby="diffs"><h2 id="diffs">다른 설명과 기준</h2>' + tables + "</section>"
    if paragraphs:
        content += '<section aria-labelledby="summary"><h2 id="summary">사건 개요</h2>' + "".join(f"<p>{esc(text)}</p>" for text in paragraphs) + "</section>"
    if articles:
        rows = "".join(
            f'<tr><td data-label="매체">{esc(a.get("outlet") or "매체 미기록")}<p class="discovery-meta">{esc(a.get("region") or "")}</p></td>'
            f'<th scope="row" data-label="기사·원문">{source_link(a.get("url"), a["title"])}</th>'
            f'<td data-label="보도일·확인 범위">{date_html(a.get("date"))}<p class="discovery-meta">{read_text(a.get("read"))}</p></td></tr>'
            for a in articles)
        content += ('<section aria-labelledby="articles"><h2 id="articles">이 주제를 다룬 기사</h2><div class="discovery-table-wrap"><table class="discovery-table">'
                    f'<caption>{len(articles)}개 기사 · 제목과 링크만 싣습니다</caption><thead><tr><th scope="col">매체</th><th scope="col">기사·원문</th><th scope="col">보도일·확인 범위</th></tr></thead><tbody>'
                    + rows + "</tbody></table></div></section>")
    if detail:
        content += f'<p class="discovery-meta">수집 범위: {esc(detail)}</p>'
    content += f'<p class="discovery-links"><a href="/compare/">다른 보도 비교 읽기</a> · <a href="/{date}">{date}호 전체 읽기</a></p>'
    return page(f"compare/{slug}/index.html", f'{short_title(theme["title"])} · {date} 보도 비교', lead, content, date, "theme")


def it_article(issue: dict, item: dict, slug: str, siblings: list[tuple[dict, dict, str]], related: list[dict] | None = None) -> dict:
    date = issue["date"]
    outlet = item.get("outlet") or "매체 미기록"
    read = "원문 본문을 읽고 요약했습니다." if item.get("body_read") else "원문 제목과 공개 요약만 확인했습니다."
    link = outside_button(item.get("url"), "원문 보기", f"{outlet} {item['title']} 원문")
    content = ('<header class="discovery-head">'
               f'<p class="discovery-kicker">IT 브리핑 · {esc(item.get("cat") or "IT")} · <a href="/{date}">{date_html(date)}호</a></p>'
               f'<h1>{esc(item["title"])}</h1><p class="discovery-lead">{esc(item["summary"])}</p>'
               f'<p class="discovery-meta">{esc(outlet)} · 보도 {date_html(item.get("date"))} · 자동 요약</p>'
               + actions(link, button("/it/", "IT 목록", line=bool(link)))
               + f'<p class="discovery-meta">{esc(review_text(issue))} · '
               + (esc(read) if link else f"{esc(outlet)} 원문 주소를 확인할 수 없습니다.")
               + '</p></header>')
    figures = [str(text) for text in (item.get("figures") or []) if str(text).strip()]
    if figures:
        content += '<section aria-labelledby="figures"><h2 id="figures">숫자로 보기</h2><ul>' + "".join(f"<li>{esc(text)}</li>" for text in figures) + "</ul></section>"
    content += (f'<section aria-labelledby="source"><h2 id="source">원문</h2><p>{source_link(item["url"], item["title"] + " · " + (item.get("outlet") or "원문"))}</p>'
                '<p class="discovery-meta">자세한 내용과 이후 달라진 사실은 원문에서 확인하세요.</p></section>')
    # 방문 한 번에 1.05페이지만 읽어(2026-11 GA4 30일) 원문 바로 아래에 다음 기사 한 건을 크게 둔다
    # 순서는 IT 브리핑 목록 그대로(최신 호부터, 호 안에서는 번호 순)라 호의 마지막 기사는 앞선 호의 첫 기사로 이어진다
    order = [other_slug for _, _, other_slug in siblings]
    position = order.index(slug) if slug in order else -1
    if 0 <= position < len(order) - 1:
        next_row, next_item, next_slug = siblings[position + 1]
        label = "다음 IT 기사" if next_row["date"] == date else f'앞선 {next_row["date"]}호 첫 기사'
        content += (f'<nav class="discovery-next" aria-label="다음 기사"><a href="/it/{next_slug}/" data-next-article>'
                    f'<span>{esc(label)} →</span><strong>{esc(next_item["title"])}</strong></a></nav>')
    links = "".join(f'<li><a href="/it/{other_slug}/">{esc(other["title"])}</a></li>'
                    for row, other, other_slug in siblings if row["date"] == date and other_slug != slug)
    if links:
        content += f'<section aria-labelledby="more"><h2 id="more">같은 날 IT 브리핑</h2><ul>{links}</ul></section>'
    # 단어 겹침으로 고른 앞선 호의 기사. 같은 사안의 흐름을 이어 읽게 한다(build_it_extras.related)
    earlier = "".join(f'<li><a href="{esc(row["href"])}">{esc(row["title"])}</a> <span class="discovery-meta">{date_html(row["date"])}</span></li>' for row in related or [])
    if earlier:
        content += f'<section aria-labelledby="earlier"><h2 id="earlier">관련 지난 기사</h2><ul>{earlier}</ul></section>'
    content += f'<p class="discovery-links"><a href="/it/">최근 IT 브리핑 모아보기</a> · <a href="/{date}">{date}호 전체 읽기</a> · <a href="#readerSubscribe" data-reader-subscribe="it_page">매일 아침 메일로 받기</a></p>'
    result = page(f"it/{slug}/index.html", f'{short_title(item["title"])} · IT 뉴스 요약', item["summary"], content, date, "it-article")
    # AI 답변·검색이 원문 출처와 보도일을 인용할 수 있게 NewsArticle과 마크다운 판을 함께 싣는다
    result["article"] = {"headline": item["title"], "summary": item["summary"], "datePublished": (item.get("date") or date),
                         "issueDate": date, "isBasedOn": item["url"], "outlet": item.get("outlet") or "", "section": item.get("cat") or "IT"}
    result["markdown"] = "index.md"
    return result


def it_hub(rows: list[tuple[dict, dict, str]]) -> dict:
    dates = list(dict.fromkeys(issue["date"] for issue, _, _ in rows))[:IT_HUB_ISSUES]
    lead = "AI·반도체·보안·통신 소식을 날짜별로 짧게 읽고, 기사마다 원문으로 이어 갑니다."
    content = heading("IT 브리핑", "최근 IT 뉴스 요약", lead, f'최근 {len(dates)}개 호 · 최신 {date_html(dates[0])}')
    content += '<nav class="tabs" aria-label="날짜 이동">' + "".join(f'<a href="#it-{date}"{" aria-current=\"true\"" if date == dates[0] else ""}>{day_label(date)}</a>' for date in dates) + '</nav>'
    for date in dates:
        lines = []
        for issue, item, slug in rows:
            if issue["date"] != date:
                continue
            outlet = item.get("outlet") or ""
            facts = [esc(outlet)] if outlet else []
            if date_value(item.get("date")):
                facts.append(f'보도 {date_html(item["date"])}')
            if safe_url(item.get("url")):
                facts.append(f'<a href="{esc(safe_url(item["url"]))}" target="_blank" rel="noopener noreferrer" aria-label="{esc(outlet)} {esc(item["title"])} 원문 (새 창)">원문 <span aria-hidden="true">↗</span></a>')
            lines.append(row(esc(item.get("cat") or "IT"), f'<h3><a href="/it/{slug}/">{esc(item["title"])}</a></h3><p class="row__meta">{" · ".join(facts)}</p>'))
        items = "".join(lines)
        content += f'<section aria-labelledby="it-{date}"><h2 id="it-{date}">{date_html(date)}</h2><ol class="rows">{items}</ol></section>'
    content += '<p class="discovery-links"><a href="/">오늘의 조간 읽기</a> · <a href="/archive/">지난 호 모아보기</a></p>'
    return page("it/index.html", "최근 IT 뉴스 요약 · 날짜별 IT 브리핑", lead, content, dates[0], "it")


def valid_trackers(trackers) -> list[dict]:
    """주소로 쓸 수 있고 제목·요약·기록이 있는 추적 사안만 남긴다."""
    items, seen = [], set()
    for item in (trackers if isinstance(trackers, dict) else {}).get("items", []):
        if not isinstance(item, dict):
            continue
        slug = item.get("id")
        if not isinstance(slug, str) or not SLUG.fullmatch(slug) or slug in seen:
            continue
        if not item.get("title") or not item.get("summary") or not (item.get("steps") or item.get("links")):
            continue
        seen.add(slug)
        items.append(item)
    return items


def tracker_sidebar(trackers) -> tuple[int, str]:
    """첫 화면 오른쪽 '이슈 추적' 카드. 사안 이름·상태·최근 기록·기록 수를 정적 HTML로 만든다."""
    rows = []
    items = valid_trackers(trackers)
    for item in items:
        latest = latest_step(item)
        when = f'{date_html(latest["d"])} · ' if latest else ""
        rows.append(
            f'<li><a href="/topics/{item["id"]}/"><span class="themes__status">{esc(item.get("status") or "추적 중")}</span>'
            f'<b>{esc(item.get("shortTitle") or item["title"])}</b></a>'
            + (f'<p>{esc(step_brief(latest))}</p>' if latest else "")
            + f'<span>{when}진행 기록 {len(tracker_steps(item))}건 · 관련 기사 {len(tracker_links(item))}건</span></li>'
        )
    return len(items), "".join(rows)


def pages(issues: list[dict], trackers: dict) -> list[dict]:
    """발행 자료만 받아 파일 저장 없이 페이지의 메타 정보와 본문을 돌려준다."""
    published = sorted(
        [issue for issue in issues if isinstance(issue, dict) and issue.get("status") != "draft" and date_value(issue.get("date"))],
        key=lambda issue: issue["date"], reverse=True,
    )
    if not published:
        return []
    result = [archive(published)]
    tracker_data = trackers if isinstance(trackers, dict) else {}
    items = valid_trackers(tracker_data)
    if items:
        updated = date_value(tracker_data.get("updated"))
        if not updated:
            updated = published[0]["date"] if published else ""
        result.append(topic_cards(items, updated))
        result.extend(topic(item, updated, items) for item in items)
    series = []
    for slug, key, title in INDICATORS:
        rows = indicator_rows(published, key)
        if rows:
            series.append((slug, title, rows))
    if series:
        modified = max(rows[0][0]["date"] for _, _, rows in series)
        result.append(indicator_cards(series, modified))
        result.extend(indicator(slug, title, rows) for slug, title, rows in series)
    areas = []
    for slug, name in REGIONS:
        rows = region_rows(published, name)
        if rows:
            areas.append((slug, name, rows))
    if areas:
        result.append(region_cards(areas, max(rows[0][0]["date"] for _, _, rows in areas)))
        result.extend(region(slug, name, rows, [(s, n) for s, n, _ in areas]) for slug, name, rows in areas)
    themes = theme_rows(published)
    if themes:
        result.append(compare_cards(themes))
        result.extend(compare(issue, theme, slug) for issue, theme, slug in themes)
    it = it_rows(published)
    if it:
        result.append(it_hub(it))
        nearby = build_it_extras.related(it)
        result.extend(it_article(issue, item, slug, it, nearby.get(slug)) for issue, item, slug in it)
    result.append(about(published))
    result.append(how(published))
    result.append(privacy(published))
    result.append(updates(published))
    return result


REPO = "https://github.com/MinsangKwak/korea-jogan"
# 작동 원리 페이지의 단계: (이름, 시각, 하는 일, [(링크 이름, 저장소 경로)])
HOW_STEPS = (
    ("수집", "04:30", "RSS와 한국은행 ECOS를 하루 한 번 읽어 중복을 지우고 원자료를 남깁니다.",
     [("daily.yml", ".github/workflows/daily.yml"), ("fetch_rss.py", "backend-python/pipeline/collect/fetch_rss.py"), ("fetch_ecos.py", "backend-python/pipeline/collect/fetch_ecos.py")]),
    ("초안·검사", "05:00", "기사를 고르고 요약한 초안을 필수값·링크·숫자 일관성 검사에 통과시킵니다.",
     [("validate.py", "backend-python/pipeline/publish/validate.py"), ("check_editorial.py", "backend-python/pipeline/publish/check_editorial.py")]),
    ("발행", "06:00", "검사를 통과한 오늘 호와 색인만 골라 main에 반영합니다. 사람이 대조하지 않은 호는 자동 발행으로 표시합니다.",
     [("publish.yml", ".github/workflows/publish.yml"), ("publish_pending.py", "backend-python/pipeline/publish/publish_pending.py")]),
    ("배포", "06:04", "호별 HTML·사이트맵·피드·AI용 파일을 만들고 CSP를 계산한 뒤 Cloudflare Pages에 올립니다.",
     [("deploy-pages.yml", ".github/workflows/deploy-pages.yml"), ("build_pages.py", "backend-python/pipeline/build/build_pages.py"), ("build_it_extras.py", "backend-python/pipeline/build/build_it_extras.py")]),
    ("공개 확인", "06:07", "운영 주소에서 오늘 호가 열리고 공개 빌드의 커밋이 배포 대상과 같은지 확인합니다.",
     [("verify_publication.py", "backend-python/pipeline/publish/verify_publication.py"), ("build-info.json", "")]),
    ("알림", "06:10", "메일·텔레그램 구독자에게 보내고, 검색엔진(IndexNow)과 AI 도구가 읽을 피드를 갱신합니다.",
     [("notify_email.py", "backend-python/pipeline/publish/notify_email.py"), ("indexnow.py", "backend-python/pipeline/publish/indexnow.py"), ("llms.txt", "")]),
)


def outlet_count() -> int:
    """수집 매체 수. 같은 언론사의 IT 주소("한국경제 IT")는 하나로 센다."""
    feeds = json.loads(FEEDS.read_text(encoding="utf-8"))["feeds"]
    return len({feed["outlet"].removesuffix(" IT") for feed in feeds})


# 지면 이름, 주소, 한 줄 설명
ABOUT_PAGES = (
    ("IT 브리핑", "/it/", "AI·반도체·보안 등 6개 분야의 기사를 요약합니다. 기사마다 언론사, 보도일, 원문 링크가 있습니다."),
    ("종합뉴스·지역", "/regions/", "전국 뉴스와 17개 시도 소식을 분야별로 읽습니다."),
    ("이슈 추적", "/topics/", "진행 중인 사안을 결론이 날 때까지 날짜별로 기록합니다."),
    ("보도 비교", "/compare/", "같은 사안을 두고 매체마다 다르게 쓴 숫자를 나란히 놓습니다."),
    ("경제 지표", "/indicators/", "코스피·환율·유가·기준금리를 기준일과 함께 확인합니다."),
    ("판례·입법", "/law/", "‘전세보증금’ 같은 생활어로 판례를 찾고, 법령의 제안·공포·시행 일정을 봅니다."),
)


def about(issues: list[dict]) -> dict:
    """처음 온 독자가 무엇을 읽을 수 있고 어떻게 믿고 읽는지 한 장으로 안내한다. 만드는 과정은 how()가 맡는다."""
    latest = issues[0]["date"] if issues else ""
    lead = "대한민국 조간은 매일 아침 6시에 발행하는 광고 없는 신문입니다. 뉴스와 숫자를 짧게 읽고, 바로 원문을 확인할 수 있습니다."
    content = ('<header class="discovery-head about-head"><p class="discovery-kicker">서비스 소개</p>'
               '<h1>아침에 한 번,<br>출처와 함께 읽는 조간</h1>'
               f'<p class="discovery-lead">{lead}</p>'
               + actions(button("/", "오늘 신문 보기"), button("/about/how/", "작동 원리", line=True)) + '</header>')
    facts = (("발행", "06:00", "매일 아침 새 호"), ("수집 매체", f"{outlet_count()}곳", "방송·신문·통신·IT 전문지"),
             ("지난 호", f"{len(issues)}개", "날짜별로 다시 읽기"), ("광고", "없음", "가입 없이 무료"))
    content += '<dl class="about-facts">' + "".join(
        f'<div><dt>{name}</dt><dd><strong>{value}</strong><span>{note}</span></dd></div>' for name, value, note in facts) + '</dl>'
    content += ('<section aria-labelledby="pages"><h2 id="pages">무엇을 읽을 수 있나요</h2><ul class="about-grid">'
                + "".join(f'<li><a href="{href}"><h3>{name} <span aria-hidden="true">→</span></h3><p>{text}</p></a></li>' for name, href, text in ABOUT_PAGES)
                + '</ul></section>')
    content += ('<section aria-labelledby="read"><h2 id="read">이렇게 읽습니다</h2><ol class="about-steps">'
                '<li><h3>짧게 훑기</h3><p>제목과 요약으로 오늘의 흐름을 먼저 봅니다.</p></li>'
                '<li><h3>출처 보기</h3><p>어느 매체가 언제 보도했는지, 숫자의 기준일이 언제인지 확인합니다.</p></li>'
                '<li><h3>원문으로 가기</h3><p>기사·통계·판결문 원문을 열어 직접 판단합니다.</p></li></ol></section>')
    content += ('<section aria-labelledby="trust"><h2 id="trust">알고 읽어 주세요</h2><dl class="discovery-facts">'
                '<div><dt>자동 발행</dt><dd>사람이 원문을 대조하기 전의 호는 ‘자동 발행’으로 표시합니다.</dd></div>'
                '<div><dt>AI 요약</dt><dd>여러 언론사 기사를 아침마다 빠르게 간추리려고 기사 요약과 영어 번역에 AI를 씁니다. 정확한 내용은 원문에서 확인해 주세요.</dd></div>'
                '<div><dt>정정</dt><dd>공개 뒤 찾은 오류는 고치기 전후의 값과 이유를 남깁니다.</dd></div>'
                '<div><dt>언론사와의 관계</dt><dd>제휴한 서비스가 아닙니다. 기사의 저작권은 각 언론사에 있고, 요약과 원문 링크를 제공합니다.</dd></div>'
                '<div><dt>내 기록</dt><dd>읽음 표시와 화면 설정은 이 브라우저에만 남습니다. 자세한 내용은 <a href="/about/privacy/">개인정보 처리방침</a>에 있습니다.</dd></div>'
                '</dl></section>')
    # 구독 폼은 배포 환경에 따라 없을 수 있다. 없으면 RSS 단추만 둔다
    mail = reader_panel.newsletter_name() and not reader_panel.newsletter_full()
    intro = "메일이나 RSS로 새 호를 받습니다." if mail else "RSS로 새 호를 받습니다."
    content += (f'<section aria-labelledby="follow"><h2 id="follow">받아보기</h2><p>{intro}</p>'
                + actions(button("#readerEmail", '메일 구독 <span aria-hidden="true">↓</span>') if mail else "",
                          button("/feed.xml", "호별 RSS", line=True), button("/it/feed.xml", "IT RSS", line=True)) + '</section>')
    content += ('<section aria-labelledby="maker"><h2 id="maker">만드는 사람</h2>'
                '<p>기획부터 화면, 발행 자동화까지 한 사람이 만들고 운영합니다. 코드는 공개돼 있습니다.</p>'
                + actions(button("https://minsangkwak.com/projects/korea-jogan.html", "프로젝트 소개", line=True),
                          button(REPO, "GitHub 저장소", line=True)) + '</section>')
    return page("about/index.html", "서비스 소개", lead, content, latest, "about")


def how(issues: list[dict]) -> dict:
    """처음 온 사람과 AI 도구가 3분 안에 구조를 파악하도록 수집에서 공개까지를 한 장에 정리한다."""
    rows = it_rows(issues)
    latest = issues[0]["date"] if issues else ""
    first = issues[-1]["date"] if issues else ""
    lead = "서버·DB 없이 GitHub Actions와 Cloudflare Pages만으로 매일 06시 신문을 만들고 확인하는 과정입니다."
    content = heading("작동 원리", "이 조간은 어떻게 만드나요?", lead,
                      f'공개 {len(issues)}개 호 · IT 기사 {len(rows)}건 · 첫 호 {date_html(first)} · 최신 {date_html(latest)}')
    steps = ""
    for name, time, text, links in HOW_STEPS:
        anchors = " · ".join(
            f'<a href="{esc(REPO + "/blob/main/" + path if path else "/" + label)}">{esc(label)}</a>' for label, path in links)
        steps += f'<li><p class="steps__time">{esc(time)} 예정</p><h3>{esc(name)}</h3><p>{esc(text)}</p><p class="row__meta">{anchors}</p></li>'
    content += (f'<section aria-labelledby="steps"><h2 id="steps">단계별 코드</h2><ol class="how-steps">{steps}</ol>'
                '<p class="row__meta">시각은 한국 시간 기준 예상값입니다. 실제 실행 기록은 GitHub Actions에서 볼 수 있습니다.</p></section>')
    content += (
        '<section aria-labelledby="cost"><h2 id="cost">비용과 한계</h2><dl class="discovery-facts">'
        '<div><dt>운영 비용</dt><dd>Cloudflare Pages·GitHub Actions 무료 범위, 이메일은 무료 한도(100명) 안에서 운영</dd></div>'
        '<div><dt>수집 횟수</dt><dd>하루 1회. 원문 링크 상태도 배포 때 한 번만 확인</dd></div>'
        '<div><dt>독자 설정</dt><dd>읽음 표시·화면 모드·글자 크기는 서버 없이 이 브라우저에만 저장</dd></div>'
        '<div><dt>한계</dt><dd>자동 발행 호는 사람이 원문을 대조하기 전이므로 정정 기록으로 바로잡습니다</dd></div>'
        '</dl></section>')
    content += (
        '<section aria-labelledby="open"><h2 id="open">가져다 쓰기</h2><ul>'
        '<li><a href="/it/today.json">오늘의 IT 한 줄 JSON</a> · 블로그 위젯 <code>&lt;iframe src="https://korea-jogan.com/embed/it/" width="100%" height="260" title="대한민국 조간 IT 브리핑" loading="lazy"&gt;&lt;/iframe&gt;</code></li>'
        '<li><a href="/llms.txt">llms.txt</a> · <a href="/llms-full.txt">최근 IT 요약 전문</a> · <a href="/feed.json">JSON Feed</a> · <a href="/it/feed.xml">IT RSS</a> · <a href="/feed.xml">호별 RSS</a></li>'
        '<li><a href="/api/v1/index.json">공개 읽기 API</a> · <a href="/api/openapi.json">OpenAPI 명세</a></li>'
        f'<li><a href="{REPO}">저장소</a> · 코드 MIT, 글 CC BY 4.0</li></ul></section>')
    return page("about/how/index.html", "작동 원리 · 수집부터 공개까지", lead, with_toc(content), latest, "about")


UPDATES_FILE = Path(__file__).resolve().parents[3] / "project/docs/dev/updates.md"


def table_rows(lines: list[str]) -> list[list[str]]:
    """마크다운 표에서 제목 줄과 구분 줄을 뺀 칸들을 꺼낸다."""
    rows = [[cell.strip() for cell in line.strip().strip("|").split("|")] for line in lines if line.startswith("|")]
    return rows[2:]


def update_notes(text: str) -> list[tuple[str, str, list[list[str]]]]:
    """업데이트 노트의 요약 표를 (기간, 한 줄 요약, 그날의 비교표)로 읽는다. 개발용 상세 설명은 저장소에만 둔다."""
    head, *sections = re.split(r"^## ", text, flags=re.M)
    compare = {}
    for section in sections:
        found = re.match(r"\d{4}\.(\d{2})\.(\d{2})", section)
        if found:
            compare[f"{int(found[1])}월 {int(found[2])}일"] = table_rows(section.splitlines())
    return [(period.replace("\\~", "~"), summary, compare.get(period, [])) for period, summary in table_rows(head.splitlines())]


def update_fields(text: str) -> list[tuple[str, list[tuple[str, str]]]]:
    """"## 분야별 업데이트" 절을 (분야, [(날짜, 한 줄)])로 읽는다."""
    block = re.search(r"^## 분야별 업데이트\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not block:
        return []
    return [(part.split("\n", 1)[0].strip(), re.findall(r"^- ([^:\n]+): (.+)$", part, re.M))
            for part in re.split(r"^### ", block[1], flags=re.M)[1:]]


def updates(issues: list[dict]) -> dict:
    """방문자가 날짜별로 무엇이 바뀌었는지 보는 지면. 원본은 project/docs/dev/updates.md 하나다."""
    latest = issues[0]["date"] if issues else ""
    lead = "바뀐 것을 날짜별로 한 줄씩 적고, 분야별로도 모아 봅니다."
    content = heading("안내", "업데이트 노트", lead, "2026년 10월 19일 첫 공개부터")
    items = ""
    text = UPDATES_FILE.read_text(encoding="utf-8")
    for period, summary, rows in update_notes(text):
        items += f'<li><h2>{esc(period)}</h2><p>{esc(summary)}</p>'
        if rows:
            items += '<dl class="discovery-facts">' + "".join(
                f'<div><dt>{esc(group)}</dt><dd>기존: {esc(before)}<br>추가: {esc(added)}</dd></div>' for group, before, added in rows) + '</dl>'
        items += '</li>'
    fields = "".join(
        f'<section aria-labelledby="field{number}"><h2 id="field{number}">{esc(name)}</h2><ul class="rows">'
        + "".join(row(esc(date), f"<p>{esc(line)}</p>") for date, line in lines) + "</ul></section>"
        for number, (name, lines) in enumerate(update_fields(text), 1))
    # 탭은 스크립트 없이 라디오 단추와 CSS로 바꾼다
    content += ('<div class="up-tabs"><input type="radio" name="up" id="upDate" checked><label for="upDate">날짜별</label>'
                '<input type="radio" name="up" id="upField"><label for="upField">분야별</label>'
                f'<div class="up-panel up-panel--date"><ol class="how-steps">{items}</ol></div>'
                f'<div class="up-panel up-panel--field">{fields}</div></div>')
    content += '<p class="row__meta">뉴스를 모아 발행하는 과정은 <a href="/about/how/">작동 원리</a>에 있습니다.</p>'
    return page("about/updates/index.html", "업데이트 노트 · 날짜별 바뀐 점", lead, content, latest, "about")


def privacy(issues: list[dict]) -> dict:
    """카카오 로그인·방문 측정·이메일 구독으로 받는 정보와 지우는 방법. 로그인 창이 이 주소를 가리킨다."""
    latest = issues[0]["date"] if issues else ""
    lead = "대한민국 조간은 회원 가입이 없습니다. 기사에 이슈 추적을 요청하고 싶을 때만 카카오 로그인을 씁니다."
    content = heading("안내", "개인정보 처리방침", lead, "시행 2026년 12월 10일 · 2026년 12월 22일 방문 측정과 이메일 구독 항목 추가")
    content += (
        '<section aria-labelledby="collect"><h2 id="collect">로그인할 때 받는 정보와 목적</h2><dl class="discovery-facts">'
        '<div><dt>받는 정보</dt><dd>카카오 회원번호, 닉네임, 프로필 사진(선택 동의)</dd></div>'
        '<div><dt>서버에 저장하는 정보</dt><dd>회원번호를 비밀 값으로 변환(HMAC)한 식별자, 사이트 내부 번호, 닉네임, 가입 시각. 회원번호 원문은 저장하지 않습니다</dd></div>'
        '<div><dt>저장하지 않는 정보</dt><dd>프로필 사진은 로그인 상태 화면에 보이려고 이 브라우저에만 두고 서버에 저장하지 않습니다. 이메일·전화번호는 받지 않습니다</dd></div>'
        '<div><dt>함께 남는 기록</dt><dd>내가 표를 준 기사(원문 주소·제목)와 표를 준 시각</dd></div>'
        '<div><dt>목적</dt><dd>한 사람이 기사마다 한 번만 표를 주도록 해 이슈 추적 후보를 정하고, 관리자가 회원별 추적 요청 기록을 관리하는 데 씁니다. 광고·제3자 제공에 쓰지 않습니다</dd></div>'
        '<div><dt>공개 범위</dt><dd>기사별 표 수만 공개합니다. 누가 어떤 기사에 표를 줬는지는 공개하지 않고, 운영자만 관리자 화면에서 닉네임과 함께 봅니다</dd></div>'
        '</dl></section>'
        '<section aria-labelledby="keep"><h2 id="keep">보관과 삭제</h2><ul>'
        '<li>탈퇴하기 전까지 보관합니다. 로그인 정보 창의 "로그인 정보·표 모두 지우기"를 누르면 식별자·닉네임·표가 바로 지워집니다.</li>'
        '<li>카카오 계정의 연결 해제는 카카오 계정 설정의 연결된 서비스 관리에서 할 수 있습니다.</li>'
        '<li>추적 요청은 로그인한 회원만 쓸 수 있습니다. 로그인하지 않으면 위의 로그인 정보는 받지 않습니다.</li>'
        '</ul></section>'
        '<section aria-labelledby="visit"><h2 id="visit">방문 측정(Google Analytics)</h2><ul>'
        '<li>로그인 여부와 관계없이 Google Analytics 4로 방문을 셉니다. 본 화면 주소, 유입 경로, 브라우저·기기 종류, 대략적인 지역, 화면에서 누른 기능이 Google로 전송됩니다.</li>'
        '<li>방문자를 구분하려고 이 브라우저에 쿠키(_ga로 시작)를 둡니다. 로그인 정보와 연결하지 않고, 어떤 기사와 기능이 쓰이는지 파악하는 데만 씁니다.</li>'
        '<li>원하지 않으면 브라우저에서 쿠키를 지우거나 막고, <a href="https://tools.google.com/dlpage/gaoptout?hl=ko" rel="noopener">Google Analytics 차단 부가기능</a>을 쓸 수 있습니다. 막아도 신문은 그대로 읽을 수 있습니다.</li>'
        '</ul></section>'
        '<section aria-labelledby="mail"><h2 id="mail">이메일 구독</h2><ul>'
        '<li>이메일 구독을 신청한 경우에만 이메일 주소를 받으며, 아침 신문을 보내는 데만 씁니다.</li>'
        '<li>주소 보관과 발송은 Buttondown이 맡습니다. 받은 메일의 구독 해지 링크로 언제든 그만둘 수 있습니다.</li>'
        '</ul></section>'
        '<section aria-labelledby="where"><h2 id="where">처리 위탁과 저장 위치</h2><ul>'
        '<li>Cloudflare(Workers·D1): 표 저장과 로그인 처리. 데이터는 아시아·태평양 지역에 두며 국외 서버일 수 있습니다.</li>'
        '<li>카카오: 로그인 인증.</li>'
        '<li>Google(Google Analytics): 방문 측정. 데이터는 국외 서버에 저장될 수 있습니다.</li>'
        '<li>Buttondown: 이메일 구독자 관리와 발송. 데이터는 국외 서버에 저장될 수 있습니다.</li>'
        '</ul></section>'
        '<section aria-labelledby="contact"><h2 id="contact">문의와 삭제 요청</h2><p>개인정보 문의와 기사·사진의 수정이나 삭제 요청은 '
        '<a href="mailto:minsangwork0821@gmail.com">minsangwork0821@gmail.com</a>이나 '
        f'<a href="{REPO}/issues">GitHub 저장소 이슈</a>로 보내 주세요. 이슈는 누구나 볼 수 있으니 개인정보는 메일로 보내 주세요. 서비스 구조는 <a href="/about/how/">작동 원리</a>에 있습니다.</p></section>')
    return page("about/privacy/index.html", "개인정보 처리방침", lead, with_toc(content), latest, "about")

"""발행 전 데이터 검사. 하나라도 실패하면 종료 코드 1로 배포를 멈춘다.

--deploy를 붙이면 배포 규칙을 더한다. 사람이 승인하지 않은 초안(draft) 호가 목록에 있으면 실패한다.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ISSUES = ROOT / "frontend-vanilla-js" / "data" / "issues"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# IT 지면의 분야. 화면의 분야 단추와 보조 호 생성기가 같은 이름을 쓴다
IT_CATS = ("AI", "반도체·기기", "플랫폼·서비스", "보안·개인정보", "통신·정책", "개발·오픈소스")
REGIONS = {
    "서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기",
    "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주",
}
KST = dt.timezone(dt.timedelta(hours=9))
STATUSES = ("prototype", "draft", "published")
# 00시 발행 호는 이 시각(발행일 한국 시간) 뒤에 모은 자료를 담지 않는다
COLLECT_DEADLINE = dt.time(6, 0)
CORRECTION_KEYS = ("date", "issue", "section", "before", "after", "reason")
# 본문을 읽지 않고 제목·링크만 싣는 매체(feeds.json의 titleOnly). 첫 호부터 모든 호를 검사한다
TITLE_ONLY_FROM = "2026-10-19"


def title_only_outlets() -> set[str]:
    path = ROOT / "backend-python" / "pipeline" / "collect" / "feeds.json"
    try:
        return set(json.loads(path.read_text(encoding="utf-8")).get("titleOnly", []))
    except (ValueError, OSError):
        return set()


def check_title_only(name: str, issue: dict, outlets: set[str]) -> list[str]:
    """제목·링크만 싣는 매체의 기사는 본문을 읽은 기사로 실을 수 없다."""
    if issue["date"] < TITLE_ONLY_FROM or not outlets:
        return []
    errors: list[str] = []
    unread: set[str] = set()
    for section in ("national", "it", "regions"):
        for i, it in enumerate((issue.get(section) or {}).get("items", [])):
            if it["outlet"] in outlets:
                unread.add(it["url"])
                if it.get("body_read") is not False:
                    errors.append(f"{name}: {section}[{i}] '{it['outlet']}'는 제목·링크만 싣는 매체 (body_read: false가 아님)")
    for t in issue["themes"]:
        for j, a in enumerate(t["articles"]):
            if a["outlet"] in outlets:
                unread.add(a["url"])
                if a.get("read") is not False:
                    errors.append(f"{name}: 주제 '{t['title']}' 기사[{j}] '{a['outlet']}'는 제목·링크만 싣는 매체 (read: false가 아님)")
    if issue["lead"].get("url") in unread:
        errors.append(f"{name}: lead.url이 제목·링크만 싣는 매체의 기사임")
    return errors


TRACKER_KEYS = ("id", "title", "status", "summary", "label", "sinceLabel", "next", "note")


def check_structure(issue: object, name: str) -> list[str]:
    errors: list[str] = []

    def obj(value, path, fields):
        if not isinstance(value, dict):
            errors.append(f"{name}: {path}는 객체여야 함")
            return
        for key, rule in fields.items():
            optional = key.endswith("?")
            key = key.rstrip("?")
            if optional and key not in value:
                continue
            rule(value.get(key), f"{path}.{key}")

    def text(value, path):
        if not isinstance(value, str) or not value.strip():
            errors.append(f"{name}: {path}는 비어 있지 않은 문자열이어야 함")

    def number(value, path):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            errors.append(f"{name}: {path}는 유한한 숫자여야 함")

    def boolean(value, path):
        if not isinstance(value, bool):
            errors.append(f"{name}: {path}는 참/거짓이어야 함")

    def array(rule, minimum=0):
        def check(value, path):
            if not isinstance(value, list) or len(value) < minimum:
                errors.append(f"{name}: {path}는 최소 {minimum}개 항목을 가진 배열이어야 함")
                return
            for i, item in enumerate(value):
                rule(item, f"{path}[{i}]")
        return check

    def record(fields):
        return lambda value, path: obj(value, path, fields)

    def row(rules):
        def check(value, path):
            if not isinstance(value, list) or len(value) != len(rules):
                errors.append(f"{name}: {path}는 {len(rules)}개 값을 가진 행이어야 함")
                return
            for i, rule in enumerate(rules):
                rule(value[i], f"{path}[{i}]")
        return check

    def date(value, path):
        try:
            if not isinstance(value, str) or not DATE_RE.fullmatch(value):
                raise ValueError
            dt.date.fromisoformat(value)
        except ValueError:
            errors.append(f"{name}: {path} 날짜 오류")

    def article_date(value, path):
        if value != "":
            date(value, path)

    def summaries(value, path):
        if not isinstance(value, dict) or any(not isinstance(v, str) for v in value.values()):
            errors.append(f"{name}: {path}는 시도별 문자열 객체여야 함")

    source = record({"name": text, "url": text})
    kv = record({"k": text, "v": text})
    article = record({"title": text, "outlet": text, "url": text, "date": article_date})
    diff = record({"q": text, "a": text, "cols": array(text, 1), "rows": array(array(text, 1), 1)})
    step = record({"d": date, "t": text})
    progress = record({"label": text, "since": date, "sinceLabel": text, "start": date, "end": date, "steps": array(step, 1), "next": text, "note": text})
    theme = record({"id": text, "title": text, "period": text, "summary": array(text, 1), "keywords": array(text, 1), "articles": array(article, 1), "diffs?": array(diff), "progress?": progress})
    news = record({"title": text, "outlet": text, "url": text, "date": date, "summary": text, "cat": text, "figures?": array(text)})
    obj(issue, "issue", {
        "date": date,
        "lead": record({"kicker": text, "headline": text, "standfirst": text, "meta": text, "url?": text, "facts": array(record({"t": text, "v": text, "m": text}), 1)}),
        "briefs": array(record({"k": text, "m": text, "href": text, "dday?": date}), 1),
        "nums": array(record({"k": text, "v": text, "dir": text, "d": text, "ref": text, "grade": text, "src": source}), 1),
        "themes": array(theme, 1),
        "items": array(record({"k": text, "v": number, "y": text}), 1),
        "industries": array(record({"name": text, "sum": text, "f": array(row([text, text, text])), "news": row([text, text, text])})),
        "debt": array(row([number, number, number, text]), 1),
        "trade": record({"intro": text, "stats": array(record({"k": text, "v": text, "d": text, "dir": text}), 1), "src": text, "oct": record({"q": text, "a": text})}),
        "fiscal": record({"monthly": array(kv), "summary": array(kv), "outlook": array(kv), "monthlySrc": text, "outlookSrc": text, "debtSrc": text}),
        "nps": record({"kv": array(kv), "reform": array(kv), "src": text, "reformSrc": text, "alloc": array(record({"a": text, "amt": text, "s": number}), 1)}),
        "agenda": array(record({"day": text, "cat": text, "t": text})),
        "agendaSrc": text,
        "limits": array(text),
        "review?": record({"by": text, "at": text, "auto?": boolean}),
        "late?": record({"reason": text, "cutoff": text}),
        "national?": record({"flow": array(text), "items": array(news)}),
        "it?": record({"flow": array(text), "items": array(news)}),
        "regions?": record({"summary": summaries, "items": array(news)}),
    })
    if errors:
        return errors
    # 머리기사 원문 주소는 이 호가 실은 기사여야 한다(다른 기사의 사진·출처가 붙지 않게)
    lead_url = issue["lead"].get("url")
    if lead_url is not None:
        listed = {a["url"] for t in issue["themes"] for a in t["articles"]}
        listed |= {a["url"] for part in ("national", "it") for a in (issue.get(part) or {}).get("items", [])}
        if not lead_url.startswith("https://") or lead_url not in listed:
            errors.append(f"{name}: lead.url은 이 호의 주제·종합·IT 기사 주소여야 함")
    ids = [t["id"] for t in issue["themes"]]
    if len(ids) != len(set(ids)):
        errors.append(f"{name}: themes.id 중복")
    for i, theme in enumerate(issue["themes"]):
        for j, diff in enumerate(theme.get("diffs", [])):
            if any(len(r) != len(diff["cols"]) for r in diff["rows"]):
                errors.append(f"{name}: themes[{i}].diffs[{j}] 열과 행 길이 불일치")
    return errors


def check_issue(path: Path) -> list[str]:
    errors: list[str] = []
    name = path.name
    try:
        issue = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        return [f"{name}: JSON 읽기 실패 ({type(exc).__name__})"]
    # 필수 항목·형식(비어 있지 않은 글자, 날짜, 최소 개수)은 check_structure 한 곳에서 본다. 아래는 그 밖의 의미 규칙만 본다
    errors.extend(check_structure(issue, name))
    if errors:
        return errors

    if f"{issue['date']}.json" != name:
        errors.append(f"{name}: date 값과 파일 이름이 맞지 않음")
        return errors

    errors.extend(check_status(name, issue))
    errors.extend(check_title_only(name, issue, title_only_outlets()))

    # 실패 메시지는 고칠 필드와 현재 값을 바로 가리킨다
    for i, m in enumerate(issue["nums"]):
        where = f"{name}: nums[{i}] '{m['k']}'"
        if not m["src"]["url"].startswith("https://"):
            errors.append(f"{where} src.url은 https:// 원문 링크여야 함 (현재 '{m['src']['url']}')")
        if m["dir"] not in ("up", "down", "flat"):
            errors.append(f"{where} dir 값은 up/down/flat만 허용 (현재 '{m['dir']}')")

    for t in issue["themes"]:
        for j, a in enumerate(t["articles"]):
            if not a["url"].startswith("https://"):
                errors.append(f"{name}: 주제 '{t.get('title')}' 기사[{j}] 링크 누락")

    for i, it in enumerate(issue["items"]):
        if it["v"] <= 0:
            errors.append(f"{name}: items[{i}] '{it.get('k')}' 금액 오류")

    # 국가채무는 연도 오름차순, 금액·비율은 상식 범위 안이어야 한다
    years = [row[0] for row in issue["debt"]]
    if years != sorted(years):
        errors.append(f"{name}: debt 연도 순서 오류")
    for row in issue["debt"]:
        year, amount, ratio, _kind = row
        if not (100 <= amount <= 5000) or not (10 <= ratio <= 150):
            errors.append(f"{name}: debt {year} 값이 정상 범위를 벗어남")

    # 전국·IT·지역 뉴스는 https 원문 링크만 싣는다. IT는 분야 이름, 지역은 17개 시도 이름까지 본다
    for section in ("national", "it", "regions"):
        for i, it in enumerate(issue.get(section, {}).get("items", [])):
            if section == "it" and it["cat"] not in IT_CATS:
                errors.append(f"{name}: it[{i}] 분야 이름 오류 '{it['cat']}'")
            if section == "regions" and it.get("region") not in REGIONS:
                errors.append(f"{name}: regions[{i}] 시도 이름 오류 '{it.get('region')}'")
            if not it["url"].startswith("https://"):
                errors.append(f"{name}: {section}[{i}] 링크 누락")

    return errors


def check_status(name: str, issue: dict) -> list[str]:
    """호 상태와 승인 기록, 수집 시각을 본다."""
    errors: list[str] = []
    status = issue.get("status")
    if status not in STATUSES:
        errors.append(f"{name}: status는 {'/'.join(STATUSES)} 중 하나여야 함")
        return errors
    if status != "published":
        return errors

    # 공개 호는 누가 언제 머리기사와 핵심 숫자를 확인했는지 남아 있어야 한다
    review = issue.get("review") or {}
    if not str(review.get("by", "")).strip():
        errors.append(f"{name}: published 호에 review.by(승인한 사람) 없음")
    try:
        dt.datetime.fromisoformat(str(review.get("at")))
    except ValueError:
        errors.append(f"{name}: published 호의 review.at이 ISO 8601 시각이 아님")

    try:
        collected = dt.datetime.fromisoformat(str(issue.get("collectedAt")))
    except ValueError:
        errors.append(f"{name}: published 호의 collectedAt이 ISO 8601 시각이 아님")
        return errors
    if collected.tzinfo is None:
        errors.append(f"{name}: collectedAt에 시간대(+09:00)가 없음")
        return errors
    day = dt.date.fromisoformat(issue["date"])
    deadline = dt.datetime.combine(day, COLLECT_DEADLINE, KST)
    if collected > deadline:
        errors.extend(check_late(name, issue, day, collected))
    return errors


def check_late(name: str, issue: dict, day: dt.date, collected: dt.datetime) -> list[str]:
    """06시를 넘겨 모은 호는 늦은 이유와 자료 기준 시각(전날 23:59 이전)을 남긴 경우에만 공개한다."""
    late = issue.get("late") or {}
    if not str(late.get("reason", "")).strip():
        return [f"{name}: collectedAt이 발행일 {COLLECT_DEADLINE:%H:%M}(한국 시간)보다 늦음. 늦게 모았다면 late.reason과 late.cutoff를 남김"]
    try:
        cutoff = dt.datetime.fromisoformat(str(late.get("cutoff")))
    except ValueError:
        return [f"{name}: late.cutoff가 ISO 8601 시각이 아님"]
    if cutoff.tzinfo is None:
        return [f"{name}: late.cutoff에 시간대(+09:00)가 없음"]
    errors: list[str] = []
    # 늦게 모아도 조간 기준은 그대로 전날 자정 전 자료다
    if cutoff >= dt.datetime.combine(day, dt.time(0, 0), KST):
        errors.append(f"{name}: late.cutoff가 발행일 0시 이후. 조간에는 그날 자료를 넣지 않음")
    if collected >= dt.datetime.combine(day + dt.timedelta(days=1), dt.time(0, 0), KST):
        errors.append(f"{name}: collectedAt이 발행일을 넘김. 늦은 수집도 발행일 안에서만 공개함")
    return errors


def read_items(path: Path) -> dict | None:
    """items 배열을 가진 JSON 객체. 읽지 못하거나 꼴이 다르면 None."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return None
    return data if isinstance(data, dict) and isinstance(data.get("items"), list) else None


def check_trackers() -> list[str]:
    """추적 사안은 제목·상태·기간·단계가 있어야 하고, 날짜와 링크 꼴이 맞아야 한다."""
    path = ROOT / "frontend-vanilla-js" / "data" / "trackers.json"
    if not path.exists():
        return []
    data = read_items(path)
    if data is None:
        return ["trackers.json 형식 오류"]
    errors: list[str] = []
    if not DATE_RE.match(str(data.get("updated", ""))):
        errors.append("trackers.json: updated 날짜 형식 오류")
    for i, item in enumerate(data["items"]):
        where = f"trackers.json: items[{i}]"
        if not isinstance(item, dict):
            errors.append(f"{where} 객체가 아님")
            continue
        missing = [k for k in TRACKER_KEYS if not str(item.get(k, "")).strip()]
        if missing:
            errors.append(f"{where} {', '.join(missing)} 없음")
        if "trackingKeywords" in item:
            groups = item["trackingKeywords"]
            required = {"subject", "case", "procedure"}
            if not isinstance(groups, dict) or not required.issubset(groups) or groups.keys() - required - {"exact", "exclude"}:
                errors.append(f"{where}.trackingKeywords 당사자·사건·절차 키워드 그룹 형식 오류")
            elif any(not isinstance(words, list) or not words or
                     any(not isinstance(word, str) or not word.strip() for word in words)
                     for words in groups.values()):
                errors.append(f"{where}.trackingKeywords 키워드는 비어 있지 않은 문자열 배열이어야 함")
        for key in (("since",) if item.get("periodUnknown") is True else ("since", "start", "end")):
            if not DATE_RE.match(str(item.get(key, ""))):
                errors.append(f"{where}.{key} 날짜 형식 오류")
        if item.get("periodUnknown") is True and (item.get("start") or item.get("end")):
            errors.append(f"{where}: 미확정 기간에 시작·종료일을 넣을 수 없음")
        phases = item.get("phases")
        if phases is not None:
            phase = item.get("phaseIndex")
            if not isinstance(phases, list) or len(phases) < 2 or any(not isinstance(x, str) or not x.strip() for x in phases):
                errors.append(f"{where}.phases 형식 오류")
            elif type(phase) is not int or not 0 <= phase < len(phases):
                errors.append(f"{where}.phaseIndex 범위 오류")
        steps = item.get("steps")
        if not isinstance(steps, list) or not steps:
            errors.append(f"{where}.steps 비어 있음")
            continue
        for j, st in enumerate(steps):
            if not isinstance(st, dict) or not str(st.get("t", "")).strip():
                errors.append(f"{where}.steps[{j}] 내용 없음")
                continue
            # 아직 날짜가 없는 단계는 빈 값으로 두고 화면에 '예정'으로 적는다
            if str(st.get("d", "")) and not DATE_RE.match(str(st["d"])):
                errors.append(f"{where}.steps[{j}].d 날짜 형식 오류")
        for j, link in enumerate(item.get("links") or []):
            if not isinstance(link, dict) or not str(link.get("url", "")).startswith("https://") or not DATE_RE.match(str(link.get("date", ""))):
                errors.append(f"{where}.links[{j}] 주소나 날짜 오류")
    return errors


def check_corrections(dates: list[str]) -> list[str]:
    """정정 기록은 항목마다 무엇을 왜 고쳤는지가 있고, 있는 호를 가리켜야 한다."""
    path = ROOT / "frontend-vanilla-js" / "data" / "corrections.json"
    if not path.exists():
        return ["corrections.json 파일 없음"]
    data = read_items(path)
    if data is None:
        return ["corrections.json 형식 오류"]
    errors: list[str] = []
    for i, c in enumerate(data["items"]):
        if not isinstance(c, dict):
            errors.append(f"corrections.json: items[{i}] 객체가 아님")
            continue
        missing = [k for k in CORRECTION_KEYS if not str(c.get(k, "")).strip()]
        if missing:
            errors.append(f"corrections.json: items[{i}] {', '.join(missing)} 없음")
            continue
        if not DATE_RE.match(c["date"]) or c["issue"] not in dates:
            errors.append(f"corrections.json: items[{i}] 날짜 형식 오류이거나 없는 호 '{c['issue']}'")
    return errors


def check_english(dates: list[str]) -> list[str]:
    """영어 번역본(data/issues/en/YYYY-MM-DD.json)의 꼴만 본다. 번역 품질과 빠진 칸은 막지 않는다(빠지면 한국어가 보인다)."""
    errors: list[str] = []
    folder = ISSUES / "en"
    if not folder.is_dir():
        return errors
    for path in sorted(folder.glob("*.json")):
        name = f"en/{path.name}"
        # 목록에 없는 호의 번역본은 빌드가 쓰지 않으므로 보지 않는다
        if path.stem not in dates:
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (ValueError, OSError) as exc:
            errors.append(f"{name}: JSON 읽기 실패 ({exc})")
            continue
        if not isinstance(data, dict) or data.get("date") != path.stem:
            errors.append(f"{name}: date가 파일 이름과 다름")
            continue
        articles = data.get("articles", {})
        if not isinstance(articles, dict):
            errors.append(f"{name}: articles는 원문 주소 → {{title, summary}} 객체여야 함")
            continue
        for url, item in articles.items():
            if not isinstance(item, dict) or not all(isinstance(item.get(k, ""), str) for k in ("title", "summary")):
                errors.append(f"{name}: articles[{url}]의 title·summary는 문자열이어야 함")
            elif "<" in item.get("title", "") + item.get("summary", ""):
                errors.append(f"{name}: articles[{url}]에 '<'를 쓰지 않음")
        for key in ("briefs", "nums", "agenda"):
            if not isinstance(data.get(key, []), list):
                errors.append(f"{name}: {key}는 배열이어야 함(한국어 호와 같은 순서)")
        errors.extend(check_english_pair(name, data, ISSUES / path.name))
        if not isinstance((data.get("regions") or {}).get("summary", {}), dict):
            errors.append(f"{name}: regions.summary는 시도 이름 → 요약 객체여야 함")
    return errors


def check_english_pair(name: str, data: dict, korean: Path) -> list[str]:
    """번역본은 순서와 원문 주소로 한국어 호에 덧씌운다. 어긋나면 다른 항목의 글이 보이므로 막는다."""
    try:
        issue = json.loads(korean.read_text(encoding="utf-8"))
        urls = {a["url"] for t in issue["themes"] for a in t["articles"]}
        urls |= {a["url"] for part in ("it", "national", "regions") for a in (issue.get(part) or {}).get("items", [])}
        sizes = {key: len(issue[key]) for key in ("briefs", "nums", "agenda")}
        facts = len(issue["lead"]["facts"])
    except (OSError, ValueError, KeyError, TypeError):
        # 한국어 호의 문제는 check_issue가 알린다
        return []
    errors = []
    unknown = sorted(set(data.get("articles") or {}) - urls)
    if unknown:
        errors.append(f"{name}: articles에 이 호에 없는 원문 주소 {len(unknown)}개 (예: {unknown[0]})")
    english_facts = (data.get("lead") or {}).get("facts") or []
    for key, size, rows in [*((key, size, data.get(key) or []) for key, size in sizes.items()), ("lead.facts", facts, english_facts)]:
        # 비워 두면 한국어가 보이므로 허용하고, 개수가 다른 것만 막는다
        if isinstance(rows, list) and rows and len(rows) != size:
            errors.append(f"{name}: {key} 개수가 한국어 호와 다름 ({len(rows)} != {size})")
    return errors


def main(argv: list[str] | None = None) -> int:
    deploy = "--deploy" in (argv if argv is not None else sys.argv[1:])
    try:
        index = json.loads((ISSUES / "index.json").read_text(encoding="utf-8"))
        if not isinstance(index, dict) or not isinstance(index.get("issues"), list) or not index["issues"]:
            raise ValueError("issues 배열 누락")
        for date in [index.get("latest"), *index["issues"]]:
            if not isinstance(date, str) or not DATE_RE.fullmatch(date):
                raise ValueError("호 날짜 형식 오류")
            dt.date.fromisoformat(date)
        if len(index["issues"]) != len(set(index["issues"])):
            raise ValueError("호 날짜 중복")
    except (ValueError, OSError) as exc:
        print(f"검사 실패: index.json ({exc})")
        return 1
    errors: list[str] = []
    if index["latest"] not in index["issues"]:
        errors.append("index.json: latest가 issues 목록에 없음")
    for date in index["issues"]:
        path = ISSUES / f"{date}.json"
        if not path.exists():
            errors.append(f"index.json: {date}.json 파일 없음")
            continue
        issue_errors = check_issue(path)
        errors.extend(issue_errors)
        if deploy and not issue_errors and json.loads(path.read_text(encoding="utf-8")).get("status") == "draft":
            errors.append(f"{date}.json: 승인 전 초안(draft)은 배포하지 않음. backend-python/pipeline/publish/approve.py로 승인한 뒤 올림")
    errors.extend(check_corrections(index["issues"]))
    errors.extend(check_trackers())
    errors.extend(check_english(index["issues"]))

    if errors:
        print("검사 실패")
        for e in errors:
            print(" -", e)
        return 1
    print(f"검사 통과: {len(index['issues'])}개 호" + (" (배포 규칙 포함)" if deploy else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())

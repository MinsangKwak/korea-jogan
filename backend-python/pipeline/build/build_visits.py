"""GA4에서 지난 30일 방문 숫자를 받아 공개 사이트에 싣지 않는 visits.json을 만든다.

사용
  python backend-python/pipeline/build/build_visits.py --reuse   # 직전 실행의 Actions 아티팩트가 어제까지면 그대로 쓴다
  GA4_ACCESS_TOKEN=... python backend-python/pipeline/build/build_visits.py --fetch

원칙
- 운영 지표라 공개 사이트에 싣지 않는다. 파일은 RUNNER_TEMP에 만들고 Actions 아티팩트(visits)로만 보관한다.
- 공개 저장소의 실행 로그·작업 요약에는 숫자를 쓰지 않는다. 공개 저장소의 아티팩트는 GitHub에 로그인한 사용자면 내려받을 수 있다. 그래서 날짜별 합계만 담는다.
- GA4 조회는 하루 한 번만 한다. 배포는 평일 매시 돌지만, 직전 아티팩트가 이미 어제까지 담고 있으면 다시 묻지 않는다.
- 개인을 식별하는 값은 담지 않는다. 날짜별 합계, 어제 많이 본 주소 5개, 최근 14일 많이 본 주소 20개, 최근·직전 7일 유입 경로별 합계만 둔다.
- 실패해도 조간 배포는 막지 않는다. 워크플로에서 continue-on-error로 돌린다.
"""
from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(os.environ.get("RUNNER_TEMP") or tempfile.gettempdir()) / "visits.json"
ARTIFACT = "visits"
HOST = "korea-jogan.com"
PROPERTY = "559927668"
REPORT_URL = f"https://analyticsdata.googleapis.com/v1beta/properties/{PROPERTY}:batchRunReports"
KST = dt.timezone(dt.timedelta(hours=9))
DAYS = 30
PAGE_DAYS = 14


def yesterday(now: dt.datetime) -> str:
    return (now.astimezone(KST).date() - dt.timedelta(days=1)).isoformat()


def report_body() -> dict:
    host = {"filter": {"fieldName": "hostName", "stringFilter": {"matchType": "EXACT", "value": HOST}}}
    metrics = [{"name": "screenPageViews"}, {"name": "activeUsers"}, {"name": "sessions"}]
    return {"requests": [
        {"dateRanges": [{"startDate": f"{DAYS}daysAgo", "endDate": "yesterday"}], "dimensionFilter": host,
         "dimensions": [{"name": "date"}], "metrics": metrics,
         "orderBys": [{"dimension": {"dimensionName": "date"}}], "keepEmptyRows": True, "limit": "100"},
        # 주소·날짜별 조회수 한 번으로 어제 상위 5개와 최근 14일 상위 20개를 함께 만든다
        {"dateRanges": [{"startDate": f"{PAGE_DAYS}daysAgo", "endDate": "yesterday"}], "dimensionFilter": host,
         "dimensions": [{"name": "pagePath"}, {"name": "date"}], "metrics": [{"name": "screenPageViews"}],
         "orderBys": [{"metric": {"metricName": "screenPageViews"}, "desc": True}], "limit": "10000"},
        channels("7daysAgo", "yesterday"),
        channels("14daysAgo", "8daysAgo"),
        {"dateRanges": [{"startDate": "7daysAgo", "endDate": "yesterday"}], "dimensionFilter": host,
         "dimensions": [{"name": "sessionSource"}], "metrics": [{"name": "sessions"}],
         "orderBys": [{"metric": {"metricName": "sessions"}, "desc": True}], "limit": "10"},
    ]}


# 유입 경로는 GA4 기본 채널 그룹(Organic Search·Direct·Referral·Organic Social 등)으로 묶는다
def channels(start: str, end: str) -> dict:
    host = {"filter": {"fieldName": "hostName", "stringFilter": {"matchType": "EXACT", "value": HOST}}}
    return {"dateRanges": [{"startDate": start, "endDate": end}], "dimensionFilter": host,
            "dimensions": [{"name": "sessionDefaultChannelGroup"}], "metrics": [{"name": "sessions"}, {"name": "activeUsers"}],
            "orderBys": [{"metric": {"metricName": "sessions"}, "desc": True}], "limit": "20"}


def channel_rows(report: dict) -> list[dict]:
    return [{"channel": row["dimensionValues"][0]["value"], "sessions": int(row["metricValues"][0]["value"]),
             "users": int(row["metricValues"][1]["value"])} for row in report.get("rows", [])]


def to_visits(data: dict, now: dt.datetime) -> dict:
    """batchRunReports 응답을 visits.json 꼴로 바꾼다. 응답에 빠진 날은 0으로 채운다."""
    daily_report, pages_report, *source_reports = data["reports"]
    found = {}
    for row in daily_report.get("rows", []):
        raw = row["dimensionValues"][0]["value"]
        views, users, sessions = (int(m["value"]) for m in row["metricValues"])
        found[f"{raw[:4]}-{raw[4:6]}-{raw[6:]}"] = {"views": views, "users": users, "sessions": sessions}
    end = dt.date.fromisoformat(yesterday(now))
    days = []
    for back in range(DAYS - 1, -1, -1):
        day = (end - dt.timedelta(days=back)).isoformat()
        days.append({"date": day, **found.get(day, {"views": 0, "users": 0, "sessions": 0})})
    last = end.strftime("%Y%m%d")
    yesterday_views, period_views = Counter(), Counter()
    for row in pages_report.get("rows", []):
        path = row["dimensionValues"][0]["value"]
        views = int(row["metricValues"][0]["value"])
        period_views[path] += views
        # 옛 응답(주소만, 어제 하루)은 날짜 차원이 없어 모두 어제로 본다
        if len(row["dimensionValues"]) < 2 or row["dimensionValues"][1]["value"] == last:
            yesterday_views[path] += views
    rank = lambda counter, n: [{"path": path, "views": views} for path, views in
                               sorted(counter.items(), key=lambda item: (-item[1], item[0]))[:n]]
    pages = rank(yesterday_views, 5)
    sources = {}
    if len(source_reports) == 3:
        last, previous, by_source = source_reports
        sources = {
            "last7": channel_rows(last),
            "prev7": channel_rows(previous),
            "topSourcesLast7": [{"source": row["dimensionValues"][0]["value"], "sessions": int(row["metricValues"][0]["value"])}
                                for row in by_source.get("rows", [])],
        }
    return {
        "updatedAt": now.astimezone(KST).isoformat(timespec="minutes"),
        "through": end.isoformat(),
        "source": "Google Analytics 4 · korea-jogan.com · 하루 1회 집계",
        "note": "views는 페이지 조회수, topPages14d는 어제까지 14일 동안 많이 본 주소 20개, users는 활성 사용자, sessions는 방문(세션) 수. sources.last7·prev7은 어제까지 7일과 그 앞 7일의 유입 경로(GA4 기본 채널 그룹)별 방문. 자동화·운영자 브라우저는 세지 않는다.",
        "days": days,
        "topPagesYesterday": pages,
        "topPages14d": rank(period_views, 20),
        "sources": sources,
    }


class _KeepRedirect(urllib.request.HTTPRedirectHandler):
    """아티팩트 내려받기는 저장소 주소로 리디렉션된다. 토큰을 그쪽에 넘기지 않도록 직접 따라간다."""

    def redirect_request(self, *args, **kwargs):
        return None


def previous_visits() -> dict | None:
    """직전 실행이 남긴 visits 아티팩트를 읽는다. 없거나 만료됐으면 None."""
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY")
    if not token or not repo:
        print("GITHUB_TOKEN이 없어 직전 방문 숫자를 읽지 않습니다.")
        return None
    auth = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json"}
    try:
        listing = urllib.request.Request(
            f"https://api.github.com/repos/{repo}/actions/artifacts?name={ARTIFACT}&per_page=5", headers=auth)
        with urllib.request.urlopen(listing, timeout=20) as response:
            artifacts = [a for a in json.load(response).get("artifacts", []) if not a.get("expired")]
        if not artifacts:
            print("보관된 방문 숫자 아티팩트가 없습니다.")
            return None
        opener = urllib.request.build_opener(_KeepRedirect)
        try:
            opener.open(urllib.request.Request(artifacts[0]["archive_download_url"], headers=auth), timeout=20)
            return None
        except urllib.error.HTTPError as redirect:
            location = redirect.headers.get("Location")
            if redirect.code not in (301, 302, 303, 307, 308) or not location:
                raise
        with urllib.request.urlopen(location, timeout=30) as response:
            archive = zipfile.ZipFile(io.BytesIO(response.read()))
        return json.loads(archive.read("visits.json").decode("utf-8"))
    except Exception as error:
        print("직전 방문 숫자를 읽지 못했습니다:", type(error).__name__)
        return None


def write(visits: dict, out: Path = OUT) -> None:
    out.write_text(json.dumps(visits, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def set_output(need: bool) -> None:
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(f"need={'true' if need else 'false'}\n")


def report(visits: dict) -> None:
    # 공개 저장소의 실행 로그는 누구나 읽으므로 숫자는 남기지 않고 기준일만 적는다
    print(f"방문 숫자 {visits['through']}까지 준비 · 값은 visits 아티팩트에만 보관")


def reuse(now: dt.datetime, fetch_previous=previous_visits, out: Path = OUT) -> bool:
    """직전 아티팩트를 다시 쓰고, 오늘 GA4를 새로 물어야 하는지 돌려준다."""
    previous = fetch_previous()
    if previous and isinstance(previous.get("days"), list):
        write(previous, out)
        report(previous)
    # 최근 14일 인기 주소(topPages14d)가 없는 옛 파일이면 같은 날이라도 한 번 더 받는다
    fresh = bool(previous) and previous.get("through") == yesterday(now) and "topPages14d" in previous
    print("어제까지 담긴 파일을 그대로 씁니다." if fresh else "GA4에서 새로 받아야 합니다.")
    return not fresh


def fetch(token: str) -> dict:
    body = json.dumps(report_body()).encode("utf-8")
    request = urllib.request.Request(REPORT_URL, data=body, method="POST",
                                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--reuse", action="store_true")
    mode.add_argument("--fetch", action="store_true")
    args = parser.parse_args(argv)
    now = dt.datetime.now(KST)
    if args.reuse:
        set_output(reuse(now))
        return 0
    token = os.environ.get("GA4_ACCESS_TOKEN")
    if not token:
        print("GA4_ACCESS_TOKEN이 없어 방문 숫자를 만들지 않습니다.")
        return 0
    visits = to_visits(fetch(token), now)
    write(visits)
    report(visits)
    return 0


if __name__ == "__main__":
    sys.exit(main())

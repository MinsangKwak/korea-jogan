"""독자 추적 요청 집계(backend-worker /tally)를 한 번 읽어 frontend-vanilla-js/data/favorites.json을 만든다.

사용: python backend-python/pipeline/build/build_favorites.py
배포 워크플로가 배포 때 한 번 돌린다. 저장소에는 올리지 않고 배포 파일에만 넣는다.

원칙
- FAVORITES_TALLY_TOKEN이 없으면 아무것도 만들지 않고 0으로 끝난다. 화면은 파일이 없으면 숫자 없이 동작한다.
- 공개 파일에는 기사별 표 수와 후보 상태만 싣는다. 누가 눌렀는지는 API에도 없다.
- 관리자가 '새 추적으로' 승인한 후보(approved)는 다음 일일 초안이 추적 카드 초안을 쓸 때 참고한다.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import re
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_security import FAVORITES_API, safe_url  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "frontend-vanilla-js" / "data" / "favorites.json"
KEY = re.compile(r"^[0-9a-f]{16}$")
TRACKER = re.compile(r"^[a-z0-9-]{1,60}$")
PUBLIC_STATUSES = ("pending", "approved")
TITLE_MAX = 200
CANDIDATE_MAX = 20


def fetch_tally(token: str, timeout: int = 20) -> dict:
    request = urllib.request.Request(FAVORITES_API + "/tally", headers={"Authorization": f"Bearer {token}", "User-Agent": "korea-jogan-build"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)


def whole(value, low: int, high: int, default: int) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high else default


def build(tally: dict, now: dt.datetime) -> dict:
    """API 응답을 검사해 공개해도 되는 값만 남긴다."""
    threshold = whole(tally.get("threshold"), 1, 100, 5)
    window = whole(tally.get("window_days"), 1, 90, 14)
    counts: dict[str, int] = {}
    candidates = []
    half = math.ceil(threshold / 2)
    for row in tally.get("stories") or []:
        if not isinstance(row, dict) or not KEY.match(str(row.get("key", ""))):
            continue
        count = whole(row.get("count"), 0, 10**6, 0)
        if count:
            counts[row["key"]] = count
        status = row.get("status") if row.get("status") in ("pending", "approved", "merged", "held") else "pending"
        url = safe_url(row.get("url"))
        title = str(row.get("title") or "").strip()[:TITLE_MAX]
        if status in PUBLIC_STATUSES and url and title and (status == "approved" or count >= half):
            candidates.append({"key": row["key"], "title": title, "url": url, "count": count, "status": status})
    candidates.sort(key=lambda item: (item["status"] != "approved", -item["count"]))
    trackers = {name: whole(value, 1, 10**6, 0) for name, value in (tally.get("trackers") or {}).items() if TRACKER.match(str(name))}
    return {
        "updated": now.isoformat(timespec="minutes"),
        "note": "카카오 로그인 사용자 표만 셉니다. 하루 상한을 넘긴 표와 가입 24시간 안의 표는 빠집니다.",
        "threshold": threshold,
        "window_days": window,
        "counts": counts,
        "trackers": {name: value for name, value in trackers.items() if value},
        "candidates": candidates[:CANDIDATE_MAX],
    }


def main() -> int:
    token = os.environ.get("FAVORITES_TALLY_TOKEN", "").strip()
    if not token:
        print("FAVORITES_TALLY_TOKEN이 없어 추적 요청 집계를 건너뜁니다.")
        return 0
    data = build(fetch_tally(token), dt.datetime.now(dt.timezone(dt.timedelta(hours=9))))
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    approved = [item["title"] for item in data["candidates"] if item["status"] == "approved"]
    print(f"추적 요청 집계: 기사 {len(data['counts'])}건, 후보 {len(data['candidates'])}건, 새 추적 승인 {len(approved)}건")
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY", "")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as handle:
            handle.write(summary(data))
    return 0


def summary(data: dict) -> str:
    """배포 실행 요약(GitHub Actions)에 추적 요청 받은 기사와 승인할 후보를 적는다. 일일 발행 보고가 이 값을 옮긴다."""
    # 제목은 독자 브라우저가 보낸 값이라 마크다운·HTML 기호를 지운다
    clean = lambda value: re.sub(r"[\[\]()<>*_`#|!]", "", value)
    lines = ["## 독자 추적 요청", "", f"기준 {data['threshold']}표 · 최근 {data['window_days']}일 · 추적 요청 받은 기사 {len(data['counts'])}건", ""]
    reached = [item for item in data["candidates"] if item["status"] == "pending" and item["count"] >= data["threshold"]]
    if reached:
        lines += ["**승인 대기** (관리자 화면 /admin/#favTitle)", ""] + [f"- {clean(item['title'])} ({item['count']}표)" for item in reached] + [""]
    rest = [item for item in data["candidates"] if item not in reached]
    if rest:
        lines += ["**모으는 중·승인됨**", ""] + [f"- {clean(item['title'])} ({item['count']}/{data['threshold']}, {'승인됨' if item['status'] == 'approved' else '모으는 중'})" for item in rest] + [""]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    sys.exit(main())

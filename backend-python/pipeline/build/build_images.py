"""최신 호 기사마다 원문이 공개한 대표 사진(og:image) 주소를 모아 data/images.json을 만든다.

사용: python backend-python/pipeline/build/build_images.py [--cache 이전 images.json]
- 사진 파일은 내려받거나 다시 호스팅하지 않는다. 언론사가 공유용으로 내건 주소만 적는다.
- 원문 페이지는 robots.txt가 허용할 때만 한 번 읽고, 앞부분(meta가 있는 head)만 본다.
- 직전 배포의 images.json을 캐시로 받아 새 주소만 읽는다. 배포가 하루 여러 번이어도 원문 요청은 새 기사 수만큼이다.
- 이슈 추적(trackers.json) 관련 기사 주소도 함께 모아 /topics/ 사진 칸에 쓴다.
- 지난 호마다 머리기사 원문 주소도 모아 /archive/ 사진 칸에 쓴다.
- 사진을 못 찾은 기사는 화면이 기하학 패턴 그림을 대신 그린다.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import urllib.parse
import urllib.request
import urllib.robotparser
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PUBLIC = ROOT / "frontend-vanilla-js"
ISSUES = PUBLIC / "data" / "issues"
OUT = PUBLIC / "data" / "images.json"
USER_AGENT = "korea-jogan-rss/1.0 (+https://github.com/MinsangKwak/korea-jogan)"
TIMEOUT = 10
HEAD_BYTES = 300_000
META = re.compile(r"<meta\b[^>]*>", re.I)
ATTR = re.compile(r'([a-zA-Z:-]+)\s*=\s*("([^"]*)"|\'([^\']*)\')')
KEYS = ("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src")
# 사이트 기본 로고처럼 기사와 무관한 공용 그림은 쓰지 않는다
GENERIC = re.compile(r"(logo|default|noimage|no_image|blank|og_?basic|og-?image\.(png|jpg)$|share_?img|sns_?img)", re.I)


def get(url: str, limit: int | None = None) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,*/*;q=0.5"})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return response.read(limit) if limit else response.read()


def image_from_html(page: str, base: str) -> str:
    """meta 태그에서 대표 사진 주소를 고른다. https 주소만, 공용 로고는 뺀다."""
    found = {}
    for tag in META.findall(page):
        attrs = {m[1].lower(): m[3] if m[3] is not None else m[4] for m in ATTR.finditer(tag)}
        key = (attrs.get("property") or attrs.get("name") or "").lower()
        if key in KEYS and attrs.get("content") and key not in found:
            found[key] = html.unescape(attrs["content"]).strip()
    for key in KEYS:
        value = found.get(key)
        if not value:
            continue
        url = urllib.parse.urljoin(base, value)
        parts = urllib.parse.urlsplit(url)
        if url.startswith("http://"):
            url = "https://" + url[len("http://"):]
            parts = urllib.parse.urlsplit(url)
        if parts.scheme == "https" and parts.netloc and not GENERIC.search(parts.path) and len(url) <= 600:
            return url
    return ""


class Robots:
    def __init__(self, fetch=get):
        self.fetch = fetch
        self.rules: dict[str, urllib.robotparser.RobotFileParser | None] = {}

    def allows(self, url: str) -> bool:
        parts = urllib.parse.urlsplit(url)
        host = f"{parts.scheme}://{parts.netloc}"
        if host not in self.rules:
            parser = urllib.robotparser.RobotFileParser()
            try:
                parser.parse(self.fetch(host + "/robots.txt").decode("utf-8", "replace").splitlines())
                self.rules[host] = parser
            except Exception:
                self.rules[host] = None
        rule = self.rules[host]
        return True if rule is None else rule.can_fetch(USER_AGENT, url)


def article_urls(issue: dict) -> list[str]:
    # 머리기사 원문은 주제 기사일 수 있어 목록과 따로 넣는다
    urls = [str((issue.get("lead") or {}).get("url") or "")]
    for part in ("it", "national", "regions"):
        for item in (issue.get(part) or {}).get("items", []):
            url = item.get("url", "")
            if url.startswith("https://") or url.startswith("http://"):
                urls.append(url)
    return [url for url in dict.fromkeys(urls) if url]


def tracker_urls(trackers: dict | None, per_item: int = 50) -> list[str]:
    """이슈 추적 사안의 관련 기사 원문 주소(최근 순). 목록·상세의 사진 칸이 쓴다."""
    urls = []
    for item in (trackers or {}).get("items", []):
        links = sorted((link for link in item.get("links", []) if isinstance(link, dict)), key=lambda row: str(row.get("date", "")), reverse=True)
        urls += [str(link.get("url") or "") for link in links[:per_item] if str(link.get("url") or "").startswith("https://")]
    return list(dict.fromkeys(urls))


def lead_url(issue: dict) -> str:
    """호가 적어 둔 머리기사 원문 주소(lead.url). 없는 지난 호는 빈 값이라 사진 대신 패턴 그림이 나온다."""
    own = str((issue.get("lead") or {}).get("url") or "")
    return own if own.startswith("https://") else ""


def archive_urls() -> list[str]:
    try:
        index = json.loads((ISSUES / "index.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    urls = []
    for date in index.get("issues", []):
        try:
            issue = json.loads((ISSUES / f"{date}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if issue.get("status") != "draft" and lead_url(issue):
            urls.append(lead_url(issue))
    return list(dict.fromkeys(urls))


def collect(issue: dict, cache: dict | None = None, fetch=get, extra: list[str] | None = None) -> dict:
    # 원문 대표 사진은 날짜와 상관없이 그대로라 지난 배포 결과를 모두 다시 쓴다(새 주소만 읽는다)
    known = (cache or {}).get("images", {})
    urls = list(dict.fromkeys(article_urls(issue) + list(extra or [])))
    todo = [url for url in urls if url not in known]
    # 읽었지만 사진이 없던 주소는 다음 배포에서 다시 읽지 않는다. 통신 실패는 남기지 않아 다시 시도한다
    absent = set((cache or {}).get("none", []))
    todo = [url for url in todo if url not in absent]
    robots = Robots(fetch)
    # robots.txt는 호스트마다 한 번씩 동시에 읽는다
    first = {urllib.parse.urlsplit(url).netloc: url for url in todo}
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(robots.allows, first.values()))

    def one(url: str) -> tuple[str, str]:
        if not robots.allows(url):
            absent.add(url)
            return url, ""
        try:
            page = fetch(url, HEAD_BYTES).decode("utf-8", "replace")
        except Exception:
            return url, ""
        image = image_from_html(page, url)
        if not image:
            absent.add(url)
        return url, image

    with ThreadPoolExecutor(max_workers=8) as pool:
        fresh = dict(pool.map(one, todo))
    images = {url: (known.get(url) if url in known else fresh.get(url, "")) for url in urls}
    return {"date": issue["date"], "images": {url: image for url, image in images.items() if image},
            "checked": len(urls), "none": sorted(absent & set(urls))}


def latest_issue() -> dict:
    index = json.loads((ISSUES / "index.json").read_text(encoding="utf-8"))
    for date in index["issues"]:
        issue = json.loads((ISSUES / f"{date}.json").read_text(encoding="utf-8"))
        if issue.get("status") != "draft":
            return issue
    raise SystemExit("공개된 호가 없습니다")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--output", type=Path, default=OUT)
    args = parser.parse_args(argv)
    cache = None
    if args.cache and args.cache.exists():
        try:
            cache = json.loads(args.cache.read_text(encoding="utf-8"))
        except ValueError:
            cache = None
    trackers_path = PUBLIC / "data" / "trackers.json"
    trackers = json.loads(trackers_path.read_text(encoding="utf-8")) if trackers_path.exists() else None
    result = collect(latest_issue(), cache, extra=tracker_urls(trackers) + archive_urls())
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{result['date']}호 기사·이슈 추적 주소 {result['checked']}건 중 원문 사진 {len(result['images'])}건")
    return 0


if __name__ == "__main__":
    sys.exit(main())

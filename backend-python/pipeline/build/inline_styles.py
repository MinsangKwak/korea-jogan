"""배포 사본의 첫 진입 지면에서 CSS를 HTML 안에 넣어 그리기 전 왕복 요청을 없앤다. minify.sh 다음에 돌린다.

사용: python3 backend-python/pipeline/build/inline_styles.py <배포 폴더>
모든 지면에 넣으면 배포물이 수십 MB 늘어, 주소창·메뉴로 바로 들어오는 지면과 최신 호만 바꾼다.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import html
import json
from pathlib import Path
import re
from urllib.parse import urljoin

from build_edition_assets import CSS_URL

LINK = re.compile(r'<link rel="stylesheet" href="(?P<href>(?!https?:)[^"]+\.css)(?:\?[^"]*)?"(?: media="(?P<media>[^"]+)")?>')
# build_front.page_font이 붙인 지면 글꼴 선언
PAGE_FONT = re.compile(r'(?:<link rel="preload" href="/assets/fonts/serif-page-[^>]+>\n)?<style>@font-face\{font-family:"Jogan Serif Page"[^\n]*</style>\n')
FACE = re.compile(r'@font-face\s*\{[^}]*\}')
CHUNK_FAMILY = re.compile(r'font-family:\s*"Jogan Serif"\s*[;}]')
RANGE = re.compile(r'(unicode-range:\s*)([^;}]+)', re.I)
CSP = re.compile(r'(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(">)')
STYLE_SRC = re.compile(r"(?<![\w-])style-src ([^;]+)")


def entry_pages(site: Path) -> list[Path]:
    latest = json.loads((site / "data/issues/index.json").read_text(encoding="utf-8"))["latest"]
    pages = [site / "index.html", site / f"{latest}.html", site / "en" / f"{latest}.html",
             site / "law/calendar/index.html", *sorted(site.glob("*/index.html"))]
    return [page for page in pages if page.is_file() and page.parent.name != "admin"]


def stylesheet(site: Path, page: Path, href: str) -> str:
    """CSS 파일 내용. 상대 url()은 지면에서도 같은 파일을 가리키게 사이트 기준 주소로 바꾼다."""
    path = urljoin("/" + page.relative_to(site).as_posix(), href)
    css = (site / path.lstrip("/")).read_text(encoding="utf-8")

    def resolve(ref):
        value = ref[2].strip()
        return ref[0] if value.startswith(("/", "#", "data:")) else f'url("{urljoin(path, value)}")'
    css = CSS_URL.sub(resolve, css)
    if "</style" in css.lower():
        raise ValueError(f"{path}: CSS에 </style이 있어 HTML에 넣을 수 없습니다")
    return css


def codes(spec: str) -> set[int]:
    """unicode-range 값(U+AC00, U+20-7E, U+4??)에 든 코드."""
    out: set[int] = set()
    for part in spec.split(","):
        first, _, last = part.strip()[2:].partition("-")
        out.update(range(int(first.replace("?", "0"), 16), int(last or first.replace("?", "F"), 16) + 1))
    return out


def spans(points: set[int]) -> str:
    out: list[list[int]] = []
    for point in sorted(points):
        if out and point == out[-1][1] + 1:
            out[-1][1] = point
        else:
            out.append([point, point])
    return ",".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in out)


def without(css: str, covered: set[int]) -> str:
    """조각 글꼴 범위에서 지면 글꼴이 담은 글자를 뺀다.

    CSS가 HTML 안에 있으면 지면 글꼴이 오기 전에 먼저 그리는데, 그때 같은 글자를 담은 조각 글꼴까지 받는다.
    """
    def trim(face):
        rule = face[0]
        found = RANGE.search(rule)
        if not found or not CHUNK_FAMILY.search(rule):
            return rule
        left = codes(found[2]) - covered
        return rule[:found.start(2)] + spans(left) + rule[found.end(2):] if left else ""
    return FACE.sub(trim, css)


def inline(site: Path, page: Path) -> None:
    source = page.read_text(encoding="utf-8")
    hashes = []
    font = PAGE_FONT.search(source)
    used = RANGE.search(font[0]) if font else None
    covered = codes(used[2]) if used else set()

    def embed(match):
        css = stylesheet(site, page, match["href"])
        if covered:
            css = without(css, covered)
        digest = base64.b64encode(hashlib.sha256(css.encode("utf-8")).digest()).decode("ascii")
        hashes.append(f"'sha256-{digest}'")
        media = f' media="{match["media"]}"' if match["media"] else ""
        return f"<style{media}>{css}</style>"
    result = LINK.sub(embed, source)
    # 지면 글꼴 선언이 넣은 CSS 뒤에 있으면, 문서를 다 받기 전에 그릴 때 조각 글꼴까지 받는다
    font = PAGE_FONT.search(result)
    first = result.find("<style")
    if hashes and font and first < font.start():
        result = result[:first] + font[0] + result[first:font.start()] + result[font.end():]

    # 법률 지면의 CSP는 인라인 스타일을 막으므로 넣은 스타일의 지문만 허용한다
    def allow(meta):
        # 속성값의 &#x27; 안에도 세미콜론이 있어 풀어서 고치고 다시 감싼다
        policy = html.unescape(meta[2])
        found = STYLE_SRC.search(policy)
        if not found or "'unsafe-inline'" in found[1]:
            return meta[0]
        policy = policy[:found.end()] + " " + " ".join(dict.fromkeys(hashes)) + policy[found.end():]
        return meta[1] + html.escape(policy, quote=True) + meta[3]
    if hashes:
        result = CSP.sub(allow, result, count=1)
    page.write_text(result, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    site = parser.parse_args().site
    pages = entry_pages(site)
    for page in pages:
        inline(site, page)
    print(f"지면 {len(pages)}개에 CSS를 넣었습니다.")

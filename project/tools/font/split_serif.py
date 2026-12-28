#!/usr/bin/env python3
"""제목용 명조 700을 자주 쓰는 글자 순서로 나눈다. 지면은 필요한 조각만 내려받는다.

사용: pip install fonttools brotli && python3 project/tools/font/split_serif.py <원본.woff2>
결과: assets/fonts/serif-700-N.<해시>.woff2 와 src/styles/serif.css
"""
from __future__ import annotations

import collections
import hashlib
import io
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[3] / "frontend-vanilla-js"
SIZES = (500, 500, 1000)


def ranges(points: list[int]) -> str:
    spans: list[list[int]] = []
    for point in sorted(points):
        if spans and point == spans[-1][1] + 1:
            spans[-1][1] = point
        else:
            spans.append([point, point])
    return ",".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in spans)


def main(source: str) -> None:
    corpus = collections.Counter()
    for path in (ROOT / "data").rglob("*.json"):
        corpus.update(c for c in path.read_text(encoding="utf-8") if "가" <= c <= "힣")
    available = sorted(TTFont(source).getBestCmap(), key=lambda p: (-corpus[chr(p)], p))
    chunks, start = [], 0
    for size in (*SIZES, len(available)):
        chunks.append(available[start:start + size])
        start += size
        if start >= len(available):
            break
    rules = ["/* project/tools/font/split_serif.py가 만든다. 직접 고치지 않는다 */"]
    for number, points in enumerate(chunks, 1):
        font = TTFont(source)
        maker = subset.Subsetter(subset.Options(flavor="woff2", layout_features=["kern", "liga"]))
        maker.populate(unicodes=points)
        maker.subset(font)
        font.flavor = "woff2"
        out = io.BytesIO()
        font.save(out)
        data = out.getvalue()
        name = f"serif-700-{number}.{hashlib.sha256(data).hexdigest()[:12]}.woff2"
        (ROOT / "assets/fonts" / name).write_bytes(data)
        rules.append(f'@font-face{{font-family:"Jogan Serif";src:url("/assets/fonts/{name}") format("woff2");font-weight:700;font-display:swap;unicode-range:{ranges(points)}}}')
        print(name, len(data))
    latin = next((ROOT / "assets/fonts").glob("serif-latin-700.*.woff2")).name
    rules.append(f'@font-face{{font-family:"Jogan Serif";src:url("/assets/fonts/{latin}") format("woff2");font-weight:700;font-display:swap;unicode-range:U+20-7E,U+A0-FF,U+2013-2026,U+2190-2193}}')
    (ROOT / "src/styles/serif.css").write_text("\n".join(rules) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])

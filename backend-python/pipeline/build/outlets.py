"""첫 화면 바닥글의 수집 언론사 목록. 원본은 수집기가 읽는 feeds.json 하나다."""
from __future__ import annotations

import json
import re
from pathlib import Path

from build_it_extras import esc

FEEDS = Path(__file__).resolve().parents[1] / "collect" / "feeds.json"
MARK = re.compile(r"<!-- kj:outlets -->.*?<!-- /kj:outlets -->", re.S)
GROUPS = (("전국", "National"), ("지역", "Regional"), ("IT", "IT"), ("해외", "International"))
TEXT = {
    "ko": ("수집하는 언론사", "곳", "RSS와 뉴스 사이트맵에서 기사 제목·링크·날짜를 모으는 곳입니다. 언론사와 제휴한 것은 아니며, 모든 곳의 기사가 매 호에 실리지는 않습니다."),
    "en": ("News sources we collect", "", "We gather headlines, links and dates from these outlets' RSS feeds and news sitemaps. We are not affiliated with them, and not every outlet appears in every issue."),
}


def groups(feeds: list[dict]) -> dict[str, list[str]]:
    """매체마다 한 번만 센다. 종합 피드가 있는 매체의 IT 전용 피드는 따로 세지 않는다."""
    found: dict[str, list[str]] = {key: [] for key, _ in GROUPS}
    seen: set[str] = set()
    for feed in feeds:
        name = feed["outlet"].removesuffix(" IT")
        if name in seen:
            continue
        seen.add(name)
        key = "해외" if feed["region"] == "해외" else feed["scope"] if feed["scope"] in ("전국", "IT") else "지역"
        found[key].append(name)
    return found


def markup(lang: str = "ko", feeds: list[dict] | None = None) -> str:
    found = groups(feeds or json.loads(FEEDS.read_text(encoding="utf-8"))["feeds"])
    title, unit, note = TEXT[lang]
    total = sum(map(len, found.values()))
    rows = "".join(
        f'<li><strong>{esc(label if lang == "ko" else english)}</strong> <span lang="ko">{esc(" · ".join(found[label]))}</span></li>'
        for label, english in GROUPS if found[label])
    return (f'<!-- kj:outlets -->\n<details class="ft-limits"><summary>{esc(title)} ({total}{unit})</summary>'
            f'<p>{esc(note)}</p><ul>{rows}</ul></details>\n<!-- /kj:outlets -->')


def apply(page: str, lang: str = "ko") -> str:
    return MARK.sub(lambda _: markup(lang), page, count=1)

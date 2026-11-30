"""코드가 말없이 기대하는 불변 조건을 무작위 입력과 실제 공개 데이터 전체로 확인한다.

- 실제 데이터 검사는 저장소에 있는 모든 호를 빠짐없이 훑는다(유한 집합 전수 확인 = 현재 데이터에 대한 증명).
- 무작위 검사는 함수가 받을 수 있는 입력에서 반례를 찾는다. 찾은 반례는 고친 뒤 @example로 고정한다.
"""
from __future__ import annotations

import json
import re
import sqlite3
import unittest
import xml.etree.ElementTree as ET
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from properties.support import REPO
from hypothesis import example, given, strategies as st

import build_discovery
import build_feed
import build_info
import build_it_extras
import build_pages
from edition_api import SCHEMA, QueryError, bounded_int, search_articles

ISSUES = REPO / "frontend-vanilla-js/data/issues"
INDEX = json.loads((ISSUES / "index.json").read_text(encoding="utf-8"))
TEXT = st.text(st.characters(codec="utf-8", exclude_categories=("Cs",)), max_size=60)


class PublishedDataTest(unittest.TestCase):
    """발행 색인과 호 파일의 관계(전수 확인)."""

    def test_index_is_a_strictly_descending_set_of_real_dates(self):
        issues = INDEX["issues"]
        self.assertEqual([date.fromisoformat(day).isoformat() for day in issues], issues)
        self.assertEqual(issues, sorted(set(issues), reverse=True), "중복이나 순서 어긋남")
        self.assertEqual(INDEX["latest"], issues[0])

    def test_every_listed_issue_file_names_its_own_date(self):
        for day in INDEX["issues"]:
            issue = json.loads((ISSUES / f"{day}.json").read_text(encoding="utf-8"))
            self.assertEqual(issue["date"], day)
            # 일일 브랜치는 런북대로 오늘 호를 draft로 색인 맨 앞에 올린다. 지난 호가 draft면 오류다
            if day != INDEX["latest"]:
                self.assertNotEqual(issue.get("status"), "draft", day)

    def test_no_published_file_is_missing_from_the_index(self):
        files = {path.stem for path in ISSUES.glob("????-??-??.json")}
        published = {day for day in files if json.loads((ISSUES / f"{day}.json").read_text(encoding="utf-8")).get("status") != "draft"}
        self.assertEqual(published - set(INDEX["issues"]), set())


# XML 1.0이 허용하는 문자만(제어 문자 \x00~\x1f 중 탭·줄바꿈 제외는 금지)
XML_UNSAFE = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]")


class FeedTest(unittest.TestCase):
    """RSS 항목은 어떤 기사 문자열이 와도 올바른 XML이어야 구독기가 피드 전체를 버리지 않는다."""

    @given(day=st.dates(min_value=date(2024, 1, 1), max_value=date(2035, 12, 31)), headline=TEXT, standfirst=TEXT,
           splits=st.lists(TEXT, max_size=3))
    @example(day=date(2026, 11, 30), headline="세로 탭\x0b이 섞인 제목", standfirst="", splits=[])
    def test_item_is_well_formed_xml_with_the_same_text(self, day, headline, standfirst, splits):
        issue = {"date": day.isoformat(), "lead": {"headline": headline, "standfirst": standfirst},
                 "themes": [{"diffs": [{"q": text} for text in splits]}]}
        node = ET.fromstring(build_feed.item_xml(issue))
        self.assertEqual(node.findtext("link"), build_feed.SITE + day.isoformat())
        # XML 파서는 줄 끝(\r\n, \r)을 \n으로 바꿔 읽는다(XML 1.0 2.11). 그 밖의 글자는 그대로여야 한다
        text = XML_UNSAFE.sub("", headline).replace("\r\n", "\n").replace("\r", "\n")
        self.assertEqual(node.findtext("title"), f"{day.isoformat().replace('-', '.')}호 · {text}")

    @given(stamp=st.one_of(st.none(), st.integers(), TEXT, st.datetimes(timezones=st.one_of(st.none(), st.just(timezone.utc))).map(datetime.isoformat)))
    def test_publication_time_is_always_comparable(self, stamp):
        # 뉴스 사이트맵은 now - 2일 <= 공개 시각 <= now 비교를 하므로 시간대 없는 값이 나오면 TypeError로 배포가 멈춘다
        value = build_feed.published_time({"date": "2026-11-30", "review": {"at": stamp}})
        self.assertIsNotNone(value.tzinfo)
        value <= datetime.now(timezone.utc)


class EmbeddedDataTest(unittest.TestCase):
    """첫 화면 HTML에 실은 호 JSON은 어떤 문자열이 와도 스크립트를 닫지 않고 그대로 되읽혀야 한다."""

    @given(payload=st.dictionaries(st.text(max_size=8), TEXT, max_size=5), headline=TEXT)
    @example(payload={"x": "</script><script>alert(1)</script>"}, headline="<!--")
    def test_issue_json_survives_the_page_round_trip(self, payload, headline):
        issue = {"date": "2026-11-30", "lead": {"headline": headline}, "extra": payload}
        index = {"latest": "2026-11-30", "issues": ["2026-11-30"]}
        page = ('<span id="paperSection"></span><ul id="limits"></ul><span id="footLimitCount"></span>'
                '<p class="kj-foot__edition" id="footEdition"></p>'
                '<script type="application/json" id="issue-data">null</script>'
                '<script type="application/json" id="issue-index">null</script>')
        built = build_pages.embed_data(page, issue, index)
        parser = build_info.EmbeddedData()
        parser.feed(built)
        self.assertEqual(json.loads(parser.values["issue-data"]), issue)
        self.assertEqual(json.loads(parser.values["issue-index"]), index)
        self.assertEqual(built.lower().count("</script>"), 2)


class TextHelpersTest(unittest.TestCase):
    @given(text=TEXT, limit=st.integers(min_value=2, max_value=200))
    def test_first_sentence_never_exceeds_its_limit(self, text, limit):
        result = build_it_extras.first_sentence(text, limit)
        self.assertLessEqual(len(result), limit)
        self.assertTrue(" ".join(text.split()).startswith(result.removesuffix("…")))

    @given(value=TEXT)
    def test_escaped_text_cannot_open_a_tag_or_attribute(self, value):
        self.assertIsNone(re.search(r'[<>"]', build_discovery.esc(value)))


class QueryContractTest(unittest.TestCase):
    """기사 검색 API: 규약 밖 입력은 언제나 QueryError(400)이고, 결과는 단순 대조 구현과 같다."""

    @given(value=st.text(max_size=7), low=st.integers(0, 5), high=st.integers(5, 99999))
    @example(value="١٢", low=0, high=50)
    @example(value="１０", low=0, high=50)
    def test_bounded_int_accepts_exactly_ascii_digits_in_range(self, value, low, high):
        accepted = bool(re.fullmatch(r"[0-9]{1,5}", value)) and low <= int(value) <= high
        try:
            self.assertEqual(bounded_int(value, "n", low, high), int(value))
            self.assertTrue(accepted, value)
        except QueryError:
            self.assertFalse(accepted, value)

    @classmethod
    def setUpClass(cls):
        cls.connection = sqlite3.connect(":memory:")
        cls.connection.row_factory = sqlite3.Row
        cls.connection.executescript(SCHEMA)
        columns = [row[1] for row in cls.connection.execute("PRAGMA table_info(articles)")]
        cls.columns = columns

    @classmethod
    def tearDownClass(cls):
        cls.connection.close()

    ALPHABET = st.sampled_from(list("ab%_\\가나 A"))

    @given(rows=st.lists(st.tuples(st.text(ALPHABET, max_size=6), st.text(ALPHABET, max_size=6), st.sampled_from(["national", "regions"])), max_size=8),
           query=st.text(ALPHABET, min_size=1, max_size=3), section=st.sampled_from([None, "national", "regions"]))
    @example(rows=[("100%", "", "national"), ("1000", "", "national")], query="%", section=None)
    @example(rows=[("a_b", "", "national"), ("acb", "", "national")], query="_", section=None)
    def test_search_matches_a_plain_substring_oracle(self, rows, query, section):
        with self.connection:
            self.connection.execute("DELETE FROM articles")
            self.connection.execute("INSERT OR IGNORE INTO editions VALUES ('2026-11-30', 'published', '')")
            for position, (title, summary, kind) in enumerate(rows):
                values = {name: None for name in self.columns}
                values.update(id=f"{position:032x}", edition_date="2026-11-30", section=kind, position=position,
                              title=title, summary=summary, outlet="", region="", url="https://example.com/" + str(position),
                              source_date="2026-11-30", category="", body_read=0, figures="[]")
                self.connection.execute(f"INSERT INTO articles ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", list(values.values()))
        params = {"q": [query], "limit": ["50"]}
        if section:
            params["section"] = [section]
        stripped = query.strip()
        if not stripped:
            with self.assertRaises(QueryError):
                search_articles(self.connection, params)
            return
        result = search_articles(self.connection, params)
        # SQLite LIKE는 ASCII 대소문자만 무시한다
        fold = lambda text: text.translate(str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz"))
        expected = sorted(f"{position:032x}" for position, (title, summary, kind) in enumerate(rows)
                          if (section is None or kind == section) and (fold(stripped) in fold(title) or fold(stripped) in fold(summary)))
        self.assertEqual(sorted(article["id"] for article in result["articles"]), expected)
        self.assertEqual(result["total"], len(expected))


if __name__ == "__main__":
    unittest.main()

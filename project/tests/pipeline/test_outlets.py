"""바닥글 수집 언론사 목록과 업데이트 노트 지면.

사용: python -m unittest discover -s project/tests
"""
from __future__ import annotations

import unittest

import build_discovery
import outlets


class OutletsTest(unittest.TestCase):
    def test_counts_each_outlet_once_and_applies_twice(self):
        feeds = [{"outlet": "가", "region": "국내", "scope": "전국"}, {"outlet": "가 IT", "region": "국내", "scope": "IT"},
                 {"outlet": "나", "region": "국내", "scope": "강원"}, {"outlet": "B", "region": "해외", "scope": "영문"}]
        self.assertEqual(outlets.groups(feeds), {"전국": ["가"], "지역": ["나"], "IT": [], "해외": ["B"]})
        page = outlets.apply("<!-- kj:outlets -->\n<!-- /kj:outlets -->")
        self.assertIn("수집하는 언론사", page)
        self.assertEqual(outlets.apply(page), page)


class UpdateNotesTest(unittest.TestCase):
    def test_reads_summary_and_comparison_table(self):
        text = ("소개\n\n| 기간 | 한 줄 요약 |\n| --- | --- |\n| 12월 30일 | 매체 확대 |\n| 11월 2일 \\~ 6일 | 보안 |\n\n"
                "## 2026.12.30 (수) · 확대\n\n| 구분 | 기존 | 새로 추가 |\n| --- | --- | --- |\n| 방송 | SBS | KBS |\n")
        self.assertEqual(build_discovery.update_notes(text),
                         [("12월 30일", "매체 확대", [["방송", "SBS", "KBS"]]), ("11월 2일 ~ 6일", "보안", [])])
        self.assertTrue(build_discovery.update_notes(build_discovery.UPDATES_FILE.read_text(encoding="utf-8")))


if __name__ == "__main__":
    unittest.main()

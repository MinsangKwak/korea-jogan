"""독자 추적 요청 공개 파일(favorites.json) 생성기를 가짜 집계 응답으로 돌려 본다.

사용: python -m unittest discover -s project/tests
"""
from __future__ import annotations

import datetime as dt
import io
import os
import unittest
from contextlib import redirect_stdout
from unittest import mock

import build_favorites

NOW = dt.datetime(2026, 12, 10, 6, 5, tzinfo=dt.timezone(dt.timedelta(hours=9)))


def row(key, count, status="pending", url="https://news.example.com/a", title="제목"):
    return {"key": key, "count": count, "status": status, "url": url, "title": title}


class FavoritesBuildTest(unittest.TestCase):
    def test_counts_and_candidates_from_half_threshold(self):
        data = build_favorites.build({"threshold": 5, "window_days": 14, "stories": [
            row("a" * 16, 6), row("b" * 16, 3), row("c" * 16, 2), row("d" * 16, 0, "approved"),
        ], "trackers": {"muan-airport": 4}}, NOW)
        self.assertEqual(data["counts"], {"a" * 16: 6, "b" * 16: 3, "c" * 16: 2})
        # 승인된 후보가 먼저, 나머지는 표 많은 순. 기준 절반(3) 미만은 후보에서 빠진다
        self.assertEqual([c["key"][0] for c in data["candidates"]], ["d", "a", "b"])
        self.assertEqual(data["trackers"], {"muan-airport": 4})
        self.assertEqual(data["threshold"], 5)

    def test_held_merged_and_unsafe_rows_stay_private(self):
        data = build_favorites.build({"threshold": 2, "stories": [
            row("a" * 16, 9, "held"), row("b" * 16, 9, "merged"),
            row("c" * 16, 9, url="javascript:alert(1)"), row("d" * 16, 9, title=""),
            row("not-a-key", 9), {"key": "e" * 16, "count": "9"},
        ], "trackers": {"Bad Id": 3, "ok-id": True}}, NOW)
        self.assertEqual(data["candidates"], [])
        self.assertNotIn("not-a-key", data["counts"])
        self.assertNotIn("e" * 16, data["counts"])
        self.assertEqual(data["trackers"], {})

    def test_bad_settings_fall_back_to_defaults(self):
        data = build_favorites.build({"threshold": 0, "window_days": "x"}, NOW)
        self.assertEqual((data["threshold"], data["window_days"]), (5, 14))

    def test_summary_lists_reached_candidates_and_strips_markup(self):
        data = build_favorites.build({"threshold": 4, "stories": [
            row("a" * 16, 5, title="[링크](javascript:x) <b>제목</b>"), row("b" * 16, 2, title="모으는 기사"),
        ]}, NOW)
        text = build_favorites.summary(data)
        self.assertIn("**승인 대기**", text)
        self.assertIn("- 링크javascript:x b제목/b (5표)", text)
        self.assertIn("- 모으는 기사 (2/4, 모으는 중)", text)
        self.assertNotIn("[", text.split("## 독자 추적 요청")[1])

    def test_skips_without_token(self):
        with mock.patch.dict(os.environ, {"FAVORITES_TALLY_TOKEN": ""}), redirect_stdout(io.StringIO()) as out:
            self.assertEqual(build_favorites.main(), 0)
        self.assertIn("건너뜁니다", out.getvalue())


if __name__ == "__main__":
    unittest.main()

"""방문 숫자(visits.json) 생성기를 가짜 GA4 응답으로 돌려 본다.

사용: python -m unittest discover -s project/tests
"""
from __future__ import annotations

import datetime as dt
import io
import json
import tempfile
import unittest
import unittest.mock
from contextlib import redirect_stdout
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]

import build_visits

# KST 2026-11-28 06:05에 돌면 어제(11-27)까지 담는다
NOW = dt.datetime(2026, 11, 28, 6, 5, tzinfo=build_visits.KST)


def row(dims, *metrics):
    return {"dimensionValues": [{"value": d} for d in dims], "metricValues": [{"value": str(m)} for m in metrics]}


RESPONSE = {"reports": [
    {"rows": [row(["20261127"], 120, 40, 55), row(["20261126"], 80, 30, 33)]},
    {"rows": [row(["/"], 70), row(["/2026-11-27"], 30)]},
]}


class BuildVisitsTest(unittest.TestCase):
    def test_daily_rows_cover_30_days_and_fill_gaps(self):
        visits = build_visits.to_visits(RESPONSE, NOW)
        self.assertEqual(visits["through"], "2026-11-27")
        self.assertEqual(len(visits["days"]), 30)
        self.assertEqual(visits["days"][0]["date"], "2026-10-29")
        self.assertEqual(visits["days"][-1], {"date": "2026-11-27", "views": 120, "users": 40, "sessions": 55})
        self.assertEqual(visits["days"][-3], {"date": "2026-11-25", "views": 0, "users": 0, "sessions": 0})
        self.assertEqual(visits["topPagesYesterday"][0], {"path": "/", "views": 70})

    def test_traffic_sources_compare_last_and_previous_week(self):
        response = {"reports": RESPONSE["reports"] + [
            {"rows": [row(["Organic Search"], 12, 9), row(["Direct"], 8, 7)]},
            {"rows": [row(["Direct"], 10, 9)]},
            {"rows": [row(["google"], 9), row(["(direct)"], 8)]},
        ]}
        sources = build_visits.to_visits(response, NOW)["sources"]
        self.assertEqual(sources["last7"][0], {"channel": "Organic Search", "sessions": 12, "users": 9})
        self.assertEqual(sources["prev7"], [{"channel": "Direct", "sessions": 10, "users": 9}])
        self.assertEqual(sources["topSourcesLast7"][0], {"source": "google", "sessions": 9})

    def test_old_two_report_response_still_builds(self):
        self.assertEqual(build_visits.to_visits(RESPONSE, NOW)["sources"], {})

    def test_batch_stays_within_ga4_limit_of_five_requests(self):
        self.assertLessEqual(len(build_visits.report_body()["requests"]), 5)

    def test_top_pages_cover_yesterday_and_14_days_from_one_request(self):
        response = {"reports": [RESPONSE["reports"][0], {"rows": [
            row(["/", "20261127"], 5), row(["/", "20261120"], 9),
            row(["/it/a/", "20261127"], 2), row(["/it/b/", "20261115"], 4),
        ]}]}
        visits = build_visits.to_visits(response, NOW)
        self.assertEqual(visits["topPagesYesterday"], [{"path": "/", "views": 5}, {"path": "/it/a/", "views": 2}])
        self.assertEqual(visits["topPages14d"][:2], [{"path": "/", "views": 14}, {"path": "/it/b/", "views": 4}])
        request = build_visits.report_body()["requests"][1]
        self.assertEqual(request["dateRanges"][0]["startDate"], "14daysAgo")

    def test_reports_filter_production_host(self):
        for request in build_visits.report_body()["requests"]:
            self.assertEqual(request["dimensionFilter"]["filter"]["stringFilter"]["value"], "korea-jogan.com")

    def test_reuse_skips_ga4_when_yesterday_is_published(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "visits.json"
            fresh = build_visits.to_visits(RESPONSE, NOW)
            with redirect_stdout(io.StringIO()):
                self.assertFalse(build_visits.reuse(NOW, lambda: fresh, out))
            self.assertEqual(json.loads(out.read_text(encoding="utf-8"))["through"], "2026-11-27")

    def test_reuse_asks_ga4_on_a_new_day_but_keeps_old_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "visits.json"
            old = build_visits.to_visits(RESPONSE, NOW - dt.timedelta(days=1))
            with redirect_stdout(io.StringIO()):
                self.assertTrue(build_visits.reuse(NOW, lambda: old, out))
            self.assertTrue(out.exists())
            with redirect_stdout(io.StringIO()):
                self.assertTrue(build_visits.reuse(NOW, lambda: None, Path(tmp) / "none.json"))
            self.assertFalse((Path(tmp) / "none.json").exists())


    def test_counts_stay_out_of_the_public_site(self):
        self.assertNotIn("frontend-vanilla-js", str(build_visits.OUT))
        self.assertFalse((REPO / "frontend-vanilla-js/visits.json").exists())

    def test_log_line_never_carries_counts(self):
        out = io.StringIO()
        with redirect_stdout(out):
            build_visits.report(build_visits.to_visits(RESPONSE, NOW))
        self.assertIn("2026-11-27", out.getvalue())
        for number in ("120", "40", "55", "70"):
            self.assertNotIn(number, out.getvalue())

    def test_reuse_without_token_asks_ga4(self):
        with unittest.mock.patch.dict("os.environ", {}, clear=True):
            with redirect_stdout(io.StringIO()):
                self.assertIsNone(build_visits.previous_visits())


if __name__ == "__main__":
    unittest.main()

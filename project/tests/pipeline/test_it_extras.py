"""IT 부가 파일(AI 수집·위젯·독자 기능)이 공개 호만으로 작게 만들어지고 링크 확인이 배포를 막지 않는지 본다."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path


from fakes import FakeResponse
import build_it_extras as extras


def item(title, summary, url, cat="AI", outlet="테스트일보", date="2026-11-29"):
    return {"title": title, "summary": summary, "url": url, "cat": cat, "outlet": outlet, "date": date, "body_read": True, "figures": ["1건"]}


def issue(date, items):
    return {"date": date, "status": "published", "it": {"flow": [], "items": items}}


ISSUES = [
    issue("2026-11-30", [
        item("삼성 HBM 공급 확대…AI 반도체 경쟁", "삼성전자가 HBM 공급을 늘린다고 밝혔습니다. AI 반도체 수요가 커졌습니다.", "https://example.com/a"),
        item("은행 해킹으로 개인정보 유출", "은행 시스템 해킹으로 고객 개인정보가 유출됐습니다.", "https://example.com/b", cat="보안·개인정보", outlet="보안신문"),
        item("오픈소스 LLM 공개", "새 오픈소스 LLM 가중치가 공개됐습니다.", "https://example.com/c", outlet="AI타임스"),
        item("통신사 5G 단독모드 개시", "통신사가 5G 단독모드 전국망을 시작했습니다.", "https://example.com/d", cat="통신·정책"),
    ]),
    issue("2026-11-29", [
        item("카드사 해킹 개인정보 유출 확인", "카드사 해킹으로 고객 개인정보 유출이 확인됐습니다.", "https://example.com/e", cat="보안·개인정보"),
        item("SK하이닉스 HBM AI 반도체 실적", "SK하이닉스가 HBM AI 반도체 실적을 발표했습니다.", "https://example.com/f"),
    ]),
]


class ItExtrasTest(unittest.TestCase):
    def test_tokens_drop_particles_numbers_and_stopwords(self):
        words = extras.tokens("삼성전자가 HBM을 7년 만에 늘렸다고 밝혔다")
        self.assertIn("삼성전자", words)
        self.assertIn("HBM", words)
        self.assertNotIn("7년", words)
        self.assertNotIn("밝혔다", words)

    def test_trend_counts_each_article_once_per_issue(self):
        trend = extras.trend(extras.it_rows(ISSUES))
        self.assertEqual(trend["dates"], ["2026-11-29", "2026-11-30"])
        words = {row["word"]: row["counts"] for row in trend["keywords"]}
        self.assertEqual(words["HBM"], [1, 1])
        self.assertEqual(words["개인정보"], [1, 1])

    def test_related_only_points_to_earlier_issues(self):
        related = extras.related(extras.it_rows(ISSUES))
        self.assertEqual(related["2026-11-30-02"][0]["href"], "/it/2026-11-29-01/")
        self.assertEqual(related["2026-11-30-01"][0]["href"], "/it/2026-11-29-02/")
        self.assertNotIn("2026-11-29-01", related)

    def test_quiz_is_stable_and_answer_is_among_options(self):
        rows = extras.it_rows(ISSUES)
        first = extras.quiz(ISSUES[0], rows)
        self.assertEqual(first, extras.quiz(ISSUES[0], rows))
        self.assertIn(first["answer"], first["options"])
        self.assertEqual(len(set(first["options"])), 4)
        self.assertIn("＿＿", first["prompt"])
        self.assertNotIn(first["answer"], first["prompt"])

    def test_write_makes_small_public_files_with_sources(self):
        with tempfile.TemporaryDirectory() as folder:
            public = Path(folder)
            written = extras.write(public, ISSUES)
            today = json.loads((public / "it/today.json").read_text(encoding="utf-8"))
            self.assertEqual(today["date"], "2026-11-30")
            self.assertEqual(today["items"][0]["source"], "https://example.com/a")
            self.assertEqual(today["items"][0]["page"], "https://korea-jogan.com/it/2026-11-30-01/")
            markdown = (public / "it/2026-11-29-02/index.md").read_text(encoding="utf-8")
            self.assertIn("원문: https://example.com/f", markdown)
            self.assertIn("## 숫자로 보기", markdown)
            llms = (public / "llms.txt").read_text(encoding="utf-8")
            self.assertTrue(llms.startswith("# 대한민국 조간\n\n> "))
            self.assertIn("https://korea-jogan.com/it/today.json", llms)
            self.assertIn("https://example.com/c", (public / "llms-full.txt").read_text(encoding="utf-8"))
            feed = json.loads((public / "feed.json").read_text(encoding="utf-8"))
            self.assertEqual(feed["version"], "https://jsonfeed.org/version/1.1")
            self.assertEqual(len(feed["items"]), 6)
            import xml.dom.minidom
            rss = xml.dom.minidom.parseString((public / "it/feed.xml").read_bytes())
            links = [n.firstChild.data for n in rss.getElementsByTagName("link")]
            self.assertEqual(links[:2], ["https://korea-jogan.com/it/", "https://korea-jogan.com/it/2026-11-30-01/"])
            self.assertEqual(len(rss.getElementsByTagName("item")), 6)
            self.assertIn("https://korea-jogan.com/it/feed.xml", llms)
            embed = (public / "embed/it/index.html").read_text(encoding="utf-8")
            self.assertIn('http-equiv="Content-Security-Policy"', embed)
            self.assertIn("noindex", embed)
            self.assertNotIn("<script", embed.split("</head>")[1])
            self.assertLess(sum(path.stat().st_size for path in written), 60_000)

    def test_issue_markdown_and_llms_full_carry_general_news_and_trackers(self):
        general = dict(ISSUES[0], lead={"headline": "머리기사 제목", "standfirst": "머리기사 요약", "facts": [{"t": "시각", "v": "15일"}]},
                       national={"items": [item("전국 기사", "전국 요약", "https://example.com/n", cat="정치"),
                                           item("위험 링크", "요약", "javascript:alert(1)")]},
                       regions={"items": [dict(item("서울 기사", "서울 요약", "https://example.com/r"), region="서울")]})
        text = extras.issue_markdown(general)
        self.assertTrue(text.startswith("# 대한민국 조간 2026-11-30호"))
        for part in ("## 머리기사: 머리기사 제목", "- 시각: 15일", "## IT 브리핑", "https://korea-jogan.com/it/2026-11-30-01/",
                     "## 전국 뉴스", "원문: https://example.com/n", "### 서울 · 서울 기사"):
            self.assertIn(part, text)
        self.assertNotIn("javascript:", text)
        trackers = {"items": [{"id": "muan-airport", "title": "무안공항 참사", "status": "진행 중", "summary": "조사 중", "next": "결과 발표"}]}
        full = extras.llms_full([general, ISSUES[1]], trackers)
        self.assertIn("# 최신 호 종합 뉴스", full)
        self.assertIn("원문: https://example.com/n", full)
        self.assertIn("고정 주소: https://korea-jogan.com/topics/muan-airport/", full)
        with tempfile.TemporaryDirectory() as folder:
            public = Path(folder)
            extras.write(public, [general, ISSUES[1]])
            self.assertIn("## 전국 뉴스", (public / "2026-11-30.md").read_text(encoding="utf-8"))
            self.assertTrue((public / "2026-11-29.md").is_file())
            self.assertIn("https://korea-jogan.com/2026-11-30.md", (public / "llms.txt").read_text(encoding="utf-8"))

    def test_link_check_marks_only_gone_pages_and_survives_errors(self):
        states = {"https://example.com/a": 404, "https://example.com/b": 403, "https://example.com/c": None, "https://example.com/d": 410}
        with tempfile.TemporaryDirectory() as folder:
            public = Path(folder)
            extras.write(public, ISSUES)
            broken = extras.check_links(public, ISSUES, fetch=lambda url: states[url])
            self.assertEqual(broken, ["https://example.com/a", "https://example.com/d"])
            data = json.loads((public / extras.INSIGHTS).read_text(encoding="utf-8"))
            self.assertEqual(data["broken"], broken)
            # 같은 날 다시 빌드해도 앞서 확인한 링크 상태를 잃지 않는다
            extras.write(public, ISSUES)
            self.assertEqual(json.loads((public / extras.INSIGHTS).read_text(encoding="utf-8"))["broken"], broken)

    def test_link_state_retries_get_when_only_head_says_404(self):
        # 일부 국내 매체 CMS는 HEAD에만 404를 돌려주므로 GET 첫 바이트 결과를 믿는다
        import urllib.error
        from unittest import mock
        calls = []

        def fake(request, timeout):
            calls.append(request.get_method())
            if request.get_method() == "HEAD":
                raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, None)
            return FakeResponse(206)

        with mock.patch.object(extras.urllib.request, "urlopen", fake):
            self.assertEqual(extras.link_state("https://example.com/a"), 206)
        self.assertEqual(calls, ["HEAD", "GET"])

    def test_it_pages_carry_news_article_markdown_and_related_links(self):
        import build_discovery
        import build_pages
        specs = {spec["path"]: spec for spec in build_discovery.pages(ISSUES, {"items": []})}
        self.assertIn("about/how/index.html", specs)
        self.assertIn("build_it_extras.py", specs["about/how/index.html"]["body"])
        spec = specs["it/2026-11-30-02/index.html"]
        self.assertEqual(spec["article"]["isBasedOn"], "https://example.com/b")
        self.assertIn("관련 지난 기사", spec["body"])
        page = build_pages.discovery_page(build_pages.PUBLIC.joinpath("index.html").read_text(encoding="utf-8"), spec)
        graph = json.loads(build_pages.LDJSON.search(page).group(1))["@graph"]
        article = next(node for node in graph if node["@type"] == "NewsArticle")
        self.assertEqual(article["isBasedOn"], "https://example.com/b")
        self.assertEqual(article["citation"]["publisher"]["name"], "보안신문")
        self.assertIn('type="text/markdown" href="https://korea-jogan.com/it/2026-11-30-02/index.md"', page)
        self.assertIn('type="application/feed+json"', page)


if __name__ == "__main__":
    unittest.main()

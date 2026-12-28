"""호별 검색 페이지와 IndexNow 알림 내용을 임시 폴더에서 만들어 본다.

사용: python -m unittest discover -s project/tests
"""
from __future__ import annotations

import json
import re
import shutil
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]

from fakes import FakeResponse
import build_pages
import indexnow

DATE = "2026-10-19"


class PagesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        shutil.copytree(REPO / "frontend-vanilla-js", self.tmp / "frontend-vanilla-js")
        # 손으로 build_pages를 돌려 둔 호별 페이지가 남아 있어도 시험 결과가 달라지지 않게 지운다
        for stale in (self.tmp / "frontend-vanilla-js").glob("20??-??-??.html"):
            stale.unlink()
        self.issues = self.tmp / "frontend-vanilla-js" / "data" / "issues"
        (self.issues / "index.json").write_text(json.dumps({"latest": DATE, "issues": [DATE]}), encoding="utf-8")
        self.saved = (build_pages.PUBLIC, build_pages.ISSUES)
        build_pages.PUBLIC, build_pages.ISSUES = self.tmp / "frontend-vanilla-js", self.issues
        self.issue = json.loads((self.issues / f"{DATE}.json").read_text(encoding="utf-8"))

    def tearDown(self):
        build_pages.PUBLIC, build_pages.ISSUES = self.saved
        shutil.rmtree(self.tmp)

    def ld(self, page):
        return json.loads(build_pages.LDJSON.search(page).group(1))

    def test_header_marks_current_section_and_keeps_edition_links_local(self):
        markup = build_pages.site_header.markup
        self.assertIn('<a href="/topics/" aria-current="page">이슈</a>', markup("topics"))
        # 언어 세그먼트의 현재 언어 표시는 지면 메뉴와 별개다
        self.assertNotIn('aria-current', markup().split('<div class="hd-tools">')[0])
        edition = markup(edition=True)
        # 첫 화면·호별 지면은 같은 문서 안 지면으로 바로 내려간다
        self.assertIn('<a href="#it">IT 브리핑</a>', edition)
        self.assertIn('id="searchBtn"', edition)
        self.assertIn('id="themeToggle"', edition)
        self.assertIn('id="discoveryTheme"', markup("law"))

    def test_header_and_front_survive_static_publication(self):
        build_pages.build()
        paths = ["index.html", f"{DATE}.html", "topics/index.html", "regions/index.html",
                 "law/index.html", "law/calendar/index.html", "admin/index.html"]
        for path in paths:
            page = (build_pages.PUBLIC / path).read_text(encoding="utf-8")
            header = re.search(r'<ul id="catNav">.*?</ul>', page, re.S)
            self.assertIsNotNone(header, path)
            self.assertEqual(page.count('<!-- site-header -->'), 1, path)
            self.assertEqual(re.findall(r"<a [^>]+>([^<]+)</a>", header[0]), ["운영", "독자 분석", "도구", "연결 관리"] if path.startswith("admin/") else ["오늘", "이슈", "자료실", "지난 호"])
        home = (build_pages.PUBLIC / "index.html").read_text(encoding="utf-8")
        for section in ("front", "numbers", "it", "general"):
            self.assertEqual(home.count(f'id="{section}"'), 1, section)

    def test_front_links_only_verified_sources(self):
        story = {"url": "https://example.org/news?id=12&edition=4", "title": "기술 & 정책", "summary": "공개 자료.", "cat": "과학·IT"}
        other = {"url": "주소 확인 중", "title": "확인 중인 기사", "summary": "요약.", "cat": "사회"}
        page = build_pages.build_front.Front({"date": DATE, "national": {"items": [story, other]}}).html()
        self.assertIn('href="https://example.org/news?id=12&amp;edition=4" data-n="0"', page)
        self.assertIn("기술 &amp; 정책", page)
        self.assertIn("확인 중인 기사", page)
        self.assertNotIn('href="주소 확인 중"', page)

    def test_reader_tools_are_static_unique_and_keep_site_origin(self):
        build_pages.build()
        home = (build_pages.PUBLIC / 'index.html').read_text(encoding='utf-8')
        past = (build_pages.PUBLIC / f'{DATE}.html').read_text(encoding='utf-8')
        topic = (build_pages.PUBLIC / 'topics/index.html').read_text(encoding='utf-8')
        for page in (home, past, topic):
            self.assertEqual(page.count('data-reader-tools '), 1)
            self.assertIn('value="https://korea-jogan.com/feed.xml"', page)
            self.assertIn('href="/topics/"', page)
            self.assertIn('href="/indicators/"', page)
            self.assertIn('id="readerFeedCopy" disabled', page)
        self.assertEqual(build_pages.with_reader_tools(home), home)

    def test_removed_weather_lookup_is_not_published(self):
        build_pages.build()
        self.assertFalse((build_pages.PUBLIC / "data/edition-weather.json").exists())

    def test_lead_heading_is_static_single_and_escaped(self):
        self.issue["lead"]["headline"] = '코스피 <b>5,000</b> & "환율"'
        (self.issues / f"{DATE}.json").write_text(json.dumps(self.issue, ensure_ascii=False), encoding="utf-8")
        build_pages.build()
        build_pages.build()
        for name in ("index.html", f"{DATE}.html"):
            page = (build_pages.PUBLIC / name).read_text(encoding="utf-8")
            self.assertEqual(len(re.findall(r"<h1\b", page)), 1, name)
            self.assertIn('<h1 id="leadH">코스피 &lt;b&gt;5,000&lt;/b&gt; &amp; &quot;환율&quot;</h1>', page)

    def test_lead_heading_is_emptied_when_nothing_is_published(self):
        build_pages.build()
        self.issue["status"] = "draft"
        (self.issues / f"{DATE}.json").write_text(json.dumps(self.issue, ensure_ascii=False), encoding="utf-8")
        build_pages.build()
        self.assertIn('<h1 id="leadH"></h1>', (build_pages.PUBLIC / "index.html").read_text(encoding="utf-8"))

    def test_edition_heading_prefers_it_and_falls_back_to_lead(self):
        issue = {"date": DATE, "lead": {"headline": "종합 머리기사", "standfirst": "종합 요약"},
                 "it": {"flow": ["IT 흐름 첫 문단"], "items": [{"title": "반도체 수출 늘어", "summary": "요약", "url": "https://example.com/a"}]}}
        title, desc = build_pages.edition_heading(issue)
        self.assertEqual(title, "반도체 수출 늘어 외 IT 뉴스 | 2026년 10월 19일 대한민국 조간")
        self.assertTrue(desc.startswith("2026년 10월 19일 IT 뉴스 요약 1건. IT 흐름 첫 문단"))
        issue["it"] = {}
        issue["national"] = {"items": []}
        self.assertEqual(build_pages.edition_heading(issue)[0], "종합 머리기사 | 2026년 10월 19일 대한민국 조간")

    def test_issue_page_has_own_head_and_front(self):
        build_pages.build()
        page = (self.tmp / "frontend-vanilla-js" / f"{DATE}.html").read_text(encoding="utf-8")
        url = build_pages.SITE + DATE
        headline = self.issue["lead"]["headline"]
        self.assertIn(f'<link rel="canonical" href="{url}">', page)
        self.assertIn(f'<meta name="kj-date" content="{DATE}">', page)
        self.assertIn(f'<link rel="alternate" type="text/markdown" href="https://korea-jogan.com/{DATE}.md">', page)
        items = build_pages.it_items(self.issue)
        # 첫 화면이 IT 브리핑이라 IT 기사가 있으면 그 머리기사가 호의 제목이 된다
        expected = (build_pages.build_discovery.short_title(items[0]["title"]) + " 외 IT 뉴스") if items else headline
        title = build_pages.esc(expected + " | 2026년 10월 19일 대한민국 조간")
        self.assertIn(f"<title>{title}</title>", page)
        self.assertIn(f'<meta property="og:title" content="{title}">', page)
        self.assertIn(f'<meta name="twitter:title" content="{title}">', page)
        self.assertIn('<meta property="og:type" content="article">', page)
        self.assertIn(f'<p class="dateline"><time datetime="{DATE}">', page)
        self.assertIn('<h1 id="leadH">', page)
        self.assertIn(build_pages.esc(self.issue["nums"][0]["k"]), page)
        article = [g for g in self.ld(page)["@graph"] if g["@type"] == "NewsArticle"]
        self.assertEqual(len(article), 1)
        self.assertEqual(article[0]["url"], url)
        description = build_pages.edition_heading(self.issue)[1]
        self.assertEqual(article[0]["description"], description)
        for key in ('name="description"', 'property="og:description"', 'name="twitter:description"'):
            self.assertIn(f'<meta {key} content="{build_pages.esc(description)}">', page)

    def test_embeds_issue_and_archive_index(self):
        build_pages.build()
        page = (build_pages.PUBLIC / "index.html").read_text(encoding="utf-8")
        for element_id, expected in [("issue-data", self.issue), ("issue-index", {"latest": DATE, "issues": [DATE]})]:
            match = re.search(r'<script type="application/json" id="' + element_id + r'">(.*?)</script>', page, re.S)
            self.assertEqual(json.loads(match.group(1)), expected)

    def test_embedded_data_cannot_close_script(self):
        self.issue["lead"]["headline"] = "</script><script>bad()</script>"
        template = (build_pages.PUBLIC / "index.html").read_text(encoding="utf-8")
        page = build_pages.embed_data(template, self.issue, {"latest": DATE, "issues": [DATE]})
        body = re.search(r'<script type="application/json" id="issue-data">(.*?)</script>', page, re.S).group(1)
        self.assertNotIn("<", body)
        self.assertEqual(json.loads(body)["lead"]["headline"], self.issue["lead"]["headline"])

    def test_home_metadata_stays_stable_when_latest_issue_changes(self):
        title = "언론 중립, 데이터 기반 뉴스정보 | korea-jogan"
        description = "AI·반도체·보안 소식을 IT 브리핑으로 읽고, 종합 뉴스와 이슈 추적, 경제 지표, 판례·입법 자료에서 원문을 확인하세요."
        share_description = "오늘의 IT 뉴스를 짧게 읽고, 전국 뉴스와 관련 판례까지 원문과 함께 확인해 보세요."
        home_path = build_pages.PUBLIC / "index.html"
        for day in (DATE, "2026-10-20"):
            with self.subTest(day=day):
                dates = [day] if day == DATE else [day, DATE]
                (self.issues / "index.json").write_text(json.dumps({"latest": day, "issues": dates}), encoding="utf-8")
                build_pages.build()
                home = home_path.read_text(encoding="utf-8")
                self.assertIn(f"<title>{title}</title>", home)
                self.assertIn(f'<meta name="description" content="{description}">', home)
                self.assertIn('<meta property="og:type" content="website">', home)
                self.assertIn(f'<meta property="og:title" content="{title}">', home)
                self.assertIn(f'<meta property="og:description" content="{share_description}">', home)
                self.assertIn(f'<meta name="twitter:title" content="{title}">', home)
                self.assertIn(f'<meta name="twitter:description" content="{share_description}">', home)
                self.assertIn(f'<link rel="canonical" href="{build_pages.SITE}">', home)
                graph = self.ld(home)["@graph"]
                website = next(node for node in graph if node["@type"] == "WebSite")
                self.assertEqual(website["description"], description)
                self.assertIn("오늘 뉴스 요약", website["alternateName"])
                articles = [node for node in graph if node["@type"] == "NewsArticle"]
                self.assertEqual(len(articles), 1)
                issue = json.loads((self.issues / f"{day}.json").read_text(encoding="utf-8"))
                self.assertEqual(articles[0]["description"], build_pages.clip(issue["lead"]["standfirst"]))
                self.assertIn(f'<p class="dateline"><time datetime="{day}">', home)
                self.assertEqual(home.count("<!-- kj:front -->"), 1)
        build_pages.build()
        self.assertEqual(home_path.read_text(encoding="utf-8"), home)

    def test_keywords_cover_date_regions_and_stay_bounded(self):
        build_pages.build()
        page = (self.tmp / "frontend-vanilla-js" / f"{DATE}.html").read_text(encoding="utf-8")
        words = re.search(r'<meta name="keywords" content="([^"]*)">', page).group(1).split(", ")
        self.assertIn("10월 19일 뉴스", words)
        self.assertIn("10월 19일 월요일 뉴스", words)
        self.assertLessEqual(len(words), build_pages.KEYWORD_MAX)
        self.assertEqual(len(words), len(set(words)))
        article = next(g for g in self.ld(page)["@graph"] if g["@type"] == "NewsArticle")
        self.assertIn("머리기사", article["articleSection"])
        home = (self.tmp / "frontend-vanilla-js" / "index.html").read_text(encoding="utf-8")
        home_words = re.search(r'<meta name="keywords" content="([^"]*)">', home).group(1).split(", ")
        for word in ("오늘 뉴스 요약", "오늘 뉴스", "광고 없는 뉴스", "데이터 기반 뉴스", "10월 19일 뉴스"):
            self.assertIn(word, home_words)
        self.assertLessEqual(len(home_words), build_pages.KEYWORD_MAX)

    def test_text_is_escaped(self):
        self.issue["lead"]["headline"] = '<script>alert(1)</script> "따옴표"'
        (self.issues / f"{DATE}.json").write_text(json.dumps(self.issue, ensure_ascii=False), encoding="utf-8")
        build_pages.build()
        page = (self.tmp / "frontend-vanilla-js" / f"{DATE}.html").read_text(encoding="utf-8")
        self.assertNotIn("<script>alert(1)</script>", page)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", page)

    def test_embedded_index_skips_unapproved_draft(self):
        # 오늘 호가 초안인 아침에도 화면이 공개 전 초안을 내려받지 않아야 한다
        draft = "2026-10-20"
        issue = json.loads(json.dumps(self.issue))
        issue.update(date=draft, status="draft")
        issue.pop("review", None)
        (self.issues / f"{draft}.json").write_text(json.dumps(issue, ensure_ascii=False), encoding="utf-8")
        (self.issues / "index.json").write_text(json.dumps({"latest": draft, "issues": [DATE, draft]}), encoding="utf-8")
        build_pages.build()
        page = (build_pages.PUBLIC / "index.html").read_text(encoding="utf-8")
        embedded = {}
        for element_id in ("issue-data", "issue-index"):
            match = re.search(r'<script type="application/json" id="' + element_id + r'">(.*?)</script>', page, re.S)
            embedded[element_id] = json.loads(match.group(1))
        self.assertEqual(embedded["issue-index"], {"latest": DATE, "issues": [DATE]})
        self.assertEqual(embedded["issue-data"]["date"], DATE)
        self.assertFalse((build_pages.PUBLIC / f"{draft}.html").exists())

    def test_drafts_are_skipped(self):
        self.issue["status"] = "draft"
        (self.issues / f"{DATE}.json").write_text(json.dumps(self.issue, ensure_ascii=False), encoding="utf-8")
        build_pages.build()
        self.assertFalse((self.tmp / "frontend-vanilla-js" / f"{DATE}.html").exists())


class IndexNowTest(unittest.TestCase):
    def test_discovery_notification_stays_on_our_site(self):
        site = indexnow.build_feed.SITE
        body = indexnow.payload("abc12345", [], [site + "topics/", site + "topics/", "https://example.com/topics/"])
        self.assertEqual(body["urlList"], [site, site + "topics/"])

    def test_payload_lists_home_and_recent_issues(self):
        body = indexnow.payload("abc12345", [{"date": "2026-10-22"}, {"date": "2026-10-21"}, {"date": "2026-10-20"}])
        site = indexnow.build_feed.SITE
        self.assertEqual(body["urlList"], [site, site + "2026-10-22", site + "2026-10-21"])
        self.assertEqual(body["keyLocation"], site + "abc12345.txt")

    def test_payload_adds_recent_it_and_english_pages_only(self):
        site = indexnow.build_feed.SITE
        found = [site + "it/", site + "it/2026-10-22-01/", site + "it/2026-10-21-12/", site + "it/2026-10-20-01/",
                 site + "en/", site + "en/2026-10-22", site + "en/2026-10-20", site + "about/how/"]
        body = indexnow.payload("abc12345", [{"date": "2026-10-22"}, {"date": "2026-10-21"}, {"date": "2026-10-20"}], found)
        self.assertEqual(body["urlList"][3:], [site + "it/", site + "it/2026-10-22-01/", site + "it/2026-10-21-12/",
                                               site + "en/", site + "en/2026-10-22"])

    def test_hub_notification_names_only_our_feed_and_never_raises(self):
        seen = []

        def opener(request, timeout=0):
            seen.append(request)
            return FakeResponse(204)

        self.assertEqual(indexnow.notify_hub(opener), "WebSub 204: https://korea-jogan.com/feed.xml")
        self.assertEqual(seen[0].full_url, indexnow.build_feed.HUB)
        self.assertEqual(seen[0].data.decode("utf-8"), "hub.mode=publish&hub.url=https%3A%2F%2Fkorea-jogan.com%2Ffeed.xml")

        def broken(request, timeout=0):
            raise OSError("down")

        self.assertIn("WebSub 알림 실패", indexnow.notify_hub(broken))

    def test_key_file_is_published(self):
        key = indexnow.find_key()
        self.assertEqual((REPO / "frontend-vanilla-js" / f"{key}.txt").read_text(encoding="utf-8").strip(), key)


if __name__ == "__main__":
    unittest.main()

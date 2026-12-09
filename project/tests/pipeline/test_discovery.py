"""검색 진입 페이지의 본문, 링크 연결, 초안 제외와 재생성을 확인한다."""
from __future__ import annotations

import copy
import json
import re
import shutil
import tempfile
import unittest
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

REPO = Path(__file__).resolve().parents[3]

import build_discovery
import build_feed
import build_pages

DATES = ("2026-11-02", "2026-11-03")
DRAFT = "2026-11-04"
SITE = "https://korea-jogan.com"


class PageOutline(HTMLParser):
    def __init__(self, source: str):
        super().__init__(convert_charrefs=True)
        self.text = []
        self.links = []
        self.titles = []
        self.h1 = []
        self.canonical = []
        self.scripts = []
        self._hidden = 0
        self._title = False
        self._heading = False
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ("script", "style"):
            self._hidden += 1
        if tag == "script":
            self.scripts.append(attrs)
        if tag == "title":
            self._title = True
        if tag == "h1":
            self._heading = True
            self.h1.append("")
        if tag == "a":
            self.links.append(attrs.get("href", ""))
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonical.append(attrs.get("href"))

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self._hidden = max(0, self._hidden - 1)
        if tag == "title":
            self._title = False
        if tag == "h1":
            self._heading = False

    def handle_data(self, data):
        if self._hidden:
            return
        self.text.append(data)
        if self._title:
            self.titles.append(data)
        if self._heading:
            self.h1[-1] += data

    @property
    def visible(self):
        return " ".join(self.text)


class DiscoveryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.public = self.tmp / "web"
        shutil.copytree(REPO / "frontend-vanilla-js", self.public)
        for path in self.public.glob("20??-??-??.html"):
            path.unlink()
        for directory in build_discovery.FOLDERS:
            shutil.rmtree(self.public / directory, ignore_errors=True)
        self.issues_path = self.public / "data/issues"
        self.issues = [json.loads((self.issues_path / f"{date}.json").read_text()) for date in DATES]
        self.trackers_path = self.public / "data/trackers.json"
        self.trackers = json.loads(self.trackers_path.read_text())
        self.saved = (build_pages.PUBLIC, build_pages.ISSUES, build_feed.PUBLIC, build_feed.ISSUES)
        build_pages.PUBLIC = build_feed.PUBLIC = self.public
        build_pages.ISSUES = build_feed.ISSUES = self.issues_path
        self.write_index(DATES)

    def tearDown(self):
        build_pages.PUBLIC, build_pages.ISSUES, build_feed.PUBLIC, build_feed.ISSUES = self.saved
        shutil.rmtree(self.tmp)

    def write_index(self, dates):
        (self.issues_path / "index.json").write_text(json.dumps({"latest": max(dates), "issues": list(dates)}))

    def page_specs(self):
        return build_discovery.pages(self.issues, self.trackers)

    def canonical_for(self, path):
        return SITE + "/" + str(path).removesuffix("index.html")

    def local_path(self, url):
        path = urlsplit(url).path
        if path.endswith("/"):
            return self.public / path.lstrip("/") / "index.html"
        return self.public / (path.lstrip("/") + ".html")

    def test_generated_pages_have_unique_search_identity(self):
        build_pages.build()
        titles, canonical = [], []
        for spec in self.page_specs():
            with self.subTest(page=spec["path"]):
                source = (self.public / spec["path"]).read_text()
                doc = PageOutline(source)
                self.assertEqual(doc.canonical, [self.canonical_for(spec["path"])])
                self.assertEqual(len(doc.h1), 1)
                self.assertTrue(doc.h1[0].strip())
                self.assertTrue(doc.titles)
                self.assertNotIn('name="robots" content="noindex', source)
                titles.append("".join(doc.titles))
                canonical.extend(doc.canonical)
        self.assertEqual(len(titles), len(set(titles)))
        self.assertEqual(len(canonical), len(set(canonical)))

    def test_sitemap_urls_resolve_to_generated_canonical_pages(self):
        build_pages.build()
        root = ET.fromstring(build_feed.build_sitemap())
        locs = [node.text for node in root.findall("{*}url/{*}loc")]
        expected = [self.canonical_for(spec["path"]) for spec in self.page_specs()]
        for url in expected:
            self.assertIn(url, locs)
        self.assertEqual(len(locs), len(set(locs)))
        for url in locs:
            with self.subTest(url=url):
                path = self.local_path(url)
                self.assertTrue(path.exists(), f"사이트맵 주소에 HTML이 없음: {url}")
                self.assertEqual(PageOutline(path.read_text()).canonical, [url])

    def test_main_links_survive_digest_removal_and_reach_archive_and_topics(self):
        build_pages.build()
        for path in (self.public / "index.html", self.public / f"{DATES[-1]}.html"):
            with self.subTest(page=path.name):
                source = build_pages.DIGEST.sub("", path.read_text())
                paths = {urlsplit(href).path for href in PageOutline(source).links}
                self.assertIn("/archive/", paths)
                self.assertIn("/topics/", paths)
                self.assertIn("/indicators/", paths)
                self.assertIn("/" + DATES[0], paths)

    def test_all_discovery_pages_have_crawlable_routes_from_home(self):
        build_pages.build()
        expected = {self.canonical_for(spec["path"]) for spec in self.page_specs()}
        visited, pending = set(), [SITE + "/"]
        while pending:
            url = pending.pop()
            if url in visited:
                continue
            visited.add(url)
            path = self.local_path(url)
            source = build_pages.DIGEST.sub("", path.read_text())
            for href in PageOutline(source).links:
                parts = urlsplit(href)
                if parts.netloc and parts.netloc != "korea-jogan.com":
                    continue
                if not parts.path.startswith("/"):
                    continue
                candidate = SITE + parts.path
                if candidate in expected and candidate not in visited:
                    pending.append(candidate)
        self.assertTrue(expected <= visited, f"홈에서 링크로 도달하지 못함: {expected - visited}")

    def test_tracker_facts_and_pending_work_are_readable_without_javascript(self):
        pages = {spec["path"]: spec for spec in self.page_specs()}
        for tracker in self.trackers["items"]:
            with self.subTest(topic=tracker["id"]):
                doc = PageOutline(pages[f"topics/{tracker['id']}/index.html"]["body"])
                self.assertIn(tracker["summary"], doc.visible)
                self.assertIn(tracker["next"], doc.visible)
                # 메모 본문과 날짜별 "추가 대조" 기록은 나뉘어 보이되 모든 문장이 남아야 한다
                for part in re.split(r"\s*\d{4}\.\d{1,2}\.\d{1,2} 추가 대조:\s*", tracker["note"].strip()):
                    self.assertIn(part.strip(), doc.visible)
                self.assertIn(self.trackers["updated"], doc.visible)
                if tracker.get("periodUnknown"):
                    self.assertIn(tracker["label"], doc.visible)
                keywords = (tracker.get("trackingKeywords") or {}).get("exact", [])
                if keywords:
                    self.assertIn("추적 키워드 " + keywords[0], " ".join(doc.visible.split()))
                for step in tracker["steps"]:
                    self.assertIn(step["t"], doc.visible)
                for link in tracker["links"]:
                    self.assertIn(link["url"], doc.links)
                    if link.get("verification"):
                        self.assertIn(link["verification"], doc.visible)

    def test_indicator_history_keeps_basis_and_source_distinct_from_edition_date(self):
        pages = {spec["path"]: spec for spec in self.page_specs()}
        doc = PageOutline(pages["indicators/usd-krw/index.html"]["body"])
        for issue in self.issues:
            item = next(item for item in issue["nums"] if item["k"] == "원·달러 환율")
            for text in (issue["date"], item["v"], item["d"], item["ref"], item["src"]["base"], item["src"]["pub"]):
                self.assertIn(str(text), doc.visible)
            self.assertIn(item["src"]["url"], doc.links)

    def test_region_pages_keep_each_article_with_outlet_link_and_read_scope(self):
        pages = {spec["path"]: spec for spec in self.page_specs()}
        self.assertIn("regions/index.html", pages)
        for slug, name in build_discovery.REGIONS:
            items = [(issue, item) for issue in self.issues for item in issue["regions"]["items"] if item["region"] == name]
            if not items:
                self.assertNotIn(f"regions/{slug}/index.html", pages)
                continue
            with self.subTest(region=name):
                doc = PageOutline(pages[f"regions/{slug}/index.html"]["body"])
                self.assertIn(f"/regions/{slug}/", PageOutline(pages["regions/index.html"]["body"]).links)
                for issue, item in items:
                    self.assertIn(item["title"], doc.visible)
                    self.assertIn(item["summary"], doc.visible)
                    self.assertIn(item["outlet"], doc.visible)
                    self.assertIn(item["url"], doc.links)
                    self.assertIn("/" + issue["date"], doc.links)
                other = next(item for issue in self.issues for item in issue["regions"]["items"] if item["region"] != name)
                self.assertNotIn(other["title"], doc.visible)

    def test_region_page_marks_unread_articles_and_limits_history(self):
        issues = copy.deepcopy(self.issues)
        name = issues[-1]["regions"]["items"][0]["region"]
        slug = dict((n, s) for s, n in build_discovery.REGIONS)[name]
        issues[-1]["regions"]["items"][0]["body_read"] = False
        old = []
        for day in range(1, build_discovery.REGION_ISSUES + 3):
            extra = copy.deepcopy(self.issues[0])
            extra["date"] = f"2026-09-{day:02d}"
            for item in extra["regions"]["items"]:
                item["title"] = f"OLD_{day:02d}_" + item["title"]
            old.append(extra)
        pages = {spec["path"]: spec for spec in build_discovery.pages(issues + old, self.trackers)}
        doc = PageOutline(pages[f"regions/{slug}/index.html"]["body"])
        self.assertIn("제목·링크만 확인", doc.visible)
        self.assertIn("본문 확인", doc.visible)
        self.assertNotIn("OLD_01_", doc.visible)
        self.assertEqual(len(re.findall(r"<section aria-labelledby=\"d20", pages[f"regions/{slug}/index.html"]["body"])), build_discovery.REGION_ISSUES)

    def test_compare_pages_keep_summary_tables_and_article_scope(self):
        pages = {spec["path"]: spec for spec in self.page_specs()}
        index = PageOutline(pages["compare/index.html"]["body"])
        for issue in self.issues:
            for theme in issue["themes"]:
                path = f"compare/{issue['date']}-{theme['id']}/index.html"
                with self.subTest(page=path):
                    self.assertIn("/" + path.removesuffix("index.html"), index.links)
                    doc = PageOutline(pages[path]["body"])
                    self.assertEqual(doc.h1, [theme["title"]])
                    for text in theme["summary"]:
                        self.assertIn(text, doc.visible)
                    for diff in theme.get("diffs", []):
                        self.assertIn(diff["q"], doc.visible)
                        self.assertIn(diff["a"], doc.visible)
                        for row in diff["rows"]:
                            for cell in row:
                                self.assertIn(str(cell), doc.visible)
                    for article in theme["articles"]:
                        self.assertIn(article["url"], doc.links)
                        self.assertIn(article["outlet"], doc.visible)
                    if any(article["read"] is False for article in theme["articles"]):
                        self.assertIn("제목·링크만 확인", doc.visible)
                    self.assertIn("/" + issue["date"], doc.links)

    def test_it_articles_get_fixed_pages_hub_and_sitemap(self):
        issues = copy.deepcopy(self.issues)
        issues[0]["it"] = {"flow": ["흐름"], "items": [
            {"title": "반도체 수출 늘어", "summary": "반도체 요약", "url": "https://it.example/a", "outlet": "IT매체", "cat": "반도체", "figures": ["수출 10% 증가"], "body_read": True},
            {"title": "위험 링크", "summary": "요약", "url": "javascript:alert(1)"},
            {"title": "보안 사고", "summary": "보안 요약", "url": "https://it.example/b", "outlet": "보안매체", "cat": "보안"}]}
        pages = {spec["path"]: spec for spec in build_discovery.pages(issues, self.trackers)}
        date = issues[0]["date"]
        first, third = f"it/{date}-01/index.html", f"it/{date}-03/index.html"
        self.assertIn(first, pages)
        self.assertIn(third, pages)
        self.assertNotIn(f"it/{date}-02/index.html", pages, "안전하지 않은 원문 주소는 고정 페이지를 만들지 않음")
        doc = PageOutline(pages[first]["body"])
        self.assertEqual(doc.h1, ["반도체 수출 늘어"])
        self.assertIn("https://it.example/a", doc.links)
        self.assertIn("수출 10% 증가", doc.visible)
        self.assertIn(f"/it/{date}-03/", doc.links)
        self.assertIn("/" + date, doc.links)
        # 받아보기 링크는 닫힌 안내를 펼치는 공통 처리(data-reader-subscribe)를 쓴다
        self.assertIn('href="#readerSubscribe" data-reader-subscribe="it_page"', pages[first]["body"])
        self.assertTrue(pages[first]["title"].startswith("반도체 수출 늘어 · IT 뉴스 요약"))
        hub = PageOutline(pages["it/index.html"]["body"])
        self.assertIn(f"/it/{date}-01/", hub.links)
        # 방문당 1페이지를 넘기도록 원문 아래에 다음 기사를 한 건 크게 둔다. 호의 마지막 기사에는 다음 기사가 없을 수 있다
        self.assertIn(f'<nav class="discovery-next" aria-label="다음 기사"><a href="/it/{date}-03/" data-next-article><span>다음 IT 기사 →</span>', pages[first]["body"])
        self.assertLess(pages[first]["body"].index('id="source"'), pages[first]["body"].index("discovery-next"))
        self.assertEqual(pages[third]["body"].count("discovery-next"), 0)

    def test_compare_titles_are_short_and_rss_fallback_has_no_page(self):
        issues = copy.deepcopy(self.issues)
        long = "아주 긴 주제 제목입니다: " + "설명이 계속 이어지는 문장 " * 8
        issues[0]["themes"][0]["title"] = long
        issues[1]["themes"].append({**copy.deepcopy(issues[1]["themes"][0]), "id": "rss-national", "title": "전국 기사 목록 · 본문 미확인"})
        pages = {spec["path"]: spec for spec in build_discovery.pages(issues, self.trackers)}
        spec = pages[f"compare/{issues[0]['date']}-{issues[0]['themes'][0]['id']}/index.html"]
        self.assertLessEqual(len(spec["title"].split(" · ")[0]), build_discovery.TITLE_MAX)
        self.assertEqual(len(PageOutline(spec["body"]).h1), 1)
        self.assertNotIn(f"compare/{issues[1]['date']}-rss-national/index.html", pages)

    def test_compare_pages_skip_unsafe_ids_and_separate_repeated_ids_by_date(self):
        issues = copy.deepcopy(self.issues)
        issues[0]["themes"][0]["id"] = "../admin"
        issues[1]["themes"][0]["id"] = issues[0]["themes"][1]["id"] if len(issues[0]["themes"]) > 1 else "same-id"
        if len(issues[0]["themes"]) < 2:
            issues[0]["themes"].append({**copy.deepcopy(issues[0]["themes"][0]), "id": "same-id"})
        paths = [spec["path"] for spec in build_discovery.pages(issues, self.trackers) if spec["path"].startswith("compare/")]
        self.assertEqual(len(paths), len(set(paths)))
        self.assertFalse([path for path in paths if ".." in path or "admin" in path])
        shared = issues[1]["themes"][0]["id"]
        self.assertIn(f"compare/{issues[0]['date']}-{shared}/index.html", paths)
        self.assertIn(f"compare/{issues[1]['date']}-{shared}/index.html", paths)

    def test_region_and_compare_text_cannot_inject_markup_or_unsafe_links(self):
        attack = '</h1><script>window.bad=true</script><img src=x onerror="window.bad=true">'
        issues = copy.deepcopy(self.issues)
        theme = issues[0]["themes"][0]
        theme["title"] = theme["summary"][0] = attack
        theme["articles"][0]["url"] = "javascript:alert(1)"
        if theme.get("diffs"):
            theme["diffs"][0]["rows"][0][0] = attack
        item = issues[0]["regions"]["items"][0]
        item["title"] = item["summary"] = attack
        item["url"] = "javascript:alert(1)"
        for spec in build_discovery.pages(issues, self.trackers):
            self.assertNotIn("<script>window.bad", spec["body"])
            self.assertNotIn('<img src=x onerror=', spec["body"])
            self.assertNotIn("javascript:alert(1)", PageOutline(spec["body"]).links)
            if spec["path"].startswith(("compare/", "regions/")):
                # 제목은 원문 그대로 넘기고, 페이지를 조립할 때 head와 구조화 데이터에서 이스케이프한다
                html_page = build_pages.discovery_page((self.public / "index.html").read_text(), spec)
                self.assertNotIn("<script>window.bad", html_page)
                self.assertNotIn('<img src=x onerror=', html_page)

    def test_draft_is_excluded_from_histories_archive_and_sitemap(self):
        draft = copy.deepcopy(self.issues[-1])
        draft.update(date=DRAFT, status="draft")
        draft["lead"]["headline"] = "DRAFT_ONLY_HEADLINE_4D64"
        draft["nums"][0]["v"] = "DRAFT_ONLY_VALUE_4D64"
        draft["regions"]["items"][0]["title"] = "DRAFT_ONLY_REGION_4D64"
        draft["themes"][0]["title"] = "DRAFT_ONLY_THEME_4D64"
        (self.issues_path / f"{DRAFT}.json").write_text(json.dumps(draft, ensure_ascii=False))
        self.write_index((*DATES, DRAFT))
        specs = build_discovery.pages([*self.issues, draft], self.trackers)
        for spec in specs:
            self.assertNotIn("DRAFT_ONLY_", spec["body"])
        build_pages.build()
        self.assertFalse((self.public / f"{DRAFT}.html").exists())
        self.assertFalse(list((self.public / "compare").glob(f"{DRAFT}-*")))
        self.assertNotIn(SITE + "/" + DRAFT, build_feed.build_sitemap())
        home = PageOutline(build_pages.DIGEST.sub("", (self.public / "index.html").read_text()))
        self.assertNotIn("/" + DRAFT, home.links)

    def test_data_text_cannot_inject_markup(self):
        attack = '</h1><script>window.bad=true</script><img src=x onerror="window.bad=true">'
        trackers = copy.deepcopy(self.trackers)
        trackers["items"][0]["summary"] = attack
        issues = copy.deepcopy(self.issues)
        issues[0]["nums"][0]["ref"] = attack
        for spec in build_discovery.pages(issues, trackers):
            self.assertNotIn("<script>window.bad", spec["body"])
            self.assertNotIn('<img src=x onerror=', spec["body"])
        topic = next(spec for spec in build_discovery.pages(issues, trackers) if spec["path"] == f"topics/{trackers['items'][0]['id']}/index.html")
        self.assertIn(attack, PageOutline(topic["body"]).visible)

    def test_unsafe_source_urls_are_never_clickable(self):
        unsafe = ("javascript:alert(1)", "data:text/html,bad", "https://example.com/\nbad", "https:///missing-host")
        for url in unsafe:
            with self.subTest(url=url):
                trackers = copy.deepcopy(self.trackers)
                trackers["items"][0]["links"][0]["url"] = url
                issues = copy.deepcopy(self.issues)
                issues[0]["nums"][0]["src"]["url"] = url
                for spec in build_discovery.pages(issues, trackers):
                    self.assertNotIn(url, PageOutline(spec["body"]).links)

    def test_rebuild_removes_obsolete_generated_topics_but_preserves_handwritten_files(self):
        build_pages.build()
        topic = self.trackers["items"][0]
        removed = self.public / f"topics/{topic['id']}/index.html"
        self.assertTrue(removed.exists())
        handwritten = self.public / "topics/editorial-note.html"
        handwritten.write_text("<h1>편집자가 직접 쓴 안내</h1>")
        self.trackers["items"] = self.trackers["items"][1:]
        self.trackers_path.write_text(json.dumps(self.trackers, ensure_ascii=False))
        build_pages.build()
        self.assertFalse(removed.exists())
        self.assertTrue(handwritten.exists())
        self.assertNotIn(self.canonical_for(f"topics/{topic['id']}/index.html"), build_feed.build_sitemap())

    def test_no_published_editions_cannot_leave_old_indexable_content(self):
        build_pages.build()
        generated = [self.public / spec["path"] for spec in self.page_specs()]
        for issue in self.issues:
            issue["status"] = "draft"
            (self.issues_path / f"{issue['date']}.json").write_text(json.dumps(issue, ensure_ascii=False))
        build_pages.build()
        self.assertTrue(all(not path.exists() for path in generated))
        for date in DATES:
            self.assertFalse((self.public / (date + ".html")).exists())
        home_source = (self.public / "index.html").read_text()
        home = PageOutline(home_source)
        self.assertNotIn(self.issues[-1]["lead"]["headline"], home.visible)
        for date in DATES:
            self.assertNotIn("/" + date, home.links)
        embedded = re.search(r'<script type="application/json" id="issue-data">(.*?)</script>', home_source, re.S)
        self.assertIsNotNone(embedded)
        self.assertIsNone(json.loads(embedded.group(1)))

    def test_rebuild_is_idempotent(self):
        build_pages.build()
        paths = [spec["path"] for spec in self.page_specs()] + ["index.html", *(date + ".html" for date in DATES)]
        once = {path: (self.public / path).read_bytes() for path in paths}
        build_pages.build()
        self.assertEqual(once, {path: (self.public / path).read_bytes() for path in paths})


if __name__ == "__main__":
    unittest.main()

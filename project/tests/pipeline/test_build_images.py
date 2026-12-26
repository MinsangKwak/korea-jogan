"""원문 대표 사진 주소는 meta 태그에서 https 주소만 고르고, robots.txt가 막은 기사는 읽지 않는다."""
from __future__ import annotations

import unittest

import build_images


class ImagesTest(unittest.TestCase):
    def test_og_image_wins_and_relative_or_http_becomes_https(self):
        page = ('<meta name="twitter:image" content="https://a.example/t.jpg">'
                '<meta content="/photo/1.jpg?w=800&amp;h=400" property="og:image">')
        self.assertEqual(build_images.image_from_html(page, "https://news.example/a/1"),
                         "https://news.example/photo/1.jpg?w=800&h=400")
        page = "<meta property='og:image' content='http://img.example/p.jpg'>"
        self.assertEqual(build_images.image_from_html(page, "https://news.example/"), "https://img.example/p.jpg")

    def test_logos_scripts_and_missing_images_give_nothing(self):
        base = "https://news.example/a"
        for page in ('<meta property="og:image" content="https://news.example/img/logo.png">',
                     '<meta property="og:image" content="javascript:alert(1)">',
                     '<meta property="og:title" content="제목">', ""):
            self.assertEqual(build_images.image_from_html(page, base), "", page)
        # 로고면 다음 후보로 넘어간다
        page = ('<meta property="og:image" content="https://news.example/default_og.png">'
                '<meta name="twitter:image" content="https://news.example/photo/2.jpg">')
        self.assertEqual(build_images.image_from_html(page, base), "https://news.example/photo/2.jpg")

    def test_collect_respects_robots_and_reuses_same_day_cache(self):
        issue = {"date": "2026-12-09", "it": {"items": [{"url": "https://open.example/a"}]},
                 "national": {"items": [{"url": "https://closed.example/b"}, {"url": "https://open.example/c"}]}}
        fetched = []

        def fetch(url, limit=None):
            fetched.append(url)
            if url.endswith("/robots.txt"):
                return b"User-agent: *\nDisallow: /\n" if "closed" in url else b""
            return f'<meta property="og:image" content="https://cdn.example{url[-2:]}.jpg">'.encode()

        cache = {"date": "2026-12-09", "images": {"https://open.example/c": "https://cdn.example/old.jpg"}}
        result = build_images.collect(issue, cache, fetch)
        self.assertEqual(result["images"], {"https://open.example/a": "https://cdn.example/a.jpg",
                                            "https://open.example/c": "https://cdn.example/old.jpg"})
        self.assertEqual(result["checked"], 3)
        self.assertNotIn("https://closed.example/b", fetched)
        self.assertNotIn("https://open.example/c", fetched)

    def test_cache_from_earlier_day_is_reused_and_tracker_links_are_added(self):
        issue = {"date": "2026-12-10", "it": {"items": [{"url": "https://open.example/a"}]}}
        trackers = {"items": [{"links": [{"url": "https://open.example/old", "date": "2026-11-01"},
                                         {"url": "https://open.example/t", "date": "2026-12-08"},
                                         {"url": "http://open.example/plain", "date": "2026-12-09"}]}]}
        self.assertEqual(build_images.tracker_urls(trackers), ["https://open.example/t", "https://open.example/old"])
        fetched = []

        def fetch(url, limit=None):
            fetched.append(url)
            return b"" if url.endswith("/robots.txt") else f'<meta property="og:image" content="https://cdn.example{url[-2:]}.jpg">'.encode()

        cache = {"date": "2026-12-09", "images": {"https://open.example/a": "https://cdn.example/kept.jpg"}}
        result = build_images.collect(issue, cache, fetch, extra=build_images.tracker_urls(trackers))
        self.assertEqual(result["date"], "2026-12-10")
        self.assertEqual(result["images"]["https://open.example/a"], "https://cdn.example/kept.jpg")
        self.assertEqual(result["images"]["https://open.example/t"], "https://cdn.example/t.jpg")
        self.assertNotIn("https://open.example/a", fetched)

    def test_pages_without_a_photo_are_remembered_but_failures_are_retried(self):
        issue = {"date": "2026-12-09", "it": {"items": [{"url": "https://open.example/none"}, {"url": "https://open.example/down"}]}}

        def fetch(url, limit=None):
            if url.endswith("down"):
                raise OSError("timeout")
            return b""

        first = build_images.collect(issue, None, fetch)
        self.assertEqual(first["none"], ["https://open.example/none"])
        fetched = []

        def again(url, limit=None):
            fetched.append(url)
            return fetch(url, limit)

        build_images.collect(issue, first, again)
        self.assertNotIn("https://open.example/none", fetched)
        self.assertIn("https://open.example/down", fetched)

    def test_lead_photo_comes_from_lead_url_not_first_article(self):
        issue = {"date": "2026-12-26", "lead": {"url": "https://open.example/theme"},
                 "national": {"items": [{"url": "https://open.example/first"}]}}
        self.assertEqual(build_images.lead_url(issue), "https://open.example/theme")
        self.assertEqual(build_images.article_urls(issue), ["https://open.example/theme", "https://open.example/first"])
        # lead.url이 없는 지난 호는 다른 기사 사진으로 대신하지 않고, 빈 주소는 목록에 넣지 않는다
        del issue["lead"]
        self.assertEqual(build_images.lead_url(issue), "")
        self.assertEqual(build_images.article_urls(issue), ["https://open.example/first"])


if __name__ == "__main__":
    unittest.main()

"""robots.txt가 검색 엔진·AI 검색·주요 AI 학습 봇은 들이고 과도한 수집·SEO 봇은 막는지 본다."""
from __future__ import annotations

import unittest
from pathlib import Path
from urllib.robotparser import RobotFileParser

ROBOTS = Path(__file__).resolve().parents[3] / "frontend-vanilla-js" / "robots.txt"
SITE = "https://korea-jogan.com"


class RobotsTest(unittest.TestCase):
    def setUp(self):
        self.rp = RobotFileParser()
        self.rp.parse(ROBOTS.read_text(encoding="utf-8").splitlines())

    def test_search_engines_can_render_pages(self):
        for bot in ("Googlebot", "Yeti", "Bingbot", "Daumoa"):
            for path in ("/", "/2026-10-19", "/data/issues/index.json", "/src/main.js"):
                self.assertTrue(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")
            self.assertFalse(self.rp.can_fetch(bot, SITE + "/admin/"), bot)

    def test_heavy_scrapers_and_seo_crawlers_are_blocked(self):
        for bot in ("Bytespider", "Diffbot", "AhrefsBot", "SemrushBot"):
            for path in ("/", "/2026-10-19", "/topics/"):
                self.assertFalse(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")

    def test_major_ai_training_bots_read_public_pages_and_ai_files(self):
        for bot in ("GPTBot", "ClaudeBot", "CCBot", "Google-Extended", "Applebot-Extended"):
            for path in ("/", "/it/", "/llms.txt", "/llms-full.txt", "/feed.json", "/it/2026-11-30-01/index.md"):
                self.assertTrue(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")
            for path in ("/admin/", "/data/issues/index.json"):
                self.assertFalse(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")

    def test_ai_answer_bots_read_pages_but_not_raw_data(self):
        for bot in ("OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User"):
            for path in ("/", "/2026-10-19", "/topics/", "/indicators/usd-krw/", "/llms.txt", "/it/today.json"):
                self.assertTrue(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")
            for path in ("/admin/", "/data/issues/index.json", "/src/main.js"):
                self.assertFalse(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")

    def test_each_bot_is_listed_once(self):
        agents = [line.split(":", 1)[1].strip() for line in ROBOTS.read_text(encoding="utf-8").splitlines() if line.startswith("User-agent:")]
        self.assertEqual(len(agents), len(set(agents)))

    def test_other_bots_skip_admin_and_raw_data(self):
        self.assertTrue(self.rp.can_fetch("SomeBot", SITE + "/"))
        for path in ("/admin/", "/data/issues/index.json", "/src/main.js"):
            self.assertFalse(self.rp.can_fetch("SomeBot", SITE + path), path)
        self.assertIn("Sitemap: https://korea-jogan.com/sitemap.xml", ROBOTS.read_text(encoding="utf-8"))
        self.assertIn("Sitemap: https://korea-jogan.com/news-sitemap.xml", ROBOTS.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()

"""robots.txt가 검색 엔진과 모든 AI 봇은 들이고 SEO 분석 봇만 막는지 본다."""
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

    def test_seo_crawlers_are_blocked(self):
        for bot in ("AhrefsBot", "SemrushBot", "MJ12bot"):
            for path in ("/", "/2026-10-19", "/topics/"):
                self.assertFalse(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")

    def test_every_ai_bot_reads_pages_ai_files_and_raw_data(self):
        # 2026-12-15: AI 답변·학습 확산을 위해 예전에 막던 수집 봇까지 모두 연다
        bots = ("GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot",
                "Google-Extended", "Applebot", "Applebot-Extended", "CCBot", "Bytespider", "Diffbot", "YouBot",
                "DuckAssistBot", "MistralAI-User", "cohere-training-data-crawler", "AI2Bot")
        for bot in bots:
            for path in ("/", "/2026-10-19", "/it/", "/topics/", "/llms.txt", "/llms-full.txt", "/feed.json",
                         "/it/2026-11-30-01/index.md", "/data/issues/index.json", "/api/v1/index.json"):
                self.assertTrue(self.rp.can_fetch(bot, SITE + path), f"{bot} {path}")
            self.assertFalse(self.rp.can_fetch(bot, SITE + "/admin/"), bot)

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

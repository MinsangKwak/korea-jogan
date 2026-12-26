"""영어 지면(/en/)과 영어 번역본 검사를 임시 폴더에서 확인한다.

사용: python -m unittest discover -s project/tests
"""
from __future__ import annotations

import io
import json
import re
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]

import build_english
import build_pages
import validate

DATE = "2026-10-19"


class EnglishTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        shutil.copytree(REPO / "frontend-vanilla-js", self.tmp / "frontend-vanilla-js")
        self.public = self.tmp / "frontend-vanilla-js"
        self.issues = self.public / "data" / "issues"
        shutil.rmtree(self.issues / "en", ignore_errors=True)
        (self.issues / "index.json").write_text(json.dumps({"latest": DATE, "issues": [DATE]}), encoding="utf-8")
        # 기준 호 하나만 남기므로 다른 호를 가리키는 정정 기록은 비운다
        (self.public / "data" / "corrections.json").write_text(json.dumps({"items": []}), encoding="utf-8")
        self.saved = (build_pages.PUBLIC, build_pages.ISSUES, validate.ROOT, validate.ISSUES)
        build_pages.PUBLIC, build_pages.ISSUES = self.public, self.issues
        validate.ROOT, validate.ISSUES = self.tmp, self.issues
        self.issue = json.loads((self.issues / f"{DATE}.json").read_text(encoding="utf-8"))

    def tearDown(self):
        build_pages.PUBLIC, build_pages.ISSUES, validate.ROOT, validate.ISSUES = self.saved
        shutil.rmtree(self.tmp)

    def translate(self, **extra):
        en = build_english.skeleton(self.issue)
        first = (self.issue.get("it") or self.issue["national"])["items"][0]
        en["articles"] = {first["url"]: {"title": "Translated first story", "summary": "An English summary."}}
        en["lead"]["headline"] = "English lead headline"
        en.update(extra)
        (self.issues / "en").mkdir(exist_ok=True)
        (self.issues / "en" / f"{DATE}.json").write_text(json.dumps(en, ensure_ascii=False), encoding="utf-8")
        return first

    def test_translation_that_does_not_line_up_with_korean_issue_is_rejected(self):
        self.translate()
        self.assertEqual(validate.check_english([DATE]), [])
        en = build_english.skeleton(self.issue)
        self.translate(briefs=en["briefs"][:-1], articles={"https://elsewhere.example/x": {"title": "t", "summary": "s"}})
        errors = " ".join(validate.check_english([DATE]))
        self.assertIn("briefs 개수", errors)
        self.assertIn("없는 원문 주소", errors)

    def test_english_home_without_translation_keeps_english_chrome_and_pairs_with_korean_home(self):
        build_pages.build()
        home = (self.public / "index.html").read_text(encoding="utf-8")
        page = (self.public / "en" / "index.html").read_text(encoding="utf-8")
        self.assertIn('<html lang="en"', page)
        for html in (home, page):
            self.assertIn('<link rel="alternate" hreflang="en" href="https://korea-jogan.com/en/">', html)
            self.assertIn('<link rel="alternate" hreflang="ko" href="https://korea-jogan.com/">', html)
        self.assertIn('<link rel="canonical" href="https://korea-jogan.com/en/">', page)
        self.assertIn(">IT Briefing<", page)
        self.assertIn('href="/?lang=ko"', page)
        self.assertRegex(page, r'href="/en/"[^>]*aria-current="true" data-lang="en"')
        self.assertNotIn('id="issue-en"', page)
        # 번역본이 없으면 호별 영어 페이지를 만들지 않고 한국어 호에 짝을 달지 않는다
        self.assertFalse((self.public / "en" / f"{DATE}.html").exists())
        self.assertNotIn('rel="alternate" hreflang="en"', (self.public / f"{DATE}.html").read_text(encoding="utf-8"))
        # /en/ 아래에서도 자원을 찾도록 상대 주소가 남지 않는다
        self.assertEqual(re.findall(r'\b(?:href|src)="(?:src|assets)/', page), [])
        self.assertIn('http-equiv="Content-Security-Policy"', page)

    def test_translation_builds_dated_english_page_and_is_idempotent(self):
        first = self.translate()
        build_pages.build()
        page = (self.public / "en" / f"{DATE}.html").read_text(encoding="utf-8")
        self.assertIn("English lead headline", page)
        self.assertIn("Translated first story", page)
        self.assertIn('id="issue-en"', page)
        self.assertIn(f'<link rel="alternate" hreflang="en" href="https://korea-jogan.com/en/{DATE}">', (self.public / f"{DATE}.html").read_text(encoding="utf-8"))
        data = json.loads(re.search(r'<script type="application/json" id="issue-en">(.*?)</script>', page, re.S)[1])
        self.assertEqual(data["articles"][first["url"]]["title"], "Translated first story")
        once = {p: p.read_bytes() for p in (self.public / "en").glob("*.html")}
        build_pages.build()
        self.assertEqual(once, {p: p.read_bytes() for p in (self.public / "en").glob("*.html")})

    def test_localize_overlays_only_filled_fields(self):
        first = self.translate()
        merged = build_english.localize(self.issue, json.loads((self.issues / "en" / f"{DATE}.json").read_text(encoding="utf-8")))
        items = (merged.get("it") or merged["national"])["items"]
        self.assertEqual(items[0]["title"], "Translated first story")
        self.assertEqual(items[0]["url"], first["url"])
        # 영어로 채우지 않은 칸은 원래 값 그대로다
        self.assertEqual(merged["date"], self.issue["date"])
        self.assertEqual(len(merged["national"]["items"]), len(self.issue["national"]["items"]))

    def test_dictionary_replaces_whole_text_only(self):
        words, patterns = build_english.dictionary(self.public)
        html = '<p>지난 호</p><p>지난 호 모아보기 더보기</p><a aria-label="닫기">x</a><script>var a = "지난 호";</script><p>[사회]</p>'
        out = build_english.translate_markup(html, words, patterns)
        self.assertIn("<p>Past Issues</p>", out)
        self.assertIn("<p>지난 호 모아보기 더보기</p>", out)
        self.assertIn('aria-label="Close"', out)
        self.assertIn('var a = "지난 호";', out)
        self.assertIn("<p>[Society]</p>", out)

    def run_validate(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = validate.main([])
        return code, buf.getvalue()

    def test_validate_checks_translation_shape(self):
        self.translate()
        self.assertEqual(self.run_validate()[0], 0)
        self.translate(date="2026-10-20")
        code, out = self.run_validate()
        self.assertEqual(code, 1)
        self.assertIn("date가 파일 이름과 다름", out)
        self.translate(articles={"https://example.com/a": {"title": "<b>x</b>", "summary": ""}})
        self.assertIn("'<'를 쓰지 않음", self.run_validate()[1])


if __name__ == "__main__":
    unittest.main()

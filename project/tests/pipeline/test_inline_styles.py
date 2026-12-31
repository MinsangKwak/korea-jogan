"""첫 진입 지면에 CSS를 넣는 배포 후처리를 검사한다."""
import base64
import hashlib
import html
import re
import tempfile
import unittest
from pathlib import Path

import inline_styles

PAGE_FONT = '<style>@font-face{font-family:"Jogan Serif Page";src:url("/assets/fonts/serif-page-0.woff2");unicode-range:U+AC00-AC01}</style>\n'
CHUNK = '@font-face{font-family:"Jogan Serif";src:url(../fonts/1.woff2);unicode-range:U+AC00-AC03}'
HASHED = "'sha256-"


def page(policy, font=""):
    return ('<meta http-equiv="Content-Security-Policy" content="' + html.escape(policy) + '">\n'
            '<link rel="stylesheet" href="assets/css/a.css?v=1">\n' + font)


class InlineStylesTest(unittest.TestCase):
    def run_inline(self, source):
        with tempfile.TemporaryDirectory() as directory:
            site = Path(directory)
            (site / "assets/css").mkdir(parents=True)
            (site / "assets/css/a.css").write_text(CHUNK, encoding="utf-8")
            (site / "index.html").write_text(source, encoding="utf-8")
            inline_styles.inline(site, site / "index.html")
            return (site / "index.html").read_text(encoding="utf-8")

    def test_strict_policy_allows_only_the_inlined_styles(self):
        """CSP 속성의 &#x27; 안 세미콜론에서 잘리면 넣은 스타일이 전부 막힌다."""
        out = self.run_inline(page("default-src 'self'; style-src 'self'; font-src 'self'"))
        css = re.search(r"<style>(.*?)</style>", out, re.S)[1]
        digest = base64.b64encode(hashlib.sha256(css.encode()).digest()).decode()
        policy = html.unescape(re.search(r'content="([^"]*)"', out)[1])
        self.assertEqual(policy, f"default-src 'self'; style-src 'self' {HASHED}{digest}'; font-src 'self'")

    def test_unsafe_inline_policy_is_left_alone(self):
        """지문을 더하면 브라우저가 unsafe-inline을 무시한다."""
        out = self.run_inline(page("style-src 'self' 'unsafe-inline'"))
        self.assertNotIn(HASHED, out)

    def test_page_font_comes_first_and_chunks_skip_its_characters(self):
        out = self.run_inline(page("style-src 'self' 'unsafe-inline'", PAGE_FONT))
        self.assertLess(out.index("Jogan Serif Page"), out.index("fonts/1.woff2"))
        self.assertIn('url("/assets/fonts/1.woff2");unicode-range:U+AC02-AC03', out)


if __name__ == "__main__":
    unittest.main()

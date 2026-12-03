"""지금까지 고친 버그를 하나의 예제가 아니라 입력 공간 전체에 대한 속성으로 다시 확인한다.

각 검사 이름 옆의 커밋이 원래 수정이다. 예제 검사는 기존 위치에 그대로 두고, 여기서는 같은 버그가 어떤 입력에서도 돌아오지 않는지 본다.
"""
from __future__ import annotations

import contextlib
import io
import json
import unittest
import urllib.error
from datetime import date, timedelta
from unittest import mock
from urllib.parse import urlencode

from properties.support import REPO  # noqa: F401  경로 등록과 hypothesis 설정을 먼저 한다
from hypothesis import assume, given, strategies as st

import article_http
import build_discovery
import build_it_extras
import notify_email
import publish_pending
import site_header
from edition_api import API_ROOT

DAYS = st.dates(min_value=date(2024, 1, 1), max_value=date(2035, 12, 31))
# 지면 이름표·질문 제목처럼 사람이 쓰는 글: 한글·영문·기호·HTML 특수문자를 섞는다
TEXT = st.text(st.characters(codec="utf-8", exclude_categories=("Cs", "Cc")), max_size=40)
SECTION_KEYS = [key for key, _href, _name in site_header.SECTIONS]


class HeaderLabelTest(unittest.TestCase):
    """2a4b131: 반복 변수가 위치 표시 label 인자를 덮어써 모든 페이지가 마지막 지면 이름(지난 호)을 보였다."""

    @given(section=st.sampled_from(SECTION_KEYS + ["", "unknown"]), label=TEXT, edition=st.booleans())
    def test_location_shows_given_label_and_index_keeps_every_section_name(self, section, label, edition):
        page = site_header.markup(section, edition=edition, label=label)
        expected = site_header.escape(label or ("IT 브리핑" if edition else "편집국"))
        self.assertIn(f'<span id="paperSection">{expected}</span>', page)
        index = page.split('<ul id="catNav"', 1)[1].split("</ul>", 1)[0]
        for _key, _href, name in site_header.SECTIONS:
            self.assertIn(f">{name}</a></li>", index)
        # 현재 지면 표시는 알려진 지면일 때만 정확히 한 번
        self.assertEqual(index.count('aria-current="page"'), 1 if section in SECTION_KEYS else 0)


class FakeStatusResponse:
    def __init__(self, status):
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


# 응답 하나: 상태 코드(정수)나 연결 실패(None)
OUTCOME = st.one_of(st.none(), st.integers(min_value=200, max_value=599))


def fake_urlopen(head, get, calls):
    def opener(request, timeout):
        calls.append(request.get_method())
        outcome = head if request.get_method() == "HEAD" else get
        if outcome is None:
            raise urllib.error.URLError("down")
        if outcome >= 400:
            raise urllib.error.HTTPError(request.full_url, outcome, "error", {}, None)
        return FakeStatusResponse(outcome)
    return opener


class LinkStateTest(unittest.TestCase):
    """cf8d2f9: HEAD에만 404를 주는 매체 원문을 끊긴 링크로 표시했다."""

    @given(head=OUTCOME, get=OUTCOME)
    def test_head_error_never_decides_alone(self, head, get):
        calls = []
        with mock.patch.object(build_it_extras.urllib.request, "urlopen", fake_urlopen(head, get, calls)):
            state = build_it_extras.link_state("https://example.com/a")
        if head is None:
            # 연결 자체가 안 되면 GET을 다시 보내지 않고 확인 불가(None)로 둔다
            self.assertEqual((state, calls), (None, ["HEAD"]))
        elif head < 400:
            self.assertEqual((state, calls), (head, ["HEAD"]))
        else:
            # HEAD 오류는 GET 결과로만 판정한다. 끊긴 링크 표시는 GET도 404·410일 때뿐이다
            self.assertEqual((state, calls), (get, ["HEAD", "GET"]))
        if state in build_it_extras.BROKEN_STATUS:
            self.assertIn(get if head is not None and head >= 400 else head, build_it_extras.BROKEN_STATUS)


PARAM_NAME = st.text(st.characters(codec="ascii", categories=("L", "N")), min_size=1, max_size=8)
PARAM_VALUE = st.text(st.characters(codec="utf-8", exclude_categories=("Cs",)), max_size=12)


class RewrittenPathTest(unittest.TestCase):
    """cd260db: Vercel이 원래 경로에 덧붙인 resource가 검색 매개변수로 남아 400을 냈다."""

    @given(path=st.sampled_from([API_ROOT + "/articles", API_ROOT + "/index.json", "/api/articles", "/elsewhere"]),
           params=st.lists(st.tuples(PARAM_NAME, PARAM_VALUE), max_size=6),
           resources=st.lists(st.sampled_from(["articles", "index.json", "editions/2026-11-30.json"]), max_size=2),
           position=st.integers(min_value=0, max_value=6))
    def test_resource_never_reaches_search_parameters(self, path, params, resources, position):
        assume(all(name != "resource" for name, _ in params))
        pairs = list(params)
        for value in resources:
            pairs.insert(min(position, len(pairs)), ("resource", value))
        assume(len(pairs) <= 16)
        route, values = article_http.rewritten_path({"PATH_INFO": path, "QUERY_STRING": urlencode(pairs)})
        self.assertNotIn("resource", values)
        if path == "/api/articles":
            # 재작성 경로는 resource가 정확히 하나일 때만 그 자원으로, 아니면 빈 경로(404)로 간다
            self.assertEqual(route, API_ROOT + "/" + resources[0] if len(resources) == 1 else "")
        else:
            self.assertEqual(route, path)
            expected = {}
            for name, value in params:
                expected.setdefault(name, []).append(value)
            self.assertEqual(values, expected)


class AutoPublishLabelTest(unittest.TestCase):
    """6257698: 정상 발행된 오늘 호까지 '자동 복구 발행'으로 기록했다."""

    @given(day=DAYS)
    def test_only_past_days_in_the_window_are_recoveries(self, day):
        today = day.isoformat()
        window = publish_pending.recent_days(today)
        # 발행 창은 오늘로 끝나는 연속 7일이고 오름차순이다
        self.assertEqual(window, [(day - timedelta(days=offset)).isoformat() for offset in range(6, -1, -1)])
        for target in window:
            message = publish_pending.commit_message(target, today)
            self.assertTrue(message.startswith(f"data(issue): {target}호 "))
            self.assertEqual(message.endswith("자동 복구 발행"), target < today)
            self.assertEqual(message.endswith(" 자동 발행"), target == today)


class FakeButtondownResponse:
    def __init__(self, payload):
        self.status = 200 if payload is not None else 500
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return json.dumps(self.payload).encode()


class ManualMailResultTest(unittest.TestCase):
    """29a0c3d: 실패 안내에도 '이메일 발송'이 들어가 수동 발송 실패를 성공으로 통과시켰다."""

    @given(day=DAYS, draft=st.sampled_from(["ok", "no-id", "http", "network"]), patch=st.sampled_from(["ok", "http", "network"]),
           status=st.sampled_from(["published", "draft", None]), key=st.sampled_from(["", "  ", "key"]))
    def test_last_line_is_success_only_when_both_calls_succeed(self, day, draft, patch, status, key):
        issue = {"date": day.isoformat(), "status": status, "it": {"items": []}, "national": {"items": []}, "themes": []}
        if status is None:
            del issue["status"]

        def opener(request, timeout):
            outcome = draft if request.get_method() == "POST" else patch
            if outcome == "http":
                raise urllib.error.HTTPError(request.full_url, 503, "busy", {}, None)
            if outcome == "network":
                raise urllib.error.URLError("down")
            return FakeButtondownResponse({"id": "e1"} if outcome == "ok" else {})

        # main()과 같은 순서로 결과를 마지막 줄에 찍는다. opener는 기본 인자라 직접 넘겨야 실제 API에 닿지 않는다
        out = io.StringIO()
        with mock.patch.object(notify_email, "show", lambda *_args: issue), contextlib.redirect_stdout(out):
            print(notify_email.run_date(day.isoformat(), "HEAD", env={"BUTTONDOWN_API_KEY": key}, opener=opener))
        last = out.getvalue().rstrip("\n").split("\n")[-1]
        sent = status == "published" and key.strip() and draft == "ok" and patch == "ok"
        # newsletter.yml은 마지막 줄이 정확히 이 문장일 때만 통과시킨다
        self.assertEqual(last == f"{day.isoformat()}호 이메일 발송", bool(sent), out.getvalue())


class SafeLinkTest(unittest.TestCase):
    """225062f: 기사 원문 주소를 그대로 href에 넣어 javascript:·자격 증명 주소가 링크가 될 수 있었다."""

    @given(url=st.one_of(TEXT, st.builds(lambda scheme, rest: scheme + rest,
                                          st.sampled_from(["https://", "http://", "javascript:", "JAVASCRIPT:", "data:", "//", "https://u:p@", " https://"]),
                                          TEXT)),
           label=TEXT)
    def test_only_plain_http_links_become_anchors(self, url, label):
        html = build_discovery.source_link(url, label)
        if html.startswith("<a "):
            href = html.split('href="', 1)[1].split('"', 1)[0]
            self.assertTrue(url.lower().startswith(("http://", "https://")))
            self.assertNotIn("@", url.split("/", 3)[2] if url.count("/") >= 2 else url)
            self.assertNotRegex(href, r"[\s<>\"]")
        else:
            self.assertEqual(html, build_discovery.esc(label))
        self.assertNotIn("<script", html.lower())


if __name__ == "__main__":
    unittest.main()

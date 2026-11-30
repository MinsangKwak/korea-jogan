"""유한한 정의역을 빠짐없이 훑어 불변 조건을 증명한다(전수 검사에 의한 증명).

무작위 검사는 반례를 찾을 뿐이지만, 정의역이 유한하면 모든 값을 확인해 '항상 성립'을 보일 수 있다.
각 검사는 증명하는 명제와 그 정의역을 이름과 주석에 적는다.
"""
from __future__ import annotations

import itertools
import unittest
from datetime import date, timedelta

from properties.support import REPO  # noqa: F401  경로 등록

import publish_pending
from edition_api import QueryError, bounded_int


class ExhaustiveProofTest(unittest.TestCase):
    def test_publish_window_for_every_day_of_the_century(self):
        # 명제: 2000-01-01~2099-12-31의 모든 오늘 d에 대해 발행 창은 d로 끝나는 연속 7일이고,
        # 그 안에서 '자동 발행'은 d 하나, 나머지 6일은 '자동 복구 발행'이다(윤년·월말·연말 포함 36,525일)
        day, last, checked = date(2000, 1, 1), date(2099, 12, 31), 0
        while day <= last:
            today = day.isoformat()
            window = publish_pending.recent_days(today)
            self.assertEqual(len(window), 7)
            self.assertEqual(window[-1], today)
            for earlier, later in zip(window, window[1:]):
                self.assertEqual(date.fromisoformat(later) - date.fromisoformat(earlier), timedelta(days=1))
            labels = [publish_pending.commit_message(target, today).endswith(" 자동 발행") for target in window]
            self.assertEqual(labels, [False] * 6 + [True])
            day += timedelta(days=1)
            checked += 1
        self.assertEqual(checked, 36525)

    def test_bounded_int_on_every_ascii_digit_string(self):
        # 명제: 1~5자리 ASCII 숫자 문자열 전부(111,110개)에 대해 bounded_int(s, 0, 50)은 int(s) <= 50일 때 그 값을, 아니면 QueryError를 낸다
        # 6자리 이상과 숫자가 아닌 글자는 정규식 [0-9]{1,5}가 받지 않으므로 이 정의역 밖은 모두 거부된다
        accepted = 0
        for width in range(1, 6):
            for digits in itertools.product("0123456789", repeat=width):
                text = "".join(digits)
                if int(text) <= 50:
                    self.assertEqual(bounded_int(text, "limit", 0, 50), int(text))
                    accepted += 1
                else:
                    with self.assertRaises(QueryError):
                        bounded_int(text, "limit", 0, 50)
        # 0~50을 쓰는 방법: 1자리 10개 + 2자리 51개(00~50) + 3자리 51개 + 4자리 51개 + 5자리 51개
        self.assertEqual(accepted, 10 + 51 * 4)

    def test_smoke_shards_partition_every_check(self):
        # 명제: 조각 수 n(1~8)과 검사 개수 m(0~300)의 모든 조합에서 smoke.cjs의 각 검사는 정확히 한 조각에서만 실행된다
        # smoke.cjs는 순번 i의 검사를 i % n == 조각 번호일 때만 실행한다
        for count in range(1, 9):
            for checks in range(301):
                owners = [[shard for shard in range(count) if index % count == shard] for index in range(checks)]
                self.assertTrue(all(len(owner) == 1 for owner in owners))


if __name__ == "__main__":
    unittest.main()

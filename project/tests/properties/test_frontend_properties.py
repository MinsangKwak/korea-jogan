"""지면 스크립트 속성 검사(project/tests/frontend/properties.mjs)를 파이썬 전체 검사에서 함께 돌린다."""
from __future__ import annotations

import os
import shutil
import subprocess
import unittest

from properties.support import REPO

SCRIPT = REPO / "project/tests/frontend/properties.mjs"
FAST_CHECK = REPO / "project/tests/browser/node_modules/fast-check"


class FrontendPropertiesTest(unittest.TestCase):
    def test_fast_check_properties_pass(self):
        if not shutil.which("node") or not FAST_CHECK.is_dir():
            if os.environ.get("JOGAN_REQUIRE_PROPERTIES") == "1":
                self.fail("node 또는 fast-check가 없습니다(cd project/tests/browser && npm ci)")
            self.skipTest("node 또는 fast-check가 없어 지면 속성 검사를 건너뜁니다")
        result = subprocess.run(["node", "--test", str(SCRIPT)], cwd=REPO, capture_output=True, text=True, timeout=180)
        self.assertEqual(result.returncode, 0, result.stdout[-4000:] + result.stderr[-2000:])


class AdminInsightsTest(unittest.TestCase):
    """관리자 화면 통계 해석(admin/insights.js)은 node만 있으면 돈다."""

    def test_admin_insights(self):
        if not shutil.which("node"):
            self.skipTest("node가 없어 관리자 통계 해석 검사를 건너뜁니다")
        script = REPO / "project/tests/frontend/admin-insights.mjs"
        result = subprocess.run(["node", "--test", str(script)], cwd=REPO, capture_output=True, text=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stdout[-4000:] + result.stderr[-2000:])


class FavoritesWorkerTest(unittest.TestCase):
    """독자 추적 요청 API(backend-worker)는 node 내장 SQLite로 D1을 흉내 내 돈다."""

    def test_favorites_worker(self):
        if not shutil.which("node"):
            self.skipTest("node가 없어 추적 요청 API 검사를 건너뜁니다")
        script = REPO / "project/tests/frontend/favorites-worker.mjs"
        result = subprocess.run(["node", "--no-warnings", "--test", str(script)], cwd=REPO, capture_output=True, text=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stdout[-4000:] + result.stderr[-2000:])


if __name__ == "__main__":
    unittest.main()

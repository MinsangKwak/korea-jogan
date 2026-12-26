"""CI는 검사를 묶음으로 나눠 돌린다. 묶음 하나가 matrix에서 빠지면 그 검사는 조용히 안 돌므로 목록을 대조한다."""
from __future__ import annotations

from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[3]
BROWSER = ROOT / "project/tests/browser"
# 다른 검사가 불러 쓰는 파일
HELPERS = {"browser.cjs", "run.cjs", "question-recall.cjs", "smoke.cjs"}


class CiGroupsTest(unittest.TestCase):
    def setUp(self):
        self.runner = (BROWSER / "run.cjs").read_text(encoding="utf-8")
        block = self.runner.split("const GROUPS = {", 1)[1].split("\n};", 1)[0]
        self.groups = re.findall(r"^  '?([\w-]+)'?: \{", block, re.M)

    def test_every_workflow_matrix_runs_core_and_every_browser_group(self):
        for name in ("check.yml", "deploy-pages.yml"):
            text = (ROOT / ".github/workflows" / name).read_text(encoding="utf-8")
            parts = re.search(r"part: \[([^\]]+)\]", text)[1]
            self.assertEqual([p.strip() for p in parts.split(",")], ["core", *self.groups], name)

    def test_every_browser_test_file_belongs_to_a_group(self):
        files = {path.name for path in BROWSER.glob("*.cjs")} - HELPERS
        self.assertEqual({name for name in files if f"'{name}'" not in self.runner}, set())


if __name__ == "__main__":
    unittest.main()

"""커밋 검사기(project/tools/check_commit_msg.mjs)의 작성자 메일·꼬리말 규칙을 임시 저장소에서 확인한다."""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
CHECKER = REPO / "project/tools/check_commit_msg.mjs"
NOREPLY = "1+tester@users.noreply.github.com"


@unittest.skipUnless(shutil.which("node") and shutil.which("git"), "node·git이 없어 커밋 검사기 확인을 건너뜁니다")
class CommitMessageRangeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.git("init", "-q", "-b", "main")
        self.commit("chore: 시작", NOREPLY)

    def git(self, *args, email=NOREPLY):
        env = {**os.environ, "GIT_AUTHOR_NAME": "tester", "GIT_AUTHOR_EMAIL": email,
               "GIT_COMMITTER_NAME": "tester", "GIT_COMMITTER_EMAIL": email}
        return subprocess.run(["git", *args], cwd=self.tmp, env=env, capture_output=True, text=True, check=True)

    def commit(self, message, email):
        self.git("commit", "-q", "--allow-empty", "--no-verify", "-m", message, email=email)

    def check(self):
        return subprocess.run(["node", str(CHECKER), "--range", "HEAD~1..HEAD"], cwd=self.tmp, capture_output=True, text=True)

    def test_noreply_author_without_trailer_passes(self):
        self.commit("fix(site): 버튼 고침\n\n본문 설명", NOREPLY)
        self.assertEqual(self.check().returncode, 0)

    def test_personal_email_fails(self):
        self.commit("fix(site): 버튼 고침", "someone@example.com")
        result = self.check()
        self.assertEqual(result.returncode, 1)
        self.assertIn("noreply", result.stderr)

    def test_coauthor_trailer_fails(self):
        self.commit("fix(site): 버튼 고침\n\nCo-Authored-By: Someone <x@users.noreply.github.com>", NOREPLY)
        result = self.check()
        self.assertEqual(result.returncode, 1)
        self.assertIn("꼬리말", result.stderr)


if __name__ == "__main__":
    unittest.main()

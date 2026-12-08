"""검사들이 함께 쓰는 가짜 HTTP 응답과 호 기록용 임시 Git 저장소."""
from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ISSUES = "frontend-vanilla-js/data/issues"


class FakeResponse:
    """urlopen이 돌려주는 응답 대신 쓴다. with 문과 read()만 흉내 낸다."""

    def __init__(self, status=200, payload=b""):
        self.status = status
        self.payload = payload

    def read(self):
        return self.payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class IssueRepoCase(unittest.TestCase):
    """호 JSON과 index.json을 커밋해 두는 임시 저장소. 알림 검사가 발행 전후 커밋을 만들 때 쓴다."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.email", "test@example.com")
        self.git("config", "user.name", "test")
        self.requests = []

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, data, latest=None):
        latest = latest or data["date"]
        folder = self.root / ISSUES
        folder.mkdir(parents=True, exist_ok=True)
        if data is not None:
            (folder / f"{data['date']}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        (folder / "index.json").write_text(json.dumps({"latest": latest, "issues": [latest]}), encoding="utf-8")
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", "c")
        return self.git("rev-parse", "HEAD")

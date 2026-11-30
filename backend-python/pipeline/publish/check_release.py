"""발행 스크립트가 함께 쓰는 커밋 SHA 형식과 필요한 CI 검사 이름.

입력 JSON은 안정된 main의 워크플로가 GitHub API에서 받은 결과여야 한다.
파일 자체나 상태 이름만으로 배포 성공을 증명하지 않는다.
"""
from __future__ import annotations

import re

SHA = re.compile(r"[0-9a-f]{40}\Z")
# 2026-11 통합 검사(verify-ci) 이전 커밋은 data·browser 두 검사로 증명한다
REQUIRED_CHECKS = ("data", "browser")


def required_checks(payload: dict, sha: str) -> tuple[str, ...]:
    runs = payload.get("check_runs", []) if isinstance(payload, dict) else []
    combined = [item for item in runs if isinstance(item, dict) and item.get("name") == "verify-ci"
                and item.get("head_sha") == sha and isinstance(item.get("app"), dict)
                and item["app"].get("slug") == "github-actions"]
    return ("verify-ci",) if combined else REQUIRED_CHECKS

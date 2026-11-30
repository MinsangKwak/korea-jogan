"""속성 검사 공통 준비: 경로 등록과 hypothesis 설정.

hypothesis가 없으면 검사를 건너뛴다. 전체 검사(CI)는 JOGAN_REQUIRE_PROPERTIES=1을 줘서 건너뛰지 않고 실패하게 한다.
"""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
for folder in ("backend-python", "backend-python/pipeline/build", "backend-python/pipeline/publish", "backend-python/pipeline/collect"):
    if str(REPO / folder) not in sys.path:
        sys.path.insert(0, str(REPO / folder))

try:
    from hypothesis import HealthCheck, settings
except ImportError:  # pragma: no cover - 설치하지 않은 로컬 환경
    if os.environ.get("JOGAN_REQUIRE_PROPERTIES") == "1":
        raise
    raise unittest.SkipTest("hypothesis가 없어 속성 검사를 건너뜁니다(pip install -r project/tests/requirements.txt)")

# 매 실행 같은 예제로 재현되게 하고(derandomize), 저장소에 예제 데이터베이스를 남기지 않는다
settings.register_profile("jogan", max_examples=int(os.environ.get("JOGAN_PROPERTY_EXAMPLES", "200")), derandomize=True,
                          database=None, deadline=None, suppress_health_check=[HealthCheck.too_slow])
settings.load_profile("jogan")

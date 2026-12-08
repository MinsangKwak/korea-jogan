"""지면의 수집·빌드·발행을 검증한다.

검사 모듈이 파이프라인 스크립트를 모듈 이름 그대로 읽도록 폴더를 여기서 한 번 등록한다.
"""
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
for folder in ("collect", "build", "publish", "law"):
    if str(REPO / "backend-python/pipeline" / folder) not in sys.path:
        sys.path.insert(0, str(REPO / "backend-python/pipeline" / folder))
if str(REPO / "project/tools") not in sys.path:
    sys.path.insert(0, str(REPO / "project/tools"))

#!/usr/bin/env python3
# 파이썬 검사 모듈을 코어 수만큼 별도 프로세스로 나눠 동시에 돌린다
# unittest discover와 같은 모듈을 같은 이름(pipeline.test_x)으로 읽으므로 결과도 같다
# 사용: python3 project/tests/run_python.py [모듈 이름 ...]
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# 지난 측정에서 오래 걸린 모듈을 먼저 시작해 마지막에 혼자 남는 시간을 줄인다
SLOW_FIRST = ("pipeline.test_daily_publish", "pipeline.test_publication_recovery", "pipeline.test_discovery", "pipeline.test_build_pages")


def modules():
    found = sorted(f"{path.parent.name}.{path.stem}" for path in ROOT.glob("*/test_*.py"))
    return sorted(found, key=lambda name: (name not in SLOW_FIRST, SLOW_FIRST.index(name) if name in SLOW_FIRST else 0, name))


# 임시 저장소에 커밋하는 검사가 개발자 전역 git 설정(서명·훅)에 따라 느려지거나 멈추지 않게 막는다
ISOLATED_GIT = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}


def run(name):
    started = time.perf_counter()
    result = subprocess.run([sys.executable, "-m", "unittest", "-q", name], cwd=ROOT, capture_output=True, text=True, env=ISOLATED_GIT)
    ran = re.search(r"^Ran (\d+) tests?", result.stderr, re.M)
    return name, result.returncode, int(ran.group(1)) if ran else 0, result.stdout + result.stderr, time.perf_counter() - started


def main(argv):
    names = argv or modules()
    started = time.perf_counter()
    workers = max(2, os.cpu_count() or 2)
    with ThreadPoolExecutor(workers) as pool:
        results = list(pool.map(run, names))
    failed = [item for item in results if item[1] != 0 or item[2] == 0]
    for name, _code, _count, output, _seconds in failed:
        print(f"===== 실패: {name}\n{output}", file=sys.stderr)
    total = sum(item[2] for item in results)
    print(f"파이썬 검사 {total}개 · 모듈 {len(results)}개 · 동시 {workers}개 · {time.perf_counter() - started:.1f}초")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

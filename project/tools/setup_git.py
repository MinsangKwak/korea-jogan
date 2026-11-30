"""Prepare commit hooks for a contributor checkout. Ignore rules live in the root .gitignore."""

from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parents[2]
HOOKS = "project/tools/githooks"


def git(*args, check=True):
    return subprocess.run(
        ["git", *args], cwd=ROOT, capture_output=True, text=True, check=check
    )


def main():
    hooks = git("config", "--get", "core.hooksPath", check=False).stdout.strip()
    if hooks in ("", "tools/githooks", HOOKS):
        git("config", "--local", "core.hooksPath", HOOKS)
        print(f"커밋 훅 경로를 설정했습니다. {HOOKS}")
    else:
        print(f"사용자 지정 커밋 훅 경로를 유지했습니다. {hooks}")


if __name__ == "__main__":
    main()

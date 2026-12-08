"""수록 자료 JSON을 같은 폴더의 임시 파일에 쓴 뒤 바꿔 끼운다. 도중에 멈춰도 반쯤 쓴 파일이 남지 않는다."""
import json
from pathlib import Path
from tempfile import NamedTemporaryFile


def write_json(path: Path, data, **dump) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            json.dump(data, handle, ensure_ascii=False, **dump)
            handle.write("\n")
            handle.close()
            temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)

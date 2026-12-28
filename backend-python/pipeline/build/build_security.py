"""정적 HTML의 CSP를 실제 인라인 스크립트 해시와 함께 만든다.

배포 대상에 기대지 않고 같은 정책이 적용되도록 HTML 메타 정책을 쓴다.
frame-ancestors·보고·HSTS처럼 응답 헤더가 필요한 기능을 흉내 내지 않는다.
"""
from __future__ import annotations

import base64
import hashlib
import html
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

PUBLIC = Path(__file__).resolve().parents[3] / "frontend-vanilla-js"
CSP_META = re.compile(r'\s*<meta\b(?=[^>]*http-equiv=["\']Content-Security-Policy["\'])[^>]*>', re.I)
NEWSLETTER_ORIGIN = "https://buttondown.com"
NEWSLETTER = NEWSLETTER_ORIGIN + "/api/emails/embed-subscribe/"
# 독자 추적 요청 API(backend-worker). 추적 요청 스크립트가 있는 지면과 관리자 화면만 연결을 허용한다
FAVORITES_API = "https://jogan-api.minsangkwak.com"
REFERRER_META = re.compile(r'\s*<meta\b(?=[^>]*name=["\']referrer["\'])[^>]*>', re.I)

# 주석은 건너뛰고 스크립트는 본문째 잡는다. 스크립트 본문 안의 "<!--"는 앞선 스크립트 일치에 먼저 먹힌다
INLINE_SCRIPT = re.compile(r"<!--.*?-->|<script\b(?P<attrs>[^>]*)>(?P<body>.*?)</script\s*>", re.I | re.S)
ATTRIBUTE = re.compile(r"""([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?""")
EXECUTABLE_TYPES = ("", "module", "text/javascript", "application/javascript")
PAGE_KINDS = ("reader", "admin", "law")


ASCII_UNSAFE = re.compile(r"[\x00-\x20\x7f\\]")


def safe_url(value) -> str:
    # 지면 스크립트(ui.js safeSourceHref)와 같은 규칙: 유니코드 공백·제어·서식 문자(NBSP, U+202E 등)와 호스트의 %는 받지 않는다
    if not isinstance(value, str) or ASCII_UNSAFE.search(value):
        return ""
    # ASCII 밖의 글자가 있을 때만 유니코드 범주를 본다(공개 주소 대부분은 ASCII라 글자별 조회를 건너뛴다)
    if not value.isascii() and any(unicodedata.category(char)[0] in "ZC" for char in value):
        return ""
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or "%" in parsed.netloc:
            return ""
        parsed.port
    except ValueError:
        return ""
    return value


def inline_script_hashes(page: str) -> list[str]:
    """실행되는 인라인 스크립트(src 없음, JS 타입)의 CSP sha256 토큰을 처음 나온 순서대로 돌려준다."""
    hashes: list[str] = []
    for match in INLINE_SCRIPT.finditer(page):
        if match["attrs"] is None:
            continue
        attributes = {name.lower(): value.strip("\"'") if value else "" for name, value in ATTRIBUTE.findall(match["attrs"])}
        if "src" in attributes or attributes.get("type", "").lower() not in EXECUTABLE_TYPES:
            continue
        digest = base64.b64encode(hashlib.sha256(match["body"].encode("utf-8")).digest()).decode("ascii")
        token = f"'sha256-{digest}'"
        if token not in hashes:
            hashes.append(token)
    return hashes


def policy(page: str, kind: str = "reader") -> str:
    """kind는 지면 종류다. reader(독자 지면·GA4), admin(관리자·Google API), law(법률 지면·측정 프레임)."""
    if kind not in PAGE_KINDS:
        raise ValueError(f"알 수 없는 지면 종류: {kind}")
    admin, law = kind == "admin", kind == "law"
    script_sources = ["'self'", *inline_script_hashes(page)]
    styles = ["'self'", "'unsafe-inline'"]
    images = ["'self'", "data:"]
    connections = ["'self'"]
    frames = ["'none'"]
    forms = ["'self'"]
    if admin:
        script_sources += ["https://accounts.google.com/gsi/client"]
        styles += ["https://accounts.google.com/gsi/style"]
        connections += ["https://accounts.google.com/gsi/", "https://analyticsdata.googleapis.com", "https://oauth2.googleapis.com/revoke"]
        connections += ["https://www.googleapis.com/webmasters/v3/", "https://searchconsole.googleapis.com/v1/"]
        frames = ["https://accounts.google.com/gsi/"]
        forms += ["https://oauth2.googleapis.com/revoke"]
    elif law:
        frames = ["https://korea-jogan.com/src/core/law-pageview.html"]
    else:
        script_sources += ["https://www.googletagmanager.com"]
        images += ["https://*.google-analytics.com", "https://*.googletagmanager.com", "https://*.google.com", "https://*.google.co.kr", "https://*.g.doubleclick.net"]
        connections += ["https://*.google-analytics.com", "https://*.analytics.google.com", "https://*.googletagmanager.com", "https://*.google.com", "https://*.google.co.kr", "https://*.g.doubleclick.net", "https://pagead2.googlesyndication.com"]
        frames = ["https://www.googletagmanager.com"]
        # 첫 화면·호별 지면의 기사 카드는 원문 언론사가 공유용으로 내건 대표 사진(og:image)을 그 주소 그대로 보인다
        # 이슈 추적 목록·상세의 사진 칸(data-photo)도 관련 기사 원문 사진을 같은 방식으로 보인다
        if 'id="artDlg"' in page or ' data-photo="' in page:
            images.append("https:")
    if admin or "src/core/favorites.js" in page:
        connections.append(FAVORITES_API)
    # 이메일 구독 폼이 있는 페이지만 Buttondown으로 폼 제출을 허용한다(reader_panel.py)
    if NEWSLETTER in page:
        forms.append(NEWSLETTER_ORIGIN)
    directives = {
        "default-src": ["'self'"],
        "base-uri": ["'none'"],
        "object-src": ["'none'"],
        "script-src": script_sources,
        "script-src-attr": ["'none'"],
        "style-src": ["'self'"] if law else styles,
        "font-src": ["'self'"],
        "img-src": images,
        "connect-src": connections,
        "frame-src": frames,
        "form-action": forms,
        "manifest-src": ["'self'"],
        # 독자 지면만 오프라인 읽기용 서비스 워커(/sw.js)를 등록한다. 관리자·법률 지면은 막는다
        "worker-src": ["'none'"] if admin or law else ["'self'"],
    }
    return "; ".join(name + " " + " ".join(values) for name, values in directives.items())


# 지면 CSS·JS 주소에 내용 해시를 붙인다. 배포 뒤 브라우저가 옛 파일을 캐시에서 쓰며 화면이 깨지는 것을 막는다
ASSET = re.compile(r'((?:href|src)=")(/?src/[\w./-]+\.(?:css|js)|/(?:law|admin)/[\w./-]+\.css)(?:\?v=[a-f0-9]+)?(")')


def asset_version(path: str) -> str:
    file = PUBLIC / path.lstrip("/")
    return hashlib.sha256(file.read_bytes()).hexdigest()[:10] if file.is_file() else ""


def with_asset_versions(page: str) -> str:
    def stamp(m):
        version = asset_version(m[2])
        return m[1] + m[2] + (f"?v={version}" if version else "") + m[3]
    return ASSET.sub(stamp, page)


def secure_page(page: str, kind: str = "reader") -> str:
    page = with_asset_versions(page)
    page = CSP_META.sub("", page)
    page = REFERRER_META.sub("", page)
    referrer = "no-referrer" if kind == "law" else "strict-origin-when-cross-origin"
    tags = ('\n<meta http-equiv="Content-Security-Policy" content="' + html.escape(policy(page, kind), quote=True) + '">'
            '\n<meta name="referrer" content="' + referrer + '">')
    charset = re.search(r'<meta\s+charset=["\']utf-8["\']\s*/?>', page, re.I)
    if not charset:
        raise ValueError("CSP 앞에 UTF-8 선언이 필요합니다")
    return page[:charset.end()] + tags + page[charset.end():]


def build(public: Path = PUBLIC) -> list[Path]:
    written = []
    for path in sorted(public.rglob("*.html")):
        parts = path.relative_to(public).parts
        # 측정 문서는 전용 CSP와 no-referrer를 파일에 선언한다
        if parts == ("src", "core", "law-pageview.html"):
            continue
        page = path.read_text(encoding="utf-8")
        kind = "admin" if "admin" in parts else "law" if parts[0] == "law" else "reader"
        path.write_text(secure_page(page, kind), encoding="utf-8")
        written.append(path)
    return written


if __name__ == "__main__":
    print(f"HTML {len(build())}개의 CSP 해시와 참조 정책을 갱신했습니다.")
    sys.exit(0)

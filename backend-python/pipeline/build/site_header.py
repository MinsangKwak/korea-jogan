"""공개 지면과 편집국에 같은 머리말(로고·큰 메뉴·찾기·읽기 설정)을 발행한다."""
import re

# 큰 메뉴: 오늘 지면, 쌓이는 이슈, 자료실, 지난 호
PRIMARY = (("today", "/", "오늘"), ("issues", "/topics/", "이슈"), ("library", "/law/", "자료실"), ("archive", "/archive/", "지난 호"))
# ☰ 안의 전체 지면
ALL_PAGES = (
    ("today", (("/#it", "IT 브리핑"), ("/#general", "종합뉴스"), ("/#regions", "지역 소식"), ("/it/", "IT 모아보기"))),
    ("issues", (("/topics/", "이슈 추적"), ("/compare/", "보도 비교"), ("/politics/", "정치 질문"))),
    ("library", (("/law/", "판례 검색"), ("/law/calendar/", "입법 캘린더"), ("/indicators/", "경제 지표"), ("/regions/", "시도별 뉴스"))),
    ("archive", (("/archive/", "지난 호"), ("/about/", "서비스 소개"), ("/about/how/", "작동 원리"), ("/about/updates/", "업데이트 노트"))),
)
# 편집국 전용 메뉴: 독자 지면 대신 업무 단위로 나눈다
ADMIN = (("#publishTitle", "운영"), ("#glanceTitle", "독자 분석"), ("#campaignToolsTitle", "도구"), ("#authTitle", "연결 관리"))
# 지면 종류 → 큰 메뉴에서 켤 자리
CURRENT = {"it": "today", "national": "today", "topics": "issues", "compare": "issues", "politics": "issues",
           "law": "library", "indicators": "library", "regions": "library", "archive": "archive", "today": "today"}
SHELL = re.compile(r'<!-- site-header -->.*?<!-- /site-header -->', re.S)


def switch(kind, control_id, label):
    return (f'<button class="kms-switch" type="button" id="{control_id}" role="switch" aria-checked="false" data-{kind}-toggle disabled>'
            f'<span class="kms-switch__label">{label}</span>'
            '<span class="kms-switch__track" aria-hidden="true"><span class="kms-switch__thumb"></span></span></button>')


# 한국어·영어 짝 주소. 영어 정적 지면(/en/)은 빌드가 두 링크를 실제 짝 주소로 바꾸고 EN을 현재 언어로 표시한다
LANG_SWITCH = ('<div class="kms-lang" role="group" aria-label="언어 Language">'
               '<a class="kms-lang__opt" href="?lang=en" rel="nofollow" hreflang="en" lang="en" data-lang="en">EN</a>'
               '<a class="kms-lang__opt" href="?lang=ko" rel="nofollow" hreflang="ko" lang="ko" aria-current="true" data-lang="ko">KO</a></div>')

# 언어는 읽기 설정 안의 스위치로 바꾼다. 스위치를 누르면 site.js가 숨겨 둔 반대 언어 링크로 옮긴다
LANG_ROW = ('<button class="kms-switch" type="button" id="langToggle" role="switch" aria-checked="false" data-lang-toggle>'
            '<span class="kms-switch__label">영어로 보기 <small class="kms-switch__en" lang="en">English</small></span>'
            '<span class="kms-switch__track" aria-hidden="true"><span class="kms-switch__thumb"></span></span></button>'
            + LANG_SWITCH.replace('<div class="kms-lang"', '<div class="kms-lang" hidden', 1))


def logo(lang="ko"):
    name = "대한민국 조간" if lang == "ko" else "Korea Jogan"
    return (f'<img class="logo logo--light" src="/assets/images/logo-{lang}-light.svg" alt="{name}" width="284" height="44">'
            f'<img class="logo logo--dark" src="/assets/images/logo-{lang}-dark.svg" alt="{name}" width="284" height="44" loading="lazy">')


def markup(section="", *, edition=False, label="", subscribe_here=False):
    """label·subscribe_here는 예전 호출부 호환을 위해 받기만 한다."""
    del label, subscribe_here
    current = CURRENT.get(section, "")
    links = "".join(f'<li><a href="{href}"{" aria-current=\"page\"" if key == current else ""}>{name}</a></li>' for key, href, name in PRIMARY)
    every = "".join(f'<li><a href="{href[1:] if edition and href.startswith("/#") else href}">{name}</a></li>' for _, pages in ALL_PAGES for href, name in pages)
    admin = section == "admin"
    if admin:
        links = "".join(f'<li><a href="{href}">{name}</a></li>' for href, name in ADMIN)
    if admin:
        # 좁은 화면에서는 큰 메뉴가 숨으므로 ☰ 맨 위에도 둔다
        every = "".join(f'<li><a href="{href}">{name}</a></li>' for href, name in ADMIN) + every
    # 기사 찾기는 오늘 호 기사를 가진 첫 화면·호별 지면에서만 창으로 연다
    search = ('<button class="hd-tool" id="searchBtn" type="button" aria-label="기사 찾기 (/)" aria-haspopup="dialog" disabled>찾기</button>'
              if edition else '<a class="hd-tool" href="/#search" aria-label="오늘 기사 찾기">찾기</a>')
    big = switch("big", "bigBtn" if edition else "discoveryBig", "글자 크게")
    theme = switch("theme", "themeToggle" if edition else "discoveryTheme", "어두운 화면")
    # 자료실 지면은 머리말 색으로 구분한다
    bar = "hd-bar hd-bar--library" if current == "library" else "hd-bar hd-bar--admin" if admin else "hd-bar"
    return f'''<!-- site-header -->
<div class="{bar}" id="top">
<header class="hd wrap">
  <a class="hd-brand" href="/">{logo()}</a>
  <nav class="hd-nav" aria-label="{"편집국 업무" if admin else "주요 지면"}"><ul id="catNav">{links}</ul></nav>
  <div class="hd-tools">
    {search}
    <button class="hd-tool hd-tool--set" id="settingsBtn" type="button" aria-expanded="false" aria-controls="settings">읽기 설정</button>
    <button class="hd-tool hd-menu" id="menuBtn" type="button" aria-label="전체 지면 메뉴" aria-expanded="false" aria-controls="mainNav">☰</button>
  </div>
  <div class="settings hd-pop" id="settings" role="group" aria-label="읽기 설정" hidden>{theme}{big}{LANG_ROW}</div>
  <nav class="hd-all hd-pop" id="mainNav" aria-label="전체 지면"><ul>{every}</ul></nav>
</header>
</div>
<!-- /site-header -->'''


STYLE = '<link rel="stylesheet" href="/src/styles/shell.css">'


def apply(page, section="", *, edition=False, label=""):
    page, found = SHELL.subn(lambda _: markup(section, edition=edition, label=label), page, count=1)
    # 머리말 스타일이 없는 지면(판례·입법·편집국)은 여기서 연결한다
    if found and "src/styles/shell.css" not in page:
        page = page.replace("</head>", STYLE + "\n</head>", 1)
    return page

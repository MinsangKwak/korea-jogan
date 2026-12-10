"""공개 지면과 편집국에 같은 머리 막대(제호·지면 메뉴·찾기·읽기 설정)를 발행한다."""
import re

SECTIONS = (
    ("it", "/#it", "IT 브리핑"),
    ("national", "/#general", "종합뉴스"),
    ("regions", "/#regions", "지역"),
    ("topics", "/topics/", "이슈 추적"),
    ("law", "/law/", "판례·입법"),
    ("archive", "/archive/", "지난 호"),
)
SUBSECTIONS = ("topics", "law", "archive")
SHELL = re.compile(r'<!-- site-header -->.*?<!-- /site-header -->', re.S)
SEARCH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
SETTINGS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>'
MENU_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'


def switch(kind, control_id, label):
    return (f'<button class="kms-switch" type="button" id="{control_id}" role="switch" aria-checked="false" data-{kind}-toggle disabled>'
            f'<span class="kms-switch__label">{label}</span>'
            '<span class="kms-switch__track" aria-hidden="true"><span class="kms-switch__thumb"></span></span></button>')


# 한국어·영어 세그먼트. 주소의 ?lang=은 site.js가 받아 고른 언어를 기억하고 영어 지면이 있으면 그리로 옮긴다
# 영어 정적 지면(/en/)은 빌드가 두 링크를 실제 짝 주소로 바꾸고 EN을 현재 언어로 표시한다
LANG_SWITCH = ('<div class="kms-lang" role="group" aria-label="언어 Language">'
               '<a class="kms-lang__opt" href="?lang=en" hreflang="en" lang="en" data-lang="en">EN</a>'
               '<a class="kms-lang__opt" href="?lang=ko" hreflang="ko" lang="ko" aria-current="true" data-lang="ko">KO</a></div>')

# 언어는 읽기 설정 창 안의 스위치로 바꾼다(사용자 요청: 머리 막대 세그먼트 대신 같은 스위치 UI)
# 위 두 링크는 검색 로봇·영어 정적 지면의 짝 주소용으로 숨겨 두고, 스위치를 누르면 site.js가 반대 언어 링크로 옮긴다
LANG_ROW = ('<button class="kms-switch" type="button" id="langToggle" role="switch" aria-checked="false" data-lang-toggle>'
            '<span class="kms-switch__label">영어로 보기 <small class="kms-switch__en" lang="en">English</small></span>'
            '<span class="kms-switch__track" aria-hidden="true"><span class="kms-switch__thumb"></span></span></button>'
            + LANG_SWITCH.replace('<div class="kms-lang"', '<div class="kms-lang" hidden', 1))


def markup(section="", *, edition=False, label="", subscribe_here=False):
    """label·subscribe_here는 예전 두 번째 줄(위치·구독) 인자로, 호출부 호환을 위해 받기만 한다."""
    del label, subscribe_here
    links, subs = [], []
    for key, href, name in SECTIONS:
        state = ' aria-current="page"' if key == section else ''
        if edition and href.startswith("/#"):
            href = href[1:]
        # 오늘 호 지면(같은 문서 안)은 첫 줄, 쌓이는 기록(이슈 추적·판례·지난 호)은 둘째 줄 칩으로 위계를 나눈다
        # 좁은 화면의 메뉴에는 여섯 개를 모두 둔다
        sub = key in SUBSECTIONS
        links.append(f'<li{" class=\"kms-nav__sub\"" if sub else ""}><a href="{href}"{state}>{name}</a></li>')
        if sub:
            subs.append(f'<li><a href="{href}"{state}>{name}</a></li>')
    # 기사 찾기는 오늘 호 기사를 가진 첫 화면·호별 지면에만 둔다
    search = (f'<button class="kms-header__tool" id="searchBtn" type="button" aria-label="기사 찾기 (/)" aria-haspopup="dialog" disabled>{SEARCH_ICON}</button>'
              if edition else f'<a class="kms-header__tool" href="/#search" aria-label="오늘 기사 찾기">{SEARCH_ICON}</a>')
    big = switch("big", "bigBtn" if edition else "discoveryBig", "글자 크게")
    theme = switch("theme", "themeToggle" if edition else "discoveryTheme", "어두운 화면")
    return f'''<!-- site-header -->
<div class="kms-header-bar" id="top">
<header class="kms-header wrap">
  <a class="kms-brand" href="/"><img src="/assets/images/jogan-symbol.svg" width="24" height="24" alt=""><span class="kms-brand__name"><b>대한민국 조간</b><small lang="en" aria-hidden="true">KOREA JOGAN</small></span></a>
  <nav class="kms-header__nav" id="mainNav" aria-label="주요 지면"><ul class="kms-nav" id="catNav">{"".join(links)}</ul></nav>
  <div class="kms-header__tools">
    {search}
    <button class="kms-header__tool" id="settingsBtn" type="button" aria-label="읽기 설정" aria-expanded="false" aria-controls="settings">{SETTINGS_ICON}</button>
    <button class="kms-header__tool kms-header__menu" id="menuBtn" type="button" aria-label="지면 메뉴" aria-expanded="false" aria-controls="mainNav">{MENU_ICON}</button>
  </div>
  <div class="settings" id="settings" role="group" aria-label="읽기 설정" hidden>{theme}{big}{LANG_ROW}</div>
  <nav class="kms-subnav" aria-label="기록 모아보기"><ul>{"".join(subs)}</ul></nav>
</header>
</div>
<!-- /site-header -->'''


def apply(page, section="", *, edition=False, label=""):
    return SHELL.sub(lambda _: markup(section, edition=edition, label=label), page, count=1)

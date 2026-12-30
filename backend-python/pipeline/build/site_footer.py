"""공개 지면이 함께 쓰는 바닥글. 로고·슬로건, 네 갈래 링크, 지면별 도구, 고지 순서로 쌓는다."""
import re

import reader_panel
import site_header
from build_it_extras import SITE

SLOGAN = "이슈의 흐름과 숫자의 기준을 함께."
ISSUES = "https://github.com/MinsangKwak/korea-jogan"
COLUMNS = (
    ("지면", (("/", "오늘"), ("/it/", "IT 모아보기"), ("/topics/", "이슈 추적"), ("/compare/", "보도 비교"), ("/archive/", "지난 호"))),
    ("자료실", (("/law/", "판례 검색"), ("/law/calendar/", "입법 캘린더"), ("/indicators/", "경제 지표"), ("/regions/", "시도별 뉴스"))),
    ("안내", (("/about/", "서비스 소개"), ("/about/how/", "작동 원리"), ("/about/updates/", "업데이트 노트"),
              (ISSUES + "/issues/new?template=correction.yml", "오류 신고"), ("/about/privacy/", "개인정보 처리방침"))),
)
PHOTO = ("사진은 각 언론사가 기사에 걸어 둔 대표 사진을 그 주소에서 그대로 불러오며, 저작권은 해당 언론사에 있습니다. "
         "사진이 없거나 열리지 않으면 자료 삽화를 보입니다. 요약은 원문을 줄인 것이니 판단 전에 원문을 확인해 주세요.")
LICENSE = "코드 MIT · 글 CC BY 4.0"
STYLE = '<link rel="stylesheet" href="/src/styles/footer.css">'
SHELL = re.compile(r"<!-- site-footer -->.*?<!-- /site-footer -->", re.S)


def link(href, name):
    rel = ' rel="noopener"' if href.startswith("https://") else ""
    return f'<li><a href="{href}"{rel}>{name}</a></li>'


def receive(feed_copy, newsletter):
    """받아보기 열은 누를 수 있게 단추로 둔다. 주소 복사를 지원하는 지면은 RSS 단추가 복사 칸을 펼친다."""
    name = reader_panel.newsletter_name() if newsletter is None else newsletter
    mail = ""
    if name and feed_copy:
        target = "readerEmailFull" if reader_panel.newsletter_full() else "readerEmail"
        mail = f'<a class="ft-btn ft-btn--fill" href="#{target}">뉴스레터 받아보기</a>'
    feed = (reader_panel.feed_box(SITE) if feed_copy
            else '<a class="ft-btn" href="/feed.xml">RSS로 받아보기</a>')
    return f'<div class="ft-col"><h2>받아보기</h2>{mail}{feed}<ul>{link(ISSUES, "GitHub 저장소")}</ul></div>'


def top(edition="", *, feed_copy=True, newsletter=None):
    columns = "".join(f'<div class="ft-col"><h2>{title}</h2><ul>{"".join(link(*item) for item in items)}</ul></div>'
                      for title, items in COLUMNS)
    meta = edition or "<span>매일 아침 6시 자동 발행</span>"
    return (f'<div class="ft-top"><div class="ft-about"><a class="ft-brand" href="/">{site_header.logo()}</a>'
            f'<p class="ft-slogan">{SLOGAN}</p><p class="ft-meta">{meta}</p></div>'
            f'<nav class="ft-cols" aria-label="바닥글">{columns}{receive(feed_copy, newsletter)}</nav></div>')


def fine(note):
    return f'<div class="ft-fine">{note}<p class="ft-meta">{LICENSE}</p></div>'


def edition_markup():
    """첫 화면·호별 지면 바닥글. 빈 자리는 build_pages가 호 내용으로 채운다."""
    edition = '<span id="footEdition">대한민국 조간</span> <span aria-hidden="true">·</span> <span>매일 아침 6시 자동 발행</span>'
    return f'''<!-- site-footer -->
<footer class="ft wrap">
  <aside class="reader-tools" data-reader-tools aria-label="이어서 읽기와 새 호 받아보기"></aside>
  {top(edition)}
  <div class="ft-issue">
  <!-- kj:discovery -->
  <!-- /kj:discovery -->
  <details class="ft-limits"><summary>이 호에서 확인하지 못한 항목 <span id="footLimitCount"></span></summary><ul id="limits"></ul></details>
  <!-- kj:outlets -->
  <!-- /kj:outlets -->
  </div>
  <p class="ft-meta" id="notes"></p>
  {fine(f'<p class="ft-meta ft-photo">{PHOTO}</p>')}
</footer>
<!-- /site-footer -->'''


def page_markup(panel):
    """주제·지표 같은 하위 지면 바닥글."""
    return (f'<footer class="discovery-footer ft">{panel}{top()}'
            + fine('<p class="ft-meta">출처와 기준일을 함께 읽습니다.</p>') + '</footer>')


def law_markup(note=""):
    """판례·입법 지면 바닥글. 독자 스크립트를 싣지 않아 RSS는 바로 여는 단추로 둔다."""
    return (f'<!-- site-footer -->\n<footer class="ft ft--law press-inner">{top(feed_copy=False)}{fine(note)}</footer>\n<!-- /site-footer -->')


def apply_edition(page):
    return SHELL.sub(lambda _: edition_markup(), page, count=1)


def apply_law(page):
    note = re.search(r'<p class="ft-law">.*?</p>', page, re.S)
    page, found = SHELL.subn(lambda _: law_markup(note[0] if note else ""), page, count=1)
    if found and "src/styles/footer.css" not in page:
        page = page.replace("</head>", STYLE + "\n</head>", 1)
    return page

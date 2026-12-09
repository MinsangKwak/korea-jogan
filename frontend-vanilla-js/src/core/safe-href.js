'use strict';
// 원문 주소는 http(s) 절대 주소이고 자격 증명·공백·제어 문자가 없을 때만 링크로 쓴다
// 파이썬 build_security.safe_url과 같은 기준이다(속성 검사로 확인)
function safeSourceHref(value) {
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#%]+(?:[/?#]|$)/i.test(value) || /[\\\u0000- \u007f\p{Z}\p{C}]/u.test(value)) return '';
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? value : '';
  } catch {
    return '';
  }
}

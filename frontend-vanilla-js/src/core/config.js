'use strict';
// 첫 화면 스크립트가 함께 쓰는 상수와 상태. front.js·metrics.js보다 먼저 읽는다

// [id, 이름, 한 줄 설명]. 섹션 읽기 측정(section_<id>)과 관리자 화면 이름표가 같은 목록을 쓴다
const SECTIONS = [
  ['front', '머리기사', '오늘의 머리기사와 꼭 볼 소식'],
  ['it', 'IT 브리핑', '분야별 IT 기사 카드'],
  ['general', '종합뉴스', '분야별 전국 뉴스 카드'],
  ['regions', '지역', '17개 시도 소식'],
  ['numbers', '오늘의 경제 지표', '증시·환율·유가 핵심 숫자'],
  ['issues', '이슈 추적', '결론이 날 때까지 보는 사안']
];

let D = null;
let INDEX = null;
let VIEWING_PAST = false;

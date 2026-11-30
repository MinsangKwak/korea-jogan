'use strict';
// 전체 검사에서 smoke.cjs의 2번 조각만 실행한다
process.env.JOGAN_SHARD = '2/3';
require('../smoke.cjs');

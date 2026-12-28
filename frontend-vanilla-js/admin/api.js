import { CONFIG } from './config.js';
import { previousRange } from './insights.js';

export class ApiError extends Error {
  constructor(status, code = '') {
    super('Google 데이터 요청 실패');
    this.status = status;
    this.code = code;
  }
}

const reportUrl = 'https://analyticsdata.googleapis.com/v1beta/properties/' + CONFIG.propertyId + ':batchRunReports';
export const realtimeUrl = 'https://analyticsdata.googleapis.com/v1beta/properties/' + CONFIG.propertyId + ':runRealtimeReport';
export const sitesUrl = 'https://www.googleapis.com/webmasters/v3/sites';
export const inspectionUrl = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
export const searchProperties = ['https://' + CONFIG.hostname + '/', 'sc-domain:' + CONFIG.hostname];
const tokenDestinations = new Set([reportUrl, realtimeUrl, sitesUrl, inspectionUrl]);
for (const property of searchProperties) {
  const root = sitesUrl + '/' + encodeURIComponent(property);
  tokenDestinations.add(root + '/searchAnalytics/query');
  tokenDestinations.add(root + '/sitemaps');
}

export async function request(url, { token, body, signal } = {}) {
  if (token && !tokenDestinations.has(url)) throw new ApiError(400, 'INVALID_REPORT_URL');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, CONFIG.timeoutMs);
  try {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      ...(token ? { redirect: 'error' } : {}),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal
    });
    let data;
    try { data = await response.json(); }
    catch { throw new ApiError(response.status || 502, 'INVALID_RESPONSE'); }
    if (!response.ok) {
      const reason = data.error?.details?.flatMap((item) => [item.reason]).find(Boolean);
      throw new ApiError(response.status, reason || data.error?.status);
    }
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// 신문 화면이 보내는 섹션 이벤트만 고른다. section_<id>는 읽은 사람, dwell_<id>는 머문 시간(초, value)
const prefix = (value) => ({ filter: { fieldName: 'eventName', stringFilter: { matchType: 'BEGINS_WITH', value } } });
const sectionFilter = { orGroup: { expressions: [prefix('section_'), prefix('dwell_')] } };
const metric = (...names) => names.map((name) => ({ name }));
const byFirst = (name) => ({ orderBys: [{ metric: { metricName: name }, desc: true }] });

// 기간·고정 지표·유입 보고서를 5개씩 나눠 같은 기간에 조회한다
export async function loadReports(token, period, signal) {
  const startDate = { today: 'today', '7daysAgo': '6daysAgo', '28daysAgo': '27daysAgo' }[period];
  if (!startDate) throw new ApiError(400, 'INVALID_PERIOD');
  const host = { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: CONFIG.hostname } } };
  const range = (from) => ({ dateRanges: [{ startDate: from, endDate: 'today' }], dimensionFilter: host, returnPropertyQuota: true });
  const common = range(startDate);
  // 오늘은 시간대별, 그 밖의 기간은 날짜별로 추이를 그린다
  const step = period === 'today' ? 'dateHour' : 'date';
  const glance = metric('activeUsers', 'userEngagementDuration', 'screenPageViews');
  const batch = (requests) => request(reportUrl, { token, signal, body: { requests } });
  const acquisitionMetrics = metric('sessions', 'activeUsers', 'userEngagementDuration');
  // 이전 같은 길이 기간·유입 출처·요일×시간·전체 이벤트·페이지별 읽기 깊이
  const [previousStart, previousEnd] = previousRange(period);
  const inList = (values) => ({ filter: { fieldName: 'eventName', inListFilter: { values } } });
  const [main, more, acquisition, insight, depth] = await Promise.all([
    batch([
      { ...common, metrics: metric('activeUsers', 'screenPageViews', 'sessions', 'userEngagementDuration') },
      { ...range('today'), metrics: glance },
      { ...range('6daysAgo'), metrics: glance },
      { ...common, dimensions: [{ name: step }], metrics: metric('activeUsers', 'screenPageViews'), orderBys: [{ dimension: { dimensionName: step } }], limit: '200' },
      { ...common, dimensionFilter: { andGroup: { expressions: [host, sectionFilter] } }, dimensions: [{ name: 'eventName' }], metrics: metric('totalUsers', 'eventCount', 'eventValue'), ...byFirst('totalUsers'), limit: '40' }
    ]),
    batch([
      { ...common, dimensions: [{ name: 'pagePath' }], metrics: metric('screenPageViews', 'activeUsers', 'userEngagementDuration'), ...byFirst('screenPageViews'), limit: '10' },
      { ...common, dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: metric('sessions', 'userEngagementDuration'), ...byFirst('sessions'), limit: '10' },
      { ...common, dimensions: [{ name: 'region' }], metrics: metric('activeUsers'), ...byFirst('activeUsers'), limit: '10' },
      { ...common, dimensions: [{ name: 'deviceCategory' }], metrics: metric('activeUsers'), ...byFirst('activeUsers'), limit: '10' },
      { ...common, dimensionFilter: { andGroup: { expressions: [host, prefix('question_')] } }, dimensions: [{ name: 'pagePath' }, { name: 'eventName' }], metrics: metric('eventCount'), limit: '1000' }
    ]),
    batch([
      { ...common, dimensions: [{ name: 'sessionSourceMedium' }, { name: 'sessionDefaultChannelGroup' }], metrics: acquisitionMetrics, ...byFirst('sessions'), limit: '100' },
      { ...common, dimensions: [{ name: 'sessionCampaignName' }, { name: 'sessionSourceMedium' }], metrics: acquisitionMetrics, ...byFirst('sessions'), limit: '10' },
      { ...common, dimensions: [{ name: 'landingPage' }, { name: 'sessionDefaultChannelGroup' }], metrics: acquisitionMetrics, ...byFirst('sessions'), limit: '100' },
      { ...common, dimensions: [{ name: 'newVsReturning' }], metrics: acquisitionMetrics, ...byFirst('sessions'), limit: '5' },
      { ...common, dimensionFilter: { andGroup: { expressions: [host, prefix('reader_')] } }, dimensions: [{ name: 'eventName' }], metrics: metric('eventCount', 'totalUsers'), ...byFirst('eventCount'), limit: '40' }
    ]),
    batch([
      { dateRanges: [{ startDate: previousStart, endDate: previousEnd }], dimensionFilter: host, metrics: metric('activeUsers', 'screenPageViews', 'sessions', 'userEngagementDuration', 'engagementRate') },
      { ...common, metrics: metric('engagementRate') },
      { ...common, dimensions: [{ name: 'sessionSource' }], metrics: metric('sessions', 'activeUsers'), ...byFirst('sessions'), limit: '50' },
      { ...common, dimensions: [{ name: 'dayOfWeek' }, { name: 'hour' }], metrics: metric('screenPageViews'), limit: '200' },
      { ...common, dimensions: [{ name: 'eventName' }], metrics: metric('eventCount', 'totalUsers'), ...byFirst('eventCount'), limit: '150' }
    ]),
    batch([
      { ...common, dimensionFilter: { andGroup: { expressions: [host, inList(['page_view', 'read_end', 'source_open'])] } }, dimensions: [{ name: 'pagePath' }, { name: 'eventName' }], metrics: metric('eventCount'), limit: '300' }
    ])
  ]);
  if (main.reports?.length !== 5 || more.reports?.length !== 5 || acquisition.reports?.length !== 5 || insight.reports?.length !== 5 || depth.reports?.length !== 1) throw new ApiError(502, 'INVALID_RESPONSE');
  return [...main.reports, ...more.reports, ...acquisition.reports, ...insight.reports, ...depth.reports];
}

// 지금(최근 30분) 접속 중인 사용자. 실시간 보고서는 hostName 필터를 받지 않아 속성 전체 기준이다
export async function loadRealtime(token, signal) {
  const data = await request(realtimeUrl, { token, signal, body: { metrics: [{ name: 'activeUsers' }], minuteRanges: [{ name: 'last30', startMinutesAgo: 29, endMinutesAgo: 0 }] } });
  return Number(data.rows?.[0]?.metricValues?.[0]?.value) || 0;
}

export function values(report) {
  return (report.rows?.[0]?.metricValues || []).map((value) => Number(value.value) || 0);
}

// 첫 지표는 value, 둘째는 second, 전체는 metrics로 돌려준다
export function rows(report) {
  return (report.rows || []).map((row) => {
    const metrics = (row.metricValues || []).map((item) => Number(item.value) || 0);
    const dimensions = (row.dimensionValues || []).map((item) => item.value);
    return { label: dimensions[0] || '(not set)', dimensions, value: metrics[0] || 0, second: metrics[1] || 0, metrics };
  });
}

export function explain(error) {
  if (error.code === 'SERVICE_DISABLED' || error.code === 'ACCESS_NOT_CONFIGURED') return 'Google Cloud에서 Google Analytics Data API를 사용 설정한 뒤 다시 연결해 주세요.';
  if (error.status === 401) return '인증이 만료되었습니다. Google 계정으로 다시 연결해 주세요.';
  if (error.status === 403) return '이 계정으로 통계를 읽을 수 없습니다. 속성 559927668의 조회 권한과 Analytics Data API 사용 설정을 확인해 주세요.';
  if (error.status === 429) return 'Google API 요청 한도에 도달했습니다. 자동 갱신을 멈췄습니다. 잠시 후 새로고침해 주세요.';
  if (error.name === 'AbortError') return '요청 시간이 초과되었습니다. 네트워크를 확인하고 새로고침해 주세요.';
  return '통계를 불러오지 못했습니다. 네트워크를 확인하고 새로고침해 주세요.';
}

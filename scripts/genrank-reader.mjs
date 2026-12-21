const origin = 'https://www.genrank.com';
const allowed = /^(?:regions|runs|categories\/[a-z0-9-]+\/questions|questions\/[a-z0-9-]+\/results)$/u;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function headerNumber(headers, name) {
  const value = headers.get(name);
  return typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : null;
}

export function officialRequestUrl(route, query = {}) {
  if (!allowed.test(route)) throw new Error('허용된 GenRank API 경로가 아닙니다.');
  const url = new URL('/api/v2/' + route, origin);
  for (const [name, value] of Object.entries({ language: 'ko', ...query })) url.searchParams.set(name, value);
  return url;
}

export function createReader({ key, limit, fetcher = fetch, wait = delay }) {
  if (typeof key !== 'string' || !key.trim() || /[\r\n]/u.test(key)) throw new Error('환경에 GenRank API 인증 설정이 필요합니다.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 360) throw new Error('요청 상한이 유효하지 않습니다.');
  let count = 0;
  let minRemaining = null;
  let dayRemaining = null;
  let monthRemaining = null;
  let interval = 6700;
  const request = async (route, query = {}) => {
    const url = officialRequestUrl(route, query);
    if (count >= limit || (dayRemaining !== null && dayRemaining < 2) || (monthRemaining !== null && monthRemaining < 2)) {
      throw new Error('지정한 요청 예산 또는 GenRank 쿼터 보호선에 도달했습니다.');
    }
    if (count) await wait(minRemaining === 0 || minRemaining === 1 ? 61000 : interval);
    count += 1;
    let response;
    try {
      response = await fetcher(url, {
        headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(18000),
      });
    } catch {
      throw new Error('GenRank 연결이 실패했습니다. 원격 이동·타임아웃 또는 네트워크 상태를 확인해 주세요.');
    }
    const rateLimit = headerNumber(response.headers, 'x-ratelimit-limit');
    minRemaining = headerNumber(response.headers, 'x-ratelimit-remaining');
    dayRemaining = headerNumber(response.headers, 'x-quota-remaining');
    monthRemaining = headerNumber(response.headers, 'x-quota-month-remaining');
    if (rateLimit) interval = Math.ceil(60000 / Math.max(1, Math.min(rateLimit, 25))) + 400;
    if (response.status === 429) {
      const specified = response.headers.get('retry-after');
      const retry = /^\d+$/u.test(specified || '') ? `${specified}초` : '공식 재시도 시간';
      throw new Error(`GenRank에서 요청 제한을 반환했습니다. ${retry} 이후 새 수집을 시작해 주세요.`);
    }
    if (!response.ok) throw new Error(`GenRank 요청이 완료되지 않았습니다(HTTP ${response.status}).`);
    if (limit > 10 && (dayRemaining === null || monthRemaining === null || rateLimit === null || minRemaining === null)) {
      throw new Error('응답의 공식 쿼터 헤더가 없어 전체 수집을 중단했습니다.');
    }
    if (response.headers.get('x-genrank-stale')) throw new Error('이전 계산본이 응답으로 돌아왔습니다. 발행을 중단했습니다.');
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('GenRank JSON 응답을 받지 못했습니다.');
    return response.json();
  };
  return { request, count: () => count };
}

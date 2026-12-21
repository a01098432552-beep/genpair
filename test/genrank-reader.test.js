import assert from 'node:assert/strict';
import test from 'node:test';
import { createReader } from '../scripts/genrank-reader.mjs';

const officialHeaders = {
  'content-type': 'application/json',
  'x-ratelimit-limit': '30',
  'x-ratelimit-remaining': '28',
  'x-quota-remaining': '45',
  'x-quota-month-remaining': '400',
};

test('수집기는 공식 HTTPS API만 허용하고 인증 헤더를 재지정 URL로 전달하지 않는다', async () => {
  const events = [];
  const collector = createReader({ key: 'local-placeholder', limit: 2, wait: async (ms) => events.push(ms), fetcher: async (url, request) => {
    assert.equal(url.origin, 'https://www.genrank.com');
    assert.equal(url.searchParams.get('language'), 'ko');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer local-placeholder');
    events.push(url.pathname);
    return new Response('{}', { headers: officialHeaders });
  } });
  await assert.rejects(collector.request('https://elsewhere.test/fake'), /허용된/);
  await collector.request('runs', { scope: 'regional', weeks: 3 });
  await collector.request('questions/places-cafes--gg-gimpo/results');
  assert.deepEqual(events, ['/api/v2/runs', 2800, '/api/v2/questions/places-cafes--gg-gimpo/results']);
  await assert.rejects(collector.request('regions'), /보호선/);
});

test('일일·월간 보호선, 429 응답과 이전 계산본에서 추가 요청을 피한다', async () => {
  const fake = (extra, status = 200) => async () => new Response('{}', { status, headers: { ...officialHeaders, ...extra } });
  for (const header of ['x-quota-remaining', 'x-quota-month-remaining']) {
    const collector = createReader({ key: 'placeholder', limit: 20, fetcher: fake({ [header]: '1' }) });
    await collector.request('runs');
    await assert.rejects(collector.request('regions'), /보호선/);
    assert.equal(collector.count(), 1);
  }
  const limited = createReader({ key: 'placeholder', limit: 20, fetcher: fake({ 'retry-after': '23' }, 429) });
  await assert.rejects(limited.request('runs'), /23초/);
  const stale = createReader({ key: 'placeholder', limit: 20, fetcher: fake({ 'x-genrank-stale': '2026-12-21T09:00:00Z' }) });
  await assert.rejects(stale.request('runs'), /이전 계산본/);
});

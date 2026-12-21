import assert from 'node:assert/strict';
import test from 'node:test';
import { compareChoices, getEdition, visitStatus } from '../src/catalog.js';
import { verifyExcerpt } from '../scripts/proof.mjs';

const response = {
  entities: [{ id: '12345678-abc', name: 'Alpha Cafe' }, { id: '87654321-abc', name: '베타 카페' }],
  response_text: '- **알파 카페**\n  실내 연못 안내\n- **베타 카페**\n  브런치 메뉴 안내',
};

test('원문 발췌를 동일 모델 답변에서 대상 ID와 같은 문단으로 대조한다', () => {
  assert.equal(verifyExcerpt(response, '12345678', ['알파 카페', '실내 연못']), '12345678-abc');
  assert.equal(verifyExcerpt(response, '12345678', ['알파 카페', '브런치 메뉴']), null);
  assert.equal(verifyExcerpt(response, 'ffffffff', ['알파 카페', '실내 연못']), null);
});

test('빈 줄과 구조화한 특징은 허용하고 다른 제목과 부수 지점 혼합은 차단한다', () => {
  const fixture = {
    entities: [...response.entities, { id: 'abcdef12', name: '강변미술관' }],
    response_text: '### 알파 카페 강변미술관\n\n* **특징:** 설치\n\n* **추천 메뉴:** 차\n\n* **베타 카페**\n  수플레',
  };
  assert.equal(verifyExcerpt(fixture, '12345678', ['알파 카페 강변미술관', '설치', '강변미술관']), '12345678-abc');
  assert.equal(verifyExcerpt(fixture, '12345678', ['알파 카페 강변미술관', '수플레', '강변미술관']), null);
  assert.equal(verifyExcerpt(fixture, '12345678', ['알파 카페 강변미술관', '설치', '다른미술관']), null);
});

test('결과 후보의 마지막 원문 근거를 빼면 가혜리 확정이 사라진다', () => {
  const edition = getEdition('gg-gimpo');
  const place = edition.places.find((candidate) => candidate.id === 'gahye');
  assert.ok(place.facts.every((fact) => fact.modelId && fact.entityId === place.facts[0].entityId));
  const incomplete = { ...edition, places: [{ ...place, facts: place.facts.slice(0, 1) }] };
  const result = compareChoices(incomplete, [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }]);
  assert.equal(result.state, 'unverified');
  assert.equal(result.place, null);
});

test('기간이 만료된 후보와 일정을 모르는 공연은 당일 확정하지 않는다', () => {
  const cafe = getEdition('gg-gimpo');
  const place = cafe.places.find((candidate) => candidate.id === 'gahye');
  const choice = [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }];
  assert.equal(compareChoices({ ...cafe, places: [{ ...place, endsOn: '2026-12-20' }] }, choice, '2026-12-21').state, 'unverified');
  assert.equal(compareChoices({ ...cafe, category: 'show', places: [place] }, choice, '2026-12-21').state, 'unverified');
  assert.equal(compareChoices({ ...cafe, category: 'show', places: [{ ...place, startsOn: '2026-12-20', endsOn: '2026-12-22' }] }, choice, '2026-12-21').state, 'verified');
});

test('요일 휴관과 매월 셋째 요일은 두 이유의 증거와 별도로 표시한다', () => {
  const cafe = getEdition('gg-gimpo');
  const place = cafe.places.find((candidate) => candidate.id === 'gahye');
  const choice = [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }];
  const themed = { ...place, startsOn: '2026-12-01', endsOn: '2026-12-30', closedWeekdays: [1], closureNote: '매주 월요일 휴관.' };
  const result = compareChoices({ ...cafe, category: 'culture', places: [themed] }, choice, '2026-12-21');
  assert.equal(result.state, 'verified');
  assert.deepEqual(result.availability, { state: 'regular-closure', detail: '매주 월요일 휴관.' });
  const monthly = { closedNthWeekdays: [{ weekday: 1, nth: 3 }] };
  assert.equal(visitStatus(monthly, 'camp', '2026-12-21').state, 'regular-closure');
  assert.equal(visitStatus(monthly, 'camp', '2026-12-07').state, 'check-day');
  assert.equal(visitStatus(monthly, 'camp', '2026-12-22').state, 'check-day');
  assert.doesNotMatch(visitStatus(themed, 'culture', '2026-12-22').detail, /월요일 휴관/u);
});

test('하루 공연의 전날·당일·다음 날을 구분하고 기간 밖에서는 근거와 일정을 따로 보여 준다', () => {
  const cafe = getEdition('gg-gimpo');
  const place = cafe.places.find((candidate) => candidate.id === 'gahye');
  const show = { ...cafe, category: 'show', places: [{ ...place, startsOn: '2026-12-22', endsOn: '2026-12-22' }] };
  const choice = [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }];
  const upcoming = compareChoices(show, choice, '2026-12-21');
  assert.equal(upcoming.state, 'unverified');
  assert.equal(upcoming.availability.timing, 'upcoming');
  assert.equal(compareChoices(show, choice, '2026-12-22').state, 'verified');
  const ended = compareChoices(show, choice, '2026-12-23');
  assert.equal(ended.state, 'unverified');
  assert.equal(ended.availability.timing, 'ended');
  assert.deepEqual(ended.place.sources, place.sources);
});

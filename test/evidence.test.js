import assert from 'node:assert/strict';
import test from 'node:test';
import { compareChoices, getEdition, visitStatus } from '../src/catalog.js';
import { verifyExcerpt } from '../scripts/proof.mjs';
import { collectEvidence } from '../src/edition-evidence.js';
import editionFixture from './fixtures/selection.json' with { type: 'json' };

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

test('공백·구두점·영문 대소문자가 섞인 상호명은 반복돼도 동적 정규식 없이 조건에서 제외한다', () => {
  const source = { model_id: 'example-model', entities: [{ id: 'first', name: '연 못 Cafe2' }, { id: 'second', name: '사진관 갤러리' }],
    response_text: '1. 연.못 ＣＡＦＥ２ — 연·못 caFe2에서 브런치.\n  - 갓 구운 베이커리\n  - 사진관 갤러리의 사진\n2. 연 못 Cafe2, 사진관 갤러리, 한옥' };
  const original = globalThis.RegExp;
  let compiledNames = 0;
  globalThis.RegExp = new Proxy(original, {
    construct(target, args, constructor) {
      if (args[1] === 'giu') compiledNames++;
      return Reflect.construct(target, args, constructor);
    },
  });
  try {
    const curated = [{ venue: '연 못 Cafe2', model: 'Example', keywords: ['갓 구운'], reason: '갓 구운 빵' }];
    const rows = collectEvidence(source, 'Example', 'local', '2026-12-20', curated);
    assert.deepEqual(rows.map(({ entityId, reason }) => [entityId, reason]),
      [['first', '브런치'], ['first', '베이커리'], ['first', '갓 구운 빵'], ['second', '사진']]);
    assert.equal(compiledNames, 0);
  } finally { globalThis.RegExp = original; }
});

test('헷갈리는 유니코드 이름과 지점 이름 속 키워드를 실제 설명으로 세지 않는다', () => {
  const source = { model_id: 'example-model', entities: [{ id: 'book', name: 'Élan 북카페' }, { id: 'parking', name: '주차 카페' }],
    response_text: '1. éLAN 북-카페 조용한 자리.\n2. 주차 카페, 인근 유료 주차장이 있고 브런치 안내.' };
  const rows = collectEvidence(source, 'Example', 'local', '2026-12-20');
  assert.deepEqual(rows.map(({ entityId, reason }) => [entityId, reason]), [['book', '조용한 자리'], ['parking', '브런치']]);
});

test('드문 문자 상호명도 긴 정규식 없이 기존 Unicode 대소문자·경계 규칙을 사용한다', () => {
  const source = { model_id: 'example-model', entities: [
    { id: 'greek', name: '이오타 브런치' }, { id: 'accent', name: 'Élan 북카페' },
  ], response_text: '1. 이오타ͅ브런치 좌석.\n2. éLAN 북-카페 조용한 자리.' };
  const original = globalThis.RegExp;
  let patternsWithGaps = 0;
  globalThis.RegExp = new Proxy(original, {
    construct(target, args, constructor) {
      if (typeof args[0] === 'string' && args[0].includes('[^\\p{L}\\p{N}]*')) patternsWithGaps++;
      return Reflect.construct(target, args, constructor);
    },
  });
  try {
    const rows = collectEvidence(source, 'Example', 'local', '2026-12-20');
    assert.deepEqual(rows.map(({ entityId, reason }) => [entityId, reason]), [['greek', '브런치'], ['accent', '조용한 자리']]);
    assert.equal(patternsWithGaps, 0);
  } finally { globalThis.RegExp = original; }
});

test('후보에서 저장한 취향의 마지막 AI·공식 근거를 모두 빼면 확정이 사라진다', () => {
  const edition = editionFixture;
  const place = edition.places[0];
  const choice = [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }];
  const today = '2026-12-22';
  const source = { ...place.sources[0], checkedOn: today };
  const [pond, brunch] = place.facts;
  const official = { kind: 'official', reason: brunch.reason, entityId: brunch.entityId, sourceIndex: 0, detail: '공식 식사 안내' };
  const current = { ...place, sources: [source], mentionModels: [{ model: brunch.model, modelId: brunch.modelId }] };
  const testEdition = (facts) => ({ ...edition, places: [{ ...current, facts }] });
  const mixed = compareChoices(testEdition([pond, brunch, official, official]), choice, today);
  assert.equal(mixed.evidence[1].kind, undefined);
  assert.deepEqual(mixed.evidenceGroups.map((facts) => facts.map(({ kind }) => kind)), [[undefined], [undefined, 'official']]);
  assert.equal(compareChoices(testEdition([pond, official]), choice, today).evidence[1].kind, 'official');
  const result = compareChoices(testEdition([pond]), choice, today);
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

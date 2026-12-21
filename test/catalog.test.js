import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog, compareChoices, getEdition, validChoice, verifiedPartners } from '../src/catalog.js';

test('김포는 처음 고른 두 장소 안에서 두 이유가 확인되지 않는다', () => {
  const edition = getEdition('gg-gimpo');
  const choice = { ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: false };
  assert.ok(validChoice(edition, choice, 2));
  assert.equal(compareChoices(edition, [choice]).state, 'unverified');
});

test('다른 카페를 함께 허용하면 김포의 두 이유를 가혜리에서 찾는다', () => {
  const edition = getEdition('gg-gimpo');
  const choices = [
    { ids: ['gimpo-pond'], allowOther: true },
    { ids: ['gimpo-brunch'], allowOther: true },
  ];
  const result = compareChoices(edition, choices);
  assert.equal(result.place.name, '가혜리');
  assert.equal(result.isNew, true);
  assert.deepEqual(result.place.facts.map((fact) => fact.reason), ['연못', '브런치']);
  assert.equal(compareChoices(edition, [{ ...choices[0], fixedVenue: '푸른한옥' }, choices[1]]).state, 'unverified');
  assert.equal(compareChoices(edition, [choices[0], { ...choices[1], allowOther: false }]).state, 'unverified');
});

test('용인은 기존 선택 라임그라스를 유지하고 시간 관련 문의는 보류한다', () => {
  const edition = getEdition('gg-yongin');
  const result = compareChoices(edition, [{ ids: ['yongin-parking', 'yongin-brunch'], allowOther: false }]);
  assert.equal(result.place.name, '라임그라스');
  assert.equal(result.isNew, false);
  const pending = compareChoices(edition, [{ ids: ['yongin-bamboo', 'yongin-time'], allowOther: true }]);
  assert.equal(pending.state, 'unverified');
  assert.equal(pending.place.name, '타임투비');
});

test('천안에서 같은 이름을 같은 주소라고 단정하지 않는다', () => {
  const edition = getEdition('cheonan');
  const result = compareChoices(edition, [{ ids: ['cheonan-pond', 'cheonan-brunch'], allowOther: true }]);
  assert.equal(result.state, 'unverified');
  assert.match(result.place.note, /위치가 다르게/);
});

test('잘못된 지역·주차·선택을 거부하고 공개 지역의 ID는 중복되지 않는다', () => {
  assert.equal(getEdition('unknown'), null);
  assert.equal(getEdition('gg-gimpo', '2026-01-01'), null);
  const edition = getEdition('gg-gimpo');
  assert.equal(validChoice(edition, { ids: ['gimpo-pond', 'gimpo-pond'], allowOther: false }, 2), false);
  assert.equal(validChoice(edition, { ids: ['unknown'], allowOther: true }, 1), false);
  const cities = catalog();
  assert.equal(new Set(cities.map(({ slug }) => slug)).size, cities.length);
});

test('같은 이유 하나를 두 이유의 추천으로 바꾸지 않는다', () => {
  const edition = getEdition('gg-gimpo');
  const choices = [
    { ids: ['gimpo-pond'], allowOther: true },
    { ids: ['gimpo-pond'], allowOther: true },
  ];
  assert.equal(compareChoices(edition, choices).state, 'duplicate');
});

test('혼자 고를 때 함께 검증한 다음 이유를 범위와 고정 조건에 맞춰 표시한다', () => {
  const edition = getEdition('gg-gimpo');
  const initial = { ids: ['gimpo-pond'], allowOther: true, fixedVenue: null };
  const duplicate = { id: 'gimpo-other-brunch', reason: '브 런 치', venue: '별도 카페' };
  const options = { ...edition, questions: [...edition.questions, duplicate] };
  assert.deepEqual(verifiedPartners(options, initial).filter(({ reason }) => reason.replace(/\s+/gu, '') === '브런치').map(({ id }) => id), ['gimpo-brunch']);
  assert.deepEqual(verifiedPartners(edition, { ...initial, allowOther: false }), []);
  assert.deepEqual(verifiedPartners(edition, { ...initial, fixedVenue: '푸른한옥' }), []);
});

const aliasEdition = {
  category: 'cafes',
  questions: [
    { id: 'coffee-factory', venue: '테라로사 커피공장', entityId: 'factory', reason: '로스팅' },
    { id: 'another-cafe', venue: '다른 카페', entityId: 'another', reason: '베이커리' },
  ],
  places: [
    {
      id: 'factory-local', name: '테라로사 커피공장 강릉본점', address: '강릉시 현천길 7', verified: true,
      sources: [{ url: 'https://example.test/store' }],
      facts: [
        { reason: '로스팅', entityId: 'factory' },
        { reason: '베이커리', entityId: 'factory' },
      ],
    },
  ],
};
const aliasIds = ['coffee-factory', 'another-cafe'];

test('같은 판의 대상 ID가 같으면 이름이 달라도 고른 장소를 우선하고 고정을 지킨다', () => {
  const fallback = {
    ...aliasEdition.places[0], id: 'alternative', name: '제3의 카페',
    facts: aliasEdition.places[0].facts.map((fact) => ({ ...fact, entityId: 'alternative' })),
  };
  const edition = { ...aliasEdition, places: [fallback, ...aliasEdition.places] };
  for (const choice of [
    { ids: aliasIds, allowOther: true },
    { ids: aliasIds, allowOther: false },
    { ids: aliasIds, allowOther: true, fixedVenue: '테라로사 커피공장' },
  ]) {
    const result = compareChoices(edition, [choice]);
    assert.equal(result.state, 'verified');
    assert.equal(result.place.id, 'factory-local');
    assert.equal(result.isNew, false);
  }
});

test('표시 이름이 같아도 선택과 검수의 대상 ID가 다르면 새로운 지점으로 본다', () => {
  const edition = {
    ...aliasEdition,
    places: [{
      ...aliasEdition.places[0], name: '테라로사 커피공장',
      facts: aliasEdition.places[0].facts.map((fact) => ({ ...fact, entityId: 'another-factory' })),
    }],
  };
  assert.equal(compareChoices(edition, [{ ids: aliasIds, allowOther: false }]).state, 'unverified');
  assert.equal(compareChoices(edition, [{ ids: aliasIds, allowOther: true, fixedVenue: '테라로사 커피공장' }]).state, 'unverified');
  assert.equal(compareChoices(edition, [{ ids: aliasIds, allowOther: true }]).isNew, true);
});

test('ID를 기록하지 않은 옛 자료에서는 일치하는 표시 이름으로만 후보를 찾는다', () => {
  const edition = {
    ...aliasEdition,
    questions: aliasEdition.questions.map(({ entityId, ...question }) => question),
    places: [{
      ...aliasEdition.places[0], name: '테라로사 커피공장',
      facts: aliasEdition.places[0].facts.map(({ entityId, ...fact }) => fact),
    }],
  };
  assert.equal(compareChoices(edition, [{ ids: aliasIds, allowOther: false }]).isNew, false);
});

test('친구 둘이 표시 이름이 다른 같은 대상 ID를 고정해도 같은 지점을 유지한다', () => {
  const [first, second] = aliasEdition.questions;
  const branchAlias = { ...second, venue: '테라로사 강릉본점', entityId: first.entityId };
  const edition = { ...aliasEdition, questions: [first, branchAlias] };
  const choices = [
    { ids: [first.id], allowOther: false, fixedVenue: first.venue },
    { ids: [branchAlias.id], allowOther: false, fixedVenue: branchAlias.venue },
  ];
  const picked = compareChoices(edition, choices);
  assert.equal(picked.state, 'verified');
  assert.equal(picked.isNew, false);
});

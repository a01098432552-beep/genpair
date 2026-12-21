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

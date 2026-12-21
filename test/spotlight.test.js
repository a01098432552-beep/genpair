import assert from 'node:assert/strict';
import test from 'node:test';
import { orderSpotlight, uniqueReasonCards } from '../scripts/spotlight.mjs';

const card = (id, venue, reason) => ({ id, venue, reason });

test('검수한 첫 두 이유가 다르면 다른 카드가 있어도 같은 조합을 유지한다', () => {
  const cards = [card('a', '가혜리', '연못'), card('b', '가혜리', '브런치'), card('c', '다른 카페', '브런치')];
  assert.deepEqual(orderSpotlight(cards, 2), cards);
});

test('두 번째 자동 카드가 같은 이유면 이후의 다른 이유와 장소를 올린다', () => {
  const cards = [
    card('1', '가혜리', '연못'), card('2', '다른 카페', '연 못'),
    card('3', '가혜리', '브런치'), card('4', '두 번째 카페', '브런치'),
  ];
  assert.deepEqual(orderSpotlight(cards, 0).map(({ id }) => id), ['1', '4', '2', '3']);
});

test('검수한 다음 이유를 자동 카드보다 우선하고 다른 이유가 없으면 그대로 둔다', () => {
  const cards = [
    card('1', '카페', '연못'), card('2', '다른 카페', '연못'),
    card('3', '카페', '브런치'), card('4', '다른 카페', '정원'),
  ];
  assert.deepEqual(orderSpotlight(cards, 3).map(({ id }) => id), ['1', '3', '2', '4']);
  assert.deepEqual(orderSpotlight(cards.slice(0, 2), 0), cards.slice(0, 2));
});

test('카드 최대 개수를 적용하기 전에 이후의 다른 이유를 찾는다', () => {
  const same = Array.from({ length: 18 }, (_, index) => card(String(index), '장소 ' + index, '가족 나들이'));
  const selected = orderSpotlight([...same, card('new', '다른 장소', '야외 체험')], 0).slice(0, 18);
  assert.equal(selected[1].id, 'new');
  assert.equal(new Set(selected.map(({ id }) => id)).size, 18);
});

test('같은 대상과 이유의 별칭 카드, 같은 이름과 이유의 카드 중 먼저 검수한 카드만 남긴다', () => {
  const reviewed = { ...card('verified', '서울커피 익선점', '한옥'), entityId: 'ikseon' };
  const alias = { ...card('alias', '서울커피 익선', '한 옥'), entityId: 'ikseon' };
  const repeatedName = { ...card('name', '서울커피 익선점', '한옥'), entityId: 'other-branch' };
  const otherReason = { ...card('reason', '서울커피 익선점', '디저트'), entityId: 'ikseon' };
  const otherPlace = { ...card('place', '서울커피 망원', '한옥'), entityId: 'mangwon' };
  assert.deepEqual(uniqueReasonCards([reviewed, alias, repeatedName, otherReason, otherPlace]), [reviewed, otherReason, otherPlace]);
});

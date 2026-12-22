import assert from 'node:assert/strict';
import test from 'node:test';

const record = {
  questionId: 'fixture-id', category: 'cafes', region: 'gg-gimpo', area: 'gg-gimpo', week: '2026-12-20',
  revision: 'bundled', contentVersion: 'fixture-1', choices: [{ allowOther: true,
    cards: [{ entityId: 'first', reason: '연못' }, { entityId: 'second', reason: '브런치' }] }],
  questionLabel: '김포 카페 추천해 줘', areaLabel: '김포시',
};

test('저장 조건은 화면을 다시 열어도 같은 두 조건과 지역으로 남고 개별 삭제할 수 있다', async () => {
  const { storeCondition, readConditions, removeCondition } = await import('../public/saved-conditions.js');
  const map = new Map();
  const storage = { setItem: (key, value) => map.set(key, value), getItem: (key) => map.get(key) };
  const key = storeCondition(storage, { ...record, invitePath: '/room/fixture', otherPerson: '테스트' });
  assert.ok(key);
  assert.deepEqual(readConditions(storage), [{ key, ...record }]);
  const { savedQuestionHref } = await import('../public/saved-conditions.js');
  assert.equal(savedQuestionHref(record), '/regions/gg-gimpo?area=gg-gimpo');
  assert.equal(storeCondition(storage, record), key);
  assert.equal(readConditions(storage).length, 1);
  const newer = { ...record, week: '2026-12-27', contentVersion: 'fixture-2' };
  assert.ok(storeCondition(storage, newer));
  removeCondition(storage, key);
  assert.deepEqual(readConditions(storage).map(({ week }) => week), ['2026-12-27']);
});

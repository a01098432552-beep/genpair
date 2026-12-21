import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRefreshedEdition, measuredDigest } from '../src/refresh-edition.js';

const week = '2026-12-20';
const regionId = 'test-region';
const target = { category: 'cafes', slug: 'test', question: 'places-cafes--test', regionId };
const model = { model: 'Gemini', modelId: 'google/gemini-3.5-flash-lite' };
const entity = { id: 'test-place-123', name: '테스트 카페', slug: 'test-place' };
const source = { label: '공식 시설 안내', url: 'https://example.test/venue', checkedOn: '2026-12-20', detail: '주소와 주차를 안내합니다.' };
const previousPlace = {
  id: 'stable-place', name: entity.name, address: '검증 주소', verified: true, entityRef: 'test-place', sources: [source],
  mentionModels: [model],
  facts: [
    { kind: 'official', sourceIndex: 0, reason: '주차', entityId: entity.id, detail: '주차 안내' },
    { reason: '브런치', entityId: entity.id, ...model, detail: '이전 주에 브런치로 소개했어요.' },
    { reason: '연못', entityId: entity.id, ...model, detail: '이전 주에 연못 조망 테이블까지 있다고 했어요.' },
  ],
};
const previous = {
  ...target, week: '2026-12-13', models: [model.model], places: [previousPlace],
  questions: [
    { id: 'stable-pond-card', reason: '연못', venue: entity.name, entityId: entity.id, ...model },
    { id: 'stable-parking-card', kind: 'official', reason: '주차', venue: entity.name, entityId: entity.id, source },
  ],
};
const payload = {
  week_start: week, methodology_version: 'v7.2',
  question: { id: 'actual-question-id', slug: target.question, region_id: regionId, text: '카페 어디에 갈까요?' },
  models: [{ model_id: model.modelId, name: 'Gemini' }],
  responses: [{ week_start: week, status: 'ok', model_id: model.modelId, response_text: '1. 테스트 카페 - 연못이 있어요.', entities: [entity] }],
};

test('자동 갱신은 새 측정의 동일 대상과 현재 근거만 사용하고 공식 링크의 확인일을 이어받는다', async () => {
  const edition = await buildRefreshedEdition(target, payload, previous, week, '2026-12-22');
  assert.equal(edition.week, week);
  assert.equal(edition.questionId, payload.question.id);
  assert.deepEqual(edition.questions.map(({ id }) => id), ['stable-pond-card', 'stable-parking-card']);
  assert.equal(edition.places[0].id, 'stable-place');
  assert.equal(edition.places[0].verified, true);
  assert.deepEqual(edition.places[0].facts.map((fact) => fact.reason), ['주차', '연못']);
  assert.deepEqual(edition.places[0].mentionModels, [model]);
  assert.equal(edition.places[0].sources[0].checkedOn, '2026-12-20');
  assert.doesNotMatch(JSON.stringify(edition), /브런치|이전 주에|response_text|조망 테이블/u);
});

test('같은 이름의 새 대상 ID나 기한이 지난 공식 근거는 기존 지점의 검증을 이어받지 않는다', async () => {
  const different = structuredClone(payload);
  different.responses[0].entities[0].id = 'different-place';
  const result = await buildRefreshedEdition(target, different, previous, week, '2026-12-22');
  assert.ok(result.questions.every(({ kind }) => kind !== 'official'));
  assert.ok(result.places.every(({ verified }) => !verified));
  const expired = structuredClone(previous);
  expired.places[0].sources[0].expiresOn = '2026-12-21';
  const after = await buildRefreshedEdition(target, payload, expired, week, '2026-12-22');
  assert.ok(after.places.every(({ verified }) => !verified));
  assert.ok(after.questions.every(({ kind }) => kind !== 'official'));
});

test('직전 판에서 빠진 장소도 같은 지점이 다시 나오면 출시 때의 유효한 공식 근거를 확인한다', async () => {
  const lastWeek = { ...previous, places: [], questions: [] };
  const updated = await buildRefreshedEdition(target, payload, lastWeek, week, '2026-12-22', undefined, previous);
  assert.equal(updated.places[0].id, previousPlace.id);
  assert.deepEqual(updated.questions.map(({ id }) => id), ['stable-pond-card', 'stable-parking-card']);
});

test('새 판 첫 두 카드는 아직 이용할 수 있는 검증 조합을 우선하고 ID는 유지한다', async () => {
  const measured = structuredClone(payload);
  measured.responses[0].response_text = '1. 테스트 카페 - 연못과 한옥이 있어요.';
  const updated = await buildRefreshedEdition(target, measured, previous, week, '2026-12-22');
  assert.deepEqual(updated.questions.slice(0, 2).map(({ id }) => id), ['stable-pond-card', 'stable-parking-card']);
  assert.deepEqual(updated.starterChoices, {
    initial: ['stable-pond-card', 'stable-parking-card'], others: ['stable-pond-card', 'stable-parking-card'],
  });
  const closed = { ...previous, places: [{ ...previousPlace, closedWeekdays: [2] }] };
  const updatedClosed = await buildRefreshedEdition(target, measured, closed, week, '2026-12-22');
  assert.deepEqual(updatedClosed.starterChoices, { initial: null, others: null });
});

test('주·질문·지역·완료 모델이 다르면 이전 판을 유지하고 같은 주 응답 변경은 서명을 바꾼다', async () => {
  const wrong = structuredClone(payload);
  wrong.responses[0].status = 'error';
  assert.equal(await buildRefreshedEdition(target, wrong, previous, week, '2026-12-22'), null);
  assert.equal(await buildRefreshedEdition({ ...target, regionId: 'other' }, payload, previous, week, '2026-12-22'), null);
  const changed = structuredClone(payload);
  changed.responses[0].response_text += ' 브런치도 있어요.';
  assert.notEqual(await measuredDigest(payload), await measuredDigest(changed));
  assert.equal(await measuredDigest(payload), await measuredDigest(structuredClone(payload)));
});

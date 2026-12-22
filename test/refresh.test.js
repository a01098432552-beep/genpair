import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRefreshedEdition, measuredDigest } from '../src/refresh-edition.js';
import { restrictEdition } from '../src/areas.js';
import { compareChoices, selectableCards } from '../src/catalog.js';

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

const seaAward = { ...model, entityId: entity.id, reason: '바다 전망' };
const seaCard = { ...seaAward, id: 'yeosu-view-card', venue: entity.name };
const pondCard = { ...previous.questions[0], model: 'Claude', modelId: 'anthropic/claude-haiku-5.5' };
const sampleWeek = '2026-12-27';
const fixtureDate = '2026-12-23';
const reviewedPayload = { ...payload, models: [...payload.models, { name: pondCard.model, model_id: pondCard.modelId }], responses: [
  { ...payload.responses[0], response_text: '1. 테스트 카페 - 절벽 아래 파도가 보여요.' },
  { ...payload.responses[0], model_id: pondCard.modelId },
] };
const onWeek = (input, date) => ({ ...input, week_start: date, responses: input.responses.map((answer) => ({ ...answer, week_start: date })) });

async function verifiedSeaEdition() {
  return { ...previous, week, status: 'complete', questionId: payload.question.id, questionText: payload.question.text,
    version: reviewedPayload.methodology_version, measuredDigest: await measuredDigest(reviewedPayload), models: [model.model, pondCard.model],
    questions: [seaCard, pondCard, previous.questions[1]], places: [{ ...previousPlace, mentionModels: [model, pondCard],
      facts: [seaAward, { ...pondCard, id: undefined, venue: undefined }, previousPlace.facts[0]] }] };
}

test('일자만 바뀐 완료 주에서 여수식 바다 전망 카드와 같은 지점의 검수 조건을 유지한다', async () => {
  const before = await verifiedSeaEdition();
  before.places[0].coverage = { responses: 2, together: 0 };
  const choices = [{ ids: [seaCard.id, pondCard.id], allowOther: true }];
  assert.equal(compareChoices(before, choices, fixtureDate).place.id, previousPlace.id);
  const updated = await buildRefreshedEdition(target, onWeek(reviewedPayload, sampleWeek), before, sampleWeek, fixtureDate);
  assert.equal(updated.week, sampleWeek);
  assert.deepEqual(selectableCards(updated, fixtureDate).map(({ id }) => id), [seaCard.id, pondCard.id, 'stable-parking-card']);
  const result = compareChoices(updated, choices, fixtureDate);
  assert.equal(result.state, 'verified');
  assert.equal(result.place.id, previousPlace.id);
  assert.equal(result.place.coverage, undefined);
  assert.deepEqual(result.evidenceGroups.map((group) => group[0].reason), ['바다 전망', '연못']);
});

test('한 모델의 답만 바뀌면 동일한 답의 검수 카드와 근거만 우선 이어받는다', async () => {
  const before = await verifiedSeaEdition();
  const measuredBefore = await buildRefreshedEdition(target, reviewedPayload, before, week, fixtureDate);
  const verified = { ...measuredBefore, questions: before.questions, places: before.places };
  const changedPond = onWeek(reviewedPayload, sampleWeek);
  changedPond.responses[1].response_text = '1. 테스트 카페 - 브런치를 제공해요.';
  const newPond = await buildRefreshedEdition(target, changedPond, verified, sampleWeek, fixtureDate);
  assert.ok(newPond.questions.some(({ id }) => id === seaCard.id));
  assert.ok(!newPond.questions.some(({ reason }) => reason === '연못'));
  const result = compareChoices(newPond, [{ ids: [seaCard.id, 'stable-parking-card'], allowOther: true }], fixtureDate);
  assert.equal(result.state, 'verified');
  assert.equal(result.place.id, previousPlace.id);
  assert.ok(result.place.facts.some(({ reason, modelId }) => reason === '바다 전망' && modelId === seaCard.modelId));

  const changedSea = onWeek(reviewedPayload, sampleWeek);
  changedSea.responses[0].response_text = '1. 테스트 카페 - 한옥 좌석이 있어요.';
  const newSea = await buildRefreshedEdition(target, changedSea, verified, sampleWeek, fixtureDate);
  assert.ok(!newSea.questions.some(({ reason }) => reason === '바다 전망'));
  assert.ok(!newSea.places.some(({ facts }) => facts.some(({ reason }) => reason === '바다 전망')));
  assert.ok(newSea.questions.some(({ id }) => id === pondCard.id));

  const changedQuestion = { ...onWeek(reviewedPayload, sampleWeek), question: { ...reviewedPayload.question, text: '어떤 장소인가요?' } };
  const updatedQuestion = await buildRefreshedEdition(target, changedQuestion, verified, sampleWeek, fixtureDate);
  assert.ok(!updatedQuestion.questions.some(({ reason }) => reason === '바다 전망'));

  const changedPlace = onWeek(reviewedPayload, sampleWeek);
  changedPlace.responses[0].entities = [{ ...entity, name: '이름이 다른 카페' }];
  const updatedPlace = await buildRefreshedEdition(target, changedPlace, verified, sampleWeek, fixtureDate);
  assert.ok(!updatedPlace.questions.some(({ reason }) => reason === '바다 전망'));
});

test('원답이 같아도 공식 근거 만료와 정기 휴무는 다음 판에 그대로 적용한다', async () => {
  const before = await verifiedSeaEdition();
  const expiredSource = { ...source, expiresOn: '2026-12-22' };
  before.questions[2] = { ...before.questions[2], source: expiredSource };
  before.places[0] = { ...before.places[0], sources: [expiredSource] };
  const expired = await buildRefreshedEdition(target, onWeek(reviewedPayload, sampleWeek), before, sampleWeek, fixtureDate);
  assert.deepEqual(selectableCards(expired, fixtureDate).map(({ id }) => id), [seaCard.id, pondCard.id]);
  assert.notEqual(compareChoices(expired, [{ ids: [seaCard.id, pondCard.id], allowOther: true }], fixtureDate).state, 'verified');

  const closed = await verifiedSeaEdition();
  closed.places[0] = { ...closed.places[0], closedWeekdays: [3] };
  const next = await buildRefreshedEdition(target, onWeek(reviewedPayload, sampleWeek), closed, sampleWeek, fixtureDate);
  const held = compareChoices(next, [{ ids: [seaCard.id, pondCard.id], allowOther: true }], fixtureDate);
  assert.equal(held.availability.state, 'regular-closure');
});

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

test('같은 지점의 확인 주소만 남아도 다음 주의 소재지 선택에서 카드를 고를 수 있다', async () => {
  const place = { ...previousPlace, verified: false, locationVerified: true, entityId: entity.id,
    address: '경기도 김포시 예시로 3', facts: [] };
  const edition = await buildRefreshedEdition(target, payload, { ...previous, places: [place] }, week, '2026-12-22');
  const local = restrictEdition(edition, 'gg-gimpo');
  assert.deepEqual(local.questions.map(({ reason }) => reason), ['연못']);
  assert.equal(local.places[0].verified, false);
  assert.equal(local.places[0].address, place.address);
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

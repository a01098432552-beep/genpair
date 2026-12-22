import assert from 'node:assert/strict';
import test from 'node:test';
import { compareChoices, getEdition, placeUrl, startingPair } from '../src/catalog.js';
import { buildExploreWindow, compileExploreSummary, exploreWindowDay } from '../src/explore-summary.js';
import { buildRefreshedEdition } from '../src/refresh-edition.js';
import { publicPage } from '../src/views.js';

const priorDay = '2026-12-22';
const appliedDay = '2026-12-23';

function fixture() {
  const bundled = getEdition('gg-dongtan', '2026-12-20');
  const before = { ...bundled, places: bundled.places.map(({ evidenceUpdate, ...place }) => place) };
  const location = before.places.find((place) => place.name === '카페인중리');
  const after = { ...before, places: before.places.map((place) => place !== location ? place : { ...place,
    evidenceUpdate: {
      checkedOn: appliedDay,
      sources: [{ ...place.sources[0], checkedOn: appliedDay }],
      facts: [{ kind: 'official', reason: '가족 나들이', detail: '실내 유아용 의자를 안내해요.',
        entityId: place.facts[0].entityId, sourceIndex: 0 }],
      incompatibleReasons: [['가족 나들이', '야외 좌석'], ['가족 나들이', '루프탑'], ['가족 나들이', '정원']],
    },
  }) };
  const atPlace = (edition, first, second, date) => compareChoices(edition, [{
    ids: [first, second].map((reason) => edition.questions.find((card) => card.reason === reason).id), allowOther: true,
  }], date, { onlyPlaceId: location.id });
  return { before, after, location, atPlace };
}

test('dated place evidence leaves earlier results intact and verifies only compatible reasons', () => {
  const { before, after, atPlace } = fixture();
  for (const second of ['브런치', '야외 좌석', '루프탑', '정원']) {
    assert.deepEqual(atPlace(after, '가족 나들이', second, priorDay), atPlace(before, '가족 나들이', second, priorDay));
  }
  const together = atPlace(after, '가족 나들이', '브런치', appliedDay);
  assert.equal(together.state, 'verified');
  assert.equal(together.place.sources[together.evidence[0].sourceIndex].checkedOn, appliedDay);
  for (const second of ['야외 좌석', '루프탑', '정원']) {
    const conflict = atPlace(after, '가족 나들이', second, appliedDay);
    assert.equal(conflict.state, 'unverified');
    assert.equal(conflict.incompatible, true);
  }
});

test('browse summary and its date window match the room comparison for dated restrictions', () => {
  const { before, after, location } = fixture();
  const scope = (edition, reasons) => ({ ...edition,
    questions: edition.questions.filter((card) => reasons.includes(card.reason) && card.kind !== 'official'),
    places: edition.places.filter((place) => place.id === location.id),
  });
  const compatible = scope(after, ['가족 나들이', '브런치']);
  assert.deepEqual(compileExploreSummary(compatible, priorDay), compileExploreSummary(scope(before, ['가족 나들이', '브런치']), priorDay));
  assert.equal(compileExploreSummary(compatible, appliedDay).matches.length, 1);
  assert.ok(startingPair(compatible, { today: appliedDay }));
  const incompatible = scope(after, ['가족 나들이', '야외 좌석']);
  assert.equal(compileExploreSummary(incompatible, appliedDay).matches.length, 0);
  assert.deepEqual(exploreWindowDay(buildExploreWindow(compatible, '2026-12-20'), appliedDay), compileExploreSummary(compatible, appliedDay));
});

test('place pages display dated details only when they take effect', (t) => {
  const { after, location } = fixture();
  const url = new URL(placeUrl(after.category, after.slug, location.id), 'http://localhost');
  t.mock.method(Date, 'now', () => Date.parse(priorDay + 'T06:00:00Z'));
  assert.doesNotMatch(publicPage(url, after), /실내 유아용 의자/);
  t.mock.restoreAll();
  t.mock.method(Date, 'now', () => Date.parse(appliedDay + 'T06:00:00Z'));
  assert.match(publicPage(url, after), /실내 유아용 의자/);
});

test('a complete new week carries valid place proof once, with the same identity, address and restrictions', async () => {
  const { after, location } = fixture();
  const { category, slug, question, questionText } = after;
  const target = { category, slug, question };
  const week = '2026-12-27';
  const model = location.mentionModels[0];
  const payload = {
    week_start: week, methodology_version: 'local-fixture',
    question: { id: 'local-measurement', slug: question, text: questionText },
    models: [{ model_id: model.modelId, name: model.model }],
    responses: [{ model_id: model.modelId, week_start: week, status: 'ok',
      response_text: '1. 카페인중리 - 브런치와 야외 좌석을 추천해요.',
      entities: [{ id: location.facts[0].entityId, name: location.name, slug: 'same-place' }] }],
  };
  const later = await buildRefreshedEdition(target, payload, after, week, week);
  const same = later.places.find(({ id }) => id === location.id);
  assert.ok(same?.verified);
  assert.equal(same.address, location.address);
  assert.equal(later.week, week);
  const proofs = same.facts.filter((fact) => fact.reason === '가족 나들이');
  assert.equal(proofs.length, 1);
  assert.equal(same.sources[proofs[0].sourceIndex].checkedOn, appliedDay);
  assert.equal(same.sources[proofs[0].sourceIndex].title, location.sources[0].title);
  assert.equal(same.incompatibleReasons.length, 3);
  const twoGenerations = await buildRefreshedEdition(target, payload, later, week, week, undefined, after);
  assert.equal(twoGenerations.places.find(({ id }) => id === location.id).facts.filter((fact) => fact.reason === '가족 나들이').length, 1);

  const noMatch = structuredClone(payload);
  noMatch.responses[0].entities[0].id = 'other-place';
  const missing = await buildRefreshedEdition(target, noMatch, after, week, week);
  assert.ok(missing.places.every(({ id, verified }) => id !== location.id || !verified));
  assert.equal(await buildRefreshedEdition(target, payload, after, '2027-01-03', '2027-01-03'), null);

  const expiredEdition = structuredClone(after);
  const update = expiredEdition.places.find(({ id }) => id === location.id).evidenceUpdate;
  update.sources[0].expiresOn = '2026-12-26';
  const expired = await buildRefreshedEdition(target, payload, expiredEdition, week, week);
  const expiredPlace = expired.places.find(({ id }) => id === location.id);
  assert.ok(expiredPlace.verified);
  assert.ok(expiredPlace.facts.every((fact) => fact.reason !== '가족 나들이'));
  assert.ok(expiredPlace.sources.every(({ checkedOn }) => checkedOn !== appliedDay));
  const tooOld = await buildRefreshedEdition(target, payload, after, week, '2027-01-28');
  assert.ok(tooOld.places.every(({ id, verified }) => id !== location.id || !verified));
});

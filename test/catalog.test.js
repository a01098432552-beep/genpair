import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog, compareChoices, getEdition, selectableCards, startingPair, validChoice, verifiedPartners, verifiedReplacements } from '../src/catalog.js';
import worker from '../src/worker.js';
import fixture from './fixtures/selection.json' with { type: 'json' };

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
  assert.deepEqual(result.evidence.map((fact) => fact.reason), ['연못', '브런치']);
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
  assert.equal(pending.selected[1].reason, '오후 4시 브런치');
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
  const edition = fixture;
  const initial = { ids: ['gimpo-pond'], allowOther: true, fixedVenue: null };
  const duplicate = { id: 'gimpo-other-brunch', reason: '브 런 치', venue: '별도 카페' };
  const options = { ...edition, questions: [...edition.questions, duplicate] };
  assert.deepEqual(verifiedPartners(options, initial).filter(({ reason }) => reason.replace(/\s+/gu, '') === '브런치').map(({ id }) => id), ['gimpo-brunch']);
  assert.deepEqual(verifiedPartners(edition, { ...initial, allowOther: false }), []);
  assert.deepEqual(verifiedPartners(edition, { ...initial, fixedVenue: '물가 카페' }), []);
});

test('단독 비교가 보류되면 원래 이유 하나를 남긴 검증 조합을 같은 범위로 제안한다', async () => {
  const edition = fixture;
  const exhibition = edition.questions.find((item) => item.reason === '전시');
  const ids = ['gimpo-pond', exhibition.id];
  const editionRevision = '1'.repeat(24);
  const db = { prepare: () => ({ bind: () => ({
    first: async () => ({ snapshot: JSON.stringify(edition), revision: editionRevision, completed_week: edition.week }),
  }) }) };
  const compare = async (choice) => {
    const origin = 'https://genpair.test';
    const request = new Request(origin + '/api/compare', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ region: edition.slug, category: edition.category, week: edition.week, editionRevision, choice }),
    });
    const response = await worker.fetch(request, { ROOM_DB: db });
    assert.equal(response.status, 200);
    return response.json();
  };
  const result = await compare({ ids, allowOther: true });
  assert.equal(result.state, 'unverified');
  const retained = result.alternatives.find((item) => item.keepId === 'gimpo-pond');
  assert.deepEqual(retained.matches[0], { id: 'gimpo-brunch', reason: '브런치', venue: '브런치 카페', place: { id: 'central-cafe', name: '공원카페' } });
  assert.deepEqual((await compare({ ids, allowOther: false })).alternatives, []);
  assert.deepEqual((await compare({ ids, allowOther: true, fixedVenue: '물가 카페' })).alternatives, []);
});

test('같은 판에서 소개된 대상은 공식 근거를 쓸 수 있고 실제 선택한 두 근거만 비교 결과에 남긴다', () => {
  const measured = getEdition('gg-gimpo');
  const place = measured.places.find(({ id }) => id === 'gahye');
  const first = place.facts.find((fact) => fact.reason === '연못' && fact.kind !== 'official');
  const second = place.facts.find((fact) => fact.reason === '브런치' && fact.kind !== 'official');
  const mentionModels = [{ model: first.model, modelId: first.modelId }];
  const official = ({ reason, entityId, detail }) => ({ kind: 'official', sourceIndex: 0, reason, entityId, detail });
  const cards = [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }];
  const current = { ...place, mentionModels, sources: place.sources.map((source) => ({ ...source, checkedOn: '2026-12-22' })),
    facts: [first, official(second), official({ ...second, reason: '주차' })] };
  const use = (candidate) => compareChoices({ ...measured, places: [candidate] }, cards, '2026-12-22');
  assert.equal(use(current).state, 'verified');
  assert.deepEqual(use(current).evidence.map(({ reason, kind }) => [reason, kind]), [['연못', undefined], ['브런치', 'official']]);
  assert.deepEqual(use({ ...current, facts: current.facts.map(official) }).evidence.map(({ kind }) => kind), ['official', 'official']);
  assert.equal(use({ ...current, mentionModels: [] }).state, 'unverified');
  assert.equal(use({ ...current, mentionModels: [{ ...mentionModels[0], model: '실측하지 않은 AI' }] }).state, 'unverified');
  assert.equal(use({ ...current, mentionModels: [{ ...mentionModels[0], modelId: '틀린-모델' }] }).state, 'unverified');
  assert.equal(use({ ...current, sources: [{ ...current.sources[0], url: 'http://insecure.test' }] }).state, 'unverified');
  assert.equal(use({ ...current, sources: [{ ...current.sources[0], expiresOn: '2026-12-21' }] }).state, 'unverified');
  assert.equal(use({ ...current, facts: [first, { ...official(second), sourceIndex: 42 }] }).state, 'unverified');
});

test('공식 취향 카드의 지점·조건·링크는 측정판에서 확인한 공식 근거와 일치해야 한다', () => {
  const measured = getEdition('gg-gimpo');
  const place = measured.places.find(({ id }) => id === 'gahye');
  const fact = place.facts.find((item) => item.reason === '연못' && item.kind !== 'official');
  const source = { ...place.sources[0], checkedOn: '2026-12-22' };
  const official = { kind: 'official', sourceIndex: 0, reason: '주차', entityId: fact.entityId, detail: '공식 주차 안내' };
  const card = { id: 'gimpo-official-parking', kind: 'official', reason: '주차', venue: place.name, entityId: fact.entityId, source };
  const candidate = { ...place, sources: [source], facts: [fact, official], mentionModels: [{ model: fact.model, modelId: fact.modelId }] };
  const choose = (extra) => compareChoices({ ...measured, places: [candidate], questions: [...measured.questions, extra] },
    [{ ids: [card.id, 'gimpo-pond'], allowOther: false }], '2026-12-22');
  assert.equal(choose(card).place.name, '가혜리');
  assert.equal(choose({ ...card, venue: '다른 가혜리' }).state, 'invalid');
  assert.equal(choose({ ...card, source: { ...source, url: 'https://different.test' } }).state, 'invalid');
  assert.equal(choose({ ...card, source: { ...source, expiresOn: '2026-12-21' } }).state, 'invalid');
  const otherSite = { ...measured.questions[0], reason: card.reason };
  const current = { ...measured, questions: [otherSite, card], places: [candidate] };
  assert.equal(selectableCards(current, '2026-12-22').length, 2);
  const sameSite = { ...otherSite, venue: place.name, entityId: card.entityId };
  assert.deepEqual(selectableCards({ ...current, questions: [sameSite, card] }, '2026-12-22'), [sameSite]);
});

test('한 장소의 두 조건이 함께 이용할 수 없는 경우 그 장소와 친구 대안을 확정하지 않는다', () => {
  const base = getEdition('gg-gimpo');
  const place = base.places.find(({ id }) => id === 'gahye');
  const edition = { ...base, places: [{ ...place, incompatibleReasons: [['브런치', '연 못']], note: '두 조건은 구역이 달라 함께 이용할 수 없어요.' }] };
  const cards = [{ ids: ['gimpo-pond'], allowOther: true }, { ids: ['gimpo-brunch'], allowOther: true }];
  const result = compareChoices(edition, cards, '2026-12-22');
  assert.equal(result.state, 'unverified');
  assert.match(result.place.note, /구역이 달라/u);
  assert.ok(!verifiedPartners(edition, cards[0]).some((item) => item.id === 'gimpo-brunch'));
});

test('시작 조합은 현재 범위와 운영 조건에 맞는 서로 다른 취향만 고른다', () => {
  const [pond, brunch, exhibition] = fixture.questions;
  const place = fixture.places[0];
  const date = '2026-12-22';
  const repeats = { ...exhibition, id: 'another-exhibition' };
  const edition = { ...fixture, questions: [exhibition, repeats, pond, brunch] };
  assert.deepEqual(startingPair(edition, { allowOther: true, today: date }), [pond.id, brunch.id]);
  assert.equal(startingPair(edition, { allowOther: false, today: date }), null);
  const onSite = { ...pond, id: 'central-pond', venue: place.name, entityId: place.facts[0].entityId };
  const anchored = { ...edition, questions: [...edition.questions, onSite] };
  assert.deepEqual(new Set(startingPair(anchored, { allowOther: false, today: date })), new Set([onSite.id, brunch.id]));
  const sameNameOtherSite = { ...onSite, entityId: 'another-place-with-same-name' };
  assert.equal(startingPair({ ...edition, questions: [...edition.questions, sameNameOtherSite] }, { allowOther: false, today: date }), null);
  for (const extra of [
    { closedWeekdays: [2] }, { endsOn: '2026-12-21' }, { startsOn: '2026-12-23' },
    { incompatibleReasons: [['브런치', '연 못']] },
  ]) {
    assert.equal(startingPair({ ...edition, places: [{ ...place, ...extra }] }, { allowOther: true, today: date }), null);
  }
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

test('정기휴무가 아닌 곳을 같은 범위에서만 먼저 표시하고 고정한 휴무 장소는 유지한다', () => {
  const [first, second] = aliasEdition.questions;
  const closed = { ...aliasEdition.places[0], closedWeekdays: [2] };
  const branch = (id, name) => ({
    ...aliasEdition.places[0], id, name, facts: closed.facts.map((fact) => ({ ...fact, entityId: id })),
  });
  const unchosen = branch('third', '제3의 카페');
  const originallyChosen = branch(second.entityId, second.venue);
  const choice = (card, allowOther, fixedVenue) => ({ ids: [card.id], allowOther, fixedVenue });
  const tuesday = '2026-12-22';
  const withSelected = { ...aliasEdition, places: [closed, unchosen, originallyChosen] };
  const withUnselected = { ...aliasEdition, places: [closed, unchosen] };
  const limited = [choice(first, true), choice(second, false)];
  assert.equal(compareChoices(withSelected, limited, tuesday).place.id, originallyChosen.id);
  const bothAllow = [choice(first, true), choice(second, true)];
  assert.equal(compareChoices(withUnselected, bothAllow, tuesday).place.id, unchosen.id);
  assert.equal(compareChoices(withUnselected, limited, tuesday).availability.state, 'regular-closure');
  const fixed = compareChoices(withSelected, [choice(first, true, first.venue), choice(second, true)], tuesday);
  assert.equal(fixed.place.id, closed.id);
  assert.equal(fixed.availability.state, 'regular-closure');
  assert.equal(compareChoices(withSelected, bothAllow, '2026-12-23').place.id, closed.id);
});

test('새 카드 대안은 명시한 날의 정기휴무를 제외하고 서로의 범위와 고정 장소를 지킨다', () => {
  const [first, second, exhibition] = fixture.questions;
  const closed = { ...fixture.places[0], closedWeekdays: [2] };
  const next = {
    ...fixture.places[0], id: 'open-place', name: '산책 카페',
    facts: closed.facts.map((fact) => ({ ...fact, entityId: 'open-place' })),
  };
  const closedOnly = { ...fixture, places: [closed] };
  const two = { ...fixture, places: [closed, next] };
  const firstChoice = { ids: [first.id], allowOther: true };
  const replacement = { ids: [exhibition.id], allowOther: true };
  const date = '2026-12-22';
  assert.deepEqual(verifiedPartners(closedOnly, firstChoice, date), []);
  assert.deepEqual(verifiedReplacements(closedOnly, replacement, firstChoice, date), []);
  assert.deepEqual(verifiedPartners(closedOnly, firstChoice, '2026-12-23').map((option) => option.id), [second.id]);
  assert.deepEqual(verifiedReplacements(closedOnly, replacement, firstChoice, '2026-12-23').map((option) => option.id), [second.id]);
  assert.equal(verifiedPartners(two, firstChoice, date)[0].place.id, next.id);
  assert.equal(verifiedReplacements(two, replacement, firstChoice, date)[0].place.id, next.id);
  assert.deepEqual(verifiedReplacements(two, replacement, { ...firstChoice, allowOther: false }, date), []);
  assert.deepEqual(verifiedPartners(two, { ...firstChoice, fixedVenue: first.venue }, date), []);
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

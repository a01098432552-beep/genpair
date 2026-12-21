import assert from 'node:assert/strict';
import test from 'node:test';
import { auditDate, auditEdition } from '../scripts/audit-edition.mjs';

const model = { model: '예시 AI', modelId: 'test/example' };
const card = (id, venue, reason) => ({ id, venue, reason, entityId: id, ...model });
const source = {
  title: '공식 안내',
  url: 'https://example.com/venue',
  detail: '시설과 주소를 안내합니다.',
};
const location = (facts) => ({
  id: 'matched-place', name: '근거가 있는 장소', address: '시연 주소', verified: true, sources: [source],
  entityRef: 'matched', facts: facts.map((reason) => ({ ...model, reason, entityId: 'matched' })),
});
const cafe = {
  category: 'cafes', slug: 'sample-cafe', question: 'sample-cafe', week: '2026-12-20', status: 'complete', models: [model.model],
  questions: [
    card('pond', '연못 카페', '연못'), card('brunch', '브런치 카페', '브런치'),
    card('pond-two', '다른 연못 카페', '연 못'), card('roof', '야경 카페', '루프탑'),
  ],
  places: [location(['연못', '브런치'])],
};
const show = {
  category: 'show', slug: 'sample-show', question: 'sample-show', week: '2026-12-20', status: 'complete', models: [model.model],
  questions: [card('classical', 'A 공연', '클래식'), card('piano', 'B 공연', '피아노')],
  places: [{ ...location(['클래식', '피아노']), startsOn: '2026-12-23', endsOn: '2026-12-23' }],
};

test('실제 달력 날짜만 허용하고 기본값은 한국 날짜로 계산한다', () => {
  assert.equal(auditDate('2028-02-29'), '2028-02-29');
  for (const date of ['2026-02-29', '2026-04-31', '2026-7-01', '0000-01-01', '']) {
    assert.throws(() => auditDate(date), /한국 날짜/u);
  }
  assert.equal(auditDate(undefined, new Date('2026-12-21T15:00:00Z')), '2026-12-22');
});

test('질문별 최신 판에서 두 카드의 순서 없는 조합과 고유 질문·장소를 센다', () => {
  const previous = { ...cafe, week: '2026-12-13', questions: [] };
  const report = auditEdition({ editions: [previous, show, cafe] }, '2026-12-22');
  assert.deepEqual(report.issues, {});
  assert.deepEqual(report.totals, {
    questions: 2, firstPairVerified: 1, firstPairNewPlace: 1,
    totalPairs: 7, sameReasonPairs: 1, eligiblePairs: 6, verifiedPairs: 2,
    verifiedQuestions: 1, verifiedQuestionPlaces: 1, regularClosurePairs: 0, outsidePeriodPairs: 1, unknownPeriodPairs: 0,
  });
  assert.equal(report.byCategory.cafes.verifiedPairs, 2);
  assert.equal(report.byCategory.show.outsidePeriodPairs, 1);
});

test('근거와 대상·모델 연결 누락을 집계 오류로 보고 원값은 내보내지 않는다', () => {
  const invalid = structuredClone(cafe);
  invalid.places[0].facts[0].entityId = 'different';
  invalid.places[0].facts[1].modelId = '';
  invalid.places[0].sources[0].url = 'https://someone:private@example.com/venue';
  const report = auditEdition({ editions: [invalid] }, '2026-12-22');
  assert.deepEqual(report.issues, { sources: 1, factModel: 1, entityLink: 1 });
  assert.equal(report.totals, null);
  assert.doesNotMatch(JSON.stringify(report), /someone|private|different/u);
});

test('정기 휴관은 두 이유 확인 집계와 별도로 셈한다', () => {
  const closed = { ...cafe, places: [{ ...cafe.places[0], closedWeekdays: [1] }] };
  const report = auditEdition({ editions: [closed] }, '2026-12-21');
  assert.equal(report.totals.verifiedPairs, 2);
  assert.equal(report.totals.regularClosurePairs, 2);
});

test('공식 카드와 기존 AI 카드의 집계를 나누고 유효기간이 지난 공식 카드는 비교에서 뺀다', () => {
  const officialSource = { ...source, checkedOn: '2026-12-22', expiresOn: '2026-12-24' };
  const officialCard = { id: 'official-parking', kind: 'official', venue: '근거가 있는 장소', reason: '주차',
    entityId: 'matched', source: officialSource };
  const officialFact = { kind: 'official', reason: '주차', entityId: 'matched', sourceIndex: 0, detail: '공식 주차 안내' };
  const place = location(['연못', '브런치']);
  const extended = { ...cafe, questions: [...cafe.questions, officialCard],
    places: [{ ...place, sources: [officialSource], facts: [...place.facts, officialFact], mentionModels: [model] }] };
  const report = auditEdition({ editions: [extended] }, '2026-12-22');
  assert.deepEqual(report.issues, {});
  assert.equal(report.originalTotals.totalPairs, 6);
  assert.equal(report.originalTotals.verifiedPairs, 2);
  assert.equal(report.totals.totalPairs, 10);
  assert.equal(report.totals.verifiedPairs, 5);
  const expired = auditEdition({ editions: [extended] }, '2026-12-25');
  assert.deepEqual(expired.issues, {});
  assert.equal(expired.totals.verifiedPairs, 2);
  assert.equal(expired.totals.totalPairs, 6);
});

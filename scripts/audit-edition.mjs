import { pathToFileURL } from 'node:url';
import { categories, compareChoices, publicEvidenceSource, selectableCards, topicList, validOfficialCard, validOfficialFact } from '../src/catalog.js';
import published from '../src/data/published-editions.json' with { type: 'json' };

const koreaOffset = 9 * 3600 * 1000;
const hasText = (value) => typeof value === 'string' && Boolean(value.trim());
const label = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function isCalendarDate(day) {
  if (typeof day !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const parsed = new Date(day + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(day + 'T');
}

export function auditDate(value, now = new Date()) {
  const day = value === undefined ? new Date(now.getTime() + koreaOffset).toISOString().slice(0, 10) : value;
  if (isCalendarDate(day)) return day;
  throw new Error('유효한 한국 날짜를 YYYY-MM-DD 형식으로 지정해 주세요.');
}

function validateEdition(edition, issue) {
  if (!hasText(edition.question) || edition.status !== 'complete'
    || !Array.isArray(edition.models) || !edition.models.length || !Array.isArray(edition.questions) || !Array.isArray(edition.places)) {
    issue('edition');
    return;
  }
  const modelIds = new Map();
  function validModel(record) {
    if (!hasText(record.model) || !hasText(record.modelId) || !edition.models.includes(record.model)) return false;
    if (modelIds.has(record.model) && modelIds.get(record.model) !== record.modelId) return false;
    modelIds.set(record.model, record.modelId);
    return true;
  }
  const cardIds = new Set();
  for (const card of edition.questions) {
    if (!hasText(card?.id) || !hasText(card.venue) || !hasText(card.reason) || !label(card.reason) || !hasText(card.entityId) || cardIds.has(card.id)) {
      issue('card');
      continue;
    }
    if (card.kind === 'official') {
      if (!validOfficialCard(edition, card, card.source?.checkedOn)) issue('officialCard');
    } else if (!validModel(card)) issue('cardModel');
    cardIds.add(card.id);
  }
  const placeIds = new Set();
  for (const place of edition.places) {
    if (!hasText(place?.id) || !hasText(place.name) || !Array.isArray(place.facts) || placeIds.has(place.id)) {
      issue('place');
      continue;
    }
    placeIds.add(place.id);
    if (place.facts.some((fact) => !hasText(fact?.reason) || !label(fact.reason))) {
      issue('fact');
      continue;
    }
    if (!place.verified) continue;
    if (!hasText(place.address) || !Array.isArray(place.sources) || !place.sources.length
      || !place.sources.every((source) => publicEvidenceSource(source) && hasText(source.detail))) issue('sources');
    if (new Set(place.facts.map(({ reason }) => label(reason))).size < 2) issue('verifiedReasons');
    for (const fact of place.facts) {
      if (fact.kind === 'official') {
        if (!validOfficialFact(edition, place, fact, place.sources?.[fact.sourceIndex]?.checkedOn)) issue('officialFact');
      } else if (!validModel(fact)) issue('factModel');
    }
    const targets = new Set(place.facts.map(({ entityId }) => entityId));
    const [id] = targets;
    if (targets.size !== 1 || !hasText(id) || (place.entityRef && (typeof place.entityRef !== 'string' || !id.startsWith(place.entityRef)))) issue('entityLink');
  }
}

function blankCounts() {
  return {
    questions: 0, firstPairVerified: 0, firstPairNewPlace: 0, totalPairs: 0, sameReasonPairs: 0,
    eligiblePairs: 0, verifiedPairs: 0, verifiedQuestions: 0, verifiedQuestionPlaces: 0,
    regularClosurePairs: 0, outsidePeriodPairs: 0, unknownPeriodPairs: 0,
  };
}

function countEdition(edition, date, counts) {
  counts.questions++;
  const found = new Set();
  const choices = edition.questions.map(({ id }) => ({ ids: [id], allowOther: true }));
  for (let left = 0; left < choices.length - 1; left++) {
    for (let right = left + 1; right < choices.length; right++) {
      const result = compareChoices(edition, [choices[left], choices[right]], date);
      counts.totalPairs++;
      if (result.state === 'duplicate') {
        counts.sameReasonPairs++;
        continue;
      }
      counts.eligiblePairs++;
      if (result.availability?.state === 'outside-period') counts.outsidePeriodPairs++;
      if (result.availability?.state === 'unknown-period') counts.unknownPeriodPairs++;
      if (result.state !== 'verified') continue;
      counts.verifiedPairs++;
      if (result.availability?.state === 'regular-closure') counts.regularClosurePairs++;
      found.add(result.place.facts[0].entityId);
      if (left === 0 && right === 1) {
        counts.firstPairVerified++;
        if (result.isNew) counts.firstPairNewPlace++;
      }
    }
  }
  if (found.size) counts.verifiedQuestions++;
  counts.verifiedQuestionPlaces += found.size;
}

export function auditEdition(source, today) {
  const date = auditDate(today);
  const issues = {};
  const issue = (code) => { issues[code] = (issues[code] || 0) + 1; };
  if (!Array.isArray(source?.editions) || !source.editions.length) {
    issue('edition');
    return { date, issues, totals: null, byCategory: {} };
  }
  const editionKeys = new Set();
  for (const entry of source.editions) {
    if (!entry || !Object.hasOwn(categories, entry.category) || !hasText(entry.slug) || !isCalendarDate(entry.week)) {
      issue('edition');
      continue;
    }
    const identity = JSON.stringify([entry.category, entry.slug, entry.week]);
    if (editionKeys.has(identity)) issue('edition');
    editionKeys.add(identity);
  }
  if (Object.keys(issues).length) return { date, issues, totals: null, byCategory: {} };
  const latest = Object.keys(categories).map((category) => [category, topicList(category, source)]);
  for (const [, editions] of latest) for (const edition of editions) validateEdition(edition, issue);
  if (Object.keys(issues).length) return { date, issues, totals: null, byCategory: {} };

  const totals = blankCounts();
  const originalTotals = blankCounts();
  const byCategory = {};
  const originalByCategory = {};
  for (const [category, editions] of latest) {
    const counts = blankCounts();
    const original = blankCounts();
    for (const edition of editions) {
      const active = selectableCards(edition, date);
      countEdition({ ...edition, questions: active }, date, counts);
      countEdition({ ...edition, questions: active.filter((card) => card.kind !== 'official') }, date, original);
    }
    byCategory[category] = counts;
    originalByCategory[category] = original;
    for (const key of Object.keys(counts)) {
      totals[key] += counts[key];
      originalTotals[key] += original[key];
    }
  }
  return { date, issues, totals, byCategory, originalTotals, originalByCategory };
}

const issueNames = {
  edition: '측정판·질문 식별', card: '카드·대상 식별', cardModel: '카드 모델 연결',
  place: '장소 식별', fact: '이유 형식', sources: '주소·공개 근거',
  verifiedReasons: '확인한 이유 수', factModel: '근거 모델 연결', entityLink: '같은 대상 ID 연결',
  officialCard: '공식 카드 링크와 대상 연결', officialFact: '공식 근거 시점과 측정판 언급 연결',
};

function print(report) {
  console.log(`한국 기준일 ${report.date} · 질문별 최신 공개 측정판`);
  if (!report.totals) {
    console.error('공개 근거 검사에서 문제를 확인해 조합 집계를 중단했습니다.');
    for (const [code, count] of Object.entries(report.issues)) console.error(`${issueNames[code]} ${count}건`);
    process.exitCode = 1;
    return;
  }
  const lines = [...Object.entries(report.byCategory).map(([code, counts]) => [categories[code], counts]), ['합계', report.totals]];
  console.table(lines.map(([분야, c]) => ({
    분야, 질문: c.questions, '첫 쌍 확인': c.firstPairVerified, '첫 쌍 제3 장소': c.firstPairNewPlace,
    '전체 쌍': c.totalPairs, '같은 이유 제외': c.sameReasonPairs, '비교한 쌍': c.eligiblePairs, '확인 쌍': c.verifiedPairs,
    '확인 질문': c.verifiedQuestions, '고유 질문·장소': c.verifiedQuestionPlaces,
  })));
  console.table(lines.map(([분야, c]) => ({
    분야, '확인 쌍 중 정기 휴관': c.regularClosurePairs, '보류 쌍 중 일정 밖': c.outsidePeriodPairs,
    '보류 쌍 중 일정 미확인': c.unknownPeriodPairs,
  })));
  if (report.originalTotals.totalPairs !== report.totals.totalPairs) {
    console.log('기존 비교 카드만 선택한 집계입니다. 공식 안내로 추가한 취향 카드는 제외합니다.');
    const original = [...Object.entries(report.originalByCategory).map(([code, counts]) => [categories[code], counts]), ['합계', report.originalTotals]];
    console.table(original.map(([분야, c]) => ({
      분야, 질문: c.questions, '첫 쌍 확인': c.firstPairVerified, '비교한 쌍': c.eligiblePairs, '확인 쌍': c.verifiedPairs,
      '확인 질문': c.verifiedQuestions, '고유 질문·장소': c.verifiedQuestionPlaces,
    })));
  }
  console.log('공개 카드 조합을 모두 대조한 결과입니다. 실제 사용자 선택률이나 현장 영업률은 별도 자료가 필요합니다.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length > 3) throw new Error('사용법: node scripts/audit-edition.mjs [YYYY-MM-DD]');
    print(auditEdition(published, process.argv[2]));
  } catch (error) {
    const message = /^(유효한 한국 날짜를|사용법:)/u.test(error.message || '') ? error.message : '공개 발행판을 검사할 수 없습니다.';
    console.error(message);
    process.exitCode = 1;
  }
}

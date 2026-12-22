import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { aliases, collectEvidence, normalize } from '../src/edition-evidence.js';
import { currentOfficialSource } from '../src/catalog.js';
import { VERIFIED_EDITIONS } from '../src/data/verified.js';
import { measuredAnswers, measuredDigest } from '../src/refresh-edition.js';
import { verifyExcerpt } from './proof.mjs';
import { orderSpotlight, uniqueReasonCards } from './spotlight.mjs';

const root = process.argv[2];
const category = process.argv[3] || 'cafes';
const regional = ['cafes', 'camp'].includes(category);
if (!root || !['cafes', 'dining', 'culture', 'outdoor', 'show', 'camp'].includes(category)) throw new Error('사용법: node scripts/build-edition.mjs <비공개 원본 폴더> [cafes|dining|culture|outdoor|show|camp]');
const folder = category === 'cafes' ? root : path.join(root, category);
const out = new URL('../src/data/published-editions.json', import.meta.url);
const load = async (name, dir = root) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
const [regionsDocument, runsDocument, previous, extensions] = await Promise.all([
  load('regions.json'), load(regional ? 'runs.json' : 'runs-national.json', regional ? root : path.join(root, 'catalog')), readFile(out, 'utf8').then(JSON.parse),
  load('verified-extensions.json')
    .catch((error) => { if (error.code === 'ENOENT') return {}; throw error; }),
]);
const completed = new Set(runsDocument.runs.filter((run) => run.status === 'completed'
  && run.questions_total === run.questions_completed).map((run) => run.week_start));
const locations = new Map(regionsDocument.regions.map((region) => [region.id, region]));
const slugLookup = new Map(regionsDocument.regions.map((region) => [region.slug, region]));

function curate(slug, week, rows, responses, names) {
  const curated = extensions[category + '/' + slug] || (category === 'cafes' ? VERIFIED_EDITIONS[slug] : null);
  if (curated?.week !== week) return { questions: [], places: [] };
  const match = (name, reason, model, ref, excerpt) => {
    if (excerpt) {
      for (const answer of responses.filter((item) => names.get(item.model_id) === model)) {
        const entityId = verifyExcerpt(answer, ref, excerpt);
        if (entityId) return { entityId, modelId: answer.model_id };
      }
      return null;
    }
    if (category !== 'cafes') return null;
    return rows.find((row) => (!ref || row.entityId.startsWith(ref)) && normalize(row.venue) === normalize(name) && row.model === model
      && row.reason === (reason === '오후 4시 브런치' ? '브런치' : reason));
  };
  const questions = curated.questions.filter(({ kind }) => kind !== 'official').flatMap((row) => {
    const { proof, keywords, entityRef, ...summary } = row;
    const matchRecord = match(row.venue, row.reason, row.model, entityRef, proof);
    return matchRecord ? [{ ...summary, entityId: matchRecord.entityId, modelId: matchRecord.modelId }] : [];
  });
  const places = curated.places.flatMap((place) => {
    const { coverageReview, ...summary } = place;
    const hasOfficial = place.facts.some(({ kind }) => kind === 'official');
    const mentions = hasOfficial && place.entityRef ? responses.flatMap((answer) => answer.entities
      .filter((entity) => entity.id.startsWith(place.entityRef)).map((entity) => ({ answer, entity }))) : [];
    const mentioned = new Set(mentions.map(({ entity }) => entity.id));
    const [mentionedId] = mentioned;
    const mentionModels = new Map(mentions.map(({ answer }) => [answer.model_id, names.get(answer.model_id)]));
    const facts = place.facts.flatMap((fact) => {
      const { proof, keywords, ...summary } = fact;
      if (fact.kind === 'official') {
        const source = place.sources?.[fact.sourceIndex];
        if (mentioned.size !== 1 || (fact.entityId && fact.entityId !== mentionedId) || !Number.isInteger(fact.sourceIndex)
          || !currentOfficialSource(source, source?.checkedOn)) return [];
        return [{ ...summary, entityId: mentionedId }];
      }
      const matchRecord = match(place.name, fact.reason, fact.model, place.entityRef, proof);
      return matchRecord ? [{ ...summary, entityId: matchRecord.entityId, modelId: matchRecord.modelId }] : [];
    });
    const verified = place.verified && place.address && facts.length === place.facts.length
      && new Set(facts.map((fact) => fact.entityId)).size === 1;
    const coverage = verified && coverageReview
      ? compareCoverage(responses, rows, facts[0].entityId, coverageReview)
      : null;
    const entitySlugs = verified ? new Set(responses.flatMap((response) => response.entities.filter((entity) => entity.id === facts[0].entityId
      && typeof entity.slug === 'string' && entity.slug.length > 0).map((entity) => entity.slug))) : new Set();
    const entitySlug = entitySlugs.size === 1 ? [...entitySlugs][0] : null;
    return facts.length ? [{ ...summary, verified: Boolean(verified), facts, ...(coverage ? { coverage } : {}),
      ...(hasOfficial && mentionModels.size ? { mentionModels: [...mentionModels].map(([modelId, model]) => ({ model, modelId })) } : {}),
      ...(entitySlug ? { entitySlug } : {}) }] : [];
  });
  const officialCards = curated.questions.filter((card) => card.kind === 'official' && currentOfficialSource(card.source, card.source?.checkedOn));
  const linked = officialCards.filter((card) => places.some((place) => place.verified && place.name === card.venue
    && place.facts.some((fact) => fact.kind === 'official' && fact.entityId === card.entityId
      && normalize(fact.reason) === normalize(card.reason) && place.sources[fact.sourceIndex].url === card.source.url)));
  return { questions: [...questions, ...linked], places };
}

function compareCoverage(responses, rows, entityId, review) {
  const count = responses.filter((response) => response.entities.some((entity) => entity.id === entityId)).length;
  const modelsByReason = Object.keys(review.individualCounts).map((reason) => [
    reason, new Set(rows.filter((item) => item.entityId === entityId && item.reason === reason).map((item) => item.modelId)),
  ]);
  const jointly = responses.filter((response) => modelsByReason.every(([, models]) => models.has(response.model_id))).length;
  if (responses.length !== review.responses || count !== review.mentions || jointly !== review.together
    || modelsByReason.some(([reason, models]) => models.size !== review.individualCounts[reason])) return null;
  return { responses: responses.length, mentions: count, together: jointly, reasons: modelsByReason.map(([reason]) => reason) };
}

const editions = [];
const currentRegions = new Map();
let answerCount = 0;
let entityCount = 0;
const files = (await readdir(folder)).filter((name) => /^[a-z0-9-]+\.json$/u.test(name)
  && (!regional || slugLookup.has(name.slice(0, -5)))).sort();
for (const file of files) {
  const slug = file.slice(0, -5);
  const region = slugLookup.get(slug);
  const data = await load(file, folder);
  if (!data.question.slug || (regional ? data.question.region_id !== region.id : data.question.region_id != null || data.question.slug !== slug)
    || !completed.has(data.week_start)) throw new Error('지역·질문 또는 판본 오류: ' + file);
  const names = new Map(data.models.map(({ model_id, name }) => [model_id, aliases[model_id] || name]));
  const responses = data.responses.filter((row) => row.status === 'ok' && row.week_start === data.week_start && typeof row.response_text === 'string');
  if (responses.length !== data.models.length || new Set(responses.map((r) => r.model_id)).size !== data.models.length) throw new Error('모델 응답 누락: ' + file);
  answerCount += responses.length;
  entityCount += responses.reduce((acc, { entities }) => acc + entities.length, 0);
  const curated = extensions[category + '/' + slug];
  const relevant = !curated || curated.week !== data.week_start ? [] : [...(curated.questions || []),
    ...(curated.places || []).flatMap((place) => place.facts.map((fact) => ({ ...fact, venue: place.name })))];
  const rows = responses.flatMap((response) => collectEvidence(response, names.get(response.model_id), slug, data.week_start, relevant,
    (parts) => 'm-' + createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 18)));
  const { questions: reviewed, places } = curate(slug, data.week_start, rows, responses, names);
  const officialCards = reviewed.filter(({ kind }) => kind === 'official');
  const verifiedCards = uniqueReasonCards(reviewed.filter(({ kind }) => kind !== 'official'));
  const questions = uniqueReasonCards([...verifiedCards, ...rows]);
  const pending = new Map();
  for (const row of rows) {
    const candidate = pending.get(row.entityId) || { id: row.entityId, name: row.venue, facts: [], sources: [], verified: false,
      note: 'AI 답변의 두 설명을 찾았어요. 같은 지점에서 실제로 둘 다 가능한지는 공개 자료에서 확인하지 못했어요.' };
    if (!candidate.facts.some((fact) => fact.reason === row.reason)) candidate.facts.push({ reason: row.reason, model: row.model, modelId: row.modelId, entityId: row.entityId });
    if (!places.some((place) => place.entityRef && row.entityId.startsWith(place.entityRef))) pending.set(row.entityId, candidate);
  }
  if (regional) currentRegions.set(slug, { slug, label: region.name_ko, parent: locations.get(region.parent_id)?.name_ko || '', aliases: region.aliases || [], regionId: region.id });
  editions.push({ slug, category, week: data.week_start, question: data.question.slug, questionText: data.question.text,
    questionId: data.question.id, measuredDigest: await measuredDigest(data), answerDigests: await measuredAnswers(data),
    version: data.methodology_version, status: 'complete', models: [...names.values()],
    questions: [...orderSpotlight(questions, verifiedCards.length).slice(0, 18), ...officialCards],
    places: [...places, ...[...pending.values()].filter((item) => item.facts.length > 1)] });
}
const weeks = new Set(editions.map(({ week }) => week));
const [week] = weeks;
const previousCount = previous.editions.filter((item) => item.category === category && item.week === previous.latestWeek).length;
const minimum = { cafes: 75, camp: 46, dining: 16, culture: 6, outdoor: 13, show: 5 };
if (weeks.size !== 1 || editions.length < Math.max(previousCount, minimum[category])) throw new Error('전체 측정판이 들어오지 않아 기존 판을 유지합니다.');
const latestWeek = week > previous.latestWeek ? week : previous.latestWeek;
const old = previous.editions.filter((item) => (item.category !== category || item.week !== week) && Date.parse(latestWeek) - Date.parse(item.week) <= 35 * 86400000);
const publicRegions = new Map(previous.regions.map((item) => [item.slug, item]));
for (const [slug, item] of currentRegions) publicRegions.set(slug, item);
const temporary = new URL('./.published-editions.tmp', out);
await writeFile(temporary, JSON.stringify({ latestWeek, regions: [...publicRegions.values()], editions: [...old, ...editions] }), 'utf8');
await rename(temporary, out);
console.log(`${week} ${category}: ${editions.length}개 ${regional ? '지역' : '전국 질문'}, ${answerCount}개 답변, ${entityCount}개 추출행`);
for (const slug of Object.keys(VERIFIED_EDITIONS)) {
  const edition = editions.find((item) => item.slug === slug);
  if (edition && category === 'cafes') console.log(slug, edition.questions.slice(0, 4).map(({ id }) => id), edition.places.slice(0, 2).map(({ name, verified, facts }) => [name, verified, facts.map(({ reason }) => reason)]));
}

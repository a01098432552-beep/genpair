import { currentOfficialSource, startingPair } from './catalog.js';
import { aliases, collectEvidence, normalize } from './edition-evidence.js';
import { orderSpotlight, uniqueReasonCards } from '../scripts/spotlight.mjs';

const dayMs = 86_400_000;
const modelName = ({ model_id, name }) => aliases[model_id] || name || model_id;
const cardKey = ({ entityId, modelId, reason }) => [entityId, modelId, normalize(reason)].join('|');

export async function measuredDigest(data) {
  const byModel = (left, right) => (left.model_id || '').localeCompare(right.model_id || '', 'en');
  const raw = JSON.stringify({
    week: data.week_start,
    version: data.methodology_version,
    question: [data.question.id, data.question.slug, data.question.region_id || null, data.question.text],
    models: data.models.toSorted(byModel).map((model) => [model.model_id, model.name]),
    responses: data.responses.toSorted(byModel).map((answer) => [
      answer.model_id, answer.week_start, answer.status, answer.response_text,
      answer.entities.map((item) => [item.id, item.name, item.slug, item.rank]),
      (answer.citations || []).map((item) => typeof item === 'string' ? item : [item?.url, item?.title]),
    ]),
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(digest)].map((octet) => octet.toString(16).padStart(2, '0')).join('');
}

export function completeQuestion(target, data, week) {
  const { question, models, responses } = data || {};
  if (data?.week_start !== week || !question || question.slug !== target.question
    || (question.region_id || null) !== (target.regionId || null)
    || typeof question.id !== 'string' || !question.id || (target.questionId && question.id !== target.questionId)
    || typeof question.text !== 'string' || typeof data.methodology_version !== 'string'
    || !Array.isArray(models) || models.length < 1 || models.length > 16
    || !Array.isArray(responses) || responses.length !== models.length) return false;
  const modelIds = new Set(models.map((model) => model?.model_id));
  return modelIds.size === models.length && !modelIds.has(undefined)
    && responses.every((answer) => answer?.status === 'ok' && answer.week_start === week && modelIds.delete(answer.model_id)
      && typeof answer.response_text === 'string' && answer.response_text.trim().length > 0 && answer.response_text.length <= 24000
      && Array.isArray(answer.entities) && answer.entities.length <= 250
      && answer.entities.every((item) => typeof item?.id === 'string' && typeof item?.name === 'string')
      && (answer.citations == null || Array.isArray(answer.citations)));
}

function measuredMentions(responses, names) {
  const mentions = new Map();
  for (const response of responses) {
    for (const entity of response.entities) {
      const entry = mentions.get(entity.id) || { names: new Set(), slugs: new Set(), models: new Map() };
      entry.names.add(normalize(entity.name));
      if (entity.slug) entry.slugs.add(entity.slug);
      entry.models.set(response.model_id, names.get(response.model_id));
      mentions.set(entity.id, entry);
    }
  }
  return mentions;
}

function currentSource(source, today) {
  return currentOfficialSource(source, today) && Date.parse(today) - Date.parse(source.checkedOn) <= 35 * dayMs;
}

function carriedPlaces(previous, mentions, rows, today) {
  return previous.places.flatMap((place) => {
    if (!place.verified || !place.address || !place.sources.some((source) => currentSource(source, today))
      || (place.endsOn && place.endsOn < today)) return [];
    const ids = new Set(place.facts.map(({ entityId }) => entityId));
    const [id] = ids;
    const mention = mentions.get(id);
    if (ids.size !== 1 || !mention || !place.entityRef || !id.startsWith(place.entityRef)) return [];
    const previousNames = [place.name, ...previous.questions.filter(({ entityId }) => entityId === id).map(({ venue }) => venue)];
    if (!previousNames.some((name) => mention.names.has(normalize(name)))) return [];
    const facts = place.facts.flatMap((fact) => {
      if (fact.kind === 'official') return currentSource(place.sources[fact.sourceIndex], today) ? [{ ...fact }] : [];
      const proof = rows.get(cardKey(fact));
      return proof ? [{ reason: proof.reason, entityId: id, model: proof.model, modelId: proof.modelId, detail: proof.detail }] : [];
    });
    if (new Set(facts.map(({ reason }) => normalize(reason))).size < 2) return [];
    return [{
      ...place,
      coverage: undefined,
      note: 'GenRank의 새 답변에 같은 지점이 나왔어요. 공개 자료의 확인일과 방문 조건을 함께 살펴보세요.',
      entitySlug: mention.slugs.size === 1 ? [...mention.slugs][0] : undefined,
      mentionModels: [...mention.models].map(([modelId, model]) => ({ model, modelId })),
      facts,
    }];
  });
}

function combineCarriedPlaces(editions, mentions, rows, today) {
  const known = new Map();
  for (const edition of editions) {
    for (const place of carriedPlaces(edition, mentions, rows, today)) {
      const id = place.facts[0].entityId;
      const existing = known.get(id);
      if (!existing) {
        known.set(id, { ...place, sources: [...place.sources] });
        continue;
      }
      if (place.name !== existing.name || place.address !== existing.address
        || place.startsOn !== existing.startsOn || place.endsOn !== existing.endsOn) continue;
      const reasonSources = new Set(existing.facts.map((fact) => [
        normalize(fact.reason), fact.kind === 'official' ? existing.sources[fact.sourceIndex].url : fact.modelId,
      ].join('|')));
      for (const fact of place.facts) {
        const source = fact.kind === 'official' && place.sources[fact.sourceIndex];
        const key = [normalize(fact.reason), source ? source.url : fact.modelId].join('|');
        if (reasonSources.has(key)) continue;
        reasonSources.add(key);
        if (source) {
          let sourceIndex = existing.sources.findIndex((item) => item.url === source.url && currentSource(item, today));
          if (sourceIndex < 0) {
            sourceIndex = existing.sources.length;
            existing.sources.push(source);
          }
          existing.facts.push({ ...fact, sourceIndex });
        } else existing.facts.push(fact);
      }
    }
  }
  return [...known.values()];
}

function unconfirmedPlaces(rows, confirmed) {
  const candidates = new Map();
  const confirmedIds = new Set(confirmed.map(({ facts }) => facts[0].entityId));
  for (const { entityId, venue, reason, model, modelId } of rows.values()) {
    if (confirmedIds.has(entityId)) continue;
    const candidate = candidates.get(entityId) || {
      id: entityId, name: venue, facts: [], sources: [], verified: false,
      note: 'AI 답변에서 관련 문구를 찾았어요. 이 장소에서 두 조건이 모두 가능한지는 공개 자료를 더 확인해야 해요.',
    };
    if (!candidate.facts.some((fact) => fact.reason === reason)) candidate.facts.push({ reason, model, modelId, entityId });
    candidates.set(entityId, candidate);
  }
  return [...candidates.values()].filter(({ facts }) => facts.length > 1);
}

export async function buildRefreshedEdition(target, data, previous, week, today, digest, launchEdition) {
  if (!completeQuestion(target, data, week)) return null;
  const measured = digest || await measuredDigest(data);
  const names = new Map(data.models.map((entry) => [entry.model_id, modelName(entry)]));
  const rows = new Map(data.responses.flatMap((response) => collectEvidence(response, names.get(response.model_id), target.slug, week))
    .map((row) => [cardKey(row), row]));
  const history = launchEdition && launchEdition !== previous ? [previous, launchEdition] : [previous];
  const places = combineCarriedPlaces(history, measuredMentions(data.responses, names), rows, today);
  const olderCards = history.flatMap(({ questions }) => questions);
  const previousIds = new Map(olderCards.toReversed().filter(({ kind }) => kind !== 'official').map((row) => [cardKey(row), row.id]));
  const automatic = [...rows.values()].map((row, index) => ({
    ...row, id: previousIds.get(cardKey(row)) || 'live-' + measured.slice(0, 12) + '-' + index,
  }));
  const confirmedIds = new Set(places.map(({ facts }) => facts[0].entityId));
  const reviewedCards = automatic.filter(({ entityId }) => confirmedIds.has(entityId));
  const ordered = uniqueReasonCards([...reviewedCards, ...automatic]);
  const officialCards = uniqueReasonCards(olderCards.filter((card) => card.kind === 'official' && currentSource(card.source, today)
    && places.some((place) => place.name === card.venue && place.facts.some((fact) => fact.kind === 'official'
      && fact.entityId === card.entityId && normalize(fact.reason) === normalize(card.reason)
      && place.sources[fact.sourceIndex].url === card.source.url))));
  const edition = {
    slug: target.slug, category: target.category, week, question: target.question, questionId: data.question.id,
    questionText: data.question.text, version: data.methodology_version, status: 'complete', models: [...names.values()],
    measuredDigest: measured,
    questions: [...orderSpotlight(ordered, reviewedCards.length).slice(0, 18), ...officialCards],
    places: [...places, ...unconfirmedPlaces(rows, places)],
  };
  const preferred = previous.questions.slice(0, 2).map(({ id }) => id);
  const others = startingPair(edition, { today, preferred });
  const initial = startingPair(edition, { allowOther: false, today, preferred: others });
  if (others) {
    const first = others.map((id) => edition.questions.find((card) => card.id === id));
    edition.questions = [...first, ...edition.questions.filter(({ id }) => !others.includes(id))];
  }
  return { ...edition, starterChoices: { initial, others } };
}

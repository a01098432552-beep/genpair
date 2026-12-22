import { currentOfficialSource, placeAtDate, selectableCards, startingPair } from './catalog.js';
import { aliases, collectEvidence, normalize } from './edition-evidence.js';
import { orderSpotlight, uniqueReasonCards } from '../scripts/spotlight.mjs';
import retainedAnswers from './data/measurement-answers.json' with { type: 'json' };

const dayMs = 86_400_000;
const modelName = ({ model_id, name }) => aliases[model_id] || name || model_id;
const cardKey = ({ entityId, modelId, reason }) => [entityId, modelId, normalize(reason)].join('|');
const questionContext = ({ question }) => [question.id, question.slug, question.region_id || null, question.text];
const answerContext = (answer) => [answer.status, answer.response_text,
  answer.entities.map((item) => [item.id, item.name, item.slug, item.rank]),
  (answer.citations || []).map((item) => typeof item === 'string' ? item : [item?.url, item?.title]),
];
const sha256 = async (value) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((octet) => octet.toString(16).padStart(2, '0')).join('');
};

export async function measuredDigest(data, evaluatedWeek = data.week_start) {
  const byModel = (left, right) => (left.model_id || '').localeCompare(right.model_id || '', 'en');
  const raw = JSON.stringify({
    week: evaluatedWeek,
    version: data.methodology_version,
    question: questionContext(data),
    models: data.models.toSorted(byModel).map((model) => [model.model_id, model.name]),
    responses: data.responses.toSorted(byModel).map((answer) => [
      answer.model_id, evaluatedWeek === data.week_start ? answer.week_start : evaluatedWeek, ...answerContext(answer),
    ]),
  });
  return sha256(raw);
}

export async function measuredAnswers(data) {
  const names = new Map(data.models.map(({ model_id, name }) => [model_id, name]));
  const prompt = questionContext(data);
  return Object.fromEntries(await Promise.all(data.responses.map(async (answer) => [answer.model_id,
    await sha256(JSON.stringify([prompt, data.methodology_version, answer.model_id, names.get(answer.model_id), ...answerContext(answer)])),
  ])));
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

function retainedPlaces(places, today) {
  return places.map((entry) => {
    if (entry.coverage) {
      const { coverage, ...positive } = entry;
      entry = positive;
    }
    const place = placeAtDate(entry, today);
    if (place.sources.every((source) => currentSource(source, today))) return entry;
    const indexes = new Map();
    const sources = place.sources.filter((source, index) => {
      if (!currentSource(source, today)) return false;
      indexes.set(index, indexes.size);
      return true;
    });
    const facts = place.facts.flatMap((fact) => {
      if (fact.kind !== 'official') return [fact];
      const sourceIndex = indexes.get(fact.sourceIndex);
      return sourceIndex === undefined ? [] : [{ ...fact, sourceIndex }];
    });
    return { ...place, sources, facts, verified: place.verified && sources.length > 0,
      ...(place.locationVerified ? { locationVerified: sources.length > 0 } : {}),
    };
  });
}

function previousAnswerDigests(edition) {
  return edition.answerDigests || retainedAnswers[edition.measuredDigest] || {};
}

function retainedModelEvidence(history, answerDigests, mentions, today) {
  const cards = [];
  const facts = new Map();
  for (const edition of history) {
    const stored = previousAnswerDigests(edition);
    const sameAnswers = new Set(Object.keys(answerDigests).filter((modelId) => answerDigests[modelId] === stored[modelId]));
    if (!sameAnswers.size) continue;
    const shared = (item) => item.kind !== 'official' && sameAnswers.has(item.modelId)
      && mentions.get(item.entityId)?.models.has(item.modelId);
    for (const entry of edition.places) {
      const place = placeAtDate(entry, today);
      for (const fact of place.facts.filter(shared)) {
        if (!facts.has(cardKey(fact))) facts.set(cardKey(fact), { ...fact, venue: place.name });
      }
    }
    for (const card of selectableCards(edition, today).filter(shared)) {
      cards.push(card);
      if (!facts.has(cardKey(card))) facts.set(cardKey(card), card);
    }
  }
  return { cards: uniqueReasonCards(cards), facts };
}

function carriedPlaces(previous, mentions, rows, today, retainedFacts) {
  return previous.places.flatMap((entry) => {
    const place = placeAtDate(entry, today);
    if (!place.verified || !place.address || (place.endsOn && place.endsOn < today)) return [];
    const sources = [];
    const sourceIndexes = new Map();
    place.sources.forEach((source, index) => {
      if (currentSource(source, today)) {
        sourceIndexes.set(index, sources.length);
        sources.push(source);
      }
    });
    if (!sources.length) return [];
    const ids = new Set(place.facts.map(({ entityId }) => entityId));
    const [id] = ids;
    const mention = mentions.get(id);
    if (ids.size !== 1 || !mention || !place.entityRef || !id.startsWith(place.entityRef)) return [];
    const previousNames = [place.name, ...previous.questions.filter(({ entityId }) => entityId === id).map(({ venue }) => venue)];
    if (!previousNames.some((name) => mention.names.has(normalize(name)))) return [];
    const facts = place.facts.flatMap((fact) => {
      if (fact.kind === 'official') {
        const sourceIndex = sourceIndexes.get(fact.sourceIndex);
        return sourceIndex === undefined ? [] : [{ ...fact, sourceIndex }];
      }
      const proof = retainedFacts.get(cardKey(fact)) || rows.get(cardKey(fact));
      return proof ? [{ reason: proof.reason, entityId: id, model: proof.model, modelId: proof.modelId, detail: proof.detail }] : [];
    });
    if (new Set(facts.map(({ reason }) => normalize(reason))).size < 2) return [];
    return [{
      ...place,
      coverage: undefined,
      note: 'GenRank의 새 답변에 같은 지점이 나왔어요. 공개 자료의 확인일과 방문 조건을 함께 살펴보세요.',
      entitySlug: mention.slugs.size === 1 ? [...mention.slugs][0] : undefined,
      mentionModels: [...mention.models].map(([modelId, model]) => ({ model, modelId })),
      sources,
      facts,
    }];
  });
}

function combineCarriedPlaces(editions, mentions, rows, today, retainedFacts) {
  const known = new Map();
  for (const edition of editions) {
    for (const place of carriedPlaces(edition, mentions, rows, today, retainedFacts)) {
      const id = place.facts[0].entityId;
      const existing = known.get(id);
      if (!existing) {
        known.set(id, { ...place, sources: [...place.sources] });
        continue;
      }
      if (place.name !== existing.name || place.address !== existing.address
        || place.startsOn !== existing.startsOn || place.endsOn !== existing.endsOn) continue;
      if (place.incompatibleReasons?.length) {
        const conflicts = new Map([...(existing.incompatibleReasons || []), ...place.incompatibleReasons]
          .map((pair) => [pair.map(normalize).toSorted().join('|'), pair]));
        existing.incompatibleReasons = [...conflicts.values()];
      }
      existing.conditionCaution ||= place.conditionCaution;
      const reasonSources = new Set(existing.facts.map((fact) => [
        normalize(fact.reason), fact.kind === 'official' ? existing.sources[fact.sourceIndex].url : fact.modelId,
      ].join('|')));
      for (const fact of place.facts) {
        const source = fact.kind === 'official' && place.sources[fact.sourceIndex];
        const key = [normalize(fact.reason), source ? source.url : fact.modelId].join('|');
        if (reasonSources.has(key)) continue;
        reasonSources.add(key);
        if (source) {
          let sourceIndex = existing.sources.findIndex((item) => item.url === source.url && item.checkedOn === source.checkedOn);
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

function carriedLocations(editions, mentions, today) {
  const observed = new Map();
  for (const edition of editions) for (const place of edition.places) {
    if (!(place.locationVerified || place.verified) || !place.address) continue;
    const identities = new Set(place.facts.map(({ entityId }) => entityId));
    if (place.locationVerified) identities.add(place.entityId);
    const [entityId] = identities;
    const mention = mentions.get(entityId);
    if (identities.size !== 1 || !mention || observed.has(entityId)) continue;
    const knownNames = [place.name, ...edition.questions.filter((card) => card.entityId === entityId).map(({ venue }) => venue)];
    if (!knownNames.some((name) => mention.names.has(normalize(name)))) continue;
    const sources = place.sources.filter((source) => currentSource(source, today));
    if (sources.length) observed.set(entityId, { id: place.id, name: place.name, address: place.address, sources,
      locationVerified: true, entityId });
  }
  return observed;
}

function unconfirmedPlaces(rows, confirmed, locations) {
  const candidates = new Map();
  const confirmedIds = new Set(confirmed.map(({ facts }) => facts[0].entityId));
  for (const { entityId, venue, reason, model, modelId } of rows.values()) {
    if (confirmedIds.has(entityId)) continue;
    const candidate = candidates.get(entityId) || {
      id: entityId, name: venue, facts: [], sources: [], verified: false,
      ...locations.get(entityId),
      note: 'AI 답변에서 관련 문구를 찾았어요. 이 장소에서 두 조건이 모두 가능한지는 공개 자료를 더 확인해야 해요.',
    };
    if (!candidate.facts.some((fact) => fact.reason === reason)) candidate.facts.push({ reason, model, modelId, entityId });
    candidates.set(entityId, candidate);
  }
  return [...candidates.values()].filter(({ facts, locationVerified }) => locationVerified || facts.length > 1);
}

export async function buildRefreshedEdition(target, data, previous, week, today, digest, launchEdition) {
  if (!completeQuestion(target, data, week)) return null;
  const measured = digest || await measuredDigest(data);
  if (previous.measuredDigest && previous.week < week && await measuredDigest(data, previous.week) === previous.measuredDigest) {
    const priorDigests = previousAnswerDigests(previous);
    const answerDigests = Object.keys(priorDigests).length ? priorDigests : await measuredAnswers(data);
    return { ...previous, week, measuredDigest: measured, answerDigests, places: retainedPlaces(previous.places, today),
      questions: previous.questions.filter((card) => card.kind !== 'official' || currentSource(card.source, today)),
    };
  }
  const names = new Map(data.models.map((entry) => [entry.model_id, modelName(entry)]));
  const rows = new Map(data.responses.flatMap((response) => collectEvidence(response, names.get(response.model_id), target.slug, week))
    .map((row) => [cardKey(row), row]));
  const history = launchEdition && launchEdition !== previous ? [previous, launchEdition] : [previous];
  const mentions = measuredMentions(data.responses, names);
  const answerDigests = await measuredAnswers(data);
  const retained = retainedModelEvidence(history, answerDigests, mentions, today);
  const places = combineCarriedPlaces(history, mentions, rows, today, retained.facts);
  const locations = carriedLocations(history, mentions, today);
  const olderCards = history.flatMap(({ questions }) => questions);
  const previousIds = new Map(olderCards.toReversed().filter(({ kind }) => kind !== 'official').map((row) => [cardKey(row), row.id]));
  const automatic = [...rows.values()].map((row, index) => ({
    ...row, id: previousIds.get(cardKey(row)) || 'live-' + measured.slice(0, 12) + '-' + index,
  }));
  const confirmedIds = new Set(places.map(({ facts }) => facts[0].entityId));
  const reviewedCards = automatic.filter(({ entityId }) => confirmedIds.has(entityId));
  const ordered = uniqueReasonCards([...retained.cards, ...reviewedCards, ...automatic]);
  const retainedIds = new Set(retained.cards.map(({ id }) => id));
  let remaining = Math.max(0, 18 - retainedIds.size);
  const nextCards = orderSpotlight(ordered, Math.max(retained.cards.length, reviewedCards.length)).filter(({ id }) => {
    if (retainedIds.has(id)) return true;
    if (remaining === 0) return false;
    remaining--;
    return true;
  });
  const officialCards = uniqueReasonCards(olderCards.filter((card) => card.kind === 'official' && currentSource(card.source, today)
    && places.some((place) => place.name === card.venue && place.facts.some((fact) => fact.kind === 'official'
      && fact.entityId === card.entityId && normalize(fact.reason) === normalize(card.reason)
      && place.sources[fact.sourceIndex].url === card.source.url))));
  const edition = {
    slug: target.slug, category: target.category, week, question: target.question, questionId: data.question.id,
    questionText: data.question.text, version: data.methodology_version, status: 'complete', models: [...names.values()],
    measuredDigest: measured, answerDigests,
    questions: [...nextCards, ...officialCards],
    places: [...places, ...unconfirmedPlaces(new Map([...rows, ...retained.facts]), places, locations)],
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

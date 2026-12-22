import { restrictEdition } from './areas.js';
import { categories, compareChoices, selectableCards, todayKorea } from './catalog.js';
import { normalize } from './edition-evidence.js';
import { hasPendingEditionRefresh, legacyRoomEdition, liveEdition } from './edition-store.js';

export function comparisonRecord(edition, choices) {
  if (!edition.questionId || !edition.contentVersion) return null;
  const groups = choices.map((choice) => {
    const selection = choice.ids.map((id) => edition.questions.find((card) => card.id === id));
    if (selection.some((card) => !card)) return null;
    const fixed = choice.fixedVenue && selection.find(({ venue }) => venue === choice.fixedVenue);
    return { allowOther: choice.allowOther,
      cards: selection.map(({ entityId, reason }) => ({ entityId, reason })),
      ...(fixed ? { fixedEntityId: fixed.entityId } : {}),
    };
  });
  if (groups.some((group) => !group)) return null;
  const cards = groups.flatMap((group) => group.cards);
  if (cards.length !== 2 || cards.some((card) => !card.entityId)
    || normalize(cards[0].reason) === normalize(cards[1].reason)) return null;
  return { questionId: edition.questionId, category: edition.category, region: edition.slug, area: edition.area?.id || null,
    questionLabel: edition.questionText || edition.region?.label, areaLabel: edition.area?.label || edition.region?.label,
    week: edition.week, revision: edition.revision, contentVersion: edition.contentVersion, choices: groups };
}

const shortId = (value) => typeof value === 'string' && /^[a-z0-9-]{1,120}$/iu.test(value);
const shortText = (value) => typeof value === 'string' && value.trim().length && value.length <= 120;

function validRecord(saved) {
  const { category, region, area, questionId, week, revision, contentVersion, choices } = saved || {};
  return typeof category === 'string' && Object.hasOwn(categories, category) && shortId(region) && shortId(questionId)
    && (area == null || shortText(area)) && typeof week === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(week)
    && typeof revision === 'string' && (revision === 'bundled' || /^[a-f0-9]{24}$/u.test(revision)) && shortId(contentVersion)
    && Array.isArray(choices) && (choices.length === 1 || choices.length === 2)
    && choices.every((choice) => typeof choice?.allowOther === 'boolean' && Array.isArray(choice.cards)
      && choice.cards.length === 3 - choices.length && choice.cards.every((card) => shortId(card?.entityId) && shortText(card.reason))
      && (choice.fixedEntityId == null || choice.cards.some((card) => card.entityId === choice.fixedEntityId)));
}

function resolveChoices(edition, record, today) {
  const available = selectableCards(edition, today);
  const groups = record.choices.map(({ allowOther, cards, fixedEntityId }) => {
    const matching = cards.map(({ entityId, reason }) => available.find((card) =>
      card.entityId === entityId && normalize(card.reason) === normalize(reason)));
    if (matching.some((card) => !card)) return null;
    return { ids: matching.map(({ id }) => id), allowOther,
      ...(fixedEntityId ? { fixedVenue: matching.find(({ entityId }) => entityId === fixedEntityId).venue } : {}),
    };
  });
  return groups.every(Boolean) ? groups : null;
}

function candidates(edition, choices, today) {
  return new Map((compareChoices(edition, choices, today, { listPlaces: true }).candidates || []).map(({ place, availability, evidence }) => {
    const entityId = evidence[0]?.entityId || place.id;
    return [entityId, { name: place.name, placeId: place.id, address: place.address, availability: availability.state }];
  }));
}

function editionContent(edition) {
  const byId = (left, right) => left.id.localeCompare(right.id, 'en');
  return JSON.stringify({ question: edition.questionText, version: edition.version, models: edition.models.toSorted(),
    questions: edition.questions.toSorted(byId), places: edition.places.toSorted(byId),
  }, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value);
}

export async function compareWeeks(db, saved, today = todayKorea()) {
  if (!validRecord(saved)) return null;
  const { category, region, area, questionId, week, revision, contentVersion } = saved;
  const current = restrictEdition(await liveEdition(db, category, region), area);
  if (!current || current.questionId !== questionId || current.week < week) return { status: 'insufficient', oldWeek: week };
  const dates = { oldWeek: week, newWeek: current.week, sourceUrl: current.sourceUrl };
  if (current.priorWeek && current.week === week) {
    const pending = await hasPendingEditionRefresh(db, category, region, current.currentWeek);
    return pending ? { status: 'updating', ...dates } : { status: 'unavailable-week', ...dates, expectedWeek: current.currentWeek };
  }
  if (current.week === week && current.contentVersion === contentVersion) return { status: 'not-published', ...dates };
  const legacy = contentVersion === 'legacy-3097e73' && revision === 'bundled';
  const stored = legacy ? legacyRoomEdition(category, region, week) : await liveEdition(db, category, region, { week, revision });
  const previous = restrictEdition(stored, area);
  if (!previous || previous.contentVersion !== contentVersion || previous.questionId !== questionId) {
    return { status: 'insufficient', ...dates };
  }
  if (current.week === week && editionContent(current) === editionContent(previous)) return { status: 'not-published', ...dates };
  const beforeChoices = resolveChoices(previous, saved, today);
  const afterChoices = resolveChoices(current, saved, today);
  if (!beforeChoices || !afterChoices) return { status: 'insufficient', ...dates };

  const older = candidates(previous, beforeChoices, today);
  const newer = candidates(current, afterChoices, today);
  const added = [...newer].filter(([id]) => !older.has(id)).map(([, place]) => place);
  const removed = [...older].filter(([id]) => !newer.has(id)).map(([, place]) => place);
  const retained = [...newer].filter(([id]) => older.has(id)).map(([, place]) => place);
  const scheduleChanged = [...newer].filter(([id, place]) => older.has(id) && older.get(id).availability !== place.availability)
    .map(([, place]) => place);
  return { status: week === current.week ? 'same-week-update' : added.length || removed.length || scheduleChanged.length ? 'changed' : 'unchanged',
    ...dates, methodologyChanged: previous.version !== current.version, added, removed, retained, scheduleChanged };
}

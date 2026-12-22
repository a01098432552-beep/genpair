import { WEEK } from './data/verified.js';
import initialData from './data/published-editions.json' with { type: 'json' };
import { siteUnderReview } from './data/venue-reviews.js';

const fallbackRegions = [
  { slug: 'gg-gimpo', label: '김포시', parent: '경기도' },
  { slug: 'gg-yongin', label: '용인시', parent: '경기도' },
  { slug: 'cheonan', label: '천안시', parent: '충청남도' },
];

export const categories = {
  cafes: '카페', dining: '맛집', culture: '전시·문화', outdoor: '나들이', show: '공연', camp: '캠핑',
};
const regionalCategories = new Set(['cafes', 'camp']);
export const regionalCategory = (category) => regionalCategories.has(category);

export function catalog(source = initialData) {
  const regions = source.regions.length ? source.regions : fallbackRegions;
  return [...regions].filter((row) => !source.editions.length || source.editions.some((item) => item.slug === row.slug && item.category === 'cafes'))
    .sort((a, b) => a.label.localeCompare(b.label, 'ko'));
}

export const topicUrl = (category, slug) => category === 'cafes' ? `/regions/${slug}` : `/topics/${category}/${slug}`;
export const questionUrl = (slug) => 'https://www.genrank.com/ko-kr/q/' + encodeURIComponent(slug);
export const placeUrl = (category, slug, id) => `/places/${category}/${slug}/${id}`;
export const regionLabel = (region) => [region.parent, region.label].filter(Boolean).join(' ');
const bundledTopics = new Map();
let bundledPlaces;

export function placePages(source = initialData) {
  if (source === initialData && bundledPlaces) return bundledPlaces;
  const pages = new Map();
  for (const row of source.editions.toSorted((a, b) => b.week.localeCompare(a.week))) {
    for (const place of row.places) {
      if (!place.verified || !place.address || !place.sources.length || !/^[a-z0-9-]+$/u.test(place.id)) continue;
      const url = placeUrl(row.category, row.slug, place.id);
      if (!pages.has(url)) pages.set(url, { url, slug: row.slug, category: row.category, id: place.id, week: row.week });
    }
  }
  if (source === initialData) bundledPlaces = pages;
  return pages;
}

export function topicList(category, source = initialData) {
  if (source === initialData && bundledTopics.has(category)) return bundledTopics.get(category);
  const editions = source.editions.filter((item) => item.category === category).toSorted((a, b) => b.week.localeCompare(a.week));
  const list = [...new Map(editions.toReversed().map((item) => [item.slug, item])).values()];
  if (source === initialData && Object.hasOwn(categories, category)) bundledTopics.set(category, list);
  return list;
}

export function getEdition(slug, requestedWeek, source = initialData, category = 'cafes') {
  const region = source.regions.find((item) => item.slug === slug) || fallbackRegions.find((item) => item.slug === slug);
  const measured = requestedWeek
    ? source.editions.find((item) => item.category === category && item.slug === slug && item.week === requestedWeek)
    : topicList(category, source).find((item) => item.slug === slug);
  if (!measured && (!region || requestedWeek || category !== 'cafes')) return null;
  const question = measured?.question || 'places-cafes--' + slug;
  return {
    region: region || { label: measured?.questionText || categories[category], slug, parent: '' },
    slug,
    category,
    question,
    ...(measured?.questionId ? { questionId: measured.questionId } : {}),
    questionText: measured?.questionText || '',
    week: measured?.week || source.latestWeek || WEEK,
    version: measured?.version || '',
    sourceUrl: questionUrl(question),
    ...(measured?.measuredDigest ? { measuredDigest: measured.measuredDigest } : {}),
    status: measured?.status || 'waiting',
    models: measured?.models || [],
    questions: measured?.questions || [],
    places: measured?.places || [],
    starterChoice: measured?.starterChoice || null,
    starterChoices: measured?.starterChoices || null,
  };
}

const phrase = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const siteName = (value) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
const targetId = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;
const calendarDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function publicEvidenceSource(source) {
  if (!targetId(source?.title || source?.label) || !URL.canParse(source?.url)) return false;
  const url = new URL(source.url);
  return url.protocol === 'https:' && !url.username && !url.password;
}

export function currentOfficialSource(source, today = todayKorea()) {
  return publicEvidenceSource(source) && calendarDate(source.checkedOn) && source.checkedOn <= today
    && (source.expiresOn == null || (calendarDate(source.expiresOn) && today <= source.expiresOn));
}

export function validOfficialFact(edition, place, fact, today) {
  if (fact.kind !== 'official' || !targetId(fact.detail) || !Number.isInteger(fact.sourceIndex) || fact.sourceIndex < 0
    || !currentOfficialSource(place.sources?.[fact.sourceIndex], today)) return false;
  const id = targetId(fact.entityId);
  if (!id || !targetId(place.entityRef) || !id.startsWith(place.entityRef)
    || !Array.isArray(place.mentionModels) || !place.mentionModels.length) return false;
  const observed = [...edition.questions, ...edition.places.flatMap((entry) => entry?.facts || [])]
    .filter((entry) => entry && entry.kind !== 'official' && targetId(entry.modelId));
  return place.mentionModels.every((entry) => entry && edition.models?.includes(entry.model) && targetId(entry.modelId)
    && observed.every((known) => known.model !== entry.model || known.modelId === entry.modelId));
}

export function validOfficialCard(edition, card, today) {
  if (card.kind !== 'official' || !targetId(card.reason) || !currentOfficialSource(card.source, today)) return false;
  return edition.places.some((place) => place?.verified && place.name === card.venue && place.facts?.some((fact) =>
    fact && fact.entityId === card.entityId && targetId(fact.reason) && phrase(fact.reason) === phrase(card.reason) && validOfficialFact(edition, place, fact, today)
    && place.sources[fact.sourceIndex].url === card.source.url));
}

function currentPlaceCard(edition, card, today = todayKorea()) {
  const site = edition.places.find((place) => place.verificationExpiresOn
    && place.facts.some((fact) => fact.entityId === card.entityId));
  return !site || visitStatus(site, edition.category, today).state !== 'outside-period';
}

function candidateEvidence(edition, place, facts, today) {
  const ai = new Map();
  const official = new Map();
  for (const fact of facts) {
    if (!fact.kind || fact.kind === 'ai') ai.set(fact.modelId || fact.model || '', fact);
    else if (validOfficialFact(edition, place, fact, today)) official.set(place.sources[fact.sourceIndex].url, fact);
  }
  return [...ai.values(), ...official.values()];
}

export function selectableCards(edition, today) {
  const key = (card) => [targetId(card.entityId) || siteName(card.venue), phrase(card.reason)].join('|');
  const listed = new Set(edition.questions.filter(({ kind }) => kind !== 'official').map(key));
  return edition.questions.filter((card) => {
    if (!currentPlaceCard(edition, card, today)) return false;
    if (card.kind !== 'official') return true;
    const identity = key(card);
    if (listed.has(identity) || !validOfficialCard(edition, card, today)) return false;
    listed.add(identity);
    return true;
  });
}

export function validChoice(edition, body, count, today) {
  if (!Array.isArray(body?.ids) || body.ids.length !== count) return false;
  if (new Set(body.ids).size !== count || !body.ids.every((id) => edition.questions.some((item) =>
    item.id === id && currentPlaceCard(edition, item, today) && (item.kind !== 'official' || selectableCards(edition, today).includes(item))))) return false;
  if (typeof body.allowOther !== 'boolean') return false;
  return body.fixedVenue == null
    || body.ids.some((id) => edition.questions.find((item) => item.id === id)?.venue === body.fixedVenue);
}

export const todayKorea = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

export function placeAtDate(place, today = todayKorea()) {
  if (!place.evidenceUpdate) return place;
  const { evidenceUpdate, ...original } = place;
  if (today < evidenceUpdate.checkedOn) return original;
  const offset = original.sources.length;
  return { ...original,
    sources: [...original.sources, ...evidenceUpdate.sources],
    facts: [...original.facts, ...evidenceUpdate.facts.map((fact) => ({ ...fact, sourceIndex: offset + fact.sourceIndex }))],
    ...(evidenceUpdate.incompatibleReasons?.length ? {
      incompatibleReasons: [...(original.incompatibleReasons || []), ...evidenceUpdate.incompatibleReasons],
      conditionCaution: evidenceUpdate.caution,
    } : {}),
  };
}

function incompatibleReasons(place, reasons) {
  return place.incompatibleReasons?.some((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((reason) => typeof reason === 'string')) return false;
    const unavailable = pair.map(phrase);
    return reasons.every((reason) => unavailable.includes(reason));
  });
}

export function visitStatus(place, category, today = todayKorea()) {
  for (const { entityId } of place.facts || []) {
    const review = siteUnderReview(entityId, today);
    if (review) return { state: 'venue-review', label: '영업 정보 확인 중', detail: review.detail };
  }
  if (place.startsOn && today < place.startsOn) return {
    state: 'outside-period', timing: 'upcoming', label: '공개 일정 시작 전',
    detail: `공개된 시작일은 ${place.startsOn}이에요. 방문일 운영은 공식 안내에서 확인해 주세요.`,
  };
  if (place.endsOn && today > place.endsOn) return {
    state: 'outside-period', timing: 'ended', label: '공개 일정 종료',
    detail: `공개된 일정이 ${place.endsOn}에 끝났어요. 새 일정은 공식 안내에서 확인해 주세요.`,
  };
  if (place.verificationExpiresOn && today > place.verificationExpiresOn) return {
    state: 'outside-period', timing: 'ended', label: '근거 확인 기한 경과',
    detail: '이번 시즌의 공개 근거를 다시 확인해 주세요.',
  };
  if (['show', 'culture'].includes(category) && !(place.startsOn && place.endsOn) && !place.openRun) {
    return { state: 'unknown-period', detail: '운영 날짜를 확인하지 못했어요. 공식 안내에서 최신 일정을 확인해 주세요.' };
  }
  const date = new Date(today + 'T00:00:00Z');
  const weekday = date.getUTCDay();
  const nth = Math.ceil(date.getUTCDate() / 7);
  if (place.closedWeekdays?.includes(weekday)
    || place.closedNthWeekdays?.some((entry) => entry.weekday === weekday && entry.nth === nth)) {
    return { state: 'regular-closure', detail: place.closureNote || '공식 안내상 오늘은 정기 휴관·휴장일이에요. 최신 공지도 확인해 주세요.' };
  }
  return { state: 'check-day', detail: '방문일의 운영, 좌석과 현장 사정은 공식 안내에서 확인해 주세요.' };
}

export function availablePlaceReasons(edition, place, today) {
  if (!place.verified || visitStatus(place, edition.category, today).state !== 'check-day') return [];
  const groups = new Map();
  for (const fact of place.facts) {
    const reason = phrase(fact.reason);
    const related = groups.get(reason) || [];
    related.push(fact);
    groups.set(reason, related);
  }
  return [...groups].filter(([, facts]) => candidateEvidence(edition, place, facts, today).length).map(([reason]) => reason);
}

export function hasCompatibleReasons(place, reasons) {
  for (let left = 0; left < reasons.length - 1; left++) {
    for (let right = left + 1; right < reasons.length; right++) {
      if (!incompatibleReasons(place, [reasons[left], reasons[right]])) return true;
    }
  }
  return false;
}

export function compareChoices(edition, choices, today = todayKorea(), { onlyPlaceId, listPlaces = false } = {}) {
  const grouped = choices.map(({ ids }) => ids.map((id) => edition.questions.find((row) => row.id === id)));
  const selected = grouped.flat();
  if (selected.length !== 2 || selected.some((item) => !item || !currentPlaceCard(edition, item, today)
    || (item.kind === 'official' && !validOfficialCard(edition, item, today)))) return { state: 'invalid' };
  const reasons = selected.map(({ reason }) => phrase(reason));
  if (reasons[0] === reasons[1]) return { state: 'duplicate', selected };
  const allowOther = choices.every((choice) => choice.allowOther);
  const cardSites = new Map(selected.map((card) => [card, { name: siteName(card.venue), id: targetId(card.entityId) }]));
  const places = edition.places.map((entry) => {
    const place = placeAtDate(entry, today);
    const ids = new Set(place.facts.map((fact) => targetId(fact.entityId)).filter(Boolean));
    return { place, site: { name: siteName(place.name), id: ids.size === 1 ? [...ids][0] : null, conflicting: ids.size > 1 } };
  });
  const idsByName = new Map();
  for (const { name, id } of [...cardSites.values(), ...places.map(({ site }) => site)]) {
    if (!id) continue;
    if (!idsByName.has(name)) idsByName.set(name, new Set());
    idsByName.get(name).add(id);
  }
  const sameSite = (site, card) => !site.conflicting && (site.id && card.id
    ? site.id === card.id : site.name === card.name && (idsByName.get(site.name)?.size || 0) < 2);
  const fixed = choices.flatMap(({ fixedVenue }, index) => {
    if (!fixedVenue) return [];
    const sites = grouped[index].filter(({ venue }) => venue === fixedVenue).map((card) => cardSites.get(card));
    return [new Set(sites.map(({ id }) => id).filter(Boolean)).size > 1 ? [] : sites];
  });
  const initialCards = [...cardSites.values()];
  const ordered = places.map((entry) => ({ ...entry, initial: initialCards.some((card) => sameSite(entry.site, card)) }))
    .sort((a, b) => Number(b.initial) - Number(a.initial));
  let pending = null;
  let pendingAvailability = null;
  let pendingConflict = false;
  let regularClosure = null;
  const candidates = [];
  for (const { place, site, initial } of ordered) {
    if (onlyPlaceId && place.id !== onlyPlaceId) continue;
    if (fixed.some((group) => !group.some((card) => sameSite(site, card))) || (!allowOther && !initial)) continue;
    const matching = reasons.map((reason) => place.facts.filter((fact) => reason === phrase(fact.reason)));
    if (matching.some((facts) => !facts.length)) continue;
    const availability = visitStatus(place, edition.category, today);
    const incompatible = incompatibleReasons(place, reasons);
    if (place.verified && !site.conflicting && place.address && place.sources?.length
      && !incompatible && !['outside-period', 'unknown-period', 'venue-review'].includes(availability.state)) {
      const evidenceGroups = matching.map((facts) => candidateEvidence(edition, place, facts, today));
      if (evidenceGroups.every((facts) => facts.length)) {
        const verified = { state: 'verified', place, selected, evidence: evidenceGroups.map(([fact]) => fact),
          evidenceGroups, availability, isNew: !initial };
        if (listPlaces) { candidates.push(verified); continue; }
        if (availability.state !== 'regular-closure') return verified;
        regularClosure ??= verified;
        continue;
      }
    }
    if (!pending) {
      pending = place;
      pendingAvailability = place.verified && !site.conflicting ? availability : null;
      pendingConflict = Boolean(incompatible);
    }
  }
  if (listPlaces) return { candidates };
  return regularClosure || {
    state: 'unverified', place: pending, selected, availability: pendingAvailability,
    incompatible: pendingConflict, canExpand: !allowOther && !fixed.length,
  };
}

export function startingPair(edition, { allowOther = true, today = todayKorea(), preferred } = {}) {
  const places = edition.places.filter((place) => place.verified && place.address && place.sources?.length
    && visitStatus(place, edition.category, today).state === 'check-day').map((place) => placeAtDate(place, today));
  if (!places.length) return null;
  const cards = selectableCards(edition, today);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const seen = new Set();
  const tryPair = (pair) => {
    if (pair?.length !== 2 || !pair.every((id) => byId.has(id)) || pair[0] === pair[1]) return false;
    const key = pair.toSorted().join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    const result = compareChoices(edition, [{ ids: pair, allowOther }], today);
    return result.state === 'verified' && result.availability.state === 'check-day';
  };
  const stored = edition.starterChoices?.[allowOther ? 'others' : 'initial'];
  for (const pair of [preferred, stored, allowOther ? edition.starterChoice : null, cards.slice(0, 2).map(({ id }) => id)]) {
    if (tryPair(pair)) return pair;
  }
  const groups = new Map();
  for (const card of cards) {
    const reason = phrase(card.reason);
    const matching = groups.get(reason) || [];
    matching.push(card);
    groups.set(reason, matching);
  }
  for (const place of places) {
    const available = [...new Set(place.facts.filter((fact) => !fact.kind || fact.kind === 'ai'
      || validOfficialFact(edition, place, fact, today)).map(({ reason }) => phrase(reason)))].filter((reason) => groups.has(reason));
    const entityId = targetId(place.facts[0]?.entityId);
    const atPlace = (card) => entityId && targetId(card.entityId) ? entityId === targetId(card.entityId)
      : siteName(place.name) === siteName(card.venue);
    for (let left = 0; left < available.length - 1; left++) {
      for (let right = left + 1; right < available.length; right++) {
        const reasons = [available[left], available[right]];
        if (incompatibleReasons(place, reasons)) continue;
        const [first, second] = reasons.map((reason) => groups.get(reason));
        const examples = allowOther ? [[first[0], second[0]], [first.find(atPlace), second.find(atPlace)]]
          : [[first.find(atPlace), second[0]], [first[0], second.find(atPlace)]];
        for (const pair of examples) {
          if (pair.every(Boolean) && tryPair(pair.map(({ id }) => id))) return pair.map(({ id }) => id);
          if (seen.size >= 12) return null;
        }
      }
    }
  }
  return null;
}

export function roomSpotlight(edition, today = todayKorea()) {
  const cards = selectableCards(edition, today);
  const results = new Map();
  function fits(a, b) {
    const key = [a.id, b.id].sort().join('|');
    if (!results.has(key)) {
      const result = compareChoices(edition, [{ ids: [a.id], allowOther: false }, { ids: [b.id], allowOther: false }], today);
      results.set(key, result.state === 'verified' && result.availability.state === 'check-day');
    }
    return results.get(key);
  }
  const first = cards.slice(0, 2);
  const initial = first.length === 2 && fits(...first) ? first
    : startingPair(edition, { allowOther: false, today })?.map((id) => cards.find((card) => card.id === id));
  if (!initial) return [];
  const selected = [...initial];
  const reasons = new Set(selected.map((card) => phrase(card.reason)));
  const sites = new Set(selected.map((card) => targetId(card.entityId) || siteName(card.venue)));
  while (selected.length < 4) {
    const best = cards.filter((card) => !reasons.has(phrase(card.reason))).map((card) => ({
      card, matches: selected.filter((current) => fits(current, card)).length,
      newSite: !sites.has(targetId(card.entityId) || siteName(card.venue)),
    })).filter(({ matches }) => matches > 0).sort((a, b) => b.matches - a.matches || Number(b.newSite) - Number(a.newSite))[0];
    if (!best) break;
    selected.push(best.card);
    reasons.add(phrase(best.card.reason));
    sites.add(targetId(best.card.entityId) || siteName(best.card.venue));
  }
  return selected.map(({ id }) => id);
}

function matchingCards(edition, originalId, otherId, today, compare, limit = 4) {
  const original = edition.questions.find(({ id }) => id === originalId);
  const other = edition.questions.find(({ id }) => id === otherId);
  if (!original || !other) return [];
  const otherReason = phrase(other.reason);
  const supported = new Set();
  for (const entry of edition.places) {
    const place = placeAtDate(entry, today);
    if (place.verified && place.facts.some((fact) => phrase(fact.reason) === otherReason)
      && visitStatus(place, edition.category, today).state === 'check-day') {
      for (const fact of place.facts) supported.add(phrase(fact.reason));
    }
  }
  if (!supported.size) return [];
  const matches = [];
  const reasons = new Set([phrase(original.reason)]);
  for (const { id, reason, venue } of selectableCards(edition, today)) {
    const normalized = phrase(reason);
    if (reasons.has(normalized) || !supported.has(normalized)) continue;
    const result = compare(id);
    if (result?.state !== 'verified' || result.availability.state !== 'check-day') continue;
    reasons.add(normalized);
    matches.push({ id, reason, venue, place: { id: result.place.id, name: result.place.name } });
    if (matches.length >= limit) break;
  }
  return matches;
}

export function verifiedPartners(edition, firstChoice, today = todayKorea(), { limit = 4 } = {}) {
  const [first] = firstChoice.ids;
  return matchingCards(edition, first, first, today, (id) => compareChoices(edition, [{ ...firstChoice, ids: [first, id] }], today), limit);
}

export function verifiedReplacements(edition, ownChoice, otherChoice, today = todayKorea()) {
  return matchingCards(edition, ownChoice.ids[0], otherChoice.ids[0], today, (id) => {
    const candidate = { ...ownChoice, ids: [id] };
    return validChoice(edition, candidate, 1, today) ? compareChoices(edition, [candidate, otherChoice], today) : null;
  });
}

export function mapsUrl(place) {
  return 'https://map.naver.com/p/search/' + encodeURIComponent([place.address, place.name].filter(Boolean).join(' '));
}

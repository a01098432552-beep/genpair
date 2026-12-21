import { WEEK } from './data/verified.js';
import initialData from './data/published-editions.json' with { type: 'json' };

const fallbackRegions = [
  { slug: 'gg-gimpo', label: '김포시', parent: '경기도' },
  { slug: 'gg-yongin', label: '용인시', parent: '경기도' },
  { slug: 'cheonan', label: '천안시', parent: '충청남도' },
];

export const categories = {
  cafes: '카페', dining: '맛집', culture: '전시·문화', outdoor: '나들이', show: '공연', camp: '캠핑',
};

export function catalog(source = initialData) {
  const regions = source.regions.length ? source.regions : fallbackRegions;
  return [...regions].filter((row) => !source.editions.length || source.editions.some((item) => item.slug === row.slug && item.category === 'cafes'))
    .sort((a, b) => a.label.localeCompare(b.label, 'ko'));
}

export const topicUrl = (category, slug) => category === 'cafes' ? `/regions/${slug}` : `/topics/${category}/${slug}`;
export const questionUrl = (slug) => 'https://www.genrank.com/ko-kr/q/' + encodeURIComponent(slug);
export const placeUrl = (category, slug, id) => `/places/${category}/${slug}/${id}`;
export const regionLabel = (region) => [region.parent, region.label].filter(Boolean).join(' ');

export function placePages(source = initialData) {
  const pages = new Map();
  for (const row of source.editions.toSorted((a, b) => b.week.localeCompare(a.week))) {
    for (const place of row.places) {
      if (!place.verified || !place.address || !place.sources.length || !/^[a-z0-9-]+$/u.test(place.id)) continue;
      const url = placeUrl(row.category, row.slug, place.id);
      if (!pages.has(url)) pages.set(url, { url, slug: row.slug, category: row.category, id: place.id, week: row.week });
    }
  }
  return pages;
}

export function topicList(category, source = initialData) {
  const editions = source.editions.filter((item) => item.category === category).toSorted((a, b) => b.week.localeCompare(a.week));
  return [...new Map(editions.toReversed().map((item) => [item.slug, item])).values()];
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
    questionText: measured?.questionText || '',
    week: measured?.week || source.latestWeek || WEEK,
    version: measured?.version || '',
    sourceUrl: questionUrl(question),
    status: measured?.status || 'waiting',
    models: measured?.models || [],
    questions: measured?.questions || [],
    places: measured?.places || [],
  };
}

const phrase = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const siteName = (value) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
const targetId = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;

export function validChoice(edition, body, count) {
  if (!Array.isArray(body?.ids) || body.ids.length !== count) return false;
  if (new Set(body.ids).size !== count || !body.ids.every((id) => edition.questions.some((item) => item.id === id))) return false;
  if (typeof body.allowOther !== 'boolean') return false;
  return body.fixedVenue == null
    || body.ids.some((id) => edition.questions.find((item) => item.id === id)?.venue === body.fixedVenue);
}

const todayKorea = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

export function visitStatus(place, category, today = todayKorea()) {
  if (place.startsOn && today < place.startsOn) return {
    state: 'outside-period', timing: 'upcoming', label: '공개 일정 시작 전',
    detail: `공개된 시작일은 ${place.startsOn}이에요. 방문일 운영은 공식 안내에서 확인해 주세요.`,
  };
  if (place.endsOn && today > place.endsOn) return {
    state: 'outside-period', timing: 'ended', label: '공개 일정 종료',
    detail: `공개된 일정이 ${place.endsOn}에 끝났어요. 새 일정은 공식 안내에서 확인해 주세요.`,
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

export function compareChoices(edition, choices, today = todayKorea()) {
  const grouped = choices.map(({ ids }) => ids.map((id) => edition.questions.find((row) => row.id === id)));
  const selected = grouped.flat();
  if (selected.length !== 2 || selected.some((item) => !item)) return { state: 'invalid' };
  if (phrase(selected[0].reason) === phrase(selected[1].reason)) return { state: 'duplicate', selected };
  const allowOther = choices.every((choice) => choice.allowOther);
  const cardSites = new Map(selected.map((card) => [card, { name: siteName(card.venue), id: targetId(card.entityId) }]));
  const places = edition.places.map((place) => {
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
  for (const { place, site, initial } of ordered) {
    if (fixed.some((group) => !group.some((card) => sameSite(site, card))) || (!allowOther && !initial)) continue;
    if (!selected.every(({ reason }) => place.facts.some((fact) => phrase(reason) === phrase(fact.reason)))) continue;
    const availability = visitStatus(place, edition.category, today);
    if (place.verified && !site.conflicting && place.address && place.sources?.length
      && !['outside-period', 'unknown-period'].includes(availability.state)) {
      return { state: 'verified', place, selected, availability, isNew: !initial };
    }
    if (!pending) {
      pending = place;
      pendingAvailability = place.verified && !site.conflicting ? availability : null;
    }
  }
  return { state: 'unverified', place: pending, selected, availability: pendingAvailability, canExpand: !allowOther && !fixed.length };
}

export function verifiedPartners(edition, firstChoice) {
  const [first] = firstChoice.ids;
  const partners = [];
  const reasons = new Set();
  for (const { id, reason, venue } of edition.questions) {
    const normalized = phrase(reason);
    if (id === first || reasons.has(normalized)
      || compareChoices(edition, [{ ...firstChoice, ids: [first, id] }]).state !== 'verified') continue;
    reasons.add(normalized);
    partners.push({ id, reason, venue });
    if (partners.length === 4) break;
  }
  return partners;
}

export function mapsUrl(place) {
  return 'https://map.naver.com/p/search/' + encodeURIComponent([place.address, place.name].filter(Boolean).join(' '));
}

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

export function validChoice(edition, body, count) {
  if (!Array.isArray(body?.ids) || body.ids.length !== count) return false;
  if (new Set(body.ids).size !== count || !body.ids.every((id) => edition.questions.some((item) => item.id === id))) return false;
  if (typeof body.allowOther !== 'boolean') return false;
  return body.fixedVenue == null
    || body.ids.some((id) => edition.questions.find((item) => item.id === id)?.venue === body.fixedVenue);
}

export function compareChoices(edition, choices, today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)) {
  const selected = choices.flatMap(({ ids }) => ids.map((id) => edition.questions.find((row) => row.id === id)));
  if (selected.length !== 2 || selected.some((item) => !item)) return { state: 'invalid' };
  if (phrase(selected[0].reason) === phrase(selected[1].reason)) return { state: 'duplicate', selected };
  const allowOther = choices.every((choice) => choice.allowOther);
  const fixed = choices.flatMap((choice) => choice.fixedVenue ? [phrase(choice.fixedVenue)] : []);
  const initial = new Set(selected.map(({ venue }) => phrase(venue)));
  const ordered = edition.places.toSorted((a, b) => Number(initial.has(phrase(b.name))) - Number(initial.has(phrase(a.name))));
  let pending = null;
  for (const place of ordered) {
    const name = phrase(place.name);
    if (fixed.some((pinned) => pinned !== name) || (!allowOther && !initial.has(name))) continue;
    if (!selected.every(({ reason }) => place.facts.some((fact) => phrase(reason) === phrase(fact.reason)))) continue;
    const timed = Boolean(place.startsOn || place.endsOn);
    const outOfRange = (place.startsOn && today < place.startsOn) || (place.endsOn && today > place.endsOn);
    const uncertainSchedule = ['show', 'culture'].includes(edition.category) && !timed && !place.openRun;
    if (place.verified && place.address && place.sources?.length && !outOfRange && !uncertainSchedule) {
      return { state: 'verified', place, selected, isNew: !initial.has(name) };
    }
    pending ??= outOfRange ? { ...place, note: '공개 안내의 진행 기간에 방문일이 포함되지 않아요. 최신 프로그램과 일정을 공식 안내에서 확인해 주세요.' }
      : uncertainSchedule && place.verified ? { ...place, note: '운영 날짜를 확인하지 못했어요. 아래 공식 안내에서 오늘 운영과 일정이 있는지 확인해 주세요.' } : place;
  }
  return { state: 'unverified', place: pending, selected, canExpand: !allowOther && !fixed.length };
}

export function mapsUrl(place) {
  return 'https://map.naver.com/p/search/' + encodeURIComponent([place.address, place.name].filter(Boolean).join(' '));
}

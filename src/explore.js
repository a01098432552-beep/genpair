import { areaById, catalogAreas, editionSites, provinces } from './areas.js';
import { categories, regionalCategory, todayKorea } from './catalog.js';
import { compileExploreSummary, editionKey } from './explore-summary.js';
import index from './data/explore-index.json' with { type: 'json' };
import bundled from './data/published-editions.json' with { type: 'json' };
import { siteUnderReview } from './data/venue-reviews.js';

export const situations = {
  children: { label: '아이와', questions: ['attractions-families-ko', 'educational-attractions-families-ko', 'entertainment-best-general-14'] },
  date: { label: '데이트', questions: ['travel-attractions-best-general-4', 'dining-best-date-dining'] },
  rain: { label: '비 오는 날', questions: ['travel-attractions-best-general-2', 'entertainment-best-general-13'] },
  family: { label: '가족 모임', questions: ['dining-best-family-gathering', 'attractions-families-ko'] },
};

const pageSize = 12;
const byLabel = new Intl.Collator('ko');
const provinceNames = new Map(provinces.map(({ id, short }) => [id, short]));
const currentSummaries = new Map();
const snapshotLocalities = new WeakMap();
const dayMs = 86_400_000;

function snapshotAreas(edition) {
  const { places } = edition;
  if (!snapshotLocalities.has(places)) {
    snapshotLocalities.set(places, editionSites(edition).flatMap(({ site }) => site.locality ? [site.locality] : []));
  }
  return snapshotLocalities.get(places);
}

function areaDirectory(areas) {
  const unique = [...new Map(areas.map((area) => [area.id, area])).values()];
  const labels = new Map();
  for (const { label } of unique) labels.set(label, (labels.get(label) || 0) + 1);
  const localAreas = unique.sort((left, right) => byLabel.compare(left.label, right.label)).map((area) => ({ ...area,
    displayLabel: labels.get(area.label) > 1 ? `${provinceNames.get(area.province)} ${area.label}` : area.label,
  }));
  return { localAreas, byId: new Map(localAreas.map((area) => [area.id, area])) };
}

// A locality is registered by the question catalogue or a verified place address, independently of the current filter.
const publishedAreas = areaDirectory([...catalogAreas(), ...(index.bundleRevision === bundled.exploreRevision
  ? Object.values(index.byEdition).flatMap(({ states }) => states[0]?.localAreas || [])
  : bundled.editions.flatMap(snapshotAreas))]);

function currentAreas(editions) {
  const additions = new Map();
  for (const edition of editions) {
    const localities = edition.exploreSummary?.localAreas
      || (edition.revision !== 'bundled' && edition.places?.length && snapshotAreas(edition));
    if (!localities) continue;
    for (const area of localities) if (!publishedAreas.byId.has(area.id)) additions.set(area.id, area);
  }
  return additions.size ? areaDirectory([...publishedAreas.localAreas, ...additions.values()]) : publishedAreas;
}

export function exploreUrl(filters = {}) {
  const params = new URLSearchParams();
  for (const key of ['area', 'category', 'topic', 'situation', 'view', 'page']) {
    if (filters[key]) params.set(key, filters[key]);
  }
  return params.size ? '/?' + params : '/';
}

function readFilters(url, editions) {
  const search = url.searchParams;
  const combined = search.get('subject');
  const [group, topic] = combined ? combined.split('/') : [search.get('category'), search.get('topic')];
  const category = Object.hasOwn(categories, group) ? group : '';
  const question = editions.find((entry) => entry.question === topic && (!category || entry.category === category));
  const area = search.get('area') || '';
  const view = search.get('view') === 'map' ? 'map' : '';
  const situation = search.get('situation');
  const page = Number(search.get('page'));
  return { area, category: category || question?.category || '', topic: question?.question || '',
    situation: Object.hasOwn(situations, situation) ? situation : '', view,
    page: Number.isSafeInteger(page) && page > 1 ? page : 0 };
}

function summarize(edition, today) {
  if (edition.exploreSummary) return edition.exploreSummary;
  const topic = editionKey(edition);
  const day = (Date.parse(today) - Date.parse(index.from)) / dayMs;
  if (edition.revision === 'bundled' && index.bundleRevision === bundled.exploreRevision) {
    const bundled = index.byEdition[topic];
    const current = bundled?.week === edition.week ? bundled.states[bundled.series[day]] : null;
    if (current) return current;
  }
  const token = `${topic}|${edition.revision}|${edition.week}|${today}`;
  if (!currentSummaries.has(token)) {
    if (currentSummaries.size >= 500) currentSummaries.delete(currentSummaries.keys().next().value);
    currentSummaries.set(token, compileExploreSummary(edition, today));
  }
  return currentSummaries.get(token);
}

function uniqueSites(items) {
  const unique = new Map();
  for (const site of items) {
    const first = unique.get(site.identity);
    if (!unique.has(site.identity)) unique.set(site.identity, { ...site, areas: new Set(site.areas) });
    else if (first?.addressKey !== site.addressKey) unique.set(site.identity, null);
    else for (const area of site.areas) first.areas.add(area);
  }
  return [...unique.values()].filter(Boolean);
}

export function exploreModel(editions, url, today = todayKorea()) {
  const filters = readFilters(url, editions);
  const { localAreas, byId } = currentAreas(editions);
  const requestedArea = areaById(filters.area);
  const area = requestedArea?.components.length ? byId.get(requestedArea.id) : requestedArea || undefined;
  if (area) filters.area = area.id;
  const selected = editions.filter((edition) => (!filters.category || filters.category === edition.category)
    && (!filters.topic || filters.topic === edition.question)
    && (!filters.situation || situations[filters.situation].questions.includes(edition.question)));
  const summaries = selected.map((edition) => {
    const summary = summarize(edition, today);
    const matches = summary.matches.filter(({ identity }) => !siteUnderReview(identity, today));
    return { edition, summary: { ...summary, matches } };
  });
  const allSites = uniqueSites(summaries.flatMap(({ summary }) => summary.matches));
  const availableIds = new Set(allSites.map(({ identity }) => identity));
  const actualArea = area?.id || filters.area;
  const inside = (site) => !actualArea || site.areas.includes(actualArea);
  const rows = summaries.filter(({ summary }) => !actualArea || summary.cardAreas.includes(actualArea))
    .map(({ edition, summary }) => ({ edition, sites: summary.matches.filter((site) => availableIds.has(site.identity) && inside(site)) }));
  const sites = uniqueSites(rows.flatMap((row) => row.sites));
  const counts = new Map();
  for (const site of allSites) for (const id of site.areas) counts.set(id, (counts.get(id) || 0) + 1);
  const provinceTotals = provinces.map((province) => ({ ...province, count: counts.get(province.id) || 0 }));
  const province = area?.province;
  const cityTotals = province ? localAreas.filter((city) => city.province === province).map((city) => ({ ...city,
    count: counts.get(city.id) || 0,
  })) : [];
  const categoryTotals = Object.entries(categories).filter(([category]) => !filters.category || category === filters.category).map(([category, label]) => ({
    category, label, count: uniqueSites(rows.filter((row) => row.edition.category === category).flatMap((row) => row.sites)).length,
  }));
  rows.sort((a, b) => Number(Boolean(b.sites.length)) - Number(Boolean(a.sites.length))
    || a.edition.questionText.localeCompare(b.edition.questionText, 'ko'));
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(filters.page || 1, pages);
  return {
    editions, filters, area, localAreas, provinceTotals, cityTotals, categoryTotals,
    rows: rows.slice((page - 1) * pageSize, page * pageSize), pages, page,
    siteCount: sites.length, questionCount: rows.length, today,
    scope: (edition) => regionalCategory(edition.category) ? '지역 질문' : '전국 질문',
  };
}

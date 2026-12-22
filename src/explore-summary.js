import { editionSites, siteAreas } from './areas.js';
import { availablePlaceReasons, hasCompatibleReasons, placeAtDate, selectableCards } from './catalog.js';
import { normalize } from './edition-evidence.js';
import { venueReview } from './data/venue-reviews.js';

export const editionKey = (edition) => `${edition.category}/${edition.slug}`;
const dayMs = 86_400_000;
const windowDays = 42;

const sitesFor = (edition) => editionSites(edition).map(({ place, site }) => ({ place, site, areas: siteAreas(site) }));

function summarize(edition, today, sites) {
  const areasByEntity = new Map(sites.map(({ site, areas }) => [site.identity, areas]));
  const cardAreas = new Map([['', new Set()]]);
  for (const card of selectableCards(edition, today)) {
    const reason = normalize(card.reason);
    cardAreas.get('').add(reason);
    for (const area of areasByEntity.get(card.entityId) || []) {
      const reasons = cardAreas.get(area) || new Set();
      reasons.add(reason);
      cardAreas.set(area, reasons);
    }
  }
  const matches = [];
  const localAreas = new Map();
  for (const { place: entry, site, areas } of sites) {
    const place = placeAtDate(entry, today);
    if (site.locality) localAreas.set(site.locality.id, site.locality);
    const reasons = availablePlaceReasons(edition, place, today);
    if (reasons.length < 2) continue;
    const canPair = (id) => hasCompatibleReasons(place, reasons.filter((reason) => cardAreas.get(id)?.has(reason)));
    if (canPair('')) matches.push({ identity: site.identity, addressKey: site.addressKey, name: place.name,
      areas: [...areas].filter(canPair) });
  }
  return { cardAreas: [...cardAreas.keys()].filter(Boolean), localAreas: [...localAreas.values()], matches };
}

export function compileExploreSummary(edition, today) {
  return summarize(edition, today, sitesFor(edition));
}

function validityBoundaries(edition) {
  const boundaries = new Set();
  const add = (value, lag = 0) => {
    const time = Date.parse(value);
    if (Number.isFinite(time)) boundaries.add(time + lag);
  };
  const source = (entry) => {
    if (!entry) return;
    add(entry.checkedOn);
    add(entry.expiresOn, dayMs);
  };
  for (const card of edition.questions) source(card.source);
  for (const place of edition.places) {
    add(place.startsOn);
    add(place.endsOn, dayMs);
    add(place.verificationExpiresOn, dayMs);
    for (const { entityId } of place.facts || []) add(venueReview(entityId)?.from);
    for (const entry of place.sources || []) source(entry);
    if (place.evidenceUpdate) {
      add(place.evidenceUpdate.checkedOn);
      for (const entry of place.evidenceUpdate.sources) source(entry);
    }
  }
  return [...boundaries].sort((a, b) => a - b);
}

export function buildExploreWindow(edition, from) {
  const start = Date.parse(from);
  const boundaries = validityBoundaries(edition);
  const weekly = edition.places.some((place) => place.closedWeekdays?.length || place.closedNthWeekdays?.length);
  const monthly = edition.places.some((place) => place.closedNthWeekdays?.length);
  const sites = sitesFor(edition);
  const states = [];
  const byContents = new Map();
  const byCalendar = new Map();
  let epoch = 0;
  const series = Array.from({ length: windowDays }, (_, offset) => {
    const time = start + offset * dayMs;
    const date = new Date(time);
    while (epoch < boundaries.length && boundaries[epoch] <= time) epoch++;
    // Availability stays equal until a source/schedule boundary or a different closing weekday applies.
    const calendar = `${epoch}:${weekly ? date.getUTCDay() : 0}:${monthly ? Math.ceil(date.getUTCDate() / 7) : 0}`;
    if (!byCalendar.has(calendar)) {
      const summary = summarize(edition, date.toISOString().slice(0, 10), sites);
      const key = JSON.stringify(summary);
      if (!byContents.has(key)) {
        byContents.set(key, states.length);
        states.push(summary);
      }
      byCalendar.set(calendar, byContents.get(key));
    }
    return byCalendar.get(calendar);
  });
  return { from, series, states };
}

export function editionExploreSummary(edition) {
  const { category, slug, question, questionId, questionText, version, week, status } = edition;
  return {
    format: 1, edition: { category, slug, question, questionId, questionText, version, week, status },
    ...buildExploreWindow(edition, week),
  };
}

export function exploreWindowDay(window, today) {
  const day = (Date.parse(today) - Date.parse(window.from)) / dayMs;
  if (!Number.isInteger(day) || day < 0 || day >= window.series?.length) return null;
  const state = window.states?.[window.series[day]];
  return Array.isArray(state?.cardAreas) && Array.isArray(state.localAreas) && Array.isArray(state.matches) ? state : null;
}

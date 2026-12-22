import { categories, getEdition, regionalCategory, todayKorea, topicList } from './catalog.js';
import { exploreWindowDay } from './explore-summary.js';
import bundled from './data/published-editions.json' with { type: 'json' };
import legacyRooms from './data/legacy-room-archive.json' with { type: 'json' };

const revisionPattern = /^[0-9a-f]{24}$/u;
const regionIds = new Map(bundled.regions.map(({ slug, regionId }) => [slug, regionId]));
const targets = Object.keys(categories).flatMap((category) => topicList(category, bundled).map((edition) => ({
  category, slug: edition.slug, question: edition.question, questionId: edition.questionId,
  scope: regionalCategory(category) ? 'regional' : 'national',
  regionId: regionalCategory(category) ? regionIds.get(edition.slug) : null,
}))).filter(({ scope, regionId }) => scope === 'national' || regionId);
const targetByKey = new Map(targets.map((item) => [key(item.category, item.slug), item]));
const directoryCache = new WeakMap();
const roomSnapshots = new Map();

function key(category, slug) { return category + '/' + slug; }

export const targetsForScope = (scope) => targets.filter((target) => target.scope === scope);
export const editionTarget = (category, slug) => targetByKey.get(key(category, slug));
export const targetForQuestion = (question) => targets.find((target) => target.question === question);
export const bundledEdition = (category, slug, week) => getEdition(slug, week, bundled, category);
export const bundledMeasurement = (category, slug) => topicList(category, bundled).find((item) => item.slug === slug);

export async function hasPendingEditionRefresh(db, category, slug, week) {
  if (!db) return false;
  const job = await db.prepare(`SELECT 1 AS pending FROM edition_refresh_jobs
    WHERE category = ? AND slug = ? AND week = ?`).bind(category, slug, week).first();
  return Boolean(job);
}

function bundledAtWeek(category, slug, week) {
  return bundled.editions.find((edition) => edition.category === category && edition.slug === slug && edition.week === week);
}

function describe(edition, revision, completedWeek, checkedAt, contentVersion = revision === 'bundled' ? bundled.exploreRevision : revision) {
  if (!edition) return null;
  return {
    ...edition, revision, contentVersion, currentWeek: completedWeek || edition.week, priorWeek: Boolean(completedWeek && edition.week < completedWeek),
    ...(Number.isSafeInteger(checkedAt) && checkedAt > 0 ? { checkedAt } : {}),
  };
}

export function legacyRoomEdition(category, slug, week) {
  const archiveKey = `${key(category, slug)}/${week}`;
  if (legacyRooms.basedOn !== bundled.exploreRevision || !Object.hasOwn(legacyRooms.editions, archiveKey)) return null;
  const delta = legacyRooms.editions[archiveKey];
  const live = delta?.snapshot || bundledAtWeek(category, slug, week);
  if (!live) return null;
  const places = delta?.places || (delta?.placePatches ? [...live.places] : live.places);
  for (const [index, place] of delta?.placePatches || []) places[index] = place;
  const questions = delta?.questions || (delta?.cardCount === undefined ? live.questions : live.questions.slice(0, delta.cardCount));
  const source = { regions: legacyRooms.regions || bundled.regions, latestWeek: week, editions: [{ ...live, places, questions }] };
  return describe(getEdition(slug, week, source, category), 'bundled', undefined, undefined, 'legacy-3097e73');
}

export function bundledRoomSnapshot(edition) {
  if (edition.revision !== 'bundled') return null;
  const archiveKey = `${key(edition.category, edition.slug)}/${edition.week}`;
  const measured = bundledAtWeek(edition.category, edition.slug, edition.week);
  if (!measured) return null;
  if (!roomSnapshots.has(archiveKey)) {
    const snapshot = JSON.stringify(measured);
    const digest = crypto.subtle.digest('SHA-256', new TextEncoder().encode(`genpair-room-bundle\n${snapshot}`));
    roomSnapshots.set(archiveKey, digest.then((bytes) => ({
      revision: [...new Uint8Array(bytes).subarray(0, 12)].map((byte) => byte.toString(16).padStart(2, '0')).join(''), snapshot,
    })));
  }
  return roomSnapshots.get(archiveKey);
}

export async function liveEdition(db, category, slug, { week, revision } = {}) {
  const target = editionTarget(category, slug);
  const fallback = bundledEdition(category, slug, week);
  if (revision && revision !== 'bundled' && (typeof revision !== 'string' || !revisionPattern.test(revision))) return null;
  if (!target || !db) return revision && revision !== 'bundled' ? null : describe(fallback, 'bundled');
  try {
    const query = week && revision !== 'bundled' && (!fallback || revision)
      ? db.prepare(`SELECT l.*, e.snapshot, e.revision AS snapshot_revision, t.completed_week
        FROM edition_revisions e JOIN edition_refresh_track t ON t.scope = ?
        LEFT JOIN edition_latest l ON l.category = e.category AND l.slug = e.slug
        WHERE e.category = ? AND e.slug = ? AND e.week = ? AND (? IS NULL OR e.revision = ?)
        ORDER BY e.published_at DESC LIMIT 1`).bind(target.scope, category, slug, week, revision || null, revision || null)
      : db.prepare(`SELECT l.*, e.snapshot, e.revision AS snapshot_revision, t.completed_week
        FROM edition_refresh_track t LEFT JOIN edition_latest l ON l.category = ? AND l.slug = ?
        LEFT JOIN edition_revisions e ON e.category = l.category AND e.slug = l.slug AND e.revision = l.revision
        WHERE t.scope = ?`).bind(category, slug, target.scope);
    const current = await query.first();
    const checkedAt = (measured) => measured?.measuredDigest && measured.week === current?.week
      && measured.measuredDigest === current.measured_digest ? current.checked_at : undefined;
    const bundle = fallback && bundledMeasurement(category, slug);
    const asBundled = () => describe(fallback, 'bundled', current?.completed_week,
      bundle?.week === fallback?.week ? checkedAt(bundle) : undefined);
    if (revision === 'bundled' || (week && !revision && fallback)) return asBundled();
    if (!current?.snapshot) return revision ? null : asBundled();
    const measured = JSON.parse(current.snapshot);
    if (!revision && fallback && (fallback.week > measured.week
      || (fallback.week === measured.week && bundle?.measuredDigest === measured.measuredDigest))) {
      return asBundled();
    }
    const source = { regions: bundled.regions, latestWeek: measured.week, editions: [measured] };
    return describe(getEdition(slug, measured.week, source, category), current.snapshot_revision, current.completed_week,
      current.snapshot_revision === current.revision ? checkedAt(measured) : undefined);
  } catch {
    return revision && revision !== 'bundled' ? null : describe(fallback, 'bundled');
  }
}

const directoryToken = (row) => `${key(row.category, row.slug)}|${row.revision}`;

function directoryProjection(row, window, today) {
  const edition = window?.edition;
  if (window?.format !== 1 || !edition || edition.category !== row.category || edition.slug !== row.slug || edition.week !== row.week
    || edition.questionId !== row.question_id || typeof edition.questionText !== 'string') return null;
  const summary = exploreWindowDay(window, today);
  return summary ? { edition, summary } : null;
}

export async function directoryEditions(db, today = todayKorea()) {
  let latest = new Map();
  let snapshots = new Map();
  const projections = new Map();
  if (db) {
    try {
      const { results } = await db.prepare(`SELECT l.category, l.slug, l.week, l.measured_digest, l.checked_at, l.revision, l.question_id,
        t.completed_week, e.explore_summary IS NOT NULL AS summary_ready
        FROM edition_latest l
        LEFT JOIN edition_revisions e ON e.category = l.category AND e.slug = l.slug AND e.revision = l.revision
        LEFT JOIN edition_refresh_track t ON t.scope = CASE WHEN l.category IN ('cafes', 'camp') THEN 'regional' ELSE 'national' END`).bind().all();
      latest = new Map(results.map((row) => [key(row.category, row.slug), row]));
      const changed = results.filter((row) => {
        const original = bundledMeasurement(row.category, row.slug);
        return original && row.revision && row.week >= original.week && row.measured_digest !== original.measuredDigest;
      });
      const previous = directoryCache.get(db) || { windows: new Map(), snapshots: new Map() };
      const retain = (rows, cache) => new Map(rows.filter((row) => cache.has(directoryToken(row)))
        .map((row) => [directoryToken(row), cache.get(directoryToken(row))]));
      const withSummary = changed.filter(({ summary_ready }) => summary_ready);
      const windows = retain(withSummary, previous.windows);
      const missingSummaries = withSummary.filter((row) => !windows.has(directoryToken(row))).map(({ revision }) => revision);
      if (missingSummaries.length) {
        const { results: fetched } = await db.prepare(`SELECT e.category, e.slug, e.revision, e.explore_summary
          FROM edition_latest l JOIN edition_revisions e ON e.category = l.category AND e.slug = l.slug AND e.revision = l.revision
          WHERE l.revision IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(missingSummaries)).all();
        for (const row of fetched) {
          try { windows.set(directoryToken(row), JSON.parse(row.explore_summary)); } catch { windows.set(directoryToken(row), null); }
        }
      }
      for (const row of withSummary) {
        const token = directoryToken(row);
        const current = directoryProjection(row, windows.get(token), today);
        if (current) projections.set(token, current);
      }
      const needsSnapshot = changed.filter((row) => !projections.has(directoryToken(row)));
      snapshots = retain(needsSnapshot, previous.snapshots);
      const missingSnapshots = needsSnapshot.filter((row) => !snapshots.has(directoryToken(row))).map(({ revision }) => revision);
      if (missingSnapshots.length) {
        const { results: fetched } = await db.prepare(`SELECT e.category, e.slug, e.revision, e.snapshot
          FROM edition_latest l JOIN edition_revisions e ON e.category = l.category AND e.slug = l.slug AND e.revision = l.revision
          WHERE l.revision IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(missingSnapshots)).all();
        for (const row of fetched) {
          try { snapshots.set(directoryToken(row), JSON.parse(row.snapshot)); } catch { /* keep the published edition */ }
        }
      }
      directoryCache.set(db, { windows, snapshots });
    } catch {
      // The published bundle remains available when local storage has no usable current index.
    }
  }
  return targets.map(({ category, slug, questionId }) => {
    const row = latest.get(key(category, slug));
    const projection = row && projections.get(directoryToken(row));
    const current = projection?.edition || (row && snapshots.get(directoryToken(row)));
    if (current && current.questionId === questionId && current.week === row.week && current.category === category && current.slug === slug) {
      const source = { regions: bundled.regions, latestWeek: current.week, editions: [current] };
      const edition = describe(getEdition(slug, current.week, source, category), row.revision, row.completed_week, row.checked_at);
      return projection ? { ...edition, exploreSummary: projection.summary } : edition;
    }
    const original = bundledMeasurement(category, slug);
    const fallback = bundledEdition(category, slug);
    return describe(fallback, 'bundled', row?.completed_week,
      original.week === row?.week && original.measuredDigest === row?.measured_digest ? row.checked_at : undefined);
  }).filter(Boolean);
}

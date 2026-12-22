import { categories, getEdition, topicList } from './catalog.js';
import bundled from './data/published-editions.json' with { type: 'json' };

const revisionPattern = /^[0-9a-f]{24}$/u;
const regional = new Set(['cafes', 'camp']);
const regionIds = new Map(bundled.regions.map(({ slug, regionId }) => [slug, regionId]));
const targets = Object.keys(categories).flatMap((category) => topicList(category, bundled).map((edition) => ({
  category, slug: edition.slug, question: edition.question, questionId: edition.questionId,
  scope: regional.has(category) ? 'regional' : 'national',
  regionId: regional.has(category) ? regionIds.get(edition.slug) : null,
}))).filter(({ scope, regionId }) => scope === 'national' || regionId);
const targetByKey = new Map(targets.map((item) => [key(item.category, item.slug), item]));

function key(category, slug) { return category + '/' + slug; }

export const targetsForScope = (scope) => targets.filter((target) => target.scope === scope);
export const editionTarget = (category, slug) => targetByKey.get(key(category, slug));
export const targetForQuestion = (question) => targets.find((target) => target.question === question);
export const bundledEdition = (category, slug, week) => getEdition(slug, week, bundled, category);
export const bundledMeasurement = (category, slug) => topicList(category, bundled).find((item) => item.slug === slug);

function describe(edition, revision, completedWeek, checkedAt) {
  if (!edition) return null;
  return {
    ...edition, revision, currentWeek: completedWeek || edition.week, priorWeek: Boolean(completedWeek && edition.week < completedWeek),
    ...(Number.isSafeInteger(checkedAt) && checkedAt > 0 ? { checkedAt } : {}),
  };
}

export async function liveEdition(db, category, slug, { week, revision } = {}) {
  const target = editionTarget(category, slug);
  const fallback = bundledEdition(category, slug, week);
  if (!target || !db) return describe(fallback, 'bundled');
  if (revision && revision !== 'bundled' && (typeof revision !== 'string' || !revisionPattern.test(revision))) return null;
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

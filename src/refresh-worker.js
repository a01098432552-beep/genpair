import { headerNumber, officialRequestUrl } from '../scripts/genrank-reader.mjs';
import { bundledMeasurement, editionTarget, targetsForScope } from './edition-store.js';
import { editionExploreSummary } from './explore-summary.js';
import { buildRefreshedEdition, completeQuestion, measuredDigest } from './refresh-edition.js';

const hour = 3_600_000;
const day = 24 * hour;
const korea = 9 * hour;
const maxBytes = 384 * 1024;
const pause = 65_000;
const dateKorea = (now) => new Date(now + korea).toISOString().slice(0, 10);
const nextDay = (now) => Date.parse(dateKorea(now)) + day - korea + pause;
const nextMonth = (now) => {
  const date = new Date(now + korea);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - korea + pause;
};

export function completedWeek(payload, scope) {
  if (!Array.isArray(payload?.runs)) return null;
  const runs = payload.runs.filter((run) => run?.scope === scope && run.status === 'completed'
    && Number.isInteger(run.questions_total) && run.questions_total > 0 && run.questions_total === run.questions_completed
    && typeof run.week_start === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(run.week_start)
    && Number.isFinite(Date.parse(run.week_start)) && new Date(run.week_start).toISOString().slice(0, 10) === run.week_start);
  return runs.map((run) => run.week_start).sort().at(-1) || null;
}

function retryTime(value, now) {
  if (/^\d{1,7}$/u.test(value || '')) return now + Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : 0;
}

async function boundedJson(response) {
  if (!response.headers.get('content-type')?.includes('application/json')
    || Number(response.headers.get('content-length')) > maxBytes || !response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

export async function refreshLookup(route, query, { key, now, fetcher = fetch }) {
  if (typeof key !== 'string' || !key.trim() || /[\r\n]/u.test(key)) return { delayUntil: now + 12 * hour };
  try {
    const url = officialRequestUrl(route, query);
    const response = await fetcher(url, {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });
    const minuteLeft = headerNumber(response.headers, 'x-ratelimit-remaining');
    const minuteLimit = headerNumber(response.headers, 'x-ratelimit-limit');
    const dailyLeft = headerNumber(response.headers, 'x-quota-remaining');
    const monthlyLeft = headerNumber(response.headers, 'x-quota-month-remaining');
    const bounds = [
      minuteLeft !== null && minuteLeft < 2 ? now + pause : 0,
      dailyLeft !== null && dailyLeft < 2 ? nextDay(now) : 0,
      monthlyLeft !== null && monthlyLeft < 5 ? nextMonth(now) : 0,
    ];
    const delayUntil = Math.max(...bounds);
    if (response.status === 429) return { limited: true,
      delayUntil: Math.max(delayUntil, now + pause, retryTime(response.headers.get('retry-after'), now)) };
    if (response.status === 401 || response.status === 403) return { limited: true, delayUntil: now + 12 * hour };
    if (!response.ok) return { delayUntil, permanent: [400, 404, 410, 422].includes(response.status) };
    if ([minuteLeft, minuteLimit, dailyLeft, monthlyLeft].some((count) => count === null)) {
      return { limited: true, delayUntil: now + 6 * hour };
    }
    if (response.headers.get('x-genrank-stale')) return { delayUntil };
    return { data: await boundedJson(response), delayUntil };
  } catch {
    return { delayUntil: 0 };
  }
}

async function probeScope(db, track, options) {
  const { now } = options;
  await db.prepare('UPDATE edition_refresh_track SET next_probe = ? WHERE scope = ?').bind(now + hour, track.scope).run();
  const reply = await refreshLookup('runs', { scope: track.scope, weeks: 3 }, options);
  const completed = completedWeek(reply.data, track.scope);
  const week = completed <= dateKorea(now) ? completed : null;
  const latestWeek = week && (!track.completed_week || week > track.completed_week) ? week : track.completed_week;
  const queue = latestWeek && week === latestWeek && (latestWeek !== track.completed_week || track.next_sweep <= now);
  const nextProbe = Math.max(reply.delayUntil || 0, now + (week ? 12 : 6) * hour);
  const update = db.prepare('UPDATE edition_refresh_track SET completed_week = ?, next_probe = ?, next_sweep = ? WHERE scope = ?')
    .bind(latestWeek, nextProbe, queue ? now + 7 * day : track.next_sweep, track.scope);
  if (!queue) {
    await update.run();
    return reply.delayUntil;
  }
  const targets = JSON.stringify(targetsForScope(track.scope).map(({ category, slug }) => ({ category, slug })));
  await db.batch([
    update,
    db.prepare(`DELETE FROM edition_refresh_jobs WHERE week < ?
      AND category IN (SELECT json_extract(value, '$.category') FROM json_each(?))`).bind(latestWeek, targets),
    db.prepare(`INSERT OR IGNORE INTO edition_refresh_jobs (category, slug, week, ready_at)
      SELECT json_extract(value, '$.category'), json_extract(value, '$.slug'), ?, ? FROM json_each(?)`)
      .bind(latestWeek, now, targets),
  ]);
  return reply.delayUntil;
}

const dropJob = (db, job) => db.prepare('DELETE FROM edition_refresh_jobs WHERE category = ? AND slug = ? AND week = ?')
  .bind(job.category, job.slug, job.week);

async function deferJob(db, job, now, reply) {
  if (reply.permanent || (!reply.limited && job.attempts >= 2)) return dropJob(db, job).run();
  const attempt = job.attempts + (reply.limited ? 0 : 1);
  const readyAt = Math.max(now + (reply.limited ? pause : [15, 60, 360][job.attempts] * 60_000), reply.delayUntil || 0);
  return db.prepare('UPDATE edition_refresh_jobs SET ready_at = ?, attempts = ? WHERE category = ? AND slug = ? AND week = ?')
    .bind(readyAt, attempt, job.category, job.slug, job.week).run();
}

function encodedExploreSummary(edition) {
  try {
    const summary = JSON.stringify(editionExploreSummary(edition));
    return new TextEncoder().encode(summary).byteLength <= 48 * 1024 ? summary : null;
  } catch {
    // An optional index must not prevent the measured edition from being published.
    return null;
  }
}

async function refreshQuestion(db, job, options) {
  const { now } = options;
  const target = editionTarget(job.category, job.slug);
  const bundle = bundledMeasurement(job.category, job.slug);
  if (!target || !bundle || job.week < bundle.week || job.attempts >= 3) {
    await dropJob(db, job).run();
    return 0;
  }
  await db.prepare(`UPDATE edition_refresh_jobs SET ready_at = ?, attempts = attempts + 1
    WHERE category = ? AND slug = ? AND week = ?`).bind(now + hour, job.category, job.slug, job.week).run();
  const current = await db.prepare(`SELECT l.week, l.revision, l.measured_digest, l.question_id, e.snapshot,
    e.explore_summary IS NOT NULL AS summary_ready FROM edition_latest l
    LEFT JOIN edition_revisions e ON e.category = l.category AND e.slug = l.slug AND e.revision = l.revision
    WHERE l.category = ? AND l.slug = ?`).bind(job.category, job.slug).first();
  const prior = current?.snapshot && current.week >= bundle.week ? JSON.parse(current.snapshot) : bundle;
  if (prior.week > job.week) {
    await dropJob(db, job).run();
    return 0;
  }
  const reply = await refreshLookup('questions/' + target.question + '/results',
    { week: job.week, ...(target.regionId ? { region_id: target.regionId } : {}) }, options);
  const identity = { ...target, questionId: prior.questionId || target.questionId || current?.question_id };
  if (!completeQuestion(identity, reply.data, job.week)) {
    await deferJob(db, job, now, reply);
    return reply.delayUntil;
  }
  const digest = await measuredDigest(reply.data);
  const observed = current?.week === job.week ? current.measured_digest : bundle.week === job.week ? bundle.measuredDigest : null;
  const pointer = (revision) => db.prepare(`INSERT INTO edition_latest (category, slug, revision, week, measured_digest, question_id, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (category, slug) DO UPDATE SET
    revision = excluded.revision, week = excluded.week, measured_digest = excluded.measured_digest, question_id = excluded.question_id,
    checked_at = excluded.checked_at
    WHERE edition_latest.week <= excluded.week`).bind(job.category, job.slug, revision, job.week, digest, reply.data.question.id, Date.now());
  if (digest === observed || (bundle.week === job.week && !observed && !current?.revision)) {
    const statements = [pointer(current?.week === job.week ? current.revision : null), dropJob(db, job)];
    if (current?.week === job.week && current.snapshot && !current.summary_ready) {
      const summary = encodedExploreSummary(prior);
      if (summary) statements.push(db.prepare(`UPDATE edition_revisions SET explore_summary = ?
        WHERE category = ? AND slug = ? AND revision = ? AND explore_summary IS NULL`)
        .bind(summary, job.category, job.slug, current.revision));
    }
    await db.batch(statements);
    return reply.delayUntil;
  }
  const edition = await buildRefreshedEdition(identity, reply.data, prior, job.week, dateKorea(now), digest, bundle);
  const revision = digest.slice(0, 24);
  const snapshot = JSON.stringify(edition);
  if (new TextEncoder().encode(snapshot).byteLength > 192 * 1024) {
    await deferJob(db, job, now, { permanent: true });
    return reply.delayUntil;
  }
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO edition_revisions (category, slug, revision, week, published_at, snapshot, explore_summary) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(job.category, job.slug, revision, job.week, now, snapshot, encodedExploreSummary(edition)),
    pointer(revision),
    dropJob(db, job),
  ]);
  return reply.delayUntil;
}

export async function refreshOne(env, { now = Date.now(), fetcher = fetch } = {}) {
  if (env.GENPAIR_REFRESH_ENABLED !== 'true' || !env.GENRANK_API_KEY) return;
  const db = env.ROOM_DB;
  const lease = now + 45_000;
  const claimed = await db.prepare(`UPDATE edition_refresh_guard SET lock_until = ? WHERE id = 1 AND lock_until <= ? AND resume_at <= ?
    AND (EXISTS (SELECT 1 FROM edition_refresh_track WHERE next_probe <= ?)
      OR EXISTS (SELECT 1 FROM edition_refresh_jobs WHERE ready_at <= ?))`).bind(lease, now, now, now, now).run();
  if (!claimed.meta.changes) return;
  let resumeAt = 0;
  const options = { now, fetcher, key: env.GENRANK_API_KEY };
  try {
    const track = await db.prepare('SELECT * FROM edition_refresh_track WHERE next_probe <= ? ORDER BY next_probe LIMIT 1').bind(now).first();
    if (track) {
      resumeAt = await probeScope(db, track, options);
      return;
    }
    const job = await db.prepare('SELECT * FROM edition_refresh_jobs WHERE ready_at <= ? ORDER BY ready_at, attempts, category, slug LIMIT 1')
      .bind(now).first();
    if (job) resumeAt = await refreshQuestion(db, job, options);
  } finally {
    await db.prepare('UPDATE edition_refresh_guard SET lock_until = 0, resume_at = ? WHERE id = 1 AND lock_until = ?')
      .bind(resumeAt || 0, lease).run();
  }
}

export function removeOldRevisions(db, now = Date.now()) {
  return db.prepare(`DELETE FROM edition_revisions WHERE rowid IN (
    SELECT e.rowid FROM edition_revisions e LEFT JOIN edition_latest l
      ON l.category = e.category AND l.slug = e.slug AND l.revision = e.revision
    WHERE e.published_at < ? AND l.revision IS NULL
      AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.category = e.category AND r.region = e.slug
        AND r.edition = e.week AND r.edition_revision = e.revision AND r.state = 'open' AND r.expires_at > ?)
    ORDER BY e.published_at LIMIT 25
  )`).bind(now - 42 * day, now).run();
}

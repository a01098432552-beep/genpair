import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledMeasurement, editionTarget, liveEdition, targetsForScope } from '../src/edition-store.js';
import { completedWeek, refreshLookup, refreshOne, removeOldRevisions } from '../src/refresh-worker.js';
import worker from '../src/worker.js';
import { localDB } from '../test-support/local-db.js';
import selection from './fixtures/selection.json' with { type: 'json' };

const week = '2026-12-27';
const bundledWeek = '2026-12-20';
const key = 'local-test-fixture';
const origin = 'https://genpair.test';
const now = Date.parse('2026-12-28T00:02:00Z');
const goodHeaders = { 'content-type': 'application/json', 'x-ratelimit-limit': '10',
  'x-ratelimit-remaining': '9', 'x-quota-remaining': '94', 'x-quota-month-remaining': '920' };
const json = (value, header = {}) => new Response(JSON.stringify(value), { headers: { ...goodHeaders, ...header } });
const target = editionTarget('cafes', 'gg-gimpo');
const completed = (scope) => ({ scope, status: 'completed', questions_completed: 161, questions_total: 161, week_start: week });

function responseBody(venue) {
  return {
    week_start: week, methodology_version: 'test-methodology',
    question: { id: target.questionId || 'fixture-question-id', slug: target.question, region_id: target.regionId, text: '김포 카페 추천' },
    models: [{ model_id: 'google/gemini-3.5-flash-lite', name: 'Gemini' }],
    responses: [{
      model_id: 'google/gemini-3.5-flash-lite', status: 'ok', week_start: week,
      response_text: `1. ${venue} - 연못과 브런치가 있어요.`,
      entities: [{ name: venue, id: 'fixture-entity-id', slug: 'fixture-entity', rank: 1 }],
    }],
  };
}

test('공식 완료 주와 한국 날짜의 제한을 확인해 일요일 한도가 차면 월요일에 재개한다', async () => {
  assert.equal(targetsForScope('regional').length, 121);
  assert.equal(targetsForScope('national').length, 40);
  assert.equal(completedWeek({ runs: [completed('national'), { ...completed('regional'), week_start: '2026-02-31' }] }, 'regional'), null);
  const sunday = Date.parse('2026-12-26T15:15:00Z');
  const reply = await refreshLookup('runs', { scope: 'regional', weeks: 3 }, { key, now: sunday, fetcher: async (url) => {
    assert.equal(url.origin, 'https://www.genrank.com');
    assert.equal(url.searchParams.get('language'), 'ko');
    return new Response(null, { status: 429, headers: { ...goodHeaders, 'x-quota-remaining': '0', 'retry-after': '60' } });
  } });
  assert.equal(reply.limited, true);
  assert.equal(reply.delayUntil, Date.parse('2026-12-27T15:01:05Z'));
});

test('이동 응답에 완료 데이터가 있어도 새 판을 게시하지 않고 이동 주소를 조회하지 않는다', async (t) => {
  const db = localDB();
  t.after(() => db.sqlite.close());
  const env = { ROOM_DB: db, GENPAIR_REFRESH_ENABLED: 'true', GENRANK_API_KEY: key };
  const paths = [];
  await refreshOne(env, { now, fetcher: async (url, { redirect }) => {
    if (redirect !== 'manual') throw new TypeError('지원하지 않는 이동 처리 방식');
    paths.push(url.origin + url.pathname);
    return new Response(JSON.stringify({ runs: [completed(url.searchParams.get('scope'))] }), {
      status: 307,
      headers: { ...goodHeaders, location: 'https://redirect.invalid/elsewhere' },
    });
  } });
  assert.deepEqual(paths, ['https://www.genrank.com/api/v2/runs']);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM edition_refresh_jobs').get().count, 0);
  assert.equal((await liveEdition(db, 'cafes', 'gg-gimpo')).currentWeek, bundledWeek);
});

test('완료 두 범위를 따로 처리하고 한 질문의 오류 후에도 새 판, 이전 주 표시와 고정된 방을 제공한다', async () => {
  const db = localDB();
  const env = { ROOM_DB: db, GENPAIR_REFRESH_ENABLED: 'true', GENRANK_API_KEY: key };
  const calls = [];
  let name = '새 카페';
  const fetcher = async (url, { redirect }) => {
    if (redirect === 'error') throw new TypeError('지원하지 않는 이동 처리 방식');
    calls.push(url.pathname);
    if (url.pathname.endsWith('/runs')) return json({ runs: [completed(url.searchParams.get('scope'))] });
    if (url.pathname.includes(target.question + '/results')) return json(responseBody(name));
    return new Response(null, { status: 404, headers: goodHeaders });
  };
  await refreshOne(env, { now, fetcher });
  await refreshOne(env, { now: now + 65_000, fetcher });
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS count FROM edition_refresh_jobs').get().count, 161);
  db.sqlite.prepare("DELETE FROM edition_refresh_jobs WHERE slug NOT IN ('gg-gimpo', 'gg-yongin') OR category <> 'cafes'").run();
  await refreshOne(env, { now: now + 130_000, fetcher });
  await refreshOne(env, { now: now + 195_000, fetcher });
  assert.equal(calls.length, 4);
  const fresh = await liveEdition(db, 'cafes', 'gg-gimpo');
  const previous = await liveEdition(db, 'cafes', 'gg-yongin');
  assert.equal(fresh.week, week);
  assert.equal(fresh.questions[0].venue, name);
  assert.equal(fresh.answerDigests, undefined);
  const publicQuestion = await (await worker.fetch(new Request(origin + '/regions/gg-gimpo'), env)).text();
  assert.doesNotMatch(publicQuestion, /answerDigests|response_text|local-test-fixture/u);
  assert.equal(previous.week, bundledWeek);
  assert.equal(previous.priorWeek, true);
  assert.equal(previous.currentWeek, week);
  assert.match(await (await worker.fetch(new Request(origin + '/regions/gg-yongin'), env)).text(), /이전 측정 주, 최신 완료 주 2026-12-27/u);
  const makeRoom = new Request(origin + '/api/rooms', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ region: 'gg-gimpo', category: 'cafes', week, editionRevision: fresh.revision }),
  });
  const response = await worker.fetch(makeRoom, env);
  assert.equal(response.status, 201);
  const { id } = await response.json();
  const cookie = response.headers.get('set-cookie').split(';')[0];
  assert.equal(db.sqlite.prepare('SELECT edition_revision FROM rooms WHERE id = ?').get(id).edition_revision, fresh.revision);
  db.sqlite.prepare("INSERT INTO edition_refresh_jobs (category, slug, week, ready_at) VALUES ('cafes', 'gg-gimpo', ?, ?)").run(week, now);
  name = '다시 갱신한 카페';
  await refreshOne(env, { now: now + 260_000, fetcher });
  assert.notEqual((await liveEdition(db, 'cafes', 'gg-gimpo')).revision, fresh.revision);
  const pinned = await worker.fetch(new Request(origin + '/room/' + id, { headers: { cookie } }), env);
  const page = await pinned.text();
  assert.equal(pinned.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(page, /새 카페/u);
  assert.doesNotMatch(page, /다시 갱신한 카페|local-test-fixture|GenRank API 확인/u);
  db.sqlite.close();
});

test('답변 검증이 끝난 시각만 갱신하고 같은 주의 지역·질문에 한국시간으로 표시한다', async (t) => {
  const db = localDB();
  t.after(() => db.sqlite.close());
  const env = { ROOM_DB: db, GENPAIR_REFRESH_ENABLED: 'true', GENRANK_API_KEY: key };
  const home = () => liveEdition(db, 'cafes', 'gg-gimpo');
  const html = async (path) => (await worker.fetch(new Request(origin + path), env)).text();
  const checkedLabel = /GenRank API 확인/u;
  assert.doesNotMatch(await html('/'), checkedLabel);
  assert.equal((await home()).checkedAt, undefined);
  db.sqlite.prepare('UPDATE edition_refresh_track SET completed_week = ?, next_probe = ?').run(week, now + 86_400_000);
  const enqueue = db.sqlite.prepare(`INSERT INTO edition_refresh_jobs (category, slug, week, ready_at)
    VALUES ('cafes', 'gg-gimpo', ?, ?)
    ON CONFLICT (category, slug, week) DO UPDATE SET ready_at = excluded.ready_at, attempts = 0`);
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const valid = responseBody('판본별 확인 시각 카페');
  const run = async (date, response, settings = env) => {
    const scheduled = Date.parse(date);
    enqueue.run(week, scheduled);
    await refreshOne(settings, { now: scheduled, fetcher: async () => {
      clock = scheduled + 30_000;
      return response;
    } });
  };

  await run('2026-12-28T09:59:50Z', json(valid));
  const first = await home();
  assert.equal(first.checkedAt, Date.parse('2026-12-28T10:00:20Z'));
  await run('2026-12-28T10:04:50Z', json(valid));
  const checked = await home();
  assert.equal(checked.revision, first.revision);
  assert.equal(checked.checkedAt, Date.parse('2026-12-28T10:05:20Z'));
  for (const path of ['/regions/gg-gimpo', '/questions/' + target.question]) {
    const page = await html(path);
    assert.match(page, /AI 답변 1개[\s\S]*GenRank API 확인[\s\S]*2026\. 12\. 28\. 19:05[\s\S]*\(한국 시간\)/u);
    assert.equal([...page.matchAll(/GenRank API 확인/gu)].length, 1);
  }
  for (const path of ['/regions/gg-yongin', '/cases/gimpo', '/brands/gahye']) {
    assert.doesNotMatch(await html(path), checkedLabel);
  }
  const checkedPlace = bundledMeasurement('cafes', 'gg-gimpo').places.find(({ verified }) => verified);
  assert.doesNotMatch(await html('/places/cafes/gg-gimpo/' + checkedPlace.id), checkedLabel);

  await run('2026-12-28T10:09:50Z', json({ ...valid, responses: [] }));
  await run('2026-12-28T10:14:50Z', new Response(null, { status: 307, headers: { ...goodHeaders, location: 'https://redirect.invalid' } }));
  await run('2026-12-28T10:19:50Z', new Response(null, { status: 429, headers: goodHeaders }));
  await run('2026-12-28T10:24:50Z', json(valid), { ...env, GENPAIR_REFRESH_ENABLED: 'false' });
  assert.equal((await home()).checkedAt, checked.checkedAt);

  db.sqlite.exec('ALTER TABLE edition_latest DROP COLUMN checked_at');
  assert.equal((await home()).revision, first.revision);
  assert.doesNotMatch(await html('/'), checkedLabel);
});

test('새 주 갱신이 만든 탐색 요약으로 원본 판본을 읽지 않고 최신 질문을 표시한다', async (t) => {
  t.mock.method(Date, 'now', () => now);
  const db = localDB();
  t.after(() => db.sqlite.close());
  db.sqlite.prepare('UPDATE edition_refresh_track SET completed_week = ?, next_probe = ?').run(week, now + 86_400_000);
  db.sqlite.prepare('INSERT INTO edition_refresh_jobs (category, slug, week, ready_at) VALUES (?, ?, ?, ?)')
    .run(target.category, target.slug, week, now);
  const data = responseBody('새 주 카페');
  data.question.text = '새 주 탐색 카드 문구';
  await refreshOne({ ROOM_DB: db, GENPAIR_REFRESH_ENABLED: 'true', GENRANK_API_KEY: key }, { now, fetcher: async () => json(data) });
  let snapshotQueries = 0;
  const counted = { prepare(sql) {
    if (/\be\.snapshot\b/u.test(sql)) snapshotQueries++;
    return db.prepare(sql);
  } };
  const path = '/?category=cafes&topic=' + encodeURIComponent(target.question);
  const directory = await worker.fetch(new Request(origin + path), { ROOM_DB: counted });
  assert.equal(directory.status, 200);
  const page = await directory.text();
  assert.ok(page.includes('새 주 탐색 카드 문구'));
  assert.ok(page.includes('/regions/gg-gimpo'));
  assert.equal(snapshotQueries, 0);

  db.sqlite.prepare('UPDATE edition_revisions SET explore_summary = NULL WHERE category = ? AND slug = ?').run(target.category, target.slug);
  const previousStorage = await worker.fetch(new Request(origin + path), { ROOM_DB: counted });
  assert.equal(await previousStorage.text(), page);
  assert.equal(snapshotQueries, 1);
});

test('검증한 묶음 판만 확인 시각을 가지며 다른 판이나 고정 사례에는 전달하지 않는다', async (t) => {
  const db = localDB();
  t.after(() => db.sqlite.close());
  const env = { ROOM_DB: db };
  const topic = targetsForScope('national').find(({ category }) => category === 'dining');
  const bundle = bundledMeasurement(topic.category, topic.slug);
  const checkedAt = Date.parse('2026-12-22T11:05:00Z');
  const insert = db.sqlite.prepare(`INSERT INTO edition_latest (category, slug, week, measured_digest, question_id, checked_at)
    VALUES (?, ?, ?, ?, ?, ?)`);
  insert.run(topic.category, topic.slug, bundle.week, bundle.measuredDigest, bundle.questionId, checkedAt);
  const page = () => worker.fetch(new Request(origin + '/topics/' + topic.category + '/' + topic.slug), env);
  assert.match(await (await page()).text(), /GenRank API 확인[\s\S]*2026\. 12\. 22\. 20:05[\s\S]*\(한국 시간\)/u);
  db.sqlite.prepare('UPDATE edition_latest SET measured_digest = ?').run('다른 답변의 해시');
  assert.doesNotMatch(await (await page()).text(), /GenRank API 확인/u);
});

test('오래된 판을 쓰는 방도 열려 있으면 보존하고 철회하거나 만료되면 정리한다', async (t) => {
  const db = localDB();
  t.after(() => db.sqlite.close());
  const env = { ROOM_DB: db };
  const insert = db.sqlite.prepare(`INSERT INTO edition_revisions (category, slug, revision, week, published_at, snapshot)
    VALUES ('cafes', 'gg-gimpo', ?, ?, ?, ?)`);
  const create = async (revision) => {
    insert.run(revision, selection.week, Date.now() - 43 * 86_400_000, JSON.stringify(selection));
    const result = await worker.fetch(new Request(origin + '/api/rooms', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ category: 'cafes', region: 'gg-gimpo', week: selection.week, editionRevision: revision }),
    }), env);
    assert.equal(result.status, 201);
    return { id: (await result.json()).id, cookie: result.headers.get('set-cookie').split(';')[0] };
  };
  const active = await create('a'.repeat(24));
  const expires = await create('b'.repeat(24));
  await removeOldRevisions(db);
  const path = origin + '/api/rooms/' + active.id;
  const kept = await worker.fetch(new Request(path, { headers: { cookie: active.cookie } }), env);
  assert.equal(kept.status, 200);

  const { revision } = await kept.json();
  const revoked = await worker.fetch(new Request(path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', cookie: active.cookie },
    body: JSON.stringify({ action: 'revoke', revision }),
  }), env);
  assert.deepEqual(await revoked.json(), { revoked: true });
  await removeOldRevisions(db);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM edition_revisions').get().total, 1);

  const { expires_at: expiry } = db.sqlite.prepare('SELECT expires_at FROM rooms WHERE id = ?').get(expires.id);
  await removeOldRevisions(db, expiry);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM edition_revisions').get().total, 0);
});

test('방 판본이 없어도 소유자만 링크를 철회할 수 있고 오래된 동작은 거절한다', async (t) => {
  const db = localDB();
  t.after(() => db.sqlite.close());
  const env = { ROOM_DB: db };
  const editionRevision = 'a'.repeat(24);
  db.sqlite.prepare(`INSERT INTO edition_revisions (category, slug, revision, week, published_at, snapshot)
    VALUES ('cafes', 'gg-gimpo', ?, ?, ?, ?)`).run(editionRevision, selection.week, now, JSON.stringify(selection));
  const get = (path, cookie = '') => worker.fetch(new Request(origin + path, { headers: { cookie } }), env);
  const post = (path, body, cookie = '', requestOrigin = origin) => worker.fetch(new Request(origin + path, {
    method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
  }), env);
  const created = await post('/api/rooms', { category: 'cafes', region: 'gg-gimpo', week: selection.week, editionRevision });
  assert.equal(created.status, 201);
  const owner = created.headers.get('set-cookie').split(';')[0];
  const room = await created.json();
  const path = '/api/rooms/' + room.id;
  const { revision: beforeJoin } = await (await get(path, owner)).json();
  const joined = await post(path + '/join', { consent: true, invite: room.invitePath.split('#')[1] });
  assert.equal(joined.status, 200);
  const guest = joined.headers.get('set-cookie').split(';')[0];
  db.sqlite.exec('DELETE FROM edition_revisions');

  const unavailable = await get('/room/' + room.id, owner);
  assert.equal(unavailable.status, 200);
  assert.equal(unavailable.headers.get('cache-control'), 'private, no-store');
  const page = await unavailable.text();
  assert.match(page, /data-room-action="revoke"/u);
  assert.doesNotMatch(page, /초대 링크 복사|data-choice=|고른 조건의 결과/u);
  assert.doesNotMatch(await (await get('/room/' + room.id, guest)).text(), /data-room-action="revoke"/u);
  assert.doesNotMatch(await (await get('/room/' + room.id)).text(), /data-room-action="revoke"/u);
  assert.equal((await get(path)).status, 404);
  assert.equal((await get(path, guest)).status, 503);

  const summary = await (await get(path, owner)).json();
  assert.deepEqual(summary, { revision: beforeJoin + 1, editionUnavailable: true });
  const revoke = { action: 'revoke', revision: summary.revision };
  assert.equal((await post(path, revoke)).status, 404);
  assert.equal((await post(path, revoke, guest)).status, 403);
  assert.equal((await post(path, revoke, owner, 'https://other.test')).status, 403);
  assert.equal((await post(path, { ...revoke, revision: beforeJoin }, owner)).status, 409);
  assert.deepEqual(await (await post(path, revoke, owner)).json(), { revoked: true });
  assert.equal((await post(path, revoke, owner)).status, 404);
  assert.equal((await get(path, guest)).status, 404);
});

test('D1은 날짜가 바뀐 방의 기존 장소를 보존하고 두 사람의 대상 장소 동의를 적용한다', async () => {
  const db = localDB();
  const env = { ROOM_DB: db };
  const [cafe] = selection.places;
  const [pond, brunch] = selection.questions;
  const open = { ...cafe, id: 'garden-cafe', name: '정원카페',
    facts: cafe.facts.map((fact) => ({ ...fact, entityId: 'garden-cafe' })) };
  const edition = { ...selection, places: [{ ...cafe, closedWeekdays: [2] }, open] };
  const editionRevision = 'a'.repeat(24);
  db.sqlite.prepare(`INSERT INTO edition_revisions (category, slug, revision, week, published_at, snapshot)
    VALUES ('cafes', 'gg-gimpo', ?, ?, ?, ?)`).run(editionRevision, edition.week, now, JSON.stringify(edition));
  const clock = Date.now;
  const get = (path, cookie) => worker.fetch(new Request(origin + path, { headers: { cookie } }), env);
  const post = (path, body, cookie = '') => worker.fetch(new Request(origin + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
  }), env);
  try {
    Date.now = () => Date.parse('2026-12-21T12:00:00+09:00');
    const created = await post('/api/rooms', { category: 'cafes', region: 'gg-gimpo', week: edition.week, editionRevision });
    assert.equal(created.status, 201);
    const owner = created.headers.get('set-cookie').split(';')[0];
    const room = await created.json();
    const path = '/api/rooms/' + room.id;
    const joined = await post(path + '/join', { consent: true, invite: room.invitePath.split('#')[1] });
    assert.equal(joined.status, 200);
    const guest = joined.headers.get('set-cookie').split(';')[0];
    const update = async (cookie, body, status = 200) => {
      const { revision } = await (await get(path, cookie)).json();
      const response = await post(path, { ...body, revision }, cookie);
      assert.equal(response.status, status);
      return response.json();
    };
    await update(owner, { action: 'choose', choice: { ids: [pond.id], allowOther: true } });
    await update(guest, { action: 'choose', choice: { ids: [brunch.id], allowOther: true } });
    await update(owner, { action: 'vote', vote: 'accept', placeId: cafe.id });
    const agreed = await update(guest, { action: 'vote', vote: 'accept', placeId: cafe.id });
    assert.equal(agreed.result.place.id, cafe.id);
    Date.now = () => Date.parse('2026-12-22T12:00:00+09:00');
    const nextDay = await (await get(path, guest)).json();
    assert.equal(nextDay.result.availability.state, 'regular-closure');
    assert.equal(nextDay.result.place.id, cafe.id);
    assert.equal(nextDay.proposal.place.id, open.id);
    await update(guest, { action: 'vote', vote: 'accept', placeId: cafe.id }, 409);
    const pending = await update(owner, { action: 'vote', vote: 'accept', placeId: open.id });
    assert.equal(pending.result.place.id, cafe.id);
    assert.equal(pending.otherVote, null);
    const changed = await update(guest, { action: 'vote', vote: 'accept', placeId: open.id });
    assert.equal(changed.result.place.id, open.id);
    assert.deepEqual(await update(owner, { action: 'revoke' }), { revoked: true });
    const erased = db.sqlite.prepare('SELECT agreement, owner_vote_place_id, guest_vote_place_id FROM rooms WHERE id = ?').get(room.id);
    assert.ok(Object.values(erased).every((value) => value === null));
  } finally {
    Date.now = clock;
    db.sqlite.close();
  }
});

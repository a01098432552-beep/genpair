import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.js';
import { bundledMeasurement } from '../src/edition-store.js';
import { localDB } from '../test-support/local-db.js';

const origin = 'https://genpair.example';
const category = 'outdoor';
const question = 'attractions-families-ko';
const bundleWeek = '2026-12-20';
const createdAt = Date.parse('2026-12-20T03:00:00Z');
const expiresAt = createdAt + 72 * 60 * 60 * 1000;
const fixtureDate = Date.parse('2026-12-22T03:00:00Z');
const chosen = ['m-16795c4fdb3a084f28', 'm-50d32597f07bdb2e76'];
const choice = (id) => ({ ids: [id], allowOther: true, fixedVenue: null });

function publicRequest(db) {
  return (path, { body, cookie } = {}) => {
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (body) {
      headers.set('Origin', origin);
      headers.set('Content-Type', 'application/json');
    }
    return worker.fetch(new Request(origin + path, { headers, method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined }), { ROOM_DB: db });
  };
}

async function legacyRoom(db, week = bundleWeek) {
  const id = '1'.repeat(32);
  const tokens = ['2'.repeat(64), '3'.repeat(64)];
  const digest = async (token) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex');
  const hashes = await Promise.all(tokens.map(digest));
  db.sqlite.prepare(`INSERT INTO rooms (id, owner_hash, guest_hash, category, region, edition, edition_revision,
    created_at, expires_at, owner_choice, guest_choice) VALUES (?, ?, ?, ?, ?, ?, 'bundled', ?, ?, ?, ?)`)
    .run(id, ...hashes, category, question, week, createdAt, expiresAt, ...chosen.map((id) => JSON.stringify(choice(id))));
  const [owner, guest] = tokens.map((token) => `genpair_${id}=${token}`);
  return { path: `/room/${id}`, api: `/api/rooms/${id}`, owner, guest };
}

test('제출판 bundled 방은 같은 주를 개선판으로 교체해도 원래 후보와 카드로 만료까지 이어 간다', async (t) => {
  let clock = fixtureDate;
  t.mock.method(Date, 'now', () => clock);
  const db = localDB();
  t.after(() => db.sqlite.close());
  const send = publicRequest(db);
  const room = await legacyRoom(db);

  const before = await (await send(room.api, { cookie: room.owner })).json();
  assert.equal(before.result.place.name, '서울숲');
  assert.equal(before.agreed, false);
  const page = await (await send(room.path, { cookie: room.guest })).text();
  assert.equal([...page.matchAll(/data-choice="/gu)].length, 26);

  clock = expiresAt - 1;
  const live = await (await send(room.api, { cookie: room.guest })).json();
  assert.equal(live.result.place.name, '서울숲');
  clock++;
  assert.equal((await send(room.api, { cookie: room.owner })).status, 404);
});

test('개선판으로 만드는 친구 방의 새 후보와 카드가 자체 판본으로 저장된다', async (t) => {
  t.mock.method(Date, 'now', () => fixtureDate);
  const db = localDB();
  t.after(() => db.sqlite.close());
  const send = publicRequest(db);
  const creation = await send('/api/rooms', { body: { category, region: question, week: bundleWeek } });
  assert.equal(creation.status, 201);
  const { id, invitePath, expiresAt: ends } = await creation.json();
  assert.equal(ends - fixtureDate, 72 * 60 * 60 * 1000);
  const owner = creation.headers.get('set-cookie').split(';', 1)[0];
  const page = await (await send(`/room/${id}`, { cookie: owner })).text();
  const edition = JSON.parse(page.match(/<script type="application\/json" id="app-data">(.+)<\/script>/u)[1]).edition;
  assert.match(edition.revision, /^[0-9a-f]{24}$/u);
  assert.equal(edition.questions.length, 27);

  const initial = bundledMeasurement(category, question);
  const nextRevision = '7'.repeat(24);
  const refreshed = { ...initial, questionText: '새로 게시한 같은 주 질문', measuredDigest: 'updated-test-fixture' };
  db.sqlite.prepare('INSERT INTO edition_revisions (category, slug, revision, week, published_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)')
    .run(category, question, nextRevision, bundleWeek, fixtureDate, JSON.stringify(refreshed));
  db.sqlite.prepare('INSERT INTO edition_latest (category, slug, revision, week, measured_digest) VALUES (?, ?, ?, ?, ?)')
    .run(category, question, nextRevision, bundleWeek, refreshed.measuredDigest);
  const publicPage = await (await send(`/topics/${category}/${question}`)).text();
  assert.ok(publicPage.includes(refreshed.questionText));
  const pinnedPage = await (await send(`/room/${id}`, { cookie: owner })).text();
  assert.ok(pinnedPage.includes(edition.questionText));
  assert.ok(!pinnedPage.includes(refreshed.questionText));

  const api = `/api/rooms/${id}`;
  const join = await send(`${api}/join`, { body: { invite: invitePath.split('#')[1], consent: true } });
  assert.equal(join.status, 200);
  const guest = join.headers.get('set-cookie').split(';', 1)[0];
  let view = await (await send(api, { cookie: owner })).json();
  view = await (await send(api, { cookie: owner, body: { action: 'choose', revision: view.revision, choice: choice(chosen[0]) } })).json();
  assert.equal(view.result, null);
  view = await (await send(api, { cookie: guest, body: { action: 'choose', revision: view.revision, choice: choice(chosen[1]) } })).json();
  assert.equal(view.result.place.name, '서울대공원 동물원');
});

test('복원할 수 없는 과거 bundled 방은 다른 후보를 보여주지 않고 소유자가 철회할 수 있다', async (t) => {
  t.mock.method(Date, 'now', () => fixtureDate);
  const db = localDB();
  t.after(() => db.sqlite.close());
  const send = publicRequest(db);
  const room = await legacyRoom(db, '2026-12-13');
  const owner = await send(room.api, { cookie: room.owner });
  assert.deepEqual(await owner.json(), { revision: 0, editionUnavailable: true });
  assert.equal((await send(room.api, { cookie: room.guest })).status, 503);
  const revoke = await send(room.api, { cookie: room.owner, body: { action: 'revoke', revision: 0 } });
  assert.deepEqual(await revoke.json(), { revoked: true });
  assert.equal((await send(room.api, { cookie: room.owner })).status, 404);
});

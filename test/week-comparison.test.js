import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.js';
import { localDB } from '../test-support/local-db.js';
import { editionTarget } from '../src/edition-store.js';
import { refreshOne } from '../src/refresh-worker.js';
import bundle from '../src/data/published-editions.json' with { type: 'json' };

const origin = 'https://genpair.test';
const week = '2026-12-20';
const nextWeek = '2026-12-27';
const kimpo = { category: 'cafes', region: 'gg-gimpo', area: 'gg-gimpo', week };
const ids = ['gimpo-pond', 'gimpo-brunch'];

const post = (db, path, body, cookie) => worker.fetch(new Request(origin + path, {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
}), { ROOM_DB: db });

function publish(db, edition, revision) {
  db.sqlite.prepare('UPDATE edition_refresh_track SET completed_week = ? WHERE scope = ?').run(edition.week, 'regional');
  db.sqlite.prepare('INSERT INTO edition_revisions (category, slug, revision, week, published_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)')
    .run(edition.category, edition.slug, revision, edition.week, Date.now(), JSON.stringify(edition));
  db.sqlite.prepare('INSERT OR REPLACE INTO edition_latest (category, slug, revision, week, measured_digest, question_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(edition.category, edition.slug, revision, edition.week, edition.measuredDigest, edition.questionId);
}

test('일반 저장 조건을 새 판으로 다시 비교해 생긴 후보와 기존 후보를 가른다', async (t) => {
  let now = Date.parse('2026-12-23T03:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const db = localDB();
  t.after(() => db.sqlite.close());
  const compared = await post(db, '/api/compare', { ...kimpo, choice: { ids, allowOther: true } });
  const { savedComparison } = await compared.json();
  assert.deepEqual(savedComparison.choices.flatMap(({ cards }) => cards.map(({ reason }) => reason)), ['연못', '브런치']);
  assert.equal(savedComparison.area, kimpo.area);
  assert.equal(savedComparison.areaLabel, '김포시');
  assert.match(savedComparison.questionLabel, /김포 카페/u);
  const pending = await (await post(db, '/api/week-comparison', { saved: savedComparison })).json();
  assert.equal(pending.status, 'not-published');
  assert.equal(pending.sourceUrl, 'https://www.genrank.com/ko-kr/q/places-cafes--gg-gimpo');

  now = Date.parse(nextWeek + 'T03:00:00Z');
  const old = bundle.editions.find((edition) => edition.slug === kimpo.region && edition.category === kimpo.category);
  const example = old.places.find(({ id }) => id === 'gahye');
  const newcomer = { ...example, id: 'fixture-new', name: '비교 시험 카페', entityRef: 'fixture', address: '경기도 김포시 예시로 5',
    facts: example.facts.map((fact) => ({ ...fact, entityId: 'fixture' })), locationVerified: false, coverage: undefined };
  publish(db, { ...old, week: nextWeek, measuredDigest: 'fixture-new-week', places: [...old.places, newcomer] }, 'e'.repeat(24));
  const checked = await post(db, '/api/week-comparison', { saved: savedComparison });
  assert.equal(checked.status, 200);
  const change = await checked.json();
  assert.equal(change.status, 'changed');
  assert.equal(change.sourceUrl, pending.sourceUrl);
  assert.deepEqual(change.added.map(({ name }) => name), ['비교 시험 카페']);
  assert.ok(change.retained.some(({ name }) => name === '가혜리'));
  assert.deepEqual(change.removed, []);
  assert.equal(change.newWeek, nextWeek);
});

test('재시도할 질문에는 갱신 중을, 대기가 끝난 질문에는 이전 측정판 유지를 안내한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-27T03:00:00Z'));
  const db = localDB();
  t.after(() => db.sqlite.close());
  const { savedComparison } = await (await post(db, '/api/compare', { ...kimpo, choice: { ids, allowOther: true } })).json();
  const compare = async () => (await post(db, '/api/week-comparison', { saved: savedComparison })).json();
  assert.equal((await compare()).status, 'not-published');

  db.sqlite.prepare('UPDATE edition_refresh_track SET completed_week = ? WHERE scope = ?').run(nextWeek, 'regional');
  db.sqlite.prepare('INSERT INTO edition_refresh_jobs (category, slug, week, ready_at, attempts) VALUES (?, ?, ?, ?, ?)')
    .run('cafes', 'gg-gimpo', nextWeek, Date.now() + 60_000, 1);
  assert.equal((await compare()).status, 'updating');

  db.sqlite.prepare('DELETE FROM edition_refresh_jobs').run();
  assert.deepEqual(await compare(), { status: 'unavailable-week', oldWeek: week, newWeek: week, expectedWeek: nextWeek,
    sourceUrl: 'https://www.genrank.com/ko-kr/q/places-cafes--gg-gimpo' });
});

test('합의 방과 공개판의 실제 내용이 같으면 다른 저장 번호를 새 주나 근거 변경으로 세지 않는다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-23T03:00:00Z'));
  const db = localDB();
  t.after(() => db.sqlite.close());
  const created = await post(db, '/api/rooms', { ...kimpo });
  const room = await created.json();
  const path = '/api/rooms/' + room.id;
  const joined = await post(db, path + '/join', { consent: true, invite: room.invitePath.split('#')[1] });
  const [owner, guest] = [created, joined].map((response) => response.headers.get('Set-Cookie').split(';', 1)[0]);
  const get = async (Cookie) => (await worker.fetch(new Request(origin + path, { headers: { Cookie } }), { ROOM_DB: db })).json();
  let view = await get(owner);
  for (const [index, cookie] of [owner, guest].entries()) {
    view = await (await post(db, path, { action: 'choose', revision: view.revision, choice: { ids: [ids[index]], allowOther: true } }, cookie)).json();
  }
  for (const cookie of [owner, guest]) {
    view = await (await post(db, path, { action: 'vote', revision: view.revision, vote: 'accept', placeId: 'gahye' }, cookie)).json();
  }
  assert.ok(view.agreed);
  const saved = view.result.savedComparison;
  assert.match(saved.revision, /^[a-f0-9]{24}$/u);
  const readSaved = async () => (await post(db, '/api/week-comparison', { saved })).json();
  assert.equal((await readSaved()).status, 'not-published');

  const original = JSON.parse(db.sqlite.prepare('SELECT snapshot FROM edition_revisions WHERE revision = ?').get(saved.revision).snapshot);
  original.places.find(({ id }) => id === 'gahye').facts[0].detail = '다른 기관 설명을 참고했던 이전 기록';
  db.sqlite.prepare('UPDATE edition_revisions SET snapshot = ? WHERE revision = ?').run(JSON.stringify(original), saved.revision);
  const changed = await readSaved();
  assert.equal(changed.status, 'same-week-update');
  assert.deepEqual(changed.added, []);
});

test('완료 주가 실제 갱신 경로에 들어오면 같은 소재지에서 저장한 원래 두 카드를 다시 비교한다', async (t) => {
  let now = Date.parse('2026-12-23T03:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const db = localDB();
  t.after(() => db.sqlite.close());
  const { savedComparison } = await (await post(db, '/api/compare', { ...kimpo, choice: { ids, allowOther: true } })).json();
  now = Date.parse(nextWeek + 'T03:00:00Z');
  const target = editionTarget(kimpo.category, kimpo.region);
  db.sqlite.prepare('UPDATE edition_refresh_track SET completed_week = ?, next_probe = ?').run(nextWeek, now + 86_400_000);
  db.sqlite.prepare('INSERT INTO edition_refresh_jobs (category, slug, week, ready_at) VALUES (?, ?, ?, ?)')
    .run(kimpo.category, kimpo.region, nextWeek, now);
  const model = 'google/gemini-3.5-flash-lite';
  const answers = [{ id: 'bf4a32b7-dc94-4f79-8a59-ccc3433b6514', name: '푸른한옥' },
    { id: '88f61c04-b019-43db-a905-1c8d2551d5ca', name: '카페 드 첼시' },
    { id: '8f7a8d2f-aff8-493f-958a-45d725c35921', name: '가혜리' }];
  const urls = [];
  await refreshOne({ ROOM_DB: db, GENPAIR_REFRESH_ENABLED: 'true', GENRANK_API_KEY: 'fixture' }, { now, fetcher: async (url) => {
    urls.push(url.pathname);
    return new Response(JSON.stringify({ week_start: nextWeek, methodology_version: 'fixture',
      question: { id: target.questionId, slug: target.question, region_id: target.regionId, text: '김포 카페 추천해 줘' },
      models: [{ model_id: model, name: 'Gemini' }], responses: [{ model_id: model, status: 'ok', week_start: nextWeek,
        response_text: '1. 푸른한옥 - 연못이 있어요.\n2. 카페 드 첼시 - 브런치가 있어요.\n3. 가혜리 - 연못과 브런치가 있어요.', entities: answers }],
    }), { headers: { 'Content-Type': 'application/json', 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '9',
      'x-quota-remaining': '94', 'x-quota-month-remaining': '920' } });
  } });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /places-cafes--gg-gimpo\/results$/u);
  const change = await (await post(db, '/api/week-comparison', { saved: savedComparison })).json();
  assert.equal(change.status, 'changed');
  assert.equal(change.newWeek, nextWeek);
  assert.ok(change.retained.some(({ name }) => name === '가혜리'));
  assert.ok(change.removed.length);
});

test('보관한 천안과 용인 사례가 첫 HTML에서 실제 두 주 후보를 설명한다', async () => {
  const response = await worker.fetch(new Request(origin + '/cases/changes'), {});
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /천안[\s\S]*?0곳[\s\S]*?1곳[\s\S]*?커피볶는 토아빈/u);
  assert.match(html, /용인[\s\S]*?2곳[\s\S]*?3곳[\s\S]*?SETT/u);
  assert.match(html, /2026-12-13[\s\S]*2026-12-20/u);
  assert.match(html, /같은 기준으로 다시 계산/u);
});

test('홈 첫 동작은 공개 사례를 열고, 사례 첫 HTML에서 결과와 행동이 근거보다 앞선다', async () => {
  const home = await (await worker.fetch(new Request(origin), {})).text();
  assert.match(home, /href="\/cases\/gimpo"[^>]*>다른 카페까지 함께 찾기/u);
  for (const [slug, venue] of [['gimpo', '가혜리'], ['bucheon', '스페이스작'], ['siheung', '베니어 베이커리카페'], ['gangdong', '스윗솔트'], ['national-museum', '국립중앙박물관']]) {
    const response = await worker.fetch(new Request(origin + '/cases/' + slug), {});
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(`<h1>${venue}</h1>`));
    assert.ok(html.indexOf('지도 보기') < html.indexOf('<summary>근거와 원문</summary>'));
    assert.ok(html.includes('data-story-share'));
    assert.ok(html.includes(`property="og:url" content="${origin}/cases/${slug}"`));
  }
});

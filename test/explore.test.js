import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.js';
import { categories, getEdition } from '../src/catalog.js';
import { directoryEditions } from '../src/edition-store.js';
import { exploreModel, situations } from '../src/explore.js';
import { compileExploreSummary } from '../src/explore-summary.js';
import { roomPage } from '../src/views.js';
import { localDB } from '../test-support/local-db.js';

const origin = 'https://genpair.example';
const family = { category: 'outdoor', region: 'attractions-families-ko', week: '2026-12-20' };
const picked = (...ids) => ({ ids, allowOther: true });
const compare = (body) => worker.fetch(new Request(origin + '/api/compare', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}), {});

test('전국 가족 나들이에서 용인 소재를 고르면 용인 카드만 원래 질문으로 비교할 수 있다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-22T03:00:00Z'));
  const yongin = await compare({ ...family, area: 'gg-yongin', choice: picked('folk-village-1', 'folk-village-2') });
  assert.equal(yongin.status, 200);
  const current = await yongin.json();
  assert.equal(current.place.name, '한국민속촌');

  const outside = picked('oworld-daejeon-1', 'oworld-daejeon-2');
  const unfiltered = await compare({ ...family, choice: outside });
  assert.equal((await unfiltered.json()).place.name, '대전 오월드');
  const refused = await compare({ ...family, area: 'gg-yongin', choice: outside });
  assert.equal(refused.status, 422);

  const unverifiable = await compare({ ...family, area: 'gg-yongin', choice: picked('folk-village-1', 'm-f77e51dcd00727f34a') });
  assert.equal(unverifiable.status, 422);
  assert.equal((await compare({ ...family, area: 'unknown-area', choice: outside })).status, 422);
});

test('친구가 초대장을 다시 열어도 방의 소재지와 두 사람의 동의가 그대로 적용된다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-22T03:00:00Z'));
  const db = localDB();
  t.after(() => db.sqlite.close());
  function call(path, body, cookie) {
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (body) {
      headers.set('Origin', origin);
      headers.set('Content-Type', 'application/json');
    }
    return worker.fetch(new Request(origin + path, { headers, method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined }), { ROOM_DB: db });
  }

  const created = await call('/api/rooms', { ...family, area: 'gg-yongin' });
  assert.equal(created.status, 201);
  const owner = created.headers.get('set-cookie').split(';', 1)[0];
  const { id, invitePath } = await created.json();
  const endpoint = `/api/rooms/${id}`;
  const join = await call(`${endpoint}/join`, { invite: invitePath.split('#')[1], consent: true });
  assert.equal(join.status, 200);
  const guest = join.headers.get('set-cookie').split(';', 1)[0];
  let view = await (await call(endpoint, null, owner)).json();

  const wrongChoice = await call(endpoint, { action: 'choose', revision: view.revision,
    area: 'daejeon', choice: picked('oworld-daejeon-1') }, owner);
  assert.equal(wrongChoice.status, 403);
  view = await (await call(endpoint, { action: 'choose', revision: view.revision, choice: picked('folk-village-1') }, owner)).json();
  const guestBefore = await (await call(endpoint, null, guest)).json();
  assert.equal(guestBefore.otherChoice, null);
  assert.equal(guestBefore.result, null);
  assert.equal(guestBefore.suggestions, null);
  view = await (await call(endpoint, { action: 'choose', revision: view.revision, choice: picked('folk-village-2') }, guest)).json();
  assert.equal(view.result.place.name, '한국민속촌');

  const wrongVote = await call(`${endpoint}?area=daejeon`, { action: 'vote', vote: 'accept', revision: view.revision,
    placeId: 'oworld-daejeon' }, owner);
  assert.equal(wrongVote.status, 409);
  const accept = (revision) => ({ action: 'vote', vote: 'accept', revision, placeId: 'folk-village' });
  view = await (await call(endpoint, accept(view.revision), owner)).json();
  assert.equal(view.agreed, false);
  view = await (await call(endpoint, accept(view.revision), guest)).json();
  assert.equal(view.agreed, true);
  const again = await (await call(`${endpoint}?area=daejeon`, null, owner)).json();
  assert.equal(again.result.place.name, '한국민속촌');
});

test('지역을 붙인 전국 질문과 공개 근거 페이지가 같은 필터를 사용한다', async () => {
  const get = (path) => worker.fetch(new Request(origin + path), {});
  const question = await get('/topics/outdoor/attractions-families-ko?area=gg-yongin');
  assert.equal(question.status, 200);
  const text = await question.text();
  assert.match(text, /전국 질문[\s\S]+용인시 소재/u);
  assert.match(text, /data-choice="folk-village-1"/u);
  assert.doesNotMatch(text, /data-choice="oworld-daejeon-1"/u);
  const place = '/places/outdoor/attractions-families-ko/';
  assert.equal((await get(place + 'folk-village?area=gg-yongin')).status, 200);
  assert.equal((await get(place + 'oworld-daejeon?area=gg-yongin')).status, 404);
  assert.equal((await get(place + 'oworld-daejeon')).status, 200);
  const basic = await (await get('/regions/gg-gimpo')).text();
  assert.match(basic, /data-start-with="gimpo-pond" data-start-next="gimpo-brunch"/u);
});

test('홈에서 지역부터 또는 주제부터 좁혀도 같은 장소와 원래 질문에 도달한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-22T03:00:00Z'));
  const home = async (query) => (await worker.fetch(new Request(origin + '/?' + query), {})).text();
  const regionFirst = await home('area=gg-yongin&category=outdoor&topic=attractions-families-ko');
  const subjectFirst = await home('category=outdoor&topic=attractions-families-ko&area=gg-yongin');
  assert.equal(regionFirst, subjectFirst);
  assert.ok(regionFirst.includes('/topics/outdoor/attractions-families-ko?area=gg-yongin'));
  assert.ok(regionFirst.includes('전국 질문'));
  assert.ok(regionFirst.includes('용인시 소재'));
  assert.ok(regionFirst.includes('한국민속촌'));
  assert.ok(!regionFirst.includes('대전 오월드'));

  const map = await home('area=gg-yongin&category=outdoor&topic=attractions-families-ko&view=map');
  assert.ok(map.includes('data-province="gg"'));
  assert.ok(map.includes('시군구 목록'));
  assert.ok(map.includes('시군구 찾기'));
  const empty = await home('area=gg-gimpo&category=outdoor&topic=attractions-families-ko');
  assert.ok(empty.includes('지역 제한 풀기'));
  assert.ok(empty.includes('다른 주제 보기'));
  assert.ok(!empty.includes('한국민속촌'));
  const first = await home('');
  assert.ok(first.includes('다른 카페까지 함께 찾기'));
  assert.ok(!first.includes('id="mobile-compare"'));
  assert.ok(!first.includes('id="create-room"'));
});

test('김포 예시는 첫 목록에만 안내하고 선택한 질문에서 빈 조합의 뜻을 알려 준다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-22T03:00:00Z'));
  const render = async (path) => (await worker.fetch(new Request(origin + path), {})).text();
  const first = await render('/');
  assert.ok(first.includes('혼자 두 가지, 친구와는 하나씩 골라요. GenRank의 AI 답변과 장소 안내를 대조해요.'));
  assert.ok(first.includes('질문을 골라 보세요'));
  assert.match(first, /두 조건이 맞는 장소 \d+곳/u);
  assert.ok(first.includes('다른 카페까지 함께 찾기'));

  for (const query of ['?view=map', '?area=gg-yongin', '?category=cafes', '?topic=entertainment-best-general-4',
    '?situation=rain', '?page=2', '?area=gg-gimpo&category=show']) {
    assert.ok(!(await render('/' + query)).includes('다른 카페까지 함께 찾기'), query);
  }
  assert.ok((await render('/?topic=entertainment-best-general-4')).includes('두 조건을 함께 확인하지 못했어요'));
});

test('98개 등록 시군구는 어느 분야·주제·상황에서도 선택 목록과 URL을 유지한다', async () => {
  const today = '2026-12-23';
  const editions = await directoryEditions(undefined, today);
  const model = (query) => exploreModel(editions, new URL('/?' + new URLSearchParams(query), origin), today);
  const localities = model({}).localAreas;
  const areaIds = localities.map(({ id }) => id);
  assert.equal(areaIds.length, 98);
  const duplicateLabels = localities.filter((area) => localities.some((other) => other.id !== area.id && other.label === area.label));
  assert.equal(duplicateLabels.length, 13);
  assert.equal(new Set(duplicateLabels.map(({ displayLabel }) => displayLabel)).size, duplicateLabels.length);
  for (const { id: area, province } of localities) {
    for (const category of Object.keys(categories)) {
      const subset = model({ area, category });
      assert.equal(subset.area?.id, area);
      assert.deepEqual(subset.localAreas.map(({ id }) => id), areaIds, `${area} / ${category}`);
      assert.ok(subset.cityTotals.some(({ id }) => id === area), `${province} / ${area}`);
    }
    for (const [category, topic] of [['cafes', 'places-cafes--gg-gimpo'], ['outdoor', 'attractions-families-ko']]) {
      for (const situation of Object.keys(situations)) {
        const subset = model({ area, category, topic, situation });
        assert.equal(subset.filters.area, area);
        assert.equal(subset.filters.topic, topic);
        assert.equal(subset.filters.situation, situation);
        assert.deepEqual(subset.localAreas.map(({ id }) => id), areaIds);
      }
    }
  }
  const invalid = model({ area: 'gg:없는시', category: 'cafes' });
  assert.equal(invalid.area, undefined);
  assert.equal(invalid.questionCount, 0);
  assert.ok(!invalid.localAreas.some(({ label }) => label === '없는시'));
});

test('새 판의 검수 주소는 다른 분야에서도 보이고 URL이 새 지명을 만들지는 않는다', () => {
  const today = '2026-12-27';
  const bundled = getEdition('gg-gimpo', '2026-12-20');
  const measured = { ...bundled, week: today, revision: 'local-new-measurement', places: [{ ...bundled.places[0],
    address: '강원특별자치도 양구군 예시길 1',
  }] };
  const projected = { ...measured, places: [], exploreSummary: compileExploreSummary(measured, today) };
  const url = new URL('/?area=gangwon%3A%EC%96%91%EA%B5%AC%EA%B5%B0&category=show', origin);
  assert.equal(exploreModel([], url, today).area, undefined);
  for (const edition of [measured, projected]) {
    const model = exploreModel([edition], url, today);
    assert.equal(model.area?.label, '양구군');
    assert.equal(model.questionCount, 0);
    assert.ok(model.cityTotals.some(({ label, count }) => label === '양구군' && count === 0));
  }
});

test('빈 지역에서 분야를 바꾸거나 약도로 이동해도 선택한 지역을 보낸다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-23T03:00:00Z'));
  const render = async (query) => (await worker.fetch(new Request(origin + '/?' + new URLSearchParams(query)), {})).text();
  for (const area of ['gg:과천시', 'incheon:강화군']) {
    const encoded = new URLSearchParams({ area }).toString();
    const cafe = await render({ area, subject: 'cafes' });
    assert.match(cafe, new RegExp(`<option value="${area}" selected>`, 'u'));
    assert.ok(cafe.includes(`href="/?${encoded}#browse-results">다른 주제 보기`));
    assert.ok(cafe.includes(`href="/?${encoded}&amp;category=cafes&amp;view=map#browse-results">약도`));
    const next = await render({ area, subject: 'outdoor/attractions-families-ko', situation: 'children' });
    assert.match(next, new RegExp(`<option value="${area}" selected>`, 'u'));
    assert.ok(next.includes('<option value="outdoor/attractions-families-ko" selected>'));
    assert.ok(next.includes('<input type="hidden" name="situation" value="children">'));
  }
  const aliased = await render({ area: 'gg:용인시', subject: 'outdoor' });
  assert.ok(aliased.includes('<option value="gg-yongin" selected>'));
});

test('세종 약도는 전체 권역을 안내하고 같은 이름의 구는 시도를 표시한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-23T03:00:00Z'));
  const render = async (area) => (await worker.fetch(new Request(origin + '/?' + new URLSearchParams({ area, view: 'map' })), {})).text();
  const sejong = await render('sejong');
  assert.match(sejong, /세종시 전체/u);
  assert.doesNotMatch(sejong, /시군구는 시도 선택 후 볼 수 있어요/u);
  for (const [area, label] of [['daejeon:중구', '대전 중구'], ['ulsan:중구', '울산 중구']]) {
    const html = await render(area);
    assert.ok(html.includes(`<option value="${area}" selected>${label}</option>`));
    assert.ok(html.includes(`<h2 id="browse-results-title">${label}에서`));
  }
});

test('친구 방 두 사람에게 검증 가능한 같은 출발 카드와 나머지 선택지를 제공한다', (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-22T03:00:00Z'));
  const edition = getEdition('attractions-families-ko', '2026-12-20', undefined, 'outdoor');
  const url = new URL(origin + '/room/example');
  const owner = roomPage('example', edition, 'owner', url);
  const guest = roomPage('example', edition, 'guest', url);
  const spotlight = (page) => page.match(/<div class="card-grid room-spotlight">([\s\S]*?)<\/div>/u)?.[1];
  assert.ok(spotlight(owner));
  assert.equal(spotlight(owner), spotlight(guest));
  const ids = [...spotlight(owner).matchAll(/data-choice="([^"]+)"/gu)].map((match) => match[1]);
  assert.ok(ids.length >= 2 && ids.length <= 4);
  assert.deepEqual(ids.slice(0, 2), ['folk-village-1', 'folk-village-2']);
  assert.ok(owner.includes('다른 취향 보기'));
});

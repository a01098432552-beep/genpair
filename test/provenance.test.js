import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareChoices, getEdition } from '../src/catalog.js';
import { explainComparison } from '../src/provenance.js';
import worker from '../src/worker.js';
import { localDB } from '../test-support/local-db.js';

const origin = 'https://genpair.test';
const week = '2026-12-20';

async function compare(region, ids, allowOther = true, env = {}, fixedVenue = null) {
  const response = await worker.fetch(new Request(origin + '/api/compare', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'cafes', region, week, choice: { ids, allowOther, fixedVenue } }),
  }), env);
  assert.equal(response.status, 200);
  return response.json();
}

test('김포 비교의 출발·도착·기관 근거와 별도 검수한 여섯 답을 구분한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-23T03:00:00Z'));
  const result = await compare('gg-gimpo', ['gimpo-pond', 'gimpo-brunch']);
  assert.equal(result.place.name, '가혜리');
  const proof = result.provenance;
  assert.equal(proof.week, week);
  assert.match(proof.questionUrl, /places-cafes--gg-gimpo$/u);
  assert.deepEqual(proof.origins.map(({ venue, reason, answerModel }) => [venue, reason, answerModel]),
    [['푸른한옥', '연못', 'Gemini'], ['카페 드 첼시', '브런치', 'ChatGPT']]);
  assert.ok(proof.destinationModels.includes('ChatGPT'));
  assert.deepEqual(proof.conditions.map(({ answerModels }) => answerModels), [['ChatGPT'], ['Google AI 개요']]);
  assert.ok(proof.conditions.every(({ publicSources }) => publicSources.some(({ url }) => url.startsWith('https://'))));
  assert.deepEqual(proof.review, { answers: 6, mentions: 5, together: 0, byReason: { 연못: 3, 브런치: 2 } });
  assert.deepEqual(proof.reasonModels, { 연못: ['Claude', 'Gemini', 'ChatGPT'], 브런치: ['Google AI 개요', '네이버 AI 브리핑'] });
});

test('검수 숫자는 대상 목록에서 계산하며 대상·모델·판본·출발 카드가 다르면 부재를 표시하지 않는다', () => {
  const edition = getEdition('gg-gimpo', week);
  const source = compareChoices(edition, [{ ids: ['gimpo-pond', 'gimpo-brunch'], allowOther: true }], '2026-12-23');
  const proof = (changed = {}, candidate = source.place, selected = source.selected) =>
    explainComparison({ ...edition, ...changed }, { ...source, place: candidate, selected }).provenance;
  // An extra confirmed ID-list occurrence that describes neither reviewed condition changes only the mention count.
  assert.deepEqual(proof({}, { ...source.place, mentionModels: [...source.place.mentionModels,
    { model: '네이버 AI탭', modelId: 'serpapi/naver-ai-mode' }] }).review,
  { answers: 6, mentions: 6, together: 0, byReason: { 연못: 3, 브런치: 2 } });
  const responses = [proof({ week: '2026-12-27' }), proof({ question: 'wrong' }), proof({ measuredDigest: 'wrong' }),
    proof({ models: edition.models.slice(0, -1) }), proof({}, { ...source.place, entityRef: 'wrong' }),
    proof({}, { ...source.place, mentionModels: source.place.mentionModels.filter(({ model }) => model !== 'Gemini') }),
    proof({}, { ...source.place, mentionModels: source.place.mentionModels.map((item) => ({ ...item, modelId: 'wrong' })) }),
    proof({}, source.place, [{ ...source.selected[0], id: 'other' }, source.selected[1]])];
  for (const response of responses) {
    assert.equal(response.review, undefined);
    assert.equal(response.reasonModels, undefined);
  }
});

test('마포에서 같은 원답 두 이유가 확인되고 보류할 때는 출발 근거만 제공한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-23T03:00:00Z'));
  const verified = await compare('seoul-mapo', ['mapo-read', 'mapo-river']);
  assert.equal(verified.place.name, '채그로');
  assert.ok(verified.provenance.sharedAnswerModels.includes('Google AI 개요'));
  assert.deepEqual(verified.provenance.reasonModels, { '책 읽기': ['Gemini', 'Google AI 개요'], '한강 전망': ['Google AI 개요'] });
  assert.equal(verified.provenance.review, undefined);
  const pending = await compare('gg-gimpo', ['gimpo-pond', 'gimpo-brunch'], false);
  assert.equal(pending.provenance.issue, 'chosen-places');
  assert.equal(pending.provenance.origins.length, 2);
  assert.deepEqual(pending.provenance.conditions, []);
  assert.equal(pending.provenance.review, undefined);
});

test('키 없이 공개 요약판에서 12개 후보와 조건별 모델을 다시 계산한다', () => {
  const script = fileURLToPath(new URL('../scripts/verify-cases.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8', env: {} });
  assert.equal(run.status, 0, run.stderr);
  const output = JSON.parse(run.stdout);
  assert.equal(output.cases.length, 12);
  assert.equal(output.cases.filter(({ classification }) => classification === 'split-answers').length, 6);
  const mapo = output.cases.find(({ id }) => id === 'seoul-mapo');
  assert.deepEqual(mapo.sharedAnswerModels, ['Google AI 개요']);
  assert.equal(mapo.counts.mentions, 2);
  assert.equal(mapo.counts.together, 1);
  assert.equal(mapo.coverage, 'positive-only');
  assert.equal(output.cases.find(({ id }) => id === 'gimpo').place, '가혜리');
  assert.doesNotMatch(run.stdout, /response_text|api[_-]?key/iu);
  const missing = spawnSync(process.execPath, [script, '--input', fileURLToPath(new URL('./', import.meta.url))],
    { encoding: 'utf8', env: {} });
  assert.equal(missing.status, 1);
  assert.ok(JSON.parse(missing.stdout).cases.every(({ classification, input, counts }) =>
    input.status === 'input-file-unreadable' && classification === 'unconfirmed' && counts === undefined));
});

test('친구의 선택은 각자 고르기 전에는 숨기고 두 사람이 고른 뒤에만 같은 증거를 공유한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-23T03:00:00Z'));
  const db = localDB();
  t.after(() => db.sqlite.close());
  const request = (route, body, cookie) => worker.fetch(new Request(origin + route, {
    method: body ? 'POST' : 'GET', headers: { ...(body ? { Origin: origin, 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), { ROOM_DB: db });
  const created = await request('/api/rooms', { category: 'cafes', region: 'gg-gimpo', week });
  const { id, invitePath } = await created.json();
  const path = '/api/rooms/' + id;
  const joined = await request(path + '/join', { consent: true, invite: invitePath.split('#')[1] });
  const cookie = (response) => response.headers.get('Set-Cookie').split(';', 1)[0];
  const [owner, guest] = [created, joined].map(cookie);
  const choose = (id, revision) => ({ action: 'choose', revision, choice: { ids: [id], allowOther: true } });
  const first = await (await request(path, null, owner)).json();
  const one = await (await request(path, choose('gimpo-pond', first.revision), owner)).json();
  const before = await (await request(path, null, guest)).json();
  assert.equal(before.ownChoice, null);
  assert.equal(before.otherChoice, null);
  assert.equal(before.result, null);
  const both = await (await request(path, choose('gimpo-brunch', one.revision), guest)).json();
  const ownerResult = await (await request(path, null, owner)).json();
  assert.deepEqual(both.result.provenance, ownerResult.result.provenance);
  assert.equal(both.result.provenance.review.together, 0);
});

test('영업 정보가 충돌한 동탄 지점은 새 확인 결과에서 보류하면서 이전 날짜의 동작을 유지한다', async (t) => {
  let date = '2026-12-22';
  t.mock.method(Date, 'now', () => Date.parse(date + 'T03:00:00Z'));
  const ids = ['pogun-1', 'm-99e437196eb5d0ff26'];
  const previous = await compare('gg-dongtan', ids, false, {}, '포근베이커리');
  assert.equal(previous.place.name, '포근베이커리');
  assert.equal(previous.state, 'verified');
  date = '2026-12-23';
  const held = await compare('gg-dongtan', ids, false, {}, '포근베이커리');
  assert.equal(held.state, 'unverified');
  assert.equal(held.provenance.issue, 'venue-review');
  assert.match(held.availability.detail, /영업 정보를 다시 확인/u);
});

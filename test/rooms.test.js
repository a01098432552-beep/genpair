import assert from 'node:assert/strict';
import test from 'node:test';
import { getEdition } from '../src/catalog.js';
import { nextRoomState, presentRoom } from '../src/rooms.js';

const edition = getEdition('gg-gimpo');
const created = { state: 'open', revision: 0, region: 'gg-gimpo', edition: edition.week, owner_choice: null, guest_choice: null, owner_vote: null, guest_vote: null };
const first = { ids: ['gimpo-pond'], allowOther: true };
const second = { ids: ['gimpo-brunch'], allowOther: true };
const choose = (room, role, choice) => nextRoomState(room, role, { action: 'choose', revision: room.revision, choice }, edition).room;
const vote = (room, role, value) => nextRoomState(room, role, { action: 'vote', revision: room.revision, vote: value }, edition).room;

test('두 번째 기기의 선택 전에는 다른 사람의 선택이나 결과가 표시되지 않는다', () => {
  const waiting = choose(created, 'owner', first);
  assert.equal(presentRoom(waiting, 'guest', edition).ownChoice, null);
  assert.equal(presentRoom(waiting, 'guest', edition).otherChoice, null);
  const ready = choose(waiting, 'guest', second);
  assert.deepEqual(presentRoom(ready, 'guest', edition).otherChoice, { ...first, fixedVenue: null });
  assert.equal(presentRoom(ready, 'guest', edition).result.place.name, '가혜리');
});

test('둘 다 동의해야 확정으로 표시하고, 선택 수정은 기존의 동의를 지운다', () => {
  const ready = choose(choose(created, 'owner', first), 'guest', second);
  const waiting = vote(ready, 'owner', 'accept');
  assert.equal(presentRoom(waiting, 'guest', edition).agreed, false);
  const agreed = vote(waiting, 'guest', 'accept');
  assert.equal(presentRoom(agreed, 'guest', edition).agreed, true);
  const adjusted = choose(agreed, 'guest', { ...second, allowOther: false });
  assert.equal(presentRoom(adjusted, 'owner', edition).agreed, false);
  assert.equal(adjusted.owner_vote, null);
});

test('거절, 철회와 예전 버전에 대한 요청을 구분한다', () => {
  const ready = choose(choose(created, 'owner', first), 'guest', second);
  assert.equal(nextRoomState(ready, 'guest', { action: 'vote', vote: 'accept', revision: 0 }, edition).status, 409);
  assert.equal(nextRoomState(ready, 'guest', { action: 'revoke', revision: ready.revision }, edition).status, 403);
  const rejected = vote(ready, 'guest', 'reject');
  assert.equal(presentRoom(rejected, 'owner', edition).rejected, true);
  const revoked = nextRoomState(rejected, 'owner', { action: 'revoke', revision: rejected.revision }, edition).room;
  assert.equal(revoked.state, 'revoked');
  assert.equal(revoked.owner_choice, null);
  assert.equal(presentRoom(revoked, 'guest', edition), null);
});

test('동시 선택에서 먼저 저장된 상대의 값을 유지하고 최신 버전의 내 선택만 추가한다', () => {
  const waiting = choose(created, 'owner', first);
  const stale = nextRoomState(waiting, 'guest', { action: 'choose', revision: created.revision, choice: second }, edition);
  assert.equal(stale.status, 409);
  assert.deepEqual(waiting.owner_choice.ids, first.ids);
  const ready = choose(waiting, 'guest', second);
  assert.deepEqual(ready.owner_choice.ids, first.ids);
  assert.deepEqual(ready.guest_choice.ids, second.ids);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { nextRoomState, presentRoom } from '../src/rooms.js';
import edition from './fixtures/selection.json' with { type: 'json' };

const created = { state: 'open', revision: 0, region: 'gg-gimpo', edition: edition.week, owner_choice: null, guest_choice: null, owner_vote: null, guest_vote: null };
const first = { ids: ['gimpo-pond'], allowOther: true };
const second = { ids: ['gimpo-brunch'], allowOther: true };
const choose = (room, role, choice) => nextRoomState(room, role, { action: 'choose', revision: room.revision, choice }, edition).room;
const vote = (room, role, value) => nextRoomState(room, role,
  { action: 'vote', revision: room.revision, vote: value, placeId: 'central-cafe' }, edition).room;

test('두 번째 기기의 선택 전에는 다른 사람의 선택이나 결과가 표시되지 않는다', () => {
  const waiting = choose(created, 'owner', first);
  assert.equal(presentRoom(waiting, 'guest', edition).ownChoice, null);
  assert.equal(presentRoom(waiting, 'guest', edition).otherChoice, null);
  const ready = choose(waiting, 'guest', second);
  assert.deepEqual(presentRoom(ready, 'guest', edition).otherChoice, { ...first, fixedVenue: null });
  assert.equal(presentRoom(ready, 'guest', edition).result.place.name, '공원카페');
});

test('둘 다 같은 장소에 동의해야 확정하고 선택을 바꿔도 이미 정한 약속은 남긴다', () => {
  const ready = choose(choose(created, 'owner', first), 'guest', second);
  const waiting = vote(ready, 'owner', 'accept');
  assert.equal(presentRoom(waiting, 'guest', edition).agreed, false);
  const agreed = vote(waiting, 'guest', 'accept');
  assert.equal(presentRoom(agreed, 'guest', edition).agreed, true);
  const adjusted = choose(agreed, 'guest', { ...second, allowOther: false });
  assert.equal(presentRoom(adjusted, 'owner', edition).agreed, true);
  assert.equal(adjusted.owner_vote, null);
});

test('날짜가 바뀌어도 약속 장소를 유지하고 새 장소는 두 사람이 다시 동의해야 바뀐다', () => {
  const original = { ...edition.places[0], closedWeekdays: [2] };
  const alternative = { ...edition.places[0], id: 'other-park', name: '산책로 카페',
    facts: edition.places[0].facts.map((fact) => ({ ...fact, entityId: 'other-park' })) };
  const dated = { ...edition, places: [original, alternative] };
  const ready = choose(choose(created, 'owner', first), 'guest', second);
  const decision = (room, role, placeId, today, vote = 'accept') => nextRoomState(
    room, role, { action: 'vote', revision: room.revision, vote, placeId }, dated, today,
  );
  const yesterday = '2026-12-21';
  const today = '2026-12-22';
  const firstVote = decision(ready, 'owner', original.id, yesterday).room;
  assert.equal(decision(firstVote, 'guest', original.id, today).status, 409);
  const newVote = decision(firstVote, 'guest', alternative.id, today).room;
  assert.equal(presentRoom(newVote, 'guest', dated, today).agreed, false);
  const agreed = decision(firstVote, 'guest', original.id, yesterday).room;
  const after = presentRoom(agreed, 'guest', dated, today);
  assert.equal(after.result.place.id, original.id);
  assert.equal(after.result.availability.state, 'regular-closure');
  assert.equal(after.proposal.place.id, alternative.id);
  const onlyOwner = decision(agreed, 'owner', alternative.id, today).room;
  assert.equal(presentRoom(onlyOwner, 'owner', dated, today).result.place.id, original.id);
  const rejected = decision(onlyOwner, 'guest', alternative.id, today, 'reject').room;
  assert.equal(presentRoom(rejected, 'guest', dated, today).result.place.id, original.id);
  const changed = decision(rejected, 'guest', alternative.id, today).room;
  assert.equal(presentRoom(changed, 'guest', dated, today).result.place.id, alternative.id);
  assert.equal(presentRoom(changed, 'guest', dated, today).proposal, null);
});

test('만료된 약속은 지난 장소의 확인 상태를 보여 주고 장소 없는 예전 동의는 재사용하지 않는다', () => {
  const original = edition.places[0];
  const alternative = { ...original, id: 'new-date', name: '새 장소',
    facts: original.facts.map((fact) => ({ ...fact, entityId: 'new-date' })) };
  const dated = { ...edition, places: [{ ...original, endsOn: '2026-12-21' }, alternative] };
  const ready = choose(choose(created, 'owner', first), 'guest', second);
  const agreed = vote(vote(ready, 'owner', 'accept'), 'guest', 'accept');
  const today = '2026-12-22';
  const ended = presentRoom(agreed, 'owner', dated, today);
  assert.equal(ended.agreed, true);
  assert.equal(ended.result.state, 'unverified');
  assert.equal(ended.result.place.id, original.id);
  assert.equal(ended.result.availability.timing, 'ended');
  assert.equal(ended.proposal.place.id, alternative.id);
  const legacy = { ...ready, owner_vote: 'accept', guest_vote: 'accept' };
  assert.equal(presentRoom(legacy, 'owner', dated, today).agreed, false);
  assert.equal(presentRoom(legacy, 'owner', dated, today).ownVote, null);
});

test('기존 장소의 공개 자료가 만료되면 새 장소를 제안하되 기존 동의를 옮기지 않는다', () => {
  const original = edition.places[0];
  const [pond, brunch] = original.facts;
  const source = { ...original.sources[0], checkedOn: '2026-12-20', expiresOn: '2026-12-21' };
  const official = { kind: 'official', reason: brunch.reason, entityId: brunch.entityId, sourceIndex: 0, detail: '공개 식사 안내' };
  const replacement = { ...original, id: 'new-source', name: '다른 카페',
    facts: original.facts.map((fact) => ({ ...fact, entityId: 'new-source' })) };
  const mixed = { ...edition, places: [{ ...original, sources: [source], facts: [pond, official],
    mentionModels: [{ model: pond.model, modelId: pond.modelId }] }, replacement] };
  const ready = choose(choose(created, 'owner', first), 'guest', second);
  const voteAt = (room, role) => nextRoomState(room, role, {
    action: 'vote', revision: room.revision, vote: 'accept', placeId: original.id,
  }, mixed, '2026-12-21').room;
  const agreed = voteAt(voteAt(ready, 'owner'), 'guest');
  const after = presentRoom(agreed, 'guest', mixed, '2026-12-22');
  assert.equal(after.agreed, true);
  assert.equal(after.result.place.id, original.id);
  assert.equal(after.result.state, 'unverified');
  assert.equal(after.proposal.place.id, replacement.id);
  assert.equal(after.ownVote, null);
  assert.equal(after.otherVote, null);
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

test('두 사람이 선택한 뒤에만 두 이유를 유지하는 범위 제안을 표시한다', () => {
  const own = { ...first, allowOther: false };
  const other = { ...second, allowOther: false };
  const waiting = choose(created, 'owner', own);
  assert.equal(presentRoom(waiting, 'guest', edition).suggestions, null);
  const ready = choose(waiting, 'guest', other);
  const view = presentRoom(ready, 'owner', edition);
  assert.equal(view.result.state, 'unverified');
  assert.equal(view.suggestions.expansion.name, '공원카페');
  assert.equal(view.ownChoice.allowOther, false);
  assert.equal(view.otherChoice.allowOther, false);
  const fixed = choose(ready, 'guest', { ...other, fixedVenue: '브런치 카페' });
  assert.equal(presentRoom(fixed, 'owner', edition).suggestions.expansion, null);
});

test('두 사람이 범위를 넓혀도 정기휴무인 장소만 있으면 대안으로 표시하지 않는다', () => {
  const closed = { ...edition, places: [{ ...edition.places[0], closedWeekdays: [2] }] };
  const ready = choose(choose(created, 'owner', { ...first, allowOther: false }), 'guest', { ...second, allowOther: false });
  assert.equal(presentRoom(ready, 'owner', closed, '2026-12-22').suggestions.expansion, null);
  assert.equal(presentRoom(ready, 'owner', closed, '2026-12-23').suggestions.expansion.name, '공원카페');
});

test('각자 범위 제안을 명시적으로 적용해야 처음 두 이유를 유지한 새 장소가 나온다', () => {
  const restricted = (choice) => ({ ...choice, allowOther: false });
  const waiting = choose(created, 'owner', restricted(first));
  const ready = choose(waiting, 'guest', restricted(second));
  const placeId = presentRoom(ready, 'owner', edition).suggestions.expansion.id;
  const proposal = { kind: 'scope', placeId };
  const apply = (room, role, revision = room.revision, suggestion = proposal) => nextRoomState(
    room, role, { action: 'apply-suggestion', revision, suggestion }, edition,
  );
  assert.equal(apply(waiting, 'owner').status, 422);
  assert.equal(apply(ready, 'owner', ready.revision, { ...proposal, placeId: 'wrong-place' }).status, 422);
  const firstApplied = apply(ready, 'owner').room;
  assert.equal(firstApplied.owner_choice.allowOther, true);
  assert.deepEqual(firstApplied.guest_choice, ready.guest_choice);
  assert.equal(presentRoom(firstApplied, 'owner', edition).result.state, 'unverified');
  assert.equal(apply(firstApplied, 'guest', ready.revision).status, 409);
  const bothApplied = apply(firstApplied, 'guest').room;
  assert.deepEqual(bothApplied.owner_choice.ids, first.ids);
  assert.deepEqual(bothApplied.guest_choice.ids, second.ids);
  assert.equal(presentRoom(bothApplied, 'owner', edition).result.place.name, '공원카페');
  assert.equal(presentRoom(bothApplied, 'owner', edition).agreed, false);
});

test('같은 이유를 골랐다면 친구 선택과 범위를 보존하는 검증된 내 대안만 적용된다', () => {
  const duplicate = choose(choose(created, 'owner', first), 'guest', first);
  const view = presentRoom(duplicate, 'owner', edition);
  assert.equal(view.result.state, 'duplicate');
  const [alternative] = view.suggestions.replacements;
  assert.deepEqual(alternative, { id: 'gimpo-brunch', reason: '브런치', venue: '브런치 카페', place: { id: 'central-cafe', name: '공원카페' } });
  const body = { action: 'apply-suggestion', revision: duplicate.revision,
    suggestion: { kind: 'reason', id: alternative.id, placeId: alternative.place.id } };
  const changed = nextRoomState(duplicate, 'owner', body, edition).room;
  assert.deepEqual(changed.owner_choice, { ...second, fixedVenue: null });
  assert.deepEqual(changed.guest_choice, duplicate.guest_choice);
  assert.equal(presentRoom(changed, 'owner', edition).result.place.name, '공원카페');
  assert.equal(presentRoom(changed, 'owner', edition).agreed, false);
  assert.equal(nextRoomState(changed, 'guest', body, edition).status, 409);
  assert.equal(nextRoomState(changed, 'guest', { ...body, revision: changed.revision }, edition).status, 422);
  const fixed = choose(duplicate, 'guest', { ...first, fixedVenue: '물가 카페' });
  assert.deepEqual(presentRoom(fixed, 'owner', edition).suggestions.replacements, []);
  const bothRestricted = choose(duplicate, 'guest', { ...first, allowOther: false });
  assert.deepEqual(presentRoom(bothRestricted, 'owner', edition).suggestions.replacements, []);
});

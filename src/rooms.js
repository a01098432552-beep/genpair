import { compareChoices, todayKorea, validChoice, verifiedReplacements, visitStatus } from './catalog.js';
import { explainComparison } from './provenance.js';
import { comparisonRecord } from './week-comparison.js';

const ttl = 72 * 60 * 60 * 1000;
const idPattern = /^[a-f0-9]{32}$/u;
const tokenPattern = /^[a-f0-9]{64}$/u;
const roles = new Set(['owner', 'guest']);

const randomHex = (size) => [...crypto.getRandomValues(new Uint8Array(size))]
  .map((value) => value.toString(16).padStart(2, '0')).join('');

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function roomSuggestions(edition, ownChoice, otherChoice, result, today) {
  if (!result || result.state === 'verified') return null;
  const expanded = result.canExpand ? compareChoices(edition, [
    { ...ownChoice, allowOther: true },
    { ...otherChoice, allowOther: true },
  ], today) : null;
  const expansion = expanded?.state === 'verified' && expanded.availability.state === 'check-day'
    ? { id: expanded.place.id, name: expanded.place.name } : null;
  return { expansion, replacements: verifiedReplacements(edition, ownChoice, otherChoice, today) };
}

function agreedResult(agreement, edition, today) {
  const { placeId, choices } = agreement;
  const result = compareChoices(edition, choices, today, { onlyPlaceId: placeId });
  if (result.state === 'verified') return result;
  const place = edition.places.find(({ id }) => id === placeId);
  const selected = choices.flatMap(({ ids }) => ids.map((id) => edition.questions.find((card) => card.id === id)).filter(Boolean));
  const availability = place ? visitStatus(place, edition.category, today) : null;
  return { ...result, state: 'unverified', selected, place, availability };
}

export function presentRoom(room, role, edition, today = todayKorea()) {
  if (!roles.has(role) || room.state !== 'open') return null;
  const ownChoice = room[role + '_choice'];
  const otherRole = role === 'owner' ? 'guest' : 'owner';
  const otherChoice = ownChoice ? room[otherRole + '_choice'] : null;
  const current = ownChoice && otherChoice ? compareChoices(edition, [room.owner_choice, room.guest_choice], today) : null;
  const result = room.agreement ? agreedResult(room.agreement, edition, today) : current;
  const proposal = room.agreement && current?.state === 'verified' && current.place.id !== room.agreement.placeId
    && current.availability.state === 'check-day' ? current : null;
  const decision = room.agreement ? proposal : current;
  const voted = (person) => decision?.state === 'verified' && room[person + '_vote_place_id'] === decision.place.id
    ? room[person + '_vote'] : null;
  const ownVote = voted(role);
  const otherVote = otherChoice ? voted(otherRole) : null;
  return {
    role,
    revision: room.revision,
    decisionDate: today,
    ownChoice,
    otherChoice,
    suggestions: roomSuggestions(edition, ownChoice, otherChoice, current, today),
    guestJoined: Boolean(room.guest_hash),
    ownVote,
    otherVote,
    agreed: Boolean(room.agreement),
    legacyAgreement: !room.agreement && room.owner_vote === 'accept' && room.guest_vote === 'accept'
      && !room.owner_vote_place_id && !room.guest_vote_place_id,
    rejected: ownVote === 'reject' || otherVote === 'reject',
    result: room.agreement ? { ...explainComparison(edition, result), savedComparison: comparisonRecord(edition, room.agreement.choices) }
      : explainComparison(edition, result),
    proposal: explainComparison(edition, proposal),
  };
}

function suggestedChoice(view, proposal) {
  if (!view.suggestions || !proposal) return null;
  const { expansion, replacements } = view.suggestions;
  if (proposal.kind === 'scope' && expansion && expansion.id === proposal.placeId && !view.ownChoice.allowOther) {
    return { ...view.ownChoice, allowOther: true };
  }
  if (proposal.kind === 'reason' && replacements.some(({ id, place }) => id === proposal.id && place.id === proposal.placeId)) {
    return { ...view.ownChoice, ids: [proposal.id] };
  }
  return null;
}

export function nextRoomState(current, role, body, edition, today = todayKorea()) {
  if (!roles.has(role) || current.state !== 'open') return { status: 403 };
  if (body?.revision !== current.revision) return { status: 409 };
  const room = { ...current, revision: current.revision + 1 };
  if (body.action === 'choose' || body.action === 'apply-suggestion') {
    const choice = body.action === 'choose' ? body.choice : suggestedChoice(presentRoom(current, role, edition, today), body.suggestion);
    if (!validChoice(edition, choice, 1, today)) return { status: body.action === 'choose' ? 403 : 422 };
    room[role + '_choice'] = {
      ids: choice.ids,
      allowOther: choice.allowOther,
      fixedVenue: choice.fixedVenue || null,
    };
    room.owner_vote = null;
    room.guest_vote = null;
    room.owner_vote_place_id = null;
    room.guest_vote_place_id = null;
  } else if (body.action === 'vote' && ['accept', 'reject'].includes(body.vote)) {
    const view = presentRoom(current, role, edition, today);
    const candidate = view.agreed ? view.proposal : view.result;
    if (candidate?.state !== 'verified') return { status: 422 };
    if (body.placeId !== candidate.place.id) return { status: 409 };
    room[role + '_vote'] = body.vote;
    room[role + '_vote_place_id'] = candidate.place.id;
    if (room.owner_vote === 'accept' && room.guest_vote === 'accept'
      && room.owner_vote_place_id === candidate.place.id && room.guest_vote_place_id === candidate.place.id) {
      room.agreement = { placeId: candidate.place.id, choices: [room.owner_choice, room.guest_choice] };
    }
  } else if (body.action === 'revoke' && role === 'owner') {
    room.state = 'revoked';
    room.invite_hash = null;
    room.guest_hash = null;
    room.owner_choice = null;
    room.guest_choice = null;
    room.owner_vote = null;
    room.guest_vote = null;
    room.owner_vote_place_id = null;
    room.guest_vote_place_id = null;
    room.agreement = null;
  } else {
    return { status: 403 };
  }
  return { room };
}

const parseChoice = (value) => value == null ? null : JSON.parse(value);

export async function getRoom(db, id) {
  if (!idPattern.test(id)) return null;
  const room = await db.prepare("SELECT * FROM rooms WHERE id = ? AND expires_at > ? AND state = 'open'")
    .bind(id, Date.now()).first();
  return room ? { ...room, owner_choice: parseChoice(room.owner_choice), guest_choice: parseChoice(room.guest_choice),
    agreement: parseChoice(room.agreement) } : null;
}

export async function createRoom(db, edition, archivedBundle) {
  const id = randomHex(16);
  const host = randomHex(32);
  const invite = randomHex(32);
  const now = Date.now();
  const create = [
    db.prepare('DELETE FROM rooms WHERE id IN (SELECT id FROM rooms WHERE expires_at <= ? LIMIT 25)').bind(now),
    db.prepare('INSERT INTO rooms (id, owner_hash, invite_hash, category, region, edition, edition_revision, area_filter, created_at, expires_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM rooms WHERE created_at >= ?) < ?')
      .bind(id, await digest(host), await digest(invite), edition.category, edition.slug, edition.week, archivedBundle?.revision || edition.revision || null,
        edition.area?.id || null, now, now + ttl, now - 60000, 45),
  ];
  if (archivedBundle) {
    create.push(db.prepare(`INSERT OR IGNORE INTO edition_revisions (category, slug, revision, week, published_at, snapshot)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM rooms WHERE id = ?)`)
      .bind(edition.category, edition.slug, archivedBundle.revision, edition.week, now, archivedBundle.snapshot, id));
  }
  const [, result] = await db.batch(create);
  if (result.meta.changes !== 1) return null;
  return { id, host, invite, expiresAt: now + ttl };
}

export async function joinRoom(db, room, invite) {
  if (!room?.invite_hash || typeof invite !== 'string' || !tokenPattern.test(invite)) return null;
  const guest = randomHex(32);
  const result = await db.prepare("UPDATE rooms SET invite_hash = null, guest_hash = ?, revision = revision + 1 WHERE id = ? AND invite_hash = ? AND state = 'open' AND expires_at > ?")
    .bind(await digest(guest), room.id, await digest(invite), Date.now()).run();
  return result.meta.changes === 1 ? guest : null;
}

export async function renewInvite(db, room) {
  const invite = randomHex(32);
  const result = await db.prepare("UPDATE rooms SET invite_hash = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND guest_hash IS NULL AND state = 'open' AND expires_at > ?")
    .bind(await digest(invite), room.id, room.revision, Date.now()).run();
  return result.meta.changes === 1 ? invite : null;
}

export async function commitRoom(db, current, next) {
  const result = await db.prepare(
    "UPDATE rooms SET revision = ?, state = ?, invite_hash = ?, guest_hash = ?, owner_choice = ?, guest_choice = ?, owner_vote = ?, guest_vote = ?, agreement = ?, owner_vote_place_id = ?, guest_vote_place_id = ? WHERE id = ? AND revision = ? AND state = 'open' AND expires_at > ?",
  ).bind(
    next.revision, next.state, next.invite_hash, next.guest_hash,
    JSON.stringify(next.owner_choice), JSON.stringify(next.guest_choice),
    next.owner_vote, next.guest_vote, next.agreement ? JSON.stringify(next.agreement) : null,
    next.owner_vote_place_id || null, next.guest_vote_place_id || null, current.id, current.revision, Date.now(),
  ).run();
  return result.meta.changes === 1;
}

const cookieName = (id) => 'genpair_' + id;

export async function roomRole(request, room) {
  const cookie = request.headers.get('Cookie')?.split(';').map((part) => part.trim().split('='))
    .find(([name]) => name === cookieName(room.id))?.[1];
  if (!cookie || !tokenPattern.test(cookie)) return null;
  const hash = await digest(cookie);
  if (hash === room.owner_hash) return 'owner';
  if (hash === room.guest_hash) return 'guest';
  return null;
}

export function sessionCookie(request, id, token) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(id)}=${token}; Path=/; Max-Age=${ttl / 1000}; HttpOnly; SameSite=Strict${secure}`;
}

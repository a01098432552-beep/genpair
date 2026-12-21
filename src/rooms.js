import { compareChoices, validChoice } from './catalog.js';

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

export function presentRoom(room, role, edition) {
  if (!roles.has(role) || room.state !== 'open') return null;
  const ownChoice = room[role + '_choice'];
  const otherRole = role === 'owner' ? 'guest' : 'owner';
  const otherChoice = ownChoice ? room[otherRole + '_choice'] : null;
  const result = ownChoice && otherChoice ? compareChoices(edition, [room.owner_choice, room.guest_choice]) : null;
  return {
    role,
    revision: room.revision,
    ownChoice,
    otherChoice,
    guestJoined: Boolean(room.guest_hash),
    ownVote: room[role + '_vote'],
    otherVote: otherChoice ? room[otherRole + '_vote'] : null,
    agreed: result?.state === 'verified' && room.owner_vote === 'accept' && room.guest_vote === 'accept',
    rejected: room.owner_vote === 'reject' || room.guest_vote === 'reject',
    result,
  };
}

export function nextRoomState(current, role, body, edition) {
  if (!roles.has(role) || current.state !== 'open') return { status: 403 };
  if (body?.revision !== current.revision) return { status: 409 };
  const room = { ...current, revision: current.revision + 1 };
  if (body.action === 'choose' && validChoice(edition, body.choice, 1)) {
    room[role + '_choice'] = {
      ids: body.choice.ids,
      allowOther: body.choice.allowOther,
      fixedVenue: body.choice.fixedVenue || null,
    };
    room.owner_vote = null;
    room.guest_vote = null;
  } else if (body.action === 'vote' && ['accept', 'reject'].includes(body.vote)) {
    if (presentRoom(current, role, edition).result?.state !== 'verified') return { status: 422 };
    room[role + '_vote'] = body.vote;
  } else if (body.action === 'revoke' && role === 'owner') {
    room.state = 'revoked';
    room.invite_hash = null;
    room.guest_hash = null;
    room.owner_choice = null;
    room.guest_choice = null;
    room.owner_vote = null;
    room.guest_vote = null;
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
  return room ? { ...room, owner_choice: parseChoice(room.owner_choice), guest_choice: parseChoice(room.guest_choice) } : null;
}

export async function createRoom(db, edition) {
  const id = randomHex(16);
  const host = randomHex(32);
  const invite = randomHex(32);
  const now = Date.now();
  const [, result] = await db.batch([
    db.prepare('DELETE FROM rooms WHERE id IN (SELECT id FROM rooms WHERE expires_at <= ? LIMIT 25)').bind(now),
    db.prepare('INSERT INTO rooms (id, owner_hash, invite_hash, category, region, edition, created_at, expires_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM rooms WHERE created_at >= ?) < ?')
      .bind(id, await digest(host), await digest(invite), edition.category, edition.slug, edition.week, now, now + ttl, now - 60000, 45),
  ]);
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
    "UPDATE rooms SET revision = ?, state = ?, invite_hash = ?, guest_hash = ?, owner_choice = ?, guest_choice = ?, owner_vote = ?, guest_vote = ? WHERE id = ? AND revision = ? AND state = 'open' AND expires_at > ?",
  ).bind(
    next.revision, next.state, next.invite_hash, next.guest_hash,
    JSON.stringify(next.owner_choice), JSON.stringify(next.guest_choice),
    next.owner_vote, next.guest_vote, current.id, current.revision, Date.now(),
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

import { categories, compareChoices, placePages, todayKorea, topicList, topicUrl, validChoice, verifiedPartners } from './catalog.js';
import { bundledRoomSnapshot, directoryEditions, legacyRoomEdition, liveEdition, targetForQuestion } from './edition-store.js';
import { restrictEdition } from './areas.js';
import { exploreModel } from './explore.js';
import { refreshOne, removeOldRevisions } from './refresh-worker.js';
import { commitRoom, createRoom, getRoom, joinRoom, nextRoomState, presentRoom, renewInvite, roomRole, sessionCookie } from './rooms.js';
import { appPage, directoryPage, errorPage, publicPage, roomPage } from './views.js';
import { explainComparison } from './provenance.js';
import { comparisonRecord, compareWeeks } from './week-comparison.js';
import { storyPaths } from './public-stories.js';

const maxPayload = 8192;
const baseHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};

function response(body, type, status, headers = {}) {
  return new Response(body, { status, headers: { ...baseHeaders, 'Content-Type': type, ...headers } });
}

function html(body, status = 200, privatePage = false) {
  return response(body, 'text/html; charset=utf-8', status, privatePage ? privateHeaders : { 'Cache-Control': 'public, max-age=300' });
}

const json = (body, status = 200, headers = {}) => response(JSON.stringify(body), 'application/json; charset=utf-8', status, { ...privateHeaders, ...headers });

const problems = {
  400: '입력을 다시 확인해 주세요.',
  403: '이 동작을 할 수 없는 링크예요.',
  404: '주소가 바뀌었거나 더 이상 열 수 없는 링크예요.',
  409: '방금 상태가 바뀌었어요. 새로 확인한 뒤 다시 시도해 주세요.',
  413: '선택 정보가 너무 길어요.',
  422: '선택한 이유나 범위를 다시 확인해 주세요.',
  429: '잠시 후 다시 열어 주세요.',
  503: '잠시 연결이 어려워요. 입력한 내용을 확인한 뒤 다시 시도해 주세요.',
};

const problem = (status) => json({ error: problems[status] || problems[503] }, status);

async function readJson(request) {
  const origin = request.headers.get('Origin');
  const type = request.headers.get('Content-Type')?.split(';', 1)[0];
  if (origin !== new URL(request.url).origin || type !== 'application/json') return { status: 403 };
  if (Number(request.headers.get('Content-Length')) > maxPayload) return { status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };
  const decoder = new TextDecoder();
  let length = 0;
  let input = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxPayload) {
      await reader.cancel();
      return { status: 413 };
    }
    input += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(input + decoder.decode());
    return body && typeof body === 'object' && !Array.isArray(body) ? { body } : { status: 400 };
  } catch {
    return { status: 400 };
  }
}

async function api(request, env, pathname) {
  const db = env.ROOM_DB;
  let body;
  if (request.method === 'POST') {
    const parsed = await readJson(request);
    if (parsed.status) return problem(parsed.status);
    body = parsed.body;
  }
  if (pathname === '/api/compare' && body) {
    const edition = await editionFromSelection(db, body);
    if (!edition || !validChoice(edition, body.choice, 2)) return problem(422);
    const result = { ...explainComparison(edition, compareChoices(edition, [body.choice])),
      savedComparison: comparisonRecord(edition, [body.choice]) };
    if (result.state === 'verified') return json(result);
    const alternatives = body.choice.ids.flatMap((keepId) => {
      const kept = { ...body.choice, ids: [keepId] };
      if (!validChoice(edition, kept, 1)) return [];
      const matches = verifiedPartners(edition, kept).filter(({ id }) => !body.choice.ids.includes(id));
      return matches.length ? [{ keepId, matches }] : [];
    });
    return json({ ...result, alternatives });
  }
  if (pathname === '/api/week-comparison' && body) {
    const result = await compareWeeks(db, body.saved);
    return result ? json(result) : problem(422);
  }
  if (pathname === '/api/suggestions' && body) {
    const edition = await editionFromSelection(db, body);
    if (!edition || !validChoice(edition, body.choice, 1)) return problem(422);
    return json(verifiedPartners(edition, body.choice, undefined, { limit: edition.questions.length }));
  }
  if (pathname === '/api/rooms' && body) {
    const edition = await editionFromSelection(db, body);
    if (!edition || !edition.questions.length) return problem(422);
    const snapshot = await bundledRoomSnapshot(edition);
    if (edition.revision === 'bundled' && !snapshot) return problem(503);
    const created = await createRoom(db, edition, snapshot);
    if (!created) return json({ error: '초대 요청이 많아요. 1분 뒤 다시 시도해 주세요.' }, 429, { 'Retry-After': '60' });
    const { id, host, invite, expiresAt } = created;
    return json({ id, invitePath: `/room/${id}#${invite}`, expiresAt }, 201,
      { 'Set-Cookie': sessionCookie(request, id, host) });
  }
  const match = pathname.match(/^\/api\/rooms\/([a-f0-9]{32})(?:\/(join|invite))?$/u);
  if (!match) return problem(404);
  const [, id, operation] = match;
  const room = await getRoom(db, id);
  if (!room) return problem(404);
  const role = await roomRole(request, room);

  if (operation === 'join' && body) {
    if (role || body.consent !== true) return problem(403);
    const guest = await joinRoom(db, room, body.invite);
    if (!guest) return problem(404);
    return json({ joined: true }, 200, { 'Set-Cookie': sessionCookie(request, id, guest) });
  }
  if (!role) return problem(404);
  if (operation === 'invite' && body && role === 'owner') {
    const invite = await renewInvite(db, room);
    return invite ? json({ invitePath: `/room/${id}#${invite}` }) : problem(409);
  }
  if (operation) return problem(404);
  const revoke = body?.action === 'revoke';
  if (revoke && role !== 'owner') return problem(403);
  const edition = revoke ? null : await editionInRoom(db, room);
  if (!edition && !revoke) {
    if (request.method === 'GET' && role === 'owner') return json({ revision: room.revision, editionUnavailable: true });
    return problem(503);
  }
  if (request.method === 'GET') return json(presentRoom(room, role, edition));
  if (body) {
    const next = nextRoomState(room, role, body, edition);
    if (next.status) return problem(next.status);
    if (!await commitRoom(db, room, next.room)) return problem(409);
    return json(next.room.state === 'revoked' ? { revoked: true } : presentRoom(next.room, role, edition));
  }
  return problem(404);
}

async function editionFromSelection(db, body) {
  const category = body.category || 'cafes';
  if (!Object.hasOwn(categories, category) || typeof body.region !== 'string'
    || (body.week != null && (typeof body.week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(body.week)))
    || (body.editionRevision != null && typeof body.editionRevision !== 'string')) return null;
  const edition = await liveEdition(db, category, body.region, { week: body.week, revision: body.editionRevision });
  return restrictEdition(edition, body.area);
}

async function editionInRoom(db, room) {
  const { category, region, edition: week, edition_revision: revision } = room;
  const edition = !revision || revision === 'bundled' ? legacyRoomEdition(category, region, week)
    : await liveEdition(db, category, region, { week, revision });
  return restrictEdition(edition, room.area_filter);
}

function robots(origin) {
  return `User-agent: *\nDisallow: /room/\nDisallow: /api/\nSitemap: ${origin}/sitemap.xml\n`;
}

function sitemap(origin) {
  const entries = ['/', ...storyPaths, '/brands/gahye', '/brands/limegrass', ...placePages().keys()];
  for (const category of Object.keys(categories)) {
    entries.push('/categories/' + category);
    for (const { slug, question } of topicList(category)) entries.push(topicUrl(category, slug), '/questions/' + question);
  }
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map((path) => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`;
}

export default {
  async scheduled(schedule, env, context) {
    if (schedule.cron === '17 18 * * *') {
      context.waitUntil(Promise.all([
        env.ROOM_DB.prepare('DELETE FROM rooms WHERE expires_at <= ?').bind(Date.now()).run(),
        removeOldRevisions(env.ROOM_DB),
      ]));
    } else if (schedule.cron === '* * * * *') context.waitUntil(refreshOne(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const area = url.searchParams.get('area');
    const privatePage = pathname.startsWith('/room/');
    try {
      if (pathname.startsWith('/api/')) return await api(request, env, pathname);
      if (!['GET', 'HEAD'].includes(request.method)) return html(errorPage(404, url), 404, privatePage);
      if (pathname === '/robots.txt') return response(robots(url.origin), 'text/plain; charset=utf-8', 200);
      if (pathname === '/sitemap.xml') return response(sitemap(url.origin), 'application/xml; charset=utf-8', 200);
      if (pathname === '/') {
        const today = todayKorea();
        const editions = await directoryEditions(env.ROOM_DB, today);
        return html(directoryPage(exploreModel(editions, url, today), url));
      }
      const location = pathname.match(/^\/regions\/([a-z0-9-]+)$/u);
      if (location) {
        const edition = restrictEdition(await liveEdition(env.ROOM_DB, 'cafes', location[1]), area);
        return edition ? html(appPage(edition, url)) : html(errorPage(404, url), 404);
      }
      const topic = pathname.match(/^\/topics\/([a-z]+)\/([a-z0-9-]+)$/u);
      if (topic) {
        const edition = restrictEdition(await liveEdition(env.ROOM_DB, topic[1], topic[2]), area);
        return edition ? html(appPage(edition, url)) : html(errorPage(404, url), 404);
      }
      if (privatePage) {
        const id = pathname.slice(6);
        const room = await getRoom(env.ROOM_DB, id);
        const role = room ? await roomRole(request, room) : null;
        const edition = role ? await editionInRoom(env.ROOM_DB, room) : null;
        if (role === 'guest' && !edition) return html(errorPage(503, url), 503, true);
        return html(roomPage(id, edition, role, url, role === 'owner' && !edition ? room.revision : undefined), 200, true);
      }
      const place = pathname.match(/^\/places\/([a-z]+)\/([a-z0-9-]+)\/([a-z0-9-]+)$/u);
      const question = pathname.match(/^\/questions\/([a-z0-9-]+)$/u);
      const questionTarget = question && targetForQuestion(question[1]);
      const active = place ? await liveEdition(env.ROOM_DB, place[1], place[2])
        : questionTarget ? await liveEdition(env.ROOM_DB, questionTarget.category, questionTarget.slug) : null;
      const edition = restrictEdition(active, area);
      if ((place || question) && area !== null && !edition) return html(errorPage(404, url), 404);
      const page = publicPage(url, edition);
      if (page) return html(page);
      return html(errorPage(404, url), 404);
    } catch {
      return pathname.startsWith('/api/') ? problem(503) : html(errorPage(503, url), 503, privatePage);
    }
  },
};

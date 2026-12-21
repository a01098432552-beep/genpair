import { categories, compareChoices, getEdition, placePages, topicList, topicUrl, validChoice, verifiedPartners } from './catalog.js';
import { commitRoom, createRoom, getRoom, joinRoom, nextRoomState, presentRoom, renewInvite, roomRole, sessionCookie } from './rooms.js';
import { appPage, errorPage, publicPage, roomPage } from './views.js';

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
    const edition = getEdition(body.region, body.week, undefined, body.category);
    if (!edition || !validChoice(edition, body.choice, 2)) return problem(422);
    return json(compareChoices(edition, [body.choice]));
  }
  if (pathname === '/api/suggestions' && body) {
    const edition = getEdition(body.region, body.week, undefined, body.category);
    if (!edition || !validChoice(edition, body.choice, 1)) return problem(422);
    return json(verifiedPartners(edition, body.choice));
  }
  if (pathname === '/api/rooms' && body) {
    const edition = getEdition(body.region, body.week, undefined, body.category);
    if (!edition || !edition.questions.length) return problem(422);
    const created = await createRoom(db, edition);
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
  const edition = getEdition(room.region, room.edition, undefined, room.category);
  if (!edition) return problem(503);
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
  if (request.method === 'GET') return json(presentRoom(room, role, edition));
  if (body) {
    const next = nextRoomState(room, role, body, edition);
    if (next.status) return problem(next.status);
    if (!await commitRoom(db, room, next.room)) return problem(409);
    return json(next.room.state === 'revoked' ? { revoked: true } : presentRoom(next.room, role, edition));
  }
  return problem(404);
}

function robots(origin) {
  return `User-agent: *\nDisallow: /room/\nDisallow: /api/\nSitemap: ${origin}/sitemap.xml\n`;
}

function sitemap(origin) {
  const entries = ['/', '/cases/gimpo', '/brands/gahye', '/brands/limegrass', ...placePages().keys()];
  for (const category of Object.keys(categories)) {
    entries.push('/categories/' + category);
    for (const { slug, question } of topicList(category)) entries.push(topicUrl(category, slug), '/questions/' + question);
  }
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map((path) => `<url><loc>${origin}${path}</loc></url>`).join('')}</urlset>`;
}

export default {
  async scheduled(_schedule, env, context) {
    context.waitUntil(env.ROOM_DB.prepare('DELETE FROM rooms WHERE expires_at <= ?').bind(Date.now()).run());
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const privatePage = pathname.startsWith('/room/');
    try {
      if (pathname.startsWith('/api/')) return await api(request, env, pathname);
      if (!['GET', 'HEAD'].includes(request.method)) return html(errorPage(404, url), 404, privatePage);
      if (pathname === '/robots.txt') return response(robots(url.origin), 'text/plain; charset=utf-8', 200);
      if (pathname === '/sitemap.xml') return response(sitemap(url.origin), 'application/xml; charset=utf-8', 200);
      if (pathname === '/') return html(appPage(getEdition('gg-gimpo'), url));
      const location = pathname.match(/^\/regions\/([a-z0-9-]+)$/u);
      if (location) {
        const edition = getEdition(location[1]);
        return edition ? html(appPage(edition, url)) : html(errorPage(404, url), 404);
      }
      const topic = pathname.match(/^\/topics\/([a-z]+)\/([a-z0-9-]+)$/u);
      if (topic) {
        const edition = getEdition(topic[2], undefined, undefined, topic[1]);
        return edition ? html(appPage(edition, url)) : html(errorPage(404, url), 404);
      }
      if (privatePage) {
        const id = pathname.slice(6);
        const room = await getRoom(env.ROOM_DB, id);
        const role = room ? await roomRole(request, room) : null;
        const edition = role ? getEdition(room.region, room.edition, undefined, room.category) : null;
        return html(roomPage(id, edition, role, url), 200, true);
      }
      const page = publicPage(url);
      if (page) return html(page);
      return html(errorPage(404, url), 404);
    } catch {
      return pathname.startsWith('/api/') ? problem(503) : html(errorPage(503, url), 503, privatePage);
    }
  },
};

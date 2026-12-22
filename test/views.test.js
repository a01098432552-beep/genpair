import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import editions from '../src/data/published-editions.json' with { type: 'json' };
import { getEdition, placePages, topicUrl } from '../src/catalog.js';
import { appPage, escape, publicPage, roomPage } from '../src/views.js';
import fixture from './fixtures/selection.json' with { type: 'json' };

const sources = (html) => [...html.matchAll(/<img src="(\/art\/[^"]+)"/gu)].map((match) => match[1]);

test('발행판의 첫 두 카드에는 서로 다른 로컬 일러스트를 렌더링한다', () => {
  for (const item of editions.editions) {
    const edition = getEdition(item.slug, item.week, editions, item.category);
    const html = appPage(edition, new URL(topicUrl(item.category, item.slug), 'https://genpair.test'));
    const spotlight = html.split('class="illustration-note"')[0];
    const images = sources(spotlight);
    assert.equal(images.length, Math.min(2, edition.questions.length), item.slug);
    assert.equal(new Set(images).size, images.length, item.slug);
    for (const image of sources(html)) assert.ok(existsSync(new URL('../public' + image, import.meta.url)), image);
    assert.doesNotMatch(html, /card-art|✦|가 소개\s*<span/u);
  }
});

test('카페의 주제 일러스트와 운영자가 정한 이미지를 유지하고 무관한 추가 카드는 글 카드가 된다', () => {
  const base = getEdition('gg-gimpo');
  const [first, second, extra] = base.questions;
  const edition = {
    ...base,
    questions: [
      { ...first, image: null, reason: '연못', model: '네이버 AI탭' },
      { ...second, image: '/art/cheongju-library.webp', reason: '책 읽기' },
      { ...extra, image: null, reason: '조용한 자리' },
    ],
  };
  const html = appPage(edition, new URL('https://genpair.test/'));
  assert.deepEqual(sources(html), ['/art/gimpo-pond.webp', '/art/cheongju-library.webp']);
  assert.match(html, /choice-card-compact/u);
  assert.match(html, /네이버 AI탭 원문/u);
  assert.match(html, /AI 답변 6개/u);
  assert.match(html, /삽화는 주제 예시예요/u);
});

test('자동 베이커리 카드에는 베이커리 일러스트를 사용한다', () => {
  const base = getEdition('gg-gimpo');
  const [first] = base.questions;
  const html = appPage({ ...base, questions: [{ ...first, image: null, reason: '베이커리' }] }, new URL('https://genpair.test/'));
  assert.deepEqual(sources(html), ['/art/bakery.webp']);
});

test('단독 시작 단추는 확인 가능한 범위에만 맞춰 보이고 친구 방에서는 보이지 않는다', () => {
  const base = getEdition('gg-gimpo');
  const url = new URL('https://genpair.test/');
  const widerOnly = { ...base, questions: fixture.questions, places: fixture.places };
  const wider = appPage(widerOnly, url);
  assert.match(wider, /data-starter-mode="others"/u);
  assert.match(wider, /data-start-next="gimpo-brunch">연못 \+ 브런치로 바로 찾기<\/button>/u);
  assert.doesNotMatch(wider, /한곳에서 함께 즐길 수 있어요/u);
  assert.doesNotMatch(wider, /data-starter-mode="initial"/u);
  const site = fixture.places[0];
  const anchored = { ...fixture.questions[0], id: 'on-site', venue: site.name, entityId: site.facts[0].entityId };
  const both = { ...widerOnly, questions: [...widerOnly.questions, anchored] };
  assert.match(appPage(both, url), /data-starter-mode="initial" hidden/u);
  const closure = { ...both, places: [{ ...site, closedWeekdays: [0, 1, 2, 3, 4, 5, 6] }] };
  assert.doesNotMatch(appPage(closure, url), /로 바로 찾기/u);
  assert.doesNotMatch(roomPage('fixture-room', both, 'owner', url), /data-starter-mode/u);
});

test('비공개 방에서 다음 방법으로 바로 가는 링크는 참여한 사람에게만 제공한다', () => {
  const edition = getEdition('gg-gimpo');
  const url = new URL('https://genpair.test/room/fixture-room');
  assert.match(roomPage('fixture-room', edition, 'guest', url), /id="room-result-jump" href="#result" hidden/u);
  assert.doesNotMatch(roomPage('fixture-room', null, null, url), /id="room-result-jump"/u);
});

test('김포 방의 앞쪽 추천 카드는 골고루 삽화를 보이고 예시 위치 링크는 선택되지 않는다', () => {
  const edition = getEdition('gg-gimpo');
  const url = new URL('https://genpair.test/room/fixture-room');
  const html = roomPage('fixture-room', edition, 'guest', url);
  const spotlight = html.split('<div class="card-grid room-spotlight">')[1].split('삽화는 주제 예시예요.')[0];
  assert.equal([...spotlight.matchAll(/data-choice="/gu)].length, 4);
  assert.equal([...spotlight.matchAll(/<img /gu)].length, 4);
  assert.match(html, /data-find-choice="gimpo-pond"/u);
  assert.match(html, /data-find-choice="gimpo-brunch"/u);
  assert.doesNotMatch(spotlight, /aria-pressed="true"/u);
});

test('매장 프로필로 확인한 조건은 AI 답변 원문과 다른 출처로 표시한다', () => {
  const base = getEdition('gg-gimpo');
  const [site] = fixture.places;
  const [fact] = site.facts;
  const source = { ...site.sources[0], title: '지도 매장 프로필 · · 검색에서 확인', checkedOn: '2026-01-01' };
  const official = { reason: '주차', entityId: fact.entityId, sourceIndex: 0, detail: '공개 지도 주차 정보', kind: 'official' };
  const card = { id: 'fixture-parking', venue: site.name, reason: '주차', source, kind: 'official', entityId: fact.entityId };
  const edition = { ...base, models: fixture.models, questions: [...fixture.questions, card],
    places: [{ ...site, sources: [source], facts: [...site.facts, official], mentionModels: [{ model: fact.model, modelId: fact.modelId }] }] };
  const html = appPage(edition, new URL('https://genpair.test/'));
  assert.match(html, /공개 자료에서 조건 확인/u);
  assert.match(html, /지도 매장 프로필 · 검색에서 확인/u);
  assert.match(html, /지점이 나온 GenRank 질문/u);
  assert.doesNotMatch(html, /공식 안내에서 확인|undefined 원문/u);
});

test('장소의 등록 정보는 원래 링크와 설명을 유지하고 제목의 중복 중점을 표시하지 않는다', () => {
  const edition = getEdition('jeonju');
  const place = edition.places.find(({ id }) => id === 'place-jeonju');
  const [original] = place.sources;
  const url = new URL('/places/cafes/jeonju/place-jeonju', 'https://genpair.test');
  const html = publicPage(url, edition);
  assert.match(html, /미곡로스터리 매장 채널 · 업체 등록 정보\(검색에서 확인\)/u);
  assert.ok(html.includes(`href="${original.url}"`));
  assert.ok(html.includes(original.detail));
  assert.ok((original.title || original.label).includes('· ·'));
});

test('지역과 주제의 장소 안내 필터는 현재 영업 여부를 약속하지 않는다', () => {
  const url = new URL('https://genpair.test/');
  const regional = appPage(getEdition('gg-gimpo'), url);
  const national = appPage(getEdition('dining-best-buffet', undefined, undefined, 'dining'), url);
  assert.match(regional, /id="region-reviewed" type="checkbox"> 장소 안내가 있는 지역만 보기/u);
  assert.match(national, /id="region-reviewed" type="checkbox"> 장소 안내가 있는 주제만 보기/u);
  assert.doesNotMatch(regional, /근거를 확인한 사례만 보기|오늘 운영하는 곳만 보기/u);
});

test('장소 상세 제목과 설명은 해당 질문으로 구분된다', () => {
  const titles = new Set();
  for (const item of placePages().values()) {
    const edition = getEdition(item.slug, item.week, undefined, item.category);
    const html = publicPage(new URL(item.url, 'https://genpair.test'));
    const title = html.match(/<title>([^<]+)<\/title>/u)?.[1];
    const copy = html.match(/<meta name="description" content="([^"]+)"/u)?.[1];
    const question = escape(edition.questionText.trim());
    assert.ok(title?.includes(question), item.url);
    assert.ok(copy?.includes(question), item.url);
    assert.ok(!titles.has(title), item.url);
    titles.add(title);
  }
});

test('초기 HTML에서 질문과 사례별 공유 카드가 구별되고 비공개 방에는 공유 메타가 없다', async () => {
  const { default: worker } = await import('../src/worker.js');
  const exact = {
    '/regions/gg-gimpo': '/og/questions/cafes/gg-gimpo.jpg',
    '/regions/gg-yongin': '/og/questions/cafes/gg-yongin.jpg',
    '/cases/gimpo': '/og/cases/gimpo.jpg',
    '/cases/changes': '/og/cases/changes.jpg',
  };
  for (const [path, preview] of Object.entries(exact)) {
    const origin = 'https://genpair.test';
    const response = await worker.fetch(new Request(origin + path), {});
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.ok(html.includes(`property="og:image" content="${origin + preview}"`));
    assert.ok(html.includes(`rel="canonical" href="${origin + path}"`));
  }
  assert.doesNotMatch(roomPage('fixture-room', getEdition('gg-gimpo'), 'guest', new URL('https://genpair.test/room/fixture-room')), /property="og:image"/u);
});

test('장소와 브랜드는 다른 공유 그림을 쓰며 새 판에만 있는 장소·질문은 주제 그림으로 표시한다', () => {
  const origin = 'https://genpair.test';
  const sample = placePages().keys().next().value;
  const html = publicPage(new URL(sample, origin));
  assert.ok(html.includes(`property="og:image" content="${origin}/og${sample}.jpg"`));
  for (const route of ['/brands/gahye', '/brands/limegrass']) {
    assert.match(publicPage(new URL(route, origin)), new RegExp(`content="${origin}/og${route}.jpg"`, 'u'));
  }
  const base = getEdition('gg-gimpo');
  const place = { ...base.places[0], id: 'new-venue' };
  const newPlace = publicPage(new URL('/places/cafes/gg-gimpo/new-venue', origin), { ...base, places: [place] });
  const newQuestion = appPage({ ...base, slug: 'new-topic' }, new URL('/regions/new-topic', origin));
  for (const page of [newPlace, newQuestion]) assert.match(page, /property="og:image" content="https:\/\/genpair\.test\/art\//u);
  const categoryDescriptions = ['cafes', 'dining', 'culture', 'outdoor', 'show', 'camp'].map((category) =>
    publicPage(new URL(`/categories/${category}`, origin)).match(/name="description" content="([^"]+)"/u)?.[1]);
  assert.equal(new Set(categoryDescriptions).size, 6);
});

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import editions from '../src/data/published-editions.json' with { type: 'json' };
import { getEdition, placePages, topicUrl } from '../src/catalog.js';
import { appPage, escape, publicPage } from '../src/views.js';

const sources = (html) => [...html.matchAll(/<img src="([^"]+)"/gu)].map((match) => match[1]);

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
  assert.match(html, /AI 6종/u);
  assert.match(html, /삽화는 주제 예시예요/u);
});

test('자동 베이커리 카드에는 베이커리 일러스트를 사용한다', () => {
  const base = getEdition('gg-gimpo');
  const [first] = base.questions;
  const html = appPage({ ...base, questions: [{ ...first, image: null, reason: '베이커리' }] }, new URL('https://genpair.test/'));
  assert.deepEqual(sources(html), ['/art/bakery.webp']);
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

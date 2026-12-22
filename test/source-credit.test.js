import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../src/worker.js';

const origin = 'https://genpair.test';
const get = (path) => worker.fetch(new Request(new URL(path, origin)), {});
const main = (html) => html.match(/<main\b[\s\S]*?<\/main>/u)?.[0];

test('홈의 대표 김포 카드 근처에서 같은 측정 주와 정확한 질문 출처를 읽는다', async () => {
  const html = await (await get('/')).text();
  const feature = html.match(/<section class="first-case"[\s\S]*?<\/section>/u)?.[0];
  assert.match(feature, /href="https:\/\/www\.genrank\.com\/ko-kr\/q\/places-cafes--gg-gimpo"[^>]*>출처: GenRank\.com<\/a>/u);
  assert.match(feature, /12월 20일 측정 주/u);
  assert.match(feature, /class="source-credit"[^>]*>출처: GenRank\.com<\/a>/u);
});

test('좁은 화면에서 조건 두 개의 설명과 수치를 분리해 표시할 수 있다', async () => {
  const html = await (await get('/cases/gimpo')).text();
  assert.match(html, /class="story-counts"[^>]*><li><span>연못을 말한 답<\/span><strong>3개<\/strong><\/li><li><span>브런치를 말한 답<\/span><strong>2개<\/strong><\/li>/u);
});

test('검수 수치가 행동보다 먼저 나오고, 기관 보완과 한 답 동시 확인 사례는 구별한다', async () => {
  const gimpo = await (await get('/cases/gimpo')).text();
  let offset = 0;
  for (const item of ['출처: GenRank.com', '<h1>가혜리</h1>', 'class="story-counts"', '두 조건을 함께 설명한 답변은 0개',
    '덕포진로103번길 84', '방문일 운영은 별도 확인', '지도 보기', '약속 문구 복사', '처음 고른 두 카페', 'AI 답변 6개 중 5개가 이 장소를 소개']) {
    const next = gimpo.indexOf(item, offset);
    assert.ok(next >= offset, item);
    offset = next + item.length;
  }
  const official = await (await get('/cases/layeon')).text();
  assert.match(official, /공개 안내로 확인했어요/u);
  assert.doesNotMatch(official, /한 답엔 없던 조합|두 조건을 함께 설명한 답변은 0개/u);
  const sameAnswer = await (await get('/cases/seoul-mapo')).text();
  assert.match(sameAnswer, /Google AI 개요<\/strong>의 답변에도 두 조건이 함께 있어요/u);
  assert.doesNotMatch(sameAnswer, /한 답엔 없던 조합|두 조건을 함께 설명한 답변은 0개/u);
});

test('천안과 용인의 두 주 비교에서 각 원문, 두 측정 주, 측정 방법 차이를 확인한다', async () => {
  const html = await (await get('/cases/changes')).text();
  const articles = [...html.matchAll(/<article class="weekly-story">[\s\S]*?<\/article>/gu)].map(([article]) => article);
  assert.equal(articles.length, 2);
  for (const [index, slug] of ['cheonan', 'gg-yongin'].entries()) {
    const article = articles[index];
    assert.match(article, new RegExp(`href="https://www\\.genrank\\.com/ko-kr/q/places-cafes--${slug}"[^>]*>출처: GenRank\\.com<`, 'u'));
    assert.match(article, /2026-12-13<\/time> 측정 주/u);
    assert.match(article, /2026-12-20<\/time> 측정 주/u);
  }
  assert.match(html, /두 주의 측정 방법 버전이 달라요/u);
});

test('사이트맵에 있는 공개 본문에서는 출처·질문 원문·측정 주를 확인할 수 있다', async () => {
  const sitemap = await (await get('/sitemap.xml')).text();
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(([, url]) => new URL(url).pathname);
  assert.ok(paths.length >= 823);
  const missing = [];
  for (const path of paths) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    const body = main(await response.text());
    if (!body?.includes('출처: GenRank.com') || !body.includes('https://www.genrank.com/ko-kr/q/') || !body.includes('측정 주')) missing.push(path);
  }
  assert.deepEqual(missing, []);
});

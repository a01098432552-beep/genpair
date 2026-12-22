import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExploreWindow, compileExploreSummary, exploreWindowDay } from '../src/explore-summary.js';
import published from '../src/data/published-editions.json' with { type: 'json' };

const dayMs = 86_400_000;

test('161개 질문의 날짜별 요약은 같은 기간의 직접 계산과 일치한다', () => {
  assert.equal(published.editions.length, 161);
  const days = Array.from({ length: 42 }, (_, offset) => new Date(Date.parse(published.latestWeek) + offset * dayMs).toISOString().slice(0, 10));
  for (const edition of published.editions) {
    const window = buildExploreWindow(edition, published.latestWeek);
    for (const day of days) {
      assert.deepEqual(exploreWindowDay(window, day), compileExploreSummary(edition, day), `${edition.slug} ${day}`);
    }
  }
});

test('정기 휴무와 겨울 기한을 넘긴 날짜의 지역별 요약을 이전 상태로 재사용하지 않는다', () => {
  const edition = published.editions.find((item) => item.slug === 'sports-best-general-7');
  const window = buildExploreWindow(edition, '2027-02-25');
  for (const day of ['2027-02-25', '2027-03-01', '2027-03-02', '2027-03-09']) {
    assert.deepEqual(exploreWindowDay(window, day), compileExploreSummary(edition, day));
  }
  const after = exploreWindowDay(window, '2027-03-02');
  assert.ok(!after.matches.some(({ name }) => ['비발디파크', '엘리시안 강촌'].includes(name)));
  assert.equal(exploreWindowDay(window, '2027-04-09'), null);
});

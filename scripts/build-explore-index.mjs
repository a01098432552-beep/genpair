import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { categories, getEdition, topicList } from '../src/catalog.js';
import { buildExploreWindow, editionKey } from '../src/explore-summary.js';
import bundled from '../src/data/published-editions.json' with { type: 'json' };

const dayCount = 42;
export function makeExploreIndex(source) {
  const from = source.latestWeek;
  const editions = Object.keys(categories).flatMap((category) => topicList(category, source)
    .map(({ slug, week }) => getEdition(slug, week, source, category)));
  const pairs = editions.map((edition) => {
    const { series, states } = buildExploreWindow(edition, from);
    return [editionKey(edition), { week: edition.week, series, states }];
  });
  return { from, bundleRevision: source.exploreRevision, byEdition: Object.fromEntries(pairs) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = makeExploreIndex(bundled);
  await writeFile(new URL('../src/data/explore-index.json', import.meta.url), JSON.stringify(index) + '\n');
  console.log(`${Object.keys(index.byEdition).length}개 질문 · ${dayCount}일 탐색 요약`);
}

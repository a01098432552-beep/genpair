import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bundled from '../src/data/published-editions.json' with { type: 'json' };

const key = ({ category, slug, week }) => `${category}/${slug}/${week}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function makeLegacyRoomArchive(previous, current) {
  assert.match(current.exploreRevision || '', /^[0-9a-f]{16}$/u, 'Expected a generated release revision');
  const newer = new Map(current.editions.map((edition) => [key(edition), edition]));
  const editions = Object.fromEntries(previous.editions.map((edition) => {
    const selected = newer.get(key(edition));
    const { questions, places, ...metadata } = edition;
    if (!selected) return [key(edition), { snapshot: edition }];
    const { questions: newCards, places: newPlaces, ...newMetadata } = selected;
    if (!same(metadata, newMetadata)) return [key(edition), { snapshot: edition }];
    const delta = {};
    if (!same(questions, newCards)) {
      if (newCards.length >= questions.length && same(questions, newCards.slice(0, questions.length))) delta.cardCount = questions.length;
      else delta.questions = questions;
    }
    if (!same(places, newPlaces)) {
      if (places.length !== newPlaces.length) delta.places = places;
      else delta.placePatches = places.flatMap((place, index) => same(place, newPlaces[index]) ? [] : [[index, place]]);
    }
    return [key(edition), Object.keys(delta).length ? delta : null];
  }));
  assert.equal(Object.keys(editions).length, previous.editions.length);
  return { basedOn: current.exploreRevision, editions, ...(same(previous.regions, current.regions) ? {} : { regions: previous.regions }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const previous = JSON.parse(await readFile(new URL('../../published-baseline-3097e73.json', import.meta.url), 'utf8'));
  const archive = makeLegacyRoomArchive(previous, bundled);
  await writeFile(new URL('../src/data/legacy-room-archive.json', import.meta.url), JSON.stringify(archive) + '\n');
  console.log(`${Object.keys(archive.editions).length}개 옛 질문 중 ${Object.values(archive.editions).filter(Boolean).length}개에 복원 자료를 저장했습니다.`);
}

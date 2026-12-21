import { lstat, mkdir, mkdtemp, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import publicEdition from '../src/data/published-editions.json' with { type: 'json' };
import { createReader } from './genrank-reader.mjs';

const loader = {
  cafes: ['places-cafes'], camp: ['places-campsites'], dining: ['places-dining', 'places-dining-korean', 'places-dining-western', 'places-dining-japanese', 'places-dining-chinese', 'services-restaurant-brands'],
  culture: ['events-cultural', 'places-cultural'], outdoor: ['places-entertainment', 'places-travel-attractions', 'places-travel-beaches', 'places-travel-mountains', 'places-sports'],
  show: ['events-entertainment'],
};
const isoDate = /^\d{4}-\d{2}-\d{2}$/u;
const slugPattern = /^[a-z0-9-]+$/u;
const appRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function completeRuns(data, scope) {
  return data.runs.filter((run) => run.scope === scope && run.status === 'completed'
    && run.questions_completed === run.questions_total && isoDate.test(run.week_start))
    .map((run) => run.week_start).sort().reverse();
}

function pickQuestion(data, slug, regionId) {
  return data.questions.find((question) => question.slug === slug && question.status === 'active'
    && (question.region_id || null) === regionId);
}

async function main() {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, probe: { type: 'boolean' }, week: { type: 'string' } },
    allowPositionals: false, strict: true,
  });
  if (!values.out) throw new Error('사용법: node scripts/collect-edition.mjs --out <새 비공개 폴더> [--probe] [--week YYYY-MM-DD]');
  const out = path.resolve(values.out);
  const relative = path.relative(appRoot, out);
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('원본 저장 폴더는 공개 앱 폴더 밖이어야 합니다.');
  }
  if (values.week && !isoDate.test(values.week)) throw new Error('측정 주는 YYYY-MM-DD로 지정하세요.');
  const client = createReader({ key: process.env.GENRANK_API_KEY, limit: values.probe ? 6 : 360 });
  await mkdir(path.dirname(out), { recursive: true });
  const resolved = path.join(await realpath(path.dirname(out)), path.basename(out));
  const actualRelative = path.relative(await realpath(appRoot), resolved);
  if (!actualRelative || (!actualRelative.startsWith('..' + path.sep) && !path.isAbsolute(actualRelative))) {
    throw new Error('실제 원본 경로가 공개 앱 폴더 안을 가리킵니다.');
  }
  const existing = await lstat(resolved).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) throw new Error('기존 원본을 보호하도록 다른 새 폴더를 지정해 주세요.');
  const { request } = client;
  const dateRuns = await request('runs', { scope: 'regional', weeks: 3 });
  const nationalRuns = values.probe ? null : await request('runs', { scope: 'national', weeks: 3 });
  const regionalWeeks = completeRuns(dateRuns, 'regional');
  const nationalWeeks = nationalRuns ? completeRuns(nationalRuns, 'national') : regionalWeeks;
  const week = values.week || regionalWeeks.find((value) => nationalWeeks.includes(value));
  if (!week || !regionalWeeks.includes(week) || !nationalWeeks.includes(week)) throw new Error('지정 주는 모든 필요한 범위에서 완료되지 않았습니다.');
  const regions = await request('regions');
  const stage = await mkdtemp(path.join(path.dirname(resolved), '.genpair-'));
  await mkdir(path.join(stage, 'catalog'));
  async function save(relativeFilename, value) {
    await writeFile(path.join(stage, relativeFilename), JSON.stringify(value), { encoding: 'utf8', flag: 'wx' });
  }
  await save('regions.json', regions);
  await save('runs.json', dateRuns);
  if (nationalRuns) await save('catalog/runs-national.json', nationalRuns);
  let results = 0;
  let answers = 0;

  async function collect(question, region, relativeFilename) {
    const { slug, id } = question;
    if (!slugPattern.test(slug)) throw new Error('잘못된 질문 주소를 수집 목록에서 발견했습니다.');
    const payload = await request(`questions/${slug}/results`, { week, ...(region ? { region_id: region.id } : {}) });
    if (payload.week_start !== week || payload.question.id !== id || payload.question.slug !== slug
      || (payload.question.region_id || null) !== (region?.id || null)
      || payload.models.length === 0 || payload.responses.some((answer) => answer.week_start !== week || answer.status !== 'ok')
      || payload.responses.length !== payload.models.length) throw new Error('목록과 일치하는 완료 답변을 받지 못했습니다.');
    await save(relativeFilename, payload);
    results += 1;
    answers += payload.responses.length;
  }

  for (const category of values.probe ? ['cafes'] : ['cafes', 'camp']) {
    const [key] = loader[category];
    if (category === 'camp') await mkdir(path.join(stage, category));
    const covered = regions.regions.filter((region) => region.leaves?.some((leaf) => leaf.key === key && leaf.published === true));
    const chosen = values.probe ? covered.filter((region) => ['gg-gimpo', 'gg-yongin'].includes(region.slug)) : covered;
    if (chosen.length < (values.probe ? 2 : category === 'cafes' ? 75 : 46)) throw new Error('공개 지역 목록이 기존 탐색 범위를 충족하지 않습니다.');
    for (const region of chosen) {
      if (!slugPattern.test(region.slug)) throw new Error('잘못된 지역 주소를 수집 목록에서 발견했습니다.');
      const list = await request(`categories/${key}/questions`, { region_id: region.id });
      await save(`catalog/${key}--${region.slug}.json`, list);
      const question = pickQuestion(list, `${key}--${region.slug}`, region.id);
      if (!question) throw new Error('출판 목록에서 활성 지역 질문을 찾지 못했습니다.');
      await collect(question, region, `${category === 'cafes' ? '' : 'camp/'}${region.slug}.json`);
    }
  }

  if (!values.probe) {
    const lists = new Map();
    for (const category of ['dining', 'culture', 'outdoor', 'show']) {
      await mkdir(path.join(stage, category));
      for (const key of loader[category]) {
        if (!lists.has(key)) {
          const data = await request(`categories/${key}/questions`);
          lists.set(key, data);
          await save(`catalog/${key}.json`, data);
        }
      }
      const slugs = [...new Set(publicEdition.editions.filter((item) => item.category === category).map((item) => item.question))];
      for (const slug of slugs) {
        const question = loader[category].map((key) => pickQuestion(lists.get(key), slug, null)).find(Boolean);
        if (!question) throw new Error('활성 전국 질문을 찾지 못했습니다.');
        await collect(question, null, `${category}/${slug}.json`);
      }
    }
  }
  await rename(stage, resolved);
  console.log(`${week} 완료 · GenRank GET ${client.count()}건 · 질문 ${results}개 · 모델 답변 ${answers}개`);
  if (values.probe) console.log('검사용 두 질문만 저장했습니다. 배포용 지역판은 업데이트하지 않습니다.');
}

main().catch((error) => {
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || error.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') {
    console.error('지원하지 않는 인수가 있습니다. 키는 명령 인자로 받지 않습니다.');
  } else if (error instanceof SyntaxError || !error.message) {
    console.error('요청 결과 또는 실행 구성을 확인해 주세요.');
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});

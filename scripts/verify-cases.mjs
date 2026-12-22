import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { caseComparisonDate, reviewedCaseClassification, runReviewedCase } from '../src/case-comparison.js';
import { reviewedCases } from '../src/data/reviewed-cases.js';
import { aliases, normalize } from '../src/edition-evidence.js';
import { editionTarget } from '../src/edition-store.js';
import { completeQuestion, measuredDigest } from '../src/refresh-edition.js';

async function loadMeasurement(folder, fixture) {
  const { category, slug, question, week } = fixture;
  const flatName = `${week}-${category}-${slug}.json`;
  const collectorName = category === 'cafes' ? `${slug}.json` : join(category, `${question}.json`);
  for (const filename of [flatName, collectorName]) {
    try {
      return JSON.parse((await readFile(join(folder, filename), 'utf8')).replace(/^\uFEFF/u, ''));
    } catch (error) {
      if (error.code !== 'ENOENT') return null;
    }
  }
  return null;
}

async function verifyMeasurement(folder, fixture, compared) {
  const raw = await loadMeasurement(folder, fixture);
  if (!raw) return { status: 'input-file-unreadable' };
  const target = editionTarget(fixture.category, fixture.slug);
  if (!target || !completeQuestion(target, raw, fixture.week)) return { status: 'question-week-or-models-mismatch' };
  const { edition, result } = compared;
  if (await measuredDigest(raw) !== edition.measuredDigest) return { status: 'measurement-digest-mismatch' };

  const models = new Set(raw.models.map(({ model_id }) => aliases[model_id]));
  const entityAnswers = raw.responses.filter(({ entities }) => entities.some(({ id }) => id === fixture.entityId));
  const entityModels = new Set(entityAnswers.map(({ model_id }) => model_id));
  if (models.size !== edition.models.length || !edition.models.every((name) => models.has(name))
    || entityModels.size !== result.place.mentionModels.length
    || !result.place.mentionModels.every(({ modelId }) => entityModels.has(modelId))) return { status: 'entity-or-models-mismatch' };

  const cardsMatch = result.selected.every(({ entityId, modelId }) => raw.responses.some((answer) =>
    (!modelId || answer.model_id === modelId) && answer.entities.some(({ id }) => id === entityId)));
  if (!cardsMatch) return { status: 'selection-entity-or-model-mismatch' };

  const placeName = normalize(result.place.name);
  const knownTextOnly = raw.responses.filter(({ model_id, response_text }) => !entityModels.has(model_id)
    && fixture.textOnlyModels?.includes(aliases[model_id]) && normalize(response_text).includes(placeName))
    .map(({ model_id }) => aliases[model_id]);
  if (knownTextOnly.length !== (fixture.textOnlyModels?.length || 0)) return { status: 'text-only-annotation-mismatch' };
  return { status: 'matches', ...(knownTextOnly.length ? { textOnlyModels: knownTextOnly } : {}) };
}

async function main() {
  const { values } = parseArgs({ options: { input: { type: 'string' } } });
  const cases = [];
  for (const fixture of reviewedCases) {
    const compared = runReviewedCase(fixture);
    const reviewed = compared?.reviewed;
    const input = reviewed && values.input !== undefined ? await verifyMeasurement(values.input, fixture, compared) : null;
    const row = { id: fixture.id, question: fixture.question, week: fixture.week, ...(input ? { input } : {}) };
    if (!reviewed || (input && input.status !== 'matches')) {
      row.classification = 'unconfirmed';
      process.exitCode = 1;
    } else {
      Object.assign(row, { classification: reviewedCaseClassification(reviewed), place: compared.result.place.name,
        coverage: reviewed.coverage, counts: reviewed.counts, reasonModels: reviewed.reasonModels,
        sharedAnswerModels: reviewed.sharedAnswerModels });
    }
    cases.push(row);
  }
  console.log(JSON.stringify({ comparisonDate: caseComparisonDate, cases }, null, 2));
}

main().catch(() => {
  console.error('실행 방법은 node scripts/verify-cases.mjs [--input <비공개 수집 폴더>]입니다.');
  process.exitCode = 1;
});

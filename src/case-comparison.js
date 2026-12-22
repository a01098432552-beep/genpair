import { compareChoices, getEdition } from './catalog.js';
import { reviewedAnswerEvidence } from './provenance.js';
import bundle from './data/published-editions.json' with { type: 'json' };

export const caseComparisonDate = '2026-12-23';

export function runReviewedCase(fixture) {
  const bundled = getEdition(fixture.slug, fixture.week, bundle, fixture.category);
  if (!bundled) return null;
  const edition = { ...bundled, revision: 'bundled', contentVersion: bundle.exploreRevision };
  const choices = [{ ids: fixture.ids, allowOther: true }];
  const result = compareChoices(edition, choices, caseComparisonDate);
  return { edition, choices, result, reviewed: reviewedAnswerEvidence(edition, result, fixture) };
}

export function reviewedCaseClassification(reviewed) {
  if (!reviewed) return 'unconfirmed';
  if (reviewed.sharedAnswerModels.length) return 'same-answer';
  return reviewed.coverage === 'complete' && Object.values(reviewed.counts.byReason).every((count) => count > 0)
    ? 'split-answers' : 'public-source';
}

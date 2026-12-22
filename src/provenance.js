import { publicEvidenceSource } from './catalog.js';
import { aliases, normalize } from './edition-evidence.js';
import { reviewedCases } from './data/reviewed-cases.js';

const distinct = (values) => [...new Set(values.filter(Boolean))];
const sourceLink = (source) => ({ url: source.url, title: source.title || source.label, checkedOn: source.checkedOn });
const auditedModels = new Set(Object.values(aliases));

export function reviewedAnswerEvidence(edition, result, audit) {
  const { selected, evidenceGroups, place } = result;
  if (result.state !== 'verified' || edition.status !== 'complete' || audit.week !== edition.week
    || audit.digest !== edition.measuredDigest || audit.question !== edition.question
    || audit.category !== edition.category || audit.slug !== edition.slug || place?.id !== audit.place
    || !place.entityRef || !audit.entityId.startsWith(place.entityRef) || !Array.isArray(place.mentionModels)
    || selected?.length !== audit.ids.length || !audit.ids.every((id) => selected.some((card) => card.id === id))
    || !audit.reasons.every((reason) => selected.some((card) => normalize(card.reason) === normalize(reason)))
    || evidenceGroups?.length !== audit.reasons.length
    || evidenceGroups.some((facts) => !facts.length || facts.some(({ entityId }) => entityId !== audit.entityId))) return null;

  if (!Array.isArray(edition.models)) return null;
  const answers = new Set(edition.models);
  if (edition.models.length !== answers.size || answers.size !== auditedModels.size
    || ![...answers].every((model) => auditedModels.has(model))) return null;
  if (!place.mentionModels.every((entry) => entry && Object.hasOwn(aliases, entry.modelId)
    && aliases[entry.modelId] === entry.model && answers.has(entry.model))) return null;
  const mentions = new Set(place.mentionModels.map(({ model }) => model));
  if (!mentions.size || mentions.size !== place.mentionModels.length) return null;

  const reasonModels = Object.fromEntries(audit.reasons.map((reason) => [reason,
    distinct(audit.reasonModels[reason]).filter((model) => answers.has(model) && mentions.has(model)),
  ]));
  // An unmatched manual observation invalidates coverage. It must never become an inferred zero.
  if (audit.reasons.some((reason) => reasonModels[reason].length !== audit.reasonModels[reason].length)) return null;
  const sharedAnswerModels = reasonModels[audit.reasons[0]].filter((model) => reasonModels[audit.reasons[1]].includes(model));
  const byReason = Object.fromEntries(audit.reasons.map((reason) => [reason, reasonModels[reason].length]));
  return { reasonModels, sharedAnswerModels, coverage: audit.coverage || 'complete',
    counts: { answers: answers.size, mentions: mentions.size, together: sharedAnswerModels.length, byReason },
  };
}

export function explainComparison(edition, result) {
  if (!result) return result;
  const origins = (result.selected || []).map((card) => ({ venue: card.venue, reason: card.reason,
    entityId: card.entityId, answerModel: card.kind === 'official' ? null : card.model,
    publicSource: card.kind === 'official' && publicEvidenceSource(card.source) ? sourceLink(card.source) : null,
  }));
  const conditions = (result.evidenceGroups || []).map((facts, index) => ({ reason: origins[index].reason,
    answerModels: distinct(facts.map((fact) => fact.kind === 'official' ? null : fact.model)),
    publicSources: [...new Map(facts.filter((fact) => fact.kind === 'official')
      .map((fact) => result.place.sources[fact.sourceIndex]).filter(publicEvidenceSource)
      .map((source) => [source.url, sourceLink(source)])).values()],
  }));
  const candidate = result.state === 'verified' ? result.place : null;
  const audit = candidate && reviewedCases.find((check) => check.digest === edition.measuredDigest && check.place === candidate.id);
  const reviewed = audit && reviewedAnswerEvidence(edition, result, audit);
  const sharedAnswerModels = reviewed?.sharedAnswerModels
    ?? (conditions[0]?.answerModels || []).filter((model) => conditions[1]?.answerModels.includes(model));
  const issue = result.state === 'duplicate' ? 'duplicate' : result.incompatible ? 'incompatible'
    : result.availability?.state === 'regular-closure' ? 'regular-closure' : result.state === 'verified' ? null
    : result.availability?.state === 'venue-review' ? 'venue-review'
    : result.availability?.state === 'outside-period' ? 'outside-period' : result.canExpand ? 'chosen-places' : 'missing-proof';
  return { ...result, provenance: {
    week: edition.week, questionUrl: edition.sourceUrl, origins, conditions, sharedAnswerModels, issue,
    destinationModels: distinct(candidate?.mentionModels?.map((entry) => entry?.model) || []),
    ...(reviewed?.coverage === 'complete' ? { review: reviewed.counts } : {}),
    ...(reviewed ? { reviewedOn: audit.reviewedOn, reasonModels: reviewed.reasonModels } : {}),
  } };
}

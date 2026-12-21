const key = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function uniqueReasonCards(cards) {
  const names = new Set();
  const targets = new Set();
  return cards.filter(({ venue, reason, entityId }) => {
    const why = key(reason);
    const name = key(venue) + '\0' + why;
    const target = entityId ? entityId + '\0' + why : null;
    if (names.has(name) || (target && targets.has(target))) return false;
    names.add(name);
    if (target) targets.add(target);
    return true;
  });
}

export function orderSpotlight(cards, reviewedCount) {
  if (cards.length < 2) return cards;
  const [first, second, ...rest] = cards;
  const distinctReason = (card) => key(card.reason) !== key(first.reason);
  const distinctPlace = (card) => key(card.venue) !== key(first.venue);
  if (distinctReason(second) && (reviewedCount >= 2 || distinctPlace(second))) return cards;

  const candidates = cards.slice(1).map((card, offset) => ({ card, index: offset + 1 }))
    .filter(({ card }) => distinctReason(card));
  const reviewed = candidates.filter(({ index }) => index < reviewedCount);
  const preferred = reviewed.find(({ card }) => distinctPlace(card)) || reviewed[0]
    || candidates.find(({ card }) => distinctPlace(card)) || candidates[0];
  if (!preferred || preferred.index === 1) return cards;
  return [first, preferred.card, second, ...rest.filter((_, offset) => offset + 2 !== preferred.index)];
}

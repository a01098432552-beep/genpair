const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const removeLinks = (value) => value.replace(/https?:\/\/[^\s)]+/g, '');

export function verifyExcerpt(response, entityRef, proof) {
  if (!entityRef || entityRef.length < 8 || !Array.isArray(proof) || ![2, 3].includes(proof.length)
    || proof.some((part) => typeof part !== 'string' || normalize(part).length < 2)) return null;
  const identities = response.entities.filter((entity) => entity.id.startsWith(entityRef));
  if (identities.length !== 1) return null;
  const [entity] = identities;
  const [heading, evidence, venueName] = proof.map(normalize);
  const accompanying = venueName ? response.entities.filter((item) => normalize(item.name) === venueName) : [];
  if (venueName && accompanying.length !== 1) return null;
  const competitorNames = response.entities.filter((item) => item.id !== entity.id && item.id !== accompanying[0]?.id)
    .map((item) => normalize(item.name)).filter((value) => value.length > 2);
  const lines = response.response_text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = removeLinks(lines[i]);
    const normalized = normalize(line);
    if (!normalized.includes(heading)) continue;
    const anchored = normalized.startsWith(heading) || /^\s*(?:#{1,6}|[-*+]\s|\d+[.)]|\|)/u.test(line);
    if (!anchored || competitorNames.some((competitor) => normalized.includes(competitor))) continue;
    const enough = (span) => span.includes(evidence) && (!venueName || span.includes(venueName));
    if (enough(normalized)) return entity.id;
    let span = normalized;
    let reviewed = 0;
    for (const nextLine of lines.slice(i + 1, i + 10)) {
      const current = normalize(removeLinks(nextLine));
      if (!current) continue;
      if (++reviewed > 4) break;
      const detailsField = /^\s*[-*+]\s+\*{0,2}(?:특징|추천\s*(?:메뉴|이유|포인트)|주요\s*(?:정보|특징|작품)|내용|위치|장소|기간|주소|비용|관람료|운영|메뉴)(?:\s*\/\s*[\p{L}]+)?\s*(?::|：)/u.test(nextLine);
      if (/^\s*#{1,6}\s/u.test(nextLine)
        || (!detailsField && /^\s{0,1}(?:[-*+]\s|\d+[.)]\s|\|)/u.test(nextLine))
        || competitorNames.some((competitor) => current.includes(competitor))) break;
      span += current;
      if (enough(span)) return entity.id;
    }
  }
  return null;
}

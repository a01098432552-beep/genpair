export const aliases = { 'google/gemini-3.5-flash-lite': 'Gemini', 'openai/gpt-6-luna': 'ChatGPT', 'anthropic/claude-haiku-5.5': 'Claude',
  'serpapi/google-ai-overview': 'Google AI 개요', 'serpapi/naver-ai-mode': '네이버 AI탭', 'serpapi/naver-ai-overview': '네이버 AI 브리핑' };
export const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const stripLinks = (line) => line.replace(/https?:\/\/[^\s)]+/g, '');
const excluded = (entity) => entity.id.startsWith('ab9ca5af') || entity.key.includes('룸포원더');
const tags = [
  ['연못', /연못/], ['브런치', /브런치/], ['주차', /주차장|주차가|주차\s/, /(?:인근|근처|근방|주변|공영|유료)\s*(?:유료\s*)?(?:공영\s*)?주차|주차(?:가|는)?\s*(?:불가|어려)/], ['책 읽기', /독서|북카페|서가|책 읽/],
  ['한옥', /한옥/], ['루프탑', /루프탑|루프톱/], ['대나무 숲', /대나무/], ['전망', /오션뷰|바다 뷰|전망|리버뷰|호수 뷰/],
  ['산책', /정원 산책|산책로|산책하기/], ['조용한 자리', /조용하|조용히|조용한|한적/], ['베이커리', /베이커리|소금빵/],
  ['로스팅', /로스팅|핸드드립|스페셜티/], ['전시', /전시회|전시 공간|갤러리/, /(?:갤러리|전시 공간).{0,20}(?:연상|같은|느낌|닮은)|갤러리\s*풍/],
  ['야외 좌석', /야외\s*(?:좌석|자리|테이블|마당|정원|공간)|테라스/, /야외\s*(?:좌석|자리|테이블).{0,15}(?:이용\s*불가|없음)/],
  ['가족 나들이', /가족|아이와|어린이/], ['체험', /체험|워크숍/], ['사진', /사진|포토존/], ['채식', /채식|비건/],
  ['해산물', /해산물|해물/], ['한식', /한식|한정식/], ['단체 모임', /단체석|단체 모임|여럿이/],
];

function withoutPlaceName(text, name) {
  const alphabet = name.normalize('NFKC').match(/[\p{L}\p{N}]/gu);
  if (!alphabet?.length) return text;
  const plain = text.normalize('NFKC');
  const spelling = alphabet.join('');
  const basic = /^[가-힣A-Za-z0-9]+$/u.test(spelling);
  const starts = [];
  const ends = [];
  let letters = '';
  // Use the case-insensitive complement of the original gap, including Unicode case-folding exceptions.
  for (const { 0: letter, index } of plain.matchAll(/[\p{L}\p{N}]/giu)) {
    starts[letters.length] = index;
    letters += letter;
    ends[letters.length] = index + letter.length;
  }
  let description = '';
  let previousEnd = 0;
  const matches = basic ? basicNameMatches(letters, spelling) : letters.matchAll(new RegExp(spelling, 'giu'));
  for (const { 0: match, index } of matches) {
    description += plain.slice(previousEnd, starts[index]) + ' ';
    previousEnd = ends[index + match.length];
  }
  return description + plain.slice(previousEnd);
}

function* basicNameMatches(letters, spelling) {
  const needle = spelling.toLowerCase();
  const searchable = letters.replace(/[A-Z]/gu, (letter) => letter.toLowerCase());
  for (let index = searchable.indexOf(needle); index !== -1; index = searchable.indexOf(needle, index + needle.length)) {
    yield { 0: needle, index };
  }
}

export function collectEvidence(response, model, slug, week, relevant = [], identify = (parts) => parts.join('|')) {
  const entities = response.entities.filter(({ name }) => name).map((item) => ({ ...item, key: normalize(item.name) }))
    .filter(({ key }) => key.length > 1);
  const rows = new Map();
  const lines = response.response_text.split(/\r?\n/).map((raw) => {
    const text = stripLinks(raw);
    return { raw, text, normalized: normalize(text) };
  });
  for (const [index, { raw, text, normalized }] of lines.entries()) {
    if (!normalized) continue;
    const mentioned = entities.filter((item) => normalized.includes(item.key));
    const decisive = mentioned.filter((item) => !mentioned.some((other) => other.key !== item.key && other.key.includes(item.key)));
    if (new Set(decisive.map((item) => item.id)).size !== 1) continue;
    const [entity] = decisive;
    if (excluded(entity)) continue;
    if (!normalized.startsWith(entity.key) && !/^\s*(?:#{1,6}|[-*+]\s|\d+[.)])/u.test(raw)) continue;
    const block = [text];
    for (const next of lines.slice(index + 1, index + 3)) {
      if (!/^\s{2,}[-*+]\s/u.test(next.raw)) break;
      if (entities.some((item) => item.id !== entity.id && next.normalized.includes(item.key))) break;
      block.push(next.text);
    }
    const evidence = block.join(' ').slice(0, 540);
    const description = withoutPlaceName(evidence, entity.name);
    const generated = tags.filter(([, pattern, rejected]) => pattern.test(description) && !rejected?.test(description)).map(([reason]) => reason);
    const normalizedEvidence = relevant.length ? normalize(evidence) : '';
    const custom = relevant.filter((fact) => fact.model === model && normalize(fact.venue) === entity.key
      && (fact.keywords || [fact.reason]).some((keyword) => {
        const key = typeof keyword === 'string' ? normalize(keyword) : '';
        return key.length >= 2 && normalizedEvidence.includes(key);
      })).map((fact) => fact.reason);
    for (const reason of new Set([...generated, ...custom])) {
      const id = identify([slug, week, response.model_id, entity.id, reason]);
      rows.set(id, { id, venue: entity.name, reason, model, modelId: response.model_id, entityId: entity.id,
        detail: 'AI 답변에서 관련 문구를 찾았어요. 방문 조건은 공개 자료를 더 확인해야 해요.' });
    }
  }
  return [...rows.values()];
}

import { catalog, categories, getEdition, mapsUrl, placeAtDate, placePages, placeUrl, publicEvidenceSource, questionUrl, regionLabel, regionalCategory, roomSpotlight, selectableCards, startingPair, topicList, topicUrl, validOfficialFact, visitStatus } from './catalog.js';
import { normalize } from './edition-evidence.js';
import { exploreMarkup } from './explore-view.js';
import { exploreUrl } from './explore.js';
import { formatSourceTitle } from '../public/result-proof.js';
import { comparisonStory, weeksStory } from './public-stories.js';
import { sourceCreditLink } from './source-credit.js';

export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const serialize = (value) => JSON.stringify(value).replace(/[<>&]/g, (v) =>
  ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026' })[v]);
const arrow = '<span aria-hidden="true">↗</span>';
const pin = '<svg viewBox="0 0 24 24" fill="none" width="16" height="16" aria-hidden="true"><path d="M18 10c0 4-6 9-6 9s-6-5-6-9a6 6 0 1 1 12 0Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="10" r="1.8" stroke="currentColor" stroke-width="1.8"/></svg>';
const topicImages = { cafes: 'gimpo-together', dining: 'dining', culture: 'culture', outdoor: 'outdoor', camp: 'camp', show: 'show' };
const categoryDescriptions = {
  cafes: '가고 싶은 지역을 고르고 브런치, 연못, 조용한 자리처럼 두 취향을 함께 확인할 수 있는 카페를 찾으세요.',
  dining: '먹고 싶은 메뉴와 모임 조건을 함께 골라 맛집을 찾으세요. 주소, 예약과 이용 조건의 공개 안내를 확인할 수 있어요.',
  culture: '가족 나들이, 상설전시와 관람 조건을 함께 고르세요. 박물관과 전시의 공식 일정과 예약 근거를 연결합니다.',
  outdoor: '아이와 갈 곳, 산책이나 비 오는 날의 나들이를 찾아보세요. 원하는 지역과 두 가지 조건을 함께 확인할 수 있어요.',
  show: '공연 장르와 관람 조건을 함께 고르세요. 확인 가능한 공연의 공식 예매처와 공연 기간을 찾을 수 있어요.',
  camp: '캠핑 지역과 필요한 두 시설을 고르세요. 지점별 이용 근거, 정기 휴장과 공개된 운영 기간을 확인할 수 있어요.',
};
const illustrationFallbacks = {
  cafes: ['roastery', 'gimpo-brunch', 'gimpo-together'],
  dining: ['dining', 'dining-western', 'dining-hanok'],
  culture: ['culture', 'culture-museum', 'culture-install'],
  outdoor: ['outdoor', 'outdoor-night', 'outdoor-farm'],
  camp: ['camp', 'camp-van', 'camp-sea'],
  show: ['show', 'show-orchestra', 'show-mystery'],
};
const reasonIllustrations = {
  cafes: [
    [/연못|호수/u, ['gimpo-pond', 'gimpo-together']],
    [/한옥|전통차/u, ['dining-hanok', 'gimpo-pond']],
    [/책|서가|독서/u, ['cheongju-library']],
    [/바다|해변|해안|오션뷰/u, ['camp-sea']],
    [/루프탑|전망|조망|야경/u, ['suwon-rooftop', 'gimpo-pond']],
    [/대나무|정원|야외|산책|숲/u, ['yongin-bamboo', 'gimpo-pond']],
    [/전시|갤러리/u, ['culture-install', 'culture']],
    [/로스팅|원두|커피/u, ['roastery']],
    [/베이커리|디저트/u, ['bakery', 'roastery']],
    [/브런치|식사/u, ['gimpo-brunch', 'bakery']],
  ],
  dining: [
    [/해산물|회|생선/u, ['dining-sea']],
    [/한옥|한식|전통/u, ['dining-hanok', 'dining']],
    [/스테이크|등심|트러플|서양/u, ['dining-western']],
    [/뷔페|즉석 조리|셰프/u, ['dining', 'dining-western']],
  ],
  culture: [
    [/박물관|상설|한국화|유물/u, ['culture-museum', 'culture']],
    [/설치|조형|미디어/u, ['culture-install', 'culture']],
  ],
  outdoor: [
    [/동물|기린|코끼리|사슴|농장/u, ['outdoor-farm']],
    [/야경|야간|밤|해맞이|빛/u, ['outdoor-night']],
    [/해변|모래|바다/u, ['camp-sea']],
  ],
  camp: [
    [/바닷가|바다|해변/u, ['camp-sea']],
    [/카라반|오토캠핑|차박/u, ['camp-van', 'camp']],
    [/연못|호수/u, ['gimpo-pond', 'camp']],
    [/한옥/u, ['dining-hanok', 'camp']],
    [/루프탑/u, ['suwon-rooftop', 'camp']],
  ],
  show: [
    [/음악|오케스트라|재즈|밴드|라이브/u, ['show-orchestra', 'show']],
    [/추리|사건|긴장/u, ['show-mystery', 'show']],
  ],
};
const inferredDetails = new Set([
  'AI 답변에서 이 이름과 이유가 함께 나왔어요. 방문 조건은 확인이 필요해요.',
  'AI 답변에서 관련 문구를 찾았어요. 방문 조건은 공개 자료를 더 확인해야 해요.',
]);
const ogImage = (category, image) => /^\/art\/[\w-]+\.webp$/u.test(image || '') ? image : '/art/' + (topicImages[category] || topicImages.cafes) + '.webp';
const questionImage = (edition) => getEdition(edition.slug, undefined, undefined, edition.category)?.status === 'complete'
  ? `/og/questions/${edition.category}/${edition.slug}.jpg` : ogImage(edition.category, edition.questions[0]?.image);
const regional = regionalCategory;
const areaSuffix = (edition) => edition.area ? '?area=' + encodeURIComponent(edition.area.id) : '';
const scopedTopic = (edition) => topicUrl(edition.category, edition.slug) + areaSuffix(edition);
const areaLine = (edition) => edition.area ? `<p class="question-scope"><span>${regional(edition.category) ? '지역 질문' : '전국 질문'}</span> <strong>${escape(edition.area.label)} 소재</strong></p>` : '';
const visitBadge = (status) => status.label || (status.state === 'regular-closure' ? '오늘 정기 휴관·휴장 안내' : '');

function head(url, title, description, { image = '/art/gimpo-together.webp', privatePage = false, interactive = false, exploring = false, story = false } = {}) {
  const canonical = url.origin + url.pathname;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(title)}</title><meta name="description" content="${escape(description)}">
    <meta name="theme-color" content="#ffffff">
    ${privatePage ? '<meta name="robots" content="noindex,nofollow">' : `<link rel="canonical" href="${escape(canonical)}">
    <meta property="og:type" content="website"><meta property="og:site_name" content="젠페어 GenPair">
    <meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}">
    <meta property="og:url" content="${escape(canonical)}"><meta property="og:image" content="${escape(url.origin + image)}">`}
    <link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/explore.css"><link rel="stylesheet" href="/story.css"><link rel="icon" href="/genpair-mini.svg" type="image/svg+xml">
    ${interactive ? '<script type="module" src="/client.js"></script>' : ''}
    ${exploring ? '<script type="module" src="/explore-ui.js"></script>' : ''}
    ${story ? '<script type="module" src="/story-actions.js"></script>' : ''}
    </head><body><a class="skip" href="#main">본문으로 건너뛰기</a>`;
}

function header(edition, actions, home = false) {
  const areaSearch = edition?.area && exploreUrl({ area: edition.area.id, category: edition.category });
  return `<header class="site-header"><div class="shell header-row">
    <a class="wordmark" href="/"><img src="/genpair-wordmark.svg" width="496" height="90" alt="젠페어 GenPair 홈"></a>
    ${actions ? `<nav aria-label="시작 메뉴">
    ${areaSearch ? `<a class="region-button" href="${escape(areaSearch)}">${pin}<span class="region-name">${escape(edition.area.label)}</span></a>`
      : `<button class="region-button" id="region-open" type="button">${pin}<span class="region-name">${escape(regional(edition.category) ? edition.region.label : '전국 주제')}</span> <span aria-hidden="true">▾</span></button>`}
    <button class="outline-button friend-button" id="create-room" type="button">친구 초대</button>
    </nav>` : home ? '' : '<a class="text-action" href="/">홈에서 조건 고르기</a>'}
    </div></header>`;
}

const footer = () => `<footer class="site-footer"><div class="shell footer-row"><span>젠페어 GenPair</span>
  <nav aria-label="자료 링크"><a href="/cases/gimpo">김포 사례</a><a href="/categories/cafes">카페 지역</a><a href="https://www.genrank.com/ko-kr/contest">GenRank 공모전</a></nav>
  </div></footer>`;

function regionDialog(edition) {
  const cafe = edition.category === 'cafes';
  const regional = cafe || edition.category === 'camp';
  const editions = topicList(edition.category);
  const reviewed = new Map(editions.flatMap((item) => {
    const verified = item.places.filter((place) => place.verified && place.address && place.sources?.some(publicEvidenceSource));
    return verified.length ? [[item.slug, verified.map((place) => visitStatus(place, item.category))]] : [];
  }));
  const unavailableToday = (slug) => Boolean(reviewed.get(slug)?.every(({ state }) => ['regular-closure', 'outside-period'].includes(state)));
  const currentNotice = (slug) => {
    if (!unavailableToday(slug)) return '';
    const names = [...new Set(reviewed.get(slug).map(visitBadge))];
    return names.length === 1 ? names[0] : '오늘 휴장 또는 일정 밖';
  };
  const regions = cafe ? catalog() : editions.map((item) => getEdition(item.slug, item.week, undefined, item.category).region);
  return `<dialog id="regions" aria-labelledby="region-title"><div class="dialog-content">
  <div class="split"><h2 id="region-title">${regional ? '어디에서 만날까요?' : '어떤 주제를 살펴볼까요?'}</h2><button class="quiet-button" id="region-close" type="button" aria-label="선택 메뉴 닫기">닫기</button></div>
  <label for="region-search">${regional ? '지역명으로 찾기' : '주제 이름으로 찾기'}</label><input id="region-search" type="search" placeholder="${regional ? '예: 김포, 부산, 해운대' : '예: 가족 모임, 전시, 나들이'}" autocomplete="off">
  ${reviewed.size ? `<label class="review-filter"><input id="region-reviewed" type="checkbox"> 장소 안내가 있는 ${regional ? '지역만' : '주제만'} 보기</label>` : ''}
  ${[...reviewed.keys()].some(unavailableToday) ? '<label class="review-filter"><input id="region-open-today" type="checkbox"> 오늘 휴관·휴장이거나 일정 밖인 곳 숨기기</label>' : ''}
  <p id="region-count">${regions.length}개 ${regional ? '지역' : '주제'}</p>
  <ul class="region-list">${regions.map(({ slug, label, parent, aliases }) =>
    `<li data-region-search="${escape([label, parent, ...(aliases || [])].join(' '))}" data-reviewed="${reviewed.has(slug)}" data-unavailable="${unavailableToday(slug)}"><a href="${escape(topicUrl(edition.category, slug))}"${slug === edition.slug ? ' aria-current="page"' : ''}><strong>${escape(label)}</strong><span>${escape([parent || (regional ? '' : '전국'), reviewed.has(slug) ? '장소 안내' : '', currentNotice(slug)].filter(Boolean).join(' · '))}</span></a></li>`).join('')}</ul>
  </div></dialog>`;
}

function topics(active) {
  const firstChoices = {
    dining: 'dining-best-buffet', culture: 'cultural-best-general-6', outdoor: 'entertainment-best-general-10',
    show: 'entertainment-best-general-5', camp: 'gangneung',
  };
  return `<nav class="topics" aria-label="분야 선택">${Object.entries(categories).map(([category, label]) => {
    const options = topicList(category);
    const preferred = options.find((item) => item.slug === firstChoices[category]) || options.find((item) => item.places.some((place) => place.verified)) || options[0];
    const link = category === 'cafes' ? '/' : preferred ? topicUrl(category, preferred.slug) : '/categories/' + category;
    return `<a href="${escape(link)}"${category === active ? ' aria-current="page"' : ''}>${escape(label)}</a>`;
  }).join('')}</nav>`;
}

function card(row, index) {
  const detail = inferredDetails.has(row.detail) ? '' : row.detail;
  const official = row.kind === 'official';
  const sourceText = official ? formatSourceTitle(row.source?.label || row.source?.title) : row.model + ' 원문';
  return `<article class="choice-card${row.image ? '' : ' choice-card-compact'}" data-card>
    <button class="choice-button" type="button" data-choice="${escape(row.id)}" aria-pressed="false">
      ${row.image ? `<img src="${escape(row.image)}" alt="" width="900" height="600"${index > 1 ? ' loading="lazy"' : ''}>` : ''}
      <span class="card-body"><span class="card-label"><strong>${escape(row.reason)}</strong><i class="pick-mark" aria-hidden="true"></i></span>
        <span class="venue-name">${escape(row.venue)}</span>${detail ? `<span class="detail">${escape(detail)}</span>` : ''}
        ${official ? '<span class="detail">공개 자료에서 조건 확인</span>' : ''}
      </span>
    </button>
    <a class="card-source" href="${escape(official ? row.source?.url : row.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escape(sourceText)} ${arrow}</a>
    ${official ? `<a class="card-source" href="${escape(row.sourceUrl)}" target="_blank" rel="noopener noreferrer">지점이 나온 GenRank 질문 ${arrow}</a>` : ''}
  </article>`;
}

function illustratedChoices(edition, recommended) {
  const used = new Set();
  const active = selectableCards(edition);
  const front = new Set(recommended.length ? recommended : active.slice(0, 2).map(({ id }) => id));
  const spotlightImages = new Set(active.filter(({ id }) => front.has(id)).map(({ image }) => image).filter(Boolean));
  const available = illustrationFallbacks[edition.category] || illustrationFallbacks.cafes;
  const themes = reasonIllustrations[edition.category] || [];
  return active.map((row) => {
    let image = row.image && !used.has(row.image) ? row.image : '';
    if (!image && front.has(row.id)) {
      const matching = themes.filter(([pattern]) => pattern.test(row.reason)).flatMap(([, names]) => names);
      image = [...matching, ...available].map((name) => `/art/${name}.webp`)
        .find((path) => !used.has(path) && !spotlightImages.has(path)) || (recommended.length ? ogImage(edition.category) : '');
    }
    if (image) used.add(image);
    return { ...row, image, sourceUrl: edition.sourceUrl };
  });
}

function starterLabel(first, second) {
  const last = second.normalize('NFC').trim().at(-1)?.charCodeAt(0);
  const syllable = last >= 0xac00 && last <= 0xd7a3;
  const final = syllable ? (last - 0xac00) % 28 : 0;
  const ending = syllable ? (final && final !== 8 ? '으로 ' : '로 ') : ' · ';
  return `${first} + ${second}${ending}바로 찾기`;
}

function controls(edition, room = false) {
  const cafe = edition.category === 'cafes';
  const recommended = room ? roomSpotlight(edition) : [];
  const items = illustratedChoices(edition, recommended);
  const hasCards = items.length > 0;
  const spotlight = recommended.length ? recommended.map((id) => items.find((card) => card.id === id)) : items.slice(0, 2);
  const shown = new Set(spotlight.map(({ id }) => id));
  const rest = items.filter(({ id }) => !shown.has(id));
  const exampleCards = room && edition.slug === 'gg-gimpo' && edition.category === 'cafes'
    ? ['gimpo-pond', 'gimpo-brunch'].map((id) => items.find((item) => item.id === id)) : [];
  const example = exampleCards.length === 2 && exampleCards.every(Boolean) ? `<details class="room-example-cards"><summary>김포 예시에서 본 카드 찾기</summary>
    <div class="actions">${exampleCards.map(({ id, venue, reason }) => `<button type="button" class="outline-button" data-find-choice="${escape(id)}">${escape(venue)} · ${escape(reason)}</button>`).join('')}</div></details>` : '';
  const starters = room ? [] : ['others', 'initial'].flatMap((scope) => {
    const ids = startingPair(edition, { allowOther: scope === 'others' });
    if (!ids) return [];
    const [first, second] = ids.map((id) => items.find((card) => card.id === id));
    return [`<button class="chip quick-start" type="button" data-starter-mode="${scope}"${scope === 'initial' ? ' hidden' : ''} data-start-with="${escape(first.id)}" data-start-next="${escape(second.id)}">${escape(starterLabel(first.reason, second.reason))}</button>`];
  });
  return `<div class="workspace">
  <section class="reasons" aria-label="고를 수 있는 조건">
  ${room ? '' : '<div id="suggestions" class="suggestions" aria-live="polite" hidden></div>'}
  ${hasCards ? `${example}${recommended.length ? '<p class="room-suggestion-label">고른 곳에서 맞는 짝이 있는 취향</p>' : ''}<div class="card-grid${recommended.length ? ' room-spotlight' : ''}">${spotlight.map(card).join('')}</div><p class="illustration-note">삽화는 주제 예시예요. 실제 모습과 방문 조건은 장소 안내에서 확인해 주세요.</p>` :
    `<div class="notice"><h2>${edition.status === 'waiting' ? '이번 주 답변을 준비 중이에요' : '고를 수 있는 조건을 아직 확인하지 못했어요'}</h2><p>GenRank 공개 질문에서 AI가 소개한 장소를 볼 수 있어요.</p><a href="${escape(edition.sourceUrl)}">GenRank 질문 보기 ${arrow}</a></div>`}
  ${starters.length ? `<div id="starter">${starters.join('')}</div>` : ''}
  ${rest.length ? `<details class="more-reasons"><summary>다른 취향 보기 (${rest.length})</summary><div class="card-grid additional-cards">${rest.map((row, index) => card(row, index + 2)).join('')}</div></details>` : ''}
  </section>
  <aside class="selection-panel" aria-labelledby="selection-heading">
    <div class="split"><h2 id="selection-heading">${room ? '내가 고른 취향' : '내가 고른 두 가지'}</h2><span id="count" class="count">0 / ${room ? 1 : 2}</span></div>
    <div id="selected" class="selected-list" aria-live="polite"><p>${room ? '원하는 조건을 하나 골라 주세요.' : '원하는 조건을 두 가지 골라 주세요.'}</p></div>
    <fieldset class="scope"><legend>어디에서 찾을까요?</legend>
      <label><input type="radio" name="scope" value="initial"${room ? ' checked' : ''}> 고른 곳만</label>
      <label><input type="radio" name="scope" value="others"${room ? '' : ' checked'}> 다른 ${cafe ? '카페' : '곳'}도 좋아</label>
    </fieldset>
    <details class="lock-place" id="lock-place" hidden><summary>꼭 가고 싶은 곳이 있나요?</summary>
      <label for="fixed-venue" class="fixed-label">꼭 갈 ${cafe ? '카페' : '곳'}</label>
      <select id="fixed-venue"><option value="">아직 정하지 않았어요</option></select>
    </details>
    <button id="compare" class="primary-button" type="button" disabled>${room ? '내 선택 남기기' : '한 곳 찾기'} <span aria-hidden="true">→</span></button>
    <p class="input-note" id="selection-status" role="status"></p>
  </aside></div><div class="mobile-action"><button id="mobile-compare" class="primary-button" type="button" disabled>조건을 골라 주세요</button></div>`;
}

const stale = (edition) => Date.now() - Date.parse(edition.week) > 10 * 86400000;
const weekNote = (edition) => edition.priorWeek ? ` · 이전 측정 주, 최신 완료 주 ${escape(edition.currentWeek)}`
  : stale(edition) ? ' · 마지막으로 확인한 주' : '';
const answerCount = (edition) => edition.models.length ? `<span>AI 답변 ${edition.models.length}개</span>` : '';
const koreaTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function apiCheckLine(edition) {
  const checked = new Date(edition.checkedAt);
  if (!edition.checkedAt || !Number.isFinite(checked.getTime())) return '';
  return `<span class="source-api-check">GenRank API 확인 <time datetime="${checked.toISOString()}">${koreaTime.format(checked)}</time> (한국 시간)</span>`;
}

function sourceLine(edition, showCheck = true) {
  const checked = showCheck ? apiCheckLine(edition) : '';
  return `<p class="source-line"><strong class="source-credit">출처: GenRank.com</strong><span>${escape(edition.week)} 측정 주${weekNote(edition)}</span>${checked ? answerCount(edition) : ''}<a href="${escape(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">질문·AI 답변 원문 ${arrow}</a>${checked}</p>`;
}

export function directoryPage(model, url) {
  return head(url, '지역과 주제 둘러보기 | 젠페어', '지역과 주제에 맞는 젠페어 질문과 확인한 장소를 찾아보세요.', { exploring: true })
    + header(null, false, true) + `<main class="shell" id="main">${exploreMarkup(model, escape)}</main>${footer()}</body></html>`;
}

export function appPage(edition, url) {
  const first = url.pathname === '/';
  const cafe = edition.category === 'cafes';
  const placeLabel = regionLabel(edition.region);
  const subject = edition.questionText || `${placeLabel} ${categories[edition.category]}`;
  const title = first ? '젠페어 GenPair — 두 취향이 만나는 카페' : `${subject}${edition.area ? ` · ${edition.area.label} 소재` : ''} | 젠페어`;
  const descr = `‘${subject}’의 GenRank 답변에서 두 취향을 골라${edition.area ? ` ${edition.area.label} 소재` : ''} 같은 장소에서 즐길 수 있는지 확인하세요.`;
  const heading = cafe ? '두 취향이 만나는 카페' : escape(edition.questionText || edition.region.label);
  return head(url, title, descr, { interactive: true, image: edition.status === 'complete' ? questionImage(edition) : ogImage(edition.category, edition.questions[0]?.image) }) +
    header(edition, true) + `<main class="shell" id="main">${edition.area ? '' : topics(edition.category)}<section class="intro">
      <h1>${heading}</h1>${areaLine(edition)}
      <p>하고 싶은 두 가지를 골라 보세요.<br class="small-only"> 한 곳에서 둘 다 즐길 수 있는지 찾아볼게요.</p>
      </section>
      ${edition.area ? `<div class="scope-actions"><a href="${escape(topicUrl(edition.category, edition.slug))}">지역 제한 풀기</a><a href="/?area=${escape(encodeURIComponent(edition.area.id))}&amp;category=${escape(edition.category)}">다른 주제 보기</a></div>` : ''}
      <p class="source-kicker"><a class="source-credit" href="${escape(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">출처: GenRank.com ${arrow}</a><span>${escape(edition.week.slice(5).replace('-', '월 '))}일 주${weekNote(edition)}</span>${answerCount(edition)}${apiCheckLine(edition)}</p>
      ${controls(edition)}
      <div id="result" tabindex="-1" aria-live="polite"></div>
      ${sourceLine(edition, false)}
      <section class="saved-conditions" data-saved-conditions hidden aria-label="저장한 조건"></section>
      <section id="recent" class="recent" hidden aria-label="최근 약속"></section>
      <noscript><p>조건을 고르려면 JavaScript를 켜 주세요. <a href="/cases/gimpo">실제 김포 사례 보기</a></p></noscript>
      </main>${edition.area ? '' : regionDialog(edition)}
      <dialog id="invite-dialog" aria-labelledby="invite-title"><div class="dialog-content"><div class="split"><h2 id="invite-title">친구와 고르기</h2><button class="quiet-button" id="invite-close" type="button">닫기</button></div><p>각자 하나씩 골라요. 둘 다 선택한 뒤에만 서로의 취향이 보여요.</p><p>두 사람 모두 다른 ${cafe ? '카페' : '곳'}도 좋다고 하면, 두 취향을 함께 확인할 수 있는 다른 곳도 찾아요.</p><button class="primary-button" id="invite-confirm" type="button">비공개 방 만들기</button><p id="invite-error" role="status"></p></div></dialog>
      <script type="application/json" id="app-data">${serialize({ edition })}</script>
      ${footer()}</body></html>`;
}

export function roomPage(id, edition, role, url, roomRevision) {
  const revoke = '<button class="danger-button" type="button" data-room-action="revoke">초대 링크 철회</button>';
  const content = !role
    ? '<p>친구가 함께 갈 곳을 고르는 방에 초대했어요. 각자 조건을 하나씩 고르면 서로의 선택을 볼 수 있어요. 초대 링크는 처음 한 번만 쓸 수 있어요.</p><div class="actions"><button class="primary-button" id="join-room" type="button">참여할게요</button><a class="outline-button" href="/">참여하지 않을래요</a></div><p id="room-status" role="status"></p>'
    : !edition ? `<p id="room-status" role="status">이 방의 선택 화면을 열 수 없어요. 초대 링크는 여기서 철회할 수 있어요.</p><div class="room-management">${revoke}</div>`
    : `<p>${escape(edition.region.label)} · ${escape(edition.week)} 측정 주</p>${areaLine(edition)}
      <div class="room-banner" id="room-invite"></div><p id="room-status" role="status"></p>
      <a class="text-action" id="room-result-jump" href="#result" hidden>결과와 다음 방법 보기 ↓</a>
      ${controls(edition, true)}
      <div id="result" tabindex="-1" aria-live="polite"></div>
      <section class="saved-conditions" data-saved-conditions hidden aria-label="저장한 조건"></section>
      <dialog id="room-change" aria-labelledby="room-change-title"><div class="dialog-content" id="room-change-content"></div></dialog>
      ${sourceLine(edition)}
      <div class="room-management">${role === 'owner' ? revoke : '<a class="text-action" href="/">홈으로</a>'}<p>방은 만든 뒤 72시간 동안 열려 있어요.</p></div>`;
  return head(url, '친구와 한 곳 고르기 | 젠페어', '둘이서 방문할 장소를 고르는 비공개 방입니다.', { privatePage: true, interactive: true }) +
    header(null, false) + `<main class="shell room" id="main"><section class="intro"><p class="intro-brand">비공개 약속</p><h1>친구와 한 곳 고르기</h1></section>${content}</main>
    <script type="application/json" id="app-data">${serialize({ room: id, edition, role, roomRevision })}</script>${footer()}</body></html>`;
}

const infoPage = (url, title, copy, body, image) => head(url, `${title} | 젠페어`, copy, { image }) + header(null, false) +
  `<main class="shell resource" id="main"><h1>${escape(title)}</h1><p class="resource-intro">${escape(copy)}</p>${body}<div class="actions"><a class="primary-button" href="/">조건 두 가지 골라 보기 →</a></div></main>${footer()}</body></html>`;

const sourceName = (source) => formatSourceTitle(source.title || source.label);
const sourceList = (place) => `<ul>${place.sources.filter(publicEvidenceSource).map((source) => `<li><a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(sourceName(source))} ${arrow}</a> <span>${escape(source.detail)}</span></li>`).join('')}</ul>`;

function factList(edition, place) {
  const groups = new Map();
  for (const fact of place.facts) {
    const official = fact.kind === 'official';
    const source = official && place.sources[fact.sourceIndex];
    const label = official ? (validOfficialFact(edition, place, fact) ? '공개 자료' : '공개 자료 다시 확인 필요') : fact.model + ' 원문';
    const href = official ? publicEvidenceSource(source) && source.url : edition.sourceUrl;
    const linked = href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(label)} ${arrow}</a>` : escape(label);
    const key = normalize(fact.reason);
    const group = groups.get(key) || { reason: fact.reason, sources: new Map() };
    const checked = official && source?.checkedOn ? ' · ' + escape(source.checkedOn) + ' 확인' : '';
    group.sources.set(official ? href || label : fact.modelId || label, `${linked}${checked} · ${escape(fact.detail)}`);
    groups.set(key, group);
  }
  return `<ul>${[...groups.values()].map(({ reason, sources }) =>
    `<li><strong>${escape(reason)}</strong><ul>${[...sources.values()].map((body) => `<li>${body}</li>`).join('')}</ul></li>`).join('')}</ul>`;
}

export function publicPage(url, activeEdition) {
  const path = url.pathname;
  const story = path === '/cases/changes' ? weeksStory(escape) : comparisonStory(path, escape);
  if (story) return head(url, `${story.title} | 젠페어`, story.copy, { image: '/og' + path + '.jpg', story: true }) + header(null, false)
    + `<main class="shell story" id="main">${story.placeName ? '' : `<header class="story-heading"><h1>${escape(story.title)}</h1><p>${escape(story.copy)}</p></header>`}${story.body}</main>${footer()}</body></html>`;
  if (path.startsWith('/places/')) {
    const active = activeEdition?.places.find(({ id, verified }) => verified
      && placeUrl(activeEdition.category, activeEdition.slug, id) === path);
    if (activeEdition?.area && !active) return null;
    const publicItem = placePages().get(path);
    const item = active ? null : publicItem;
    if (!active && !item) return null;
    const bundled = item && getEdition(item.slug, item.week, undefined, item.category);
    const older = Boolean(item && activeEdition && (activeEdition.revision !== 'bundled' || activeEdition.priorWeek));
    const edition = activeEdition && active ? activeEdition : {
      ...bundled, priorWeek: older && activeEdition.currentWeek > bundled.week, currentWeek: activeEdition?.currentWeek,
    };
    const entry = active || edition.places.find((candidate) => candidate.id === item.id);
    if (!entry) return null;
    const place = placeAtDate(entry);
    const label = regional(edition.category) ? regionLabel(edition.region) : categories[edition.category];
    const question = edition.questionText.trim() || label;
    const heading = `${place.name} · ${question}`;
    const reasons = [...new Map(place.facts.map((fact) => [normalize(fact.reason), fact.reason])).values()].join(' · ');
    const official = place.ticketUrl || place.sources[0]?.url;
    const festivalLink = { culture: '전시 일정 보기', show: '공연 예매처 보기', camp: '운영 안내 보기' }[edition.category];
    const access = visitStatus(place, edition.category);
    const copy = access.state === 'venue-review' ? `‘${question}’의 GenRank 답변에 나온 ${place.name}의 주소와 근거 기록입니다. 현재 영업 정보를 다시 확인하고 있어 새 약속 후보에서는 보류합니다.`
      : `‘${question}’의 GenRank 답변에 나온 ${place.name}의 ${reasons}와 주소를 AI 답변과 공개 자료에서 살펴보세요.`;
    const recorded = publicItem && getEdition(publicItem.slug, publicItem.week, undefined, publicItem.category)
      .places.find(({ id }) => id === publicItem.id);
    const shareImage = recorded?.name === place.name && recorded?.address === place.address ? '/og' + path + '.jpg' : ogImage(edition.category, place.image);
    const sameModel = place.facts.length === 2 && place.facts.every((fact) => fact.kind !== 'official')
      && new Set(place.facts.map((fact) => fact.modelId || fact.model)).size === 1;
    return infoPage(url, heading, copy, `<img class="resource-art" src="${escape(ogImage(edition.category, place.image))}" alt="" width="900" height="600">
      ${older ? '<p><strong>이전 판에서 확인한 장소입니다.</strong> 현재 선택에서 다시 확인할 수 있는지는 질문에서 확인해 주세요.</p>' : ''}
      ${areaLine(edition)}<p>${escape(place.address)}</p><div class="actions"><a class="outline-button" href="${escape(mapsUrl(place))}">네이버 지도 보기 ${arrow}</a>
      ${festivalLink && official && access.state !== 'venue-review' ? `<a class="outline-button" href="${escape(official)}">${festivalLink} ${arrow}</a>` : ''}</div>
      ${place.startsOn || place.endsOn ? `<p>공식 일정 ${escape(place.startsOn || '시작일 미확인')} ~ ${escape(place.endsOn || '종료일 미확인')}</p>` : ''}
      <p><strong>${escape(visitBadge(access) || '오늘 운영은 별도 확인')}</strong> · ${escape(access.detail)}</p>
      <h2>취향별 근거</h2>${sameModel ? '<p>두 취향은 같은 AI의 답변에서 확인했어요.</p>' : ''}${factList(edition, place)}
      <h2>공개 근거</h2>${sourceList(place)}<p>${escape(place.note)}</p>${place.conditionCaution ? `<p>${escape(place.conditionCaution)}</p>` : ''}${sourceLine(edition)}
      <a href="/questions/${escape(edition.question + areaSuffix(edition))}">측정 질문 보기</a>
      ${place.entitySlug ? ` · <a href="https://www.genrank.com/ko-kr/e/${escape(encodeURIComponent(place.entitySlug))}">GenRank 대상 원문 ${arrow}</a>` : ''}
      · <a href="${escape(scopedTopic(edition))}">이 질문에서 이유 고르기</a>`,
      shareImage);
  }
  if (path === '/cases/gimpo' || path === '/brands/gahye' || path === '/brands/limegrass') {
    const edition = getEdition(path === '/brands/limegrass' ? 'gg-yongin' : 'gg-gimpo');
    const place = edition.places[0];
    if (!place) return infoPage(url, '카페 근거 확인 중', '공개 추천 자료를 확인하는 중이에요.', sourceLine(edition));
    const title = path === '/cases/gimpo' ? '김포 연못과 브런치 사례' : `${place.name} 카페`;
    const copy = path === '/cases/gimpo' ? '푸른한옥의 연못과 카페 드 첼시의 브런치를 고르면, 두 이유를 가혜리에서도 즐길 수 있는지 확인할 수 있어요.' : `${place.address}의 카페·이유·공개 근거를 확인해 보세요.`;
    const mixed = place.coverage?.together === 0 ? `<p>${escape(edition.week)} 측정 주에 AI ${escape(place.coverage.responses)}종 중 ${escape(place.coverage.mentions)}종이 ${escape(place.name)}를 소개했어요. 이 카페 설명에 연못과 브런치를 함께 적은 답은 없었어요.</p>` : '';
    return infoPage(url, title, copy, `<h2>${escape(place.name)}</h2><p>${escape(place.address)}</p>${mixed}${factList(edition, place)}
      <h2>공개 근거</h2>${sourceList(place)}<p>${escape(place.note)}</p>${sourceLine(edition)}`, path.startsWith('/brands/') ? '/og' + path + '.jpg' : undefined);
  }
  const categoryPage = path.match(/^\/categories\/([a-z]+)$/u);
  if (categoryPage && categories[categoryPage[1]]) {
    const category = categoryPage[1];
    const measurements = topicList(category);
    const bySlug = new Map(measurements.map((edition) => [edition.slug, edition]));
    const items = category === 'cafes' ? catalog() : measurements.map((item) => getEdition(item.slug, item.week, undefined, category).region);
    const checked = [...placePages().values()].filter((item) => item.category === category).map((item) => {
      const edition = getEdition(item.slug, item.week, undefined, category);
      const place = edition.places.find((candidate) => candidate.id === item.id);
      return { url: item.url, name: place.name, visit: visitBadge(visitStatus(place, category)) };
    });
    return infoPage(url, `${categories[category]}에서 즐길 두 가지`, categoryDescriptions[category],
      topics(category) + `<p class="source-line">${sourceCreditLink('https://www.genrank.com/ko-kr', escape)} · 질문별 측정 주와 원문</p>` +
      (items.length ? `<ul class="catalog-list">${items.map((region) => {
        const measurement = bySlug.get(region.slug);
        return `<li><a href="${escape(topicUrl(category, region.slug))}">${escape(regionLabel(region))}</a>${measurement ?
          `<p class="story-scope"><time datetime="${escape(measurement.week)}">${escape(measurement.week)}</time> 측정 주 · <a href="${escape(questionUrl(measurement.question))}" aria-label="${escape(`${regionLabel(region)} GenRank 질문 원문`)}" target="_blank" rel="noopener noreferrer">질문 원문 ${arrow}</a></p>` : ''}</li>`;
      }).join('')}</ul>` : '<p>이 분야의 측정판을 확인하고 있어요. 다른 분야를 먼저 열어볼 수 있어요.</p>') +
      `<section id="verified"><h2>장소 안내 둘러보기</h2>${checked.length ? `<ul class="catalog-list">${checked.map((item) => `<li><a href="${escape(item.url)}">${escape(item.name)}</a>${item.visit ? ` · ${escape(item.visit)}` : ''}</li>`).join('')}</ul>` : '<p>아직 이 분야에 안내할 장소가 없어요.</p>'}</section>`, ogImage(category));
  }
  const question = path.match(/^\/questions\/([a-z0-9-]+)$/u);
  if (question) {
    const found = !activeEdition && Object.keys(categories).flatMap((category) => topicList(category)).find((item) => item.question === question[1]);
    const edition = activeEdition || (found ? getEdition(found.slug, found.week, undefined, found.category) : null);
    if (!edition) return null;
    const label = regional(edition.category) ? regionLabel(edition.region) : categories[edition.category];
    return infoPage(url, regional(edition.category) ? `${label} · ${edition.questionText || '추천 질문'}` : edition.questionText,
      regional(edition.category) ? `${label}의 ${categories[edition.category]}에 관해 GenRank에서 공개한 AI 답변을 살펴보세요.` : `‘${edition.questionText}’라는 질문의 GenRank 공개 답변과 각 AI가 소개한 이유를 살펴보세요.`,
      `${areaLine(edition)}<h2>어떤 곳이 나왔나요?</h2><ul>${selectableCards(edition).slice(0, 12).map((item) =>
        `<li>${escape(item.venue)} · ${escape(item.reason)} · ${item.kind === 'official'
          ? `<a href="${escape(item.source.url)}" target="_blank" rel="noopener noreferrer">공개 자료 ${arrow}</a>`
          : escape(item.model || 'AI 답변')}` + '</li>').join('')}</ul>${sourceLine(edition)}<a href="${escape(scopedTopic(edition))}">이 질문에서 이유 고르기 →</a>`, questionImage(edition));
  }
  return null;
}

export const errorPage = (status, url) => infoPage(url,
  status === 404 ? '페이지를 찾을 수 없어요' : '잠시 연결이 어려워요',
  status === 404 ? '주소가 바뀌었거나 더 이상 열 수 없는 페이지예요.' : '잠시 기다렸다가 다시 열어 주세요.', '');

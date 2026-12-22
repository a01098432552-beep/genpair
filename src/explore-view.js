import { categories, questionUrl, regionLabel, topicUrl } from './catalog.js';
import { exploreUrl, situations } from './explore.js';
import { sourceCreditLink } from './source-credit.js';

const stateFor = (model, overrides) => ({ ...model.filters, page: 0, ...overrides });
const subjectOf = (category, topic) => topic ? `${category}/${topic}` : category;
const categoryIcons = {
  cafes: 'M4 8h13v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Zm13 1h2a2 2 0 0 1 0 4h-2M3 20h16M8 5V3m5 2V3',
  dining: 'M5 3v7a3 3 0 0 0 6 0V3M8 3v18M19 3c-2 2-3 5-3 9h3m0-9v18',
  culture: 'M3 4h18v16H3zM6 16l4-5 3 3 3-4 2 6M8 8h.01',
  outdoor: 'M3 18 9 9l4 6 3-4 5 7H3Zm16-11h.01M4 8h3',
  show: 'M3 8h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4V8Zm10 2v.01m0 3v.01m0 3v.01',
  camp: 'M2 19 12 5l10 14H2Zm6 0 4-6 4 6M10 3l2 2 2-2',
};

function categoryIcon(key) {
  return `<svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${categoryIcons[key]}"/></svg>`;
}

function option(value, text, active, escape) {
  return `<option value="${escape(value)}"${value === active ? ' selected' : ''}>${escape(text)}</option>`;
}

function filters(model, escape) {
  const { filters: state, provinceTotals, localAreas, editions } = model;
  const chosenSubject = subjectOf(state.category, state.topic);
  const provinces = provinceTotals.map((province) => `<optgroup label="${escape(province.label)}">
    ${option(province.id, `${province.label} 전체`, state.area, escape)}${localAreas.filter((city) => city.province === province.id)
      .map((city) => option(city.id, city.displayLabel, state.area, escape)).join('')}</optgroup>`).join('');
  const topics = Object.entries(categories).map(([category, label]) => `<optgroup label="${escape(label)}">
    ${option(category, `${label} 전체`, chosenSubject, escape)}${editions.filter((item) => item.category === category)
      .map((item) => option(subjectOf(category, item.question), item.questionText || regionLabel(item.region), chosenSubject, escape)).join('')}</optgroup>`).join('');
  return `<form class="browse-form" action="/" method="get" aria-label="지역과 주제 선택">
    ${state.view ? `<input type="hidden" name="view" value="${escape(state.view)}">` : ''}
    ${state.situation ? `<input type="hidden" name="situation" value="${escape(state.situation)}">` : ''}
    <label for="browse-area">지역<select id="browse-area" name="area">${option('', '지역 무관', state.area, escape)}${provinces}</select></label>
    <label for="browse-subject">분야·주제<select id="browse-subject" name="subject">${option('', '분야·주제 전체', chosenSubject, escape)}${topics}</select></label>
    <button type="submit" class="browse-submit">보기</button>
  </form>`;
}

function scopeLinks(model, escape) {
  const { category, situation, view } = model.filters;
  const categoryLink = (key, label) => `<a${category === key ? ' aria-current="true"' : ''}
    href="${escape(exploreUrl(stateFor(model, { category: key, topic: '' })))}">${categoryIcon(key)}${escape(label)}</a>`;
  return `<nav class="browse-tags browse-categories" aria-label="분야">
    ${Object.entries(categories).map(([key, label]) => categoryLink(key, label)).join('')}</nav>
    <details class="browse-situations-menu"${situation ? ' open' : ''}><summary>상황으로 좁히기</summary><nav class="browse-tags browse-situations" aria-label="상황">${Object.entries(situations).map(([key, item]) =>
      `<a${situation === key ? ' aria-current="true"' : ''} href="${escape(exploreUrl(stateFor(model, { situation: situation === key ? '' : key, topic: '' })))}">${escape(item.label)}</a>`).join('')}</nav></details>
    <nav class="browse-mode" aria-label="결과 표시 방식">
      <a${view ? '' : ' aria-current="page"'} href="${escape(exploreUrl(stateFor(model, { view: '' })))}#browse-results">목록</a>
      <a${view ? ' aria-current="page"' : ''} href="${escape(exploreUrl(stateFor(model, { view: 'map' })))}#browse-results">약도</a>
    </nav>`;
}

function areaHref(model, id, escape, province = false) {
  return escape(exploreUrl(stateFor(model, { area: id, view: province ? 'map' : '' })) + (province ? '#browse-cities' : '#browse-results'));
}

function mapMarkup(model, escape) {
  const level = (count) => count >= 20 ? 'many' : count >= 5 ? 'some' : count > 0 ? 'few' : 'empty';
  const overview = model.provinceTotals.map((province) => `<a class="area-tile area-tile-${level(province.count)}"
    data-province="${escape(province.id)}"${model.area?.province === province.id ? ' aria-current="true"' : ''}
    href="${areaHref(model, province.id, escape, true)}" aria-label="${escape(province.label)} ${province.count}곳">
      <span>${escape(province.short)}</span><strong>${province.count}</strong></a>`).join('');
  const areaList = (areas) => `<ul class="browse-area-list">${areas.map(({ id, label, count }) =>
    `<li data-area-name="${escape(label)}"><a${model.area?.id === id ? ' aria-current="true"' : ''} href="${areaHref(model, id, escape,
      model.provinceTotals.some((province) => province.id === id))}"><span>${escape(label)}</span><strong>${count}곳</strong></a></li>`).join('')}</ul>`;
  const hasCities = model.cityTotals.length > 0;
  const wholeSejong = model.area?.id === 'sejong' && !hasCities;
  const title = wholeSejong ? '세종시 전체' : model.area
    ? `${model.provinceTotals.find(({ id }) => id === model.area.province)?.short || model.area.label} 시군구 목록` : '시도 목록';
  return `<section class="browse-map" aria-labelledby="browse-map-title">
    <div class="map-layout">
      <section class="map-overview"><h3 id="browse-map-title">시도별 약도</h3>
        <p>지역 이름을 고르면 확인한 장소와 시군구가 나와요.</p>
        <div class="area-grid" aria-label="시도별 확인 장소 수">${overview}</div>
      </section>
      <section class="map-directory" id="browse-cities"><h3>${escape(title)}</h3>
        <label class="area-search-label" for="area-name-search" hidden>${hasCities ? '시군구 찾기' : '시도 찾기'}</label>
        <input id="area-name-search" type="search" autocomplete="off" placeholder="예: ${hasCities ? '용인시' : '경기'}" hidden>
        <p id="area-no-match" role="status" hidden>일치하는 지역이 없어요.</p>
        ${hasCities ? areaList(model.cityTotals) : wholeSejong ? '<p class="area-city-note">시군구 구분 없이 세종시 전체에서 찾아요.</p>' : '<p class="area-city-note">시군구는 시도 선택 후 볼 수 있어요.</p>'}
        <details${model.area ? '' : ' open'}><summary>시도 전체 목록</summary>${areaList(model.provinceTotals)}</details>
      </section>
    </div>
  </section>`;
}

function chart(model, escape) {
  const max = Math.max(1, ...model.categoryTotals.map(({ count }) => count));
  return `<aside class="browse-chart" aria-labelledby="category-chart-title"><h3 id="category-chart-title">분야별 확인 장소</h3>
    <ul>${model.categoryTotals.map(({ category, label, count }) => `<li><a href="${escape(exploreUrl(stateFor(model, { category, topic: '' })))}#browse-results">
      <span>${escape(label)}</span><meter min="0" max="${max}" value="${count}" aria-label="${escape(label)} 확인 장소">${count}</meter><strong>${count}곳</strong></a></li>`).join('')}</ul></aside>`;
}

function questionList(model, escape) {
  const { filters: state, rows, page, pages } = model;
  if (!rows.length) {
    const clearArea = exploreUrl(stateFor(model, { area: '' }));
    const clearTopic = exploreUrl(stateFor(model, { category: '', topic: '', situation: '' }));
    return `<div class="browse-empty"><div class="browse-empty-links">${state.area ? `<a href="${escape(clearArea)}#browse-results">지역 제한 풀기</a>` : ''}
      <a href="${escape(clearTopic)}#browse-results">다른 주제 보기</a></div></div>`;
  }
  const suffix = model.area ? '?area=' + encodeURIComponent(model.area.id) : '';
  const navPage = (value, label) => `<a href="${escape(exploreUrl({ ...state, page: value > 1 ? value : 0 }))}#browse-results">${label}</a>`;
  return `<ul class="browse-questions">${rows.map(({ edition, sites }) => {
    const scope = model.scope(edition);
    const locality = model.area ? ` <span>${escape(model.area.displayLabel || model.area.label)} 소재</span>` : scope === '지역 질문' ? ` <span>${escape(regionLabel(edition.region))}</span>` : '';
    const title = edition.questionText || `${regionLabel(edition.region)} ${categories[edition.category]}`;
    return `<li><a class="browse-question" href="${escape(topicUrl(edition.category, edition.slug) + suffix)}">
      <div><p class="browse-kind">${escape(categories[edition.category])} <span>${scope}</span>${locality}</p>
        <strong>${escape(title)}</strong>${sites.length ? `<small>${escape(sites.slice(0, 2).map(({ name }) => name).join(' · '))}</small>` : ''}</div>
      <span class="browse-count${sites.length ? '' : ' browse-count-unconfirmed'}">${sites.length ? `${sites.length}곳` : '두 조건을 함께 확인하지 못했어요'}</span></a></li>`;
  }).join('')}</ul>${pages > 1 ? `<nav class="browse-pagination" aria-label="질문 페이지">
    ${page > 1 ? navPage(page - 1, '이전') : ''}<span>${page} / ${pages}</span>${page < pages ? navPage(page + 1, '다음') : ''}</nav>` : ''}`;
}

export function exploreMarkup(model, escape) {
  const { filters: state, siteCount, questionCount, today } = model;
  const region = model.area?.displayLabel || model.area?.label;
  const featured = questionCount > 0 && !state.view && !state.area && !state.category && !state.topic && !state.situation && !state.page;
  const heading = region ? `${region}에서 찾기` : state.view ? '지역 약도' : '질문을 골라 보세요';
  const particle = ['cafes', 'culture', 'outdoor'].includes(state.category) ? '가' : '이';
  const empty = `${region ? `${region}에서 ` : ''}확인한 ${categories[state.category] || '질문'}${particle} 아직 없어요`;
  const scopeTitle = questionCount ? heading : empty;
  const topic = model.editions.find(({ question }) => question === state.topic);
  const source = (slug) => sourceCreditLink(slug ? questionUrl(slug) : 'https://www.genrank.com/ko-kr', escape);
  return `<section class="browse" aria-labelledby="browse-title">
    ${featured ? `<section class="first-case" aria-labelledby="browse-title"><div class="first-case-copy">
      <p class="first-case-scope">공개 사례 · 김포 카페 · <time datetime="2026-12-20">12월 20일 측정 주</time> · ${source('places-cafes--gg-gimpo')}</p>
      <h1 id="browse-title">나는 연못, 친구는 브런치.<br>둘 다 되는 곳이 있을까?</h1>
      <p>친구와 카페를 하나씩 찜했어요. 두 곳 모두 연못과 브런치가 함께 있는지는 알 수 없었어요.</p></div>
      <div class="first-case-route" aria-label="두 사람이 고른 취향"><ol><li><img src="/art/gimpo-pond.webp" width="900" height="600" alt=""><strong>연못</strong><span>푸른한옥</span></li>
        <li><img src="/art/gimpo-brunch.webp" width="900" height="600" alt=""><strong>브런치</strong><span>카페 드 첼시</span></li></ol>
        <div class="first-case-meeting"><a href="/cases/gimpo" class="primary-button">다른 카페까지 함께 찾기</a></div>
        <div class="first-case-secondary"><a class="text-action" href="#browse-area">우리 조건 고르기</a><a class="text-action" href="/cases/changes">두 주 비교</a></div>
        <p class="first-case-help">혼자 두 가지, 친구와는 하나씩 골라요. GenRank의 AI 답변과 장소 안내를 대조해요.</p>
        <details class="first-case-more"><summary>카페 외 다른 사례</summary><a href="/cases/national-museum">국립중앙박물관 · 가족 나들이와 전시</a><a href="/cases/layeon">라연 · 제철 재료와 한식</a></details></div></section>` :
      `<div class="browse-heading"><h1 id="browse-title">두 취향이 만나는 한 곳</h1><p class="story-scope">${source(topic?.question)}${topic ? ` · <time datetime="${escape(topic.week)}">${escape(topic.week)}</time> 측정 주` : ' · 질문별 원문과 측정 주는 목록에서 확인하세요.'}</p></div>`}
    ${featured ? '<section class="saved-conditions" data-saved-conditions hidden aria-label="저장한 조건"></section>' : ''}
    <div class="browse-controls">${filters(model, escape)}${scopeLinks(model, escape)}</div>
    <section id="browse-results" aria-labelledby="browse-results-title"><div class="browse-result-heading">
      <div><h2 id="browse-results-title">${escape(scopeTitle)}</h2>
        ${questionCount ? `<p class="browse-metrics">${siteCount ? `<strong>두 조건이 맞는 장소 ${siteCount}곳</strong> ` : ''}<span>질문 ${questionCount}개</span>
        <time datetime="${today}" class="browse-date">${today.slice(5).replace('-', '월 ')}일 기준</time></p>` : ''}</div>
      ${region && questionCount ? `<div class="browse-region-actions"><a href="#browse-area">지역 변경</a>
        <a href="${escape(exploreUrl(stateFor(model, { area: '' })))}#browse-results">지역 제한 풀기</a></div>` : ''}
    </div>${questionCount || state.view ? '<p class="browse-method">지역을 고르면 선택할 곳과 추천받을 곳 모두 그 안에서 찾아요. 주소가 같아도 다른 시설·전시는 각각 세요.</p>' : ''}${state.view ? mapMarkup(model, escape) : ''}
    <div class="browse-result-body">${questionList(model, escape)}${chart(model, escape)}</div>
    </section>
  </section>`;
}

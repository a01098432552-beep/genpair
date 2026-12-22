import { categories, mapsUrl, questionUrl, topicUrl } from './catalog.js';
import { explainComparison } from './provenance.js';
import { comparisonRecord } from './week-comparison.js';
import { addressMarkup, reviewCountsMarkup } from '../public/result-proof.js';
import { reviewedCases } from './data/reviewed-cases.js';
import { reviewedCaseClassification, runReviewedCase } from './case-comparison.js';
import weeks from './data/week-examples.json' with { type: 'json' };
import { sourceCreditLink } from './source-credit.js';

export const storyPaths = ['/cases/changes', ...reviewedCases.map(({ id }) => '/cases/' + id)];
const caseDescriptions = { 'split-answers': '두 답에서 찾은 조합', 'same-answer': '한 답에서도 확인',
  'public-source': '장소 안내로 보완', unconfirmed: '근거 확인 중' };
const caseTypes = new Map();

function caseDescription(fixture) {
  if (!caseTypes.has(fixture.id)) {
    caseTypes.set(fixture.id, caseDescriptions[reviewedCaseClassification(runReviewedCase(fixture)?.reviewed)]);
  }
  return caseTypes.get(fixture.id);
}

export function comparisonStory(path, escape) {
  const fixture = reviewedCases.find(({ id }) => path === '/cases/' + id);
  if (!fixture) return null;
  const { slug, week, category, label } = fixture;
  const compared = runReviewedCase(fixture);
  if (!compared) return null;
  const { edition, choices } = compared;
  const result = explainComparison(edition, compared.result);
  if (result.state !== 'verified' || result.place.id !== fixture.place) return null;
  const { place, selected, provenance } = result;
  const title = `${label}에서 ${selected.map(({ reason }) => reason).join(' + ')} 찾기`;
  const address = place.address;
  const copy = `${selected.map(({ venue, reason }) => `${venue}의 ${reason}`).join(', ')}. ${week} 측정 주에 두 조건을 확인한 곳은 ${place.name}입니다.`;
  const publicPath = topicUrl(category, slug);
  const evidence = provenance.conditions.map(({ reason, answerModels, publicSources }) => `<li><strong>${escape(reason)}</strong>
    <span>${escape((provenance.reasonModels?.[reason] || answerModels).join(', ') || '기관·매장 안내에서 확인')}${provenance.review ? ` · 이 조건을 설명한 AI 답변 ${provenance.review.byReason[reason]}개` : ''}</span>${publicSources.map((source) =>
      `<a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(fixture.sourceLabels?.[source.url] || source.title)} ↗</a>`).join('')}</li>`).join('');
  const origins = provenance.origins.map(({ reason, venue, answerModel, publicSource }) => `<li><span>${escape(venue)}</span><strong>${escape(reason)}</strong>
    <a href="${escape(publicSource?.url || provenance.questionUrl)}" target="_blank" rel="noopener noreferrer">${escape(answerModel || publicSource?.title || '공개 근거')} ↗</a></li>`).join('');
  const classification = reviewedCaseClassification(compared.reviewed);
  const split = classification === 'split-answers' && provenance.review;
  const highlights = split ? `<div class="story-finding story-highlights">${reviewCountsMarkup(provenance.review)}
    <p>두 조건을 함께 설명한 답변은 ${provenance.review.together}개였어요.</p></div>` : '';
  const mentions = provenance.review ? `AI 답변 ${provenance.review.answers}개 중 ${provenance.review.mentions}개가 이 장소를 소개했어요.` : '';
  const note = split ? `<p><strong>한 답엔 없던 조합을 찾았어요.</strong> ${mentions}</p>`
    : provenance.review ? `<div class="story-finding">${reviewCountsMarkup(provenance.review)}
    <p><strong>${classification === 'same-answer' ? `${escape(provenance.sharedAnswerModels.join(', '))}의 답변에도 두 조건이 함께 있어요.`
      : 'AI가 소개한 장소에서 나머지 조건을 공개 안내로 확인했어요.'}</strong></p>
    <p>${mentions}</p></div>`
    : provenance.sharedAnswerModels.length ? `<p class="story-finding"><strong>${escape(provenance.sharedAnswerModels.join(', '))}</strong>의 답변에도 두 조건이 함께 있어요.</p>` : '';
  const record = comparisonRecord(edition, choices);
  const featured = fixture.id === 'gimpo' ? `<figure class="story-picked" aria-labelledby="story-picked-title"><figcaption id="story-picked-title">처음 고른 두 카페</figcaption>
    <ol class="story-illustrated-origins">${provenance.origins.map(({ venue, reason }, index) => `<li><img src="/art/${['gimpo-pond', 'gimpo-brunch'][index]}.webp" alt="" width="900" height="600" loading="lazy"><strong>${escape(reason)}</strong><span>${escape(venue)}</span></li>`).join('')}</ol></figure>` : '';
  return { title, copy, image: place.image, category, placeName: place.name, body: `<div class="story-result" id="story-result">
    <div class="story-result-first"><p class="story-scope">${escape(label)} ${escape(categories[category])} · <time datetime="${escape(week)}">${escape(week)}</time> 측정 주 · ${sourceCreditLink(provenance.questionUrl, escape)}</p>
    <h1>${escape(place.name)}</h1>${highlights}<p>${addressMarkup(address)}</p><p class="story-scope">방문일 운영은 별도 확인</p></div>
    <div class="actions story-actions story-primary-actions"><a class="primary-button" href="${escape(mapsUrl(place))}" target="_blank" rel="noopener noreferrer">지도 보기 ↗</a>
    <button type="button" class="outline-button" data-story-copy="${escape(JSON.stringify([`${place.name}에서 만날까?`, fixture.reasons.join(' · '), address, mapsUrl(place)].join('\n')))}">약속 문구 복사</button></div>${featured}
    <div class="actions story-actions story-secondary-actions">${record ? `<button type="button" class="quiet-button" data-story-save="${escape(JSON.stringify(record))}">이 조건 저장</button>` : ''}<button class="quiet-button" type="button" data-story-share>사례 공유</button></div>
    ${fixture.visitLinks ? `<nav class="actions story-visit" aria-label="공식 관람 안내">${fixture.visitLinks.map(({ title, url }) =>
      `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(title)} ↗</a>`).join('')}</nav>` : ''}
    <p><a href="${escape(publicPath)}">우리 조건으로 다시 고르기</a></p>
    <p role="status" id="story-status"></p>${split ? '' : note}
    <details class="story-proof" open><summary>근거와 원문</summary>${split ? note : ''}<div class="story-origins"><ol>${origins}</ol></div>
    <ul class="story-evidence">${evidence}</ul><p>${escape(fixture.caution || place.note)}</p>${provenance.reviewedOn ? `<p>답변 검수일 ${escape(provenance.reviewedOn)}</p>` : ''}<a href="${escape(provenance.questionUrl)}" target="_blank" rel="noopener noreferrer">GenRank 질문과 AI 답변 ↗</a></details>
    <nav class="story-more" aria-label="다른 검수 사례"><a href="/cases/changes">지난주와 비교한 사례</a><details><summary>다른 근거 사례</summary>
      <ul>${reviewedCases.filter(({ id }) => id !== fixture.id).map((other) => `<li>
      <a href="/cases/${escape(other.id)}">${escape(other.label)} 사례</a> · ${caseDescription(other)}</li>`).join('')}</ul>
      </details></nav></div>` };
}

export function weeksStory(escape) {
  return { title: '같은 두 조건, 다음 주에 달라진 곳',
    copy: `실제 12월 13일과 20일 답변을 ${weeks.comparedOn} 검수 자료로 같은 기준으로 다시 계산했어요.`,
    image: '/art/outdoor.webp', body: `<p>두 주의 측정 방법 버전이 달라요. ‘새로 확인’은 이 비교에서 후보로 추가됐다는 뜻이에요.</p>
    <div class="weekly-stories">${weeks.scenarios.map(({ slug, label, question, choices, timeline, added }) => `<article class="weekly-story">
      <h2>${escape(label)} 카페 <span>${timeline[0].places.length}곳 → ${timeline[1].places.length}곳</span></h2><p>${choices.map(([venue, reason]) => `${escape(venue)}의 ${escape(reason)}`).join(' + ')}</p>
      <p class="story-scope">${sourceCreditLink(questionUrl(question), escape)}</p>
      <div class="story-week-grid">${timeline.map(({ week, version, places }) => `<section><h3><time datetime="${escape(week)}">${escape(week)}</time> 측정 주</h3>
      <p><strong>${places.length}곳</strong></p>${places.length ? `<ul>${places.map(({ name, address, sources }) => `<li>${escape(name)}
      ${added.includes(name) ? '<span class="story-added">새로 확인</span>' : ''}${address ? `<a href="${escape(mapsUrl({ name, address }))}" target="_blank" rel="noopener noreferrer">지도 보기 ↗</a>` : ''}${sources[0] ? `<a href="${escape(sources[0].url)}" target="_blank" rel="noopener noreferrer">공개 근거 ↗</a>` : ''}</li>`).join('')}</ul>` : ''}<small class="story-scope">측정 방법 ${escape(version)}</small></section>`).join('')}</div>
      <p><a href="${escape(topicUrl('cafes', slug) + '?area=' + slug)}">이 지역에서 조건 고르기</a></p></article>`).join('')}</div>
    <button class="outline-button" type="button" data-story-share>이 비교 공유</button><p role="status" id="story-status"></p>` };
}

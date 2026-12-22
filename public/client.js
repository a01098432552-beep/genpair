import { addressMarkup, formatSourceTitle, renderProof, reviewCountsMarkup, safe, safeLink, sourceKey } from './result-proof.js';
import { refreshSavedConditions, saveOnThisDevice } from './saved-conditions.js';
import { shareOrCopy } from './share-action.js';

refreshSavedConditions();

const byId = (id) => document.getElementById(id);
const data = JSON.parse(byId('app-data').textContent);
const { edition, room, role } = data;
const editionRequest = edition && { region: edition.slug, category: edition.category, week: edition.week,
  editionRevision: edition.revision, ...(edition.area ? { area: edition.area.id } : {}) };
const roomEndpoint = room && '/api/rooms/' + room;
const limit = room ? 1 : 2;
const chosen = [];
let roomView = Number.isSafeInteger(data.roomRevision) ? { revision: data.roomRevision } : null;
let lastResult;
let pollHandle;
let pending = false;
let refreshing = false;
let suggestionsRevision = 0;
let roomProposal = null;
let roomEnded = false;

async function api(path, body) {
  const common = { cache: 'no-store', signal: AbortSignal.timeout(8000) };
  let response;
  try {
    response = await fetch(path, body == null ? common : {
      ...common, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error('연결이 지연돼요. 고른 조건을 확인하고 다시 눌러 주세요.');
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('응답을 읽을 수 없어요. 고른 조건은 그대로이니 잠시 후 다시 눌러 주세요.');
  }
  if (!response.ok) {
    const error = new Error(result.error || '요청을 다시 시도해 주세요.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function message(text, roomMessage = false) {
  const element = byId(roomMessage ? 'room-status' : 'selection-status');
  if (element) element.textContent = text;
}

function readStorage(kind, key) {
  try { return window[kind].getItem(key); } catch { return undefined; }
}

function writeStorage(kind, key, value) {
  try { window[kind].setItem(key, value); return true; } catch { return false; }
}

function removeStorage(kind, key) {
  try { window[kind].removeItem(key); return true; } catch { return false; }
}

const inviteStorageMessage = '이 브라우저의 세션 저장소에 초대 링크를 보관할 수 없어요. 저장소 설정을 확인한 뒤 다시 시도해 주세요.';
const carryKey = 'genpair-carry';

function canUseSessionStorage() {
  const key = 'genpair-storage-check';
  const sample = '0'.repeat(128);
  if (!writeStorage('sessionStorage', key, sample)) return false;
  const readable = readStorage('sessionStorage', key) === sample;
  const removed = removeStorage('sessionStorage', key);
  return readable && removed;
}

const button = (id) => document.querySelector('[data-choice="' + CSS.escape(id) + '"]');
const option = (id) => edition?.questions.find((item) => item.id === id);

function selection() {
  return {
    ids: [...chosen],
    allowOther: document.querySelector('input[name="scope"]:checked')?.value === 'others',
    fixedVenue: byId('fixed-venue').value || null,
  };
}

function roomDraftChanged() {
  const saved = roomView?.ownChoice;
  if (!saved) return chosen.length > 0;
  const current = selection();
  return current.ids[0] !== saved.ids[0] || current.allowOther !== saved.allowOther || current.fixedVenue !== saved.fixedVenue;
}

function renderSelection() {
  if (!edition) return;
  for (const element of document.querySelectorAll('[data-choice]')) {
    element.setAttribute('aria-pressed', String(chosen.includes(element.dataset.choice)));
  }
  const starter = byId('starter');
  if (starter) {
    starter.hidden = Boolean(chosen.length);
    const mode = selection().allowOther ? 'others' : 'initial';
    for (const example of starter.querySelectorAll('[data-starter-mode]')) example.hidden = example.dataset.starterMode !== mode;
  }
  byId('count').textContent = `${chosen.length} / ${limit}`;
  byId('selected').innerHTML = chosen.length
    ? chosen.map((id) => '<button class="chip" type="button" data-remove="' + safe(id) + '" aria-label="' + safe(option(id).reason) + ' 선택 취소">' + safe(option(id).reason) + ' <span aria-hidden="true">×</span></button>').join('')
    : `<p>원하는 조건을 ${room ? '하나' : '두 가지'} 골라 주세요.</p>`;
  byId('lock-place').hidden = !chosen.length;
  const original = byId('fixed-venue').value;
  byId('fixed-venue').replaceChildren(new Option('아직 정하지 않았어요', ''));
  for (const venue of new Set(chosen.map((id) => option(id).venue))) byId('fixed-venue').append(new Option(venue, venue));
  if ([...byId('fixed-venue').options].some(({ value }) => value === original)) byId('fixed-venue').value = original;
  const roomEdited = room && roomDraftChanged();
  byId('compare').disabled = pending || chosen.length !== limit || (Boolean(room) && (!roomView || !roomEdited));
  for (const control of document.querySelectorAll('input[name="scope"], #fixed-venue')) control.disabled = pending;
  const actionTitle = !room ? '한 곳 찾기' : roomView?.agreed && roomEdited ? '변경한 조건 저장'
    : roomView?.ownChoice && !roomEdited ? '내 선택 저장됨' : '내 선택 남기기';
  byId('compare').innerHTML = `${safe(actionTitle)} <span aria-hidden="true">→</span>`;
  const mobile = byId('mobile-compare');
  mobile.closest('.mobile-action').hidden = roomEnded || Boolean(roomView?.result && !roomEdited);
  mobile.disabled = byId('compare').disabled;
  mobile.innerHTML = chosen.length === limit
    ? `<span>${chosen.map((id) => safe(option(id).reason)).join(' + ')}</span><strong>${safe(actionTitle)}${mobile.disabled ? '' : ' →'}</strong>`
    : `<span>${chosen.length ? safe(option(chosen[0]).reason) + ' · ' : ''}${room ? '조건을 하나 골라 주세요' : chosen.length ? '하나 더 골라 주세요' : '원하는 조건을 두 가지 골라 주세요'}</span><strong>${chosen.length}/${limit}</strong>`;
}

async function showSuggestions() {
  const area = byId('suggestions');
  if (!area || room) return;
  const revision = ++suggestionsRevision;
  area.hidden = true;
  if (chosen.length !== 1) return;
  const choice = selection();
  const title = option(chosen[0]).reason;
  try {
    const matches = await api('/api/suggestions', { ...editionRequest, choice });
    if (revision !== suggestionsRevision) return;
    area.hidden = false;
    const intro = document.createElement('p');
    intro.textContent = matches.length ? `‘${title}’과 함께 확인한 취향 ${matches.length}개`
      : '지금 고른 조건과 함께 확인한 취향이 아직 없어요. 다른 카드도 고를 수 있어요.';
    area.replaceChildren(intro);
    function appendMatches(parent, items) {
      const row = document.createElement('div');
      row.className = 'suggested-cards';
      for (const item of items) {
        const button = document.createElement('button');
        button.className = 'chip';
        button.type = 'button';
        button.dataset.suggest = item.id;
        button.title = item.place?.name || item.venue;
        button.textContent = `${item.reason} 추가`;
        row.append(button);
      }
      parent.append(row);
    }
    if (matches.length) appendMatches(area, matches.slice(0, 4));
    if (matches.length > 4) {
      const more = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = `함께 확인한 다른 취향 ${matches.length - 4}개`;
      more.append(summary);
      appendMatches(more, matches.slice(4));
      area.append(more);
    }
  } catch {
    if (revision !== suggestionsRevision) return;
    area.hidden = false;
    area.textContent = '다른 조건을 확인할 수 없어요. 카드에서 계속 골라 보세요.';
  }
}

function draftEdited() {
  renderSelection();
  if (room && roomView) drawRoomDecision(roomView);
  else {
    showResult(null);
    void showSuggestions();
  }
}

function choose(id) {
  if (!option(id) || pending) return;
  const index = chosen.indexOf(id);
  if (index >= 0) chosen.splice(index, 1);
  else if (room) chosen.splice(0, chosen.length, id);
  else if (chosen.length < limit) chosen.push(id);
  else return message('고른 조건 옆의 ×를 누르면 하나를 바꿀 수 있어요.');
  message('');
  draftEdited();
}

function resultMarkup(result, { agreed = false, roomDecision = null } = {}) {
  if (!result || (!result.selected?.length && !agreed)) return '';
  const { place, selected = [], availability } = result;
  const verified = result.state === 'verified';
  const duplicate = result.state === 'duplicate';
  const reasons = selected.map(({ reason }) => reason).join(' · ');
  const heading = place && (verified || agreed) ? place.name : agreed ? '약속한 장소 정보를 다시 확인해 주세요' : duplicate
    ? (room ? '둘 다 같은 걸 골랐어요' : '같은 조건을 두 번 골랐어요')
    : '두 조건이 맞는 곳을 아직 못 찾았어요';
  const closedToday = availability?.state === 'regular-closure';
  const badge = agreed && !verified ? '약속한 곳 · 방문 전 확인' : verified
    ? (closedToday ? (agreed ? '약속한 곳 · 오늘 정기 휴관·휴장' : '오늘 정기 휴관·휴장')
      : agreed ? '두 사람이 동의했어요' : '두 조건을 확인한 곳이에요')
    : duplicate ? '조건 하나 바꿔 보기' : '다른 조합 찾아보기';
  const terminology = edition.category === 'cafes' ? '카페' : '장소';
  const facts = result.evidence || place?.facts.filter((fact) => fact.kind !== 'official' && selected.some(({ reason }) => reason === fact.reason)) || [];
  const evidenceGroups = result.evidenceGroups || selected.map(({ reason }) => facts.filter((fact) => fact.reason === reason));
  const provenance = result.provenance;
  const proof = renderProof(evidenceGroups, selected.map(({ reason }) => reason), place?.sources || [], edition.sourceUrl);
  const otherSources = new Map();
  for (const source of place?.sources || []) {
    const key = sourceKey(source);
    if (key && !proof.used.has(key)) otherSources.set(key, source);
  }
  const map = mapFor(place);
  const areaSuffix = edition.area ? '?area=' + encodeURIComponent(edition.area.id) : '';
  const more = edition.area ? `/${areaSuffix}&category=${encodeURIComponent(edition.category)}` : `/categories/${edition.category}#verified`;
  const visitAction = { culture: '전시 일정 보기', show: '공연 예매처 보기', camp: '운영 안내 보기' }[edition.category];
  const visitUrl = place?.ticketUrl || place?.sources?.[0]?.url;
  const canSave = Boolean(result.savedComparison);
  const decision = verified && roomDecision && !roomDecision.agreed ? `<div id="room-actions">${agreementButtons(place.id, roomDecision.ownVote)}</div>` : '';
  const originSummary = provenance?.origins?.length ? `<ol class="result-origins" aria-label="처음 고른 장소와 조건">${provenance.origins.map(({ venue, reason, answerModel, publicSource }) =>
    `<li><span>${safe(venue)}</span><strong>${safe(reason)}</strong><a href="${safeLink(publicSource?.url || provenance.questionUrl)}" target="_blank" rel="noopener noreferrer">${safe(answerModel || '공개 근거')} ↗</a></li>`).join('')}</ol>` : '';
  const split = provenance?.review?.together === 0 && Object.values(provenance.review.byReason).every((count) => count > 0);
  const together = provenance?.sharedAnswerModels?.length ? `${safe(provenance.sharedAnswerModels.join(', '))}의 한 답변에서 두 조건의 설명을 확인했어요.` : '';
  const distinction = provenance?.review ? `<div class="story-finding">${reviewCountsMarkup(provenance.review)}<strong>${split ? '두 답에서 찾은 조합이에요.' : together || 'AI가 소개한 장소의 조건을 공개 안내와 대조했어요.'}</strong><p>
    이 장소를 소개한 답변 ${safe(provenance.review.mentions)}개 · 두 조건을 함께 설명한 답변 ${safe(provenance.review.together)}개 (${safe(provenance.review.answers)}개 확인)</p></div>`
    : together ? `<p class="story-finding">${together}</p>` : '';
  return `<article class="result-layout ${verified ? '' : 'pending'}">
    <div class="result-copy">
      <p class="badge">${badge}</p>
      <h2 id="result-title" tabindex="-1">${safe(heading)}</h2>
      <p>${safe(reasons)}${verified ? ' · ' + (result.isNew ? '범위를 넓혀 찾았어요' : '처음 고른 ' + terminology + '예요') : ''}</p>
      ${!verified && !agreed && place ? `<p>방문 전 다시 확인할 곳 · ${safe(place.name)}</p>` : ''}
      ${(verified || agreed) && place?.address ? `<p>${addressMarkup(place.address)}</p>` : ''}
      ${decision}<div class="actions story-actions">
      ${verified && map ? `<a class="primary-button" href="${safeLink(map)}" target="_blank" rel="noopener noreferrer">네이버 지도 보기 ↗</a>` : ''}
      ${verified && visitAction && visitUrl ? `<a class="outline-button" href="${safeLink(visitUrl)}" target="_blank" rel="noopener noreferrer">${visitAction} ↗</a>` : ''}
      ${verified && (!room || agreed) ? '<button class="outline-button" type="button" data-copy-result>약속 문구 복사</button><button class="quiet-button" type="button" data-share-result>공유</button>' : ''}
      ${!verified && !room ? `<button class="outline-button" type="button" data-copy-inquiry>문의 문구 복사</button><a class="quiet-button" href="${safe(more)}">다른 조합 보기</a>` : ''}
      ${canSave ? '<button class="quiet-button" type="button" data-save-conditions>이 조건 저장</button>' : ''}
      ${!verified && result.canExpand && !room ? '<button class="primary-button" type="button" data-expand>다른 장소도 보기 →</button>' : ''}</div>
      <p id="result-status" role="status"></p>
      ${place?.startsOn || place?.endsOn ? `<p class="result-note">공개 일정 ${safe(place.startsOn || '시작일 미확인')} ~ ${safe(place.endsOn || '종료일 미확인')}</p>` : ''}
      ${closedToday ? `<p class="result-note"><strong>오늘 정기 휴관·휴장 안내</strong> · ${safe(availability.detail)}</p>`
        : ['outside-period', 'unknown-period', 'venue-review'].includes(availability?.state) ? `<p class="result-note"><strong>${safe(availability.label || '일정 확인 필요')}</strong> · ${safe(availability.detail)}</p>`
        : agreed && !verified ? '<p class="result-note">이미 정한 장소는 그대로예요. 방문 전에 장소 안내를 다시 확인해 주세요.</p>'
        : verified ? '<p class="result-note"><strong>오늘 운영은 별도 확인</strong></p>' : ''}
      ${roomDecision?.proposal ? agreementProposalMarkup(roomDecision) : ''}
      ${room && !verified ? roomSuggestionsMarkup(roomDecision) : ''}
      <details class="result-evidence" open><summary>근거와 원문</summary>${originSummary}${distinction}
      ${provenance?.destinationModels?.length ? `<p class="result-note">이 장소를 소개한 답변 · ${safe(provenance.destinationModels.join(', '))}</p>` : ''}
      ${verified && provenance?.conditions?.length ? `<ul class="result-conditions">${provenance.conditions.map(({ reason, answerModels, publicSources }) => `<li><strong>${safe(reason)}</strong><span>${safe((provenance.reasonModels?.[reason] || answerModels).join(', ') || '공개 시설 안내')}${publicSources.length && answerModels.length ? ' · 공개 안내로 대조' : ''}</span></li>`).join('')}</ul>` : ''}
      ${proof.rows ? `<ul class="proof-list">${proof.rows}</ul>${proof.common}` : ''}
      <p class="result-note">${result.incompatible ? '<strong>' + safe(place?.conditionCaution ? '이 장소에서 두 조건을 함께 이용할 수 있는지 확인하지 못했어요.' : '이 장소에서는 두 조건을 함께 이용할 수 없어요.') + '</strong> ' : ''}${safe(place?.conditionCaution || place?.note || (duplicate ? '원하는 것이 하나 겹쳐요. 두 가지를 비교하려면 하나를 바꿔 보세요.' : '고른 조건을 유지하면서 다른 장소를 살펴보거나, 조건 하나를 바꿔 보세요.'))}</p>
      ${!verified ? `<ul class="proof-list">${selected.map((item) => {
        const local = edition.area && edition.places.find((entry) => entry.facts.some(({ entityId }) => entityId === item.entityId));
        const query = ['cafes', 'camp'].includes(edition.category) ? edition.region.label + ' ' + item.venue : item.venue;
        const search = mapFor(local) || 'https://map.naver.com/p/search/' + encodeURIComponent(query);
        const official = item.kind === 'official';
        return `<li><strong>${safe(item.venue)}</strong> · ${safe(item.reason)}<p><a href="${safeLink(official ? item.source?.url : edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">${safe(official ? '공개 자료' : item.model + ' 원문')} ↗</a> · <a href="${safeLink(search)}" target="_blank" rel="noopener noreferrer">지도에서 이름 검색 ↗</a></p></li>`;
      }).join('')}</ul>` : ''}</details>
      <div class="actions">
      ${verified && (!room || agreed) ? '<button class="quiet-button" type="button" data-save-result>최근 약속에 남기기</button>' : ''}
      ${verified && !room ? '<button class="quiet-button" type="button" data-restart>다시 고르기</button>' : ''}
      ${!verified ? room ? `<button class="outline-button" type="button" data-copy-inquiry>문의 문구 복사</button><a class="quiet-button" href="${safe(more)}">다른 조합 보기</a>`
        : selected.map((item) => `<button class="quiet-button" type="button" data-keep="${safe(item.id)}">${safe(item.reason)}만 남기기</button>`).join('') : ''}
      </div>
      ${result.alternatives?.length ? `<div class="solution solo-alternatives"><h3>한 가지는 그대로 두고 찾아보기</h3>
        ${result.alternatives.map(({ keepId, matches }) => `<div><p>‘${safe(option(keepId)?.reason)}’ 유지</p>
        <div class="actions">${matches.map(({ id, reason, place: matched }) => `<button class="chip" type="button" data-keep-and-add="${safe(keepId)}" data-new-reason="${safe(id)}">${safe(reason)} 추가 · ${safe(matched.name)}</button>`).join('')}</div></div>`).join('')}</div>` : ''}
      ${otherSources.size ? `<details open><summary>장소 안내 확인하기</summary><ul>${[...otherSources.values()].map((source) => `<li><a href="${safeLink(source.url)}" target="_blank" rel="noopener noreferrer">${safe(formatSourceTitle(source.title || source.label))} ↗</a> <span>${safe(source.detail)}</span></li>`).join('')}</ul></details>` : ''}
      <p class="result-note"><strong>출처: GenRank.com</strong> · ${safe(edition.week)} 측정 주 · <a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">질문과 AI 원답 ↗</a>
      ${verified && /^[a-z0-9-]+$/u.test(place.id) ? ` · <a href="/places/${safe(edition.category)}/${safe(edition.slug)}/${safe(place.id + areaSuffix)}">이 장소의 공개 근거</a>` : ''}</p>
    </div>
  </article>`;
}

const mapFor = (place) => place?.address ? 'https://map.naver.com/p/search/' + encodeURIComponent([place.address, place.name].join(' ')) : '';

function showResult(result, { agreed = false, roomDecision = null } = {}) {
  lastResult = result;
  const section = byId('result');
  if (section) {
    const keepHeadingFocus = document.activeElement === byId('result-title');
    section.innerHTML = resultMarkup(result, { agreed, roomDecision });
    if (keepHeadingFocus) byId('result-title')?.focus({ preventScroll: true });
  }
}

function focusResult() {
  const title = byId('result-title');
  if (!title) return;
  title.focus({ preventScroll: true });
  byId('result').scrollIntoView({ block: 'start' });
}

function restoreChoice(choice) {
  if (!choice || !edition) return;
  chosen.splice(0, chosen.length, ...choice.ids.filter(option));
  const value = choice.allowOther ? 'others' : 'initial';
  document.querySelector('input[name="scope"][value="' + value + '"]').checked = true;
  renderSelection();
  byId('fixed-venue').value = choice.fixedVenue || '';
}

function updateRoom(view, initial = false) {
  if (!view || roomEnded || (roomView && view.revision < roomView.revision)) return;
  const old = roomView;
  roomView = view;
  if (initial) restoreChoice(view.ownChoice);
  renderSelection();
  if (old && old.revision === view.revision && old.decisionDate === view.decisionDate) return;
  const proposalChanged = roomProposal && (roomProposal.revision !== view.revision || roomProposal.decisionDate !== view.decisionDate);
  if (proposalChanged) closeRoomProposal();
  const status = view.proposal ? '새 후보가 있어요. 두 사람이 다시 동의하기 전까지 약속 장소는 그대로예요.'
    : view.agreed ? '두 사람이 이 장소에 동의했어요.' : view.legacyAgreement ? '예전에 고른 장소를 다시 확인한 뒤 동의해 주세요.'
    : view.rejected ? '한 사람이 다시 고르기로 했어요.'
    : view.ownVote === 'accept' ? '장소에 동의했어요. 친구를 기다려요.'
    : view.otherVote === 'accept' ? '친구가 이 장소에 동의했어요. 내 결정을 남겨 주세요.'
    : view.result ? '두 사람이 고른 조건을 확인해 보세요.'
    : view.ownChoice ? '내 선택을 저장했어요. 친구가 고르면 함께 볼 수 있어요.' : '원하는 조건을 하나 골라 주세요.';
  message(proposalChanged ? '방의 선택이 바뀌었어요. 지금 보이는 제안을 확인해 주세요.' : status, true);
  drawRoomDecision(view);
  if (role === 'owner') showInvite(view.guestJoined);
}

function drawRoomDecision(view) {
  const edited = roomDraftChanged();
  const result = edited && !view.agreed ? null : view.result;
  showResult(result, { agreed: view.agreed, roomDecision: edited ? null : view });
  byId('room-result-jump').hidden = !result;
}

function agreementButtons(placeId, vote, replacement = false) {
  return `<div class="actions"><button class="primary-button" type="button" data-room-action="accept" data-place-id="${safe(placeId)}"${vote === 'accept' ? ' disabled' : ''}>${replacement ? '이 장소로 바꾸기 동의' : '여기 좋아요'}</button>
    <button class="outline-button" type="button" data-room-action="reject" data-place-id="${safe(placeId)}"${vote === 'reject' ? ' disabled' : ''}>${replacement ? '지금 약속 유지' : '다시 고를래요'}</button></div>`;
}

function agreementProposalMarkup(view) {
  const { place, selected } = view.proposal;
  const guide = safeLink(place.sources?.[0]?.url);
  const decision = view.ownVote === 'accept' ? '나는 새 장소에 동의했어요. 친구의 결정을 기다려요.'
    : view.otherVote === 'accept' ? '친구는 새 장소에 동의했어요. 내 결정을 남겨 주세요.'
    : view.rejected ? '지금 약속한 장소를 유지하고 있어요.' : '두 사람 모두 동의해야 약속 장소가 바뀌어요.';
  return `<section id="agreement-proposal" class="solution room-suggestions">
    <h3>다른 장소 후보 · ${safe(place.name)}</h3>
    <p>${selected.map(({ reason }) => safe(reason)).join(' · ')}${place.address ? ' · ' + safe(place.address) : ''}</p>
    ${guide !== '#' ? `<p><a href="${guide}" target="_blank" rel="noopener noreferrer">새 후보 장소 안내 ↗</a></p>` : ''}
    <p>${decision}</p>${agreementButtons(place.id, view.ownVote, true)}</section>`;
}

function roomSuggestionsMarkup(view) {
  if (!view?.ownChoice || !view.otherChoice) return '';
  const expansion = view?.suggestions?.expansion;
  const replacements = view?.suggestions?.replacements || [];
  const placeType = edition.category === 'cafes' ? '카페' : '곳';
  const own = option(view.ownChoice.ids[0]);
  const friend = option(view.otherChoice.ids[0]);
  return `<section id="room-suggestions" class="room-suggestions" aria-label="다음에 할 수 있는 일">
    ${expansion ? `<div class="solution"><h3>둘이 원한 취향 그대로</h3>
    <p><strong>${safe(own.reason)} + ${safe(friend.reason)}</strong> · 두 사람 모두 범위를 넓히면 ${safe(expansion.name)}도 후보에 들어와요.</p>
    ${view.ownChoice.allowOther ? '<p>친구가 범위를 넓힐지 고르고 있어요.</p>'
      : `${view.otherChoice.allowOther ? `<p>친구는 다른 ${placeType}도 좋다고 했어요.</p>` : ''}
      <button class="outline-button" type="button" data-preview-scope>다른 ${placeType}도 볼게요</button>`}</div>` : ''}
    <div class="solution"><h3>나만 바꾸기</h3>
    <p>친구의 선택은 그대로예요 · <strong>${safe(friend.reason)} · ${safe(friend.venue)}</strong></p>
    <div class="actions">${replacements.map(({ id, reason }) => `<button class="chip" type="button" data-preview-reason="${safe(id)}">‘${safe(reason)}’ 비교하기</button>`).join('')}
    <button class="quiet-button" type="button" data-back>내 취향 다시 고르기</button></div></div></section>`;
}

function closeRoomProposal() {
  roomProposal = null;
  const dialog = byId('room-change');
  if (dialog?.open) dialog.close();
  byId('room-change-content')?.replaceChildren();
}

function previewRoomSuggestion(kind, id) {
  if (pending || roomEnded || !roomView?.suggestions || roomDraftChanged()) return;
  const { ownChoice, otherChoice, revision, suggestions } = roomView;
  const replacement = suggestions.replacements.find((item) => item.id === id);
  const place = kind === 'scope' ? suggestions.expansion : replacement?.place;
  if (!place || (kind === 'scope' && ownChoice.allowOther)) return;
  const own = option(ownChoice.ids[0]);
  const friend = option(otherChoice.ids[0]);
  const placeType = edition.category === 'cafes' ? '카페' : '곳';
  roomProposal = { revision, decisionDate: roomView.decisionDate, kind, id, placeId: place.id };
  byId('room-change-content').innerHTML = `<h2 id="room-change-title">${kind === 'scope' ? '내가 볼 범위 넓히기' : '내 취향 바꾸기'}</h2>
    <dl class="proposal-summary">
      <div><dt>지금 내 선택</dt><dd>${safe(own.reason)} · ${safe(own.venue)}${kind === 'scope' ? ' · 고른 곳만' : ''}</dd></div>
      <div><dt>바뀔 내 선택</dt><dd>${kind === 'scope' ? `${safe(own.reason)} · 다른 ${placeType}도 좋아` : `${safe(replacement.reason)} · ${safe(replacement.venue)}`}</dd></div>
      <div><dt>친구 선택은 그대로</dt><dd>${safe(friend.reason)} · ${safe(friend.venue)}</dd></div>
      <div><dt>두 취향을 확인한 곳</dt><dd>${safe(place.name)}</dd></div>
    </dl>
    <p>${kind === 'scope' && !otherChoice.allowOther ? '친구도 범위를 넓힌 뒤 이 장소를 함께 볼 수 있어요.' : '친구가 고른 취향과 범위는 그대로예요.'} 결과가 나오면 둘 다 장소에 다시 동의해야 해요.</p>
    <div class="actions"><button class="primary-button" type="button" data-apply-room-suggestion>${kind === 'scope' ? '내 범위 넓히기' : '내 선택 바꾸기'}</button>
    <button class="outline-button" type="button" data-close-room-suggestion>취소</button></div>
    <p id="room-change-status" role="status"></p>`;
  byId('room-change').showModal();
}

async function applyRoomSuggestion() {
  const proposal = roomProposal;
  if (!proposal || pending || roomDraftChanged() || proposal.revision !== roomView?.revision) return;
  const dialog = byId('room-change');
  const controls = dialog.querySelectorAll('button');
  for (const control of controls) control.disabled = true;
  byId('room-change-status').textContent = '내 선택을 적용하고 있어요…';
  pending = true;
  renderSelection();
  try {
    const { revision, kind, id, placeId } = proposal;
    const suggestion = { kind, id, placeId };
    const view = await api(roomEndpoint, { action: 'apply-suggestion', revision, suggestion });
    closeRoomProposal();
    updateRoom(view, true);
    if (view.result?.state === 'verified') focusResult();
    else message('내 범위를 넓혔어요. 친구의 선택을 기다려요.', true);
  } catch (error) {
    if ([404, 409, 422].includes(error.status)) {
      closeRoomProposal();
      pending = false;
      await refreshRoom();
      if (!roomEnded && roomView) {
        drawRoomDecision(roomView);
        message('선택이나 확인 가능한 장소가 바뀌었어요. 최신 제안을 확인해 주세요.', true);
      }
    } else if (dialog.open) byId('room-change-status').textContent = error.message;
  } finally {
    pending = false;
    for (const control of controls) control.disabled = false;
    renderSelection();
  }
}

function showInvite(guestJoined) {
  const banner = byId('room-invite');
  if (!banner) return;
  if (guestJoined) {
    removeStorage('sessionStorage', 'invite-' + room);
    banner.innerHTML = '<p>친구가 방에 들어왔어요.</p>';
    return;
  }
  const invite = readStorage('sessionStorage', 'invite-' + room);
  banner.innerHTML = invite
    ? `<label for="invite-url">친구가 열 비공개 링크</label><input id="invite-url" type="url" value="${safe(new URL(invite, location.origin).href)}" readonly><button class="outline-button" type="button" data-copy-invite>초대 링크 복사</button>`
    : '<button class="outline-button" type="button" data-renew-invite>새 초대 링크 만들기</button>';
}

function endRoom() {
  roomEnded = true;
  roomView = null;
  removeStorage('sessionStorage', 'invite-' + room);
  clearInterval(pollHandle);
  closeRoomProposal();
  showResult(null);
  byId('room-invite')?.replaceChildren();
  for (const element of document.querySelectorAll('#room-result-jump, .workspace, .mobile-action')) element.hidden = true;
}

async function refreshRoom() {
  if (document.hidden || pending || refreshing || roomEnded) return;
  refreshing = true;
  try {
    const view = await api(roomEndpoint);
    if (view.editionUnavailable) message('이 방의 선택 화면을 열 수 없어요. 초대 링크는 철회할 수 있어요.', true);
    else updateRoom(view, !roomView);
  } catch (error) {
    message(error.message, true);
    if (error.status === 404) endRoom();
  } finally {
    refreshing = false;
  }
}

async function compare() {
  if (chosen.length !== limit || pending || (room && !roomView)) return;
  const choice = selection();
  let moveToResult = false;
  pending = true;
  renderSelection();
  message('고른 조건과 장소를 확인하고 있어요…');
  try {
    if (room) {
      const previous = roomView;
      try {
        updateRoom(await api(roomEndpoint, { action: 'choose', revision: previous.revision, choice }));
      } catch (error) {
        if (error.status !== 409) throw error;
        const latest = await api(roomEndpoint);
        updateRoom(latest);
        if (JSON.stringify(latest.ownChoice) !== JSON.stringify(previous.ownChoice)) {
          return message('다른 화면에서 내 선택이 갱신됐어요. 이 화면에서 고른 조건을 남길지 확인한 뒤 다시 눌러 주세요.');
        }
        updateRoom(await api(roomEndpoint, { action: 'choose', revision: latest.revision, choice }));
      }
      moveToResult = Boolean(roomView?.result && !roomDraftChanged());
    } else {
      const result = await api('/api/compare', { ...editionRequest, choice });
      showResult(result);
      moveToResult = true;
    }
    message('');
  } catch (error) {
    message(error.status === 409 ? '친구의 선택이 방금 바뀌었어요. 내 조건은 그대로이니 다시 눌러 주세요.' : error.message);
    if (error.status === 409) { pending = false; await refreshRoom(); }
  } finally {
    pending = false;
    renderSelection();
    if (moveToResult) focusResult();
  }
}

const recentKey = 'genpair-recent';
function recentItems() {
  const stored = readStorage('localStorage', recentKey);
  if (stored === undefined) return null;
  try {
    const value = JSON.parse(stored || '[]');
    return Array.isArray(value) ? value.filter((item) => item && typeof item.name === 'string') : [];
  } catch { return []; }
}

const savedReasons = (entry) => Array.isArray(entry.selections) ? entry.selections
  : entry.firstReason ? [{ reason: entry.firstReason, venue: entry.firstVenue }] : [];

function displayRecent() {
  const recent = byId('recent');
  if (!recent) return;
  const items = recentItems() || [];
  recent.hidden = !items.length;
  recent.innerHTML = `<h2>이 기기의 최근 약속</h2><ul>${items.map((entry, index) => `<li><strong>${safe(entry.name)}</strong> · ${safe(entry.reasons)}
    ${savedReasons(entry).map((item, choice) => `<button class="quiet-button" type="button" data-reuse-recent="${index}" data-reuse-reason="${choice}">‘${safe(item.reason)}’만 남겨 다시 찾기</button>`).join('')}
    <button class="quiet-button" type="button" data-clear-recent="${index}">지우기</button></li>`).join('')}</ul><p id="recent-status" role="status"></p>`;
}

async function copy(value, input) {
  try { await navigator.clipboard.writeText(value); return true; } catch {
    if (input) input.select();
    return false;
  }
}

let invitation = '';
if (room && !role) {
  invitation = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  if (!/^[a-f0-9]{64}$/u.test(invitation)) {
    byId('join-room').disabled = true;
    message('이 링크는 철회됐거나, 초대 코드가 없어요.', true);
  }
}

document.addEventListener('click', async (event) => {
  const target = event.target.closest('button, a');
  if (!target) return;
  const id = target.id;
  const props = target.dataset;
  if ('previewScope' in props) return previewRoomSuggestion('scope');
  if (props.previewReason) return previewRoomSuggestion('reason', props.previewReason);
  if ('applyRoomSuggestion' in props) return applyRoomSuggestion();
  if ('closeRoomSuggestion' in props) return closeRoomProposal();
  if (props.startWith && props.startNext && !room && !pending && !chosen.length
    && target.closest('[data-starter-mode]')?.dataset.starterMode === (selection().allowOther ? 'others' : 'initial')) {
    chosen.push(props.startWith, props.startNext);
    draftEdited();
    return compare();
  }
  if ('restart' in props && !room && !pending) {
    chosen.splice(0);
    draftEdited();
    document.querySelector('[data-choice]')?.focus();
    return;
  }
  if (props.keepAndAdd && !room && !pending) {
    const retained = lastResult?.alternatives?.find(({ keepId }) => keepId === props.keepAndAdd);
    if (!retained?.matches.some(({ id }) => id === props.newReason)) return;
    chosen.splice(0, chosen.length, props.keepAndAdd, props.newReason);
    draftEdited();
    return compare();
  }
  if (props.findChoice && room) {
    const choice = button(props.findChoice);
    const containing = choice?.closest('details');
    if (containing) containing.open = true;
    choice?.focus();
    return;
  }
  if (props.choice) return choose(props.choice);
  if (props.suggest) return choose(props.suggest);
  if (props.keep && option(props.keep)) {
    chosen.splice(0, chosen.length, props.keep);
    draftEdited();
    message('이 조건을 남겨 두었어요. 다른 조건을 골라 주세요.');
    const more = document.querySelector('.more-reasons');
    if (more) more.open = true;
    document.querySelector('[data-choice][aria-pressed="false"]')?.focus();
    return;
  }
  if (props.remove) { choose(props.remove); button(props.remove)?.focus(); return; }
  if (id === 'compare' || id === 'mobile-compare' || 'expand' in props) {
    if ('expand' in props) document.querySelector('input[name="scope"][value="others"]').checked = true;
    return compare();
  }
  if ('back' in props) {
    const selected = chosen[0];
    if (selected) choose(selected);
    (button(selected) || document.querySelector('[data-choice]'))?.focus();
    return;
  }
  if (id === 'region-open') return byId('regions')?.showModal();
  if (id === 'region-close') return byId('regions')?.close();
  if (id === 'create-room') return byId('invite-dialog')?.showModal();
  if (id === 'invite-close') return byId('invite-dialog')?.close();
  if (target.matches('.region-list a, .topics a') && chosen.length && !confirm('다른 지역이나 주제를 열면 새 선택을 시작해요. 이동할까요?')) return event.preventDefault();
  if (id === 'invite-confirm') {
    const status = byId('invite-error');
    if (!canUseSessionStorage()) {
      status.textContent = inviteStorageMessage;
      return;
    }
    status.textContent = '';
    target.disabled = true;
    try {
      const result = await api('/api/rooms', editionRequest);
      if (!writeStorage('sessionStorage', 'invite-' + result.id, result.invitePath)) throw new Error(inviteStorageMessage);
      location.assign('/room/' + result.id);
    } catch (error) {
      status.textContent = error.message;
      target.disabled = false;
    }
  }
  if (id === 'join-room') {
    target.disabled = true;
    try {
      await api(roomEndpoint + '/join', { consent: true, invite: invitation });
      location.reload();
    } catch (error) { message(error.message, true); }
  }
  if ('renewInvite' in props) {
    if (!canUseSessionStorage()) return message(inviteStorageMessage, true);
    target.disabled = true;
    try {
      const result = await api(roomEndpoint + '/invite', {});
      if (!writeStorage('sessionStorage', 'invite-' + room, result.invitePath)) throw new Error(inviteStorageMessage);
      await refreshRoom();
    } catch (error) { message(error.message, true); }
    finally { target.disabled = false; }
  }
  if ('copyInvite' in props) {
    const input = byId('invite-url');
    const copied = await copy(input.value, input);
    message(copied ? '초대 링크를 복사했어요.' : '표시한 링크를 복사해서 친구에게 보내 주세요.', true);
  }
  if (props.roomAction && roomView) {
    const value = props.roomAction;
    if (value === 'revoke' && !confirm('둘 다 이 방을 다시 열 수 없어요. 이미 복사한 문구는 남아요. 철회할까요?')) return;
    try {
      const action = value === 'revoke' ? 'revoke' : 'vote';
      let info;
      try {
        info = await api(roomEndpoint, { action, vote: value, revision: roomView.revision, placeId: props.placeId });
      } catch (error) {
        if (error.status !== 409 || action !== 'revoke') throw error;
        const latest = await api(roomEndpoint);
        info = await api(roomEndpoint, { action, revision: latest.revision });
      }
      if (info.revoked) {
        endRoom();
        target.disabled = true;
        message('초대 링크를 철회했어요.', true);
      } else updateRoom(info);
    } catch (error) {
      if (error.status === 409) {
        await refreshRoom();
        message('방 안의 선택이나 동의가 바뀌었어요. 새 결과를 보고 다시 결정해 주세요.', true);
      } else message(error.message, true);
    }
  }
  if ('copyInquiry' in props && lastResult?.state !== 'verified' && lastResult?.selected) {
    const names = lastResult.place ? [lastResult.place.name] : [...new Set(lastResult.selected.map((item) => item.venue))];
    const conditions = [...new Set(lastResult.selected.map((item) => item.reason))];
    const text = ['방문 전에 이용할 수 있는 조건을 확인하고 싶어요.', '장소: ' + names.join(' · '), '확인할 내용: ' + conditions.join(' · ')].join('\n');
    const copied = await copy(text);
    const status = byId('result-status');
    if (status) status.textContent = copied ? '문의 문구를 복사했어요.' : text;
  }
  if ('saveConditions' in props && lastResult?.savedComparison) {
    const status = byId('result-status');
    if (status) status.textContent = saveOnThisDevice(lastResult.savedComparison) ? '이 기기에 조건을 저장했어요.' : '이 기기에 저장할 수 없어요.';
  }
  if (('copyResult' in props || 'saveResult' in props || 'shareResult' in props) && lastResult?.state === 'verified') {
    const { place, selected } = lastResult;
    const reasons = selected.map(({ reason }) => reason).join(' · ');
    const text = [`${place.name}에서 만날까?`, reasons, place.address, mapFor(place)].filter(Boolean).join('\n');
    if ('shareResult' in props) {
      const status = byId('result-status');
      if (status) status.textContent = await shareOrCopy({ title: place.name, text });
    } else if ('copyResult' in props) {
      const copied = await copy(text);
      const status = byId('result-status');
      if (status) status.textContent = copied ? '약속 문구를 복사했어요.' : text;
    } else {
      const status = byId('result-status');
      const items = recentItems();
      if (!items) {
        status.textContent = '이 기기에서 저장할 수 없어요.';
        return;
      }
      const identity = JSON.stringify([edition.question, place.id, selected.map((item) => item.reason).sort()]);
      const previous = items.filter((item) => item.identity !== identity);
      const record = { identity, name: place.name, reasons, category: edition.category, region: edition.slug, question: edition.question,
        selections: selected.map(({ reason, venue }) => ({ reason, venue })) };
      if (!writeStorage('localStorage', recentKey, JSON.stringify([record, ...previous].slice(0, 8)))) {
        status.textContent = '이 기기에서 저장할 수 없어요.';
        return;
      }
      displayRecent();
      status.textContent = '이 기기의 최근 약속에 남겼어요.';
    }
  }
  if ('clearRecent' in props) {
    const items = recentItems();
    if (items) items.splice(Number(props.clearRecent), 1);
    if (items && writeStorage('localStorage', recentKey, JSON.stringify(items))) displayRecent();
    else byId('recent-status').textContent = '이 브라우저에서 최근 약속을 지울 수 없어요.';
  }
  if ('reuseRecent' in props) {
    const items = recentItems();
    const status = byId('recent-status');
    if (!items) {
      status.textContent = '최근 약속을 읽을 수 없어요. 화면에서 조건을 직접 골라 주세요.';
      return;
    }
    const entry = items[Number(props.reuseRecent)];
    if (!entry || !/^[a-z0-9-]+$/u.test(entry.region) || !/^[a-z]+$/u.test(entry.category)) return;
    const selected = savedReasons(entry)[Number(props.reuseReason)];
    if (!selected) return;
    const carry = JSON.stringify({ question: entry.question, reason: selected.reason, venue: selected.venue });
    if (!canUseSessionStorage() || !writeStorage('sessionStorage', carryKey, carry)) {
      status.textContent = '고른 조건을 가져올 수 없어요. 화면에서 조건을 직접 골라 주세요.';
      return;
    }
    location.assign(entry.category === 'cafes' ? '/regions/' + entry.region : '/topics/' + entry.category + '/' + entry.region);
  }
});

function filterRegions() {
  const string = byId('region-search').value.normalize('NFKC').trim().toLowerCase();
  const onlyReviewed = byId('region-reviewed')?.checked;
  const onlyOpenDays = byId('region-open-today')?.checked;
  let count = 0;
  for (const entry of document.querySelectorAll('[data-region-search]')) {
    entry.hidden = !entry.dataset.regionSearch.toLowerCase().includes(string) || (onlyReviewed && entry.dataset.reviewed !== 'true')
      || (onlyOpenDays && entry.dataset.unavailable === 'true');
    if (!entry.hidden) count += 1;
  }
  byId('region-count').textContent = count ? `${count}개 결과` : '검색 결과가 없어요.';
}
byId('region-search')?.addEventListener('input', filterRegions);
byId('region-reviewed')?.addEventListener('change', filterRegions);
byId('region-open-today')?.addEventListener('change', filterRegions);
byId('room-change')?.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!pending) closeRoomProposal();
});
for (const input of document.querySelectorAll('input[name="scope"], #fixed-venue')) input.addEventListener('change', draftEdited);

if (edition) {
  renderSelection();
  const carry = !room && readStorage('sessionStorage', carryKey);
  if (carry && removeStorage('sessionStorage', carryKey)) {
    try {
      const entry = JSON.parse(carry);
      const found = (!entry.question || entry.question === edition.question) && edition.questions.find((item) => entry.reason === item.reason && entry.venue === item.venue);
      if (found) choose(found.id);
      else message('이번 주 답변에서 지난 조건을 찾지 못했어요. 새로 골라 주세요.');
    } catch { message('조건을 새로 골라 주세요.'); }
  }
}
if (role && edition) {
  void refreshRoom();
  pollHandle = setInterval(refreshRoom, 3000);
  document.addEventListener('visibilitychange', refreshRoom);
}
displayRecent();

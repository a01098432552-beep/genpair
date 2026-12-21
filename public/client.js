const byId = (id) => document.getElementById(id);
const data = JSON.parse(byId('app-data').textContent);
const { edition, room, role } = data;
const roomEndpoint = room && '/api/rooms/' + room;
const limit = room ? 1 : 2;
const chosen = [];
let roomView;
let lastResult;
let pollHandle;
let pending = false;
let refreshing = false;
let suggestionsRevision = 0;

function safe(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? safe(url.toString()) : '#';
  } catch {
    return '#';
  }
}

async function api(path, body) {
  const common = { cache: 'no-store', signal: AbortSignal.timeout(8000) };
  let response;
  try {
    response = await fetch(path, body == null ? common : {
      ...common, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error('연결이 지연돼요. 고른 이유를 확인하고 다시 눌러 주세요.');
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('응답을 읽을 수 없어요. 고른 이유를 유지하고 있으니 잠시 후 다시 눌러 주세요.');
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
  byId('count').textContent = `${chosen.length} / ${limit}`;
  byId('selected').innerHTML = chosen.length
    ? chosen.map((id) => '<button class="chip" type="button" data-remove="' + safe(id) + '" aria-label="' + safe(option(id).reason) + ' 선택 취소">' + safe(option(id).reason) + ' <span aria-hidden="true">×</span></button>').join('')
    : `<p>마음에 드는 이유 ${room ? '하나를' : '두 개를'} 골라 주세요.</p>`;
  byId('lock-place').hidden = !chosen.length;
  const original = byId('fixed-venue').value;
  byId('fixed-venue').replaceChildren(new Option('아직 정하지 않았어요', ''));
  for (const venue of new Set(chosen.map((id) => option(id).venue))) byId('fixed-venue').append(new Option(venue, venue));
  if ([...byId('fixed-venue').options].some(({ value }) => value === original)) byId('fixed-venue').value = original;
  const roomEdited = room && roomDraftChanged();
  byId('compare').disabled = pending || chosen.length !== limit || (Boolean(room) && (!roomView || !roomEdited));
  for (const control of document.querySelectorAll('input[name="scope"], #fixed-venue')) control.disabled = pending;
  const actionTitle = !room ? '한 곳 찾기' : roomView?.agreed && roomEdited ? '변경한 이유 저장'
    : roomView?.ownChoice && !roomEdited ? '내 선택 저장됨' : '내 선택 남기기';
  byId('compare').innerHTML = `${safe(actionTitle)} <span aria-hidden="true">→</span>`;
  const mobile = byId('mobile-compare');
  mobile.closest('.mobile-action').hidden = Boolean(roomView?.agreed && !roomEdited);
  mobile.disabled = byId('compare').disabled;
  mobile.innerHTML = chosen.length === limit
    ? `<span>${chosen.map((id) => safe(option(id).reason)).join(' + ')}</span><strong>${safe(actionTitle)}${mobile.disabled ? '' : ' →'}</strong>`
    : `<span>${chosen.length ? safe(option(chosen[0]).reason) + ' · ' : ''}${room ? '이유 하나를 골라 주세요' : chosen.length ? '하나 더 골라 주세요' : '이유 두 개를 골라 주세요'}</span><strong>${chosen.length}/${limit}</strong>`;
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
    const matches = await api('/api/suggestions', { region: edition.slug, category: edition.category, week: edition.week, choice });
    if (revision !== suggestionsRevision) return;
    area.hidden = false;
    area.innerHTML = matches.length
      ? `<p>‘${safe(title)}’ · 함께 확인한 이유</p>${matches.map((item) => `<button class="chip" type="button" data-suggest="${safe(item.id)}" title="${safe(item.venue)}">${safe(item.reason)} +</button>`).join(' ')}`
      : '<p>아직 함께 확인한 조합이 없어요. AI가 소개한 이유는 계속 찾아볼 수 있어요.</p>';
  } catch {
    if (revision !== suggestionsRevision) return;
    area.hidden = false;
    area.innerHTML = '<p>다른 이유를 확인할 수 없어요. 카드에서 계속 골라 보세요.</p>';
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
  else return message('고른 이유에 있는 ×를 눌러 하나를 바꿀 수 있어요.');
  message('');
  draftEdited();
}

function resultMarkup(result, agreed = false) {
  if (!result || !result.selected?.length) return '';
  const { place, selected, availability } = result;
  const verified = result.state === 'verified';
  const duplicate = result.state === 'duplicate';
  const reasons = selected.map(({ reason }) => reason).join(' · ');
  const heading = verified ? place.name : place ? place.name : duplicate ? '같은 이유를 골랐어요' : '두 이유가 확인된 곳이 아직 없어요';
  const terminology = edition.category === 'cafes' ? '카페' : '장소';
  const facts = place?.facts.filter((fact) => selected.some(({ reason }) => reason === fact.reason)) || [];
  const sameModel = facts.length > 1 && new Set(facts.map((fact) => fact.modelId || fact.model)).size === 1;
  const map = mapFor(place);
  const visitAction = { culture: '전시 일정 보기', show: '공연 예매처 보기', camp: '운영 안내 보기' }[edition.category];
  const visitUrl = place?.ticketUrl || place?.sources?.[0]?.url;
  return `<article class="result-layout ${verified ? '' : 'pending'}">
    ${verified && place.image && /^\/art\/[\w-]+\.webp$/u.test(place.image) ? `<img src="${safe(place.image)}" width="900" height="600" alt="">` : ''}
    <div class="result-copy">
      <p class="badge">${agreed ? '두 사람이 동의했어요' : verified ? '두 이유를 함께 확인했어요' : duplicate ? '공통 관심사' : '확인 필요'}</p>
      <h2>${safe(heading)}</h2>
      <p>${safe(reasons)}${verified ? ' · ' + (result.isNew ? '다른 ' + terminology + '에서 찾았어요' : '처음 고른 ' + terminology + '예요') : ''}</p>
      ${verified && place.address ? `<p>${safe(place.address)}</p>` : ''}
      ${verified && place.coverage?.together === 0 ? `<p class="result-note">이 질문에서 AI ${safe(place.coverage.responses)}종 중 ${safe(place.coverage.mentions)}종이 ${safe(place.name)}를 소개했어요. 이 카페 설명에 연못과 브런치를 함께 적은 답은 없었어요.</p>` : ''}
      ${place?.startsOn || place?.endsOn ? `<p class="result-note">공개 일정 ${safe(place.startsOn || '시작일 미확인')} ~ ${safe(place.endsOn || '종료일 미확인')}</p>` : ''}
      ${availability?.state === 'regular-closure' ? `<p class="result-note"><strong>오늘 정기 휴관·휴장 안내</strong> · ${safe(availability.detail)}</p>`
        : availability?.state === 'outside-period' || availability?.state === 'unknown-period' ? `<p class="result-note"><strong>${safe(availability.label || '일정 확인 필요')}</strong> · ${safe(availability.detail)}</p>`
        : verified ? '<p class="result-note"><strong>오늘 운영은 별도 확인</strong></p>' : ''}
      ${sameModel ? '<p class="result-note">두 이유는 같은 AI의 답변에서 확인했어요.</p>' : ''}
      ${facts.length ? `<ul class="proof-list">${facts.map((fact) => `<li><strong>${safe(fact.reason)}</strong> · <a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">${safe(fact.model)} 원문 ↗</a><p>${safe(fact.detail)}</p></li>`).join('')}</ul>` : ''}
      <p class="result-note">${safe(place?.note || (duplicate ? '좋아하는 것이 하나 겹쳐요. 다른 이유도 비교하려면 하나를 바꿔 보세요.' : '고른 장소와 이유는 그대로 두었어요. 다른 장소도 살펴보거나, 두 이유 중 하나를 바꿔 보세요.'))}</p>
      ${!verified ? `<ul class="proof-list">${selected.map((item) => {
        const query = ['cafes', 'camp'].includes(edition.category) ? edition.region.label + ' ' + item.venue : item.venue;
        const search = 'https://map.naver.com/p/search/' + encodeURIComponent(query);
        return `<li><strong>${safe(item.venue)}</strong> · ${safe(item.reason)}<p><a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">${safe(item.model)} 원문 ↗</a> · <a href="${safeLink(search)}" target="_blank" rel="noopener noreferrer">지도에서 이름 검색 ↗</a></p></li>`;
      }).join('')}</ul>` : ''}
      <div class="actions">
      ${visitAction && visitUrl ? `<a class="primary-button" href="${safeLink(visitUrl)}" target="_blank" rel="noopener noreferrer">${visitAction} ↗</a>` : ''}
      ${verified && map ? `<a class="${visitAction && visitUrl ? 'outline-button' : 'primary-button'}" href="${safeLink(map)}" target="_blank" rel="noopener noreferrer">네이버 지도 보기 ↗</a>` : ''}
      ${verified && (!room || agreed) ? '<button class="outline-button" type="button" data-copy-result>약속 문구 복사</button><button class="quiet-button" type="button" data-save-result>최근 약속에 남기기</button>' : ''}
      ${!verified ? `<button class="outline-button" type="button" data-copy-inquiry>문의 문구 복사</button>${room ? '<button class="quiet-button" type="button" data-back>내 이유 바꾸기</button>' : selected.map((item) => `<button class="quiet-button" type="button" data-keep="${safe(item.id)}">${safe(item.reason)}만 남기기</button>`).join('')}<a class="quiet-button" href="/categories/${safe(edition.category)}#verified">이 분야의 확인 사례</a>` : ''}
      ${!verified && result.canExpand && !room ? '<button class="primary-button" type="button" data-expand>다른 장소도 보기 →</button>' : ''}
      </div>
      ${place?.sources?.length ? `<details open><summary>공개 근거 보기</summary><ul>${place.sources.map((source) => `<li><a href="${safeLink(source.url)}" target="_blank" rel="noopener noreferrer">${safe(source.title)} ↗</a> <span>${safe(source.detail)}</span></li>`).join('')}</ul></details>` : ''}
      <p class="result-note"><strong>출처: GenRank.com</strong> · ${safe(edition.week)} 측정 주 · <a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">질문과 AI 원답 ↗</a>
      ${verified && /^[a-z0-9-]+$/u.test(place.id) ? ` · <a href="/places/${safe(edition.category)}/${safe(edition.slug)}/${safe(place.id)}">이 장소의 공개 근거</a>` : ''}</p>
      <p id="result-status" role="status"></p>
    </div>
  </article>`;
}

const mapFor = (place) => place?.address ? 'https://map.naver.com/p/search/' + encodeURIComponent([place.address, place.name].join(' ')) : '';

function showResult(result, { focus = false, agreed = false } = {}) {
  lastResult = result;
  const section = byId('result');
  if (section) {
    section.innerHTML = resultMarkup(result, agreed);
    if (focus && result) section.focus();
  }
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
  if (!view) return;
  const old = roomView;
  roomView = view;
  if (initial) restoreChoice(view.ownChoice);
  renderSelection();
  if (old && old.revision === view.revision) return;
  const status = view.agreed ? '두 사람이 이 장소에 동의했어요.' : view.rejected ? '한 사람이 다시 고르기로 했어요.'
    : view.result ? '두 사람이 고른 이유를 확인해 보세요.' : view.ownChoice ? '친구가 이유를 고르면 함께 볼 수 있어요.' : '내가 좋아하는 이유를 하나 골라 주세요.';
  message(status, true);
  drawRoomDecision(view);
  if (role === 'owner') showInvite(view.guestJoined);
}

function drawRoomDecision(view) {
  const edited = roomDraftChanged();
  showResult(edited ? null : view.result, { agreed: view.agreed });
  byId('room-actions').innerHTML = !edited && view.result?.state === 'verified' && !view.agreed
    ? `<div class="actions"><button class="primary-button" type="button" data-room-action="accept"${view.ownVote === 'accept' ? ' disabled' : ''}>여기 좋아요</button><button class="outline-button" type="button" data-room-action="reject"${view.ownVote === 'reject' ? ' disabled' : ''}>다시 고를래요</button></div>` : '';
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

async function refreshRoom() {
  if (document.hidden || pending || refreshing) return;
  refreshing = true;
  try {
    updateRoom(await api(roomEndpoint), !roomView);
  } catch (error) {
    message(error.message, true);
    if (error.status === 404) {
      clearInterval(pollHandle);
      showResult(null);
      byId('room-actions').replaceChildren();
      byId('room-invite').replaceChildren();
      document.querySelector('.workspace').hidden = true;
      document.querySelector('.mobile-action').hidden = true;
    }
  } finally {
    refreshing = false;
  }
}

async function compare() {
  if (chosen.length !== limit || pending || (room && !roomView)) return;
  const choice = selection();
  pending = true;
  renderSelection();
  message('선택한 이유와 장소를 확인하고 있어요…');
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
          return message('다른 화면에서 내 선택이 갱신됐어요. 이 화면에서 고른 이유를 남길지 확인한 뒤 다시 눌러 주세요.');
        }
        updateRoom(await api(roomEndpoint, { action: 'choose', revision: latest.revision, choice }));
      }
    } else {
      const result = await api('/api/compare', { region: edition.slug, category: edition.category, week: edition.week, choice });
      showResult(result, { focus: true });
    }
    message('');
  } catch (error) {
    message(error.status === 409 ? '친구의 선택이 방금 바뀌었어요. 내 이유는 그대로 있으니 다시 눌러 주세요.' : error.message);
    if (error.status === 409) { pending = false; await refreshRoom(); }
  } finally {
    pending = false;
    renderSelection();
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
  if (props.choice) return choose(props.choice);
  if (props.suggest) return choose(props.suggest);
  if (props.keep && option(props.keep)) {
    chosen.splice(0, chosen.length, props.keep);
    draftEdited();
    message('이 이유를 남겨 두었어요. 다른 이유를 골라 주세요.');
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
      const result = await api('/api/rooms', { region: edition.slug, category: edition.category, week: edition.week });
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
    if (value === 'revoke' && !confirm('링크를 철회하면 두 사람 모두 이 방을 다시 열 수 없어요. 철회할까요?')) return;
    try {
      const action = value === 'revoke' ? 'revoke' : 'vote';
      let info;
      try {
        info = await api(roomEndpoint, { action, vote: value, revision: roomView.revision });
      } catch (error) {
        if (error.status !== 409 || action !== 'revoke') throw error;
        const latest = await api(roomEndpoint);
        info = await api(roomEndpoint, { action, revision: latest.revision });
      }
      if (info.revoked) {
        removeStorage('sessionStorage', 'invite-' + room);
        clearInterval(pollHandle);
        document.querySelector('.workspace').hidden = true;
        document.querySelector('.mobile-action').hidden = true;
        byId('room-invite').replaceChildren();
        byId('room-actions').replaceChildren();
        showResult(null);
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
  if (('copyResult' in props || 'saveResult' in props) && lastResult?.state === 'verified') {
    const { place, selected } = lastResult;
    const reasons = selected.map(({ reason }) => reason).join(' · ');
    const text = [`${place.name}에서 만날까?`, reasons, place.address, mapFor(place)].filter(Boolean).join('\n');
    if ('copyResult' in props) {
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
      status.textContent = '최근 약속을 읽을 수 없어요. 화면에서 이유를 직접 골라 주세요.';
      return;
    }
    const entry = items[Number(props.reuseRecent)];
    if (!entry || !/^[a-z0-9-]+$/u.test(entry.region) || !/^[a-z]+$/u.test(entry.category)) return;
    const selected = savedReasons(entry)[Number(props.reuseReason)];
    if (!selected) return;
    const carry = JSON.stringify({ question: entry.question, reason: selected.reason, venue: selected.venue });
    if (!canUseSessionStorage() || !writeStorage('sessionStorage', carryKey, carry)) {
      status.textContent = '고른 이유를 가져올 수 없어요. 화면에서 이유를 직접 골라 주세요.';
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
for (const input of document.querySelectorAll('input[name="scope"], #fixed-venue')) input.addEventListener('change', draftEdited);

if (edition) {
  renderSelection();
  const carry = !room && readStorage('sessionStorage', carryKey);
  if (carry && removeStorage('sessionStorage', carryKey)) {
    try {
      const entry = JSON.parse(carry);
      const found = (!entry.question || entry.question === edition.question) && edition.questions.find((item) => entry.reason === item.reason && entry.venue === item.venue);
      if (found) choose(found.id);
      else message('이번 측정판에서는 지난 이유를 찾지 못했어요. 새 이유를 골라 주세요.');
    } catch { message('새 이유를 골라 주세요.'); }
  }
}
if (role) {
  void refreshRoom();
  pollHandle = setInterval(refreshRoom, 3000);
  document.addEventListener('visibilitychange', refreshRoom);
}
displayRecent();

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
  const response = await fetch(path, body == null ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store',
  });
  const result = await response.json();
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

const button = (id) => document.querySelector('[data-choice="' + CSS.escape(id) + '"]');
const option = (id) => edition?.questions.find((item) => item.id === id);

function selection() {
  return {
    ids: [...chosen],
    allowOther: document.querySelector('input[name="scope"]:checked')?.value === 'others',
    fixedVenue: byId('fixed-venue').value || null,
  };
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
  byId('compare').disabled = pending || chosen.length !== limit;
  byId('lock-place').hidden = !chosen.length;
  const mobile = byId('mobile-compare');
  mobile.disabled = byId('compare').disabled;
  mobile.innerHTML = chosen.length === limit
    ? `<span>${chosen.map((id) => safe(option(id).reason)).join(' + ')}</span><strong>${room ? '내 선택 남기기' : '한 곳 찾기'} →</strong>`
    : `<span>${chosen.length ? safe(option(chosen[0]).reason) + ' · ' : ''}${room ? '이유 하나를 골라 주세요' : chosen.length ? '하나 더 골라 주세요' : '이유 두 개를 골라 주세요'}</span><strong>${chosen.length}/${limit}</strong>`;
  const original = byId('fixed-venue').value;
  byId('fixed-venue').replaceChildren(new Option('아직 정하지 않았어요', ''));
  for (const venue of new Set(chosen.map((id) => option(id).venue))) byId('fixed-venue').append(new Option(venue, venue));
  if ([...byId('fixed-venue').options].some(({ value }) => value === original)) byId('fixed-venue').value = original;
}

function choose(id) {
  if (!option(id)) return;
  const index = chosen.indexOf(id);
  if (index >= 0) chosen.splice(index, 1);
  else if (room) chosen.splice(0, chosen.length, id);
  else if (chosen.length < limit) chosen.push(id);
  else return message('고른 이유에 있는 ×를 눌러 하나를 바꿀 수 있어요.');
  message('');
  if (!room && byId('result')) byId('result').replaceChildren();
  renderSelection();
}

function resultMarkup(result, agreed = false) {
  if (!result || !result.selected?.length) return '';
  const { place, selected } = result;
  const verified = result.state === 'verified';
  const duplicate = result.state === 'duplicate';
  const reasons = selected.map(({ reason }) => reason).join(' · ');
  const heading = verified ? place.name : place ? place.name : duplicate ? '같은 이유를 골랐어요' : '두 이유가 확인된 곳이 아직 없어요';
  const terminology = edition.category === 'cafes' ? '카페' : '장소';
  const facts = place?.facts.filter((fact) => selected.some(({ reason }) => reason === fact.reason)) || [];
  const map = place?.address ? 'https://map.naver.com/p/search/' + encodeURIComponent([place.address, place.name].join(' ')) : '';
  return `<article class="result-layout ${verified ? '' : 'pending'}">
    ${verified && place.image && /^\/art\/[\w-]+\.webp$/u.test(place.image) ? `<img src="${safe(place.image)}" width="900" height="600" alt="">` : ''}
    <div class="result-copy">
      <p class="badge">${agreed ? '두 사람이 동의했어요' : verified ? '두 이유를 함께 확인했어요' : duplicate ? '공통 관심사' : '확인 필요'}</p>
      <h2>${safe(heading)}</h2>
      <p>${safe(reasons)}${verified ? ' · ' + (result.isNew ? '다른 ' + terminology + '에서 찾았어요' : '처음 고른 ' + terminology + '예요') : ''}</p>
      ${verified && place.address ? `<p>${safe(place.address)}</p>` : ''}
      ${place?.startsOn || place?.endsOn ? `<p class="result-note">공개 일정 ${safe(place.startsOn || '시작일 미확인')} ~ ${safe(place.endsOn || '종료일 미확인')}</p>` : ''}
      ${facts.length ? `<ul class="proof-list">${facts.map((fact) => `<li><strong>${safe(fact.reason)}</strong> · <a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">${safe(fact.model)} 원문 ↗</a><p>${safe(fact.detail)}</p></li>`).join('')}</ul>` : ''}
      <p class="result-note">${safe(place?.note || (duplicate ? '좋아하는 것이 하나 겹쳐요. 다른 이유도 비교하려면 하나를 바꿔 보세요.' : '고른 장소와 이유는 그대로 두었어요. 다른 장소도 살펴보거나, 두 이유 중 하나를 바꿔 보세요.'))}</p>
      ${!verified ? `<ul class="proof-list">${selected.map((item) => {
        const query = ['cafes', 'camp'].includes(edition.category) ? edition.region.label + ' ' + item.venue : item.venue;
        const search = 'https://map.naver.com/p/search/' + encodeURIComponent(query);
        return `<li><strong>${safe(item.venue)}</strong> · ${safe(item.reason)}<p><a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">${safe(item.model)} 원문 ↗</a> · <a href="${safeLink(search)}" target="_blank" rel="noopener noreferrer">지도에서 이름 검색 ↗</a></p></li>`;
      }).join('')}</ul>` : ''}
      <div class="actions">
      ${verified && map ? `<a class="primary-button" href="${safeLink(map)}" target="_blank" rel="noopener noreferrer">네이버 지도 보기 ↗</a>` : ''}
      ${verified && (!room || agreed) ? '<button class="outline-button" type="button" data-copy-result>약속 문구 복사</button><button class="quiet-button" type="button" data-save-result>최근 약속에 남기기</button>' : ''}
      ${!verified ? '<button class="outline-button" type="button" data-back>이유 하나 바꾸기</button><a class="quiet-button" href="/cases/gimpo">확인된 김포 사례</a>' : ''}
      ${!verified && result.canExpand && !room ? '<button class="primary-button" type="button" data-expand>다른 장소도 보기 →</button>' : ''}
      </div>
      ${place?.sources?.length ? `<details open><summary>공개 근거 보기</summary><ul>${place.sources.map((source) => `<li><a href="${safeLink(source.url)}" target="_blank" rel="noopener noreferrer">${safe(source.title)} ↗</a> <span>${safe(source.detail)}</span></li>`).join('')}</ul></details>` : ''}
      <a href="${safeLink(edition.sourceUrl)}" target="_blank" rel="noopener noreferrer">GenRank 질문과 AI 원답 보기 ↗</a>
      <p id="result-status" role="status"></p>
    </div>
  </article>`;
}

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
  if (old && old.revision === view.revision) return;
  const status = view.agreed ? '두 사람이 이 장소에 동의했어요.' : view.rejected ? '한 사람이 다시 고르기로 했어요.'
    : view.result ? '두 사람이 고른 이유를 확인해 보세요.' : view.ownChoice ? '친구가 이유를 고르면 함께 볼 수 있어요.' : '내가 좋아하는 이유를 하나 골라 주세요.';
  message(status, true);
  showResult(view.result, { agreed: view.agreed });
  byId('room-actions').innerHTML = view.result?.state === 'verified' && !view.agreed
    ? `<div class="actions"><button class="primary-button" type="button" data-room-action="accept"${view.ownVote === 'accept' ? ' disabled' : ''}>여기 좋아요</button><button class="outline-button" type="button" data-room-action="reject"${view.ownVote === 'reject' ? ' disabled' : ''}>다시 고를래요</button></div>` : '';
  if (role === 'owner') showInvite(view.guestJoined);
}

function showInvite(guestJoined) {
  const banner = byId('room-invite');
  if (!banner) return;
  if (guestJoined) {
    sessionStorage.removeItem('invite-' + room);
    banner.innerHTML = '<p>친구가 방에 들어왔어요.</p>';
    return;
  }
  const invite = sessionStorage.getItem('invite-' + room);
  banner.innerHTML = invite
    ? `<label for="invite-url">친구가 열 비공개 링크</label><input id="invite-url" type="url" value="${safe(new URL(invite, location.origin).href)}" readonly><button class="outline-button" type="button" data-copy-invite>초대 링크 복사</button>`
    : '<button class="outline-button" type="button" data-renew-invite>새 초대 링크 만들기</button>';
}

async function refreshRoom() {
  if (document.hidden || pending) return;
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
    }
  }
}

async function compare() {
  if (chosen.length !== limit || pending) return;
  pending = true;
  renderSelection();
  try {
    if (room) {
      const view = await api(roomEndpoint, { action: 'choose', revision: roomView?.revision, choice: selection() });
      updateRoom(view);
    } else {
      const result = await api('/api/compare', { region: edition.slug, category: edition.category, week: edition.week, choice: selection() });
      showResult(result, { focus: true });
    }
  } catch (error) {
    message(error.message);
    if (error.status === 409) { pending = false; await refreshRoom(); }
  } finally {
    pending = false;
    renderSelection();
  }
}

const recentKey = 'genpair-recent';
function recentItems() {
  try { return JSON.parse(localStorage.getItem(recentKey) || '[]'); } catch { return []; }
}

function displayRecent() {
  const recent = byId('recent');
  if (!recent) return;
  const items = recentItems();
  recent.hidden = !items.length;
  recent.innerHTML = `<h2>이 기기의 최근 약속</h2><ul>${items.map((entry, index) => `<li><strong>${safe(entry.name)}</strong> · ${safe(entry.reasons)} ${entry.firstReason ? '<button class="quiet-button" type="button" data-reuse-recent="' + index + '">이유 하나로 다시 고르기</button>' : ''}<button class="quiet-button" type="button" data-clear-recent="${index}">지우기</button></li>`).join('')}</ul>`;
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
  if (props.remove) { choose(props.remove); button(props.remove)?.focus(); return; }
  if (id === 'compare' || id === 'mobile-compare' || 'expand' in props) {
    if ('expand' in props) document.querySelector('input[name="scope"][value="others"]').checked = true;
    return compare();
  }
  if ('back' in props) { button(chosen[1] || chosen[0])?.focus(); return; }
  if (id === 'region-open') return byId('regions')?.showModal();
  if (id === 'region-close') return byId('regions')?.close();
  if (id === 'create-room') return byId('invite-dialog')?.showModal();
  if (id === 'invite-close') return byId('invite-dialog')?.close();
  if (target.matches('.region-list a, .topics a') && chosen.length && !confirm('다른 지역이나 주제를 열면 새 선택을 시작해요. 이동할까요?')) return event.preventDefault();
  if (id === 'invite-confirm') {
    target.disabled = true;
    try {
      const result = await api('/api/rooms', { region: edition.slug, category: edition.category, week: edition.week });
      sessionStorage.setItem('invite-' + result.id, result.invitePath);
      location.assign('/room/' + result.id);
    } catch (error) {
      byId('invite-error').textContent = error.message;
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
    try {
      const result = await api(roomEndpoint + '/invite', {});
      sessionStorage.setItem('invite-' + room, result.invitePath);
      await refreshRoom();
    } catch (error) { message(error.message, true); }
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
      const info = await api(roomEndpoint, { action: value === 'revoke' ? 'revoke' : 'vote', vote: value, revision: roomView.revision });
      if (info.revoked) {
        sessionStorage.removeItem('invite-' + room);
        clearInterval(pollHandle);
        document.querySelector('.workspace').hidden = true;
        byId('room-invite').replaceChildren();
        byId('room-actions').replaceChildren();
        showResult(null);
        target.disabled = true;
        message('초대 링크를 철회했어요.', true);
      } else updateRoom(info);
    } catch (error) {
      message(error.message, true);
      if (error.status === 409) await refreshRoom();
    }
  }
  if (('copyResult' in props || 'saveResult' in props) && lastResult?.state === 'verified') {
    const { place, selected } = lastResult;
    const reasons = selected.map(({ reason }) => reason).join('와 ');
    const text = `${place.name}에서 만나자. 주소는 ${place.address}. ${reasons}를 함께 즐길 수 있는지 확인했어.`;
    if ('copyResult' in props) {
      const copied = await copy(text);
      byId('result-status').textContent = copied ? '약속 문구를 복사했어요.' : text;
    } else {
      try {
        const previous = recentItems().filter((item) => item.name !== place.name);
        const record = { name: place.name, reasons, category: edition.category, region: edition.slug, firstReason: selected[0].reason, firstVenue: selected[0].venue };
        localStorage.setItem(recentKey, JSON.stringify([record, ...previous].slice(0, 8)));
        displayRecent();
        byId('result-status').textContent = '이 기기의 최근 약속에 남겼어요.';
      } catch { byId('result-status').textContent = '이 기기에서 저장할 수 없어요.'; }
    }
  }
  if ('clearRecent' in props) {
    const items = recentItems();
    items.splice(Number(props.clearRecent), 1);
    localStorage.setItem(recentKey, JSON.stringify(items));
    displayRecent();
  }
  if ('reuseRecent' in props) {
    const entry = recentItems()[Number(props.reuseRecent)];
    if (!entry || !/^[a-z0-9-]+$/u.test(entry.region) || !/^[a-z]+$/u.test(entry.category)) return;
    sessionStorage.setItem('genpair-carry', JSON.stringify(entry));
    location.assign(entry.category === 'cafes' ? '/regions/' + entry.region : '/topics/' + entry.category + '/' + entry.region);
  }
});

byId('region-search')?.addEventListener('input', (event) => {
  const string = event.target.value.normalize('NFKC').trim().toLowerCase();
  let count = 0;
  for (const entry of document.querySelectorAll('[data-region-search]')) {
    entry.hidden = !entry.dataset.regionSearch.toLowerCase().includes(string);
    if (!entry.hidden) count += 1;
  }
  byId('region-count').textContent = count ? `${count}개 결과` : '검색 결과가 없어요.';
});

if (edition) {
  renderSelection();
  const carry = !room && sessionStorage.getItem('genpair-carry');
  if (carry) {
    sessionStorage.removeItem('genpair-carry');
    try {
      const entry = JSON.parse(carry);
      const found = edition.questions.find((item) => entry.firstReason === item.reason && entry.firstVenue === item.venue);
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

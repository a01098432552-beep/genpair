import { safe, safeLink } from './result-proof.js';

const storageKey = 'genpair-saved-conditions-v1';

// Save only what is needed to resolve the two choices on another published measurement.
function allowedRecord(record) {
  const { questionId, category, region, area, questionLabel, areaLabel, week, revision, contentVersion, choices } = record || {};
  if (![questionId, category, region, week, revision, contentVersion].every((value) => typeof value === 'string')
    || (area != null && typeof area !== 'string') || !Array.isArray(choices)) return null;
  const groups = choices.map(({ allowOther, fixedEntityId, cards }) => ({ allowOther,
    cards: Array.isArray(cards) ? cards.map(({ entityId, reason }) => ({ entityId, reason })) : [],
    ...(typeof fixedEntityId === 'string' ? { fixedEntityId } : {}),
  }));
  const selected = groups.flatMap(({ cards }) => cards);
  if (selected.length !== 2 || !selected.every(({ entityId, reason }) => typeof entityId === 'string' && typeof reason === 'string')
    || groups.some(({ allowOther, cards }) => typeof allowOther !== 'boolean' || !cards.length)) return null;
  return { questionId, category, region, area: area || null, week, revision, contentVersion, choices: groups,
    ...(typeof questionLabel === 'string' ? { questionLabel } : {}), ...(typeof areaLabel === 'string' ? { areaLabel } : {}),
  };
}

export function savedQuestionHref({ category, region, area }) {
  if (!/^(cafes|dining|culture|outdoor|show|camp)$/u.test(category) || !/^[\w-]+$/u.test(region)) return '';
  const path = category === 'cafes' ? '/regions/' + region : '/topics/' + category + '/' + region;
  return path + (area ? '?area=' + encodeURIComponent(area) : '');
}

function keyFor(record) {
  return JSON.stringify([record.questionId, record.area, record.week, record.contentVersion,
    record.choices.map(({ cards, allowOther, fixedEntityId }) => [cards.map(({ entityId, reason }) => [entityId, reason]).sort(), allowOther, fixedEntityId]).sort()]);
}

export function readConditions(storage) {
  try {
    const stored = JSON.parse(storage.getItem(storageKey) || '[]');
    return Array.isArray(stored) ? stored.flatMap((record) => {
      const minimal = allowedRecord(record);
      return minimal ? [{ key: keyFor(minimal), ...minimal }] : [];
    }) : [];
  } catch { return []; }
}

export function storeCondition(storage, candidate) {
  try {
    const record = allowedRecord(candidate);
    if (!record) return null;
    const key = keyFor(record);
    storage.setItem(storageKey, JSON.stringify([record, ...readConditions(storage).filter((entry) => entry.key !== key)]));
    return key;
  } catch { return null; }
}

export function removeCondition(storage, key) {
  try {
    storage.setItem(storageKey, JSON.stringify(readConditions(storage).filter((entry) => entry.key !== key)));
    return true;
  } catch { return false; }
}

const statuses = {
  'not-published': '저장한 주 이후 새 측정판이 아직 나오지 않았어요.',
  updating: '새 측정판을 확인하고 있어요. 이 질문의 답변은 아직 준비 중이에요.',
  'unavailable-week': '최신 주의 이 질문에 비교할 자료가 없어 이전 측정판을 보여 줘요. 저장한 조건은 남아 있어요.',
  insufficient: '같은 지역과 두 조건으로 비교할 자료가 부족해요. 저장한 조건은 남아 있어요.',
  'same-week-update': '같은 측정 주의 자료가 갱신됐어요.',
  unchanged: '두 조건을 확인한 장소가 이전과 같아요.',
  changed: '두 조건을 확인한 장소에 변화가 있어요.',
};

function resultText(result) {
  const group = (label, places) => places?.length ? `<p><strong>${label}</strong> ${places.map(({ name, availability }) =>
    safe(name) + (availability === 'regular-closure' ? ' (오늘 정기 휴무)' : '')).join(', ')}</p>` : '';
  const source = safeLink(result.sourceUrl);
  const dates = result.oldWeek && result.newWeek && result.oldWeek !== result.newWeek ? `${safe(result.oldWeek)} → ${safe(result.newWeek)} 측정 주`
    : result.oldWeek ? `${safe(result.oldWeek)} 측정 주` : '';
  return `<h3>${safe(statuses[result.status] || statuses.insufficient)}</h3>
    ${dates || source !== '#' ? `<p>${dates}${dates && source !== '#' ? ' · ' : ''}${source !== '#' ? `<a class="source-credit" href="${source}" target="_blank" rel="noopener noreferrer">출처: GenRank.com</a>` : ''}</p>` : ''}
    ${result.expectedWeek ? `<p>최신 완료 측정 주 <time datetime="${safe(result.expectedWeek)}">${safe(result.expectedWeek)}</time></p>` : ''}
    ${group('새로 확인', result.added)}${group('계속 확인', result.retained)}${group('이번 판에서 확인되지 않음', result.removed)}
    ${group('운영 일정 상태 변경', result.scheduleChanged)}${result.methodologyChanged ? '<p>두 주의 측정 방법이 달라졌어요.</p>' : ''}`;
}

export function refreshSavedConditions() {
  const shelf = document.querySelector('[data-saved-conditions]');
  if (!shelf) return;
  let entries = [];
  try { entries = readConditions(window.localStorage); } catch { /* blocked storage */ }
  shelf.hidden = !entries.length;
  if (!entries.length) { shelf.replaceChildren(); return; }
  shelf.innerHTML = `<h2>이 기기에 저장한 조건</h2><ul>${entries.map((entry, index) => `<li>
    <h3>${safe(entry.questionLabel || '저장한 질문')}${entry.area && entry.areaLabel ? ` · ${safe(entry.areaLabel)} 소재` : ''}</h3>
    <strong>${entry.choices.flatMap(({ cards }) => cards.map(({ reason }) => safe(reason))).join(' + ')}</strong>
    <p>${safe(entry.week)} 측정 주${entry.area ? ' · 지역 제한 유지' : ''}${entry.choices.every(({ allowOther }) => allowOther) ? ' · 다른 곳도 허용' : ' · 고른 곳만'}</p>
    <div class="actions"><button type="button" class="outline-button" data-check-saved="${index}">이번 주와 비교</button>
    ${savedQuestionHref(entry) ? `<a class="text-action" href="${safe(savedQuestionHref(entry))}">질문 다시 열기</a>` : ''}
    <button type="button" class="quiet-button" data-remove-saved="${index}">삭제</button></div>
    <div class="saved-comparison-result" aria-live="polite"></div></li>`).join('')}</ul>`;
  shelf.onclick = async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const selected = entries[Number(button.dataset.checkSaved ?? button.dataset.removeSaved)];
    if (!selected) return;
    if ('removeSaved' in button.dataset) {
      if (removeCondition(window.localStorage, selected.key)) refreshSavedConditions();
      return;
    }
    const output = button.closest('li').querySelector('.saved-comparison-result');
    output.textContent = '이번 주 자료를 확인하고 있어요.';
    button.disabled = true;
    try {
      const response = await fetch('/api/week-comparison', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ saved: selected }) });
      output.innerHTML = resultText(response.ok ? await response.json() : { status: 'insufficient' });
    } catch { output.textContent = '지금은 비교를 열 수 없어요. 저장한 조건은 남아 있어요.'; }
    finally { button.disabled = false; }
  };
}

export function saveOnThisDevice(record) {
  try {
    if (!storeCondition(window.localStorage, record)) return false;
    refreshSavedConditions();
    return true;
  } catch { return false; }
}

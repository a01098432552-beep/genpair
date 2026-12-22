export function safe(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

export function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? safe(url.toString()) : '#';
  } catch {
    return '#';
  }
}

export function sourceKey(source) {
  const href = safeLink(source?.url);
  return href === '#' ? null : href + '|' + (source.checkedOn || '');
}

export function formatSourceTitle(value) {
  return String(value ?? '').replace(/·(?:\s*·)+/gu, '·');
}

export function addressMarkup(value) {
  return safe(value).replace(/([^\s]+(?:길|로))\s+(\d+(?:-\d+)?)(?=\s|$)/u, '<span class="address-unit">$1 $2</span>');
}

export function reviewCountsMarkup({ byReason }) {
  const rows = Object.entries(byReason).map(([reason, count]) => {
    const hasFinalConsonant = /[가-힣]$/u.test(reason) && (reason.charCodeAt(reason.length - 1) - 0xac00) % 28 !== 0;
    return `<li><span>${safe(reason)}${hasFinalConsonant ? '을' : '를'} 말한 답</span><strong>${safe(count)}개</strong></li>`;
  });
  return `<ul class="story-counts" aria-label="이 장소의 조건별 답변 수">${rows.join('')}</ul>`;
}

function publicLink(source) {
  const name = safe(formatSourceTitle(source.title || source.label || '공개 자료'));
  const date = source.checkedOn ? ` <small>· ${safe(source.checkedOn)} 확인</small>` : '';
  return `<a href="${safeLink(source.url)}" target="_blank" rel="noopener noreferrer">${name} ↗</a>${date}`;
}

export function renderProof(groups, conditions, sources, aiUrl) {
  const publicSources = new Map();
  for (const [index, group] of groups.entries()) {
    for (const fact of group) {
      if (fact.kind !== 'official') continue;
      const source = sources[fact.sourceIndex];
      const key = sourceKey(source);
      if (!key) continue;
      if (!publicSources.has(key)) publicSources.set(key, { source, conditions: new Set(), details: new Map() });
      const item = publicSources.get(key);
      item.conditions.add(index);
      if (fact.detail) {
        const matches = item.details.get(fact.detail) || new Set();
        matches.add(index);
        item.details.set(fact.detail, matches);
      }
    }
  }
  const shared = [...publicSources.values()].filter((item) => item.conditions.size > 1);
  shared.forEach((item, index) => {
    item.number = index + 1;
    item.commonDetails = new Set([...item.details].filter(([, indexes]) => indexes.size > 1).map(([detail]) => detail));
  });
  const rows = groups.map((group, index) => {
    if (!group.length) return '';
    const linked = new Set();
    const facts = group.map((fact) => {
      if (fact.kind !== 'official') return `<div><a href="${safeLink(aiUrl)}" target="_blank" rel="noopener noreferrer">${safe(fact.model)} 원문 ↗</a><p>${safe(fact.detail)}</p></div>`;
      const item = publicSources.get(sourceKey(sources[fact.sourceIndex]));
      if (!item) return `<div><p>${safe(fact.detail)}</p></div>`;
      const link = linked.has(item) ? '' : item.number ? `<a href="#shared-proof-${item.number}">공통 자료 ${item.number}</a>` : publicLink(item.source);
      linked.add(item);
      const detail = fact.detail && !item.commonDetails?.has(fact.detail) ? `<p>${safe(fact.detail)}</p>` : '';
      return link || detail ? `<div>${link}${detail}</div>` : '';
    }).join('');
    return `<li><strong>${safe(conditions[index])}</strong>${facts}</li>`;
  }).join('');
  const common = shared.length ? `<div class="shared-proof"><h3>공통 자료</h3><ul class="shared-proof-list">${shared.map(({ number, conditions: indexes, source, commonDetails }) =>
    `<li id="shared-proof-${number}" tabindex="-1">${publicLink(source)}<p>${[...indexes].map((index) => safe(conditions[index])).join(' · ')}</p>${[...commonDetails].map((detail) => `<p>${safe(detail)}</p>`).join('')}</li>`).join('')}</ul></div>` : '';
  return { rows, common, used: new Set(publicSources.keys()) };
}

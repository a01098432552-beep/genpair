import { publicEvidenceSource } from './catalog.js';
import bundled from './data/published-editions.json' with { type: 'json' };

const provinceNames = [
  ['seoul', '서울', '서울특별시'], ['incheon', '인천', '인천광역시'], ['gg', '경기', '경기도'],
  ['gangwon', '강원', '강원특별자치도', '강원도'], ['chungbuk', '충북', '충청북도'],
  ['chungnam', '충남', '충청남도'], ['sejong', '세종', '세종특별자치시'], ['daejeon', '대전', '대전광역시'],
  ['gyeongbuk', '경북', '경상북도'], ['daegu', '대구', '대구광역시'], ['jeonbuk', '전북', '전북특별자치도', '전라북도'],
  ['gwangju', '광주', '광주광역시'], ['jeonnam', '전남', '전라남도'], ['gyeongnam', '경남', '경상남도'],
  ['ulsan', '울산', '울산광역시'], ['busan', '부산', '부산광역시'], ['jeju', '제주', '제주특별자치도', '제주도'],
];
export const provinces = provinceNames.map(([id, short, label]) => ({ id, short, label, province: id, components: [] }));
const provinceById = new Map(provinces.map((province) => [province.id, province]));
const provinceByName = new Map(provinceNames.flatMap(([id, ...names]) => names.map((name) => [name, id])));
const regionById = new Map(bundled.regions.map(({ slug, label, parent }) => [slug, {
  id: slug, label, province: provinceByName.get(parent || label), components: parent ? label.split(' ') : [],
}]));
const localityPattern = /^[가-힣]{1,16}[시군구]$/u;
const knownLocalities = new Map();
const areasByProvince = new Map();
for (const area of regionById.values()) {
  if (area.province && area.components.length) {
    const list = areasByProvince.get(area.province) || [];
    list.push(area);
    areasByProvince.set(area.province, list);
  }
  const [locality] = area.components;
  if (!area.province || !locality || !/[시군]$/u.test(locality)) continue;
  const regions = knownLocalities.get(locality) || new Set();
  regions.add(area.province);
  knownLocalities.set(locality, regions);
}

function byLocality(province, locality) {
  if (!localityPattern.test(locality || '')) return null;
  return areasByProvince.get(province)?.find((area) => area.components.join(' ') === locality)
    || { id: `${province}:${locality}`, label: locality, province, components: [locality] };
}

export const catalogAreas = () => [...regionById.values()].filter((area) => area.province && area.components.length);

export function areaById(id) {
  if (typeof id !== 'string' || id.length > 40) return null;
  const area = provinceById.get(id) || regionById.get(id);
  if (area?.province) return area;
  const [province, locality, extra] = id.split(':');
  return extra === undefined && provinceById.has(province) ? byLocality(province, locality) : null;
}

export function areaOfAddress(address) {
  if (typeof address !== 'string') return null;
  const parts = address.normalize('NFKC').trim().split(/\s+/u);
  const engineProvince = provinceByName.get(parts[0]);
  const mergedLabel = parts[0] === '전남광주통합특별시';
  const rest = engineProvince || mergedLabel ? parts.slice(1) : parts;
  // A bare municipality may be accepted only if its full city/county name is unique in the catalogue.
  const inferred = knownLocalities.get(rest[0]);
  const province = engineProvince || (mergedLabel && rest[0] === '광산구' ? 'gwangju' : null)
    || (inferred?.size === 1 ? [...inferred][0] : null);
  if (!province || !rest.length || (mergedLabel && !['jeonnam', 'gwangju'].includes(province))) return null;
  const locality = byLocality(province, rest[0]);
  if (!locality && province !== 'sejong') return null;
  return {
    province, locality, components: rest.slice(0, 2),
    addressKey: `${province}:${rest.join('').replace(/[–−‐]/gu, '-').replace(/[^\p{L}\p{N}-]/gu, '')}`,
  };
}

export function knownSite(place) {
  if (!(place.verified || place.locationVerified) || !place.sources?.some(publicEvidenceSource)) return null;
  const geo = areaOfAddress(place.address);
  if (!geo) return null;
  const ids = new Set(place.facts.map((fact) => fact.entityId));
  if (place.locationVerified) ids.add(place.entityId);
  const [identity] = ids;
  return ids.size === 1 && typeof identity === 'string' && identity ? { ...geo, identity } : null;
}

export function areaContains(area, site) {
  return area.province === site.province && area.components.every((component, index) => site.components[index] === component);
}

export function siteAreas(site) {
  const areas = new Set([site.province]);
  if (site.locality) areas.add(site.locality.id);
  for (const area of areasByProvince.get(site.province) || []) {
    if (areaContains(area, site)) areas.add(area.id);
  }
  return areas;
}

export function editionSites(edition) {
  const sites = edition.places.flatMap((place) => {
    const site = knownSite(place);
    return site ? [{ place, site }] : [];
  });
  const addresses = new Map();
  for (const { site } of sites) {
    const group = addresses.get(site.identity) || new Set();
    group.add(site.addressKey);
    addresses.set(site.identity, group);
  }
  return sites.filter(({ site }) => addresses.get(site.identity).size === 1);
}

export function restrictEdition(edition, areaId) {
  if (!edition || areaId == null) return edition;
  const area = areaById(areaId);
  if (!area) return null;
  const local = editionSites(edition).filter(({ site }) => areaContains(area, site));
  const identities = new Set(local.map(({ site }) => site.identity));
  return {
    ...edition, area: { id: area.id, label: area.label },
    questions: edition.questions.filter((card) => identities.has(card.entityId)),
    places: local.map(({ place }) => place),
  };
}

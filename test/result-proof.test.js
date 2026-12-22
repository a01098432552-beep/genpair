import assert from 'node:assert/strict';
import test from 'node:test';
import { renderProof } from '../public/result-proof.js';

const model = { model: '시험 AI', detail: 'AI 답변 문구' };
const fact = (sourceIndex, detail) => ({ kind: 'official', sourceIndex, detail });
const source = (url, checkedOn, title) => ({ url, checkedOn, title });
const ai = 'https://example.test/question';
const shared = source('https://example.test/library', '2026-12-22', '공공 안내');
const extra = source('https://example.test/cafe', '2026-12-21', '카페 안내');

test('두 조건의 같은 주소와 확인일은 공통 자료에 한 번 표시하고 각 조건에서 연결한다', () => {
  const layout = renderProof([[model, fact(0, '연못')], [fact(1, '브런치'), fact(2, '메뉴')]],
    ['연못', '브런치'], [shared, shared, extra], ai);
  assert.equal((layout.common.match(/href="https:\/\/example\.test\/library"/gu) || []).length, 1);
  assert.equal((layout.rows.match(/href="#shared-proof-1"/gu) || []).length, 2);
  assert.match(layout.rows, /시험 AI 원문/u);
  assert.match(layout.rows, /https:\/\/example\.test\/cafe/u);
  assert.match(layout.common, /연못 · 브런치/u);
  assert.ok(layout.used.has(shared.url + '|' + shared.checkedOn));
});

test('주소가 같아도 확인일이 다르면 공통 자료로 합치지 않는다', () => {
  const older = { ...shared, checkedOn: '2026-12-20' };
  const layout = renderProof([[fact(0, '연못')], [fact(1, '브런치')]],
    ['연못', '브런치'], [shared, older], ai);
  assert.equal(layout.common, '');
  assert.match(layout.rows, /2026-12-22 확인/u);
  assert.match(layout.rows, /2026-12-20 확인/u);
  assert.equal((layout.rows.match(/https:\/\/example\.test\/library/gu) || []).length, 2);
});

test('공통 자료의 같은 설명은 한 번만 나오고 조건별 설명과 연결은 남는다', () => {
  const description = '실내 연못, 브런치, 도로명주소를 함께 안내합니다.';
  const layout = renderProof([[model, fact(0, description)], [fact(0, description), fact(0, '브런치 안내')]],
    ['연못', '브런치'], [shared], ai);
  assert.ok(!layout.rows.includes(description));
  assert.equal(layout.common.split(description).length, 2);
  assert.equal((layout.rows.match(/href="#shared-proof-1"/gu) || []).length, 2);
  assert.match(layout.rows, /브런치 안내/u);
  assert.match(layout.rows, /시험 AI 원문/u);
});

test('출처 제목의 반복 중점만 정리하고 공통 근거의 양쪽 링크와 설명을 유지한다', () => {
  const profile = { url: 'https://example.test/profile', checkedOn: '2026-12-23', label: '매장 채널 · · 업체 등록 정보(검색에서 확인)' };
  const layout = renderProof([[fact(0, '주차 안내 · · 원문')], [fact(0, '음료 안내')]], ['주차', '음료'], [profile], ai);
  assert.match(layout.common, /매장 채널 · 업체 등록 정보\(검색에서 확인\)/u);
  assert.ok(layout.common.includes('href="' + profile.url + '"'));
  assert.ok(layout.common.includes('2026-12-23 확인'));
  assert.equal([...layout.rows.matchAll(/href="#shared-proof-1"/gu)].length, 2);
  assert.ok(layout.rows.includes('주차 안내 · · 원문'));
  assert.ok(profile.label.includes('· ·'));
});

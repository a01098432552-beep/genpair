import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkProduction } from '../scripts/check-production.mjs';

const example = JSON.parse(readFileSync(new URL('../wrangler.production.example.jsonc', import.meta.url), 'utf8'));
const local = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const expected = { accountId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', databaseId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

test('운영 예시와 로컬 설정의 식별자는 운영 대조를 통과하지 못한다', () => {
  assert.throws(() => checkProduction(example, expected), /계정 ID/);
  assert.throws(() => checkProduction({ ...example, account_id: expected.accountId }, expected), /ROOM_DB/);
  assert.throws(() => checkProduction({ ...local, account_id: expected.accountId }, expected), /ROOM_DB/);
});

test('운영 설정은 확인한 운영 DB와 같은 계정을 지목하고 개발 연결을 거부한다', () => {
  const config = structuredClone(example);
  config.account_id = expected.accountId;
  Object.assign(config.d1_databases[0], { database_id: expected.databaseId });
  assert.doesNotThrow(() => checkProduction(config, expected));
  assert.throws(() => checkProduction(config, { ...expected, accountId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }), /계정 ID/);
  assert.throws(() => checkProduction({ ...config, preview_urls: true }, expected), /미리보기/);
  config.d1_databases[0].remote = true;
  assert.throws(() => checkProduction(config, expected), /ROOM_DB/);
  config.d1_databases[0].remote = false;
  config.d1_databases[0].database_name = 'genpair-local';
  assert.throws(() => checkProduction(config, expected), /ROOM_DB/);
});

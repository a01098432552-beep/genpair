import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const sampleDb = '00000000-0000-4000-8000-000000000001';
const accountPattern = /^[0-9a-f]{32}$/iu;
const databasePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export function checkProduction(config, { accountId, databaseId }) {
  if (!accountId || !accountPattern.test(accountId) || /^0+$/u.test(accountId)
    || config?.account_id?.toLowerCase() !== accountId.toLowerCase()) {
    throw new Error('승인된 계정 ID와 운영 설정의 account_id를 대조해 주세요.');
  }
  const bindings = config.d1_databases || [];
  const binding = bindings[0];
  if (!databaseId || !databasePattern.test(databaseId) || databaseId === sampleDb || /^[-0]+$/u.test(databaseId)
    || bindings.length !== 1 || binding.binding !== 'ROOM_DB'
    || binding.database_id?.toLowerCase() !== databaseId.toLowerCase()
    || !binding.database_name || binding.database_name === 'genpair-local'
    || binding.remote !== false || 'preview_database_id' in binding) {
    throw new Error('운영 ROOM_DB ID, 개발용 DB 분리와 로컬 연결 옵션을 확인해 주세요.');
  }
  if (config.name === 'genpair' || !config.name || config.preview_urls !== false
    || config.main !== 'src/worker.js' || config.assets?.directory !== './public'
    || config.assets?.binding !== 'ASSETS' || config.observability?.enabled !== false) {
    throw new Error('운영 Worker 이름, 공개 자산 경로, 미리보기와 로그 설정을 확인해 주세요.');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: {
      'account-id': { type: 'string' }, 'database-id': { type: 'string' },
    } });
    const file = new URL('../wrangler.production.local.jsonc', import.meta.url);
    const config = JSON.parse(await readFile(file, 'utf8'));
    checkProduction(config, { accountId: values['account-id'], databaseId: values['database-id'] });
    console.log('운영 설정과 지정한 계정·D1 식별자가 일치합니다. 로컬 검증만 완료했습니다.');
  } catch (error) {
    if (error.code === 'ENOENT') console.error('승인된 운영 준비 단계에서 wrangler.production.local.jsonc를 만들어 주세요.');
    else if (error instanceof SyntaxError || error.code?.startsWith('ERR_PARSE_ARGS')) console.error('운영 설정 JSON 또는 검증 인수를 확인해 주세요.');
    else console.error(error.message);
    process.exitCode = 1;
  }
}

import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function localDB() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }
  const prepare = (sql) => ({
    bind(...values) {
      const statement = sqlite.prepare(sql);
      return {
        async run() { return { meta: { changes: statement.run(...values).changes } }; },
        async first() { return statement.get(...values) || null; },
        async all() { return { results: statement.all(...values) }; },
      };
    },
  });
  const batch = async (statements) => {
    sqlite.exec('BEGIN');
    try {
      const result = [];
      for (const statement of statements) result.push(await statement.run());
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  };
  return { prepare, batch, sqlite };
}

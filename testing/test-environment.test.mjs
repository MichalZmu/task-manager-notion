import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const preload = fileURLToPath(new URL('./test-environment.mjs', import.meta.url));
const keys = ['NODE_ENV', 'JWT_SECRET', 'NOTION_KEY', 'NOTION_DATABASE_ID', 'MONGO_URI'];
const optional = ['HABITICA_API_KEY', 'HABITICA_USER_ID', 'ENCRYPTION_KEY', 'GOOGLE_CLIENT_ID',
  'AUDIT_MONGO_URI', 'FRONTEND_ORIGINS', 'HOST', 'PORT', 'DOTENV_KEY'];

test('test preload replaces inherited credentials and never reads the local .env', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'isolated-test-config-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, '.env'), 'TEST_ENV_SENTINEL=must-not-be-loaded\n');
  const script = `
    import { createRequire } from 'node:module';
    const require = createRequire(${JSON.stringify(preload)});
    const dotenv = require('dotenv');
    const result = dotenv.config();
    console.log(JSON.stringify({
      values: Object.fromEntries(${JSON.stringify(keys)}.map(key => [key, process.env[key]])),
      optional: ${JSON.stringify(optional)}.filter(key => process.env[key] !== undefined),
      sentinelLoaded: process.env.TEST_ENV_SENTINEL !== undefined,
      config: result,
    }));
  `;
  const inherited = Object.fromEntries([...keys, ...optional].map(key => [key, 'inherited-test-only-value']));
  const result = spawnSync(process.execPath, ['--import', preload, '--input-type=module', '-e', script], {
    cwd, encoding: 'utf8', env: { ...process.env, ...inherited },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    values: { NODE_ENV: 'test', JWT_SECRET: 'local-only-test-key', NOTION_KEY: 'unused',
      NOTION_DATABASE_ID: 'unused-test-database', MONGO_URI: 'mongodb://127.0.0.1:1/isolated-test' },
    optional: [], sentinelLoaded: false, config: { parsed: {} },
  });
});

test('all application test entry points preload isolated settings before importing test modules', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.test, 'npm run test:unit');
  for (const name of ['test:unit', 'test:integration']) {
    assert.match(scripts[name], /^node --import \.\/testing\/test-environment\.mjs --import tsx --test /);
  }
  assert.match(scripts['test:coverage'], /^c8 npm run test:unit && npm run test:secrets$/);
});

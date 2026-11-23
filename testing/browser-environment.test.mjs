import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { browserEnvironment } from './e2e/browser-environment.mjs';

test('CI explicitly disables the browser sandbox only for isolated application E2E', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const step = workflow.match(/      - name: Test full application\n([\s\S]*?)(?=      - )/)[1];
  assert.match(step, /E2E_BROWSER_NO_SANDBOX: '1'/);
  assert.match(step, /run: npm run test:e2e/);
  assert.equal(workflow.match(/E2E_BROWSER_NO_SANDBOX/g).length, 1);
});

test('browser keeps its sandbox unless explicitly disabled for isolated E2E', () => {
  for (const value of [undefined, '', '0', 'false', 'true']) {
    const env = { PATH: '/test/bin', AGENT_BROWSER_EXECUTABLE_PATH: '/test/chrome' };
    const hostEnv = { E2E_BROWSER_NO_SANDBOX: value, PRODUCTION_TOKEN: 'never-inherit' };
    assert.deepEqual(browserEnvironment(env, hostEnv), {
      ...env, AGENT_BROWSER_ARGS: '--disable-dev-shm-usage',
    });
    assert.deepEqual(env, { PATH: '/test/bin', AGENT_BROWSER_EXECUTABLE_PATH: '/test/chrome' });
  }
});

test('isolated CI browser gets separate sandbox and shared-memory flags', () => {
  const env = { PATH: '/test/bin' };
  const result = browserEnvironment(env, {
    E2E_BROWSER_NO_SANDBOX: '1', PRODUCTION_TOKEN: 'never-inherit',
  });
  assert.deepEqual(result, { PATH: '/test/bin', AGENT_BROWSER_ARGS: '--disable-dev-shm-usage,--no-sandbox' });
  assert.deepEqual(result.AGENT_BROWSER_ARGS.split(','), ['--disable-dev-shm-usage', '--no-sandbox']);
  assert.deepEqual(env, { PATH: '/test/bin' });
});

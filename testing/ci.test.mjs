import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const check = workflow.match(/      - name: Check companion checkout key\n([\s\S]*?)(?=      - )/)[1];
const script = check.split('        run: |\n')[1].replace(/^          /gm, '');

test('private frontend checkout fails early without its read-only deploy key', () => {
  const result = spawnSync('bash', ['-e', '-c', script], { env: {}, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Set E2E_COMPANION_SSH_KEY to a read-only deploy key/);
  assert.match(result.stdout, /fork and Dependabot/);
});

test('private frontend checkout accepts its configured key without printing it', () => {
  const result = spawnSync('bash', ['-e', '-c', script], {
    env: { COMPANION_SSH_KEY: 'test-only-key-never-log' }, encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
});

test('CI uses the deploy key only for checkout of the pinned private frontend', () => {
  const checkout = workflow.match(/      - name: Checkout private frontend\n([\s\S]*?)(?=      - )/)[1];
  assert.match(check, /COMPANION_SSH_KEY: \$\{\{ secrets\.E2E_COMPANION_SSH_KEY \}\}/);
  assert.match(checkout, /ssh-key: \$\{\{ secrets\.E2E_COMPANION_SSH_KEY \}\}/);
  assert.match(checkout, /ref: \$\{\{ steps\.companion\.outputs\.ref \}\}/);
  assert.match(checkout, /persist-credentials: false/);
  assert.equal(workflow.match(/secrets\.E2E_COMPANION_SSH_KEY/g).length, 2);
  assert.doesNotMatch(workflow, /pull_request_target|secrets: inherit/);
});

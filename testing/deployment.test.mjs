import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readFileSync as read, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const predicate = workflow.match(/    if: >-\n([\s\S]*?)    runs-on:/)[1].trim();
const eligible = new Function('github', `return ${predicate}`);
const event = (changes = {}) => ({ repository: 'owner/app', event: { workflow_run: {
  conclusion: 'success', event: 'push', head_branch: 'main',
  head_repository: { full_name: 'owner/app' }, ...changes,
} } });

test('production runs only after successful push CI in the same repository on main', () => {
  assert.equal(eligible(event()), true);
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out', 'neutral', 'action_required']) {
    assert.equal(eligible(event({ conclusion })), false);
  }
  for (const kind of ['pull_request', 'workflow_dispatch', 'pull_request_target']) {
    assert.equal(eligible(event({ event: kind })), false);
  }
  assert.equal(eligible(event({ head_branch: 'feature' })), false);
  assert.equal(eligible(event({ head_repository: { full_name: 'untrusted/fork' } })), false);
  assert.match(workflow, /workflow_run:\n    workflows: \[CI\]\n    types: \[completed\]\n    branches: \[main\]/);
  assert.doesNotMatch(workflow, /^  (?:push|pull_request|workflow_dispatch):/m);
});

test('deployment checks out the tested SHA, serializes production and pins trust', () => {
  assert.match(workflow, /ref: \$\{\{ github.event.workflow_run.head_sha \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.doesNotMatch(workflow, /download-artifact|secrets: inherit|StrictHostKeyChecking=no/);
  const check = workflow.indexOf('name: Skip superseded revisions');
  const publish = Math.max(workflow.indexOf('name: Publish tested revision'), workflow.indexOf('name: Deploy through restricted SSH entry point'));
  assert.ok(check < publish);
  assert.match(workflow.slice(publish), /if: steps.revision.outputs.current == 'true'/);
});

test('stale revision guard skips older commits and stops on GitHub API failure', t => {
  const root = mkdtempSync(join(tmpdir(), 'deploy-workflow-unit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = workflow.match(/      - name: Skip superseded revisions\n([\s\S]*?)(?=      - name:)/)[1]
    .split('        run: |\n')[1].replace(/^          /gm, '');
  for (const head of ['a'.repeat(40), 'b'.repeat(40), 'error']) {
    const output = join(root, `output-${head}`);
    const summary = join(root, `summary-${head}`);
    const result = spawnSync('bash', ['-e', '-c', 'gh() { if [ "$TEST_HEAD" = error ]; then return 7; fi; printf "%s" "$TEST_HEAD"; }\n' + script], {
      encoding: 'utf8', env: { TEST_HEAD: head, RELEASE_SHA: 'a'.repeat(40), GITHUB_REPOSITORY: 'owner/app', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
    });
    if (head === 'error') assert.equal(result.status, 7);
    else {
      assert.equal(result.status, 0, result.stderr);
      if (head === 'a'.repeat(40)) assert.equal(read(output, 'utf8'), 'current=true\n');
      else assert.match(read(summary, 'utf8'), /Skipping superseded/);
    }
  }
});


test('Oracle entry point is fixed, serialized and checks the host identity', () => {
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(vercel.git.deploymentEnabled, false);
  const entrypoint = readFileSync(new URL('../deploy/ssh-entrypoint.sh', import.meta.url), 'utf8');
  assert.match(entrypoint, /flock -w 900 \/run\/lock\/task-manager-notion-deploy.lock/);
  assert.match(entrypoint, /from "\/usr\/local\/lib\/task-manager-notion\/release.js"/);
  assert.doesNotMatch(entrypoint, /SSH_ORIGINAL_COMMAND|process\.argv|eval\(/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /IdentitiesOnly=yes/);
  assert.match(workflow, /trap 'rm -f/);
});

test('Oracle package contains only the compiled application and lockfile', t => {
  const root = mkdtempSync(join(tmpdir(), 'deploy-package-unit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = workflow.match(/      - name: Package release without secrets or local dependencies\n([\s\S]*?)(?=      - name:)/)[1]
    .split('        run: |\n')[1].replace(/^          /gm, '');
  const setup = `mkdir -p dist/api node_modules; printf '%s' '{}' > package.json; printf '%s' '{}' > package-lock.json; printf '%s' 'server' > dist/server.js; printf '%s' 'api' > dist/api/index.js; printf '%s' 'secret' > .env; printf '%s' 'local' > node_modules/local`;
  assert.equal(spawnSync('bash', ['-e', '-c', setup], { cwd: root }).status, 0);
  const result = spawnSync('bash', ['-e', '-c', script], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, RELEASE_SHA: 'a'.repeat(40) } });
  assert.equal(result.status, 0, result.stderr);
  const unpack = spawnSync(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs'; import { gunzipSync } from 'node:zlib'; console.log(gunzipSync(fs.readFileSync('release.json.gz')).toString());`], { cwd: root, encoding: 'utf8' });
  const payload = JSON.parse(unpack.stdout);
  assert.equal(payload.revision, 'a'.repeat(40));
  assert.deepEqual(Object.keys(payload.files).sort(), ['dist/api/index.js', 'dist/server.js', 'package-lock.json', 'package.json']);
  assert.equal(Buffer.from(payload.files['dist/server.js'], 'base64').toString(), 'server');
  assert.equal(spawnSync('ln', ['-s', '/outside', join(root, 'dist/link.js')]).status, 0);
  const unsafe = spawnSync('bash', ['-e', '-c', script], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, RELEASE_SHA: 'a'.repeat(40) } });
  assert.notEqual(unsafe.status, 0);
  assert.match(unsafe.stderr, /must not contain symlinks/);
});


test('CI selects installed Chrome and refuses to skip E2E when it is missing', t => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const step = ci.match(/      - name: Use runner Chrome for isolated E2E\n([\s\S]*?)(?=      - )/)[1];
  const script = step.split('        run: |\n')[1].replace(/^          /gm, '');
  const root = mkdtempSync(join(tmpdir(), 'browser-selection-unit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const browser of [process.execPath, 'missing', '/nonexistent-browser']) {
    const output = join(root, browser === process.execPath ? 'success' : 'failure');
    const result = spawnSync('bash', ['-e', '-c', 'command() { if [ "$TEST_BROWSER" = missing ]; then return 1; fi; printf "%s" "$TEST_BROWSER"; }\n' + script], {
      encoding: 'utf8', env: { TEST_BROWSER: browser, GITHUB_ENV: output },
    });
    if (browser === process.execPath) {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(read(output, 'utf8'), `AGENT_BROWSER_EXECUTABLE_PATH=${browser}\n`);
    } else assert.notEqual(result.status, 0);
  }
  assert.doesNotMatch(ci, /agent-browser install --with-deps/);
  assert.match(ci, /run: npm run test:e2e/);
});

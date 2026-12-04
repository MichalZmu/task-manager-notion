import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSecrets, isSensitivePath } from '../.githooks/check-secrets.mjs';

test('blocks nested and case-insensitive environment files and private-key containers', () => {
  for (const path of [
    '.env',
    'src/.env',
    '.env.local',
    'nested/.ENV',
    '.env_backup',
    '.env.example.local',
    'id.key',
    'cert.pem',
    'nested/key.p12',
    'key.pfx',
  ]) {
    assert.equal(isSensitivePath(path), true, path);
  }
  for (const path of [
    '.env.example',
    'nested/.env.example',
    'src/environments/environment.ts',
    'README.md',
  ]) {
    assert.equal(isSensitivePath(path), false, path);
  }
});

function fixture(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'secret-guard-test-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  git('init', '-q');
  return { cwd, git };
}

test('rejects forced environment files without printing their content or invoking the scanner', (t) => {
  const { cwd, git } = fixture(t);
  writeFileSync(join(cwd, '.env'), 'PRIVATE=do-not-log-this-value');
  git('add', '-f', '.env');
  const messages = [];
  const commands = [];
  const result = checkSecrets({
    cwd,
    output: (value) => messages.push(value),
    run: (command, args, options) => {
      commands.push(command);
      return spawnSync(command, args, options);
    },
  });
  assert.equal(result, 1);
  assert.ok(commands.every((command) => command === 'git'));
  assert.match(messages.join('\n'), /Blocked sensitive files.*\.env/);
  assert.doesNotMatch(messages.join('\n'), /do-not-log-this-value/);
});

test('scans staged content, ignores local .env, redacts output and removes the snapshot', (t) => {
  const { cwd, git } = fixture(t);
  writeFileSync(join(cwd, '.env'), 'LOCAL=never-export-this');
  writeFileSync(join(cwd, 'app.txt'), 'staged-content');
  git('add', 'app.txt');
  writeFileSync(join(cwd, 'app.txt'), 'unstaged-content');
  let snapshot;
  const result = checkSecrets({
    cwd,
    run: (command, args, options) => {
      if (command === 'git') return spawnSync(command, args, options);
      assert.equal(command, 'gitleaks');
      snapshot = args[1];
      assert.equal(readFileSync(join(snapshot, 'app.txt'), 'utf8'), 'staged-content');
      assert.equal(existsSync(join(snapshot, '.env')), false);
      assert.ok(args.includes('--redact=100'));
      assert.ok(args.includes('--ignore-gitleaks-allow'));
      assert.equal(args.at(-1), '/dev/null');
      assert.equal(options.stdio, 'inherit');
      return { status: 0 };
    },
  });
  assert.equal(result, 0);
  assert.equal(existsSync(snapshot), false);
  assert.equal(readFileSync(join(cwd, '.env'), 'utf8'), 'LOCAL=never-export-this');
});

test('uses the pinned local scanner and blocks findings or a terminated scanner', (t) => {
  const { cwd } = fixture(t);
  mkdirSync(join(cwd, '.tools'));
  writeFileSync(join(cwd, '.tools', 'gitleaks'), '');
  for (const status of [1, null]) {
    assert.equal(
      checkSecrets({
        cwd,
        run: (command, args, options) => {
          if (command === 'git') return spawnSync(command, args, options);
          assert.equal(command, join(cwd, '.tools', 'gitleaks'));
          return { status };
        },
      }),
      1,
    );
  }
});

test('missing scanner fails closed with setup instructions and cleans up', (t) => {
  const { cwd } = fixture(t);
  const messages = [];
  let snapshot;
  assert.equal(
    checkSecrets({
      cwd,
      output: (value) => messages.push(value),
      run: (command, args, options) => {
        if (command === 'git') return spawnSync(command, args, options);
        snapshot = args[1];
        return { error: new Error('ENOENT'), status: null };
      },
    }),
    1,
  );
  assert.match(messages.join('\n'), /Gitleaks is required.*Commit blocked/);
  assert.equal(existsSync(snapshot), false);
});

test('Git errors and snapshot failures fail closed without leaking subprocess output', (t) => {
  const { cwd } = fixture(t);
  for (const failAt of ['rev-parse', 'checkout-index']) {
    const messages = [];
    assert.equal(
      checkSecrets({
        cwd,
        output: (value) => messages.push(value),
        run: (command, args, options) => {
          if (args[0] === failAt) return { status: 128, stdout: 'SENSITIVE-OUTPUT' };
          return spawnSync(command, args, options);
        },
      }),
      1,
    );
    assert.deepEqual(messages, ['Secret scan failed. Check Git/index access. Commit blocked.']);
  }
});

test('default invocation reports failure outside a repository', (t) => {
  const cwd = process.cwd();
  const { cwd: isolated } = fixture(t);
  rmSync(join(isolated, '.git'), { recursive: true });
  process.chdir(isolated);
  const original = console.error;
  const messages = [];
  console.error = (value) => messages.push(value);
  try {
    assert.equal(checkSecrets(), 1);
    assert.match(messages[0], /Commit blocked/);
  } finally {
    console.error = original;
    process.chdir(cwd);
  }
});

test('pre-commit invokes the mandatory scan and propagates its failure', (t) => {
  const { cwd, git } = fixture(t);
  const bin = join(cwd, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'npm'),
    '#!/bin/sh\n[ "$1" = run ] && [ "$2" = secrets:check ] || exit 99\nexit 17\n',
  );
  chmodSync(join(bin, 'npm'), 0o755);
  const hook = new URL('../.githooks/pre-commit', import.meta.url);
  const result = spawnSync('sh', [fileURLToPath(hook)], {
    cwd,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  assert.equal(result.status, 17);
  git('status', '--short');
});

test('ignore rules protect nested local configuration and permit only example templates', (t) => {
  const { cwd } = fixture(t);
  writeFileSync(join(cwd, '.gitignore'), readFileSync(new URL('../.gitignore', import.meta.url)));
  for (const path of ['.env', 'src/.env.local', '.tools/gitleaks', 'cert.pem', 'nested/id.key']) {
    assert.equal(spawnSync('git', ['check-ignore', '--quiet', path], { cwd }).status, 0, path);
  }
  for (const path of ['.env.example', 'nested/.env.example']) {
    assert.equal(spawnSync('git', ['check-ignore', '--quiet', path], { cwd }).status, 1, path);
  }
});

test('CI scans incoming history safely, including all commits between base and head', (t) => {
  const { cwd } = fixture(t);
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = workflow.split('  secrets:\n')[1].split('  quality:\n')[0];
  assert.match(job, /name: Secret protection/);
  assert.match(job, /fetch-depth: 0/);
  assert.match(job, /persist-credentials: false/);
  assert.match(job, /sha256sum --check/);
  assert.match(job, /run: npm run secrets:check/);
  assert.doesNotMatch(job, /secrets\.|continue-on-error|baseline/);
  const script = job
    .split('        run: |\n')
    .at(-1)
    .replace(/^          /gm, '');
  mkdirSync(join(cwd, '.tools'));
  writeFileSync(join(cwd, '.tools/gitleaks'), '#!/bin/sh\nprintf "%s\\n" "$@"\n');
  chmodSync(join(cwd, '.tools/gitleaks'), 0o755);
  const head = 'a'.repeat(40);
  const base = 'b'.repeat(40);
  for (const [before, expected] of [
    [base, `${base}..${head}`],
    ['', `-1 ${head}`],
    ['0'.repeat(40), `-1 ${head}`],
    ['invalid', `-1 ${head}`],
  ]) {
    const result = spawnSync('bash', ['-e', '-c', script], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, BASE_SHA: before, HEAD_SHA: head },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`--log-opts=${expected}\n`));
    assert.match(result.stdout, /--redact=100/);
    assert.match(result.stdout, /--ignore-gitleaks-allow/);
  }
  const result = spawnSync('bash', ['-e', '-c', script], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, BASE_SHA: base, HEAD_SHA: 'invalid' },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
});

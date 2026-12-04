import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve('.');
const localScanner = join(root, '.tools/gitleaks');
const scanner = existsSync(localScanner) ? localScanner : 'gitleaks';
const flags = [
  '--config',
  join(root, '.gitleaks.toml'),
  '--redact=100',
  '--no-banner',
  '--ignore-gitleaks-allow',
  '--gitleaks-ignore-path',
  '/dev/null',
];

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'gitleaks-regression-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function scan(args, cwd, expected) {
  const result = spawnSync(scanner, [...args, ...flags], { cwd, encoding: 'utf8' });
  // Do not include scanner output in assertion messages: even a broken redaction
  // must not expose values in the test log.
  assert.equal(result.status, expected);
  assert.doesNotMatch(result.stdout + result.stderr, /fixture-password|short-value/);
}

test('real scanner catches a MongoDB password even after its commit is followed by deletion', (t) => {
  const cwd = fixture(t);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0);
    return result.stdout.trim();
  };
  git('init', '-q');
  git('config', 'core.hooksPath', '/dev/null');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'user.name', 'Security regression');
  git('config', 'user.email', 'security-test@example.invalid');
  writeFileSync(join(cwd, 'safe.txt'), 'safe\n');
  git('add', '.');
  git('commit', '-qm', 'Initial fixture');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(
    join(cwd, 'app.txt'),
    ['MONGO_URI=mongodb', '+srv://fixture-user:fixture-password@example.invalid/test\n'].join(''),
  );
  git('add', '.');
  git('commit', '-qm', 'Synthetic credential fixture');
  unlinkSync(join(cwd, 'app.txt'));
  git('add', '-u');
  git('commit', '-qm', 'Remove fixture');
  scan(['dir', cwd], cwd, 0);
  scan(['git', `--log-opts=${base}..HEAD`], cwd, 1);
});

test('real scanner allows empty templates and rejects nonempty values, even with a suppression comment', (t) => {
  const cwd = fixture(t);
  const path = join(cwd, '.env.example');
  writeFileSync(path, '# Template\nKEY=\nANOTHER=\n');
  scan(['dir', cwd], cwd, 0);
  writeFileSync(path, 'KEY=short-value # gitleaks:allow\n');
  scan(['dir', cwd], cwd, 1);
});

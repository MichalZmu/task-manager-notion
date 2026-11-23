import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { test, type TestContext } from 'node:test';
import { deployRelease } from '../scripts/release.js';

const revision = 'a'.repeat(40);
const manifest = () => ({ revision, files: {
  'dist/server.js': Buffer.from('console.log("test");').toString('base64'),
  'dist/api/index.js': '',
  'package.json': Buffer.from('{"name":"task-manager-notion"}').toString('base64'),
  'package-lock.json': Buffer.from('{}').toString('base64'),
} });
const pack = (value: unknown) => gzipSync(JSON.stringify(value));

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(join(tmpdir(), 'release-unit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const releases = join(root, 'releases');
  const previous = join(releases, 'previous');
  const current = join(root, 'current');
  fs.mkdirSync(previous, { recursive: true });
  fs.symlinkSync(previous, current);
  const commands: [string, string[]][] = [];
  const run = (command: string, args: string[]) => {
    commands.push([command, args]);
    return args.includes('%{http_code}') ? '401' : '';
  };
  return { releases, previous, current, commands, run };
}

test('release rejects malformed compression, JSON and revision before touching the filesystem', t => {
  const options = fixture(t);
  assert.throws(() => deployRelease(Buffer.from('bad gzip'), options));
  assert.throws(() => deployRelease(gzipSync('invalid json'), options));
  for (const value of [null, {}, { revision: '../bad' }, { revision: 123 }]) {
    assert.throws(() => deployRelease(pack(value), options), /Invalid release revision/);
  }
  assert.equal(fs.readlinkSync(options.current), options.previous);
  assert.deepEqual(options.commands, []);
});

test('release rejects missing files, traversal, secrets and malformed content', t => {
  const options = fixture(t);
  for (const files of [undefined, null, false, 'files', []]) {
    assert.throws(() => deployRelease(pack({ revision, files }), options), /Invalid release files/);
  }
  for (const path of ['../escape.js', '/tmp/escape.js', 'dist/../escape.js', 'dist/.env', '.npmrc', 'dist/link', 'dist/a\\b.js']) {
    assert.throws(() => deployRelease(pack({ ...manifest(), files: { ...manifest().files, [path]: '' } }), options), /Unsafe release path/);
  }
  for (const content of [null, 1, {}, 'bad base64!']) {
    assert.throws(() => deployRelease(pack({ ...manifest(), files: { ...manifest().files, 'dist/server.js': content } }), options), /Invalid release content/);
  }
  for (const required of Object.keys(manifest().files).filter(path => path !== 'dist/api/index.js')) {
    const value = manifest();
    delete (value.files as Record<string, string>)[required];
    assert.throws(() => deployRelease(pack(value), options), /Missing/);
  }
  assert.deepEqual(options.commands, []);
});

test('release refuses an unexpected or missing previous release', t => {
  const options = fixture(t);
  fs.unlinkSync(options.current);
  fs.symlinkSync('/unexpected/previous', options.current);
  assert.throws(() => deployRelease(pack(manifest()), options), /Current release/);
  fs.unlinkSync(options.current);
  fs.symlinkSync(join(options.releases, 'missing'), options.current);
  assert.throws(() => deployRelease(pack(manifest()), options), /Current release/);
});

test('release installs without hooks as a separate user, seals files and atomically switches after preparation', t => {
  const options = fixture(t);
  const run = (command: string, args: string[]) => {
    if (command === 'runuser') assert.equal(fs.readlinkSync(options.current), options.previous);
    return options.run(command, args);
  };
  const release = deployRelease(pack(manifest()), { ...options, run });
  assert.equal(fs.readlinkSync(options.current), release);
  assert.equal(fs.readFileSync(join(release, 'dist/server.js'), 'utf8'), 'console.log("test");');
  assert.equal(fs.statSync(release).mode & 0o777, 0o755);
  assert.deepEqual(options.commands.slice(0, 4), [
    ['chown', ['-R', 'task-manager-build:task-manager-build', release]],
    ['runuser', ['-u', 'task-manager-build', '--', 'npm', 'ci', '--prefix', release, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', '/var/cache/task-manager-build']],
    ['chown', ['-R', 'root:root', release]],
    ['chmod', ['-R', 'go-w', release]],
  ]);
  assert.ok(options.commands.find(([cmd, args]) => cmd === 'curl' && args.includes('--retry-connrefused')));
  assert.ok(fs.existsSync(options.previous));
  assert.notEqual(deployRelease(pack(manifest()), { ...options, run: options.run }), release);
});

test('dependency failure keeps production untouched and restores root ownership', t => {
  const options = fixture(t);
  assert.throws(() => deployRelease(pack(manifest()), { ...options, run(command, args) {
    options.run(command, args);
    if (command === 'runuser') throw new Error('npm failed');
    return '';
  } }), /npm failed/);
  assert.equal(fs.readlinkSync(options.current), options.previous);
  assert.equal(options.commands.at(-2)?.[1][1], 'root:root');
  assert.equal(options.commands.at(-1)?.[0], 'chmod');
  assert.equal(options.commands.some(([cmd]) => cmd === 'systemctl'), false);
});

for (const failure of ['systemctl', 'healthz', 'protected']) {
  test(`failed ${failure} check restores and verifies the previous release`, t => {
    const options = fixture(t);
    let failed = false;
    assert.throws(() => deployRelease(pack(manifest()), { ...options, run(command, args) {
      if (!failed && ((failure === 'systemctl' && command === 'systemctl') ||
        (failure === 'healthz' && args.includes('http://127.0.0.1:3002/healthz')) ||
        (failure === 'protected' && args.includes('%{http_code}')))) {
        failed = true;
        if (failure === 'protected') return '500';
        throw new Error('new release failed');
      }
      return options.run(command, args);
    } }), /previous release restored/);
    assert.equal(failed, true);
    assert.equal(fs.readlinkSync(options.current), options.previous);
    assert.ok(options.commands.some(([, args]) => args.includes('%{http_code}')));
  });
}

test('failed rollback stays a failure and reports both errors', t => {
  const options = fixture(t);
  assert.throws(() => deployRelease(pack(manifest()), { ...options, run(command, args) {
    if (command === 'systemctl') throw new Error('restart failed');
    return options.run(command, args);
  } }), (error: unknown) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors.length, 2);
    return true;
  });
  assert.equal(fs.readlinkSync(options.current), options.previous);
});

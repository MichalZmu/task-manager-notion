import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

type Command = (command: string, args: string[]) => string;
export interface ReleaseOptions {
  releases: string;
  current: string;
  run: Command;
}

/** Runs under the fixed, root-owned SSH entry point, serialized by flock. */
export function deployRelease(input: Buffer, options: ReleaseOptions): string {
  const manifest = JSON.parse(gunzipSync(input, { maxOutputLength: 64 * 1024 * 1024 }).toString());
  if (!manifest || typeof manifest.revision !== 'string' || !/^[a-f0-9]{40}$/.test(manifest.revision)) {
    throw new Error('Invalid release revision');
  }
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    throw new Error('Invalid release files');
  }
  const files = Object.entries(manifest.files);
  for (const [path, content] of files) {
    if (!/^(?:package(?:-lock)?\.json|dist\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|json|map))$/.test(path)) {
      throw new Error('Unsafe release path');
    }
    if (typeof content !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(content)) {
      throw new Error('Invalid release content');
    }
  }
  for (const required of ['dist/server.js', 'package.json', 'package-lock.json']) {
    if (!Object.hasOwn(manifest.files, required)) throw new Error(`Missing ${required}`);
  }
  const previous = fs.readlinkSync(options.current);
  if (dirname(previous) !== options.releases || !fs.existsSync(previous)) {
    throw new Error('Current release must point to an existing release directory');
  }
  const release = fs.mkdtempSync(join(options.releases, `${manifest.revision}-`));
  fs.chmodSync(release, 0o755);
  for (const [path, content] of files) {
    const target = join(release, path);
    fs.mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
    fs.writeFileSync(target, Buffer.from(content as string, 'base64'), { flag: 'wx', mode: 0o644 });
  }
  // npm and its dependencies never run as root or as the API user holding secrets.
  options.run('chown', ['-R', 'task-manager-build:task-manager-build', release]);
  try {
    options.run('runuser', ['-u', 'task-manager-build', '--', 'npm', 'ci', '--prefix', release,
      '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', '/var/cache/task-manager-build']);
  } finally {
    options.run('chown', ['-R', 'root:root', release]);
    options.run('chmod', ['-R', 'go-w', release]);
  }
  const next = `${release}.link`;
  fs.symlinkSync(release, next);
  fs.renameSync(next, options.current);
  try {
    options.run('systemctl', ['restart', 'task-manager-notion']);
    checkHealth(options.run);
  } catch (error) {
    fs.symlinkSync(previous, next);
    fs.renameSync(next, options.current);
    try {
      options.run('systemctl', ['restart', 'task-manager-notion']);
      checkHealth(options.run);
    } catch (recoveryError) {
      throw new AggregateError([error, recoveryError], 'Deployment and rollback health checks failed');
    }
    throw new Error('Deployment failed; previous release restored', { cause: error });
  }
  return release;
}

function checkHealth(run: Command): void {
  run('curl', ['--fail', '--silent', '--show-error', '--retry', '10', '--retry-delay', '2',
    '--retry-connrefused', '--retry-all-errors', '--max-time', '5', 'http://127.0.0.1:3002/healthz']);
  const status = run('curl', ['--silent', '--show-error', '--output', '/dev/null', '--write-out', '%{http_code}',
    '--max-time', '10', 'http://127.0.0.1:3002/api/user/goals']);
  if (status !== '401') throw new Error('Protected API smoke check failed');
}

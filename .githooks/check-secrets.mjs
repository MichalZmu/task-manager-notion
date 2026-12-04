import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export function isSensitivePath(path) {
  const name = basename(path).toLowerCase();
  return (name.startsWith('.env') && name !== '.env.example') || /\.(pem|key|p12|pfx)$/.test(name);
}

// Scan the complete index, including staged versions of partially staged files.
// Never read the developer's ignored environment files or print Git output.
export function checkSecrets({
  run = spawnSync,
  cwd = process.cwd(),
  output = console.error,
} = {}) {
  let snapshot;
  let exitCode = 1;
  try {
    const git = (args) => {
      const result = run('git', args, { cwd, encoding: 'utf8' });
      if (result.status !== 0) throw new Error('Git failed');
      return result.stdout;
    };
    const root = git(['rev-parse', '--show-toplevel']).trim();
    const blocked = git(['ls-files', '-z']).split('\0').filter(Boolean).filter(isSensitivePath);
    if (blocked.length) {
      output(
        `Blocked sensitive files in Git index: ${blocked.map((path) => JSON.stringify(path)).join(', ')}. Use .env.example with empty values.`,
      );
    } else {
      snapshot = mkdtempSync(join(tmpdir(), 'git-secret-scan-'));
      git(['checkout-index', '--all', `--prefix=${snapshot}/`]);
      const localScanner = join(root, '.tools', 'gitleaks');
      const scanner = existsSync(localScanner) ? localScanner : 'gitleaks';
      const result = run(
        scanner,
        [
          'dir',
          snapshot,
          '--config',
          join(root, '.gitleaks.toml'),
          '--redact=100',
          '--no-banner',
          '--ignore-gitleaks-allow',
          '--gitleaks-ignore-path',
          '/dev/null',
        ],
        { cwd: root, stdio: 'inherit' },
      );
      if (result.error) {
        output(
          'Gitleaks is required. Install it with brew install gitleaks or see docs/security.md. Commit blocked.',
        );
      } else {
        exitCode = result.status === 0 ? 0 : 1;
      }
    }
  } catch {
    output('Secret scan failed. Check Git/index access. Commit blocked.');
  }
  if (snapshot) rmSync(snapshot, { recursive: true, force: true });
  return exitCode;
}

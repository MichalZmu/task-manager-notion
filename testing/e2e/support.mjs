import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';

export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => code === 0 ? resolve(stdout.trim()) : reject(
      new Error(`${command} ${args.join(' ')} failed (${signal ?? code})\n${stdout}\n${stderr}`),
    ));
  });
}

export function startProcess(command, args, options, logFile) {
  const log = createWriteStream(logFile);
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.once('error', error => log.write(`${error.stack}\n`));
  child.once('close', () => log.end());
  return child;
}

export async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 10000);
  child.kill('SIGTERM');
  try { await closed; } finally { clearTimeout(timeout); }
}

export async function waitFor(url, { timeout = 120000, process: child, signal } = {}) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (child && (child.exitCode !== null || child.signalCode !== null)) throw new Error(`Service exited before ${url} was ready`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}`, { cause: lastError });
}

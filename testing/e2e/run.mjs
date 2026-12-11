import { MongoDBContainer } from '@testcontainers/mongodb';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createFrontendServer } from './static-server.mjs';
import { run, startProcess, stopProcess, waitFor } from './support.mjs';
import { scenarios } from './scenarios.mjs';
import { buildFrontend } from './frontend-build.mjs';
import { browserEnvironment } from './browser-environment.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const isFrontend = JSON.parse(await readFile(resolve(root, 'package.json'))).name.endsWith('-frontend');
const backend = resolve(process.env.E2E_BACKEND_DIR ?? (isFrontend ? '../task-manager-notion' : root));
const frontend = resolve(process.env.E2E_FRONTEND_DIR ?? (isFrontend ? root : '../task-manager-notion-frontend'));
const artifacts = resolve(root, 'test-results/e2e');
await mkdir(artifacts, { recursive: true });
// Use a minimal child environment; do not inherit developer database URLs or tokens.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|HOME|TMPDIR|TEMP|TMP|SystemRoot|CHROME_BIN|AGENT_BROWSER_EXECUTABLE_PATH)$/.test(key)));
Object.assign(env, { NODE_ENV: 'test', DOTENV_CONFIG_PATH: resolve(artifacts, 'nonexistent.env'), E2E_BACKEND_DIR: backend,
  JWT_SECRET: randomUUID(), NOTION_KEY: 'secret_e2e_unused', NOTION_DATABASE_ID: '00000000-0000-4000-8000-000000000000',
  GOOGLE_CLIENT_ID: '', PUBLIC_DOCUMENTS_ENABLED: 'false', AI_RESUMPTION_ENABLED: 'true',
  AI_RESUMPTION_MODEL: 'isolated-e2e-model', AI_RESUMPTION_ACTIVE_KEY_ID: 'e2e',
  AI_RESUMPTION_KEYRING: JSON.stringify({ e2e: randomBytes(32).toString('base64') }) });
const versions = {};
for (const [name, directory] of Object.entries({ backend, frontend })) {
  versions[name] = { directory, sha: await run('git', ['rev-parse', 'HEAD'], { cwd: directory }) };
  versions[name].dirty = Boolean(await run('git', ['status', '--porcelain'], { cwd: directory }));
}
await writeFile(resolve(artifacts, 'versions.json'), JSON.stringify(versions, null, 2));
console.log(JSON.stringify(versions, null, 2));
let mongo;
let api;
let server;
let build;
const session = `task-manager-${randomUUID()}`;
const browserBin = resolve(root, 'node_modules/.bin/agent-browser');
const interrupted = new AbortController();
let browserStarted = false;
const browser = (...args) => {
  if (args[0] === 'open') browserStarted = true;
  return run(browserBin, ['--session', session, ...args], { env: browserEnvironment(env, process.env), timeout: 30000,
    ...(args[0] === 'close' || args[0] === 'screenshot' ? {} : { signal: interrupted.signal }) });
};
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => interrupted.abort(new Error(signal)));
async function freePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}
try {
  if (process.argv.includes('--memory')) {
    const requireBackend = createRequire(resolve(backend, 'package.json'));
    const { MongoMemoryReplSet } = requireBackend('mongodb-memory-server');
    mongo = await MongoMemoryReplSet.create({ binary: { version: '7.0.16' }, replSet: { count: 1, ip: '127.0.0.1' } });
    env.MONGO_URI = mongo.getUri('e2e');
  } else {
    mongo = await new MongoDBContainer('mongo:7.0.16').start();
    env.MONGO_URI = `${mongo.getConnectionString()}/e2e?directConnection=true`;
  }
  interrupted.signal.throwIfAborted();
  env.PORT = String(await freePort());
  api = startProcess(process.execPath, [resolve(here, 'backend.mjs')], { cwd: backend, env }, resolve(artifacts, 'backend.log'));
  await waitFor(`http://127.0.0.1:${env.PORT}/healthz`, { process: api, signal: interrupted.signal });
  build = await buildFrontend(frontend, env, interrupted.signal);
  server = createFrontendServer(build.directory, Number(env.PORT));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  await waitFor(url, { signal: interrupted.signal });
  await writeFile(resolve(artifacts, 'environment.json'), JSON.stringify({ url, api: `http://127.0.0.1:${env.PORT}`, session }, null, 2));
  console.log(`Temporary application: ${url}`);
  if (process.argv.includes('--serve')) {
    console.log('Ready for agent-browser. Stop with Ctrl+C to remove the environment.');
    if (!interrupted.signal.aborted) await new Promise(resolve => interrupted.signal.addEventListener('abort', resolve, { once: true }));
  } else {
    await scenarios({ browser, url, artifacts });
    await writeFile(resolve(artifacts, 'result.json'), JSON.stringify({ passed: true }));
  }
} catch (error) {
  console.error(error);
  if (browserStarted) await browser('screenshot', resolve(artifacts, 'failure.png')).catch(() => {});
  await writeFile(resolve(artifacts, 'result.json'), JSON.stringify({ passed: false, error: error.stack }));
  process.exitCode = 1;
} finally {
  const cleanup = [
    async () => { if (browserStarted) await browser('close'); },
    async () => { if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } },
    () => stopProcess(api),
    async () => { if (build) await build.cleanup(); },
    async () => { if (mongo) await mongo.stop(); },
  ];
  for (const action of cleanup) {
    try { await action(); } catch (error) { console.error('E2E cleanup failed:', error); process.exitCode = 1; }
  }
}

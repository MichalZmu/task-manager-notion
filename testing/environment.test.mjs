import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { run, startProcess, stopProcess, waitFor } from './e2e/support.mjs';
import { createFrontendServer } from './e2e/static-server.mjs';

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('subprocesses preserve literal arguments, propagate failures and clean up', async t => {
  const literal = 'a b;$(echo unexpected)`echo unexpected`';
  assert.equal(await run(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', literal]), literal);
  await assert.rejects(run(process.execPath, ['-e', 'console.error("broken"); process.exit(7)']), /broken/);
  await assert.rejects(run('/nonexistent-task-manager-command', []), /ENOENT/);
  const directory = await mkdtemp(resolve(tmpdir(), 'task-manager-infra-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = resolve(directory, 'process.log');
  const child = startProcess(process.execPath, ['-e', 'console.log("ready"); setInterval(() => {}, 1000)'], {}, log);
  await once(child.stdout, 'data');
  await stopProcess(child);
  assert.equal(child.signalCode, 'SIGTERM');
  assert.match(await readFile(log, 'utf8'), /ready/);
  await stopProcess(child);
  await stopProcess(undefined);
});

test('readiness checks retry HTTP failures and reject timeouts and dead services', async t => {
  let calls = 0;
  const server = createServer((_req, res) => { res.writeHead(++calls < 2 ? 503 : 200); res.end(); });
  const url = await listen(server, t);
  await waitFor(url, { timeout: 2000 });
  assert.equal(calls, 2);
  await assert.rejects(waitFor(url, { process: { exitCode: 1, signalCode: null } }), /Service exited/);
  await assert.rejects(waitFor('http://127.0.0.1:1', { timeout: 10 }), /Timed out/);
  const cancelled = new AbortController(); cancelled.abort(new Error('Cancelled run'));
  await assert.rejects(waitFor(url, { signal: cancelled.signal }), /Cancelled run/);
});

test('frontend serves SPA routes and proxies real API status, request bodies and headers', async t => {
  const directory = await mkdtemp(resolve(tmpdir(), 'task-manager-static-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(resolve(directory, 'index.html'), '<h1>Task manager</h1>');
  await writeFile(resolve(directory, 'app.js'), 'console.log("app")');
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ path: req.url, body: Buffer.concat(chunks).toString(), authorization: req.headers.authorization }));
  });
  await listen(upstream, t);
  const url = await listen(createFrontendServer(directory, upstream.address().port), t);
  for (const path of ['/', '/my-tasks', '/auth/login']) {
    const response = await fetch(url + path);
    assert.equal(response.headers.get('content-type'), 'text/html');
    assert.equal(await response.text(), '<h1>Task manager</h1>');
  }
  assert.equal((await fetch(url + '/app.js')).headers.get('content-type'), 'text/javascript');
  const response = await fetch(url + '/api/my-tasks', { method: 'POST', headers: { authorization: 'Bearer fixture' }, body: 'request' });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { path: '/api/my-tasks', body: 'request', authorization: 'Bearer fixture' });
  assert.equal((await fetch(url + '/%')).status, 400);
  assert.equal((await fetch(url + '/%2e%2e%2fsecret')).status, 403);
});

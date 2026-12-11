// Loaded only by the E2E harness. Production server and routes have no test bypass.
import { createRequire } from 'node:module';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import nock from 'nock';

const backend = process.env.E2E_BACKEND_DIR;
const requireBackend = createRequire(resolve(backend, 'package.json'));
// E2E supplies every setting explicitly; never load the developer's .env.
requireBackend('dotenv').config = () => ({ parsed: {} });
const { register } = await import(requireBackend.resolve('tsx/esm/api'));
register();
const mongoose = requireBackend('mongoose');

nock.disableNetConnect();
nock.enableNetConnect(host => /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host));
nock('https://habitica.com').persist().get('/api/v3/tasks/user').query(true)
  .reply(200, { success: true, data: [] });
nock('https://habitica.com').persist().get('/api/v3/tags').reply(200, { success: true, data: [] });
nock('https://habitica.com').persist().get('/api/v3/user').query(true)
  .reply(200, { success: true, data: { id: '11111111-1111-4111-8111-111111111111', preferences: {} } });
// Controlled providers only; all other external traffic remains blocked.
nock('https://habitica.com').persist().get('/api/v3/tasks/22222222-2222-4222-8222-222222222222')
  .reply(200, { success: true, data: { id: '22222222-2222-4222-8222-222222222222', type: 'todo',
    userId: '11111111-1111-4111-8111-111111111111', text: 'Projekt powrotu E2E', notes: 'Sprawdź wyniki próby.', completed: false } });
nock('https://api.openai.com').persist().post('/v1/responses').reply(200, async request => {
  const body = await request.json();
  const input = JSON.parse(body.input);
  return { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
    facts: [{ text: input.entries.at(-1).description, sourceRefs: [{ type: 'entry', entryId: input.entries.at(-1).id }] }],
    openItems: [], nextStep: { text: 'Sprawdź wyniki próby.', sourceRefs: [{ type: 'task' }] }, limitations: [],
  }) }] }] };
});
nock('https://api.notion.com').persist().post(/.*/)
  .reply(200, { object: 'list', results: [], has_more: false, next_cursor: null });
// OAuth is unavailable in this offline fixture; password authentication remains real.
nock(/https:\/\/(www\.googleapis\.com|oauth2\.googleapis\.com)/).persist().get(/.*/)
  .reply(503, { error: 'OAuth unavailable in isolated E2E environment' });

const load = path => import(pathToFileURL(resolve(backend, path)).href);
const { default: connectDB } = await load('utils/db.ts');
await connectDB();
for (const name of await readdir(resolve(backend, 'models'))) {
  if (name.endsWith('.ts')) await load(`models/${name}`);
}
await Promise.all(Object.values(mongoose.models).map(model => model.init()));
const { default: app } = await load('api/index.ts');
const server = app.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('E2E API ready'));
async function shutdown() {
  server.close(async () => {
    await mongoose.disconnect();
    nock.cleanAll();
    process.exit(0);
  });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

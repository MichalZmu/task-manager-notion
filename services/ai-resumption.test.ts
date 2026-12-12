import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { mockAiStore } from '../testing/ai-fixtures.js';
import { query, response } from '../testing/unit-fixtures.js';
import { buildAiContext } from './ai-context.js';
import { validateAiContent, aiResultSchema } from './ai-contract.js';
import { readAiResumption, deleteAiResumption } from './ai-resumption.js';
import { generatingTask } from './ai-state.js';
import { AiError } from './ai-error.js';
import { taskResumptionRouter } from '../routes/task-resumption.routes.js';

const id = '00000000-0000-4000-8000-000000000001';
const entryId = '000000000000000000000001';
const scope = { owner: 'owner', habiticaUserId: 'habitica', taskId: id };
const task = { id, name: 'Task', notes: '', completed: false };
const row = { _id: entryId, workDate: '2026-12-11', description: 'First step complete', updatedAt: new Date('2026-12-11T12:00Z') };
const content = { facts: [{ text: 'First step complete', sourceRefs: [{ type: 'entry' as const, entryId }] }],
    openItems: [{ text: 'Task description', sourceRefs: [{ type: 'task' as const }] }],
    nextStep: { text: 'Check the result', sourceRefs: [] }, limitations: ['Suggestion only'] };
const sample = { ...content, schemaVersion: 1, summaryId: id, generatedAt: '2026-12-11T12:00:00.000Z', model: 'test-model',
    promptVersion: '1', selectorVersion: '1', coverage: { selectedCount: 1, totalCount: 1, fromDate: '2026-12-11', toDate: '2026-12-11', truncated: false } };

function provider(t: any) {
    mockAiStore(t);
    t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica', habiticaApiKey: 'key' }) as any);
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ success: true, data: { id, text: task.name, type: 'todo', completed: false, userId: 'habitica' } })));
    const entries = t.mock.method(TaskProgressEntry, 'find', () => query([row]));
    return { fetch, entries };
}

test('AI contracts reject invented sources, excessive text and hidden metadata while accepting an explicitly optional next step', () => {
    assert.deepEqual(validateAiContent(content, new Set([entryId])), content);
    const empty = { facts: [], openItems: [], nextStep: null, limitations: [] };
    assert.deepEqual(validateAiContent(empty, new Set()), empty);
    assert.deepEqual(validateAiContent({ ...empty, nextStep: { text: 'Review', sourceRefs: [{ type: 'entry', entryId }] } }, new Set([entryId])).nextStep?.text, 'Review');
    for (const raw of [null, { ...content, secret: 'not public' },
        { ...content, facts: [{ text: 'Invented', sourceRefs: [{ type: 'entry', entryId: '000000000000000000000002' }] }] },
        { ...content, facts: Array.from({ length: 3 }, () => ({ text: 'x'.repeat(400), sourceRefs: [{ type: 'task' }] })), limitations: ['x'.repeat(400), 'x'.repeat(400), 'x'.repeat(400)] },
    ]) assert.throws(() => validateAiContent(raw, new Set([entryId])), (e: any) => e.code === 'AI_INVALID_OUTPUT');
    assert.equal(aiResultSchema.safeParse(sample).success, true);
    assert.equal(aiResultSchema.safeParse({ ...sample, fingerprint: 'private' }).success, false);
});

test('saved AI results restore freshness after restart, preserve prior results on uncertainty and delete without AI', async t => {
    const { entries, fetch } = provider(t);
    const account: any = { activeGeneration: null };
    const state: any = { journalRevision: 0, analysisEpoch: 0, operations: [], lastResult: null, lastResultContext: null };
    t.mock.method(AiAccountState, 'findOneAndUpdate', () => query(account));
    t.mock.method(TaskResumptionState, 'findOneAndUpdate', () => query(state));
    assert.equal((await readAiResumption('owner', id)).freshness, 'none');
    const context = await buildAiContext(scope, task, {} as any);
    state.lastResult = sample;
    state.lastResultContext = { fingerprint: context.fingerprint, journalRevision: 0, analysisEpoch: 0 };
    assert.equal((await readAiResumption('owner', id)).freshness, 'current');
    state.lastResultContext.fingerprint = 'old';
    assert.equal((await readAiResumption('owner', id)).freshness, 'stale');
    state.lastResultContext.fingerprint = context.fingerprint;
    state.journalRevision = 1;
    assert.equal((await readAiResumption('owner', id)).freshness, 'stale');
    state.journalRevision = 0;
    state.analysisEpoch = 1;
    assert.equal((await readAiResumption('owner', id)).freshness, 'stale');
    entries.mock.mockImplementation(() => { throw new Error('temporary database read'); });
    const unknown = await readAiResumption('owner', id);
    assert.equal(unknown.freshness, 'unknown');
    assert.equal(unknown.checkedAt, null);
    assert.deepEqual(unknown.result, sample);
    entries.mock.mockImplementation(() => { throw new AiError(503, 'AI_STORAGE_UNAVAILABLE', 'Unavailable'); });
    assert.equal((await readAiResumption('owner', id)).freshness, 'unknown');
    entries.mock.mockImplementation(() => query([]));
    assert.equal((await readAiResumption('owner', id)).result, null);
    entries.mock.mockImplementation(() => query([row]));
    state.lastResultContext = null;
    await assert.rejects(() => readAiResumption('owner', id), (e: any) => e.code === 'AI_STORAGE_UNAVAILABLE');
    state.lastResult = { ...sample, secret: 'invalid' };
    await assert.rejects(() => readAiResumption('owner', id), (e: any) => e.code === 'AI_STORAGE_UNAVAILABLE');
    await deleteAiResumption('owner', id);
    assert.ok(fetch.mock.calls.every((call: any) => String(call.arguments[0]).startsWith('https://habitica.com/')));
});

test('expired generations are recovered without retry and scoped generating state does not cross tasks', async t => {
    provider(t);
    const account: any = { activeGeneration: { taskId: id, habiticaUserId: 'habitica', token: 'active', leaseUntil: new Date(Date.now() + 60000) } };
    const future = new Date(Date.now() + 86400000);
    const state: any = { operations: [
        { status: 'pending', token: 'active', expiresAt: future },
        { status: 'pending', token: 'lost', expiresAt: future },
        { status: 'completed', expiresAt: future },
        { status: 'pending', token: 'old', expiresAt: new Date(0) },
    ], lastResult: null };
    t.mock.method(AiAccountState, 'findOneAndUpdate', () => query(account));
    t.mock.method(TaskResumptionState, 'findOneAndUpdate', () => query(state));
    assert.equal((await readAiResumption('owner', id)).generating, true);
    assert.equal(state.operations[0].status, 'pending');
    assert.equal(state.operations[1].status, 'expired');
    assert.equal(state.operations.length, 3);
    assert.equal(generatingTask({ ...scope, taskId: 'other' }, account), false);
    assert.equal(generatingTask({ ...scope, habiticaUserId: 'other' }, account), false);
    account.activeGeneration.leaseUntil = new Date(0);
    assert.equal((await readAiResumption('owner', id)).generating, false);
    assert.equal(account.activeGeneration, null);
    assert.equal(state.operations[0].status, 'expired');
    for (const method of ['get', 'delete']) {
        const route = (taskResumptionRouter as any).stack.find((l: any) => l.route.methods[method]).route;
        const res = response();
        await route.stack.at(-1).handle({ user: { userId: 'owner' }, params: { taskId: id } }, res);
        assert.equal(res.statusCode, method === 'delete' ? 204 : 200);
    }
});

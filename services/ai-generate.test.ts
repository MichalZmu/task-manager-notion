import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { User } from '../models/User.js';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { query, response } from '../testing/unit-fixtures.js';
import { encryptAiKey } from './ai-crypto.js';
import { generateAiResumption } from './ai-generate.js';
import { taskResumptionRouter } from '../routes/task-resumption.routes.js';

const id = '00000000-0000-4000-8000-000000000001';
const opA = '00000000-0000-4000-8000-000000000002';
const opB = '00000000-0000-4000-8000-000000000003';
const entryId = '000000000000000000000001';
const content = { facts: [{ text: 'First step complete', sourceRefs: [{ type: 'entry', entryId }] }], openItems: [], nextStep: { text: 'Review the result', sourceRefs: [] }, limitations: [] };

function fixture(t: TestContext) {
    const names = ['AI_RESUMPTION_ENABLED', 'AI_RESUMPTION_MODEL', 'AI_RESUMPTION_KEYRING', 'AI_RESUMPTION_ACTIVE_KEY_ID'];
    const previous = names.map(name => process.env[name]);
    t.after(() => names.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; }));
    Object.assign(process.env, { AI_RESUMPTION_ENABLED: 'true', AI_RESUMPTION_MODEL: 'test-model',
        AI_RESUMPTION_ACTIVE_KEY_ID: 'primary', AI_RESUMPTION_KEYRING: JSON.stringify({ primary: Buffer.alloc(32, 7).toString('base64') }) });
    const account: any = { key: encryptAiKey('owner', 'private-unit-credential'), keyRevision: 1, integrationEpoch: 1, activeGeneration: null };
    const state: any = { journalRevision: 0, analysisEpoch: 0, operations: [], lastResult: null, lastResultContext: null };
    const control: any = { habiticaUserId: 'habitica', notes: '', modelCalls: 0, modelStatus: 200, modelHook: async () => {}, failSave: false, failAfterCommit: false };
    t.mock.method(User, 'findById', async () => ({ habiticaUserId: control.habiticaUserId, habiticaApiKey: 'key' }) as any);
    t.mock.method(AiAccountState, 'findOneAndUpdate', () => query(account));
    t.mock.method(AiAccountState, 'updateOne', async (_filter: any, update: any) => { Object.assign(account, update.$set); return {} as any; });
    t.mock.method(AiAccountState.db, 'transaction', async (fn: any) => {
        const result = await fn({});
        if (control.failAfterCommit && state.lastResult) { control.failAfterCommit = false; throw new Error('unknown commit result'); }
        return result;
    });
    t.mock.method(TaskResumptionState, 'findOneAndUpdate', () => query(state));
    const receipt = t.mock.method(TaskResumptionState, 'findOne', () => query(state));
    t.mock.method(TaskResumptionState, 'updateOne', async (_filter: any, update: any) => {
        if (control.failSave && update.$set.lastResult) throw new Error('save unavailable');
        Object.assign(state, update.$set); return {} as any;
    });
    t.mock.method(TaskProgressEntry, 'find', () => query([{ _id: entryId, workDate: '2026-12-11', description: 'First step complete', updatedAt: new Date('2026-12-11T12:00Z') }]));
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        if (String(url).startsWith('https://api.openai.com/')) {
            control.modelCalls++;
            await control.modelHook();
            return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(content) }] }] }), { status: control.modelStatus });
        }
        return new Response(JSON.stringify({ success: true, data: { id, text: 'Task', notes: control.notes, type: 'todo', completed: false, userId: control.habiticaUserId } }));
    });
    return { account, state, control, receipt };
}

test('AI generation stores one sourced result and replays without a key, available quota or enabled provider', async t => {
    const { account, state, control } = fixture(t);
    const first = await generateAiResumption('owner', id, opA);
    assert.equal(first.freshness, 'current');
    assert.deepEqual(first.result?.facts, content.facts);
    assert.equal(control.modelCalls, 1);
    assert.equal(account.hour.count, 1);
    assert.equal(account.activeGeneration, null);
    assert.equal(state.operations[0].status, 'completed');
    const key = account.key;
    account.key = null;
    account.activeGeneration = { token: 'another-task', taskId: 'other', habiticaUserId: 'habitica', leaseUntil: new Date(Date.now() + 120000) };
    process.env.AI_RESUMPTION_ENABLED = 'false';
    assert.equal((await generateAiResumption('owner', id, opA)).result?.summaryId, first.result?.summaryId);
    assert.equal(control.modelCalls, 1);
    account.key = key; account.activeGeneration = null; process.env.AI_RESUMPTION_ENABLED = 'true';
    const second = await generateAiResumption('owner', id, opB);
    assert.notEqual(second.result?.summaryId, first.result?.summaryId);
    await assert.rejects(() => generateAiResumption('owner', id, opA), (e: any) => e.code === 'OPERATION_FINISHED');
    assert.equal(control.modelCalls, 2);
});

test('generation refuses missing keys and a concurrent claim before contacting OpenAI', async t => {
    const { account, control } = fixture(t);
    const key = account.key; account.key = null;
    await assert.rejects(() => generateAiResumption('owner', id, opA), (e: any) => e.code === 'AI_KEY_REQUIRED');
    account.key = key;
    account.activeGeneration = { token: 'other', taskId: 'other', habiticaUserId: 'habitica', leaseUntil: new Date(Date.now() + 120000) };
    await assert.rejects(() => generateAiResumption('owner', id, opA), (e: any) => e.code === 'GENERATION_IN_PROGRESS');
    assert.equal(control.modelCalls, 0);
});

test('paid provider failure keeps the last result, closes pending receipts and never retries', async t => {
    const { state, control, receipt } = fixture(t);
    await generateAiResumption('owner', id, opA);
    const previous = state.lastResult;
    control.modelStatus = 401;
    receipt.mock.mockImplementation(() => query(null));
    await assert.rejects(() => generateAiResumption('owner', id, opB), (e: any) => e.code === 'AI_KEY_INVALID');
    assert.equal(state.lastResult, previous);
    assert.equal(state.operations[1].status, 'failed');
    assert.equal(control.modelCalls, 2);
});

test('key replacement, integration switch and context edits during a paid call prevent stale publication', async t => {
    const { account, state, control } = fixture(t);
    control.modelHook = async () => { account.keyRevision++; account.activeGeneration = null; state.operations[0].status = 'failed'; };
    await assert.rejects(() => generateAiResumption('owner', id, opA), (e: any) => e.code === 'CONTEXT_CHANGED');
    assert.equal(state.lastResult, null);
    control.modelHook = async () => { control.habiticaUserId = 'other'; };
    await assert.rejects(() => generateAiResumption('owner', id, opB), (e: any) => e.code === 'CONTEXT_CHANGED');
    control.habiticaUserId = 'habitica';
    control.modelHook = async () => { control.notes = 'Changed description'; };
    await assert.rejects(() => generateAiResumption('owner', id, '00000000-0000-4000-8000-000000000004'), (e: any) => e.code === 'CONTEXT_CHANGED');
    assert.equal(control.modelCalls, 3);
    assert.equal(state.lastResult, null);
});

test('an unknown commit is reconciled from its receipt while an uncommitted write reports possible cost', async t => {
    const { account, state, control } = fixture(t);
    control.failAfterCommit = true;
    assert.ok((await generateAiResumption('owner', id, opA)).result);
    assert.equal(control.modelCalls, 1);
    control.failSave = true;
    const previous = state.lastResult;
    await assert.rejects(() => generateAiResumption('owner', id, opB), (e: any) => e.code === 'AI_STORAGE_UNAVAILABLE' && e.message.includes('naliczone'));
    assert.equal(state.lastResult, previous);
    assert.equal(account.activeGeneration, null);
});

test('the POST contract validates operation identity and runs a single explicit generation', async t => {
    const { control } = fixture(t);
    const route = (taskResumptionRouter as any).stack.find((l: any) => l.route.methods.post).route;
    const run = async (body: unknown) => {
        const res = response();
        await route.stack.at(-1).handle({ user: { userId: 'owner' }, params: { taskId: id }, body }, res);
        return res;
    };
    assert.equal((await run({ operationId: 'invalid' })).statusCode, 400);
    const result = await run({ operationId: opA });
    assert.equal(result.statusCode, 200);
    assert.ok(result.body.result);
    assert.equal(control.modelCalls, 1);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callOpenAi } from './ai-provider.js';
import { reserveAiUsage, replayAiOperation, assertAiClaim } from './ai-claims.js';
import { withinAiDeadline } from './ai-generate.js';

const entryId = '000000000000000000000001';
const context = { input: { task: { id: 'task', name: 'Task', notes: '' }, entries: [{ id: entryId, workDate: '2026-12-11', description: 'Step done' }] },
    coverage: { selectedCount: 1, totalCount: 1, fromDate: '2026-12-11', toDate: '2026-12-11', truncated: false }, fingerprint: 'fingerprint' };
const content = { facts: [{ text: 'Step done', sourceRefs: [{ type: 'entry', entryId }] }], openItems: [], nextStep: null, limitations: [] };
const wire = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(content) }] }] };

test('OpenAI requests are bounded, schema-constrained, stateless and never retried', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
        assert.equal(url, 'https://api.openai.com/v1/responses');
        assert.equal(options.headers.Authorization, 'Bearer private-unit-credential');
        const body = JSON.parse(options.body);
        assert.equal(body.model, 'test-model'); assert.equal(body.store, false); assert.equal(body.max_output_tokens, 1200);
        assert.equal(body.text.format.strict, true); assert.equal(body.text.format.type, 'json_schema');
        assert.deepEqual(JSON.parse(body.input), context.input);
        assert.equal(body.input.includes('private-unit-credential'), false);
        assert.ok(body.instructions.includes('niezaufanym'));
        return new Response(JSON.stringify(wire));
    });
    assert.deepEqual(await callOpenAi('test-model', 'private-unit-credential', context, 75000), content);
    assert.equal(fetch.mock.callCount(), 1);
    await assert.rejects(() => callOpenAi('test-model', 'private-unit-credential', context, 0), (e: any) => e.code === 'AI_TIMEOUT');
    for (const [status, code] of [[401, 'AI_KEY_INVALID'], [404, 'AI_MODEL_UNAVAILABLE'], [429, 'AI_UNAVAILABLE'], [500, 'AI_UNAVAILABLE']] as const) {
        fetch.mock.mockImplementation(async () => new Response('private-upstream-body', { status }));
        const before = fetch.mock.callCount();
        await assert.rejects(() => callOpenAi('test-model', 'key', context, 10), (e: any) => e.code === code && !e.message.includes('private-upstream-body'));
        assert.equal(fetch.mock.callCount(), before + 1);
    }
    for (const error of [new DOMException('timeout', 'TimeoutError'), new DOMException('aborted', 'AbortError'), new Error('network'), null]) {
        fetch.mock.mockImplementation(async () => { throw error; });
        await assert.rejects(() => callOpenAi('test-model', 'key', context, 10), (e: any) => e.code === (error instanceof DOMException ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE'));
    }
});

test('OpenAI response parsing distinguishes refusals, incomplete output and invalid or invented sources', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(wire)));
    for (const [value, code] of [
        [{ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }, 'AI_REFUSAL'],
        [{ status: 'incomplete', output: [] }, 'AI_INVALID_OUTPUT'],
        [{}, 'AI_INVALID_OUTPUT'],
        [{ status: 'completed', output: [{ type: 'reasoning' }, { type: 'message' }, { type: 'message', content: [{ type: 'other' }, { type: 'output_text' }] }] }, 'AI_INVALID_OUTPUT'],
        [{ ...wire, output: [{ type: 'message', content: [{ type: 'output_text', text: '{}' }] }] }, 'AI_INVALID_OUTPUT'],
        [{ ...wire, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ...content, facts: [{ text: 'Invented', sourceRefs: [{ type: 'entry', entryId: '000000000000000000000002' }] }] }) }] }] }, 'AI_INVALID_OUTPUT'],
    ] as const) {
        fetch.mock.mockImplementation(async () => new Response(JSON.stringify(value)));
        await assert.rejects(() => callOpenAi('model', 'key', context, 1000), (e: any) => e.code === code);
    }
    fetch.mock.mockImplementation(async () => new Response('not json'));
    await assert.rejects(() => callOpenAi('model', 'key', context, 1000), (e: any) => e.code === 'AI_INVALID_OUTPUT');
});

test('operation replay precedes new claims, distinguishes pending and never recreates replaced receipts', () => {
    const state: any = { operations: [], lastResult: null };
    assert.equal(replayAiOperation(state, 'A'), 'new');
    state.operations = [{ operationId: 'A', token: 'token', status: 'pending', resultId: 'result' }];
    assert.throws(() => replayAiOperation(state, 'A'), (e: any) => e.code === 'GENERATION_IN_PROGRESS');
    state.operations[0].status = 'completed';
    assert.throws(() => replayAiOperation(state, 'A'), (e: any) => e.code === 'OPERATION_FINISHED');
    state.lastResult = { summaryId: 'result' };
    assert.equal(replayAiOperation(state, 'A'), 'replay');
    state.lastResult.summaryId = 'B';
    assert.throws(() => replayAiOperation(state, 'A'), (e: any) => e.code === 'OPERATION_FINISHED');
    state.operations[0].status = 'failed';
    assert.throws(() => replayAiOperation(state, 'A'), (e: any) => e.code === 'OPERATION_FINISHED');
});

test('hour/day quotas reset at UTC boundaries and enforce both windows without changing prior counts', () => {
    const now = new Date('2026-12-11T12:30:00Z');
    const first = reserveAiUsage({}, now);
    assert.equal(first.hour.count, 1); assert.equal(first.day.count, 1);
    const second = reserveAiUsage(first, now);
    assert.equal(second.hour.count, 2); assert.equal(first.hour.count, 1);
    const stale = reserveAiUsage({ hour: { startsAt: new Date(0), count: 99 }, day: { startsAt: new Date(0), count: 99 } }, now);
    assert.equal(stale.day.count, 1);
    for (const account of [
        { hour: { ...first.hour, count: 5 }, day: first.day },
        { hour: first.hour, day: { ...first.day, count: 20 } },
        { hour: { ...first.hour, count: 5 }, day: { ...first.day, count: 20 } },
    ]) assert.throws(() => reserveAiUsage(account, now), (e: any) => e.code === 'AI_LIMIT' && e.retryAfterSeconds > 0);
});

test('every lost fence, expired lease or changed revision prevents publication', () => {
    const now = new Date('2026-12-11T12:00Z');
    const claim = { token: 'token', deadline: now.getTime() + 75000, keyRevision: 1, integrationEpoch: 1, journalRevision: 1, analysisEpoch: 1 };
    const account: any = { activeGeneration: { token: 'token', leaseUntil: new Date(now.getTime() + 120000) }, keyRevision: 1, integrationEpoch: 1 };
    const state = { journalRevision: 1, analysisEpoch: 1 };
    assertAiClaim(account, state, claim, now);
    for (const altered of [ { ...account, activeGeneration: null }, { ...account, activeGeneration: { ...account.activeGeneration, token: 'another' } },
        { ...account, activeGeneration: { ...account.activeGeneration, leaseUntil: now } }, { ...account, keyRevision: 2 }, { ...account, integrationEpoch: 2 } ]) {
        assert.throws(() => assertAiClaim(altered, state, claim, now), (e: any) => e.code === 'CONTEXT_CHANGED');
    }
    for (const altered of [{ ...state, journalRevision: 2 }, { ...state, analysisEpoch: 2 }]) assert.throws(() => assertAiClaim(account, altered, claim, now));
    assert.throws(() => assertAiClaim(account, state, { ...claim, deadline: now.getTime() }, now));
});

test('the HTTP deadline clears timers and reports a timeout without retry', async () => {
    assert.equal(await withinAiDeadline(async () => 'ok'), 'ok');
    await assert.rejects(() => withinAiDeadline(async () => { throw new Error('failure'); }, 100), /failure/);
    await assert.rejects(() => withinAiDeadline(() => new Promise(() => {}), 1), (e: any) => e.code === 'AI_TIMEOUT');
});

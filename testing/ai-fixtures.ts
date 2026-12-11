import type { TestContext } from 'node:test';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { query } from './unit-fixtures.js';

export function mockAiStore(t: TestContext) {
    t.mock.method(AiAccountState, 'updateOne', async () => ({}) as any);
    t.mock.method(AiAccountState, 'findOneAndUpdate', () => query({}));
    t.mock.method(AiAccountState.db, 'transaction', async (fn: any) => fn({}));
    t.mock.method(TaskResumptionState, 'findOneAndUpdate', () => query({ journalRevision: 0, analysisEpoch: 0, operations: [] }));
    t.mock.method(TaskResumptionState, 'updateOne', async () => ({}) as any);
    t.mock.method(TaskResumptionState, 'updateMany', async () => ({}) as any);
}

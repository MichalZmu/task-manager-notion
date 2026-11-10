import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { User } from '../models/User.js';
import { myTasksRouter } from '../routes/my-tasks.routes.js';

test('my tasks API persists columns and cards, isolates accounts and serializes column deletion', async t => {
    const secret = 'my-tasks-integration-test';
    process.env.JWT_SECRET = secret;
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    const [owner, other] = await User.create([
        { email: 'board@example.test', password: 'hash' },
        { email: 'other@example.test', password: 'hash' },
    ]);
    const app = express();
    app.use(express.json());
    app.use('/api/my-tasks', myTasksRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/my-tasks`;

    async function call(method: string, path = '', input?: unknown, account: typeof owner | null = owner) {
        const response = await fetch(base + path, {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(account ? { Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, secret)}` } : {}),
            },
            ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
        });
        return { status: response.status, body: await response.json() as any };
    }

    assert.equal((await call('GET', '', undefined, null)).status, 401);
    assert.deepEqual((await call('GET')).body.board, { columns: [], completedColumnId: null, cards: [] });
    assert.equal((await call('POST', '/columns', { name: '   ' })).status, 400);
    assert.equal((await call('POST', '/columns', { name: 'test', owner: String(other._id) })).status, 400);

    const firstColumns = await Promise.all([
        call('POST', '/columns', { name: ' Do zrobienia ' }),
        call('POST', '/columns', { name: 'Gotowe' }),
    ]);
    assert.deepEqual(firstColumns.map(result => result.status), [201, 201], JSON.stringify(firstColumns));
    const [{ body: { column: todo } }, { body: { column: done } }] = firstColumns;
    assert.equal(todo.name, 'Do zrobienia');
    const foreign = (await call('POST', '/columns', { name: 'Obca' }, other)).body.column;

    assert.equal((await call('PUT', '/columns/order', { columnIds: [todo.id, todo.id] })).status, 400);
    assert.equal((await call('PUT', '/columns/order', { columnIds: [todo.id, foreign.id] })).body.code, 'COLUMN_ORDER_CONFLICT');
    assert.equal((await call('PUT', '/columns/order', { columnIds: [done.id, todo.id] })).status, 200);
    assert.deepEqual((await call('GET')).body.board.columns, [done, todo]);

    assert.equal((await call('POST', '/cards', { title: 'Karta', columnId: foreign.id })).status, 404);
    const created = await call('POST', '/cards', { title: ' Karta ', columnId: todo.id });
    assert.equal(created.status, 201);
    const card = created.body.card;
    assert.equal(card.title, 'Karta');
    assert.deepEqual((await call('GET')).body.board.cards, [card]);
    assert.deepEqual((await call('GET', '', undefined, other)).body.board.cards, []);
    assert.equal((await call('GET', `/cards/${card.id}`, undefined, other)).status, 404);
    assert.equal((await call('PUT', `/cards/${card.id}/column`, { columnId: foreign.id }, other)).status, 404);
    assert.equal((await call('PUT', `/cards/${card.id}/column`, { columnId: foreign.id })).status, 404);
    assert.equal((await call('POST', `/cards/${card.id}/complete`, undefined, other)).status, 404);
    assert.equal((await call('POST', `/cards/${card.id}/complete`)).body.code, 'COMPLETED_COLUMN_UNSET');
    assert.equal((await call('DELETE', `/columns/${todo.id}`)).body.code, 'COLUMN_NOT_EMPTY');

    assert.equal((await call('PUT', '/completed-column', { columnId: foreign.id })).status, 404);
    assert.equal((await call('PUT', '/completed-column', { columnId: done.id })).body.completedColumnId, done.id);
    const completed = await call('POST', `/cards/${card.id}/complete`);
    assert.deepEqual(completed.body.card, { ...card, columnId: done.id });
    assert.deepEqual((await call('POST', `/cards/${card.id}/complete`)).body.card, completed.body.card);
    assert.equal((await call('PUT', `/cards/${card.id}/column`, { columnId: todo.id })).body.card.columnId, todo.id);
    assert.equal((await call('DELETE', `/columns/${done.id}`)).body.completedColumnId, null);
    assert.equal((await call('POST', `/cards/${card.id}/complete`)).body.code, 'COMPLETED_COLUMN_UNSET');

    for (const operation of ['move', 'create'] as const) {
        const target = (await call('POST', '/columns', { name: operation })).body.column;
        const [deleted, changed] = await Promise.all([
            call('DELETE', `/columns/${target.id}`),
            operation === 'move'
                ? call('PUT', `/cards/${card.id}/column`, { columnId: target.id })
                : call('POST', '/cards', { title: 'Równoległa karta', columnId: target.id }),
        ]);
        if (deleted.status === 200) {
            assert.equal(changed.status, 404);
        } else {
            assert.equal(deleted.status, 409);
            assert.equal(deleted.body.code, 'COLUMN_NOT_EMPTY');
            assert.equal(changed.status, operation === 'move' ? 200 : 201);
        }
        const { board } = (await call('GET')).body;
        assert.ok(board.cards.every((entry: { columnId: string }) =>
            board.columns.some((column: { id: string }) => column.id === entry.columnId)));
    }

    const archiveColumn = (await call('POST', '/columns', { name: 'Kolumna źródłowa' })).body.column;
    const archived = (await call('POST', '/cards', { title: 'Zarchiwizowana', columnId: archiveColumn.id })).body.card;
    const archivedPath = `/cards/${archived.id}`;
    assert.equal((await call('GET', '/archive', undefined, null)).status, 401);
    assert.equal((await call('POST', archivedPath + '/archive', undefined, other)).status, 404);
    const receipt = await call('POST', archivedPath + '/archive');
    assert.equal(receipt.status, 200);
    assert.equal(receipt.body.card.previousColumnId, archiveColumn.id);
    assert.deepEqual((await call('POST', archivedPath + '/archive')).body.card, receipt.body.card);
    assert.deepEqual((await call('GET', '/archive')).body.cards, [receipt.body.card]);
    assert.deepEqual((await call('GET', '/archive', undefined, other)).body.cards, []);
    assert.equal((await call('POST', archivedPath + '/restore', undefined, other)).status, 404);
    assert.equal((await call('GET', archivedPath)).status, 404);
    assert.ok(!(await call('GET')).body.board.cards.some((entry: { id: string }) => entry.id === archived.id));

    const restored = await call('POST', archivedPath + '/restore');
    assert.deepEqual(restored.body.card, archived);
    assert.deepEqual((await call('GET', '/archive')).body.cards, []);
    assert.equal((await call('POST', archivedPath + '/restore')).body.code, 'CARD_NOT_ARCHIVED');

    await call('POST', archivedPath + '/archive');
    assert.equal((await call('DELETE', `/columns/${archiveColumn.id}`)).status, 200);
    assert.equal((await call('POST', archivedPath + '/restore')).body.code, 'RESTORE_COLUMN_REQUIRED');
    assert.equal((await call('POST', archivedPath + '/restore', { columnId: foreign.id })).body.code, 'RESTORE_COLUMN_UNAVAILABLE');
    const target = (await call('POST', '/columns', { name: 'Cel wyścigu' })).body.column;
    const [deletedTarget, restoredTarget] = await Promise.all([
        call('DELETE', `/columns/${target.id}`),
        call('POST', archivedPath + '/restore', { columnId: target.id }),
    ]);
    if (deletedTarget.status === 200) {
        assert.equal(restoredTarget.status, 409);
        assert.equal(restoredTarget.body.code, 'RESTORE_COLUMN_UNAVAILABLE');
        assert.equal((await call('GET', '/archive')).body.cards[0].id, archived.id);
        assert.equal((await call('POST', archivedPath + '/restore', { columnId: todo.id })).body.card.columnId, todo.id);
    } else {
        assert.equal(deletedTarget.status, 409);
        assert.equal(deletedTarget.body.code, 'COLUMN_NOT_EMPTY');
        assert.equal(restoredTarget.status, 200);
        assert.equal(restoredTarget.body.card.columnId, target.id);
    }

    const isolated = (await call('POST', '/cards', { title: 'Karta bez kolumny', columnId: foreign.id }, other)).body.card;
    const isolatedPath = `/cards/${isolated.id}`;
    assert.equal((await call('POST', isolatedPath + '/archive', undefined, other)).status, 200);
    assert.equal((await call('DELETE', `/columns/${foreign.id}`, undefined, other)).status, 200);
    assert.equal((await call('POST', isolatedPath + '/restore', undefined, other)).body.code, 'RESTORE_NO_COLUMNS');
    assert.equal((await call('GET', '/archive', undefined, other)).body.cards[0].id, isolated.id);
    const newColumn = (await call('POST', '/columns', { name: 'Nowa kolumna' }, other)).body.column;
    assert.equal((await call('POST', isolatedPath + '/restore', { columnId: newColumn.id }, other)).body.card.columnId, newColumn.id);
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { User } from '../models/User.js';
import { myTasksRouter } from '../routes/my-tasks.routes.js';
import { emptyPlanning } from './my-task-fields-contract.js';

test('card planning and shared tag definitions persist, confirm deletion, isolate owners and serialize concurrent saves', async t => {
    process.env.JWT_SECRET = 'card-fields-test';
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    const [owner, other] = await User.create([{ email: 'fields@example.test', password: 'hash' }, { email: 'other@example.test', password: 'hash' }]);
    const app = express();
    app.use(express.json());
    app.use('/api/my-tasks', myTasksRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/my-tasks`;
    async function call(method: string, path: string, input?: unknown, account: typeof owner | null = owner) {
        const response = await fetch(base + path, { method, headers: {
            'Content-Type': 'application/json',
            ...(account ? { Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, process.env.JWT_SECRET!)}` } : {}),
        }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
        return { status: response.status, body: await response.json() as any };
    }
    const fieldChange = (input: unknown, account = owner) => call('POST', '/fields', input, account);
    assert.equal((await call('GET', '/fields', undefined, null)).status, 401);
    assert.deepEqual((await call('GET', '/fields')).body.fields, []);
    const column = (await call('POST', '/columns', { name: 'Do zrobienia' })).body.column;
    const ids: string[] = [];
    for (const title of ['Pierwsza karta', 'Druga karta']) ids.push((await call('POST', '/cards', { columnId: column.id, title })).body.card.id);
    const path = (id = ids[0]) => `/cards/${id}/content`;
    const read = async (id = ids[0]) => (await call('GET', path(id))).body.card;
    // Simulate existing stored documents, including clients which omit all new properties.
    await MyTaskCard.updateOne({ _id: ids[0] }, { $unset: { planning: '' } });
    let card = await read();
    assert.deepEqual(card.planning, emptyPlanning());
    const content = { schemaVersion: 1, blocks: [{ id: 'note', type: 'text', text: 'Treść pozostaje' }] };
    async function save(planning: unknown, id = ids[0]) {
        const current = await read(id);
        return call('PUT', path(id), { title: current.title, content, version: current.version, planning });
    }
    for (const planning of [
        { ...emptyPlanning(), dueDate: '2026-12-01' },
        { ...emptyPlanning(), dueDate: '2026-12-01', dueTime: '14:30', priority: 'high', estimateMinutes: 45 },
        { ...emptyPlanning(), dueDate: '2026-12-01', priority: 'medium', estimateMinutes: 90 },
        { ...emptyPlanning(), priority: 'low' }, emptyPlanning(),
    ]) {
        assert.equal((await save(planning)).status, 200);
        assert.deepEqual((await read()).planning, planning);
    }
    for (const invalid of [
        { ...emptyPlanning(), dueDate: '2026-02-30' }, { ...emptyPlanning(), dueTime: '14:30' },
        { ...emptyPlanning(), dueDate: '2026-12-01', dueTime: '25:00' },
        { ...emptyPlanning(), estimateMinutes: -1 }, { ...emptyPlanning(), estimateMinutes: 1.5 },
        { ...emptyPlanning(), priority: 'urgent' },
    ]) assert.equal((await save(invalid)).status, 400);
    let fields = (await fieldChange({ action: 'addField', name: 'Projekt' })).body.fields;
    const project = fields[0];
    fields = (await fieldChange({ action: 'addTag', fieldId: project.id, name: 'Dom' })).body.fields;
    const home = fields[0].tags[0];
    fields = (await fieldChange({ action: 'addField', name: 'Nagroda' })).body.fields;
    const reward = fields[1];
    fields = (await fieldChange({ action: 'addTag', fieldId: reward.id, name: 'Kawa' })).body.fields;
    fields = (await fieldChange({ action: 'addTag', fieldId: reward.id, name: 'Odcinek serialu' })).body.fields;
    const [coffee, episode] = fields[1].tags;
    const planning = { ...emptyPlanning(), tags: [{ fieldId: project.id, tagIds: [home.id] }, { fieldId: reward.id, tagIds: [coffee.id, episode.id] }] };
    for (const id of ids) assert.equal((await save(planning, id)).status, 200);
    assert.equal((await save({ ...planning, tags: [{ fieldId: project.id, tagIds: [coffee.id] }] })).status, 409);
    assert.equal((await save({ ...planning, tags: [{ fieldId: randomUUID(), tagIds: [] }] })).status, 409);
    assert.equal((await fieldChange({ action: 'renameField', fieldId: reward.id, name: 'Przyjemność' })).status, 200);
    assert.equal((await fieldChange({ action: 'renameTag', fieldId: reward.id, tagId: coffee.id, name: 'Espresso' })).status, 200);
    assert.deepEqual((await read()).planning, planning);
    assert.deepEqual((await call('GET', '/fields', undefined, other)).body.fields, []);
    assert.equal((await fieldChange({ action: 'deleteField', fieldId: reward.id, confirm: true }, other)).status, 404);
    card = await read();
    assert.equal((await call('PUT', path(), { title: card.title, content, version: card.version, planning }, other)).status, 404);
    // Unassigning values preserves the available tag and the other card's selections.
    assert.equal((await save({ ...planning, tags: [planning.tags[0]] })).status, 200);
    assert.deepEqual((await read(ids[1])).planning, planning);
    assert.equal((await call('GET', '/fields')).body.fields[1].tags.length, 2);
    await save(planning);
    await call('POST', `/cards/${ids[1]}/archive`);
    const removal = { action: 'deleteTag', fieldId: reward.id, tagId: coffee.id };
    assert.equal((await fieldChange(removal)).body.code, 'CONFIRM_DELETE');
    assert.deepEqual((await read()).planning, planning); // cancel: no mutation
    assert.equal((await fieldChange({ ...removal, confirm: true })).status, 200);
    for (const id of ids) {
        const stored = await MyTaskCard.findById(id).lean();
        assert.deepEqual(stored!.planning.tags[1].tagIds, [episode.id]);
    }
    assert.equal((await fieldChange({ action: 'deleteField', fieldId: reward.id })).body.code, 'CONFIRM_DELETE');
    // A stale concurrent card save cannot reintroduce references removed by configuration changes.
    const current = await read();
    const [deleted, saved] = await Promise.all([
        fieldChange({ action: 'deleteField', fieldId: reward.id, confirm: true }),
        call('PUT', path(), { title: current.title, content, version: current.version, planning: current.planning }),
    ]);
    assert.equal(deleted.status, 200);
    assert.ok([200, 409].includes(saved.status));
    for (const id of ids) assert.deepEqual((await MyTaskCard.findById(id).lean())!.planning.tags, [planning.tags[0]]);
    card = await read();
    const legacySave = await call('PUT', path(), { title: 'Starszy klient', version: card.version, content });
    assert.equal(legacySave.status, 200);
    assert.deepEqual(legacySave.body.card.planning, card.planning);
    assert.deepEqual(legacySave.body.card.content, content);
});

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { MyTaskImage } from '../models/MyTaskImage.js';
import { User } from '../models/User.js';
import { emptyPlanning } from './my-task-fields-contract.js';
import { myTasksRouter } from '../routes/my-tasks.routes.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a53sAAAAASUVORK5CYII=', 'base64');

test('card content API persists ordered blocks, protects images and rejects stale writes', async t => {
    const secret = 'card-content-integration-test';
    process.env.JWT_SECRET = secret;
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    const [owner, other] = await User.create([
        { email: 'content@example.test', password: 'hash' },
        { email: 'other@example.test', password: 'hash' },
    ]);
    const app = express();
    app.use(express.json());
    app.use('/api/my-tasks', myTasksRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/my-tasks`;

    const call = (method: string, path: string, input?: unknown, account: typeof owner | null = owner, type = 'application/json') =>
        fetch(base + path, {
            method,
            headers: {
                ...(input !== undefined ? { 'Content-Type': type } : {}),
                ...(account ? { Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, secret)}` } : {}),
            },
            ...(input === undefined ? {} : {
                body: type === 'application/json' ? JSON.stringify(input) : new Uint8Array(input as Buffer),
            }),
        });
    const column = async (name: string) => (await (await call('POST', '/columns', { name })).json() as any).column.id;
    const todo = await column('Do zrobienia');
    const done = await column('Gotowe');
    const makeCard = async (title: string) =>
        (await (await call('POST', '/cards', { title, columnId: todo })).json() as any).card.id;
    const id = await makeCard('Karta');
    const anotherId = await makeCard('Inna karta');
    const cardPath = `/cards/${id}`;
    const contentPath = cardPath + '/content';
    await MyTaskCard.updateOne({ _id: id }, { $unset: { contentVersion: '', content: '' } });
    const initial = await (await call('GET', contentPath)).json() as any;
    assert.deepEqual(initial.card.content, { schemaVersion: 1, blocks: [] });
    assert.equal(initial.card.version, 0);
    assert.equal((await call('GET', contentPath, undefined, other)).status, 404);

    assert.equal((await call('POST', cardPath + '/images', png, null, 'image/png')).status, 401);
    assert.equal((await call('POST', cardPath + '/images', png, other, 'image/png')).status, 404);
    assert.equal((await call('POST', cardPath + '/images', png, owner, 'image/svg+xml')).status, 415);
    assert.equal((await call('POST', cardPath + '/images', Buffer.from('not an image'), owner, 'image/png')).status, 400);
    assert.equal((await call('POST', cardPath + '/images', png.subarray(0, 40), owner, 'image/png')).status, 400);
    assert.equal((await call('POST', cardPath + '/images', Buffer.alloc(5 * 1024 * 1024 + 1), owner, 'image/png')).status, 413);
    assert.equal(await MyTaskImage.countDocuments(), 0);

    const upload = async (path: string) => {
        const response = await call('POST', path + '/images', png, owner, 'image/png');
        assert.equal(response.status, 201);
        return (await response.json() as { assetId: string }).assetId;
    };
    const assetId = await upload(cardPath);
    const foreignAsset = await upload(`/cards/${anotherId}`);
    const imagePath = `${cardPath}/images/${assetId}`;
    assert.ok((await MyTaskImage.findById(assetId))?.expiresAt instanceof Date);
    assert.equal((await call('GET', imagePath, undefined, null)).status, 401);
    assert.equal((await call('GET', imagePath, undefined, other)).status, 404);
    assert.equal((await call('GET', `/cards/${anotherId}/images/${assetId}`)).status, 404);
    const picture = await call('GET', imagePath);
    assert.equal(picture.headers.get('content-type'), 'image/png');
    assert.equal(picture.headers.get('cache-control'), 'no-store');
    assert.equal(picture.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await picture.arrayBuffer()), png);

    const blocks = [
        { id: 'note', type: 'text', text: 'Pierwszy akapit' },
        { id: 'photo', type: 'image', assetId },
        { id: 'list', type: 'list', style: 'ordered', items: ['Punkt pierwszy', 'Punkt drugi'] },
    ];
    const draft = { title: 'Karta z treścią', version: 0, content: { schemaVersion: 1, blocks } };
    const invalid = { ...draft, content: { ...draft.content, blocks: [{ ...blocks[1], assetId: foreignAsset }] } };
    assert.equal((await call('PUT', contentPath, invalid)).status, 400);
    assert.equal((await (await call('GET', contentPath)).json() as any).card.version, 0);
    assert.equal((await call('PUT', contentPath, draft, other)).status, 404);

    const first = await call('PUT', contentPath, draft);
    assert.equal(first.status, 200);
    assert.equal((await first.json() as any).card.version, 1);
    assert.equal((await MyTaskImage.findById(assetId))?.expiresAt, null);
    assert.equal((await call('PUT', contentPath, draft)).status, 409);
    const moved = await call('PUT', cardPath + '/column', { columnId: done });
    assert.equal(moved.status, 200);
    const reordered = { ...draft, title: 'Nowy tytuł', version: 1, content: { schemaVersion: 1, blocks: [blocks[2], blocks[1], blocks[0]] } };
    const saved = await call('PUT', contentPath, reordered);
    assert.equal(saved.status, 200);
    const { card } = await (await call('GET', contentPath)).json() as any;
    assert.deepEqual(card, { ...reordered, planning: emptyPlanning(), id, columnId: done, version: 2 });
    const board = await (await call('GET', '')).json() as any;
    assert.equal(board.board.cards.find((entry: any) => entry.id === id).title, 'Nowy tytuł');

    assert.equal((await call('POST', cardPath + '/archive')).status, 200);
    assert.equal((await call('GET', contentPath)).status, 404);
    assert.equal((await call('GET', imagePath)).status, 404);
    assert.equal((await MyTaskImage.findById(assetId))?.expiresAt, null);
    assert.equal((await call('POST', cardPath + '/restore')).status, 200);
    assert.deepEqual((await (await call('GET', contentPath)).json() as any).card, card);
    assert.deepEqual(Buffer.from(await (await call('GET', imagePath)).arrayBuffer()), png);

    assert.equal((await call('POST', cardPath + '/archive')).status, 200);
    assert.equal((await call('DELETE', `/columns/${done}`)).status, 200);
    assert.equal((await call('POST', cardPath + '/restore', { columnId: todo })).status, 200);
    assert.deepEqual((await (await call('GET', contentPath)).json() as any).card, { ...card, columnId: todo });
    assert.deepEqual(Buffer.from(await (await call('GET', imagePath)).arrayBuffer()), png);
    assert.equal((await call('GET', imagePath, undefined, other)).status, 404);

    const stripped = { ...reordered, version: 2, content: { schemaVersion: 1, blocks: [blocks[0]] } };
    assert.equal((await call('PUT', contentPath, stripped)).status, 200);
    assert.ok((await MyTaskImage.findById(assetId))?.expiresAt instanceof Date);
    await MyTaskImage.updateOne({ _id: assetId }, { expiresAt: new Date(0) });
    assert.equal((await call('GET', imagePath)).status, 404);
    assert.equal((await call('PUT', contentPath, { ...reordered, version: 3 })).status, 400);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statisticsTileIds, defaultStatisticsLayout, normalizeStatisticsLayout, statisticsLayoutSchema } from './statistics-layout.js';

test('layout contract defaults show the catalog; saved missing tiles stay hidden', () => {
    assert.deepEqual(normalizeStatisticsLayout(), defaultStatisticsLayout());
    assert.equal(defaultStatisticsLayout().tiles.length, statisticsTileIds.length);
    assert.ok(defaultStatisticsLayout().tiles.every(tile => tile.visible));
    assert.ok(normalizeStatisticsLayout({ version: 1, tiles: [] }).tiles.every(tile => !tile.visible));
    const partial = { version: 1 as const, tiles: [{ id: 'notion-status' as const, visible: true }, { id: 'focus-report' as const, visible: false }] };
    const normalized = normalizeStatisticsLayout(partial);
    assert.deepEqual(normalized.tiles.slice(0, 2), partial.tiles);
    assert.ok(normalized.tiles.slice(2).every(tile => !tile.visible));
});

test('contract rejects unknown IDs, duplicates, versions, coercion, owners, extra fields and oversized layouts', () => {
    const valid = defaultStatisticsLayout();
    for (const invalid of [
        { ...valid, version: 2 }, { ...valid, owner: 'other' },
        { version: 1, tiles: [{ id: 'unknown', visible: true }] },
        { version: 1, tiles: [{ id: 'focus-report', visible: 'false' }] },
        { version: 1, tiles: [{ id: 'focus-report', visible: true, extra: 1 }] },
        { version: 1, tiles: [{ id: 'focus-report' }] },
        { version: 1, tiles: [valid.tiles[0], valid.tiles[0]] },
        { version: 1, tiles: Array.from({ length: 11 }, () => valid.tiles[0]) },
    ]) assert.equal(statisticsLayoutSchema.safeParse(invalid).success, false);
    assert.equal(statisticsLayoutSchema.safeParse({ version: 1, tiles: [] }).success, true);
    assert.deepEqual(statisticsLayoutSchema.parse(valid), valid);
});

test('the user model keeps missing layouts absent and serializes layouts without subdocument IDs', async () => {
    const { User } = await import('../models/User.js');
    const account = new User({ email: 'layout@example.test', googleSub: 'google-subject' });
    assert.equal(account.toObject().statisticsLayout, undefined);
    const layout = { version: 1 as const, tiles: [{ id: 'focus-report' as const, visible: false }] };
    account.statisticsLayout = layout;
    await account.validate();
    assert.deepEqual(account.toObject().statisticsLayout, layout);
    assert.equal(account.googleSub, 'google-subject');
});

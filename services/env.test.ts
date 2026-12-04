import assert from 'node:assert/strict';
import { test } from 'node:test';

test('environment uses the development default and preserves an explicitly configured mode', async t => {
    const previous = process.env.NODE_ENV;
    t.after(() => {
        if (previous === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previous;
    });
    delete process.env.NODE_ENV;
    let path = '../config/env.ts?test-default-mode';
    assert.equal((await import(path)).NODE_ENV, 'development');
    process.env.NODE_ENV = 'test';
    path = '../config/env.ts?test-configured-mode';
    assert.equal((await import(path)).NODE_ENV, 'test');
});

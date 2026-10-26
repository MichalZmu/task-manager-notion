import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { User } from '../models/User.js';
import { GoogleAttempt } from '../models/GoogleAttempt.js';
import { RequestLimit } from '../models/RequestLimit.js';

process.env.JWT_SECRET ??= 'google-documents-test';
process.env.NOTION_KEY ??= 'unused';
process.env.NOTION_DATABASE_ID ??= 'unused';
const { createGoogleRouter } = await import('./google.routes.js');
const originalSetting = process.env.PUBLIC_DOCUMENTS_ENABLED;
afterEach(() => {
    mock.restoreAll();
    if (originalSetting === undefined) delete process.env.PUBLIC_DOCUMENTS_ENABLED;
    else process.env.PUBLIC_DOCUMENTS_ENABLED = originalSetting;
});

async function complete(acceptTerms?: unknown) {
    const router = createGoogleRouter({ clientId: 'test-client' });
    const layer = (router as any).stack.find((layer: any) => layer.route?.path === '/google/complete');
    const req = { ip: '127.0.0.1', body: { attemptId: 'a'.repeat(24), browserKey: 'b'.repeat(64), ...(acceptTerms === undefined ? {} : { acceptTerms }) } };
    const res = {
        statusCode: 200, body: undefined as any,
        set() { return this; }, cookie() { return this; },
        status(code: number) { this.statusCode = code; return this; },
        json(value: unknown) { this.body = value; return this; },
    };
    await layer.route.stack[0].handle(req, res);
    return res;
}

for (const setting of [undefined, 'false', 'true']) {
    const enabled = setting === 'true';
    test(`Google registration with PUBLIC_DOCUMENTS_ENABLED=${setting ?? 'unset (portfolio default)'}`, async () => {
        if (setting === undefined) delete process.env.PUBLIC_DOCUMENTS_ENABLED;
        else process.env.PUBLIC_DOCUMENTS_ENABLED = setting;
        mock.method(User.collection, 'indexes', async () => [
            { name: 'google_sub_unique', unique: true }, { name: 'email_case_unique', unique: true },
        ] as any);
        mock.method(RequestLimit, 'findOneAndUpdate', async () => ({ count: 1 }) as any);
        const claim = mock.method(GoogleAttempt, 'findOneAndUpdate', async () => ({ email: 'new@example.test', googleSub: 'new' }) as any);
        mock.method(User, 'findOne', async () => null);
        const create = mock.method(User, 'create', async (data: any) => ({ _id: 'account', ...data }) as any);
        for (const value of [undefined, false, 'true']) {
            const result = await complete(value);
            if (enabled || value === 'true') {
                assert.equal(result.statusCode, 400);
            } else {
                assert.equal(result.statusCode, 201);
                assert.equal('termsAcceptedAt' in create.mock.calls.at(-1)!.arguments[0], false);
            }
        }
        if (enabled) {
            assert.equal(claim.mock.callCount(), 0, 'invalid consent must not consume the attempt');
            assert.equal(create.mock.callCount(), 0);
        }
        assert.equal((await complete(true)).statusCode, 201);
        const saved = create.mock.calls.at(-1)!.arguments[0];
        assert.equal(saved.termsAcceptedAt instanceof Date, enabled);
    });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateGooglePayload, verifyGoogleCredential } from './google-identity.js';
const payload = { aud: 'client', iss: 'https://accounts.google.com', exp: Math.floor(Date.now()/1000)+3600,
    iat: Math.floor(Date.now()/1000), sub: 'google-123', email: 'User@example.test', email_verified: true, nonce: 'nonce' };
test('requires audience, issuer, expiry, subject, verified email and nonce', () => {
    assert.deepEqual(validateGooglePayload(payload, 'client', 'nonce'), { sub: 'google-123', email: 'user@example.test' });
    for (const patch of [{ aud: 'other' }, { iss: 'attacker' }, { exp: 1 }, { exp: NaN }, { sub: '' }, { email: '' },
        { email: 'bad' }, { email_verified: false }, { nonce: 'other' }, { nonce: undefined }])
        assert.throws(() => validateGooglePayload({ ...payload, ...patch }, 'client', 'nonce'));
});
test('official verifier rejects a forged token', async () => {
    await assert.rejects(verifyGoogleCredential('forged.payload.signature', 'client', 'nonce'));
});

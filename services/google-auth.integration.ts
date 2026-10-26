// Isolated MongoDB only. Never reads a production connection string.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { User } from '../models/User.js';
import { GoogleAttempt } from '../models/GoogleAttempt.js';
import { RequestLimit } from '../models/RequestLimit.js';
import { prepareGoogleIndexes } from './google-indexes.js';

test('Google login, consent, linking, races, replay and password-only reset on isolated MongoDB', async t => {
    const mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    process.env.JWT_SECRET = 'google-isolated-test'; process.env.NOTION_KEY = 'unused'; process.env.NOTION_DATABASE_ID = 'unused';
    await Promise.all([User.init(), GoogleAttempt.init(), RequestLimit.init()]);
    const { createGoogleRouter } = await import('../routes/google.routes.js');
    const { login, register } = await import('../controllers/auth.controllers.js');
    const { requestReset, applyReset, tokenHash } = await import('./password-reset.js');
    const app = express(); app.use(express.json()); app.post('/login', login); app.post('/register', register);
    app.use('/off', createGoogleRouter({ clientId: '' }));
    app.use(createGoogleRouter({ clientId: 'test-client', publicDocumentsEnabled: true, verify: async (credential, _aud, nonce) => {
        const { validateGooglePayload } = await import('./google-identity.js');
        const [sub, email, bad] = credential.split('|');
        return validateGooglePayload({ aud: 'test-client', iss: 'https://accounts.google.com', exp: Math.floor(Date.now()/1000)+60,
            iat: 1, sub, email, email_verified: true, nonce: bad ? 'wrong' : nonce } as any, 'test-client', nonce);
    } }));
    const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    async function call(path: string, body?: any, token?: string) {
        const response = await fetch(url+path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type':'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        return { status: response.status, data: await response.json() as any };
    }
    const key = 'a'.repeat(64);
    async function begin(token?: string, pass = 'old') {
        const result = await call(token ? '/google/link/attempt' : '/google/attempt', { browserKey: key, ...(token ? { password: pass } : {}) }, token);
        assert.equal(result.status, 200, JSON.stringify(result.data));
        return { attemptId: result.data.attemptId, browserKey: key };
    }
    const verify = (proof: any, credential: string, token?: string) => call(token ? '/google/link/verify' : '/google/verify', { ...proof, credential }, token);
    const complete = (proof: any, token?: string, pass = 'old') => call(token ? '/google/link/complete' : '/google/complete', { ...proof, ...(token ? { password: pass, confirm: true } : { acceptTerms: true }) }, token);
    await t.test('missing configuration does not break password auth', async () => {
        assert.equal((await call('/off/google/attempt', { browserKey: key })).status, 503);
        assert.ok((await new User({ email:'none@example.test' }).validate().catch(e=>e)).errors.password);
        assert.ok((await new User({ email:'blank@example.test', googleSub:' ' }).validate().catch(e=>e)).errors.googleSub);
    });
    const local = await User.create({ email:'Local@example.test', password: await bcrypt.hash('old', 4), habiticaUserId:'preserve', goals:{ dailyTarget:4 } });
    const localLogin = await call('/login', { email:'local@example.test', password:'old' });
    const token = localLogin.data.token; assert.equal(localLogin.status, 200);
    let googleId = '';
    await t.test('new users explicitly consent; one-time browser-bound proof; sub survives changed Google email', async () => {
        const proof = await begin();
        assert.equal((await verify({ ...proof, browserKey:'b'.repeat(64) }, 'new|new@example.test')).status, 400);
        const verified = await verify(proof, 'new|new@example.test');
        assert.equal(verified.data.status, 'consent_required'); assert.equal(await User.countDocuments({ googleSub:'new' }), 0);
        assert.equal((await verify(proof, 'new|new@example.test')).status, 400);
        assert.equal((await call('/google/complete', { ...proof, acceptTerms:false })).status, 400);
        const created = await complete(proof); assert.equal(created.status, 201);
        googleId = created.data.user.id; assert.equal((jwt.verify(created.data.token, process.env.JWT_SECRET!) as any).sessionVersion, 0);
        assert.equal((await User.findById(googleId))?.password, undefined);
        assert.equal((await complete(proof)).status, 400);
        const returning = await verify(await begin(), 'new|changed@example.test');
        assert.equal(returning.data.user.id, googleId); assert.equal(returning.data.user.email, 'new@example.test');
    });
    await t.test('email collision never yields session and invalid nonce/expiry cannot continue', async () => {
        const response = await verify(await begin(), 'collision|local@example.test'); assert.equal(response.status,409); assert.equal(response.data.token,undefined);
        assert.equal((await User.findById(local._id))?.googleSub, undefined);
        assert.equal((await verify(await begin(), 'x|x@example.test|bad')).status,401);
        const expired = await begin(); await GoogleAttempt.updateOne({ _id:expired.attemptId }, { $set:{ expiresAt:new Date(0) } });
        assert.equal((await verify(expired, 'x|x@example.test')).status,400);
    });
    await t.test('Google-only users cannot sign in with password or receive/apply a reset', async () => {
        assert.equal((await call('/login', { email:'new@example.test', password:'anything' })).status,401);
        let sent = 0; await requestReset('new@example.test','https://app.example.test',async()=>{sent++;}); assert.equal(sent,0);
        const reset = 'b'.repeat(64);
        await User.updateOne({ _id:googleId }, { $set:{ resetTokenHash:tokenHash(reset), resetExpiresAt:new Date(Date.now()+60000) } });
        assert.equal(await applyReset(reset, 'newpass'),false);
    });
    await t.test('link needs valid session, password, matching email, explicit confirmation; keeps user ID/data', async () => {
        assert.equal((await call('/google/link/attempt',{ browserKey:key,password:'old' })).status,401);
        assert.equal((await call('/google/link/attempt',{ browserKey:key,password:'wrong' },token)).status,401);
        assert.equal((await verify(await begin(token), 'other|other@example.test',token)).status,409);
        const proof = await begin(token); const confirmation = await verify(proof,'local-sub|local@example.test',token);
        assert.equal(confirmation.data.status,'confirmation_required'); assert.equal((await User.findById(local._id))?.googleSub,undefined);
        assert.equal((await complete(proof,token,'bad')).status,401);
        const good = await begin(token); await verify(good,'local-sub|local@example.test',token);
        assert.equal((await complete(good,token)).status,200); assert.equal((await complete(good,token)).status,400);
        const saved = await User.findById(local._id); assert.equal(saved?.habiticaUserId,'preserve'); assert.equal(saved?.goals?.dailyTarget,4);
        assert.equal((await verify(await begin(),'local-sub|local@example.test')).data.user.id,String(local._id));
        assert.equal((await call('/login',{email:'local@example.test',password:'old'})).data.user.id,String(local._id));
        const repeated = await begin(token); await verify(repeated,'local-sub|local@example.test',token); assert.equal((await complete(repeated,token)).status,200);
        assert.equal((await verify(await begin(token),'replacement|local@example.test',token)).status,409);
    });
    await t.test('changed session/account or password rejects outstanding linking confirmation', async () => {
        const a = await User.create({email:'change@example.test',password:await bcrypt.hash('old',4)});
        const tok = (await call('/login',{email:a.email,password:'old'})).data.token;
        const proof = await begin(tok); await verify(proof,'change|change@example.test',tok);
        assert.equal((await complete(proof,token)).status,400);
        await User.updateOne({_id:a._id},{$set:{password:await bcrypt.hash('changed',4)},$inc:{sessionVersion:1}});
        assert.equal((await complete(proof,tok)).status,401); assert.equal((await User.findById(a._id))?.googleSub,undefined);
    });
    await t.test('parallel registration and unique indexes preserve a single account; rate limiting is controlled', async () => {
        const a = await begin(), b = await begin(); await verify(a,'race|race@example.test'); await verify(b,'race|race@example.test');
        const results = await Promise.all([complete(a),complete(b)]); assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
        assert.equal(await User.countDocuments({googleSub:'race'}),1);
        await assert.rejects(User.create({email:'different@example.test',googleSub:'race'}), (e:any)=>e.code===11000);
        await assert.rejects(User.create({email:'LOCAL@example.test',password:'hash'}), (e:any)=>e.code===11000);
        // Simultaneous Google/local registration with the same case-insensitive email.
        const proof = await begin(); await verify(proof,'both|both@example.test');
        const mixed = await Promise.all([complete(proof),call('/register',{email:'BOTH@example.test',password:'abcdef'})]);
        assert.deepEqual(mixed.map(r=>r.status).sort(),[201,409]);
        assert.equal((await prepareGoogleIndexes(false)).conflicts.email.length,0);
        // Simulate legacy case variants before rollout; audit must stop without merging.
        await User.collection.dropIndex('email_case_unique');
        const duplicate = await User.collection.insertOne({email:'LOCAL@example.test',password:'legacy'});
        const audit = await prepareGoogleIndexes(true);
        assert.equal(audit.applied,false); assert.equal(audit.conflicts.email.length,1);
        assert.ok(audit.conflicts.email[0].ids.length === 2);
        await User.collection.deleteOne({_id:duplicate.insertedId});
        assert.equal((await prepareGoogleIndexes(true)).applied,true);
        await RequestLimit.updateMany({},{$set:{count:100}});
        assert.equal((await call('/google/attempt',{browserKey:key})).status,429);
    });
});

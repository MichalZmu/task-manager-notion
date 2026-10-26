import { Router, Request } from 'express';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { GoogleAttempt } from '../models/GoogleAttempt.js';
import { User } from '../models/User.js';
import { RequestLimit } from '../models/RequestLimit.js';
import { authenticateToken } from '../middleware/auth.js';
import { emailLookup, session } from '../controllers/auth.controllers.js';
import { GoogleAuthError, verifyGoogleCredential } from '../services/google-identity.js';
import { requireEnv } from '../config/env.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const browserKey = z.string().regex(/^[a-f0-9]{64}$/);
const proof = z.object({ attemptId: z.string().regex(/^[a-f0-9]{24}$/), browserKey });
const password = z.string().min(1).max(72);
const failed = () => new GoogleAuthError(400, 'Próba wygasła lub została wykorzystana. Rozpocznij ponownie.');
const collision = () => new GoogleAuthError(409, 'Zaloguj się hasłem, a następnie połącz Google w ustawieniach konta.');

export function createGoogleRouter(options: { clientId?: string; verify?: typeof verifyGoogleCredential; publicDocumentsEnabled?: boolean } = {}) {
    const router = Router();
    const publicDocumentsEnabled = options.publicDocumentsEnabled ?? (process.env.PUBLIC_DOCUMENTS_ENABLED === 'true');
    const clientId = options.clientId ?? process.env.GOOGLE_CLIENT_ID ?? '';
    const verify = options.verify ?? verifyGoogleCredential;
    // Fail closed until both unique indexes are installed. This also protects old databases.
    async function ready() {
        if (!clientId) throw new GoogleAuthError(503, 'Logowanie Google nie jest skonfigurowane. Użyj hasła.');
        const indexes = await User.collection.indexes();
        if (!indexes.some(i => i.name === 'google_sub_unique' && i.unique)
            || !indexes.some(i => i.name === 'email_case_unique' && i.unique))
            throw new GoogleAuthError(503, 'Logowanie Google oczekuje na przygotowanie bazy. Użyj hasła.');
    }
    async function limit(req: Request) {
        const bucket = Math.floor(Date.now() / 900000);
        const key = createHmac('sha256', requireEnv('JWT_SECRET')).update(`google:${bucket}:${req.ip}`).digest('hex');
        try {
            const result = await RequestLimit.findOneAndUpdate({ key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * 900000) } }, { upsert: true, new: true });
            if ((result?.count ?? 0) > 60) throw new GoogleAuthError(429, 'Zbyt wiele prób. Spróbuj za 15 minut.');
        } catch (e: any) {
            if (e?.code === 11000) throw new GoogleAuthError(429, 'Zbyt wiele prób. Spróbuj za 15 minut.');
            throw e;
        }
    }
    const endpoint = (handler: (req: Request, res: any) => Promise<any>) => async (req: Request, res: any) => {
        res.set('Cache-Control', 'no-store');
        try { await ready(); await limit(req); return await handler(req, res); }
        catch (e: any) {
            if (e instanceof GoogleAuthError) return res.status(e.status).json({ error: e.message });
            if (e?.code === 11000) return res.status(409).json({ error: 'Konto lub powiązanie już istnieje. Zaloguj się ponownie; istniejące konto z hasłem połącz w ustawieniach.' });
            return res.status(503).json({ error: 'Nie udało się obsłużyć Google. Spróbuj ponownie lub użyj hasła.' });
        }
    };
    function data<T>(schema: z.ZodType<T>, body: unknown): T {
        const parsed = schema.safeParse(body);
        if (!parsed.success) throw new GoogleAuthError(400, 'Nieprawidłowe dane żądania.');
        return parsed.data;
    }
    async function begin(req: Request, res: any, linking: boolean) {
        const body = data(z.object({ browserKey, ...(linking ? { password } : {}) }).strict(), req.body);
        let user;
        if (linking) {
            user = await User.findById((req as any).user.userId);
            if (!user?.password || !await bcrypt.compare((body as any).password, user.password))
                throw new GoogleAuthError(401, 'Podaj poprawne hasło obecnego konta.');
        }
        const attempt = await GoogleAttempt.create({ browserHash: hash(body.browserKey), nonce: randomBytes(32).toString('hex'),
            purpose: linking ? 'link' : 'login', expiresAt: new Date(Date.now() + 5 * 60000),
            ...(user ? { owner: user._id, sessionVersion: user.sessionVersion ?? 0, passwordDigest: hash(user.password!) } : {}) });
        return res.json({ attemptId: String(attempt._id), nonce: attempt.nonce, expiresAt: attempt.expiresAt });
    }
    async function claim(req: Request, body: z.infer<typeof proof>, purpose: string, stage: string, next: string) {
        const attempt = await GoogleAttempt.findOneAndUpdate({ _id: body.attemptId, browserHash: hash(body.browserKey),
            purpose, stage, expiresAt: { $gt: new Date() },
            ...(purpose === 'link' ? { owner: (req as any).user.userId, sessionVersion: (req as any).user.sessionVersion ?? 0 } : {}),
        }, { $set: { stage: next } }, { new: true });
        if (!attempt) throw failed();
        return attempt;
    }
    async function verifyAttempt(req: Request, res: any, linking: boolean) {
        const body = data(proof.extend({ credential: z.string().min(1).max(16384) }).strict(), req.body);
        const attempt = await claim(req, body, linking ? 'link' : 'login', 'pending', 'verifying');
        const identity = await verify(body.credential, clientId, attempt.nonce);
        if (attempt.expiresAt.getTime() <= Date.now()) throw failed();
        if (linking) {
            const user = await User.findById(attempt.owner);
            if (!user?.password || hash(user.password) !== attempt.passwordDigest || user.email.trim().toLowerCase() !== identity.email
                || (user.googleSub && user.googleSub !== identity.sub))
                throw new GoogleAuthError(409, 'Wybierz Google z adresem obecnego konta. Nie można wymienić powiązania.');
            const occupied = await User.findOne({ googleSub: identity.sub });
            if (occupied && String(occupied._id) !== String(user._id)) throw new GoogleAuthError(409, 'To konto Google jest już połączone z innym kontem.');
        } else {
            const existing = await User.findOne({ googleSub: identity.sub });
            if (existing) {
                await GoogleAttempt.updateOne({ _id: attempt._id }, { $set: { stage: 'used' } });
                return session(res, existing, 200);
            }
            if (await User.findOne(emailLookup(identity.email))) throw collision();
        }
        const stage = linking ? 'link' : 'consent';
        await GoogleAttempt.updateOne({ _id: attempt._id }, { $set: { stage, googleSub: identity.sub, email: identity.email } });
        return res.json({ status: linking ? 'confirmation_required' : 'consent_required', email: identity.email });
    }
    router.post('/google/attempt', endpoint((req, res) => begin(req, res, false)));
    router.post('/google/verify', endpoint((req, res) => verifyAttempt(req, res, false)));
    router.post('/google/complete', endpoint(async (req, res) => {
        const body = data(proof.extend({ acceptTerms: publicDocumentsEnabled ? z.literal(true) : z.boolean().optional() }).strict(), req.body);
        const attempt = await claim(req, body, 'login', 'consent', 'used');
        if (await User.findOne({ googleSub: attempt.googleSub! }) || await User.findOne(emailLookup(attempt.email!))) throw collision();
        const user = await User.create({ email: attempt.email!, googleSub: attempt.googleSub!, googleLinkedAt: new Date(),
            ...(publicDocumentsEnabled && body.acceptTerms ? { termsAcceptedAt: new Date() } : {}) });
        return session(res, user, 201);
    }));
    router.get('/google/status', authenticateToken, endpoint(async (req, res) => {
        const user = await User.findById((req as any).user.userId);
        if (!user) throw new GoogleAuthError(401, 'Zaloguj się ponownie.');
        return res.json({ connected: !!user.googleSub, hasPassword: !!user.password });
    }));
    router.post('/google/link/attempt', authenticateToken, endpoint((req, res) => begin(req, res, true)));
    router.post('/google/link/verify', authenticateToken, endpoint((req, res) => verifyAttempt(req, res, true)));
    router.post('/google/link/complete', authenticateToken, endpoint(async (req, res) => {
        const body = data(proof.extend({ password, confirm: z.literal(true) }).strict(), req.body);
        const attempt = await claim(req, body, 'link', 'link', 'used');
        const user = await User.findById(attempt.owner);
        if (!user?.password || hash(user.password) !== attempt.passwordDigest || !await bcrypt.compare(body.password, user.password))
            throw new GoogleAuthError(401, 'Hasło zostało zmienione lub jest niepoprawne. Rozpocznij ponownie.');
        if (user.email.trim().toLowerCase() !== attempt.email) throw new GoogleAuthError(409, 'Adresy email muszą być zgodne.');
        const result = await User.findOneAndUpdate({ _id: user._id, password: user.password,
            email: user.email,
            $and: [(user.sessionVersion ?? 0) === 0 ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] } : { sessionVersion: user.sessionVersion }],
            $or: [{ googleSub: { $exists: false } }, { googleSub: attempt.googleSub! }],
        }, { $set: { googleSub: attempt.googleSub!, googleLinkedAt: new Date() } }, { new: true });
        if (!result) throw new GoogleAuthError(409, 'Konto zmieniło się. Nie można nadpisać powiązania.');
        return res.json({ connected: true, hasPassword: true });
    }));
    return router;
}

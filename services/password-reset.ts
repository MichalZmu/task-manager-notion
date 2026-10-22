import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
export interface ResetMail { to: string; resetUrl: string; expiresInMinutes: number }
export type ResetSender = (mail: ResetMail) => Promise<void>;
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export async function requestReset(email: string, origin: string, send: ResetSender, now = new Date()) {
    const user = await User.findOne({ email });
    if (!user?.password) return;
    const token = randomBytes(32).toString('hex');
    const hash = tokenHash(token);
    await User.updateOne({ _id: user._id }, { $set: { resetTokenHash: hash, resetExpiresAt: new Date(now.getTime() + 30 * 60000) } });
    const url = new URL('/reset-password', origin);
    url.searchParams.set('token', token);
    try { await send({ to: email, resetUrl: url.toString(), expiresInMinutes: 30 }); }
    catch {
        await User.updateOne({ _id: user._id, resetTokenHash: hash }, { $unset: { resetTokenHash: 1, resetExpiresAt: 1 } });
        // The HTTP response remains identical for existing and nonexistent accounts.
        // Operational monitoring must record only a count, never email/token/body.
        console.error('Password reset delivery failed');
    }
}
export async function applyReset(token: string, password: string, now = new Date()) {
    const hash = await bcrypt.hash(password, 10);
    // Single atomic compare-and-consume also revokes every previous JWT.
    return !!await User.findOneAndUpdate({ password: { $type: 'string', $ne: '' }, resetTokenHash: tokenHash(token), resetExpiresAt: { $gt: now } }, {
        $set: { password: hash }, $unset: { resetTokenHash: 1, resetExpiresAt: 1 }, $inc: { sessionVersion: 1 },
    });
}

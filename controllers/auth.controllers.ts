import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { User } from '../models/User.js';
import { JWT_SECRET, NODE_ENV } from '../config/env.js';

export const emailSchema = z.string().trim().email().max(254);
export const newPasswordSchema = z.string().min(6).max(72);
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(72) });
export const emailLookup = (email: string) => ({ email: { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } });
const registerSchema = loginSchema.extend({ password: newPasswordSchema });

export function session(res: Response, user: any, status: number) {
    const token = jwt.sign({ email: user.email, userId: String(user._id), sessionVersion: user.sessionVersion ?? 0 }, JWT_SECRET, { expiresIn: '1d' });
    res.cookie('token', token, { httpOnly: true, secure: NODE_ENV === 'production', sameSite: 'strict' });
    return res.status(status).json({ token, user: { id: String(user._id), email: user.email, name: user.email } });
}
export const login = async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Podaj poprawny email i hasło.' });
    try {
        const user = await User.findOne({ email: parsed.data.email })
            ?? await User.findOne(emailLookup(parsed.data.email));
        if (!user || !user.password || !await bcrypt.compare(parsed.data.password, user.password))
            return res.status(401).json({ error: 'Nieprawidłowy email lub hasło.' });
        return session(res, user, 200);
    } catch { return res.status(500).json({ error: 'Nie udało się zalogować. Spróbuj ponownie.' }); }
};
export const register = async (req: Request, res: Response) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Podaj poprawny email i hasło (6–72 znaków).' });
    try {
        if (await User.findOne(emailLookup(parsed.data.email))) return res.status(409).json({ error: 'Konto już istnieje.' });
        const user = new User({ email: parsed.data.email.toLowerCase(), password: await bcrypt.hash(parsed.data.password, 10) });
        await user.save();
        return session(res, user, 201);
    } catch (error: any) {
        if (error?.code === 11000) return res.status(409).json({ error: 'Konto już istnieje.' });
        return res.status(500).json({ error: 'Nie udało się utworzyć konta.' });
    }
};

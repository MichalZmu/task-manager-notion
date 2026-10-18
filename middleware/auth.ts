import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { requireEnv } from '../config/env.js';
import { User } from '../models/User.js';

export const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
    const match = req.headers.authorization?.match(/^Bearer ([^ ]+)$/);
    if (!match) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
    let user: jwt.JwtPayload;
    try {
        const payload = jwt.verify(match[1], requireEnv('JWT_SECRET'));
        if (typeof payload === 'string' || typeof payload.userId !== 'string' || !/^[a-f0-9]{24}$/i.test(payload.userId)) throw new Error();
        user = payload;
    } catch { return res.status(401).json({ error: 'Sesja wygasła. Zaloguj się ponownie.' }); }
    try {
        const version = user.sessionVersion ?? 0;
        if (!Number.isInteger(version) || !await User.exists({ _id: user.userId, ...(version === 0
            ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] }
            : { sessionVersion: version }) }))
            return res.status(401).json({ error: 'Sesja wygasła. Zaloguj się ponownie.' });
        (req as any).user = user;
        return next();
    } catch { return res.status(503).json({ error: 'Nie udało się sprawdzić sesji.' }); }
};

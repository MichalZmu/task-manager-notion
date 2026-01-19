import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import {requireEnv} from "../config/env.js";


export const authenticateToken = (req: Request, res: Response, next: NextFunction) => {
    const JWT_SECRET = requireEnv("JWT_SECRET");
    const authHeader = req.headers['authorization'];

    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: "Access denied. No token provided." });
    }

    jwt.verify(token, JWT_SECRET, (err: any, user: any) => {
        if (err) {
            console.log(err);
            return res.status(403).json({ error: "Invalid token" });
        }

        (req as any).user = user;
        next();
    });
};
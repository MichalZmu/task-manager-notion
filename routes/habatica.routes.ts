import { Router } from "express";
import { z } from "zod";
import { getDailyStats } from "../services/state-service.js";
import {AuthenticatedRequest} from "../types/authenticated-request.js";
import {authenticateToken} from "../middleware/auth.js";

export const statsRouter = Router();

const dailyQuerySchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    timezone: z.string().optional(),
    includeTasks: z.enum(["0", "1"]).optional(),
});

statsRouter.get("/daily", authenticateToken, async (req, res) => {
    const parsed = dailyQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: "Bad query", details: parsed.error.flatten() });
    const authReq = req as AuthenticatedRequest;
    console.log('user', authReq.user);
    console.log('parsed', parsed);
    // console.log('req', req);

    const userId = authReq.user?.userId;

    if (!userId) {
        return res.status(401).json({ error: "Unauthorized: Missing user ID" });
    }

    const date = parsed.data.date ?? new Date().toISOString().slice(0, 10);
    const timezone = parsed.data.timezone ?? "Europe/Warsaw";
    const includeTasks = parsed.data.includeTasks === "1";

    try {
        const result = await getDailyStats({ date, timezone, includeTasks, userId });
        res.json(result);
    } catch (e: any) {
        res.status(500).json({ error: "Internal error", message: e?.message ?? String(e) });
    }
});
import { Router } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { aiEndpoint } from '../services/ai-http.js';
import { readAiSettings, writeAiSettings } from '../services/ai-settings.js';

const settingsSchema = z.object({ apiKey: z.string().trim().min(16).max(1024) }).strict();
export const aiSettingsRouter = Router();
aiSettingsRouter.use(authenticateToken);
aiSettingsRouter.get('/', aiEndpoint(owner => readAiSettings(owner)));
aiSettingsRouter.put('/', aiEndpoint(async (owner, req) => {
    const { apiKey } = settingsSchema.parse(req.body);
    await writeAiSettings(owner, apiKey);
    return readAiSettings(owner);
}));
aiSettingsRouter.delete('/', aiEndpoint(async owner => { await writeAiSettings(owner, null); }, 204));

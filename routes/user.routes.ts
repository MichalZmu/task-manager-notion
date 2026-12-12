import { Router } from "express";
import { updateHabiticaSettings, getHabiticaSettings } from "../controllers/user.controller.js";
import { authenticateToken } from "../middleware/auth.js";
import { User } from '../models/User.js';
import { AuthenticatedRequest } from '../types/authenticated-request.js';
import { defaultGoals, defaultPreferences, goalsSchema, preferencesSchema, preferenceUpdates } from '../services/productivity-contract.js';

import { statisticsLayoutSchema, normalizeStatisticsLayout } from '../services/statistics-layout.js';

import { aiSettingsRouter } from './ai-settings.routes.js';

const router = Router();
router.use('/openai', aiSettingsRouter);

router.get("/habitica", authenticateToken, getHabiticaSettings);
router.put("/habitica", authenticateToken, updateHabiticaSettings);

for (const resource of ['goals', 'habitica-preferences'] as const) {
    for (const method of ['get', 'put'] as const) {
        router[method](`/${resource}`, authenticateToken, async (req, res) => {
            const owner = (req as AuthenticatedRequest).user?.userId;
            if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
            try {
                const isGoals = resource === 'goals';
                let user;
                if (method === 'put') {
                    const parsed = isGoals ? goalsSchema.safeParse(req.body) : preferencesSchema.safeParse(req.body);
                    if (!parsed.success) return res.status(400).json({
                        error: isGoals ? 'Podaj poprawne całkowite wartości celów lub puste pola.' : 'Nieprawidłowe ustawienia listy lub Pomodoro.',
                        details: parsed.error.flatten(),
                    });
                    const updates = isGoals ? { goals: parsed.data } : preferenceUpdates(preferencesSchema.parse(parsed.data));
                    user = Object.keys(updates).length
                        ? await User.findByIdAndUpdate(owner, { $set: updates }, { new: true, runValidators: true }).lean()
                        : await User.findById(owner).lean();
                } else user = await User.findById(owner).lean();
                if (!user) return res.status(404).json({ error: 'Nie znaleziono konta.' });
                if (isGoals) return res.json({ message: 'Cele odczytane.', goals: { ...defaultGoals(), ...user.goals } });
                const defaults = defaultPreferences();
                const stored = user.habiticaPreferences;
                return res.json({ message: 'Ustawienia odczytane.', preferences: {
                    pinnedTaskIds: user.dayPriorities
                        ?.filter(pin => pin.source === 'habitica').map(pin => pin.id) ?? stored?.pinnedTaskIds ?? [],
                    todos: { ...defaults.todos, ...stored?.todos },
                    dailys: { ...defaults.dailys, ...stored?.dailys },
                    pomodoro: { ...defaults.pomodoro, ...stored?.pomodoro },
                } });
            } catch {
                return res.status(500).json({ error: 'Nie udało się odczytać lub zapisać ustawień konta.' });
            }
        });
    }
}

for (const method of ['get', 'put'] as const) {
    router[method]('/statistics-layout', authenticateToken, async (req, res) => {
        const owner = (req as AuthenticatedRequest).user?.userId;
        if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
        try {
            let user;
            if (method === 'put') {
                const parsed = statisticsLayoutSchema.safeParse(req.body);
                if (!parsed.success) return res.status(400).json({ error: 'Nieprawidłowy układ statystyk.', details: parsed.error.flatten() });
                user = await User.findByIdAndUpdate(owner, { $set: { statisticsLayout: parsed.data } }, { new: true, runValidators: true }).lean();
            } else user = await User.findById(owner).lean();
            if (!user) return res.status(404).json({ error: 'Nie znaleziono konta.' });
            return res.json({ layout: normalizeStatisticsLayout(user.statisticsLayout) });
        } catch {
            return res.status(500).json({ error: 'Nie udało się odczytać lub zapisać układu statystyk.' });
        }
    });
}

export default router;

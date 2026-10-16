import {Router} from "express";
import {z} from "zod";
import {getDailyStats, getHabiticaTasks} from "../services/state-service.js";
import {AuthenticatedRequest} from "../types/authenticated-request.js";
import {authenticateToken} from "../middleware/auth.js";
import {getStoredTaskEvents, habiticaCompleteTask, habiticaUncompleteTask, habiticaUpdateTaskDifficulty, HabiticaRequestError, saveTaskEvent} from "../services/habitica.js";

export const statsRouter = Router();

const dailyQuerySchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    timezone: z.string().optional(),
    includeTasks: z.enum(["0", "1"]).optional(),
});

statsRouter.get("/daily", authenticateToken, async (req, res) => {
    const parsed = dailyQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({error: "Bad query", details: parsed.error.flatten()});
    const authReq = req as AuthenticatedRequest;
    console.log('user', authReq.user);
    console.log('parsed', parsed);
    // console.log('req', req);

    const userId = authReq.user?.userId;

    if (!userId) {
        return res.status(401).json({error: "Unauthorized: Missing user ID"});
    }

    const date = parsed.data.date ?? new Date().toISOString().slice(0, 10);
    const timezone = parsed.data.timezone ?? "Europe/Warsaw";
    const includeTasks = parsed.data.includeTasks === "1";

    try {
        const result = await getDailyStats({date, timezone, includeTasks, userId});
        res.json(result);
    } catch (e: any) {
        res.status(500).json({error: "Internal error", message: e?.message ?? String(e)});
    }
});

statsRouter.get("/tasks", authenticateToken, async (req, res) => {
    const parsed = tasksQuerySchema.safeParse(req.query);

    if (!parsed.success) {
        return res.status(400).json({
            error: "Bad query",
            details: parsed.error.flatten()
        });
    }

    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user?.userId;

    if (!userId) {
        return res.status(401).json({error: "Unauthorized: Missing user ID"});
    }

    const type = parsed.data.type; // np. 'todos'
    const status = parsed.data.status; // np. 'active'

    try {
        const tasks = await getHabiticaTasks({
            userId,
            type,
            status
        });

        res.json(tasks);
    } catch (e: any) {
        // Logowanie błędu dla debugowania (opcjonalne, ale zalecane)
        console.error("Error fetching tasks:", e);

        res.status(500).json({
            error: "Internal error",
            message: e?.message ?? String(e)
        });
    }
});

statsRouter.post("/tasks/:taskId/complete", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized: Missing user ID" });

    const parsed = z.string().uuid().safeParse(req.params.taskId);
    if (!parsed.success) return res.status(400).json({ error: "Invalid task ID" });

    try {
        const result = await habiticaCompleteTask(userId, parsed.data);
        return res.json(result);
    } catch (error) {
        if (error instanceof HabiticaRequestError) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error("Error completing Habitica task:", error);
        return res.status(502).json({ error: "Nie udało się ukończyć zadania w Habitica." });
    }
});

statsRouter.post("/tasks/:taskId/uncomplete", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized: Missing user ID" });

    const parsed = z.string().uuid().safeParse(req.params.taskId);
    if (!parsed.success) return res.status(400).json({ error: "Invalid task ID" });

    try {
        const result = await habiticaUncompleteTask(userId, parsed.data);
        return res.json(result);
    } catch (error) {
        if (error instanceof HabiticaRequestError) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error("Error uncompleting Habitica task:", error);
        return res.status(502).json({ error: "Nie udało się cofnąć ukończenia zadania w Habitica." });
    }
});

const taskDifficultySchema = z.object({
    priority: z.union([z.literal(0.1), z.literal(1), z.literal(1.5), z.literal(2)]),
}).strict();

statsRouter.put("/tasks/:taskId/difficulty", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized: Missing user ID" });
    const taskId = z.string().uuid().safeParse(req.params.taskId);
    const body = taskDifficultySchema.safeParse(req.body);
    if (!taskId.success || !body.success) {
        return res.status(400).json({ error: "Invalid task ID or difficulty" });
    }
    try {
        return res.json(await habiticaUpdateTaskDifficulty(userId, taskId.data, body.data.priority));
    } catch (error) {
        if (error instanceof HabiticaRequestError) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error("Error updating Habitica task difficulty:", error);
        return res.status(502).json({ error: "Nie udało się zmienić trudności zadania w Habitica." });
    }
});

const tasksQuerySchema = z.object({
    type: z.enum(["habits", "dailys", "todos", "rewards"]).optional(),

    // Opcjonalny status dla Todos (np. 'active', 'completed')
    status: z.enum(["active", "completed"]).optional()
});

const habiticaWebhookSchema = z.object({
    type: z.string(),
    direction: z.string().optional(),
    task: z.object({
        id: z.string(),
        text: z.string(),
        type: z.string(),
        value: z.number().optional()
    }),
    user: z.object({
        _id: z.string() // ID użytkownika w Habitica
    })
});

statsRouter.post("/webhook", async (req, res) => {
    const parsed = habiticaWebhookSchema.safeParse(req.body);

    if (!parsed.success) {
        console.error("Nieprawidłowy payload webhooka", parsed.error);
        return res.status(200).send("OK");
    }

    const { type, direction, task, user } = parsed.data;

    if (user._id !== process.env.HABITICA_USER_ID) {
        return res.status(200).send("Ignored");
    }

    if (type === 'scored') {
        try {
            // Przekazujemy direction, aby serwis wiedział czy dodać czy odjąć punkt w statystykach
            await saveTaskEvent({
                habiticaId: task.id,
                text: task.text,
                type: task.type,
                direction: direction ?? '', // 'up' lub 'down'
                timestamp: new Date()
            });

            console.log(`Przetworzono zadanie [${direction}]: ${task.text}`);
        } catch (e) {
            console.error("Błąd zapisu do bazy danych:", e);
        }
    }

    res.status(200).json({ status: "success" });
});

statsRouter.get("/history", async (req, res) => {
    try {
        const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
        const type = req.query.type as 'daily' | 'todo' | 'habit' | undefined;

        const events = await getStoredTaskEvents({ limit, type });

        res.status(200).json({
            count: events.length,
            data: events
        });
    } catch (error) {
        console.error("Błąd pobierania historii webhooków:", error);
        res.status(500).json({ error: "Nie udało się pobrać historii" });
    }
});

import { taskResumptionRouter } from './task-resumption.routes.js';
import { collectCompletion } from '../services/task-operation.js';
import { progressRouter } from './task-progress.routes.js';
import { historyRouter } from './history.routes.js';
import {Router} from "express";
import {z} from "zod";
import {getDailyStats, getHabiticaTasks} from "../services/state-service.js";
import {AuthenticatedRequest} from "../types/authenticated-request.js";
import {authenticateToken} from "../middleware/auth.js";
import {
    habiticaUpdateTaskDifficulty, HabiticaRequestError,
    habiticaCreateTodo, habiticaGetTodoOptions, HabiticaTodoUnconfirmedError,
} from "../services/habitica.js";
import { habiticaTodoSchema } from "../services/habitica-todo-contract.js";

export const statsRouter = Router();
statsRouter.use(historyRouter);
statsRouter.use('/tasks/:taskId/progress', authenticateToken, progressRouter);
statsRouter.use('/tasks/:taskId/resumption', authenticateToken, taskResumptionRouter);

const dailyQuerySchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    timezone: z.string().optional(),
    includeTasks: z.enum(["0", "1"]).optional(),
});

statsRouter.get("/daily", authenticateToken, async (req, res) => {
    const parsed = dailyQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({error: "Bad query", details: parsed.error.flatten()});
    const authReq = req as AuthenticatedRequest;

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

statsRouter.get("/tasks/todo-options", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Zaloguj się ponownie." });
    try {
        return res.json(await habiticaGetTodoOptions(userId));
    } catch (error) {
        return res.status(error instanceof HabiticaRequestError ? error.status : 502)
            .json({ error: "Nie udało się pobrać opcji To Do. Sprawdź połączenie z Habitica w ustawieniach." });
    }
});

statsRouter.post("/tasks", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Zaloguj się ponownie." });
    const parsed = habiticaTodoSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Sprawdź dane formularza To Do." });
    }
    try {
        return res.status(201).json(await habiticaCreateTodo(userId, parsed.data));
    } catch (error) {
        if (error instanceof HabiticaTodoUnconfirmedError) {
            return res.status(error.status).json({ error: error.message, code: "todo_unconfirmed" });
        }
        if (error instanceof HabiticaRequestError) {
            return res.status(error.status).json({ error: error.message });
        }
        return res.status(502).json({ error: "Nie udało się zapisać To Do. Sprawdź połączenie z Habitica w ustawieniach." });
    }
});

statsRouter.post("/tasks/:taskId/complete", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized: Missing user ID" });

    const parsed = z.string().uuid().safeParse(req.params.taskId);
    if (!parsed.success) return res.status(400).json({ error: "Invalid task ID" });

    try {
        const op = z.object({ operationId: z.string().uuid() }).strict().safeParse(req.body);
        if (!op.success) return res.status(400).json({ error: 'Wymagany identyfikator operacji.' });
        const result = await collectCompletion(userId, parsed.data, true, op.data.operationId);
        return res.json(result);
    } catch (error) {
        if (error instanceof HabiticaRequestError) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error("Habitica completion failed");
        return res.status(502).json({ error: "Nie udało się ukończyć zadania w Habitica." });
    }
});

statsRouter.post("/tasks/:taskId/uncomplete", authenticateToken, async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized: Missing user ID" });

    const parsed = z.string().uuid().safeParse(req.params.taskId);
    if (!parsed.success) return res.status(400).json({ error: "Invalid task ID" });

    try {
        const op = z.object({ operationId: z.string().uuid() }).strict().safeParse(req.body);
        if (!op.success) return res.status(400).json({ error: 'Wymagany identyfikator operacji.' });
        const result = await collectCompletion(userId, parsed.data, false, op.data.operationId);
        return res.json(result);
    } catch (error) {
        if (error instanceof HabiticaRequestError) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error("Habitica undo failed");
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

// Habitica supplies neither a delivery ID nor a signed scoring timestamp.
// Only authenticated app operations are collected; never trust a public payload.
statsRouter.post('/webhook', (_req, res) => res.status(410).json({ error: 'Historia obejmuje wyłącznie operacje z aplikacji. Webhook wyłączony.' }));

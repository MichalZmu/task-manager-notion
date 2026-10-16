import {User} from "../models/User.js";
import TaskEvent, {ITaskEvent, SaveTaskParams} from "../models/TaskEvent.js";
import connectDB from "../utils/db.js";

export interface HabiticaTask {
    id: string;
    text: string;
    completed: boolean;
    type: string;
    tags?: string[];
    isDue?: boolean;

    notes?: string;
    createdAt?: string;
    date?: string;
    value?: number;
    priority?: number;
}

export type HabiticaTaskType = "habits" | "dailys" | "todos" | "rewards";

export interface HabiticaTag {
    id: string;
    name: string;
}

export class HabiticaRequestError extends Error {
    constructor(message: string, public readonly status: number) {
        super(message);
    }
}

const pendingCompletions = new Map<string, {
    completed: boolean;
    request: Promise<{ id: string; completed: boolean }>;
}>();

const HABITICA_BASE = "https://habitica.com/api/v3";

export async function getHabiticaHeaders(userId: string) {
    const user = await User.findById(userId);

    if (!user) {
        throw new Error("User not found in database");
    }

    const habiticaUser = user.habiticaUserId;
    const habiticaKey = user.habiticaApiKey;

    if (!habiticaUser || !habiticaKey) {
        throw new Error("Habitica credentials are not configured for this user");
    }

    return {
        "Content-Type": "application/json",
        "x-api-user": habiticaUser,
        "x-api-key": habiticaKey,
        "x-client": `${habiticaUser}-task-manager-notion`,
    };
}

export async function habiticaGetTasks(userId: string, type?: HabiticaTaskType): Promise<HabiticaTask[]> {
    const url = type ? `${HABITICA_BASE}/tasks/user?type=${type}` : `${HABITICA_BASE}/tasks/user`;

    const r = await fetch(url, {headers: await getHabiticaHeaders(userId)});
    if (!r.ok) {
        const body = await r.text();
        throw new Error(`Habitica tasks failed: ${r.status} ${body}`);
    }
    const json = (await r.json()) as { data: HabiticaTask[] };
    return json.data;
}

async function habiticaRequest<T>(
    headers: Awaited<ReturnType<typeof getHabiticaHeaders>>,
    path: string,
    method = "GET",
    body?: unknown,
): Promise<T> {
    const response = await fetch(`${HABITICA_BASE}${path}`, {
        headers, method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
        const status = [400, 401, 403, 404, 409, 429].includes(response.status) ? response.status : 502;
        throw new HabiticaRequestError("Nie udało się wykonać operacji w Habitica.", status);
    }
    const json = await response.json() as { success: boolean; data: T };
    if (!json.success) {
        throw new HabiticaRequestError("Habitica nie potwierdziła wykonania operacji.", 502);
    }
    return json.data;
}

export async function habiticaGetTags(userId: string): Promise<HabiticaTag[]> {
    return habiticaRequest<HabiticaTag[]>(await getHabiticaHeaders(userId), "/tags");
}

export function habiticaCompleteTask(userId: string, taskId: string) {
    return setTodoCompletion(userId, taskId, true);
}

export function habiticaUncompleteTask(userId: string, taskId: string) {
    return setTodoCompletion(userId, taskId, false);
}

function setTodoCompletion(userId: string, taskId: string, completed: boolean): Promise<{ id: string; completed: boolean }> {
    const key = JSON.stringify([userId, taskId]);
    const pending = pendingCompletions.get(key);
    if (pending) {
        if (pending.completed === completed) return pending.request;
        return pending.request.then(() => setTodoCompletion(userId, taskId, completed));
    }

    const request = updateTodoCompletion(userId, taskId, completed).finally(() => pendingCompletions.delete(key));
    pendingCompletions.set(key, { completed, request });
    return request;
}

async function updateTodoCompletion(userId: string, taskId: string, completed: boolean): Promise<{ id: string; completed: boolean }> {
    const headers = await getHabiticaHeaders(userId);
    const path = `/tasks/${encodeURIComponent(taskId)}`;
    const task = await habiticaRequest<HabiticaTask>(headers, path);
    if (task.type !== "todo") {
        throw new HabiticaRequestError("Ten widok pozwala zmieniać ukończenie tylko zadań To Do.", 400);
    }
    // Ponowienie po utracie odpowiedzi nie powinno ponownie naliczać ani odejmować nagrody.
    if (task.completed !== completed) {
        const direction = completed ? "up" : "down";
        const result = await habiticaRequest<{ requiresApproval?: boolean }>(headers, `${path}/score/${direction}`, "POST");
        if (result.requiresApproval) {
            throw new HabiticaRequestError("Zadanie oczekuje na zatwierdzenie w Habitica.", 409);
        }
    }
    return { id: task.id, completed };
}

export async function habiticaUpdateTaskDifficulty(userId: string, taskId: string, priority: number): Promise<{ id: string; priority: number }> {
    if (![0.1, 1, 1.5, 2].includes(priority)) {
        throw new HabiticaRequestError("Nieprawidłowa trudność zadania.", 400);
    }
    const headers = await getHabiticaHeaders(userId);
    const path = `/tasks/${encodeURIComponent(taskId)}`;
    const task = await habiticaRequest<HabiticaTask>(headers, path);
    if (task.type !== "todo") {
        throw new HabiticaRequestError("Ten widok pozwala zmieniać trudność tylko zadań To Do.", 400);
    }
    if (task.priority === priority) return { id: task.id, priority };
    const updated = await habiticaRequest<HabiticaTask>(headers, path, "PUT", { priority });
    if (updated.priority !== priority) {
        throw new HabiticaRequestError("Habitica nie potwierdziła zmiany trudności zadania.", 409);
    }
    return { id: updated.id, priority: updated.priority };
}

export const saveTaskEvent = async (data: SaveTaskParams): Promise<ITaskEvent> => {
    await connectDB();

    const event = new TaskEvent({
        habiticaId: data.habiticaId,
        text: data.text,
        type: data.type,
        direction: data.direction,
        value: data.value || 0
    });

    return await event.save();
};

interface GetHistoryOptions {
    limit?: number;
    type?: 'daily' | 'todo' | 'habit';
}

export async function getStoredTaskEvents(options: GetHistoryOptions = {}): Promise<ITaskEvent[]> {
    const limit = options.limit || 50;
    const query: any = {};

    if (options.type) {
        query.type = options.type;
    }

    const events = await TaskEvent.find(query)
        .sort({ createdAt: -1 }) // Sortujemy malejąco (najnowsze na górze)
        .limit(limit)
        .lean(); // .lean() zwraca czyste obiekty JS zamiast ciężkich instancji Mongoose (szybciej)

    // Rzutowanie na any/ITaskEvent[] jest bezpieczne po lean(),
    // choć lean zmienia typ _id na object/string zależnie od konfigu.
    return events as unknown as ITaskEvent[];
}

import {User} from "../models/User.js";
import TaskEvent, {SaveTaskParams} from "../models/TaskEvent.js";
import type { HabiticaTodoInput } from "./habitica-todo-contract.js";


export interface HabiticaTask {
    id: string;
    text: string;
    completed: boolean;
    type: string;
    tags?: string[];
    isDue?: boolean;
    userId?: string;
    group?: {
        id?: string;
        taskId?: string;
        assignedUsers?: string[];
        assignedUsersDetail?: Record<string, unknown>;
        approval?: { required?: boolean; requested?: boolean };
    };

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

export class HabiticaTodoUnconfirmedError extends HabiticaRequestError {
    constructor() {
        super("Habitica nie potwierdziła zapisu. Sprawdź listę To Do przed ponowieniem.", 502);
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
        headers, method, signal: AbortSignal.timeout(10000), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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

type HabiticaHeaders = Awaited<ReturnType<typeof getHabiticaHeaders>>;

async function todoPreferences(headers: HabiticaHeaders) {
    const { preferences } = await habiticaRequest<{
        preferences?: { automaticAllocation?: boolean; allocationMode?: string; developerMode?: boolean };
    }>(headers, "/user?userFields=preferences.automaticAllocation,preferences.allocationMode,preferences.developerMode");
    return {
        canSetAttribute: preferences?.automaticAllocation === true && preferences.allocationMode === "taskbased",
        canSetAlias: preferences?.developerMode === true,
    };
}

export async function habiticaGetTodoOptions(userId: string) {
    const headers = await getHabiticaHeaders(userId);
    const [tags, preferences] = await Promise.all([
        habiticaRequest<HabiticaTag[]>(headers, "/tags"),
        todoPreferences(headers),
    ]);
    return { tags: tags.map(({ id, name }) => ({ id, name })), ...preferences };
}

export async function habiticaCreateTodo(userId: string, input: HabiticaTodoInput) {
    const headers = await getHabiticaHeaders(userId);
    if (input.tags?.length) {
        const tags = await habiticaRequest<HabiticaTag[]>(headers, "/tags");
        const ids = new Set(tags.map(tag => tag.id));
        if (input.tags.some(id => !ids.has(id))) {
            throw new HabiticaRequestError("Co najmniej jeden wybrany tag jest już niedostępny.", 400);
        }
    }
    if (input.attribute || input.alias) {
        const preferences = await todoPreferences(headers);
        if ((input.attribute && !preferences.canSetAttribute) || (input.alias && !preferences.canSetAlias)) {
            throw new HabiticaRequestError("Ustawienia konta Habitica zmieniły się. Odśwież opcje formularza.", 400);
        }
    }

    let task: HabiticaTask;
    try {
        task = await habiticaRequest<HabiticaTask>(headers, "/tasks/user", "POST", { ...input, type: "todo" });
    } catch (error) {
        if (error instanceof HabiticaRequestError && error.status < 500) {
            if (error.status === 400 && input.alias) {
                throw new HabiticaRequestError("Habitica odrzuciła dane zadania. Sprawdź między innymi, czy alias jest wolny.", 400);
            }
            throw error;
        }
        throw new HabiticaTodoUnconfirmedError();
    }
    if (!task?.id || task.type !== "todo" || task.completed !== false ||
        (task.userId && task.userId !== headers["x-api-user"])) {
        throw new HabiticaTodoUnconfirmedError();
    }
    return { id: task.id };
}

export type HabiticaContextReason = 'upstream-not-found' | 'upstream-forbidden' | 'wrong-owner' | 'wrong-type' | 'integration' | 'invalid-upstream';
export class HabiticaContextError extends HabiticaRequestError {
    constructor(message: string, status: number, public readonly reason: HabiticaContextReason,
        public readonly upstreamStatus: number | null, public readonly habiticaUserId: string | null) { super(message, status); }
}

async function ownedTodo(owner: string, taskId: string) {
    let headers: Awaited<ReturnType<typeof getHabiticaHeaders>>;
    try { headers = await getHabiticaHeaders(owner); }
    catch { throw new HabiticaContextError('Sprawdź połączenie z Habitica w ustawieniach.', 502, 'integration', null, null); }
    const habiticaUserId = headers['x-api-user'];
    let task: HabiticaTask;
    try { task = await habiticaRequest<HabiticaTask>(headers, `/tasks/${encodeURIComponent(taskId)}`); }
    catch (error) {
        if (error instanceof HabiticaRequestError && [403, 404].includes(error.status)) {
            throw new HabiticaContextError('To zadanie nie jest już dostępne w Habitica.', 404,
                error.status === 404 ? 'upstream-not-found' : 'upstream-forbidden', error.status, habiticaUserId);
        }
        throw new HabiticaContextError('Nie udało się sprawdzić zadania w Habitica. Spróbuj ponownie.',
            error instanceof HabiticaRequestError && error.status === 429 ? 429 : 502, 'integration',
            error instanceof HabiticaRequestError ? error.status : null, habiticaUserId);
    }
    if (!task || task.id !== taskId || typeof task.text !== 'string' || typeof task.completed !== 'boolean') {
        throw new HabiticaContextError('Habitica nie potwierdziła danych zadania. Spróbuj ponownie.', 502, 'invalid-upstream', null, habiticaUserId);
    }
    if (task.type !== 'todo') throw new HabiticaContextError('To zadanie nie jest własnym To Do w Habitice.', 404, 'wrong-type', null, habiticaUserId);
    if (task.userId && task.userId !== habiticaUserId) throw new HabiticaContextError('To zadanie nie jest własnym To Do w Habitice.', 404, 'wrong-owner', null, habiticaUserId);
    return { task, habiticaUserId };
}

// Keep the journal's existing shape and ignore notes, as before.
export async function getOwnedHabiticaTodo(owner: string, taskId: string) {
    const { task, habiticaUserId } = await ownedTodo(owner, taskId);
    return { habiticaUserId, task: { id: task.id, name: task.text, completed: task.completed } };
}

export async function getOwnedHabiticaTodoContext(owner: string, taskId: string) {
    const { task, habiticaUserId } = await ownedTodo(owner, taskId);
    if (task.notes !== undefined && typeof task.notes !== 'string') {
        throw new HabiticaContextError('Habitica nie potwierdziła opisu zadania.', 502, 'invalid-upstream', null, habiticaUserId);
    }
    return { habiticaUserId, task: { id: task.id, name: task.text, completed: task.completed, notes: task.notes ?? '' } };
}

export async function getFocusTask(userId: string, taskId: string, type: 'todo' | 'daily') {
    const headers = await getHabiticaHeaders(userId);
    const task = await habiticaRequest<HabiticaTask>(headers, `/tasks/${encodeURIComponent(taskId)}`);
    if (task.id !== taskId || task.type !== type || task.completed ||
        (task.userId && task.userId !== headers['x-api-user'])) {
        throw new HabiticaRequestError('Zadanie jest niedostępne lub już wykonane. Odśwież listę.', 409);
    }
    if (type === 'daily' && (task.isDue !== true || isUnsupportedGroupDaily(task))) {
        throw new HabiticaRequestError('Skupienie jest dostępne tylko dla własnego Daily potwierdzonego na dziś.', 409);
    }
    return task;
}

export function habiticaCompleteTask(userId: string, taskId: string) {
    return setTaskCompletion(userId, taskId, true);
}

export function habiticaUncompleteTask(userId: string, taskId: string) {
    return setTaskCompletion(userId, taskId, false);
}

export function isUnsupportedGroupDaily(task: HabiticaTask): boolean {
    const group = task.group;
    return task.type === "daily" && !!(group?.id || group?.taskId || group?.assignedUsers?.length ||
        Object.keys(group?.assignedUsersDetail ?? {}).length || group?.approval?.required || group?.approval?.requested);
}

function setTaskCompletion(userId: string, taskId: string, completed: boolean): Promise<{ id: string; completed: boolean }> {
    const key = JSON.stringify([userId, taskId]);
    const pending = pendingCompletions.get(key);
    if (pending) {
        if (pending.completed === completed) return pending.request;
        const next = () => setTaskCompletion(userId, taskId, completed);
        return pending.request.then(next, next);
    }

    const request = updateTaskCompletion(userId, taskId, completed).finally(() => pendingCompletions.delete(key));
    pendingCompletions.set(key, { completed, request });
    return request;
}

function assertCompletionAllowed(task: HabiticaTask, taskId: string, habiticaUserId: string) {
    if (task.id !== taskId || typeof task.completed !== "boolean") {
        throw new HabiticaRequestError("Habitica nie potwierdziła stanu zadania.", 502);
    }
    if (task.type !== "todo" && task.type !== "daily") {
        throw new HabiticaRequestError("Można zmieniać ukończenie tylko zadań To Do i Daily.", 400);
    }
    if (task.type === "daily") {
        if (isUnsupportedGroupDaily(task)) {
            throw new HabiticaRequestError("Zadanie grupowe Daily obsłuż bezpośrednio w Habitica.", 409);
        }
        if (task.userId && task.userId !== habiticaUserId) {
            throw new HabiticaRequestError("To zadanie Daily należy do innego użytkownika.", 403);
        }
        if (task.isDue !== true) {
            throw new HabiticaRequestError("Habitica nie potwierdziła, że to Daily przypada na bieżący dzień.", 409);
        }
    }
}

interface ConfirmedChange { task: HabiticaTask; habiticaUserId: string; timestamp: Date }
export async function habiticaApplyCompletion(userId: string, taskId: string, completed: boolean) {
    let change: ConfirmedChange | null = null;
    const result = await updateTaskCompletion(userId, taskId, completed, value => { change = value; });
    return { result, change: change as ConfirmedChange | null };
}
async function updateTaskCompletion(userId: string, taskId: string, completed: boolean, onChange?: (value: ConfirmedChange) => void): Promise<{ id: string; completed: boolean }> {
    const headers = await getHabiticaHeaders(userId);
    const path = `/tasks/${encodeURIComponent(taskId)}`;
    const task = await habiticaRequest<HabiticaTask>(headers, path);
    assertCompletionAllowed(task, taskId, headers["x-api-user"]);
    // Ponowienie po utracie odpowiedzi nie powinno ponownie naliczać ani odejmować nagrody.
    if (task.completed !== completed) {
        const direction = completed ? "up" : "down";
        const result = await habiticaRequest<{ requiresApproval?: boolean }>(headers, `${path}/score/${direction}`, "POST");
        if (result.requiresApproval) {
            throw new HabiticaRequestError("Zadanie oczekuje na zatwierdzenie w Habitica.", 409);
        }
        const confirmed = await habiticaRequest<HabiticaTask>(headers, path);
        assertCompletionAllowed(confirmed, taskId, headers["x-api-user"]);
        if (confirmed.type !== task.type || confirmed.completed !== completed) {
            throw new HabiticaRequestError("Habitica nie potwierdziła zmiany ukończenia. Odśwież listę lub spróbuj ponownie.", 409);
        }
        onChange?.({ task: confirmed, habiticaUserId: headers['x-api-user'], timestamp: new Date() });
        return { id: confirmed.id, completed: confirmed.completed };
    }
    return { id: task.id, completed: task.completed };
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

export const saveTaskEvent = async (data: SaveTaskParams) => {
    return TaskEvent.findOneAndUpdate({ owner: data.owner, operationId: data.operationId }, {
        $setOnInsert: { ...data, createdAt: data.timestamp, source: 'app' },
    }, { upsert: true, new: true, runValidators: true });
};

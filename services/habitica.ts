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
    date?: string;
    value?: number;
    priority?: number;
}

export type HabiticaTaskType = "habits" | "dailys" | "todos" | "rewards";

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
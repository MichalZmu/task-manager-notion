type HabiticaTask = {
    id: string;
    type: "daily" | "todo" | "habit" | "reward";
    text: string;
    completed?: boolean;
    isDue?: boolean;
    tags?: string[];
};

const HABITICA_BASE = "https://habitica.com/api/v3";

function habiticaHeaders() {
    const user = process.env.HABITICA_USER_ID;
    const key = process.env.HABITICA_API_KEY;
    console.log('user: ', user);
    console.log('key: ', key);
    if (!user || !key) throw new Error("Missing HABITICA_USER_ID / HABITICA_API_KEY in env");

    return {
        "Content-Type": "application/json",
        "x-api-user": user,
        "x-api-key": key,
        "x-client": `${user}-task-manager-notion`,
    };
}

export async function habiticaGetUserProfile() {
    const r = await fetch(`${HABITICA_BASE}/user`, {headers: habiticaHeaders()});
    if (!r.ok) throw new Error(`Habitica /user failed: ${r.status}`);
    return r.json();
}

export async function habiticaGetTasks(type?: "dailys" | "todos"): Promise<HabiticaTask[]> {
    const url = type ? `${HABITICA_BASE}/tasks/user?type=${type}` : `${HABITICA_BASE}/tasks/user`;
    const r = await fetch(url, {headers: habiticaHeaders()});
    if (!r.ok) {
        const body = await r.text();
        throw new Error(`Habitica tasks failed: ${r.status} ${body}`);
    }
    const json = await r.json();
    return json.data as HabiticaTask[];
}

import {User} from "../models/User.js";

type HabiticaTask = {
    id: string;
    type: "daily" | "todo" | "habit" | "reward";
    text: string;
    completed?: boolean;
    isDue?: boolean;
    tags?: string[];
};

const HABITICA_BASE = "https://habitica.com/api/v3";

export async function getHabiticaHeaders(userId: string) {
    const user = await User.findById(userId);

    if (!user) {
        throw new Error("User not found in database");
    }

    const habiticaUser = user.habiticaUserId;
    const habiticaKey = user.habiticaApiKey;

    console.log('Habitica User:', habiticaUser);
    // console.log('Habitica Key:', habiticaKey); // Lepiej nie logować klucza API w produkcji

    // 3. Walidacja - czy użytkownik uzupełnił dane w ustawieniach?
    if (!habiticaUser || !habiticaKey) {
        throw new Error("Habitica credentials are not configured for this user");
    }

    // 4. Zwracamy nagłówki
    return {
        "Content-Type": "application/json",
        "x-api-user": habiticaUser,
        "x-api-key": habiticaKey,
        "x-client": `${habiticaUser}-task-manager-notion`,
    };
}

// export async function habiticaGetUserProfile() {
//     const r = await fetch(`${HABITICA_BASE}/user`, {headers: getHabiticaHeaders()});
//     if (!r.ok) throw new Error(`Habitica /user failed: ${r.status}`);
//     return r.json();
// }

export async function habiticaGetTasks(userId: string, type?: "dailys" | "todos"): Promise<HabiticaTask[]> {
    const url = type ? `${HABITICA_BASE}/tasks/user?type=${type}` : `${HABITICA_BASE}/tasks/user`;
    const r = await fetch(url, {headers: await getHabiticaHeaders(userId)});
    if (!r.ok) {
        const body = await r.text();
        throw new Error(`Habitica tasks failed: ${r.status} ${body}`);
    }
    const json = await r.json();
    return json.data as HabiticaTask[];
}

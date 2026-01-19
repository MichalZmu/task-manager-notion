// src/services/notion.service.ts
import { Client } from "@notionhq/client";
import { NOTION_KEY, NOTION_DATABASE_ID } from "../config/env.js";

const notion = new Client({ auth: NOTION_KEY });

type SortField = { property: string; direction: "ascending" | "descending" };

// Funkcje pomocnicze (nie eksportujemy ich, bo są używane tylko wewnątrz serwisu)
function parseCsvQuery(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.flatMap((v) => parseCsvQuery(v));
    }
    if (typeof value === "string") {
        const decoded = decodeURIComponent(value);
        return decoded.split(",").map((s) => s.trim()).filter(Boolean);
    }
    return [];
}

function parseSortQuery(value: unknown): SortField[] {
    if (typeof value !== "string" || !value.trim()) return [];
    return value.split(",").map((sortParam) => {
        const [property, dir] = sortParam.split(":");
        return { property, direction: dir === "desc" ? "descending" : "ascending" };
    });
}

// Główna funkcja pobierająca dane
async function queryDatabase(priorities: string[], statuses: string[], sortFields: SortField[] = []) {
    const priorityFilters = priorities.map((priority) => ({
        property: "Priority",
        select: { equals: priority },
    }));

    const statusFilters = statuses.map((status) => ({
        property: "Status",
        status: { equals: status },
    }));

    const sorts = sortFields.map(({ property, direction }) => ({
        property,
        direction,
    }));

    const queryOptions: any = {
        database_id: NOTION_DATABASE_ID,
        filter: {
            and: [
                { or: priorityFilters.length ? priorityFilters : [{ property: "Priority", select: { is_not_empty: true } }] },
                { or: statusFilters.length ? statusFilters : [{ property: "Status", status: { is_not_empty: true } }] },
            ],
        },
    };

    if (sorts.length > 0) {
        queryOptions.sorts = sorts;
    }

    return notion.databases.query(queryOptions);
}

// Eksportujemy serwis z metodami, które formatują input z requestu
export const notionService = {
    getTasks: async (query: any) => {
        const priorities = parseCsvQuery(query.priorities);
        const statuses = parseCsvQuery(query.statuses);
        const sortFields = parseSortQuery(query.sort);

        return queryDatabase(priorities, statuses, sortFields);
    },

    // Wersja dla statystyk (ignoruje sortowanie)
    getTasksForStats: async (query: any) => {
        const priorities = parseCsvQuery(query.priorities);
        const statuses = parseCsvQuery(query.statuses);

        return queryDatabase(priorities, statuses, []);
    }
};
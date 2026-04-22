// src/services/notion.service.ts
import { Client } from "@notionhq/client";
import { NOTION_KEY, NOTION_DATABASE_ID } from "../config/env.js";

const notion = new Client({ auth: NOTION_KEY });

type SortField = { property: string; direction: "ascending" | "descending" };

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

type SelectFilter = { property: string; select: { equals: string } };
type StatusFilter = { property: string; status: { equals: string } };
type OrCondition = { or: (SelectFilter | StatusFilter)[] };

interface NotionQueryOptions {
    database_id: string;
    filter?: {
        and: OrCondition[];
    };
    sorts?: SortField[];
}

async function queryDatabase(priorities: string[], statuses: string[], sortFields: SortField[] = []) {
    const andConditions: OrCondition[] = [];

    if (priorities && priorities.length > 0) {
        andConditions.push({
            or: priorities.map((priority): SelectFilter => ({
                property: "Priority",
                select: { equals: priority },
            }))
        });
    }

    if (statuses && statuses.length > 0) {
        andConditions.push({
            or: statuses.map((status): StatusFilter => ({
                property: "Status",
                status: { equals: status },
            }))
        });
    }

    const queryOptions: NotionQueryOptions = {
        database_id: NOTION_DATABASE_ID,
    };

    if (andConditions.length > 0) {
        queryOptions.filter = {
            and: andConditions
        };
    }

    if (sortFields && sortFields.length > 0) {
        queryOptions.sorts = sortFields.map(({ property, direction }) => ({
            property,
            direction,
        }));
    }
    return notion.databases.query(queryOptions as any);
}

export const notionService = {
    getTasks: async (query: any) => {
        const priorities = parseCsvQuery(query.priorities);
        const statuses = parseCsvQuery(query.statuses);
        const sortFields = parseSortQuery(query.sort);

        return queryDatabase(priorities, statuses, sortFields);
    },

    getTasksForStats: async (query: any) => {
        const priorities = parseCsvQuery(query.priorities);
        const statuses = parseCsvQuery(query.statuses);

        return queryDatabase(priorities, statuses, []);
    }
};
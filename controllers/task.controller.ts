// src/controllers/task.controller.ts
import { Request, Response } from "express";
import { notionService } from "../services/notion.service.js";

export const getTasks = async (req: Request, res: Response) => {
    try {
        const tasks = await notionService.getTasks(req.query);
        return res.json(tasks);
    } catch (error) {
        console.error("Error fetching tasks:", error);
        return res.status(500).json({ error: "Failed to fetch tasks" });
    }
};

export const getTaskStats = async (req: Request, res: Response) => {
    try {
        const from = typeof req.query.from === "string" ? req.query.from : undefined;
        const to = typeof req.query.to === "string" ? req.query.to : undefined;
        const range = typeof req.query.range === "string" ? req.query.range : undefined;

        let startDate: Date;
        let endDate: Date;
        const now = new Date();

        if (range) {
            switch (range) {
                case "last_7_days":
                    startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
                    endDate = now;
                    break;
                case "last_30_days":
                    startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
                    endDate = now;
                    break;
                case "this_month":
                    startDate = new Date(now.getFullYear(), now.getMonth(), 1);
                    endDate = now;
                    break;
                default:
                    return res.status(400).json({ error: "Invalid range value" });
            }
        } else {
            startDate = from ? new Date(from) : new Date("1970-01-01");
            endDate = to ? new Date(to) : new Date();
        }

        // Pobieramy dane z serwisu
        const tasks = await notionService.getTasksForStats(req.query);

        const results = (tasks as any).results as any[] | undefined;
        const list = Array.isArray(results) ? results : [];

        const filtered = list.filter((t) => {
            const updated = new Date(t.last_edited_time);
            return updated >= startDate && updated <= endDate;
        });

        const closed = filtered.filter((t) => t?.properties?.Status?.status?.name === "Done").length;
        const updated = filtered.filter((t) => t?.properties?.Status?.status?.name === "In progress").length;

        return res.json({
            period: { from: startDate, to: endDate },
            stats: { closed, updated },
            total: filtered.length,
        });
    } catch (error) {
        console.error("Error generating stats:", error);
        return res.status(500).json({ error: "Failed to generate stats" });
    }
};
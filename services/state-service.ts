import { habiticaGetTasks } from "./habitica.js";

export async function getDailyStats(opts: { date: string; timezone: string; includeTasks: boolean, userId: string }) {
    const [dailies, todos] = await Promise.all([
        habiticaGetTasks(opts.userId, "dailys"),
        habiticaGetTasks(opts.userId, "todos"),
    ]);

    const dueDailies = dailies.filter(t => t.isDue !== false); // uproszczenie: “na dziś”
    const dailyDone = dueDailies.filter(t => t.completed === true).length;
    const dailyTotal = dueDailies.length;

    const todoDone = todos.filter(t => t.completed === true).length;
    const todoTotal = todos.length;

    const result: any = {
        date: opts.date,
        timezone: opts.timezone,
        daily: { done: dailyDone, remaining: dailyTotal - dailyDone, total: dailyTotal },
        todos: { done: todoDone, remaining: todoTotal - todoDone, total: todoTotal },
    };

    if (opts.includeTasks) {
        result.tasks = {
            daily: dueDailies.map(t => ({ id: t.id, text: t.text, completed: !!t.completed, tags: t.tags ?? [] })),
            todos: todos.map(t => ({ id: t.id, text: t.text, completed: !!t.completed, tags: t.tags ?? [] })),
        };
    }

    return result;
}

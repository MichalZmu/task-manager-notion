import {habiticaGetTags, habiticaGetTasks, HabiticaTaskType, isUnsupportedGroupDaily} from "./habitica.js";

interface GetTasksOptions {
    userId: string;
    type?: HabiticaTaskType;
    status?: "active" | "completed";
}

export async function getDailyStats(opts: { date: string; timezone: string; includeTasks: boolean, userId: string }) {
    const [dailies, todos] = await Promise.all([
        habiticaGetTasks(opts.userId, "dailys"),
        habiticaGetTasks(opts.userId, "todos"),
    ]);

    const dueDailies = dailies.filter(t => t.isDue === true);
    const dailyDone = dueDailies.filter(t => t.completed).length;
    const dailyTotal = dueDailies.length;

    const todoDone = todos.filter(t => t.completed).length;
    const todoTotal = todos.length;

    const result: any = {
        date: opts.date,
        timezone: opts.timezone,
        daily: { done: dailyDone, remaining: dailyTotal - dailyDone, total: dailyTotal },
        todos: { done: todoDone, remaining: todoTotal - todoDone, total: todoTotal },
    };

    if (opts.includeTasks) {
        result.tasks = {
            daily: dueDailies.map(t => ({ id: t.id, text: t.text, completed: t.completed, tags: t.tags ?? [] })),
            todos: todos.map(t => ({ id: t.id, text: t.text, completed: t.completed, tags: t.tags ?? [] })),
        };
    }

    return result;
}

export async function getHabiticaTasks(opts: GetTasksOptions) {
    const tasks = await habiticaGetTasks(opts.userId, opts.type);
    const tags = tasks.some(task => task.tags?.length) ? await habiticaGetTags(opts.userId) : [];
    const tagNames = new Map(tags.map(tag => [tag.id, tag.name]));

    let filteredTasks = tasks;

    if (opts.status) {
        if (opts.status === "completed") {
            filteredTasks = tasks.filter(t => t.completed);
        } else if (opts.status === "active") {
            filteredTasks = tasks.filter(t => !t.completed);
        }
    }

    return filteredTasks.map(t => ({
        id: t.id,
        type: t.type,
        text: t.text,
        notes: t.notes || "",
        completed: t.completed,
        tags: t.tags ?? [],
        tagNames: (t.tags ?? []).map(id => tagNames.get(id)).filter((name): name is string => !!name),
        tagLabels: (t.tags ?? []).filter(id => tagNames.has(id)).map(id => ({ id, name: tagNames.get(id)! })),
        isDue: t.isDue,
        unsupportedGroupTask: isUnsupportedGroupDaily(t),
        createdAt: t.createdAt,
        date: t.date,
        value: t.value,
        priority: t.priority,
    }));
}

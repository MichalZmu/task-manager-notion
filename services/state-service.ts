import {habiticaGetTasks, habiticaScoreTask, HabiticaTaskType} from "./habitica.js";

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

    const dueDailies = dailies.filter(t => t.isDue !== false); // uproszczenie: “na dziś”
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
        isDue: t.isDue,
        createdAt: t.createdAt,
        date: t.date,
        value: t.value
    }));
}

export async function completeHabiticaTodo(opts: { userId: string; taskId: string }) {
    const todos = await habiticaGetTasks(opts.userId, "todos");
    const todo = todos.find(t => t.id === opts.taskId);

    if (!todo) {
        const error = new Error("Habitica todo task not found");
        (error as any).statusCode = 404;
        throw error;
    }

    if (todo.completed) {
        return {
            task: {
                id: todo.id,
                type: todo.type,
                text: todo.text,
                notes: todo.notes || "",
                completed: todo.completed,
                tags: todo.tags ?? [],
                isDue: todo.isDue,
                createdAt: todo.createdAt,
                date: todo.date,
                value: todo.value
            },
            alreadyCompleted: true
        };
    }

    const completedTodo = await habiticaScoreTask(opts.userId, opts.taskId, "up");

    return {
        task: {
            id: completedTodo.id,
            type: completedTodo.type,
            text: completedTodo.text,
            notes: completedTodo.notes || "",
            completed: completedTodo.completed,
            tags: completedTodo.tags ?? [],
            isDue: completedTodo.isDue,
            createdAt: completedTodo.createdAt,
            date: completedTodo.date,
            value: completedTodo.value
        },
        alreadyCompleted: false
    };
}

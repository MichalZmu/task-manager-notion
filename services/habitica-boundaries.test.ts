import assert from "node:assert/strict";
import { test } from "node:test";
import { User } from "../models/User.js";
import {
  habiticaCreateTodo,
  habiticaCompleteTask,
  habiticaGetTasks,
  getOwnedHabiticaTodo,
  getFocusTask,
  getHabiticaHeaders,
} from "./habitica.js";
import { getDailyStats } from "./state-service.js";
import { historyFilter, historyQuery } from "./history-contract.js";
import { preferenceUpdates } from "./productivity-contract.js";

const credentials = { habiticaUserId: "habitica", habiticaApiKey: "key" };
const id = "00000000-0000-4000-8000-000000000001";
const task = {
  id,
  type: "todo",
  text: "Task",
  completed: false,
  userId: "habitica",
};
const json = (data: any, status = 200, success = true) =>
  new Response(JSON.stringify({ success, data }), { status });

test("Habitica requires both credentials and reports missing account and list request failures explicitly", async (t) => {
  const find = t.mock.method(User, "findById", async () => null);
  await assert.rejects(getHabiticaHeaders("owner"), /User not found/);
  await assert.rejects(getOwnedHabiticaTodo("owner", id), { status: 502 });
  for (const partial of [
    {},
    { habiticaUserId: "habitica" },
    { habiticaApiKey: "key" },
  ]) {
    find.mock.mockImplementation(async () => partial as any);
    await assert.rejects(getHabiticaHeaders("owner"), /not configured/);
  }
  find.mock.mockImplementation(async () => credentials as any);
  const fetch = t.mock.method(globalThis, "fetch", async () => json({}, 500));
  await assert.rejects(habiticaGetTasks("owner"), /tasks failed: 500/);
  fetch.mock.mockImplementation(async () => json({}, 200, false));
  await assert.rejects(getFocusTask("owner", id, "todo"), { status: 502 });
});

test("To Do creation refuses unavailable tags, unsupported fields, alias collisions and unconfirmed ownership", async (t) => {
  t.mock.method(User, "findById", async () => credentials as any);
  let tags: any[] = [],
    preferences: any = {},
    created: any = task,
    createStatus = 200;
  t.mock.method(globalThis, "fetch", async (url: any) =>
    String(url).endsWith("/tags")
      ? json(tags)
      : String(url).includes("/user?userFields")
        ? json({ preferences })
        : json(created, createStatus),
  );
  await assert.rejects(
    habiticaCreateTodo("owner", { text: "Task", priority: 1, tags: [id] }),
    { status: 400 },
  );
  tags = [{ id, name: "Available" }];
  await habiticaCreateTodo("owner", { text: "Task", priority: 1, tags: [id] });
  for (const input of [{ attribute: "int" as const }, { alias: "name" }]) {
    await assert.rejects(
      habiticaCreateTodo("owner", { text: "Task", priority: 1, ...input }),
      { status: 400 },
    );
  }
  preferences = {
    automaticAllocation: true,
    allocationMode: "taskbased",
    developerMode: true,
  };
  createStatus = 400;
  await assert.rejects(
    habiticaCreateTodo("owner", { text: "Task", priority: 1, alias: "taken" }),
    /alias/,
  );
  await assert.rejects(
    habiticaCreateTodo("owner", { text: "Task", priority: 1 }),
    { status: 400 },
  );
  createStatus = 200;
  for (const value of [
    null,
    {},
    { ...task, type: "daily" },
    { ...task, completed: true },
    { ...task, userId: "other" },
  ]) {
    created = value;
    await assert.rejects(
      habiticaCreateTodo("owner", { text: "Task", priority: 1 }),
      { status: 502 },
    );
  }
  created = { ...task, userId: undefined };
  assert.deepEqual(
    await habiticaCreateTodo("owner", { text: "Task", priority: 1 }),
    { id },
  );
});

test("completion checks returned identity and booleans and focus checks daily eligibility before work starts", async (t) => {
  t.mock.method(User, "findById", async () => credentials as any);
  const fetch = t.mock.method(globalThis, "fetch", async () => json(task));
  for (const patch of [{ id: "other" }, { completed: "true" }]) {
    fetch.mock.mockImplementation(async () => json({ ...task, ...patch }));
    await assert.rejects(habiticaCompleteTask("owner", id), { status: 502 });
  }
  for (const patch of [
    { isDue: false },
    { isDue: true, group: { id: "group" } },
  ]) {
    fetch.mock.mockImplementation(async () =>
      json({ ...task, type: "daily", ...patch }),
    );
    await assert.rejects(getFocusTask("owner", id, "daily"), { status: 409 });
  }
  fetch.mock.mockImplementation(async () =>
    json({ ...task, type: "daily", isDue: true }),
  );
  assert.equal((await getFocusTask("owner", id, "daily")).isDue, true);
});

test("daily summaries retain present tags and contracts preserve narrow preference updates", async (t) => {
  t.mock.method(User, "findById", async () => credentials as any);
  t.mock.method(globalThis, "fetch", async () =>
    json([
      { ...task, isDue: true, tags: ["tag"] },
      { ...task, isDue: true },
    ]),
  );
  const result = await getDailyStats({
    userId: "owner",
    date: "2026-11-23",
    timezone: "Europe/Warsaw",
    includeTasks: true,
  });
  assert.deepEqual(result.tasks.daily[0].tags, ["tag"]);
  assert.deepEqual(result.tasks.todos[0].tags, ["tag"]);
  assert.deepEqual(result.tasks.daily[1].tags, []);
  assert.deepEqual(result.tasks.todos[1].tags, []);
  assert.deepEqual(preferenceUpdates({ pinnedTaskIds: [id] }), {
    "habiticaPreferences.pinnedTaskIds": [id],
  });
  assert.deepEqual(historyQuery.parse({ type: "" }).type, []);
  assert.deepEqual(historyFilter("owner", { start: "2026-11-23" }), {
    owner: "owner",
  });
});

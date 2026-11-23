import assert from "node:assert/strict";
import { test } from "node:test";
import { User } from "../models/User.js";
import { TaskOperation } from "../models/TaskOperation.js";
import { query, response } from "../testing/unit-fixtures.js";
import { HabiticaRequestError } from "../services/habitica.js";
import { statsRouter } from "./habitica.routes.js";
const id = "00000000-0000-4000-8000-000000000001";
async function invoke(method: string, path: string, values: any = {}) {
  const route = (statsRouter as any).stack.find(
    (layer: any) => layer.route?.path === path && layer.route.methods[method],
  ).route;
  const req = {
    user: { userId: "owner" },
    body: {},
    query: {},
    params: { taskId: id },
    ...values,
  };
  const res = response();
  await route.stack.at(-1).handle(req, res);
  return res;
}

test("Habitica API validates every input and scopes lists, options, daily summaries and difficulty writes", async (t) => {
  const account = t.mock.method(User, "findById", () =>
    query({ habiticaUserId: "habitica", habiticaApiKey: "key" }),
  );
  const todo = {
    id,
    type: "todo",
    text: "Task",
    completed: false,
    priority: 1,
    userId: "habitica",
  };
  let status = 200;
  let transportError: unknown = undefined;
  t.mock.method(globalThis, "fetch", async (url: any, options: any = {}) => {
    if (transportError) throw transportError;
    const path = String(url);
    const data = path.includes("/tags")
      ? []
      : path.includes("/user?userFields")
        ? { preferences: {} }
        : path.includes("/tasks/user") && !options.method
          ? [todo, { ...todo, id: "completed", completed: true }]
          : options.method === "PUT"
            ? { ...todo, ...JSON.parse(options.body) }
            : todo;
    return new Response(JSON.stringify({ success: status < 400, data }), {
      status,
    });
  });
  const routes: [string, string][] = [
    ["get", "/daily"],
    ["get", "/tasks"],
    ["get", "/tasks/todo-options"],
    ["post", "/tasks"],
    ["post", "/tasks/:taskId/complete"],
    ["post", "/tasks/:taskId/uncomplete"],
    ["put", "/tasks/:taskId/difficulty"],
  ];
  for (const [method, path] of routes)
    assert.equal(
      (await invoke(method, path, { user: undefined })).statusCode,
      401,
    );
  assert.equal(
    (await invoke("get", "/daily", { query: { date: "invalid" } })).statusCode,
    400,
  );
  assert.equal(
    (await invoke("get", "/tasks", { query: { type: "invalid" } })).statusCode,
    400,
  );
  assert.equal((await invoke("post", "/tasks")).statusCode, 400);
  for (const path of ["/tasks/:taskId/complete", "/tasks/:taskId/uncomplete"]) {
    assert.equal(
      (await invoke("post", path, { params: { taskId: "invalid" } }))
        .statusCode,
      400,
    );
    assert.equal((await invoke("post", path)).statusCode, 400);
  }
  assert.equal(
    (
      await invoke("put", "/tasks/:taskId/difficulty", {
        body: { priority: 99 },
      })
    ).statusCode,
    400,
  );
  const daily = await invoke("get", "/daily");
  assert.equal(daily.body.timezone, "Europe/Warsaw");
  assert.equal(daily.body.tasks, undefined);
  const detailed = await invoke("get", "/daily", {
    query: { date: "2026-11-23", timezone: "UTC", includeTasks: "1" },
  });
  assert.equal(detailed.body.timezone, "UTC");
  assert.equal(detailed.body.tasks.todos.length, 2);
  for (const status of ["active", "completed"])
    assert.equal(
      (await invoke("get", "/tasks", { query: { status } })).body.length,
      1,
    );
  assert.equal((await invoke("get", "/tasks")).body.length, 2);
  assert.equal(
    (await invoke("get", "/tasks/todo-options")).body.canSetAlias,
    false,
  );
  assert.equal(
    (await invoke("post", "/tasks", { body: { text: "Task" } })).statusCode,
    201,
  );
  assert.equal(
    (
      await invoke("put", "/tasks/:taskId/difficulty", {
        body: { priority: 2 },
      })
    ).body.priority,
    2,
  );
  const receipt = t.mock.method(
    TaskOperation,
    "findOne",
    async (filter: any) =>
      ({
        taskId: id,
        completed: filter.operationId === id,
        state: "done",
        result: { id },
      }) as any,
  );
  for (const [path, operationId] of [
    ["/tasks/:taskId/complete", id],
    ["/tasks/:taskId/uncomplete", "00000000-0000-4000-8000-000000000002"],
  ]) {
    assert.equal(
      (await invoke("post", path, { body: { operationId } })).statusCode,
      200,
    );
  }
  receipt.mock.mockImplementation(async () => {
    throw new HabiticaRequestError("blocked", 409);
  });
  for (const path of ["/tasks/:taskId/complete", "/tasks/:taskId/uncomplete"])
    assert.equal(
      (await invoke("post", path, { body: { operationId: id } })).statusCode,
      409,
    );
  t.mock.method(console, "error", () => {});
  receipt.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  for (const path of ["/tasks/:taskId/complete", "/tasks/:taskId/uncomplete"])
    assert.equal(
      (await invoke("post", path, { body: { operationId: id } })).statusCode,
      502,
    );
  status = 429;
  assert.equal((await invoke("get", "/tasks/todo-options")).statusCode, 429);
  assert.equal(
    (await invoke("post", "/tasks", { body: { text: "Task" } })).statusCode,
    429,
  );
  assert.equal(
    (
      await invoke("put", "/tasks/:taskId/difficulty", {
        body: { priority: 2 },
      })
    ).statusCode,
    429,
  );
  status = 503;
  const unconfirmed = await invoke("post", "/tasks", {
    body: { text: "Task" },
  });
  assert.equal(unconfirmed.body.code, "todo_unconfirmed");
  transportError = new Error("offline");
  assert.equal((await invoke("get", "/daily")).statusCode, 500);
  assert.equal((await invoke("get", "/tasks")).statusCode, 500);
  assert.equal((await invoke("get", "/tasks/todo-options")).statusCode, 502);
  assert.equal(
    (
      await invoke("put", "/tasks/:taskId/difficulty", {
        body: { priority: 2 },
      })
    ).statusCode,
    502,
  );
  account.mock.mockImplementation(() => {
    throw null;
  });
  assert.equal((await invoke("get", "/daily")).body.message, "null");
  assert.equal((await invoke("get", "/tasks")).body.message, "null");
  assert.equal(
    (await invoke("post", "/tasks", { body: { text: "Task" } })).statusCode,
    502,
  );
});

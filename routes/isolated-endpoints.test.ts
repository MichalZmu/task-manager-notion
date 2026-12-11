import { mockAiStore } from '../testing/ai-fixtures.js';
import assert from "node:assert/strict";
import { test } from "node:test";
import { User } from "../models/User.js";
import { TaskProgressEntry } from "../models/TaskProgressEntry.js";
import { FocusSession } from "../models/FocusSession.js";
import { query, response } from "../testing/unit-fixtures.js";
import {
  ProgressConflict,
  ProgressEntryNotFound,
} from "../services/task-progress.js";
import { HabiticaRequestError } from "../services/habitica.js";
import { FocusConflict, FocusNotFound } from "../services/focus-service.js";
import { dayPlanRouter } from "./day-plan.routes.js";
import { progressRouter } from "./task-progress.routes.js";
import { focusRouter } from "./focus.routes.js";
process.env.JWT_SECRET = "unit-only";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unused";
process.env.ENCRYPTION_KEY = "12345678901234567890123456789012";
const { settingsRouter } = await import("./settings.routes.js");
const taskId = "00000000-0000-4000-8000-000000000001",
  entryId = "000000000000000000000001";

async function invoke(
  router: any,
  method: string,
  path: string,
  values: any = {},
) {
  const route = router.stack.find(
    (layer: any) => layer.route?.path === path && layer.route.methods[method],
  ).route;
  const req = {
    user: { userId: "owner" },
    params: { taskId, entryId, id: entryId },
    query: {},
    body: {},
    ...values,
  };
  const res = response();
  await route.stack.at(-1).handle(req, res, () => {});
  return res;
}

test("day-plan routes return real service results and distinguish validation, missing account and integration failures", async (t) => {
    mockAiStore(t);
  const read = t.mock.method(User, "findById", () =>
    query({
      dayPriorities: [],
      habiticaUserId: "habitica",
      habiticaApiKey: "key",
    }),
  );
  t.mock.method(User, "findByIdAndUpdate", () => query({ dayPriorities: [] }));
  assert.equal(
    (await invoke(dayPlanRouter, "get", "/")).body.habiticaConfigured,
    true,
  );
  assert.equal(
    (await invoke(dayPlanRouter, "get", "/", { user: undefined })).statusCode,
    401,
  );
  assert.equal(
    (await invoke(dayPlanRouter, "put", "/priority", { body: {} })).statusCode,
    400,
  );
  assert.equal(
    (
      await invoke(dayPlanRouter, "put", "/priority", {
        body: { source: "own", id: taskId, pinned: false },
      })
    ).statusCode,
    200,
  );
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}", { status: 429 }),
  );
  assert.equal(
    (
      await invoke(dayPlanRouter, "put", "/priority", {
        body: { source: "habitica", id: taskId, pinned: true },
      })
    ).statusCode,
    429,
  );
  read.mock.mockImplementation(() => query(null));
  assert.equal((await invoke(dayPlanRouter, "get", "/")).statusCode, 404);
  read.mock.mockImplementation(() => {
    throw new Error("offline");
  });
  assert.equal((await invoke(dayPlanRouter, "get", "/")).statusCode, 500);
});

test("progress HTTP contracts authenticate, validate and map service errors without losing unavailable-task context", async (t) => {
    mockAiStore(t);
  t.mock.method(User, "findById", () =>
    query({ habiticaUserId: "habitica", habiticaApiKey: "key" }),
  );
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: { id: taskId, type: "todo", text: "Task", completed: false },
        }),
      ),
  );
  const row = {
    _id: entryId,
    workDate: "2026-11-23",
    description: "Progress",
    durationMinutes: null,
    operationId: taskId,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const read = t.mock.method(TaskProgressEntry, "find", () => query([row]));
  t.mock.method(TaskProgressEntry, "init", async () => TaskProgressEntry);
  t.mock.method(TaskProgressEntry, "findOne", async () => row as any);
  t.mock.method(TaskProgressEntry, "findOneAndUpdate", async () => row as any);
  t.mock.method(TaskProgressEntry, "findOneAndDelete", async () => row as any);
  const body = {
    workDate: row.workDate,
    description: row.description,
    durationMinutes: null,
  };
  for (const [method, path, input] of [
    ["get", "/", {}],
    ["post", "/", { ...body, operationId: taskId }],
    ["put", "/:entryId", body],
    ["delete", "/:entryId", {}],
  ] as const) {
    const res = await invoke(progressRouter, method, path, { body: input });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["Cache-Control"], "no-store");
  }
  assert.equal(
    (await invoke(progressRouter, "get", "/", { user: undefined })).statusCode,
    401,
  );
  assert.equal((await invoke(progressRouter, "post", "/")).statusCode, 400);
  for (const [error, status, code] of [
    [new ProgressEntryNotFound("missing"), 404, "ENTRY_NOT_FOUND"],
    [new ProgressConflict("conflict"), 409, "PROGRESS_CONFLICT"],
    [new HabiticaRequestError("missing", 404), 404, "TASK_UNAVAILABLE"],
    [new HabiticaRequestError("offline", 502), 502, "INTEGRATION_ERROR"],
    [new Error("storage"), 503, "PROGRESS_ERROR"],
  ] as const) {
    read.mock.mockImplementation(() => {
      throw error;
    });
    const res = await invoke(progressRouter, "get", "/");
    assert.equal(res.statusCode, status);
    assert.equal(res.body.code, code);
  }
});

test("focus endpoints report absent owner and all controlled errors, and choose the default summary date", async (t) => {
    mockAiStore(t);
  const read = t.mock.method(FocusSession, "findOne", () => query(null));
  t.mock.method(FocusSession, "find", () => query([]));
  assert.equal(
    (await invoke(focusRouter, "get", "/", { user: undefined })).statusCode,
    401,
  );
  assert.equal(
    (await invoke(focusRouter, "get", "/summary")).body.timezone,
    "Europe/Warsaw",
  );
  assert.equal(
    (
      await invoke(focusRouter, "get", "/summary", {
        query: { date: "2026-02-30" },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await invoke(focusRouter, "get", "/task", {
        query: { taskId, taskType: "todo" },
      })
    ).statusCode,
    200,
  );
  for (const [error, status] of [
    [new FocusConflict("changed"), 409],
    [new FocusNotFound("missing"), 404],
    [new HabiticaRequestError("external", 429), 429],
    [new Error("offline"), 502],
  ] as const) {
    read.mock.mockImplementation(() => {
      throw error;
    });
    assert.equal((await invoke(focusRouter, "get", "/")).statusCode, status);
  }
});

test("legacy settings endpoint encrypts keys and reports missing users and failed writes", async (t) => {
    mockAiStore(t);
  const write = t.mock.method(
    User,
    "findOneAndUpdate",
    async (filter: any, operation: any) => {
      assert.deepEqual(filter, { email: "owner@example.test" });
      assert.notEqual(operation.habiticaApiKey, "plain-key");
      return {} as any;
    },
  );
  const req = {
    userEmail: "owner@example.test",
    body: { habiticaKey: "plain-key" },
  };
  assert.equal(
    (await invoke(settingsRouter, "post", "/api/user/settings", req))
      .statusCode,
    200,
  );
  write.mock.mockImplementation(async () => null);
  assert.equal(
    (await invoke(settingsRouter, "post", "/api/user/settings", req))
      .statusCode,
    404,
  );
  write.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.equal(
    (await invoke(settingsRouter, "post", "/api/user/settings", req))
      .statusCode,
    500,
  );
});

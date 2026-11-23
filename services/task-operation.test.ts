import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { User } from "../models/User.js";
import { TaskOperation } from "../models/TaskOperation.js";
import TaskEvent from "../models/TaskEvent.js";
import { query } from "../testing/unit-fixtures.js";
import { collectCompletion } from "./task-operation.js";

const owner = "owner",
  taskId = "task",
  operationId = "operation";
function repository(t: TestContext) {
  const find = t.mock.method(TaskOperation, "findOne", async () => null);
  const updates = t.mock.method(
    TaskOperation,
    "updateOne",
    async () => ({}) as any,
  );
  const events = t.mock.method(
    TaskEvent,
    "findOneAndUpdate",
    async () => ({}) as any,
  );
  t.mock.method(User, "findById", () =>
    query({ habiticaUserId: "habitica", habiticaApiKey: "key" }),
  );
  t.mock.method(User, "exists", async () => null);
  return { find, updates, events };
}

test("completion receipts prevent operation reuse and never rescore uncertain or confirmed changes", async (t) => {
  const { find, events, updates } = repository(t);
  const receipt: any = {
    _id: "receipt",
    taskId,
    completed: true,
    state: "done",
    result: { id: taskId, completed: true },
  };
  find.mock.mockImplementation(async () => receipt);
  assert.equal(
    await collectCompletion(owner, taskId, true, operationId),
    receipt.result,
  );
  await assert.rejects(
    collectCompletion(owner, "other-task", true, operationId),
    { status: 409 },
  );
  await assert.rejects(collectCompletion(owner, taskId, false, operationId), {
    status: 409,
  });
  receipt.state = "confirmed";
  receipt.event = { owner, operationId, timestamp: new Date() };
  assert.equal(
    await collectCompletion(owner, taskId, true, operationId),
    receipt.result,
  );
  assert.equal(events.mock.callCount(), 1);
  assert.equal(updates.mock.callCount(), 1);
  for (const state of ["pending", "uncertain"]) {
    receipt.state = state;
    await assert.rejects(collectCompletion(owner, taskId, true, operationId), {
      status: 409,
    });
  }
});

test("missing, ambiguous and concurrently locked integrations cannot begin scoring", async (t) => {
  repository(t);
  const account = t.mock.method(User, "findById", () => query(null));
  await assert.rejects(collectCompletion(owner, taskId, true, operationId), {
    status: 409,
  });
  account.mock.mockImplementation(() => query({}));
  await assert.rejects(collectCompletion(owner, taskId, true, operationId), {
    status: 409,
  });
  account.mock.mockImplementation(() => query({ habiticaUserId: "habitica" }));
  const conflict = t.mock.method(
    User,
    "exists",
    async () => ({ _id: "other" }) as any,
  );
  await assert.rejects(collectCompletion(owner, taskId, true, operationId), {
    status: 409,
  });
  conflict.mock.mockImplementation(async () => null);
  const create = t.mock.method(TaskOperation, "create", async () => {
    throw Object.assign(new Error("race"), { code: 11000 });
  });
  await assert.rejects(collectCompletion(owner, taskId, true, operationId), {
    status: 409,
  });
  const failure = new Error("offline");
  create.mock.mockImplementation(async () => {
    throw failure;
  });
  await assert.rejects(
    collectCompletion(owner, taskId, true, operationId),
    (error) => error === failure,
  );
});

test("confirmed scoring persists up/down events and no-op receipts without duplicate rewards", async (t) => {
  const { events, updates } = repository(t);
  let state = false;
  const receipt: any = { _id: "receipt", save: async () => {} };
  t.mock.method(TaskOperation, "create", async () => receipt);
  const saved = t.mock.method(receipt, "save");
  t.mock.method(globalThis, "fetch", async (url: any) => {
    if (String(url).includes("/score/")) {
      state = String(url).endsWith("/up");
      return new Response(JSON.stringify({ success: true, data: {} }));
    }
    return new Response(
      JSON.stringify({
        success: true,
        data: { id: taskId, text: "Task", type: "todo", completed: state },
      }),
    );
  });
  for (const completed of [true, false, false]) {
    assert.deepEqual(
      await collectCompletion(owner, taskId, completed, operationId),
      { id: taskId, completed },
    );
    assert.equal(receipt.state, "confirmed");
  }
  assert.equal(saved.mock.callCount(), 3);
  assert.equal(events.mock.callCount(), 2);
  assert.equal(updates.mock.callCount(), 3);
  assert.equal(
    (events.mock.calls[0].arguments[1] as any).$setOnInsert.direction,
    "up",
  );
  assert.equal(
    (events.mock.calls[1].arguments[1] as any).$setOnInsert.direction,
    "down",
  );
  const failure = new Error("request timed out");
  t.mock.method(globalThis, "fetch", async () => {
    throw failure;
  });
  await assert.rejects(
    collectCompletion(owner, taskId, true, operationId),
    (error) => error === failure,
  );
  assert.equal(
    (updates.mock.calls.at(-1)!.arguments[1] as any).$set.state,
    "uncertain",
  );
});

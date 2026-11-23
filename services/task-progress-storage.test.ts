import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { User } from "../models/User.js";
import { TaskProgressEntry } from "../models/TaskProgressEntry.js";
import { query } from "../testing/unit-fixtures.js";
import {
  readProgress,
  createProgress,
  updateProgress,
  deleteProgress,
} from "./task-progress.js";
import { progressQuerySchema } from "./task-progress-contract.js";

const taskId = "00000000-0000-4000-8000-000000000001";
const input = {
  workDate: "2026-11-23",
  description: "Progress",
  durationMinutes: null,
  operationId: taskId,
};
const row = {
  _id: "000000000000000000000001",
  ...input,
  createdAt: new Date("2026-11-23T09:00Z"),
  updatedAt: new Date("2026-11-23T10:00Z"),
};
function provider(t: TestContext) {
  t.mock.method(
    User,
    "findById",
    async () => ({ habiticaUserId: "habitica", habiticaApiKey: "key" }) as any,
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
  t.mock.method(TaskProgressEntry, "init", async () => TaskProgressEntry);
}

test("progress pagination scopes every query and preserves tied-date cursor ordering", async (t) => {
  provider(t);
  const read = t.mock.method(TaskProgressEntry, "find", (filter: any) => {
    assert.equal(filter.owner, "owner");
    assert.equal(filter.habiticaUserId, "habitica");
    assert.equal(filter.taskId, taskId);
    return query([
      row,
      { ...row, _id: "000000000000000000000002", durationMinutes: 15 },
    ]);
  });
  const page = await readProgress("owner", taskId, { limit: 1 });
  assert.equal(page.entries.length, 1);
  assert.equal(page.entries[0].durationMinutes, null);
  assert.ok(page.nextCursor);
  await readProgress(
    "owner",
    taskId,
    progressQuerySchema.parse({ limit: "1", cursor: page.nextCursor }),
  );
  const cursorQuery = read.mock.calls[1].arguments[0] as any;
  assert.equal(cursorQuery.$or.length, 3);
  assert.equal(String(cursorQuery.$or[2]._id.$lt), row._id);
  read.mock.mockImplementation(() => query([]));
  assert.equal(
    (await readProgress("owner", taskId, { limit: 1 })).nextCursor,
    null,
  );
});

test("create receipts are idempotent and reject reused operations with different content", async (t) => {
  provider(t);
  const find = t.mock.method(
    TaskProgressEntry,
    "findOne",
    async () => row as any,
  );
  const create = t.mock.method(
    TaskProgressEntry,
    "create",
    async (value: any) => {
      assert.equal(value.owner, "owner");
      assert.equal(value.habiticaUserId, "habitica");
      return row as any;
    },
  );
  assert.equal(
    (await createProgress("owner", taskId, input)).entry.id,
    row._id,
  );
  assert.equal(create.mock.callCount(), 0);
  for (const patch of [
    { workDate: "2026-11-22" },
    { description: "Different" },
    { durationMinutes: 1 },
  ]) {
    await assert.rejects(
      createProgress("owner", taskId, { ...input, ...patch }),
      /już zapisany/,
    );
  }
  find.mock.mockImplementation(async () => null);
  await createProgress("owner", taskId, input);
  assert.equal(create.mock.callCount(), 1);
  const duplicate = Object.assign(new Error("duplicate"), { code: 11000 });
  create.mock.mockImplementation(async () => {
    throw duplicate;
  });
  let reads = 0;
  find.mock.mockImplementation(async () =>
    ++reads === 1 ? null : (row as any),
  );
  await createProgress("owner", taskId, input);
  find.mock.mockImplementation(async () => null);
  await assert.rejects(
    createProgress("owner", taskId, input),
    (error) => error === duplicate,
  );
  const offline = new Error("offline");
  create.mock.mockImplementation(async () => {
    throw offline;
  });
  await assert.rejects(
    createProgress("owner", taskId, input),
    (error) => error === offline,
  );
});

test("updates and deletions restrict ownership and distinguish missing entries", async (t) => {
  provider(t);
  const update = t.mock.method(
    TaskProgressEntry,
    "findOneAndUpdate",
    async (filter: any, write: any, options: any) => {
      assert.equal(filter.owner, "owner");
      assert.equal(filter._id, row._id);
      assert.equal(options.runValidators, true);
      assert.deepEqual(write.$set, input);
      return row as any;
    },
  );
  assert.equal(
    (await updateProgress("owner", taskId, row._id, input)).entry.id,
    row._id,
  );
  const remove = t.mock.method(
    TaskProgressEntry,
    "findOneAndDelete",
    async (filter: any) => {
      assert.equal(filter.owner, "owner");
      return row as any;
    },
  );
  assert.deepEqual(await deleteProgress("owner", taskId, row._id), {
    id: row._id,
  });
  update.mock.mockImplementation(async () => null);
  remove.mock.mockImplementation(async () => null);
  await assert.rejects(
    updateProgress("owner", taskId, row._id, input),
    /nie jest już dostępny/,
  );
  await assert.rejects(
    deleteProgress("owner", taskId, row._id),
    /nie jest już dostępny/,
  );
});

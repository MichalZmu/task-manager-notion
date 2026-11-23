import assert from "node:assert/strict";
import { test } from "node:test";
import { User } from "../models/User.js";
import { MyTaskBoard } from "../models/MyTaskBoard.js";
import { MyTaskCard } from "../models/MyTaskCard.js";
import { query } from "../testing/unit-fixtures.js";
import { getDayPlan, setDayPriority } from "./day-plan.js";

const priority = { source: "own" as const, id: "card" };
const credentials = { habiticaUserId: "habitica", habiticaApiKey: "key" };

test("day plan keeps an explicitly empty list and never exposes integration keys", async (t) => {
  t.mock.method(User, "findById", () =>
    query({ ...credentials, dayPriorities: [{ ...priority, secret: true }] }),
  );
  assert.deepEqual(await getDayPlan("owner"), {
    priorities: [priority],
    habiticaConfigured: true,
  });
  t.mock.method(User, "findById", () => query({ dayPriorities: [] }));
  assert.deepEqual(await getDayPlan("owner"), {
    priorities: [],
    habiticaConfigured: false,
  });
  t.mock.method(User, "findById", () => query(null));
  await assert.rejects(getDayPlan("owner"), { code: "ACCOUNT_NOT_FOUND" });
});

test("legacy priorities migrate atomically and read a competing migration instead of overwriting it", async (t) => {
  let reads = 0;
  t.mock.method(User, "findById", () =>
    query(++reads === 1 ? {} : { ...credentials, dayPriorities: [priority] }),
  );
  const write = t.mock.method(
    User,
    "findOneAndUpdate",
    (filter: any, pipeline: any, options: any) => {
      assert.deepEqual(filter, {
        _id: "owner",
        dayPriorities: { $exists: false },
      });
      assert.equal(options.updatePipeline, true);
      assert.equal(pipeline[0].$set.dayPriorities.$map.input.$slice[1], 3);
      return query(null);
    },
  );
  assert.deepEqual(await getDayPlan("owner"), {
    priorities: [priority],
    habiticaConfigured: true,
  });
  reads = 0;
  write.mock.mockImplementation(() => query({}));
  assert.deepEqual(await getDayPlan("owner"), {
    priorities: [],
    habiticaConfigured: false,
  });
  t.mock.method(User, "findById", () => query(null));
  // First lookup succeeds, migration loses its race, then the account is deleted.
  let remaining = 1;
  t.mock.method(User, "findById", () => query(remaining-- ? {} : null));
  write.mock.mockImplementation(() => query(null));
  await assert.rejects(getDayPlan("owner"), { code: "ACCOUNT_NOT_FOUND" });
});

test("unpinning is scoped to the account and reports account deletion", async (t) => {
  t.mock.method(User, "findById", () => query({ dayPriorities: [priority] }));
  const update = t.mock.method(
    User,
    "findByIdAndUpdate",
    (owner: string, operation: any) => {
      assert.equal(owner, "owner");
      assert.deepEqual(operation, { $pull: { dayPriorities: priority } });
      return query({ dayPriorities: [] });
    },
  );
  assert.deepEqual(await setDayPriority("owner", priority, false), {
    priorities: [],
    habiticaConfigured: false,
  });
  update.mock.mockImplementation(() => query(null));
  await assert.rejects(setDayPriority("owner", priority, false), {
    code: "ACCOUNT_NOT_FOUND",
  });
});

test("own priorities hold the board lock and handle duplicates, limits, deleted cards and accounts", async (t) => {
  let account: any = { dayPriorities: [] };
  t.mock.method(User, "findById", () => query(account));
  t.mock.method(MyTaskBoard, "init", async () => MyTaskBoard);
  t.mock.method(MyTaskCard, "init", async () => MyTaskCard);
  t.mock.method(MyTaskBoard, "updateOne", async () => ({}) as any);
  t.mock.method(MyTaskBoard, "findOneAndUpdate", () => query({}));
  t.mock.method(MyTaskBoard.db, "transaction", async (fn: any) => fn("lock"));
  const exists = t.mock.method(MyTaskCard, "exists", (filter: any) => {
    assert.deepEqual(filter, { _id: "card", owner: "owner", archivedAt: null });
    return query(true);
  });
  const write = t.mock.method(
    User,
    "findOneAndUpdate",
    (_filter: any, _update: any, options: any) => {
      assert.equal(options.session, "lock");
      return query({ dayPriorities: [priority] });
    },
  );
  assert.deepEqual((await setDayPriority("owner", priority, true)).priorities, [
    priority,
  ]);
  write.mock.mockImplementation(() => query(null));
  account = { dayPriorities: [priority] };
  assert.deepEqual((await setDayPriority("owner", priority, true)).priorities, [
    priority,
  ]);
  for (const dayPriorities of [
    undefined,
    [],
    [{ source: "habitica", id: "card" }],
    [{ source: "own", id: "other" }],
  ]) {
    account = { dayPriorities };
    // Avoid migration for this capacity test.
    if (dayPriorities === undefined) account.dayPriorities = null;
    await assert.rejects(setDayPriority("owner", priority, true), {
      code: "PRIORITY_LIMIT",
    });
  }
  let reads = 0;
  t.mock.method(User, "findById", () =>
    query(++reads === 1 ? { dayPriorities: [] } : null),
  );
  await assert.rejects(setDayPriority("owner", priority, true), {
    code: "ACCOUNT_NOT_FOUND",
  });
  t.mock.method(User, "findById", () => query({ dayPriorities: [] }));
  exists.mock.mockImplementation(() => query(null));
  await assert.rejects(setDayPriority("owner", priority, true), {
    code: "CARD_NOT_FOUND",
  });
});

test("Habitica priorities validate external ownership and refuse a changed integration", async (t) => {
  const pin = { source: "habitica" as const, id: "task" };
  let account: any = { dayPriorities: [] };
  t.mock.method(User, "findById", () => query(account));
  await assert.rejects(setDayPriority("owner", pin, true), {
    code: "HABITICA_NOT_CONFIGURED",
  });
  account = { ...credentials, dayPriorities: [] };
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            id: "task",
            type: "todo",
            text: "Task",
            completed: false,
            userId: "habitica",
          },
        }),
      ),
  );
  const write = t.mock.method(User, "findOneAndUpdate", (filter: any) => {
    assert.equal(filter.habiticaUserId, "habitica");
    return query({ ...account, dayPriorities: [pin] });
  });
  assert.deepEqual((await setDayPriority("owner", pin, true)).priorities, [
    pin,
  ]);
  write.mock.mockImplementation(() => {
    account = { ...account, habiticaUserId: "changed" };
    return query(null);
  });
  await assert.rejects(setDayPriority("owner", pin, true), {
    code: "HABITICA_CHANGED",
  });
});

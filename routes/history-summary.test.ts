import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac } from "node:crypto";
import TaskEvent from "../models/TaskEvent.js";
import { query, response } from "../testing/unit-fixtures.js";
process.env.JWT_SECRET = "history-unit-only";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unused";
const { historyRouter } = await import("./history.routes.js");
const owner = "000000000000000000000001";
async function invoke(
  path: string,
  params: any = {},
  user: any = { userId: owner },
) {
  const route = (historyRouter as any).stack.find(
    (layer: any) => layer.route?.path === path,
  ).route;
  const res = response();
  await route.stack.at(-1).handle({ user, query: params }, res);
  return res;
}
function signed(payload: any) {
  const data =
    typeof payload === "string"
      ? payload
      : Buffer.from(JSON.stringify(payload)).toString("base64url");
  return (
    data +
    "." +
    createHmac("sha256", process.env.JWT_SECRET!)
      .update(data)
      .digest("base64url")
  );
}

test("history summaries aggregate the full date scope, including down-only days, missing facets and empty storage", async (t) => {
  const first = t.mock.method(TaskEvent, "findOne", () => query(null));
  const aggregate = t.mock.method(
    TaskEvent,
    "aggregate",
    async () => [] as any,
  );
  assert.equal((await invoke("/history/summary")).body.activeDays, 0);
  aggregate.mock.mockImplementation(async () => [{}] as any);
  assert.deepEqual((await invoke("/history/summary")).body.days, []);
  aggregate.mock.mockImplementation(
    async () =>
      [
        {
          activity: [
            {
              _id: { day: "2026-11-23", type: "daily", direction: "up" },
              count: 2,
            },
            {
              _id: { day: "2026-11-23", type: "todo", direction: "down" },
              count: 1,
            },
            {
              _id: { day: "2026-11-22", type: "habit", direction: "down" },
              count: 3,
            },
          ],
          daily: [{ _id: { day: "2026-11-23", id: "daily" }, text: "Task" }],
        },
      ] as any,
  );
  const summary = await invoke("/history/summary", {
    start: "2026-11-22",
    end: "2026-11-24",
    type: "todo,daily",
  });
  assert.equal(summary.body.activeDays, 1);
  assert.equal(summary.body.days[1].up, 2);
  assert.equal(summary.body.days[0].down, 3);
  assert.deepEqual(summary.body.days[1].completedDailies, [
    { id: "daily", text: "Task" },
  ]);
  assert.equal(
    (aggregate.mock.calls.at(-1)!.arguments[0] as any)[0].$match.type.$in
      .length,
    2,
  );
  assert.equal((await invoke("/history", {}, null)).statusCode, 401);
  for (const params of [{ limit: "1" }, { cursor: "invalid" }])
    assert.equal((await invoke("/history/summary", params)).statusCode, 400);
  first.mock.mockImplementation(() => {
    throw new Error("offline");
  });
  assert.equal((await invoke("/history/summary")).statusCode, 500);
});

test("history pagination signs scope-bound cursors and rejects tampering and malformed signed content", async (t) => {
  const first = t.mock.method(TaskEvent, "findOne", () =>
    query({ createdAt: new Date("2026-11-22") }),
  );
  const row = { _id: owner, createdAt: new Date("2026-11-23T10:00Z") };
  const read = t.mock.method(TaskEvent, "find", () => query([row, row]));
  const page = await invoke("/history", { limit: "1" });
  assert.ok(page.body.nextCursor);
  assert.equal(
    page.body.coverage.firstRecordedAt.toISOString(),
    "2026-11-22T00:00:00.000Z",
  );
  assert.equal(
    (await invoke("/history", { limit: "1", cursor: page.body.nextCursor }))
      .statusCode,
    200,
  );
  const scope = JSON.stringify({ owner, type: [] });
  for (const cursor of [
    "x",
    page.body.nextCursor + ".extra",
    "x.a",
    signed("not-json"),
    signed({ scope: "other", id: owner, time: row.createdAt.toISOString() }),
    signed({ scope, id: "invalid", time: row.createdAt.toISOString() }),
    signed({ scope, id: owner, time: "invalid" }),
  ]) {
    assert.equal((await invoke("/history", { cursor })).statusCode, 400);
  }
  first.mock.mockImplementation(() => query({}));
  read.mock.mockImplementation(() => query([]));
  const empty = await invoke("/history", { type: "" });
  assert.equal(empty.body.nextCursor, null);
  assert.equal(empty.body.coverage.firstRecordedAt, null);
});

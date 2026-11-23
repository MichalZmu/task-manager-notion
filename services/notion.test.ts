import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@notionhq/client";
import { response } from "../testing/unit-fixtures.js";
process.env.JWT_SECRET = "unit-only";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unit-database";
const { notionService } = await import("./notion.service.js");
const { getTasks, getTaskStats } = await import(
  "../controllers/task.controller.js"
);

test("Notion service parses CSV and repeated filters, handles optional sorts, and keeps statistics unsorted", async (t) => {
  const request = t.mock.method(
    Client.prototype,
    "request",
    async (_options: any) => ({ results: [] }) as any,
  );
  await notionService.getTasks({});
  assert.equal(
    (request.mock.calls.at(-1)!.arguments[0] as any).body.filter,
    undefined,
  );
  await notionService.getTasks({
    priorities: ["high%2Clow", [" medium "]],
    statuses: "Done, In progress",
    sort: "Name:desc,Created:asc",
  });
  const body = (request.mock.calls.at(-1)!.arguments[0] as any).body;
  assert.equal(body.filter.and.length, 2);
  assert.equal(body.filter.and[0].or.length, 3);
  assert.equal(body.filter.and[0].or[0].select.equals, "high");
  assert.deepEqual(body.sorts, [
    { property: "Name", direction: "descending" },
    { property: "Created", direction: "ascending" },
  ]);
  await notionService.getTasks({ priorities: 12, statuses: [], sort: "   " });
  assert.equal(
    (request.mock.calls.at(-1)!.arguments[0] as any).body.filter,
    undefined,
  );
  await notionService.getTasksForStats({
    priorities: "high",
    sort: "Name:desc",
  });
  assert.equal(
    (request.mock.calls.at(-1)!.arguments[0] as any).body.sorts,
    undefined,
  );
  await assert.rejects(
    notionService.getTasks({ priorities: "%invalid" }),
    URIError,
  );
});

test("Notion task controller returns provider data and a controlled error on failures", async (t) => {
  const rows = { results: [{ id: "task" }] };
  const provider = t.mock.method(
    notionService,
    "getTasks",
    async (query: any) => {
      assert.deepEqual(query, { statuses: "Done" });
      return rows as any;
    },
  );
  const res = response();
  await getTasks({ query: { statuses: "Done" } } as any, res);
  assert.equal(res.body, rows);
  t.mock.method(console, "error", () => {});
  provider.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  const failed = response();
  await getTasks({ query: {} } as any, failed);
  assert.equal(failed.statusCode, 500);
});

test("Notion statistics respect explicit ranges, presets, missing results and provider errors", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-11-23T12:00:00Z").getTime(),
  });
  const provider = t.mock.method(
    notionService,
    "getTasksForStats",
    async () =>
      ({
        results: [
          {
            last_edited_time: "2026-11-23T10:00:00Z",
            properties: { Status: { status: { name: "Done" } } },
          },
          {
            last_edited_time: "2026-11-22T10:00:00Z",
            properties: { Status: { status: { name: "In progress" } } },
          },
          { last_edited_time: "2020-01-01T10:00:00Z", properties: {} },
          { last_edited_time: "2026-11-23T10:00:00Z" },
          {
            last_edited_time: "2026-11-23T10:00:00Z",
            properties: { Status: {} },
          },
        ],
      }) as any,
  );
  for (const range of ["last_7_days", "last_30_days", "this_month"]) {
    const res = response();
    await getTaskStats({ query: { range } } as any, res);
    assert.equal(res.body.stats.closed, 1);
    assert.equal(res.body.stats.updated, 1);
    assert.equal(res.body.total, 4);
  }
  const invalid = response();
  await getTaskStats({ query: { range: "invalid" } } as any, invalid);
  assert.equal(invalid.statusCode, 400);
  const explicit = response();
  await getTaskStats(
    { query: { from: "2026-11-23", to: "2026-11-24" } } as any,
    explicit,
  );
  assert.equal(explicit.body.total, 3);
  const defaults = response();
  await getTaskStats(
    { query: { from: [], to: [], range: [] } } as any,
    defaults,
  );
  assert.equal(defaults.body.total, 5);
  provider.mock.mockImplementation(async () => ({}) as any);
  const empty = response();
  await getTaskStats({ query: {} } as any, empty);
  assert.equal(empty.body.total, 0);
  provider.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  t.mock.method(console, "error", () => {});
  const failed = response();
  await getTaskStats({ query: {} } as any, failed);
  assert.equal(failed.statusCode, 500);
});

import { User } from "../models/User.js";
import assert from "node:assert/strict";
import { test, TestContext } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { FocusSession } from "../models/FocusSession.js";
import { addCalendarDays, focusWeek } from "./focus-clock.js";
import {
  focusDateSchema,
  taskStatisticsSchema,
} from "./focus-statistics-contract.js";
process.env.MONGO_URI ??= "mongodb://127.0.0.1:27017/focus-unit-tests";
process.env.JWT_SECRET = "focus-statistics-test-secret";
const { aggregateFocusWeek, focusTaskStatistics, focusWeekSummary } =
  await import("./focus-statistics.js");
const { focusRouter } = await import("../routes/focus.routes.js");
const taskId = "e98ef1ab-8f68-4d30-83c5-a0c325a6f843";
const anotherId = "e98ef1ab-8f68-4d30-83c5-a0c325a6f844";
function session(
  id: number,
  start: string,
  seconds: number,
  extra: Record<string, any> = {},
) {
  const from = new Date(start);
  const end = new Date(from.getTime() + seconds * 1000);
  return {
    _id: String(id).padStart(24, "0"),
    owner: "owner",
    taskId,
    taskType: "todo",
    taskName: "Nazwa",
    state: "finished",
    phase: "work",
    active: false,
    plannedSeconds: 1500,
    elapsedMs: seconds * 1000,
    segments: [{ start: from, end }],
    createdAt: from,
    endedAt: end,
    version: 1,
    ...extra,
  };
}
function repository(t: TestContext, rows: any[]) {
  const queries: any[] = [];
  function match(row: any, query: any): boolean {
    return Object.entries(query).every(([key, value]: [string, any]) => {
      if (key === "$or") return value.some((part: any) => match(row, part));
      if (key === "segments")
        return row.segments.some(
          (segment: any) =>
            segment.start < value.$elemMatch.start.$lt &&
            segment.end > value.$elemMatch.end.$gt,
        );
      if (value instanceof Date) return +row[key] === +value;
      if (value && typeof value === "object" && "$lt" in value)
        return row[key] < value.$lt;
      return row[key] === value;
    });
  }
  function query(filter: any, single = false) {
    queries.push(filter);
    let result = rows.filter((row) => match(row, filter));
    const q: any = {
      select: () => q,
      sort: (sort: Record<string, number>) => {
        result.sort((a, b) => {
          for (const [key, direction] of Object.entries(sort)) {
            if (a[key] < b[key]) return -direction;
            if (a[key] > b[key]) return direction;
          }
          return 0;
        });
        return q;
      },
      limit: (count: number) => {
        result = result.slice(0, count);
        return q;
      },
      lean: () => q,
      then: (resolve: any, reject: any) =>
        Promise.resolve(
          structuredClone(single ? (result[0] ?? null) : result),
        ).then(resolve, reject),
      cursor: () =>
        Object.assign(
          (async function* () {
            yield* structuredClone(result);
          })(),
          { close: async () => {} },
        ),
    };
    return q;
  }
  t.mock.method(FocusSession, "find", (filter: any) => query(filter));
  t.mock.method(FocusSession, "findOne", (filter: any) => query(filter, true));
  t.mock.method(FocusSession, "updateOne", async (filter: any, update: any) => {
    const row = rows.find((row) => match(row, filter));
    if (!row) return { modifiedCount: 0 } as any;
    Object.assign(row, update.$set);
    row.version++;
    return { modifiedCount: 1 } as any;
  });
  return queries;
}

test("weekly report returns seven days, exact totals, stable distinct task keys and current snapshots", async (t) => {
  const rows = [
    session(1, "2026-10-12T08:00Z", 1500, { taskType: "daily" }),
    session(2, "2026-10-13T08:00Z", 2400, { taskType: "daily" }),
    session(3, "2026-10-14T08:00Z", 30.125),
    session(4, "2026-10-14T09:00Z", 29.875),
    session(5, "2026-10-15T08:00Z", 60, { taskId: anotherId }),
    session(6, "2026-10-19T08:00Z", 30, { taskName: "Nowa nazwa" }),
    ...["cancelled", "running", "paused"].map((state, i) =>
      session(i + 7, "2026-10-13T10:00Z", 300, { state }),
    ),
    session(10, "2026-10-13T10:00Z", 300, { phase: "break" }),
    session(11, "2026-10-13T10:00Z", 999, { owner: "another" }),
  ];
  repository(t, rows);
  const report = await focusWeekSummary("owner", "2026-10-18");
  assert.equal(report.weekStart, "2026-10-12");
  assert.equal(report.weekEnd, "2026-10-19");
  assert.equal(report.days.length, 7);
  assert.equal(report.seconds, 4020);
  assert.deepEqual(
    report.days.map((day) => day.seconds),
    [1500, 2400, 60, 60, 0, 0, 0],
  );
  assert.equal(report.tasks.length, 3);
  assert.equal(report.tasks[0].taskType, "daily");
  assert.equal(
    report.tasks.find(
      (task) => task.taskType === "todo" && task.taskId === taskId,
    )!.taskName,
    "Nowa nazwa",
  );
  assert.equal(
    report.tasks.reduce((sum, task) => sum + task.seconds, 0),
    report.seconds,
  );
  assert.equal(
    report.days.reduce((sum, day) => sum + day.seconds, 0),
    report.seconds,
  );
  assert.deepEqual(await focusWeekSummary("owner", "2026-10-12"), report);
  assert.equal((await focusWeekSummary("empty", "2026-10-12")).seconds, 0);
});

test("week boundary, year boundary and both DST weeks split actual intervals in Warsaw", async () => {
  async function* saved(start: string, seconds: number) {
    yield session(1, start, seconds);
  }
  for (const day of ["2026-10-18", "2026-10-19"]) {
    const report = await aggregateFocusWeek(
      saved("2026-10-18T21:50Z", 1200),
      day,
    );
    assert.equal(report.seconds, 600);
  }
  assert.equal(focusWeek("2027-01-01").weekStart, "2026-12-28");
  for (const [day, hours] of [
    ["2026-03-29", 167],
    ["2026-10-25", 169],
  ] as const) {
    const period = focusWeek(day);
    assert.equal((+period.end - +period.start) / 3600_000, hours);
    const report = await aggregateFocusWeek(
      saved(period.start.toISOString(), hours * 3600),
      day,
    );
    assert.equal(report.seconds, hours * 3600);
    assert.equal(
      report.days.reduce((sum, d) => sum + d.seconds, 0),
      report.seconds,
    );
    assert.equal(report.days[6].seconds, (hours - 144) * 3600);
  }
  assert.equal(addCalendarDays("2026-12-31", 1), "2027-01-01");
});

test("task totals include every page, retain snapshots, exclude pauses, and isolate owner/type/id", async (t) => {
  const rows = [
    session(1, "2026-10-05T08:00Z", 1200),
    session(2, "2026-10-12T08:00Z", 1500, {
      segments: [
        {
          start: new Date("2026-10-12T08:00Z"),
          end: new Date("2026-10-12T08:10Z"),
        },
        {
          start: new Date("2026-10-12T08:20Z"),
          end: new Date("2026-10-12T08:25Z"),
        },
      ],
    }),
    session(3, "2026-10-13T08:00Z", 1200, { taskName: "Po zmianie nazwy" }),
    session(4, "2026-10-13T08:00Z", 1200, { owner: "another" }),
    session(5, "2026-10-13T08:00Z", 1200, { taskType: "daily" }),
    session(6, "2026-10-13T08:00Z", 1200, { taskId: anotherId }),
  ];
  repository(t, rows);
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Habitica unavailable");
  });
  const input = { taskId, taskType: "todo" as const, limit: 1 };
  const first = await focusTaskStatistics("owner", input, "2026-10-12");
  assert.equal(first.seconds, 2100);
  assert.equal(first.totalSeconds, 3300);
  assert.equal(first.taskName, "Po zmianie nazwy");
  assert.equal(first.sessions[0].taskName, "Po zmianie nazwy");
  let cursor = first.nextCursor;
  const ids = first.sessions.map((s) => s.id);
  while (cursor) {
    const page = await focusTaskStatistics(
      "owner",
      taskStatisticsSchema.parse({ ...input, cursor }),
      "2026-10-12",
    );
    assert.equal(page.totalSeconds, 3300);
    ids.push(...page.sessions.map((s) => s.id));
    cursor = page.nextCursor;
  }
  assert.equal(new Set(ids).size, 3);
  assert.equal(ids.length, 3);
  assert.equal(
    (await focusTaskStatistics("owner", input, "2026-10-05")).seconds,
    1200,
  );
  const empty = await focusTaskStatistics("empty", input, "2026-10-12");
  assert.equal(empty.totalSeconds, 0);
  assert.deepEqual(empty.sessions, []);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("history keyset handles tied endedAt and foreign cursors without duplicates or private records", async (t) => {
  const rows = Array.from({ length: 45 }, (_, i) =>
    session(i + 1, "2026-10-12T08:00Z", 30),
  );
  rows.push(session(99, "2026-10-12T08:00Z", 30, { owner: "another" }));
  const queries = repository(t, rows);
  let cursor: string | null = null;
  const ids: string[] = [];
  do {
    const input = taskStatisticsSchema.parse({
      taskId,
      taskType: "todo",
      limit: 20,
      ...(cursor ? { cursor } : {}),
    });
    const result = await focusTaskStatistics("owner", input, "2026-10-12");
    assert.equal(result.totalSeconds, 1350);
    for (const session of result.sessions) {
      assert.ok(session.id);
      ids.push(session.id);
    }
    cursor = result.nextCursor;
  } while (cursor);
  assert.equal(new Set(ids).size, 45);
  assert.equal(ids.length, 45);
  assert.ok(queries.every((query) => query.owner === "owner"));
  const foreign = await focusTaskStatistics(
    "another",
    { taskId, taskType: "todo", limit: 1 },
    "2026-10-12",
  );
  assert.equal(foreign.totalSeconds, 30);
});

test("expired work is reconciled once by report reads; daily contract stays consistent", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-10-18T23:00Z"),
  });
  const rows = [
    session(1, "2026-10-18T21:50Z", 0, {
      runningSince: new Date("2026-10-18T21:50Z"),
      state: "running",
      active: true,
      segments: [],
      elapsedMs: 0,
      plannedSeconds: 1200,
    }),
  ];
  repository(t, rows);
  for (let i = 0; i < 2; i++) {
    assert.equal((await focusWeekSummary("owner", "2026-10-12")).seconds, 600);
    assert.equal((await focusWeekSummary("owner", "2026-10-19")).seconds, 600);
  }
  assert.equal(rows[0].version, 2);
  const { focusSummary } = await import("./focus-service.js");
  const daily = await focusSummary("owner", "2026-10-19");
  assert.equal(daily.seconds, 600);
  assert.equal(daily.minutes, 10);
  const task = await focusTaskStatistics(
    "owner",
    { taskId, taskType: "todo", limit: 20 },
    "2026-10-19",
  );
  assert.equal(task.totalSeconds, 1200);
  assert.equal(task.sessions[0].seconds, 600);
  assert.equal(task.sessions[0].totalSeconds, 1200);
});

test("statistics query validation rejects invalid dates, task keys, page sizes and cursors", () => {
  for (const date of ["2026-02-30", "2026-13-01", "tomorrow", "2026-1-1"])
    assert.equal(focusDateSchema.safeParse(date).success, false);
  assert.ok(focusDateSchema.safeParse("2028-02-29").success);
  for (const patch of [
    { taskType: "habit" },
    { taskId: "bad" },
    { limit: 0 },
    { limit: 101 },
    { cursor: "bad" },
  ]) {
    assert.equal(
      taskStatisticsSchema.safeParse({ taskId, taskType: "todo", ...patch })
        .success,
      false,
    );
  }
});

test("authenticated routes enforce auth, validate queries, return empty reports and propagate read failures", async (t) => {
  t.mock.method(
    User,
    "exists",
    async () => ({ _id: "000000000000000000000001" }) as any,
  );
  repository(t, []);
  const app = express();
  app.use("/api/focus", focusRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}/api/focus`;
  const headers = {
    Authorization: `Bearer ${jwt.sign({ userId: "000000000000000000000001" }, process.env.JWT_SECRET!)}`,
  };
  assert.equal((await fetch(`${base}/week`)).status, 401);
  assert.equal(
    (await fetch(`${base}/week?date=2026-02-30`, { headers })).status,
    400,
  );
  assert.equal(
    (await fetch(`${base}/task?taskType=todo&taskId=bad`, { headers })).status,
    400,
  );
  const response = await fetch(`${base}/week?date=2026-10-12`, { headers });
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as { days: unknown[] }).days.length, 7);
  t.mock.method(FocusSession, "findOne", () => {
    throw new Error("storage unavailable");
  });
  assert.equal((await fetch(`${base}/week`, { headers })).status, 502);
});

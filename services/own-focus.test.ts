import assert from "node:assert/strict";
import { test } from "node:test";
import { FocusSession } from "../models/FocusSession.js";
import { MyTaskBoard } from "../models/MyTaskBoard.js";
import { MyTaskCard } from "../models/MyTaskCard.js";
import { User } from "../models/User.js";
import { query } from "../testing/unit-fixtures.js";
import {
  startFocus,
  changeFocus,
  reconcileFocus,
  publicSession,
  focusSummary,
} from "./focus-service.js";
import { aggregateFocusWeek } from "./focus-statistics.js";

const taskId = "00000000-0000-4000-8000-000000000001";
const input = {
  taskId,
  taskType: "own" as const,
  phase: "work" as const,
  operationId: taskId,
};
const record = () => ({
  _id: "session",
  owner: "owner",
  ...input,
  taskName: "Task",
  state: "running",
  active: true,
  runningSince: new Date(),
  plannedSeconds: 1500,
  elapsedMs: 0,
  segments: [],
  version: 0,
  operationIds: [],
  createdAt: new Date(),
});

test("own focus takes the board lock, rejects completed or missing cards and uses legacy duration defaults", async (t) => {
  let active: any = null;
  const user = t.mock.method(User, "findById", () => query({}));
  t.mock.method(FocusSession, "init", async () => FocusSession);
  t.mock.method(MyTaskBoard, "init", async () => MyTaskBoard);
  t.mock.method(MyTaskCard, "init", async () => MyTaskCard);
  t.mock.method(MyTaskBoard, "updateOne", async () => ({}) as any);
  const board = { completedColumnId: null as string | null };
  t.mock.method(MyTaskBoard, "findOneAndUpdate", () => query(board));
  t.mock.method(MyTaskBoard.db, "transaction", async (fn: any) => fn("lock"));
  const card = t.mock.method(MyTaskCard, "findOne", () =>
    query({ title: "Snapshot", columnId: "todo" }),
  );
  t.mock.method(FocusSession, "findOne", (filter: any) =>
    query(filter.phase === "work" ? { taskName: "Previous snapshot" } : active),
  );
  const exists = t.mock.method(FocusSession, "exists", async () => null);
  const create = t.mock.method(
    FocusSession,
    "create",
    async (value: any, options: any) => {
      if (Array.isArray(value)) {
        assert.equal(options.session, "lock");
        active = { ...record(), ...value[0] };
      } else active = { ...record(), ...value };
      return active;
    },
  );
  for (const account of [
    {},
    { habiticaPreferences: {} },
    { habiticaPreferences: { pomodoro: {} } },
  ]) {
    user.mock.mockImplementation(() => query(account));
    active = null;
    const work = await startFocus("owner", input);
    assert.equal(work.session!.plannedSeconds, 1500);
    assert.equal(work.session!.taskName, "Snapshot");
    active = null;
    const rest = await startFocus("owner", {
      ...input,
      phase: "break",
      previousSessionId: "previous",
    });
    assert.equal(rest.session!.plannedSeconds, 300);
    assert.equal(rest.session!.taskName, "Previous snapshot");
  }
  active = null;
  board.completedColumnId = "todo";
  await assert.rejects(startFocus("owner", input), /już ukończona/);
  board.completedColumnId = null;
  card.mock.mockImplementation(() => query(null));
  await assert.rejects(startFocus("owner", input), /Karta nie jest dostępna/);
  user.mock.mockImplementation(() => query(null));
  await assert.rejects(startFocus("owner", input), /Nie znaleziono konta/);
  user.mock.mockImplementation(() => query({}));
  active = record();
  let calls = 0;
  exists.mock.mockImplementation(async () =>
    ++calls === 1 ? null : ({ _id: "exists" } as any),
  );
  assert.equal((await startFocus("owner", input)).session!.id, "session");
  calls = 0;
  exists.mock.mockImplementation(async () =>
    ++calls === 2 ? ({ _id: "other-operation" } as any) : null,
  );
  await assert.rejects(startFocus("owner", input), /Na koncie trwa już sesja/);
  active = null;
  exists.mock.mockImplementation(async () => null);
  t.mock.method(FocusSession, "findOne", () => query(null));
  await assert.rejects(
    startFocus("owner", {
      ...input,
      phase: "break",
      previousSessionId: "missing",
    }),
    /Przerwę możesz rozpocząć/,
  );
  await assert.rejects(
    startFocus("owner", { ...input, phase: "break" }),
    /Przerwę możesz rozpocząć/,
  );
  assert.equal(create.mock.callCount(), 6);
});

test("focus rejects actions incompatible with the current phase and accepts a concurrent identical action receipt", async (t) => {
  const session: any = record();
  t.mock.method(FocusSession, "findOne", () => query(session));
  const exists = t.mock.method(
    FocusSession,
    "exists",
    async () => ({ _id: "same-operation" }) as any,
  );
  t.mock.method(
    FocusSession,
    "updateOne",
    async () => ({ modifiedCount: 0 }) as any,
  );
  const action = { action: "pause" as const, version: 0, operationId: taskId };
  session.state = "paused";
  await assert.rejects(changeFocus("owner", "session", action), /nie pasuje/);
  session.state = "running";
  await assert.rejects(
    changeFocus("owner", "session", { ...action, action: "resume" }),
    /nie pasuje/,
  );
  assert.equal(
    (await changeFocus("owner", "session", action)).session!.id,
    "session",
  );
  exists.mock.mockImplementation(async () => null);
  await assert.rejects(
    changeFocus("owner", "session", action),
    /innym urządzeniu/,
  );
  assert.equal(publicSession(null), null);
});

test("expired reconciliation retries compare-and-swap races and zero-duration reports remain empty", async (t) => {
  const expired = {
    ...record(),
    runningSince: new Date(Date.now() - 120000),
    plannedSeconds: 1,
  };
  t.mock.method(FocusSession, "findOne", () => query(expired));
  let writes = 0;
  t.mock.method(
    FocusSession,
    "updateOne",
    async () => ({ modifiedCount: ++writes > 1 ? 1 : 0 }) as any,
  );
  assert.equal(await reconcileFocus("owner"), null);
  assert.equal(writes, 2);
  t.mock.method(FocusSession, "findOne", () => query(null));
  t.mock.method(FocusSession, "find", () =>
    query([{ ...record(), segments: [] }]),
  );
  assert.equal((await focusSummary("owner", "2026-11-23")).seconds, 0);
  async function* empty() {
    yield { taskId, taskType: "own", taskName: "Task", segments: [] };
  }
  assert.equal((await aggregateFocusWeek(empty(), "2026-11-23")).seconds, 0);
});

test("an action received after expiry finishes the phase rather than resuming or cancelling it", async (t) => {
  const expired = {
    ...record(),
    runningSince: new Date(Date.now() - 120000),
    plannedSeconds: 1,
  };
  let reads = 0;
  t.mock.method(FocusSession, "findOne", () =>
    query(++reads === 1 ? expired : null),
  );
  const update = t.mock.method(
    FocusSession,
    "updateOne",
    async () => ({ modifiedCount: 1 }) as any,
  );
  await changeFocus("owner", "session", {
    action: "resume",
    version: 0,
    operationId: taskId,
  });
  const write = (update.mock.calls[0].arguments[1] as any).$set;
  assert.equal(write.state, "finished");
  assert.equal(write.active, false);
});

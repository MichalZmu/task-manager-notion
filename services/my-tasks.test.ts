import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MyTaskBoard } from "../models/MyTaskBoard.js";
import { MyTaskCard } from "../models/MyTaskCard.js";
import { User } from "../models/User.js";
import { query } from "../testing/unit-fixtures.js";
import * as tasks from "./my-tasks.js";

const owner = "000000000000000000000001";
const columns = [
  { id: "todo", name: "To do" },
  { id: "done", name: "Done" },
];
function repository(t: TestContext, values: any = {}) {
  const board: any = {
    columns: structuredClone(columns),
    completedColumnId: null,
    set(key: string, value: any) {
      this[key] = value;
    },
    save: async () => {},
    ...values,
  };
  t.mock.method(MyTaskBoard, "init", async () => MyTaskBoard);
  t.mock.method(MyTaskCard, "init", async () => MyTaskCard);
  const update = t.mock.method(
    MyTaskBoard,
    "updateOne",
    async () => ({}) as any,
  );
  t.mock.method(MyTaskBoard.db, "transaction", async (fn: any) =>
    fn("session"),
  );
  t.mock.method(MyTaskBoard, "findOneAndUpdate", () => query(board));
  t.mock.method(MyTaskBoard, "findById", () => query(board));
  return { board, update };
}

test("board snapshots expose public columns and cards and handle missing legacy values", async (t) => {
  const { board } = repository(t);
  t.mock.method(MyTaskCard, "find", (filter: any) => {
    assert.deepEqual(filter, { owner, archivedAt: null });
    return query([
      { _id: "card", title: "Task", columnId: "todo", secret: "hidden" },
    ]);
  });
  assert.deepEqual(await tasks.getBoard(owner), {
    columns,
    completedColumnId: null,
    cards: [{ id: "card", title: "Task", columnId: "todo" }],
  });
  board.completedColumnId = "done";
  assert.equal((await tasks.getBoard(owner)).completedColumnId, "done");
  t.mock.method(MyTaskBoard, "findById", () => query(null));
  assert.deepEqual(await tasks.getBoard(owner), {
    columns: [],
    completedColumnId: null,
    cards: [],
  });
  assert.deepEqual(tasks.activeCard(owner, "card"), {
    _id: "card",
    owner,
    archivedAt: null,
  });
});

test("board writes serialize mutations, tolerate only duplicate first-insert errors and preserve failures", async (t) => {
  const { board, update } = repository(t);
  const created = await tasks.createColumn(owner, "New");
  assert.equal(created.name, "New");
  assert.match(created.id, /^[a-f0-9-]{36}$/);
  assert.equal(board.columns.at(-1).id, created.id);
  assert.deepEqual(update.mock.calls[0].arguments[0], { _id: owner });
  update.mock.mockImplementation(async () => {
    throw Object.assign(new Error("race"), { code: 11000 });
  });
  assert.equal(
    await tasks.changeBoard(owner, async (_board, session) => session),
    "session",
  );
  for (const failure of [new Error("offline"), null, { code: 11000 }]) {
    update.mock.mockImplementation(async () => {
      throw failure;
    });
    await assert.rejects(
      tasks.changeBoard(owner, async () => "unexpected"),
      (error) => error === failure,
    );
  }
});

test("column order, deletion and completion settings validate references and occupied columns", async (t) => {
  const { board } = repository(t);
  assert.deepEqual(
    await tasks.reorderColumns(owner, ["done", "todo"]),
    [...columns].reverse(),
  );
  for (const ids of [["todo"], ["todo", "foreign"]])
    await assert.rejects(tasks.reorderColumns(owner, ids), {
      code: "COLUMN_ORDER_CONFLICT",
    });
  await assert.rejects(tasks.setCompletedColumn(owner, "foreign"), {
    code: "COLUMN_NOT_FOUND",
  });
  assert.equal(await tasks.setCompletedColumn(owner, "done"), "done");
  const occupied = t.mock.method(MyTaskCard, "exists", () => query(true));
  await assert.rejects(tasks.deleteColumn(owner, "done"), {
    code: "COLUMN_NOT_EMPTY",
  });
  await assert.rejects(tasks.deleteColumn(owner, "foreign"), {
    code: "COLUMN_NOT_FOUND",
  });
  occupied.mock.mockImplementation(() => query(false));
  assert.equal(await tasks.deleteColumn(owner, "todo"), "done");
  assert.equal(await tasks.deleteColumn(owner, "done"), null);
  assert.deepEqual(board.columns, []);
  assert.equal(await tasks.setCompletedColumn(owner, null), null);
});

test("card creation, reading, moving and completion always retain owner scope", async (t) => {
  const { board } = repository(t);
  const card = { _id: "card", title: "Task", columnId: "todo" };
  t.mock.method(MyTaskCard, "create", async (rows: any, options: any) => {
    assert.equal(rows[0].owner, owner);
    assert.equal(options.session, "session");
    return [{ ...rows[0] }];
  });
  const created = await tasks.createCard(owner, "todo", "Task");
  assert.equal(created.columnId, "todo");
  assert.equal(created.title, "Task");
  await assert.rejects(tasks.createCard(owner, "foreign", "Task"), {
    code: "COLUMN_NOT_FOUND",
  });
  const read = t.mock.method(MyTaskCard, "findOne", (filter: any) => {
    assert.equal(filter.owner, owner);
    return query(card);
  });
  assert.deepEqual(await tasks.getCard(owner, "card"), {
    id: "card",
    title: "Task",
    columnId: "todo",
  });
  assert.deepEqual(await tasks.getCardFocusStatus(owner, "card"), {
    completed: false,
    completionConfigured: false,
  });
  board.completedColumnId = "todo";
  assert.deepEqual(await tasks.getCardFocusStatus(owner, "card"), {
    completed: true,
    completionConfigured: true,
  });
  t.mock.method(MyTaskBoard, "findById", () => query(null));
  assert.deepEqual(await tasks.getCardFocusStatus(owner, "card"), {
    completed: false,
    completionConfigured: false,
  });
  const move = t.mock.method(
    MyTaskCard,
    "findOneAndUpdate",
    async (filter: any, update: any) => {
      assert.deepEqual(filter, tasks.activeCard(owner, "card"));
      return { ...card, columnId: update.$set.columnId } as any;
    },
  );
  assert.equal((await tasks.moveCard(owner, "card", "done")).columnId, "done");
  const exists = t.mock.method(MyTaskCard, "exists", () => query(true));
  assert.equal((await tasks.completeCard(owner, "card")).columnId, "todo");
  board.completedColumnId = null;
  await assert.rejects(tasks.completeCard(owner, "card"), {
    code: "COMPLETED_COLUMN_UNSET",
  });
  exists.mock.mockImplementation(() => query(false));
  await assert.rejects(tasks.completeCard(owner, "card"), {
    code: "CARD_NOT_FOUND",
  });
  move.mock.mockImplementation(async () => null);
  await assert.rejects(tasks.moveCard(owner, "card", "done"), {
    code: "CARD_NOT_FOUND",
  });
  read.mock.mockImplementation(() => query(null));
  await assert.rejects(tasks.getCard(owner, "card"), {
    code: "CARD_NOT_FOUND",
  });
  await assert.rejects(tasks.getCardFocusStatus(owner, "card"), {
    code: "CARD_NOT_FOUND",
  });
});

test("archiving removes priorities once, preserves receipts and restores only into available columns", async (t) => {
  const { board } = repository(t);
  const card: any = {
    _id: "card",
    title: "Task",
    columnId: "todo",
    archivedAt: null,
    save: async () => {},
  };
  const read = t.mock.method(MyTaskCard, "findOne", () => query(card));
  const saved = t.mock.method(card, "save");
  const unpin = t.mock.method(User, "updateOne", async () => ({}) as any);
  const archived = await tasks.archiveCard(owner, "card");
  assert.equal(archived.previousColumnId, "todo");
  assert.ok(archived.archivedAt instanceof Date);
  assert.deepEqual(await tasks.archiveCard(owner, "card"), archived);
  assert.equal(saved.mock.callCount(), 1);
  assert.equal(unpin.mock.callCount(), 1);
  t.mock.method(MyTaskCard, "find", (filter: any) => {
    assert.deepEqual(filter, { owner, archivedAt: { $ne: null } });
    return query([
      card,
      { ...card, _id: "legacy", previousColumnId: undefined },
    ]);
  });
  assert.equal((await tasks.getArchive(owner))[1].previousColumnId, null);
  assert.deepEqual(await tasks.restoreCard(owner, "card"), {
    id: "card",
    title: "Task",
    columnId: "todo",
  });
  assert.equal(card.archivedAt, null);
  assert.equal(card.previousColumnId, null);
  await assert.rejects(tasks.restoreCard(owner, "card"), {
    code: "CARD_NOT_ARCHIVED",
  });
  card.archivedAt = new Date();
  card.previousColumnId = "deleted";
  await assert.rejects(tasks.restoreCard(owner, "card"), {
    code: "RESTORE_COLUMN_REQUIRED",
  });
  await assert.rejects(tasks.restoreCard(owner, "card", "foreign"), {
    code: "RESTORE_COLUMN_UNAVAILABLE",
  });
  board.columns = [];
  await assert.rejects(tasks.restoreCard(owner, "card", "done"), {
    code: "RESTORE_NO_COLUMNS",
  });
  board.columns = structuredClone(columns);
  assert.equal(
    (await tasks.restoreCard(owner, "card", "done")).columnId,
    "done",
  );
  read.mock.mockImplementation(() => query(null));
  await assert.rejects(tasks.archiveCard(owner, "card"), {
    code: "CARD_NOT_FOUND",
  });
  await assert.rejects(tasks.restoreCard(owner, "card"), {
    code: "CARD_NOT_FOUND",
  });
});

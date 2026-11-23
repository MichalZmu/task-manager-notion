import assert from "node:assert/strict";
import { test } from "node:test";
import { MyTaskBoard } from "../models/MyTaskBoard.js";
import { MyTaskCard } from "../models/MyTaskCard.js";
import { MyTaskImage } from "../models/MyTaskImage.js";
import { User } from "../models/User.js";
import { MyTasksError } from "../services/my-tasks.js";
import { query, response } from "../testing/unit-fixtures.js";
import { myTasksRouter } from "./my-tasks.routes.js";

const id = "00000000-0000-4000-8000-000000000001",
  columnId = "00000000-0000-4000-8000-000000000002";
const columns = [{ id: columnId, name: "Todo" }];
async function invoke(method: string, path: string, values: any = {}) {
  const route = (myTasksRouter as any).stack.find(
    (layer: any) => layer.route?.path === path && layer.route.methods[method],
  ).route;
  const req = {
    user: { userId: "owner" },
    params: { cardId: id, columnId, assetId: id },
    query: {},
    body: {},
    is: () => "image/jpeg",
    ...values,
  };
  const res = response();
  await route.stack.at(-1).handle(req, res, () => {});
  return res;
}

test("board endpoints validate inputs and return authenticated public data with no-store headers", async (t) => {
  const board: any = {
    columns: structuredClone(columns),
    completedColumnId: columnId,
    tagFields: [],
    set(key: string, value: any) {
      this[key] = value;
    },
    save: async () => {},
  };
  const card: any = {
    _id: id,
    title: "Task",
    columnId,
    archivedAt: new Date(),
    previousColumnId: columnId,
    save: async () => {},
  };
  t.mock.method(MyTaskBoard, "init", async () => MyTaskBoard);
  t.mock.method(MyTaskCard, "init", async () => MyTaskCard);
  t.mock.method(MyTaskImage, "init", async () => MyTaskImage);
  t.mock.method(MyTaskBoard, "updateOne", async () => ({}) as any);
  const transaction = t.mock.method(
    MyTaskBoard.db,
    "transaction",
    async (fn: any) => fn("session"),
  );
  t.mock.method(MyTaskBoard, "findOneAndUpdate", () => query(board));
  t.mock.method(MyTaskBoard, "findById", () => query(board));
  t.mock.method(MyTaskCard, "find", () => query([card]));
  t.mock.method(MyTaskCard, "findOne", () => query(card));
  t.mock.method(MyTaskCard, "findOneAndUpdate", () => query(card));
  t.mock.method(MyTaskCard, "create", async () => [card] as any);
  const exists = t.mock.method(MyTaskCard, "exists", () => query(true));
  t.mock.method(User, "updateOne", async () => ({}) as any);
  t.mock.method(MyTaskImage, "findOne", () =>
    query({ bytes: Buffer.from("image"), mime: "image/jpeg" }),
  );
  t.mock.method(
    MyTaskImage,
    "updateMany",
    async () => ({ matchedCount: 0 }) as any,
  );
  t.mock.method(MyTaskImage, "create", async () => ({}) as any);
  const cases: any[] = [
    ["get", "/", {}],
    ["get", "/fields", {}],
    ["post", "/fields", { action: "addField", name: "Team" }],
    ["post", "/columns", { name: "New" }, 201],
    ["put", "/columns/order", { columnIds: [columnId] }],
    ["put", "/completed-column", { columnId }],
    ["post", "/cards", { columnId, title: "Task" }, 201],
    ["get", "/cards/:cardId", {}],
    ["put", "/cards/:cardId/column", { columnId }],
    ["get", "/cards/:cardId/focus-status", {}],
    ["post", "/cards/:cardId/complete", {}],
    ["get", "/archive", {}],
    ["post", "/cards/:cardId/archive", {}],
    ["post", "/cards/:cardId/restore", {}],
    ["get", "/cards/:cardId/content", {}],
    [
      "put",
      "/cards/:cardId/content",
      { title: "Task", version: 0, content: { schemaVersion: 1, blocks: [] } },
    ],
    [
      "post",
      "/cards/:cardId/images",
      Buffer.from([255, 216, 255, 0, 0, 0, 255, 217]),
      201,
    ],
  ];
  for (const [method, path, body, status = 200] of cases) {
    board.columns = structuredClone(columns);
    const res = await invoke(method, path, { body });
    assert.equal(
      res.statusCode,
      status,
      `${method} ${path}: ${JSON.stringify(res.body)}`,
    );
    assert.equal(res.headers["Cache-Control"], "no-store");
  }
  const image = await invoke("get", "/cards/:cardId/images/:assetId");
  assert.equal(image.headers["Content-Type"], "image/jpeg");
  assert.equal(image.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(image.body.toString(), "image");
  card.archivedAt = new Date();
  card.previousColumnId = columnId;
  assert.equal(
    (await invoke("post", "/cards/:cardId/restore", { body: undefined }))
      .statusCode,
    200,
  );
  exists.mock.mockImplementation(() => query(false));
  assert.equal((await invoke("delete", "/columns/:columnId")).statusCode, 200);
  assert.equal((await invoke("get", "/", { user: undefined })).statusCode, 401);
  assert.equal(
    (await invoke("post", "/columns", { body: { name: " " } })).statusCode,
    400,
  );
  assert.equal(
    (
      await invoke("put", "/columns/order", {
        body: { columnIds: [columnId, columnId] },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await invoke("post", "/cards/:cardId/images", { is: () => false }))
      .statusCode,
    415,
  );
  transaction.mock.mockImplementation(async () => {
    throw new MyTasksError(409, "CONFLICT", "Changed");
  });
  assert.equal((await invoke("get", "/")).body.code, "CONFLICT");
  transaction.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.equal((await invoke("get", "/")).body.code, "BOARD_ERROR");
});

test("image body-parser errors distinguish oversized requests, unsupported compression and other errors", () => {
  const handler = (myTasksRouter as any).stack.at(-1).handle;
  for (const [type, status] of [
    ["entity.too.large", 413],
    ["encoding.unsupported", 415],
  ] as const) {
    const res = response();
    handler({ type }, {}, res, () =>
      assert.fail("Handled error was forwarded"),
    );
    assert.equal(res.statusCode, status);
  }
  const failure = new Error("other");
  let forwarded: unknown;
  handler(failure, {}, response(), (error: unknown) => (forwarded = error));
  assert.equal(forwarded, failure);
});

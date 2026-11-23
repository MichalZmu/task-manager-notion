import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MyTaskBoard } from "../models/MyTaskBoard.js";
import { MyTaskCard } from "../models/MyTaskCard.js";
import { MyTaskImage } from "../models/MyTaskImage.js";
import { query } from "../testing/unit-fixtures.js";
import {
  getCardContent,
  saveCardContent,
  uploadCardImage,
  getCardImage,
} from "./my-task-content.js";
import { IMAGE_LIMIT, PENDING_IMAGE_MS } from "./my-task-content-contract.js";
import { emptyPlanning } from "./my-task-fields-contract.js";

const asset = "00000000-0000-4000-8000-000000000001";
const input = {
  title: "Task",
  version: 0,
  content: { schemaVersion: 1 as const, blocks: [] },
};
function repository(t: TestContext) {
  const card: any = {
    _id: "card",
    title: "Task",
    columnId: "todo",
    contentVersion: 1,
    content: input.content,
  };
  t.mock.method(MyTaskBoard, "init", async () => MyTaskBoard);
  t.mock.method(MyTaskCard, "init", async () => MyTaskCard);
  t.mock.method(MyTaskImage, "init", async () => MyTaskImage);
  t.mock.method(MyTaskBoard, "updateOne", async () => ({}) as any);
  t.mock.method(MyTaskBoard, "findOneAndUpdate", () =>
    query({ tagFields: [] }),
  );
  t.mock.method(MyTaskBoard.db, "transaction", async (fn: any) =>
    fn("session"),
  );
  const read = t.mock.method(MyTaskCard, "findOne", (filter: any) => {
    assert.equal(filter.owner, "owner");
    return query(card);
  });
  const save = t.mock.method(MyTaskCard, "findOneAndUpdate", () => query(card));
  const exists = t.mock.method(MyTaskCard, "exists", () => query(true));
  const images = t.mock.method(
    MyTaskImage,
    "updateMany",
    async () => ({ matchedCount: 1 }) as any,
  );
  return { card, read, save, exists, images };
}

test("card details provide legacy defaults and never expose private storage fields", async (t) => {
  const { card, read } = repository(t);
  delete card.content;
  delete card.contentVersion;
  assert.deepEqual(await getCardContent("owner", "card"), {
    id: "card",
    title: "Task",
    columnId: "todo",
    version: 0,
    planning: emptyPlanning(),
    content: input.content,
  });
  card.planning = { ...emptyPlanning(), estimateMinutes: 30 };
  assert.deepEqual(
    (await getCardContent("owner", "card")).planning,
    card.planning,
  );
  read.mock.mockImplementation(() => query(null));
  await assert.rejects(getCardContent("owner", "card"), {
    code: "CARD_NOT_FOUND",
  });
});

test("versioned saves distinguish missing cards from conflicts and validate owned image references", async (t) => {
  const { save, exists, images } = repository(t);
  assert.equal((await saveCardContent("owner", "card", input)).version, 1);
  assert.equal(images.mock.callCount(), 1);
  const first = save.mock.calls[0].arguments as any[];
  assert.deepEqual(first[0].$or, [
    { contentVersion: 0 },
    { contentVersion: { $exists: false } },
  ]);
  const withImage = {
    ...input,
    version: 2,
    planning: emptyPlanning(),
    content: {
      schemaVersion: 1 as const,
      blocks: [
        { id: "image", type: "image" as const, assetId: asset },
        { id: "text", type: "text" as const, text: "hello" },
      ],
    },
  };
  await saveCardContent("owner", "card", withImage);
  assert.equal((save.mock.calls[1].arguments[0] as any).contentVersion, 2);
  const writes = images.mock.calls.slice(1);
  assert.deepEqual((writes[0].arguments[0] as any)._id, { $in: [asset] });
  assert.equal((writes[0].arguments[1] as any).$set.expiresAt, null);
  const expiry = (writes[1].arguments[1] as any).$set.expiresAt.getTime();
  assert.ok(Math.abs(expiry - Date.now() - PENDING_IMAGE_MS) < 1000);
  images.mock.mockImplementation(async () => ({ matchedCount: 0 }) as any);
  await assert.rejects(saveCardContent("owner", "card", withImage), {
    code: "INVALID_IMAGE_REFERENCE",
  });
  save.mock.mockImplementation(() => query(null));
  await assert.rejects(saveCardContent("owner", "card", input), {
    code: "CONTENT_VERSION_CONFLICT",
  });
  exists.mock.mockImplementation(() => query(null));
  await assert.rejects(saveCardContent("owner", "card", input), {
    code: "CARD_NOT_FOUND",
  });
});

test("uploads reject empty, oversized and mismatched bytes before storage, and retain owned image expiry", async (t) => {
  const { exists } = repository(t);
  for (const bytes of [undefined, "image", Buffer.alloc(0)])
    await assert.rejects(uploadCardImage("owner", "card", bytes, "image/png"), {
      code: "INVALID_IMAGE",
    });
  await assert.rejects(
    uploadCardImage(
      "owner",
      "card",
      Buffer.alloc(IMAGE_LIMIT + 1),
      "image/png",
    ),
    { code: "IMAGE_TOO_LARGE" },
  );
  const bytes = Buffer.from([255, 216, 255, 0, 0, 0, 255, 217]);
  for (const [buffer, type] of [
    [bytes, "image/png"],
    [bytes, undefined],
    [Buffer.from("html"), "image/jpeg"],
  ] as const) {
    await assert.rejects(uploadCardImage("owner", "card", buffer, type), {
      code: "INVALID_IMAGE",
    });
  }
  const create = t.mock.method(MyTaskImage, "create", async (row: any) => {
    assert.equal(row.owner, "owner");
    assert.equal(row.cardId, "card");
    assert.equal(row.mime, "image/jpeg");
    assert.equal(row.bytes, bytes);
    assert.ok(row.expiresAt.getTime() > Date.now());
    return row;
  });
  assert.match(
    await uploadCardImage("owner", "card", bytes, "image/jpeg"),
    /^[a-f0-9-]{36}$/,
  );
  assert.equal(create.mock.callCount(), 1);
  const image = { bytes, mime: "image/jpeg" };
  const read = t.mock.method(MyTaskImage, "findOne", (filter: any) => {
    assert.equal(filter.owner, "owner");
    assert.equal(filter.cardId, "card");
    assert.equal(filter._id, asset);
    assert.ok(filter.$or[1].expiresAt.$gt instanceof Date);
    return query(image);
  });
  assert.equal(await getCardImage("owner", "card", asset), image);
  read.mock.mockImplementation(() => query(null));
  await assert.rejects(getCardImage("owner", "card", asset), {
    code: "IMAGE_NOT_FOUND",
  });
  exists.mock.mockImplementation(() => query(null));
  await assert.rejects(getCardImage("owner", "card", asset), {
    code: "IMAGE_NOT_FOUND",
  });
  await assert.rejects(uploadCardImage("owner", "card", bytes, "image/jpeg"), {
    code: "CARD_NOT_FOUND",
  });
});

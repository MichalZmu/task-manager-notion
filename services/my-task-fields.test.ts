import assert from "node:assert/strict";
import { test } from "node:test";
import { MyTaskBoard } from "../models/MyTaskBoard.js";
import { MyTaskCard } from "../models/MyTaskCard.js";
import { query } from "../testing/unit-fixtures.js";
import { getTagFields, changeTagFields } from "./my-task-fields.js";
import { emptyPlanning } from "./my-task-fields-contract.js";

test("tag fields default to an empty catalog and publish only public properties", async (t) => {
  const find = t.mock.method(MyTaskBoard, "findById", () => query(null));
  assert.deepEqual(await getTagFields("owner"), []);
  find.mock.mockImplementation(() => query({}));
  assert.deepEqual(await getTagFields("owner"), []);
  find.mock.mockImplementation(() =>
    query({
      tagFields: [
        {
          id: "team",
          name: "Team",
          tags: [{ id: "a", name: "A", hidden: true }],
          hidden: true,
        },
      ],
    }),
  );
  assert.deepEqual(await getTagFields("owner"), [
    { id: "team", name: "Team", tags: [{ id: "a", name: "A" }] },
  ]);
});

test("field and tag edits validate current references and confirm destructive changes including archived cards", async (t) => {
  const board: any = {
    tagFields: [],
    set(key: string, value: any) {
      this[key] = value;
    },
    save: async () => {},
  };
  t.mock.method(MyTaskBoard, "init", async () => MyTaskBoard);
  t.mock.method(MyTaskCard, "init", async () => MyTaskCard);
  t.mock.method(MyTaskBoard, "updateOne", async () => ({}) as any);
  t.mock.method(MyTaskBoard, "findOneAndUpdate", () => query(board));
  t.mock.method(MyTaskBoard.db, "transaction", async (fn: any) => fn("lock"));
  const save = t.mock.method(board, "save");
  const [field] = await changeTagFields("owner", {
    action: "addField",
    name: "Team",
  });
  assert.equal(field.name, "Team");
  assert.match(field.id, /^[a-f0-9-]{36}$/);
  await assert.rejects(
    changeTagFields("owner", {
      action: "renameField",
      fieldId: "missing",
      name: "X",
    }),
    { code: "FIELD_NOT_FOUND" },
  );
  await changeTagFields("owner", {
    action: "renameField",
    fieldId: field.id,
    name: "Changed",
  });
  assert.equal(board.tagFields[0].name, "Changed");
  const [tagged] = await changeTagFields("owner", {
    action: "addTag",
    fieldId: field.id,
    name: "Alpha",
  });
  const tagId = tagged.tags[0].id;
  await changeTagFields("owner", {
    action: "renameTag",
    fieldId: field.id,
    tagId,
    name: "Beta",
  });
  assert.equal(board.tagFields[0].tags[0].name, "Beta");
  await assert.rejects(
    changeTagFields("owner", {
      action: "deleteTag",
      fieldId: field.id,
      tagId: "missing",
    }),
    { code: "TAG_NOT_FOUND" },
  );
  t.mock.method(MyTaskCard, "exists", () => query(true));
  for (const change of [
    { action: "deleteField" as const, fieldId: field.id },
    { action: "deleteTag" as const, fieldId: field.id, tagId },
  ]) {
    await assert.rejects(changeTagFields("owner", change), {
      code: "CONFIRM_DELETE",
    });
  }
  const planning = {
    ...emptyPlanning(),
    tags: [
      { fieldId: field.id, tagIds: [tagId, "keep"] },
      { fieldId: "another", tagIds: ["keep"] },
    ],
  };
  const card: any = {
    planning,
    set(key: string, value: any) {
      this[key] = value;
    },
    markModified: () => {},
    save: async () => {},
  };
  const legacy: any = { ...card, planning: undefined };
  t.mock.method(MyTaskCard, "find", (filter: any) => {
    assert.equal(filter.owner, "owner");
    assert.equal(filter["planning.tags.fieldId"], field.id);
    return query([card, legacy]);
  });
  await changeTagFields("owner", {
    action: "deleteTag",
    fieldId: field.id,
    tagId,
    confirm: true,
  });
  assert.deepEqual(card.planning.tags, [
    { fieldId: field.id, tagIds: ["keep"] },
    { fieldId: "another", tagIds: ["keep"] },
  ]);
  assert.deepEqual(legacy.planning, emptyPlanning());
  assert.deepEqual(board.tagFields[0].tags, []);
  await changeTagFields("owner", {
    action: "deleteField",
    fieldId: field.id,
    confirm: true,
  });
  assert.deepEqual(card.planning.tags, [
    { fieldId: "another", tagIds: ["keep"] },
  ]);
  assert.deepEqual(board.tagFields, []);
  assert.equal(save.mock.callCount(), 6);
  const [unused] = await changeTagFields("owner", {
    action: "addField",
    name: "Unused",
  });
  t.mock.method(MyTaskCard, "exists", () => query(null));
  t.mock.method(MyTaskCard, "find", () => query([]));
  assert.deepEqual(
    await changeTagFields("owner", {
      action: "deleteField",
      fieldId: unused.id,
    }),
    [],
  );
});

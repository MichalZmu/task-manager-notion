import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contentSchema,
  imageType,
  saveContentSchema,
} from "./my-task-content-contract.js";
import {
  emptyPlanning,
  planningSchema,
  fieldChangeSchema,
} from "./my-task-fields-contract.js";
import { validatePlanning, publicFields } from "./my-task-fields.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

test("card content preserves plain text, ordered lists and image references and rejects invalid payloads", () => {
  const content = {
    schemaVersion: 1,
    blocks: [
      { id: "text", type: "text", text: "<script>literal text</script>" },
      { id: "list", type: "list", style: "ordered", items: ["one", "two"] },
      { id: "image", type: "image", assetId: id },
    ],
  };
  assert.deepEqual(contentSchema.parse(content), content);
  assert.equal(
    saveContentSchema.parse({ title: "  Task  ", version: 0, content }).title,
    "Task",
  );
  for (const patch of [
    { schemaVersion: 2 },
    { owner: id },
    { blocks: [content.blocks[0], content.blocks[0]] },
    { blocks: [{ id: "bad id", type: "text", text: "" }] },
    { blocks: [{ id: "list", type: "list", style: "ordered", items: [] }] },
    { blocks: [{ id: "img", type: "image", assetId: "foreign" }] },
    {
      blocks: Array.from({ length: 201 }, (_, i) => ({
        id: String(i),
        type: "text",
        text: "",
      })),
    },
  ])
    assert.equal(
      contentSchema.safeParse({ ...content, ...patch }).success,
      false,
    );
  for (const patch of [
    { title: " " },
    { version: -1 },
    { version: 0.5 },
    { owner: id },
  ]) {
    assert.equal(
      saveContentSchema.safeParse({
        title: "Task",
        version: 0,
        content,
        ...patch,
      }).success,
      false,
    );
  }
});

test("planning checks real dates, dependent times, positive estimates and unique configured tags", () => {
  const empty = emptyPlanning();
  assert.deepEqual(planningSchema.parse(empty), empty);
  assert.notEqual(emptyPlanning().tags, empty.tags);
  const planning = {
    ...empty,
    dueDate: "2028-02-29",
    dueTime: "23:59",
    priority: "high",
    estimateMinutes: 60,
    tags: [{ fieldId: id, tagIds: [other] }],
  };
  assert.deepEqual(planningSchema.parse(planning), planning);
  for (const patch of [
    { dueTime: "10:00" },
    { dueDate: "2026-02-29" },
    { dueTime: "24:00" },
    { estimateMinutes: 0 },
    { estimateMinutes: 1.5 },
    { priority: "urgent" },
    { owner: id },
    { tags: [{ fieldId: id, tagIds: [other, other] }] },
    {
      tags: [
        { fieldId: id, tagIds: [] },
        { fieldId: id, tagIds: [] },
      ],
    },
  ]) {
    assert.equal(
      planningSchema.safeParse({ ...empty, ...patch }).success,
      false,
    );
  }
  const fields = [
    {
      id,
      name: "Team",
      tags: [{ id: other, name: "A", private: "hidden" }],
      private: "hidden",
    },
  ];
  assert.deepEqual(publicFields(fields), [
    { id, name: "Team", tags: [{ id: other, name: "A" }] },
  ]);
  validatePlanning(planningSchema.parse(planning), fields);
  validatePlanning(empty, []);
  for (const configured of [[], [{ ...fields[0], tags: [] }]]) {
    assert.throws(
      () => validatePlanning(planningSchema.parse(planning), configured),
      { code: "TAG_CONFIGURATION_CHANGED" },
    );
  }
  for (const action of [
    "addField",
    "renameField",
    "deleteField",
    "addTag",
    "renameTag",
    "deleteTag",
  ]) {
    const input: any = { action };
    if (action !== "addField") input.fieldId = id;
    if (["renameTag", "deleteTag"].includes(action)) input.tagId = other;
    if (!action.startsWith("delete")) input.name = "  Name  ";
    const parsed = fieldChangeSchema.parse(input);
    if ("name" in parsed) assert.equal(parsed.name, "Name");
    assert.equal(
      fieldChangeSchema.safeParse({ ...input, owner: id }).success,
      false,
    );
  }
});

test("image sniffing checks every structural signature rather than trusting MIME or extension", () => {
  const png = Buffer.alloc(45);
  Buffer.from("89504e470d0a1a0a", "hex").copy(png);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12);
  Buffer.from("0000000049454e44ae426082", "hex").copy(png, 33);
  assert.equal(imageType(png), "image/png");
  for (const offset of [0, 8, 12, 44]) {
    const invalid = Buffer.from(png);
    invalid[offset] ^= 1;
    assert.equal(imageType(invalid), undefined);
  }
  const jpeg = Buffer.from([255, 216, 255, 0, 0, 0, 255, 217]);
  assert.equal(imageType(jpeg), "image/jpeg");
  for (const offset of [0, 1, 2, 6, 7]) {
    const invalid = Buffer.from(jpeg);
    invalid[offset] ^= 1;
    assert.equal(imageType(invalid), undefined);
  }
  for (const format of ["VP8 ", "VP8L", "VP8X"]) {
    const webp = Buffer.alloc(20);
    webp.write("RIFF");
    webp.writeUInt32LE(12, 4);
    webp.write("WEBP", 8);
    webp.write(format, 12);
    assert.equal(imageType(webp), "image/webp");
    for (const offset of [0, 4, 8, 12]) {
      const invalid = Buffer.from(webp);
      invalid[offset] ^= 1;
      assert.equal(imageType(invalid), undefined);
    }
  }
  for (const bytes of [
    Buffer.alloc(0),
    Buffer.from("not an image"),
    png.subarray(0, 44),
  ])
    assert.equal(imageType(bytes), undefined);
});

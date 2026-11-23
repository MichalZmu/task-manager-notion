import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import TaskEvent from "../models/TaskEvent.js";
import { User } from "../models/User.js";
import { TaskOperation } from "../models/TaskOperation.js";
import { RequestLimit } from "../models/RequestLimit.js";
import { GoogleAttempt } from "../models/GoogleAttempt.js";
import { query } from "../testing/unit-fixtures.js";
process.env.DOTENV_CONFIG_PATH = join(
  tmpdir(),
  `task-manager-missing-unit-env-${process.pid}`,
);

test("audit index CLI requires an explicit database, refuses ambiguous ownership and always disconnects", async (t) => {
  const previous = process.env.AUDIT_MONGO_URI;
  t.after(() => {
    if (previous === undefined) delete process.env.AUDIT_MONGO_URI;
    else process.env.AUDIT_MONGO_URI = previous;
  });
  t.mock.method(mongoose, "connect", async () => mongoose);
  const disconnect = t.mock.method(mongoose, "disconnect", async () => {});
  const logged = t.mock.method(console, "log", () => {});
  const indexes = [User, TaskEvent, TaskOperation, RequestLimit].map((model) =>
    t.mock.method(model, "createIndexes", async () => []),
  );
  delete process.env.AUDIT_MONGO_URI;
  let path = "../scripts/prepare-audit-indexes.ts?missing";
  await assert.rejects(import(path), /explicitly selected/);
  process.env.AUDIT_MONGO_URI = "mongodb://127.0.0.1:1/unit";
  const aggregate = t.mock.method(
    User,
    "aggregate",
    async () => [{ count: 2 }] as any,
  );
  path = "../scripts/prepare-audit-indexes.ts?ambiguous";
  await assert.rejects(import(path), /Ambiguous/);
  assert.equal(disconnect.mock.callCount(), 1);
  assert.ok(indexes.every((index) => index.mock.callCount() === 0));
  aggregate.mock.mockImplementation(async () => []);
  path = "../scripts/prepare-audit-indexes.ts?success";
  await import(path);
  assert.ok(indexes.every((index) => index.mock.callCount() === 1));
  assert.equal(disconnect.mock.callCount(), 2);
  assert.match(String(logged.mock.calls[0].arguments[0]), /indexes created/);
});

test("history migration CLI requires a manifest, previews changes and applies only evidence-based assignments", async (t) => {
  const previous = process.env.AUDIT_MONGO_URI,
    argv = process.argv;
  t.after(() => {
    process.argv = argv;
    if (previous === undefined) delete process.env.AUDIT_MONGO_URI;
    else process.env.AUDIT_MONGO_URI = previous;
  });
  const directory = await mkdtemp(join(tmpdir(), "migration-unit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const owner = "000000000000000000000001",
    eventId = "000000000000000000000002";
  const file = join(directory, "manifest.json");
  await writeFile(
    file,
    JSON.stringify({
      records: [{ eventId, owner, evidence: "Evidence from original account" }],
    }),
  );
  process.argv = ["node", "migration"];
  delete process.env.AUDIT_MONGO_URI;
  let path = "../scripts/migrate-history.ts?missing";
  await assert.rejects(import(path), /manifest/);
  process.env.AUDIT_MONGO_URI = "mongodb://127.0.0.1:1/unit";
  process.argv.push("--manifest=" + file);
  t.mock.method(mongoose, "connect", async () => mongoose);
  const disconnect = t.mock.method(mongoose, "disconnect", async () => {});
  t.mock.method(TaskEvent, "findById", (id: any) => {
    assert.equal(id, eventId);
    return query({});
  });
  t.mock.method(User, "exists", async () => ({ _id: owner }) as any);
  const update = t.mock.method(
    TaskEvent,
    "updateOne",
    async (filter: any, operation: any) => {
      assert.deepEqual(filter, { _id: eventId, owner: { $exists: false } });
      assert.equal(operation.$set.owner, owner);
      return { modifiedCount: 1 } as any;
    },
  );
  t.mock.method(TaskEvent, "countDocuments", async () => 3);
  const log = t.mock.method(console, "log", () => {});
  path = "../scripts/migrate-history.ts?preview";
  await import(path);
  assert.equal(update.mock.callCount(), 0);
  assert.equal(
    JSON.parse(String(log.mock.calls[0].arguments[0])).mode,
    "preview",
  );
  process.argv.push("--apply");
  path = "../scripts/migrate-history.ts?apply";
  await import(path);
  assert.equal(update.mock.callCount(), 1);
  assert.equal(disconnect.mock.callCount(), 2);
});

test("Google index CLI reports conflicts as a failure and closes the connection", async (t) => {
  const previous = process.env.MONGO_URI,
    argv = process.argv;
  t.after(() => {
    process.argv = argv;
    process.exitCode = 0;
    if (previous === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = previous;
  });
  t.mock.method(mongoose, "connect", async () => mongoose);
  const disconnect = t.mock.method(mongoose, "disconnect", async () => {});
  t.mock.method(console, "log", () => {});
  let conflicts: any[] = [];
  t.mock.method(
    User.collection,
    "aggregate",
    () => ({ toArray: async () => conflicts }) as any,
  );
  t.mock.method(User.collection, "createIndex", async () => "created");
  t.mock.method(GoogleAttempt, "createIndexes", async () => []);
  t.mock.method(RequestLimit, "createIndexes", async () => []);
  delete process.env.MONGO_URI;
  let path = "../scripts/prepare-google-indexes.ts?missing";
  await assert.rejects(import(path), /Set MONGO_URI/);
  process.env.MONGO_URI = "mongodb://127.0.0.1:1/unit";
  process.argv = ["node", "indexes", "--apply"];
  path = "../scripts/prepare-google-indexes.ts?apply";
  await import(path);
  assert.equal(disconnect.mock.callCount(), 1);
  conflicts = [{ ids: ["a", "b"] }];
  path = "../scripts/prepare-google-indexes.ts?conflicts";
  try {
    await import(path);
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = 0;
  }
  assert.equal(disconnect.mock.callCount(), 2);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { User } from "../models/User.js";
import { GoogleAttempt } from "../models/GoogleAttempt.js";
import { RequestLimit } from "../models/RequestLimit.js";
import { prepareGoogleIndexes } from "./google-indexes.js";
import { migrateOwnership, ownershipManifest } from "./history-migration.js";

test("index preparation reports conflicts and never mutates storage in preview or conflict cases", async (t) => {
  let email: any[] = [],
    google: any[] = [];
  t.mock.method(User.collection, "aggregate", (pipeline: any, options: any) => {
    assert.equal(pipeline.at(-1).$project._id, 0);
    if (options)
      assert.deepEqual(options.collation, { locale: "en", strength: 2 });
    return { toArray: async () => (options ? email : google) } as any;
  });
  const indexes = t.mock.method(
    User.collection,
    "createIndex",
    async () => "created",
  );
  const attempts = t.mock.method(
    GoogleAttempt,
    "createIndexes",
    async () => [],
  );
  const limits = t.mock.method(RequestLimit, "createIndexes", async () => []);
  assert.deepEqual(await prepareGoogleIndexes(), {
    applied: false,
    conflicts: { email: [], google: [] },
  });
  email = [{ ids: ["a", "b"] }];
  assert.equal((await prepareGoogleIndexes(true)).applied, false);
  email = [];
  google = [{ ids: ["c", "d"] }];
  assert.equal((await prepareGoogleIndexes(true)).applied, false);
  assert.equal(indexes.mock.callCount(), 0);
  google = [];
  assert.equal((await prepareGoogleIndexes(true)).applied, true);
  assert.equal(indexes.mock.callCount(), 2);
  assert.equal(attempts.mock.callCount(), 1);
  assert.equal(limits.mock.callCount(), 1);
  assert.equal((indexes.mock.calls[1].arguments[1] as any).unique, true);
});

test("ownership migration validates evidence, preserves owned records, and previews without assignments", async () => {
  const owner = "000000000000000000000001";
  const manifest = {
    records: ["1", "2", "3", "4"].map((id) => ({
      eventId: id.padStart(24, "0"),
      owner,
      evidence: "Confirmed from ownership evidence",
    })),
  };
  assert.deepEqual(ownershipManifest.parse(manifest), manifest);
  assert.equal(
    ownershipManifest.safeParse({
      records: [manifest.records[0], manifest.records[0]],
    }).success,
    false,
  );
  assert.equal(
    ownershipManifest.safeParse({
      records: [{ ...manifest.records[0], evidence: "weak" }],
    }).success,
    false,
  );
  const assigned: string[] = [];
  const store = {
    findEvent: async (id: string) =>
      id.endsWith("1")
        ? null
        : id.endsWith("2")
          ? { owner: "existing-owner" }
          : {},
    ownerExists: async () => true,
    assign: async (id: string, account: string) => {
      assert.equal(account, owner);
      assigned.push(id);
      return 1;
    },
    unresolvedCount: async () => 7,
  };
  assert.deepEqual(await migrateOwnership(manifest, store), {
    mode: "preview",
    assignable: 2,
    assigned: 0,
    preserved: 1,
    missing: 1,
    unresolved: 7,
  });
  assert.deepEqual(assigned, []);
  assert.deepEqual(await migrateOwnership(manifest, store, true), {
    mode: "apply",
    assignable: 2,
    assigned: 2,
    preserved: 1,
    missing: 1,
    unresolved: 7,
  });
  assert.equal(assigned.length, 2);
  assert.equal(
    (
      await migrateOwnership(
        manifest,
        { ...store, ownerExists: async () => false },
        true,
      )
    ).missing,
    3,
  );
});

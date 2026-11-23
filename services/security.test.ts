import assert from "node:assert/strict";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { response } from "../testing/unit-fixtures.js";
process.env.JWT_SECRET = "unit-only-secret";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unused";
process.env.ENCRYPTION_KEY = "12345678901234567890123456789012";
const { authenticateToken } = await import("../middleware/auth.js");
const { login, register, session, emailLookup } = await import(
  "../controllers/auth.controllers.js"
);
const { requestReset, applyReset, tokenHash } = await import(
  "./password-reset.js"
);
const { encrypt, decrypt } = await import("../utils/crypto.js");
const owner = "000000000000000000000001";

test("authentication rejects malformed JWT claims, revoked sessions and storage failures", async (t) => {
  const exists = t.mock.method(
    User,
    "exists",
    async () => ({ _id: owner }) as any,
  );
  let forwarded = 0;
  const invoke = async (authorization?: string) => {
    const req: any = { headers: { authorization } };
    const res = response();
    await authenticateToken(req, res, () => {
      forwarded++;
    });
    return { req, res };
  };
  for (const header of [
    undefined,
    "Basic value",
    "Bearer",
    "Bearer a b",
    "Bearer invalid",
  ])
    assert.equal((await invoke(header)).res.statusCode, 401);
  for (const payload of [
    "string-payload",
    {},
    { userId: 1 },
    { userId: "invalid" },
    { userId: owner, sessionVersion: 1.5 },
  ]) {
    assert.equal(
      (await invoke("Bearer " + jwt.sign(payload, process.env.JWT_SECRET!))).res
        .statusCode,
      401,
    );
  }
  for (const version of [undefined, 0, 2]) {
    const payload = {
      userId: owner,
      ...(version === undefined ? {} : { sessionVersion: version }),
    };
    const { req, res } = await invoke(
      "Bearer " + jwt.sign(payload, process.env.JWT_SECRET!),
    );
    assert.equal(res.statusCode, 200);
    assert.equal(req.user.userId, owner);
    const filter = exists.mock.calls.at(-1)!.arguments[0] as any;
    assert.equal(filter._id, owner);
    if (version === 2) assert.equal(filter.sessionVersion, 2);
    else assert.equal(filter.$or.length, 2);
  }
  assert.equal(forwarded, 3);
  exists.mock.mockImplementation(async () => null);
  assert.equal(
    (
      await invoke(
        "Bearer " + jwt.sign({ userId: owner }, process.env.JWT_SECRET!),
      )
    ).res.statusCode,
    401,
  );
  exists.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.equal(
    (
      await invoke(
        "Bearer " + jwt.sign({ userId: owner }, process.env.JWT_SECRET!),
      )
    ).res.statusCode,
    503,
  );
});

test("password authentication handles legacy lookup, passwordless accounts and duplicate registration races", async (t) => {
  const account: any = {
    _id: owner,
    email: "owner@example.test",
    password: "hash",
    sessionVersion: 4,
  };
  let calls = 0;
  const find = t.mock.method(User, "findOne", async () =>
    ++calls === 1 ? null : account,
  );
  t.mock.method(bcrypt, "compare", async () => true);
  const res = response();
  await login(
    { body: { email: account.email, password: "password" } } as any,
    res,
  );
  assert.equal(res.statusCode, 200);
  assert.equal(
    (jwt.verify(res.body.token, process.env.JWT_SECRET!) as jwt.JwtPayload)
      .sessionVersion,
    4,
  );
  assert.equal(calls, 2);
  assert.equal(
    emailLookup("a+b@example.test").email.$regex,
    "^a\\+b@example\\.test$",
  );
  find.mock.mockImplementation(async () => ({
    ...account,
    password: undefined,
  }));
  const missing = response();
  await login(
    { body: { email: account.email, password: "password" } } as any,
    missing,
  );
  assert.equal(missing.statusCode, 401);
  const anon = response();
  session(anon, { _id: owner, email: account.email }, 201);
  assert.equal(anon.statusCode, 201);
  assert.equal(
    (jwt.verify(anon.body.token, process.env.JWT_SECRET!) as jwt.JwtPayload)
      .sessionVersion,
    0,
  );
  find.mock.mockImplementation(async () => null);
  t.mock.method(bcrypt, "hash", async () => "hashed");
  const save = t.mock.method(
    User.prototype,
    "save",
    async function (this: any) {
      assert.equal(this.email, "owner@example.test");
      return this;
    },
  );
  const created = response();
  await register(
    { body: { email: "OWNER@example.test", password: "password" } } as any,
    created,
  );
  assert.equal(created.statusCode, 201);
  for (const [error, expected] of [
    [Object.assign(new Error("duplicate"), { code: 11000 }), 409],
    [new Error("offline"), 500],
  ] as const) {
    save.mock.mockImplementation(async () => {
      throw error;
    });
    const failed = response();
    await register(
      { body: { email: account.email, password: "password" } } as any,
      failed,
    );
    assert.equal(failed.statusCode, expected);
  }
});

test("password resets use hashed single-use tokens, revoke sessions and clear failed deliveries atomically", async (t) => {
  const account = { _id: owner, password: "hash" };
  t.mock.method(User, "findOne", async () => account as any);
  const update = t.mock.method(User, "updateOne", async () => ({}) as any);
  const now = new Date("2026-11-23T10:00Z");
  let sent: any;
  await requestReset(
    "owner@example.test",
    "https://app.example.test/path",
    async (mail) => {
      sent = mail;
    },
    now,
  );
  const url = new URL(sent.resetUrl);
  const token = url.searchParams.get("token")!;
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(url.pathname, "/reset-password");
  assert.equal(sent.expiresInMinutes, 30);
  const write = (update.mock.calls[0].arguments as any[])[1].$set;
  assert.equal(write.resetTokenHash, tokenHash(token));
  assert.notEqual(write.resetTokenHash, token);
  assert.equal(write.resetExpiresAt.toISOString(), "2026-11-23T10:30:00.000Z");
  t.mock.method(console, "error", () => {});
  await requestReset(
    "owner@example.test",
    "https://app.example.test",
    async () => {
      throw new Error("mail offline");
    },
  );
  const cleanup = update.mock.calls.at(-1)!.arguments as any[];
  assert.ok(cleanup[0].resetTokenHash);
  assert.deepEqual(cleanup[1].$unset, { resetTokenHash: 1, resetExpiresAt: 1 });
  t.mock.method(bcrypt, "hash", async () => "new-password-hash");
  const consume = t.mock.method(
    User,
    "findOneAndUpdate",
    async (filter: any, operation: any) => {
      assert.equal(filter.resetTokenHash, tokenHash(token));
      assert.equal(filter.resetExpiresAt.$gt, now);
      assert.equal(operation.$inc.sessionVersion, 1);
      assert.equal(operation.$set.password, "new-password-hash");
      return account as any;
    },
  );
  assert.equal(await applyReset(token, "new-password", now), true);
  consume.mock.mockImplementation(async () => null);
  assert.equal(await applyReset(token, "new-password", now), false);
  t.mock.method(User, "findOne", async () => null);
  let delivered = false;
  await requestReset(
    "missing@example.test",
    "https://app.example.test",
    async () => {
      delivered = true;
    },
  );
  assert.equal(delivered, false);
});

test("encryption round-trips Unicode and empty secrets with independent initialization vectors", () => {
  for (const text of ["", "API secret", "Zażółć gęślą jaźń"]) {
    const encrypted = encrypt(text);
    assert.equal(decrypt(encrypted), text);
    assert.notEqual(encrypt(text), encrypted);
  }
  assert.throws(() => decrypt("invalid ciphertext"));
});
test("legacy encryption rejects an absent configured key instead of persisting plaintext", async () => {
  const previous = process.env.ENCRYPTION_KEY;
  try {
    delete process.env.ENCRYPTION_KEY;
    const path = "../utils/crypto.ts?missing-key";
    const unconfigured = await import(path);
    assert.throws(() => unconfigured.encrypt("private"), /Invalid key length/);
  } finally {
    process.env.ENCRYPTION_KEY = previous;
  }
});

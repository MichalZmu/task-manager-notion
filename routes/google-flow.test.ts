import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { GoogleAttempt } from "../models/GoogleAttempt.js";
import { RequestLimit } from "../models/RequestLimit.js";
import { response } from "../testing/unit-fixtures.js";
process.env.JWT_SECRET = "unit-only";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unused";
const { createGoogleRouter } = await import("./google.routes.js");
const owner = "000000000000000000000001",
  browserKey = "a".repeat(64);
const proof = { attemptId: "000000000000000000000002", browserKey };
const identity = { sub: "subject", email: "owner@example.test" };
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function setup(t: TestContext) {
  const user: any = { _id: owner, email: identity.email, password: "hash" };
  const attempt: any = {
    _id: proof.attemptId,
    nonce: "nonce",
    expiresAt: new Date(Date.now() + 60000),
    owner,
    passwordDigest: digest(user.password),
    email: identity.email,
    googleSub: identity.sub,
  };
  const indexes = t.mock.method(
    User.collection,
    "indexes",
    async () =>
      [
        { name: "google_sub_unique", unique: true },
        { name: "email_case_unique", unique: true },
      ] as any,
  );
  const limit = t.mock.method(
    RequestLimit,
    "findOneAndUpdate",
    async () => ({ count: 1 }) as any,
  );
  const find = t.mock.method(User, "findOne", async () => null);
  const account = t.mock.method(User, "findById", async () => user as any);
  const compare = t.mock.method(bcrypt, "compare", async () => true);
  const claim = t.mock.method(
    GoogleAttempt,
    "findOneAndUpdate",
    async () => attempt,
  );
  const create = t.mock.method(GoogleAttempt, "create", async (value: any) => ({
    _id: proof.attemptId,
    ...value,
  }));
  const update = t.mock.method(
    GoogleAttempt,
    "updateOne",
    async () => ({}) as any,
  );
  const createUser = t.mock.method(User, "create", async () => user);
  const updateUser = t.mock.method(User, "findOneAndUpdate", async () => user);
  const router = createGoogleRouter({
    clientId: "unit-client",
    verify: async (_credential, audience, nonce) => {
      assert.equal(audience, "unit-client");
      assert.equal(nonce, attempt.nonce);
      return identity;
    },
  });
  const invoke = async (
    path: string,
    body: any = {},
    method = "post",
    overrides: any = {},
  ) => {
    const route = (router as any).stack.find(
      (layer: any) => layer.route?.path === path && layer.route.methods[method],
    ).route;
    const req = {
      body,
      ip: "127.0.0.1",
      user: { userId: owner },
      ...overrides,
    };
    const res = response();
    await route.stack.at(-1).handle(req, res);
    return res;
  };
  return {
    user,
    attempt,
    indexes,
    limit,
    find,
    account,
    compare,
    claim,
    create,
    update,
    createUser,
    updateUser,
    invoke,
  };
}

test("Google readiness and rate limits fail closed without creating an attempt", async (t) => {
  const { invoke, indexes, limit, create } = setup(t);
  indexes.mock.mockImplementation(async () => []);
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    503,
  );
  indexes.mock.mockImplementation(
    async () => [{ name: "google_sub_unique", unique: true }] as any,
  );
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    503,
  );
  indexes.mock.mockImplementation(
    async () =>
      [
        { name: "google_sub_unique", unique: true },
        { name: "email_case_unique", unique: true },
      ] as any,
  );
  limit.mock.mockImplementation(async () => ({ count: 61 }) as any);
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    429,
  );
  limit.mock.mockImplementation(async () => {
    throw Object.assign(new Error("rate race"), { code: 11000 });
  });
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    429,
  );
  limit.mock.mockImplementation(async () => {
    throw new Error("storage");
  });
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    503,
  );
  assert.equal(create.mock.callCount(), 0);
  limit.mock.mockImplementation(async () => null);
  assert.equal((await invoke("/google/attempt", {})).statusCode, 400);
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    200,
  );
  create.mock.mockImplementation(async () => {
    throw Object.assign(new Error("duplicate"), { code: 11000 });
  });
  assert.equal(
    (await invoke("/google/attempt", { browserKey })).statusCode,
    409,
  );
});

test("Google attempts bind browser proof, account password and session version and return only public fields", async (t) => {
  const { invoke, create, user, account, compare } = setup(t);
  const login = await invoke("/google/attempt", { browserKey });
  assert.ok(login.body.nonce);
  assert.equal(login.body.browserHash, undefined);
  assert.equal(
    (create.mock.calls[0].arguments[0] as any).browserHash,
    digest(browserKey),
  );
  assert.equal(
    (await invoke("/google/link/attempt", { browserKey, password: "password" }))
      .statusCode,
    200,
  );
  assert.equal((create.mock.calls[1].arguments[0] as any).sessionVersion, 0);
  user.sessionVersion = 3;
  await invoke("/google/link/attempt", { browserKey, password: "password" });
  assert.equal((create.mock.calls[2].arguments[0] as any).sessionVersion, 3);
  compare.mock.mockImplementation(async () => false);
  assert.equal(
    (await invoke("/google/link/attempt", { browserKey, password: "wrong" }))
      .statusCode,
    401,
  );
  account.mock.mockImplementation(async () => null);
  assert.equal(
    (await invoke("/google/link/attempt", { browserKey, password: "password" }))
      .statusCode,
    401,
  );
});

test("Google verification handles existing sessions, collisions, expired claims and explicit consent", async (t) => {
  const { invoke, find, claim, attempt, user, update } = setup(t);
  const body = { ...proof, credential: "credential" };
  assert.equal(
    (await invoke("/google/verify", body)).body.status,
    "consent_required",
  );
  find.mock.mockImplementation(async () => user);
  assert.ok((await invoke("/google/verify", body)).body.token);
  assert.equal(
    (update.mock.calls.at(-1)!.arguments[1] as any).$set.stage,
    "used",
  );
  let calls = 0;
  find.mock.mockImplementation(async () => (++calls % 2 === 1 ? null : user));
  assert.equal((await invoke("/google/verify", body)).statusCode, 409);
  find.mock.mockImplementation(async () => null);
  attempt.expiresAt = new Date(0);
  assert.equal((await invoke("/google/verify", body)).statusCode, 400);
  claim.mock.mockImplementation(async () => null);
  assert.equal((await invoke("/google/verify", body)).statusCode, 400);
});

test("Google linking refuses changed passwords, emails, occupied identities and mismatched subjects", async (t) => {
  const { invoke, user, account, find, claim } = setup(t);
  const body = { ...proof, credential: "credential" };
  assert.equal(
    (await invoke("/google/link/verify", body)).body.status,
    "confirmation_required",
  );
  assert.equal((claim.mock.calls[0].arguments[0] as any).sessionVersion, 0);
  await invoke("/google/link/verify", body, "post", {
    user: { userId: owner, sessionVersion: 3 },
  });
  assert.equal((claim.mock.calls[1].arguments[0] as any).sessionVersion, 3);
  for (const patch of [
    { password: undefined },
    { password: "changed" },
    { email: "other@example.test" },
    { googleSub: "other" },
  ]) {
    account.mock.mockImplementation(async () => ({ ...user, ...patch }));
    assert.equal((await invoke("/google/link/verify", body)).statusCode, 409);
  }
  account.mock.mockImplementation(async () => null);
  assert.equal((await invoke("/google/link/verify", body)).statusCode, 409);
  account.mock.mockImplementation(async () => user);
  user.googleSub = identity.sub;
  find.mock.mockImplementation(async () => ({ _id: "another" }) as any);
  assert.equal((await invoke("/google/link/verify", body)).statusCode, 409);
  find.mock.mockImplementation(async () => user);
  assert.equal((await invoke("/google/link/verify", body)).statusCode, 200);
});

test("Google link confirmation compares password and email again and never overwrites a concurrently changed account", async (t) => {
  const { invoke, user, account, updateUser, compare } = setup(t);
  const body = { ...proof, password: "password", confirm: true };
  assert.equal((await invoke("/google/link/complete", body)).statusCode, 200);
  assert.equal(
    (updateUser.mock.calls[0].arguments[0] as any).$and[0].$or.length,
    2,
  );
  user.sessionVersion = 3;
  await invoke("/google/link/complete", body);
  assert.equal(
    (updateUser.mock.calls[1].arguments[0] as any).$and[0].sessionVersion,
    3,
  );
  updateUser.mock.mockImplementation(async () => null);
  assert.equal((await invoke("/google/link/complete", body)).statusCode, 409);
  user.email = "changed@example.test";
  assert.equal((await invoke("/google/link/complete", body)).statusCode, 409);
  user.email = identity.email;
  compare.mock.mockImplementation(async () => false);
  assert.equal((await invoke("/google/link/complete", body)).statusCode, 401);
  user.password = "changed";
  assert.equal((await invoke("/google/link/complete", body)).statusCode, 401);
  account.mock.mockImplementation(async () => null);
  assert.equal((await invoke("/google/link/complete", body)).statusCode, 401);
});

test("Google status reports account capabilities without credentials and handles deleted accounts", async (t) => {
  const { invoke, user, account } = setup(t);
  assert.deepEqual((await invoke("/google/status", {}, "get")).body, {
    connected: false,
    hasPassword: true,
  });
  user.googleSub = identity.sub;
  user.password = undefined;
  assert.deepEqual((await invoke("/google/status", {}, "get")).body, {
    connected: true,
    hasPassword: false,
  });
  account.mock.mockImplementation(async () => null);
  assert.equal((await invoke("/google/status", {}, "get")).statusCode, 401);
});

test("Google disables an unconfigured client and rejects both registration collision lookups", async (t) => {
  const previous = process.env.GOOGLE_CLIENT_ID;
  try {
    delete process.env.GOOGLE_CLIENT_ID;
    const router = createGoogleRouter();
    const route = (router as any).stack.find(
      (layer: any) => layer.route?.path === "/google/attempt",
    ).route;
    const res = response();
    await route.stack.at(-1).handle({ body: { browserKey } }, res);
    assert.equal(res.statusCode, 503);
  } finally {
    if (previous === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previous;
  }
  const { invoke, find, user } = setup(t);
  find.mock.mockImplementation(async () => user);
  assert.equal(
    (await invoke("/google/complete", { ...proof, acceptTerms: true }))
      .statusCode,
    409,
  );
  let calls = 0;
  find.mock.mockImplementation(async () => (++calls === 1 ? null : user));
  assert.equal(
    (await invoke("/google/complete", { ...proof, acceptTerms: true }))
      .statusCode,
    409,
  );
});

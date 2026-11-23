import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { RequestLimit } from "../models/RequestLimit.js";
import { query, response } from "../testing/unit-fixtures.js";
process.env.JWT_SECRET = "unit-only";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unused";
const { createPasswordRouter } = await import("./password.routes.js");
const userRouter = (await import("./user.routes.js")).default;

async function invoke(
  router: any,
  method: string,
  path: string,
  values: any = {},
) {
  const route = router.stack.find(
    (layer: any) => layer.route?.path === path && layer.route.methods[method],
  ).route;
  const req = {
    body: {},
    query: {},
    user: { userId: "owner" },
    ip: "127.0.0.1",
    ...values,
  };
  const res = response();
  await route.stack.at(-1).handle(req, res);
  return res;
}

test("password reset HTTP contract requires a trusted origin and validates both forms without a provider", async () => {
  assert.throws(
    () =>
      createPasswordRouter({
        origin: "http://untrusted.example",
        send: async () => {},
      }),
    /HTTPS/,
  );
  assert.doesNotThrow(() =>
    createPasswordRouter({
      origin: "http://localhost:4200",
      send: async () => {},
    }),
  );
  const router = createPasswordRouter();
  for (const path of ["/forgot-password", "/reset-password"])
    assert.equal((await invoke(router, "post", path)).statusCode, 400);
  assert.equal(
    (
      await invoke(router, "post", "/forgot-password", {
        body: { email: "owner@example.test" },
      })
    ).statusCode,
    503,
  );
  assert.equal(
    (
      await invoke(router, "post", "/reset-password", {
        body: { token: "a".repeat(64), password: "password" },
      })
    ).statusCode,
    503,
  );
});

test("password reset limits distinguish IP and email buckets, duplicate writes and unavailable storage", async (t) => {
  const router = createPasswordRouter({
    origin: "https://app.example.test",
    send: async () => {},
  });
  const email = { email: "owner@example.test" },
    reset = { token: "a".repeat(64), password: "password" };
  t.mock.method(User, "findOne", async () => null);
  const consume = t.mock.method(
    User,
    "findOneAndUpdate",
    async () => ({}) as any,
  );
  t.mock.method(bcrypt, "hash", async () => "hash");
  const limit = t.mock.method(
    RequestLimit,
    "findOneAndUpdate",
    async () => null,
  );
  for (const values of [
    { ip: undefined, socket: { remoteAddress: "127.0.0.1" } },
    { ip: undefined },
    { ip: "127.0.0.1" },
  ]) {
    assert.equal(
      (
        await invoke(router, "post", "/forgot-password", {
          body: email,
          ...values,
        })
      ).statusCode,
      200,
    );
  }
  assert.equal(
    (await invoke(router, "post", "/reset-password", { body: reset }))
      .statusCode,
    200,
  );
  consume.mock.mockImplementation(async () => null);
  assert.equal(
    (await invoke(router, "post", "/reset-password", { body: reset }))
      .statusCode,
    400,
  );
  limit.mock.mockImplementation(async () => ({ count: 21 }) as any);
  assert.equal(
    (await invoke(router, "post", "/forgot-password", { body: email }))
      .statusCode,
    429,
  );
  let calls = 0;
  limit.mock.mockImplementation(
    async () => ({ count: ++calls === 1 ? 1 : 6 }) as any,
  );
  assert.equal(
    (await invoke(router, "post", "/forgot-password", { body: email }))
      .statusCode,
    429,
  );
  limit.mock.mockImplementation(async () => {
    throw Object.assign(new Error("race"), { code: 11000 });
  });
  assert.equal(
    (await invoke(router, "post", "/forgot-password", { body: email }))
      .statusCode,
    429,
  );
  limit.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.equal(
    (await invoke(router, "post", "/reset-password", { body: reset }))
      .statusCode,
    503,
  );
});

test("account preferences preserve shared Habitica pins, handle empty patches and reject missing owners and accounts", async (t) => {
  let account: any = {};
  const read = t.mock.method(User, "findById", () => query(account));
  t.mock.method(User, "findByIdAndUpdate", () => query(account));
  for (const resource of [
    "/goals",
    "/habitica-preferences",
    "/statistics-layout",
  ]) {
    for (const method of ["get", "put"])
      assert.equal(
        (await invoke(userRouter, method, resource, { user: undefined }))
          .statusCode,
        401,
      );
  }
  const prefs = await invoke(userRouter, "put", "/habitica-preferences", {
    body: {},
  });
  assert.equal(prefs.statusCode, 200);
  assert.deepEqual(prefs.body.preferences.pinnedTaskIds, []);
  account = { habiticaPreferences: { pinnedTaskIds: ["legacy"] } };
  assert.deepEqual(
    (await invoke(userRouter, "get", "/habitica-preferences")).body.preferences
      .pinnedTaskIds,
    ["legacy"],
  );
  account = {
    dayPriorities: [
      { source: "own", id: "own" },
      { source: "habitica", id: "shared" },
    ],
    habiticaPreferences: { pinnedTaskIds: ["legacy"] },
  };
  assert.deepEqual(
    (await invoke(userRouter, "get", "/habitica-preferences")).body.preferences
      .pinnedTaskIds,
    ["shared"],
  );
  for (const resource of ["/goals", "/habitica-preferences"])
    assert.equal(
      (await invoke(userRouter, "put", resource, { body: { unknown: true } }))
        .statusCode,
      400,
    );
  account = null;
  assert.equal((await invoke(userRouter, "get", "/goals")).statusCode, 404);
  read.mock.mockImplementation(() => {
    throw new Error("offline");
  });
  assert.equal((await invoke(userRouter, "get", "/goals")).statusCode, 500);
});

import { mockAiStore } from '../testing/ai-fixtures.js';
import assert from "node:assert/strict";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import TaskEvent from "../models/TaskEvent.js";
import { RequestLimit } from "../models/RequestLimit.js";
process.env.JWT_SECRET ??= "audit-test-key";
process.env.NOTION_KEY ??= "unused";
process.env.NOTION_DATABASE_ID ??= "unused";
process.env.MONGO_URI ??= "mongodb://127.0.0.1:27017/unused-audit-tests";
const { historyRouter } = await import("./history.routes.js");
const authRouter = (await import("./auth.routes.js")).default;
const { createPasswordRouter } = await import("./password.routes.js");
const { statsRouter } = await import("./habitica.routes.js");
const userRouter = (await import("./user.routes.js")).default;
const A = "000000000000000000000001";
const B = "000000000000000000000002";
async function invoke(
  router: any,
  method: string,
  path: string,
  args: any = {},
) {
  const req = {
    body: args.body,
    query: args.query ?? {},
    params: args.params ?? {},
    ip: "127.0.0.1",
    headers: args.anonymous
      ? {}
      : {
          authorization: `Bearer ${jwt.sign({ userId: args.owner ?? A, sessionVersion: args.version ?? 0 }, process.env.JWT_SECRET!)}`,
        },
  };
  const res = {
    statusCode: 200,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: any) {
      this.body = body;
      return this;
    },
    cookie() {
      return this;
    },
  };
  const route = router.stack.find(
    (l: any) => l.route?.path === path && l.route.methods[method],
  );
  assert.ok(route, `Missing route ${method} ${path}`);
  for (const h of route.route.stack) {
    await h.handle(req, res, () => {});
    if (res.body !== undefined) break;
  }
  return res;
}
const chain = (rows: any) => ({
  sort() {
    return this;
  },
  select() {
    return this;
  },
  limit() {
    return this;
  },
  lean: async () => rows,
});
test("rejects malformed credentials before database or bcrypt and handles async failures", async (t) => {
  const find = t.mock.method(User, "findOne", async () => {
    throw new Error("database detail");
  });
  const hash = t.mock.method(bcrypt, "hash", async () => {
    throw new Error("must not hash");
  });
  for (const value of [
    undefined,
    null,
    {},
    [],
    "",
    { email: { $ne: null }, password: "abcdef" },
    { email: "a@example.test", password: [] },
    { email: "invalid", password: "abcdef" },
    { email: "a@example.test", password: "" },
  ]) {
    for (const path of ["/login", "/register"])
      assert.equal(
        (
          await invoke(authRouter, "post", path, {
            body: value,
            anonymous: true,
          })
        ).statusCode,
        400,
      );
  }
  assert.equal(
    (
      await invoke(authRouter, "post", "/register", {
        body: { email: "a@example.test", password: "12345" },
      })
    ).statusCode,
    400,
  );
  assert.equal(find.mock.callCount(), 0);
  assert.equal(hash.mock.callCount(), 0);
  const failure = await invoke(authRouter, "post", "/login", {
    body: { email: "a@example.test", password: "old" },
  });
  assert.equal(failure.statusCode, 500);
  assert.ok(!JSON.stringify(failure.body).includes("database detail"));
});
test("legacy short passwords can log in; wrong passwords and duplicate email have distinct controlled responses", async (t) => {
  const password = await bcrypt.hash("old", 4);
  t.mock.method(
    User,
    "findOne",
    async () =>
      ({ _id: A, email: "a@example.test", password, sessionVersion: 3 }) as any,
  );
  const login = await invoke(authRouter, "post", "/login", {
    body: { email: "a@example.test", password: "old" },
  });
  assert.equal(login.statusCode, 200);
  assert.equal(
    (jwt.verify(login.body.token, process.env.JWT_SECRET!) as any)
      .sessionVersion,
    3,
  );
  assert.equal(
    (
      await invoke(authRouter, "post", "/login", {
        body: { email: "a@example.test", password: "bad" },
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (
      await invoke(authRouter, "post", "/register", {
        body: { email: "a@example.test", password: "abcdef" },
      })
    ).statusCode,
    409,
  );
  t.mock.method(bcrypt, "compare", async () => {
    throw new Error("bcrypt internal");
  });
  assert.equal(
    (
      await invoke(authRouter, "post", "/login", {
        body: { email: "a@example.test", password: "old" },
      })
    ).statusCode,
    500,
  );
});
test("history requires a valid non-revoked session before event reads and rejects client ownership", async (t) => {
  const events = t.mock.method(TaskEvent, "findOne", () => {
    throw new Error("must not read events");
  });
  const session = t.mock.method(User, "exists", async () => null);
  assert.equal(
    (await invoke(historyRouter, "get", "/history", { anonymous: true }))
      .statusCode,
    401,
  );
  assert.equal(session.mock.callCount(), 0);
  assert.equal(
    (await invoke(historyRouter, "get", "/history")).statusCode,
    401,
  );
  assert.equal(events.mock.callCount(), 0);
  session.mock.mockImplementation(async () => ({ _id: A }) as any);
  for (const query of [
    { owner: B },
    { limit: "1x" },
    { limit: "-1" },
    { limit: "201" },
    { type: ["daily"] },
    { type: "reward" },
    { start: "2026-02-30", end: "2026-03-02" },
    { start: "2026-10-20", end: "2026-10-18" },
    { cursor: "forged" },
  ])
    assert.equal(
      (await invoke(historyRouter, "get", "/history", { query })).statusCode,
      400,
    );
  assert.equal(events.mock.callCount(), 0);
});
test("history owner is retained on pages and a foreign or modified cursor cannot read storage", async (t) => {
  t.mock.method(User, "exists", async () => ({ _id: A }) as any);
  t.mock.method(TaskEvent, "findOne", (filter: any) => {
    assert.equal(filter.owner, A);
    return chain({ createdAt: new Date("2026-10-12T00:00Z") }) as any;
  });
  const rows = Array.from({ length: 3 }, (_, i) => ({
    _id: `00000000000000000000001${i}`,
    createdAt: new Date("2026-10-13T10:00Z"),
    text: `A-${i}`,
  }));
  let read = 0;
  t.mock.method(TaskEvent, "find", (filter: any) => {
    assert.equal(filter.owner, A);
    if (read++) assert.ok(filter.$or);
    return chain(rows) as any;
  });
  const first = await invoke(historyRouter, "get", "/history", {
    query: { limit: "2" },
  });
  assert.equal(first.body.count, 2);
  assert.ok(first.body.nextCursor);
  assert.equal(
    (
      await invoke(historyRouter, "get", "/history", {
        query: { limit: "2", cursor: first.body.nextCursor },
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await invoke(historyRouter, "get", "/history", {
        owner: B,
        query: { cursor: first.body.nextCursor },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await invoke(historyRouter, "get", "/history", {
        query: { type: "daily", cursor: first.body.nextCursor },
      })
    ).statusCode,
    400,
  );
  assert.equal(read, 2);
});
test("public webhook is disabled and never writes an event", async (t) => {
  const write = t.mock.method(TaskEvent, "findOneAndUpdate", () => {
    throw new Error("must not write");
  });
  assert.equal(
    (
      await invoke(statsRouter, "post", "/webhook", {
        anonymous: true,
        body: { type: "scored" },
      })
    ).statusCode,
    410,
  );
  assert.equal(write.mock.callCount(), 0);
});

test("To Do creation reads account options and writes the ordered checklist through Habitica", async (t) => {
  t.mock.method(User, "exists", async () => ({ _id: A }) as any);
  t.mock.method(User, "findById", async (owner: string) => {
    assert.equal(owner, A);
    return {
      habiticaUserId: "habitica-owner",
      habiticaApiKey: "test-only-key",
    } as any;
  });
  const tag = {
    id: "b957b020-92a9-4601-9e28-d6b0590a5aac",
    name: "Unused tag",
  };
  const payloads: unknown[] = [];
  let loseResponse = false;
  const request = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      assert.equal(
        new Headers(init.headers).get("x-api-user"),
        "habitica-owner",
      );
      const path = new URL(url).pathname;
      if (path.endsWith("/tags"))
        return Response.json({ success: true, data: [tag] });
      if (path.endsWith("/user") && init.method === "GET") {
        return Response.json({
          success: true,
          data: {
            preferences: {
              automaticAllocation: true,
              allocationMode: "taskbased",
              developerMode: true,
            },
          },
        });
      }
      assert.equal(path, "/api/v3/tasks/user");
      assert.equal(init.method, "POST");
      payloads.push(JSON.parse(init.body as string));
      if (loseResponse) throw new Error("timeout after submission");
      return Response.json({
        success: true,
        data: { id: "new-todo", type: "todo", completed: false },
      });
    },
  );

  assert.equal(
    (
      await invoke(statsRouter, "get", "/tasks/todo-options", {
        anonymous: true,
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (await invoke(statsRouter, "post", "/tasks", { anonymous: true }))
      .statusCode,
    401,
  );
  assert.equal(
    (await invoke(statsRouter, "post", "/tasks", { body: { text: "  " } }))
      .statusCode,
    400,
  );
  assert.equal(
    (
      await invoke(statsRouter, "post", "/tasks", {
        body: { text: "Task", date: "2026-02-30" },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await invoke(statsRouter, "post", "/tasks", {
        body: { text: "Task", type: "daily" },
      })
    ).statusCode,
    400,
  );
  assert.equal(request.mock.callCount(), 0);
  const options = await invoke(statsRouter, "get", "/tasks/todo-options");
  assert.deepEqual(options.body, {
    tags: [tag],
    canSetAttribute: true,
    canSetAlias: true,
  });

  const input = {
    text: "Przygotuj wyjazd",
    notes: "Plan podróży",
    priority: 1.5,
    date: "2026-11-08",
    tags: [tag.id],
    attribute: "per",
    alias: "wyjazd",
    checklist: [
      { text: "Bilety", completed: true },
      { text: "Nocleg", completed: false },
    ],
  };
  const result = await invoke(statsRouter, "post", "/tasks", { body: input });
  assert.equal(result.statusCode, 201);
  assert.deepEqual(result.body, { id: "new-todo" });
  assert.deepEqual(payloads, [{ ...input, type: "todo" }]);

  loseResponse = true;
  const uncertain = await invoke(statsRouter, "post", "/tasks", {
    body: { text: "Tylko tytuł" },
  });
  assert.equal(uncertain.statusCode, 502);
  assert.equal(uncertain.body.code, "todo_unconfirmed");
  assert.deepEqual(payloads[1], {
    text: "Tylko tytuł",
    priority: 1,
    type: "todo",
  });
  assert.equal(payloads.length, 2);
});
test("integration validation/timeout/account mismatch preserve the prior credentials, and status never returns a key", async (t) => {
  mockAiStore(t);
  t.mock.method(User, "exists", async (filter: any) =>
    "$or" in filter ? ({ _id: A } as any) : null,
  );
  const update = t.mock.method(
    User,
    "findByIdAndUpdate",
    async () =>
      ({ habiticaUserId: "00000000-0000-4000-8000-000000000003" }) as any,
  );
  const id = "00000000-0000-4000-8000-000000000003";
  const key = "00000000-0000-4000-8000-000000000004";
  for (const body of [
    {},
    { habiticaUserId: " ", habiticaApiKey: key },
    { habiticaUserId: {}, habiticaApiKey: key },
  ])
    assert.equal(
      (await invoke(userRouter, "put", "/habitica", { body })).statusCode,
      400,
    );
  const fetcher = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}", { status: 401 }),
  );
  assert.equal(
    (
      await invoke(userRouter, "put", "/habitica", {
        body: { habiticaUserId: id, habiticaApiKey: key },
      })
    ).statusCode,
    502,
  );
  fetcher.mock.mockImplementation(async () => {
    throw new Error("timeout");
  });
  assert.equal(
    (
      await invoke(userRouter, "put", "/habitica", {
        body: { habiticaUserId: id, habiticaApiKey: key },
      })
    ).statusCode,
    502,
  );
  fetcher.mock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({ success: true, data: { _id: "different" } }),
      ),
  );
  assert.equal(
    (
      await invoke(userRouter, "put", "/habitica", {
        body: { habiticaUserId: id, habiticaApiKey: key },
      })
    ).statusCode,
    502,
  );
  assert.equal(update.mock.callCount(), 0);
  fetcher.mock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ success: true, data: { _id: id } })),
  );
  const saved = await invoke(userRouter, "put", "/habitica", {
    body: { habiticaUserId: id, habiticaApiKey: key },
  });
  assert.equal(saved.body.integration.state, "connected");
  assert.ok(!JSON.stringify(saved.body).includes(key));
  t.mock.method(
    User,
    "findById",
    async () => ({ habiticaUserId: id, habiticaApiKey: key }) as any,
  );
  const status = await invoke(userRouter, "get", "/habitica");
  assert.equal(status.body.integration.state, "connected");
  assert.ok(!JSON.stringify(status.body).includes(key));
});
test("unconfigured reset is explicit and configured requests never disclose account existence", async (t) => {
  assert.equal(
    (
      await invoke(createPasswordRouter(), "post", "/forgot-password", {
        body: { email: "a@example.test" },
      })
    ).statusCode,
    503,
  );
  t.mock.method(
    RequestLimit,
    "findOneAndUpdate",
    async () => ({ count: 1 }) as any,
  );
  const find = t.mock.method(User, "findOne", async () => null);
  const sent: any[] = [];
  const router = createPasswordRouter({
    origin: "https://app.example.test",
    send: async (mail) => {
      sent.push(mail);
    },
  });
  const absent = await invoke(router, "post", "/forgot-password", {
    body: { email: "a@example.test" },
  });
  find.mock.mockImplementation(
    async () => ({ _id: A, password: "existing-password-hash" }) as any,
  );
  let update: any;
  t.mock.method(User, "updateOne", async (_q: any, value: any) => {
    update = value;
    return {} as any;
  });
  const exists = await invoke(router, "post", "/forgot-password", {
    body: { email: "a@example.test" },
  });
  assert.deepEqual(exists.body, absent.body);
  assert.equal(sent.length, 1);
  const token = new URL(sent[0].resetUrl).searchParams.get("token")!;
  assert.ok(!JSON.stringify(update).includes(token));
  assert.ok(!JSON.stringify(exists.body).includes(token));
  assert.equal(new URL(sent[0].resetUrl).origin, "https://app.example.test");
});

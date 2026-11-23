import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { response } from "../testing/unit-fixtures.js";
process.env.MONGO_URI = "mongodb://127.0.0.1:1/never-connected-unit-test";
process.env.JWT_SECRET = "unit-only";
process.env.NOTION_KEY = "unused";
process.env.NOTION_DATABASE_ID = "unused";
const cache = { conn: null as any, promise: null as any };
(globalThis as any).mongoose = cache;
const { default: connectDB } = await import("../utils/db.js");

test("database connection shares pending work, caches success and permits retry after failure", async (t) => {
  const connection = t.mock.method(
    mongoose,
    "connect",
    async (uri: any, options: any) => {
      assert.equal(uri, process.env.MONGO_URI);
      assert.equal(options.bufferCommands, false);
      return mongoose;
    },
  );
  const [first, second] = await Promise.all([connectDB(), connectDB()]);
  assert.equal(first, mongoose);
  assert.equal(second, mongoose);
  assert.equal(connection.mock.callCount(), 1);
  await connectDB();
  assert.equal(connection.mock.callCount(), 1);
  cache.conn = null;
  cache.promise = null;
  const failure = new Error("offline");
  connection.mock.mockImplementation(async () => {
    throw failure;
  });
  await assert.rejects(connectDB(), (error) => error === failure);
  assert.equal(cache.promise, null);
  connection.mock.mockImplementation(async () => mongoose);
  assert.equal(await connectDB(), mongoose);
});

test("standalone server waits for storage and closes HTTP and database connections only once", async (t) => {
  cache.conn = null;
  cache.promise = null;
  t.mock.method(mongoose, "connect", async () => mongoose);
  const disconnect = t.mock.method(mongoose, "disconnect", async () => {});
  const { default: app } = await import("../api/index.js");
  const signals = new Map<string, () => void>();
  const originalOn = process.on.bind(process);
  t.mock.method(process, "on", ((signal: string, callback: () => void) => {
    if (signal === "SIGTERM" || signal === "SIGINT") {
      signals.set(signal, callback);
      return process;
    }
    return originalOn(signal as any, callback);
  }) as any);
  let completed: Promise<void> = Promise.resolve();
  const close = t.mock.fn((callback: () => Promise<void>) => {
    completed = callback();
  });
  const listen = t.mock.method(app, "listen", ((
    port: number,
    host: string,
    callback: () => void,
  ) => {
    assert.equal(port, 3000);
    assert.equal(host, "127.0.0.1");
    callback();
    return { close };
  }) as any);
  t.mock.method(console, "log", () => {});
  const modulePath = "../server.ts?unit-success";
  await import(modulePath);
  assert.equal(listen.mock.callCount(), 1);
  assert.ok(cache.conn);
  signals.get("SIGTERM")!();
  signals.get("SIGINT")!();
  await completed;
  assert.equal(close.mock.callCount(), 1);
  assert.equal(disconnect.mock.callCount(), 1);
});

test("startup failures disconnect storage and report failure without exposing secrets", async (t) => {
  cache.conn = null;
  cache.promise = null;
  t.mock.method(mongoose, "connect", async () => {
    throw new Error("secret connection string");
  });
  const disconnect = t.mock.method(mongoose, "disconnect", async () => {});
  const error = t.mock.method(console, "error", () => {});
  try {
    const modulePath = "../server.ts?unit-failure";
    await import(modulePath);
    assert.equal(process.exitCode, 1);
    assert.equal(disconnect.mock.callCount(), 1);
    assert.equal(error.mock.calls.length, 1);
    assert.ok(
      !String(error.mock.calls[0].arguments[0]).includes(
        "secret connection string",
      ),
    );
  } finally {
    process.exitCode = 0;
  }
});

test("database configuration rejects a missing URI and initializes a fresh cache explicitly", async (t) => {
  const previousUri = process.env.MONGO_URI;
  try {
    delete process.env.MONGO_URI;
    let path = "../utils/db.ts?missing-uri";
    await assert.rejects(import(path), /MONGO_URI/);
    process.env.MONGO_URI = previousUri;
    delete (globalThis as any).mongoose;
    t.mock.method(mongoose, "connect", async () => mongoose);
    path = "../utils/db.ts?fresh-cache";
    const fresh = await import(path);
    assert.equal(await fresh.default(), mongoose);
  } finally {
    process.env.MONGO_URI = previousUri;
    (globalThis as any).mongoose = cache;
  }
  const { requireEnv } = await import("../config/env.js");
  assert.throws(
    () => requireEnv("TASK_MANAGER_MISSING_UNIT_VARIABLE"),
    /Missing env var/,
  );
});

test("API health, CORS and database middleware expose readiness and controlled connection failures", async (t) => {
  cache.conn = mongoose;
  const { default: app } = await import("../api/index.js");
  const layers = (app as any)._router.stack;
  const health = layers.find((layer: any) => layer.route?.path === "/healthz")
    .route.stack[0].handle;
  const res = response();
  health({}, res);
  assert.deepEqual(res.body, { status: "ok" });
  assert.equal(res.headers["Cache-Control"], "no-store");
  const cors = layers.find(
    (layer: any) => layer.name === "corsMiddleware",
  ).handle;
  for (const origin of [
    undefined,
    "http://localhost:4200",
    "https://untrusted.example.test",
  ]) {
    const result = response();
    result.getHeader = (key: string) => result.headers[key];
    let next = false;
    cors({ method: "GET", headers: { origin } }, result, () => {
      next = true;
    });
    assert.equal(next, true);
    if (origin === "http://localhost:4200")
      assert.equal(result.headers["Access-Control-Allow-Origin"], origin);
    if (origin === "https://untrusted.example.test")
      assert.equal(result.headers["Access-Control-Allow-Origin"], undefined);
  }
  const database = layers.find(
    (layer: any) => layer.handle.constructor.name === "AsyncFunction",
  ).handle;
  let forwarded = false;
  await database({}, response(), () => {
    forwarded = true;
  });
  assert.equal(forwarded, true);
  cache.conn = null;
  cache.promise = null;
  t.mock.method(mongoose, "connect", async () => {
    throw new Error("offline");
  });
  t.mock.method(console, "error", () => {});
  const failure = response();
  await database({}, failure, () =>
    assert.fail("Failed database must stop request"),
  );
  assert.equal(failure.statusCode, 500);
});

test("server shutdown reports a failed disconnect while retaining the shutdown deadline", async (t) => {
  cache.conn = mongoose;
  cache.promise = null;
  const { default: app } = await import("../api/index.js");
  t.mock.method(mongoose, "disconnect", async () => {
    throw new Error("shutdown failed");
  });
  let completed: Promise<void> = Promise.resolve();
  const signals = new Map<string, () => void>();
  const originalOn = process.on.bind(process);
  t.mock.method(process, "on", ((signal: string, callback: () => void) => {
    if (signal === "SIGTERM" || signal === "SIGINT") {
      signals.set(signal, callback);
      return process;
    }
    return originalOn(signal as any, callback);
  }) as any);
  t.mock.method(app, "listen", (() => ({
    close: (callback: () => Promise<void>) => {
      completed = callback();
    },
  })) as any);
  const port = process.env.PORT,
    host = process.env.HOST;
  try {
    process.env.PORT = "4555";
    process.env.HOST = "0.0.0.0";
    const path = "../server.ts?shutdown-failed";
    await import(path);
    signals.get("SIGTERM")!();
    await completed;
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = 0;
    if (port === undefined) delete process.env.PORT;
    else process.env.PORT = port;
    if (host === undefined) delete process.env.HOST;
    else process.env.HOST = host;
  }
});

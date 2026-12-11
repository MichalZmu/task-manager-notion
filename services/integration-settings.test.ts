import { mockAiStore } from '../testing/ai-fixtures.js';
import assert from "node:assert/strict";
import { test } from "node:test";
import { User } from "../models/User.js";
import { response } from "../testing/unit-fixtures.js";
import {
  updateHabiticaSettings,
  getHabiticaSettings,
} from "../controllers/user.controller.js";

const id = "00000000-0000-4000-8000-000000000001",
  key = "00000000-0000-4000-8000-000000000002";
const request: any = {
  user: { userId: "owner" },
  body: { habiticaUserId: id, habiticaApiKey: key },
};
async function invoke(handler: typeof getHabiticaSettings, req: any = request) {
  const res = response();
  await handler(req, res);
  return res;
}

test("integration settings check session, existence, uniqueness, provider identity and storage failure paths", async (t) => {
    mockAiStore(t);
  const account = { habiticaUserId: id, habiticaApiKey: key };
  const read = t.mock.method(User, "findById", async () => account as any);
  const conflict = t.mock.method(User, "exists", async () => null);
  const save = t.mock.method(
    User,
    "findByIdAndUpdate",
    async () => account as any,
  );
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify({ success: true, data: { _id: id } })),
  );
  for (const handler of [updateHabiticaSettings, getHabiticaSettings])
    assert.equal((await invoke(handler, {})).statusCode, 401);
  assert.equal(
    (await invoke(updateHabiticaSettings, { ...request, body: {} })).statusCode,
    400,
  );
  assert.equal(
    (await invoke(getHabiticaSettings)).body.integration.state,
    "connected",
  );
  assert.equal((await invoke(updateHabiticaSettings)).statusCode, 200);
  save.mock.mockImplementation(async () => null);
  assert.equal((await invoke(updateHabiticaSettings)).statusCode, 404);
  for (const failure of [
    null,
    new Error("offline"),
    Object.assign(new Error("duplicate"), { code: 11000 }),
  ]) {
    save.mock.mockImplementation(async () => {
      throw failure;
    });
    assert.equal(
      (await invoke(updateHabiticaSettings)).statusCode,
      (failure as any)?.code === 11000 ? 409 : 500,
    );
  }
  conflict.mock.mockImplementation(async () => ({ _id: "other" }) as any);
  assert.equal((await invoke(updateHabiticaSettings)).statusCode, 409);
  assert.equal(
    (await invoke(getHabiticaSettings)).body.integration.state,
    "unverified",
  );
  conflict.mock.mockImplementation(async () => null);
  for (const data of [
    { success: false, data: { id } },
    { success: true, data: { id: "other" } },
  ]) {
    fetch.mock.mockImplementation(
      async () => new Response(JSON.stringify(data)),
    );
    assert.equal((await invoke(updateHabiticaSettings)).statusCode, 502);
  }
  read.mock.mockImplementation(async () => null);
  assert.equal((await invoke(getHabiticaSettings)).statusCode, 404);
  for (const incomplete of [{}, { habiticaUserId: id }]) {
    read.mock.mockImplementation(async () => incomplete as any);
    assert.equal(
      (await invoke(getHabiticaSettings)).body.integration.state,
      "missing",
    );
  }
  read.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.equal((await invoke(getHabiticaSettings)).statusCode, 500);
});

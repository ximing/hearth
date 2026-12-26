import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { environment, hash, secret } from "../src/base.js";
import { migrate, type Db } from "../src/db.js";
import {
  returnCode,
  synchronize,
  type RecordItem,
  type SyncPort,
} from "../../harmony/entry/src/main/ets/core/Policy.ts";

test("Harmony mobile exchange and durable upload receipts against real HTTP routes", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  const env = environment.parse({
    DATABASE_URL: "postgres://unused",
    ENCRYPTION_KEY: "ef".repeat(32),
    S3_ENDPOINT: "https://files.invalid",
    S3_BUCKET: "mock",
    S3_ACCESS_KEY_ID: "fake",
    S3_SECRET_ACCESS_KEY: "fake",
    OIDC_ISSUER: "https://sso.invalid",
    OIDC_CLIENT_ID: "mock",
    OIDC_CLIENT_SECRET: "fake",
    OIDC_REDIRECT_URI: "https://api.invalid/callback",
  });
  const url = "https://files.invalid/incoming";
  let writes = 0;
  const app = buildApp(db, env, {
    async upload() {
      return url;
    },
    async verify(_key, bytes, digest) {
      assert.equal(bytes, 4096);
      assert.equal(digest, "f".repeat(32));
      assert.ok(writes > 0);
    },
    async read() {
      return "https://files.invalid/replay";
    },
    async clear() {},
    close() {},
  });
  t.after(async () => {
    await app.close();
    await pg.close();
  });
  await migrate(db);
  const owner = randomUUID();
  await db.execute(
    sql`INSERT INTO accounts(id,issuer,subject,name) VALUES(${owner},'https://sso.invalid',${owner},'林')`,
  );
  let token = "";
  for (const code of ["12345678", secret()]) {
    const verifier = secret();
    const challenge = hash(verifier);
    const digest = hash(code.length === 8 ? challenge + ":" + code : code);
    await db.execute(sql`INSERT INTO auth_codes(digest,challenge,owner,expires)
      VALUES(${digest},${challenge},${owner},now()+interval '90 seconds')`);
    const exchange = () =>
      app.inject({
        method: "POST",
        url: "/api/auth/oidc/mobile-exchange",
        payload: {
          code: returnCode("hearth://auth/callback?code=" + code),
          verifier,
        },
      });
    const res = await exchange();
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().user.id, owner);
    token = res.json().token;
    assert.equal((await exchange()).statusCode, 401);
  }
  const headers = { authorization: "Bearer " + token };
  const createSpace = await app.inject({
    method: "POST",
    url: "/api/spaces",
    headers,
    payload: { name: "家人" },
  });
  assert.equal(createSpace.statusCode, 200);
  const spaceId = createSpace.json().id;
  const item: RecordItem = {
    id: randomUUID(),
    memberIds: [],
    settingsVersion: null,
    startedAt: new Date().toISOString(),
    title: "围炉时光",
    state: "pending",
    phase: "",
    gap: false,
    durationMs: 65000,
    parts: 1,
    spaceId,
    md5: "f".repeat(32),
    sizeBytes: 4096,
  };
  let offline = true;
  const route = () => "/api/conversations/" + item.id;
  const port: SyncPort = {
    persist(row) {
      assert.equal(row.id, item.id);
    },
    hold(reason) {
      return new Error(reason);
    },
    async create(spaceId) {
      const {
        id,
        title,
        durationMs,
        startedAt,
        sizeBytes,
        md5,
        memberIds,
        settingsVersion,
      } = item;
      const res = await app.inject({
        method: "POST",
        url: "/api/conversations",
        headers,
        payload: {
          id,
          title,
          durationMs,
          startedAt,
          sizeBytes,
          md5,
          memberIds,
          settingsVersion,
          spaceId,
        },
      });
      assert.equal(res.statusCode, 200);
      return res.json();
    },
    async put(signed) {
      assert.equal(signed, url);
      if (offline) throw new Error("offline");
      writes++;
    },
    async read() {
      const res = await app.inject({ method: "GET", url: route(), headers });
      return res.statusCode === 404 ? null : res.json();
    },
    async complete() {
      const res = await app.inject({
        method: "POST",
        url: route() + "/complete",
        headers,
        payload: {},
      });
      assert.equal(res.statusCode, 200);
      return res.json();
    },
  };
  await assert.rejects(synchronize(item, port, false), /offline/);
  assert.equal(item.phase, "issued");
  offline = false;
  const saved = await synchronize(item, port, false);
  assert.equal(saved.spaceId, spaceId);
  assert.equal(saved.status, "needs_speech");
  assert.equal((await synchronize(item, port, false)).id, item.id);
  assert.equal(writes, 1);
  assert.equal(
    (await app.inject({ method: "DELETE", url: route(), headers })).statusCode,
    200,
  );
  await assert.rejects(synchronize(item, port, false), /已停止自动上传/);
  assert.equal(item.phase, "held");
  assert.equal(item.spaceId, null);
  await assert.rejects(synchronize(item, port, false));
  assert.equal(writes, 1);
});

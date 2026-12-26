import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { environment, hash, secret } from "../src/base.js";
import { migrate, type Db, rows } from "../src/db.js";
import { discardAudio } from "../src/account.js";
import { contact, revision } from "../src/notices.js";

test("public legal pages match the offline notice and do not expose authenticated routes", async (t) => {
  assert.equal(
    readFileSync(new URL("../src/notices.ts", import.meta.url), "utf8"),
    readFileSync(
      new URL(
        "../../harmony/entry/src/main/ets/core/Notices.ts",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const { app } = await setup(t);
  for (const [url, heading] of [
    ["/terms", "用户协议"],
    ["/privacy", "隐私政策"],
    ["/support", "帮助与反馈"],
  ]) {
    const page = await app.inject({ method: "GET", url });
    assert.equal(page.statusCode, 200);
    assert.match(page.headers["content-type"]!, /text\/html; charset=utf-8/);
    assert.ok(page.body.includes("<h1>" + heading + "</h1>"));
    assert.ok(page.body.includes(contact) && page.body.includes(revision));
    assert.doesNotMatch(page.body, /<script|<iframe|<img/);
    assert.equal((await app.inject({ method: "HEAD", url })).statusCode, 200);
  }
  assert.equal((await app.inject({ url: "/api/me" })).statusCode, 401);
});

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  const env = environment.parse({
    DATABASE_URL: "postgres://unused",
    ENCRYPTION_KEY: "bb".repeat(32),
    S3_ENDPOINT: "https://files.invalid",
    S3_BUCKET: "mock",
    S3_ACCESS_KEY_ID: "fake",
    S3_SECRET_ACCESS_KEY: "fake",
    OIDC_ISSUER: "https://sso.invalid",
    OIDC_CLIENT_ID: "mock",
    OIDC_CLIENT_SECRET: "fake",
    OIDC_REDIRECT_URI: "https://api.invalid/callback",
  });
  const cleared: string[] = [];
  let offline = true;
  const store = {
    async upload() {
      return "https://files.invalid/upload";
    },
    async verify() {},
    async read() {
      return "https://files.invalid/read";
    },
    async clear(key: string) {
      if (offline) throw Error("offline");
      cleared.push(key);
    },
    close() {},
  };
  const app = buildApp(db, env, store);
  t.after(async () => {
    await app.close();
    await pg.close();
  });
  await migrate(db);
  return {
    app,
    db,
    store,
    cleared,
    online() {
      offline = false;
    },
  };
}

test("closure binds current account, preserves partner and persists cleanup across failures and late PUTs", async (t) => {
  const { db, app, store, cleared, online } = await setup(t);
  await migrate(db);
  const owner = randomUUID(),
    partner = randomUUID(),
    space = randomUUID(),
    a = randomUUID(),
    b = randomUUID(),
    uncommitted = randomUUID();
  const token = secret(),
    other = secret(),
    second = secret();
  await db.execute(sql`INSERT INTO accounts(id,issuer,subject,name) VALUES
    (${owner},'https://sso.invalid','one','甲'),(${partner},'https://sso.invalid','two','乙')`);
  await db.execute(sql`INSERT INTO sessions VALUES
    (${hash(token)},${owner},now()+interval '1 hour'),
    (${hash(second)},${owner},now()+interval '1 hour'),
    (${hash(other)},${partner},now()+interval '1 hour')`);
  await db.execute(
    sql`INSERT INTO settings VALUES(${owner},gen_random_uuid(),'private')`,
  );
  await db.execute(
    sql`INSERT INTO auth_codes(digest,challenge,owner,expires) VALUES('code','test',${owner},now()+interval '2 minutes')`,
  );
  await db.execute(
    sql`INSERT INTO members(owner,name,avatar,color) VALUES(${owner},'家人','','green')`,
  );
  await db.execute(sql`INSERT INTO spaces(id,name) VALUES(${space},'测试')`);
  await db.execute(
    sql`INSERT INTO space_members VALUES(${partner},${space},1),(${owner},${space},2)`,
  );
  await db.execute(sql`INSERT INTO conversations(id,owner,title,started_at,duration_ms,member_ids,object_key,size_bytes,status,space_id,uploaded) VALUES
    (${a},${owner},'甲的录音',now(),2000,'[]','a.m4a',8000,'done',${space},true),
    (${b},${partner},'乙的录音',now(),2000,'[]','b.m4a',8000,'done',${space},true),
    (${uncommitted},${owner},'未传完',now(),2000,'[]','c.m4a',8000,'uploading',NULL,false)`);
  await db.execute(
    sql`INSERT INTO summary_history(conversation_id,source,summary) VALUES (${a},'{}','{}')`,
  );
  const close = (value: string, accountId: string, confirmation: string) =>
    app.inject({
      method: "POST",
      url: "/api/account/close",
      headers: { authorization: "Bearer " + value },
      payload: { accountId, confirmation },
    });
  const me = (value: string) =>
    app.inject({
      url: "/api/me",
      headers: { authorization: "Bearer " + value },
    });
  assert.equal((await close(secret(), owner, "注销围炉")).statusCode, 401);
  assert.equal((await close(token, partner, "注销围炉")).statusCode, 409);
  assert.equal((await close(token, owner, "")).statusCode, 400);
  assert.equal((await me(token)).statusCode, 200);
  assert.deepEqual((await close(token, owner, "注销围炉")).json(), {
    closed: true,
  });
  for (const old of [token, second])
    assert.equal((await me(old)).statusCode, 401);
  assert.equal((await me(other)).statusCode, 200);
  assert.deepEqual(
    await rows(db, sql`SELECT id,space_id,title FROM conversations`),
    [{ id: b, space_id: null, title: "乙的录音" }],
  );
  for (const table of [
    "auth_codes",
    "members",
    "settings",
    "summary_history",
    "space_members",
    "spaces",
  ]) {
    assert.equal(
      (await rows(db, sql`SELECT 1 FROM ${sql.identifier(table)}`)).length,
      0,
      table,
    );
  }
  assert.deepEqual(await rows(db, sql`SELECT id FROM accounts`), [
    { id: partner },
  ]);
  assert.equal((await rows(db, sql`SELECT 1 FROM discarded_audio`)).length, 2);
  await assert.rejects(discardAudio(db, store), /offline/);
  online();
  await db.execute(sql`UPDATE discarded_audio SET due=now()`);
  for (let i = 0; i < 2; i++) assert.ok(await discardAudio(db, store));
  assert.equal(await discardAudio(db, store), false);
  assert.deepEqual(cleared, ["a.m4a", "c.m4a"]);
  await db.execute(sql`UPDATE discarded_audio SET due=now(),sweep_after=now()`);
  for (let i = 0; i < 2; i++) assert.ok(await discardAudio(db, store));
  assert.deepEqual(cleared, ["a.m4a", "c.m4a", "a.m4a", "c.m4a"]);
  assert.equal((await rows(db, sql`SELECT 1 FROM discarded_audio`)).length, 0);
});

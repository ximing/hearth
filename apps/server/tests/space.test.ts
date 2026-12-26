import { tick } from "../src/worker.js";
import sharp from "sharp";
import { storage } from "../src/storage.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { environment, hash, secret } from "../src/base.js";
import { first, migrate, type Db } from "../src/db.js";

type User = { id: string; token: string; name: string };
const env = environment.parse({
  DATABASE_URL: "postgres://unused",
  ENCRYPTION_KEY: "cd".repeat(32),
  S3_ENDPOINT: "https://files.invalid",
  S3_BUCKET: "mock",
  S3_ACCESS_KEY_ID: "fake",
  S3_SECRET_ACCESS_KEY: "fake",
  OIDC_ISSUER: "https://sso.invalid",
  OIDC_CLIENT_ID: "mock",
  OIDC_CLIENT_SECRET: "fake",
  OIDC_REDIRECT_URI: "https://api.invalid/callback",
});

test("isolated multi-account acceptance with the real HTTP routes and in-memory PostgreSQL", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  const signed = storage(env);
  const app = buildApp(db, env, {
    async upload() {
      return "https://files.invalid/upload";
    },
    async verify() {},
    read: signed.read,
    async clear() {},
    close() {},
  });
  t.after(async () => {
    await app.close();
    signed.close();
    await pg.close();
  });
  await migrate(db);
  async function account(name: string): Promise<User> {
    const token = secret(),
      id = randomUUID();
    await db.execute(
      sql`INSERT INTO accounts(id,issuer,subject,name) VALUES(${id},'https://sso.invalid',${id},${name})`,
    );
    await db.execute(
      sql`INSERT INTO sessions(digest,owner,expires) VALUES(${hash(token)},${id},now()+interval '1 day')`,
    );
    return { token, id, name };
  }
  async function call(
    user: User,
    method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT",
    path: string,
    body?: object,
    status = 200,
  ) {
    const res = await app.inject({
      method,
      url: "/api/" + path,
      payload: body,
      headers: { authorization: "Bearer " + user.token },
    });
    assert.equal(
      res.statusCode,
      status,
      method + " " + path + " " + res.statusCode + " expected " + status,
    );
    return res.json();
  }
  const spaces = (u: User) => call(u, "GET", "spaces");
  const make = (
    u: User,
    name: string,
    conversationIds: string[] = [],
    status = 200,
  ) => call(u, "POST", "spaces", { name, conversationIds }, status);
  const invite = (u: User, id = spaceId, status = 200) =>
    call(u, "POST", "spaces/" + id + "/invite", {}, status);
  const revoke = (u: User, id = spaceId, status = 200) =>
    call(u, "DELETE", "spaces/" + id + "/invite", undefined, status);
  const join = (u: User, code: string, status = 200) =>
    call(u, "POST", "spaces/join", { code }, status);
  const preview = (u: User, code: string, status = 200) =>
    call(u, "POST", "spaces/preview", { code }, status);
  const leave = (u: User, id = spaceId, status = 200) =>
    call(u, "DELETE", "spaces/" + id, undefined, status);
  const move = (u: User, ids: string[], spaceId: string | null, status = 200) =>
    call(u, "POST", "conversations/move", { ids, spaceId }, status);
  const a = await account("甲"),
    b = await account("乙"),
    c = await account("丙");
  const create = (u: User, id: string, spaceId?: string | null) =>
    call(u, "POST", "conversations", {
      id,
      title: "周末",
      startedAt: new Date().toISOString(),
      durationMs: 1250,
      sizeBytes: 123,
      memberIds: [],
      settingsVersion: null,
      spaceId,
    });
  const complete = (u: User, id: string, status = 200) =>
    call(u, "POST", "conversations/" + id + "/complete", {}, status);
  const list = (u: User) => call(u, "GET", "conversations?shared=1");
  const read = (u: User, id: string, status = 200) =>
    call(u, "GET", "conversations/" + id, undefined, status);
  const audio = (u: User, id: string, status = 200) =>
    call(u, "GET", "conversations/" + id + "/audio", undefined, status);
  const before = randomUUID(),
    pending = randomUUID(),
    shared = randomUUID(),
    other = randomUUID();
  let spaceId = "";
  await t.test(
    "no implicit membership, authenticated and single-use codes, explicit preview, rotation and revocation",
    async () => {
      assert.equal(
        (await app.inject({ method: "GET", url: "/api/spaces" })).statusCode,
        401,
      );
      assert.deepEqual(await spaces(a), []);
      await create(a, before);
      await complete(a, before);
      const original = await make(a, "家");
      spaceId = original.id;
      assert.deepEqual(original, {
        id: spaceId,
        name: "家",
        owner: true,
        photoId: null,
        partnerName: null,
        inviteExpiresAt: null,
      });
      const firstInvite = await invite(a);
      assert.match(
        firstInvite.code,
        /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/,
      );
      assert.ok(
        Math.abs(Date.parse(firstInvite.expiresAt) - Date.now() - 86400000) <
          30000,
      );
      const stored = await first<{ digest: string }>(
        db,
        sql`SELECT digest FROM space_invites WHERE space_id=${spaceId}`,
      );
      assert.equal(stored!.digest, hash(firstInvite.code));
      await join(a, firstInvite.code, 400);
      const rotated = await invite(a);
      await join(b, firstInvite.code, 404);
      await preview(b, rotated.code);
      await revoke(a);
      await join(b, rotated.code, 404);
      const expired = await invite(a);
      await db.execute(
        sql`UPDATE space_invites SET expires=now()-interval '1 second' WHERE space_id=${spaceId}`,
      );
      await preview(b, expired.code, 404);
      await join(b, expired.code, 404);
      assert.equal((await spaces(a))[0].inviteExpiresAt, null);
      const { code, expiresAt } = await invite(a);
      assert.equal((await spaces(a))[0].inviteExpiresAt, expiresAt);
      const pasted = code.toLowerCase().match(/.{4}/g).join(" - ");
      assert.deepEqual(await preview(b, pasted), {
        name: "家",
        inviterName: a.name,
      });
      assert.deepEqual(await spaces(b), []);
      const result = await join(b, pasted);
      assert.deepEqual(result, {
        ...original,
        owner: false,
        partnerName: a.name,
      });
      assert.deepEqual(await spaces(a), [{ ...original, partnerName: b.name }]);
      await join(c, code, 404);
      await invite(a, spaceId, 409);
      await invite(b, spaceId, 404);
      await revoke(b, spaceId, 404);
      await leave(c, spaceId, 404);
      await migrate(db);
      assert.equal((await spaces(a))[0].id, spaceId);
    },
  );
  await t.test(
    "creator manages space name and photo; only the two members can fetch them",
    async () => {
      const route = "spaces/" + spaceId;
      const photo =
        "data:image/jpeg;base64," +
        (
          await sharp({
            create: {
              width: 256,
              height: 256,
              channels: 3,
              background: "#aacc44",
            },
          })
            .jpeg()
            .toBuffer()
        ).toString("base64");
      await call(b, "PATCH", route, { name: "new" }, 404);
      const updated = await call(a, "PATCH", route, { name: "围炉", photo });
      assert.equal(updated.name, "围炉");
      assert.ok(updated.photoId);
      assert.equal((await spaces(b))[0].photoId, updated.photoId);
      assert.equal(
        (await call(b, "GET", route + "/photo")).photoId,
        updated.photoId,
      );
      await call(c, "GET", route + "/photo", undefined, 404);
      await call(b, "PATCH", route, { photo: null }, 404);
      assert.equal(
        (await call(a, "PATCH", route, { photo: null })).photoId,
        null,
      );
      await call(b, "GET", route + "/photo", undefined, 404);
    },
  );
  await t.test(
    "explicit destination, no history, no unconfirmed uploads, private on foreign IDs",
    async () => {
      await read(b, before, 404);
      assert.equal(
        (await create(a, before, spaceId)).conversation.spaceId,
        null,
      );
      const privateId = randomUUID();
      await create(a, privateId, null);
      await complete(a, privateId);
      await read(b, privateId, 404);
      await create(a, pending, spaceId);
      await read(b, pending, 404);
      await audio(b, pending, 404);
      await complete(b, pending, 404);
      assert.deepEqual(await list(b), []);
      const foreign = randomUUID();
      assert.equal(
        (await create(c, foreign, spaceId)).conversation.spaceId,
        null,
      );
      await complete(c, foreign);
      await read(a, foreign, 404);
      assert.equal(
        (await create(a, shared, spaceId)).conversation.spaceId,
        spaceId,
      );
      await complete(a, shared);
      assert.equal(
        (await create(a, shared, null)).conversation.spaceId,
        spaceId,
      );
      assert.deepEqual(await call(b, "GET", "conversations"), []);
      assert.equal((await list(b)).length, 1);
      assert.equal((await list(b))[0].readOnly, true);
      assert.equal((await list(b))[0].ownerName, a.name);
      assert.equal((await read(a, shared)).readOnly, false);
      const play = new URL((await audio(b, shared)).url);
      assert.equal(play.searchParams.get("X-Amz-Expires"), "300");
      await read(c, shared, 404);
      await audio(c, shared, 404);
      await create(b, other, spaceId);
      await complete(b, other);
      assert.equal((await read(a, other)).readOnly, true);
    },
  );
  await t.test(
    "shared details reveal only per-conversation display names; partners cannot write or read settings",
    async () => {
      const member = await call(a, "POST", "members", {
        name: "妈妈",
        avatar: "🌻",
        color: "#cceeff",
      });
      await call(a, "POST", "members", {
        name: "无关成员",
        avatar: "",
        color: "#00eeee",
      });
      await call(a, "PUT", "settings/speech", {
        appKey: "unit",
        accessKeyId: "id",
        accessKeySecret: "key",
      });
      const lines = [
        {
          id: "1",
          text: "明天聊",
          startMs: 0,
          endMs: 500,
          speaker: "A",
          memberId: member.id,
          override: true,
          originalText: "私密修订前文本",
        },
      ];
      const summary = {
        views: [{ text: "明天聊", sentenceIds: ["1"] }],
        open: [],
        agreements: [],
        actions: [],
      };
      await db.execute(sql`UPDATE conversations SET sentences=${JSON.stringify(lines)}::jsonb,member_ids=${JSON.stringify([member.id])}::jsonb,
      summary=${JSON.stringify(summary)}::jsonb,error='private-error',status='done' WHERE id=${shared}`);
      const r = await read(b, shared);
      assert.equal(r.sentences[0].speakerName, member.name);
      assert.equal(r.sentences[0].memberId, null);
      assert.deepEqual(r.memberIds, []);
      assert.equal(r.error, null);
      assert.equal(r.summary.views.length, 1);
      const data = JSON.stringify([r, await list(b)]);
      for (const forbidden of [
        a.id,
        member.id,
        "无关成员",
        "私密修订前文本",
        "private-error",
        "photoId",
        "override",
        "settingsVersion",
        "summary_source",
      ])
        assert.ok(!data.includes(forbidden));
      assert.equal((await read(a, shared)).sentences[0].memberId, member.id);
      assert.deepEqual(await call(b, "GET", "members"), []);
      assert.equal((await call(b, "GET", "settings")).speechConfigured, false);
      await call(b, "GET", "members/" + member.id + "/photo", undefined, 404);
      await call(b, "PATCH", "members/" + member.id, { name: "别名" }, 404);
      const path = "conversations/" + shared;
      await call(b, "PATCH", path, { title: "非法修改" }, 404);
      await call(b, "PATCH", path, { speaker: "A", memberId: null }, 404);
      await call(b, "PATCH", path, { sentenceId: "1", text: "错误" }, 404);
      await call(b, "PATCH", path, { spaceId: null, readOnly: false }, 400);
      await call(
        b,
        "POST",
        path + "/retry",
        { settingsVersion: randomUUID() },
        404,
      );
      await complete(b, shared, 404);
      await call(b, "DELETE", path, undefined, 404);
      assert.equal((await read(a, shared)).title, "周末");
      await call(b, "DELETE", "conversations/" + other);
      await read(a, other, 404);
      await audio(a, other, 404);
    },
  );
  await t.test(
    "only the recording owner can rename it, without rescheduling work or changing its contents or order",
    async () => {
      const author = await account("录音发起人");
      const host = await account("空间创建者");
      const room = (await make(host, "测试空间")).id;
      await join(author, (await invite(host, room)).code);
      const id = randomUUID(),
        newer = randomUUID();
      const path = "conversations/" + id;
      const rename = (title: string) => call(author, "PATCH", path, { title });
      await create(author, id);
      await complete(author, id);
      await create(author, newer);
      await complete(author, newer);
      await db.execute(
        sql`UPDATE conversations SET started_at=now()-interval '1 day' WHERE id=${id}`,
      );

      await call(host, "PATCH", path, { title: "私有" }, 404);
      await call(
        { ...author, token: secret() },
        "PATCH",
        path,
        { title: "未登录" },
        401,
      );
      for (const body of [
        { title: null },
        { title: "话".repeat(201) },
        { title: "修改", spaceId: room },
        { title: "修改", sentenceId: "1", text: "覆盖" },
        { title: "修改", expectedTitle: "周末" },
      ])
        await call(author, "PATCH", path, body, 400);
      assert.equal((await read(author, id)).title, "周末");
      assert.equal(
        (await rename("  " + "题".repeat(200) + "  ")).title,
        "题".repeat(200),
      );
      assert.equal((await rename("   ")).title, "");
      assert.equal((await rename("围炉时光")).title, "围炉时光");

      await move(author, [id], room);
      await call(host, "PATCH", path, { title: "只读" }, 404);
      await call(c, "PATCH", path, { title: "旁观" }, 404);
      const lines = [
        {
          id: "1",
          text: "测试",
          speaker: "A",
          startMs: 0,
          endMs: 500,
          memberId: null,
        },
      ];
      const summary = {
        views: [{ text: "测试", sentenceIds: ["1"] }],
        open: [],
        agreements: [],
        actions: [],
      };
      await db.execute(sql`UPDATE conversations SET sentences=${JSON.stringify(lines)}::jsonb,
        summary=${JSON.stringify(summary)}::jsonb,summary_source='{"model":"test"}',
        status='done',task='mock',md5=repeat('a',32),updated_at=now()-interval '1 hour' WHERE id=${id}`);
      await db.execute(sql`INSERT INTO summary_history(conversation_id,source,summary)
        SELECT id,summary_source,summary FROM conversations WHERE id=${id}`);
      const snapshot = () =>
        first(
          db,
          sql`SELECT to_jsonb(c)-'title'-'updated_at' AS fields,
            (SELECT jsonb_agg(h) FROM summary_history h WHERE h.conversation_id=c.id) AS history
            FROM conversations c WHERE id=${id}`,
        );
      const initial = await snapshot();
      const prior = await read(author, id);
      const result = await rename("  新主题  ");
      assert.notEqual(result.updatedAt, prior.updatedAt);
      assert.deepEqual(result, {
        ...prior,
        title: "新主题",
        updatedAt: result.updatedAt,
      });
      assert.deepEqual(await snapshot(), initial);
      assert.equal((await read(host, id)).readOnly, true);
      assert.equal((await list(host))[0].title, "新主题");
      const rows = await list(author);
      assert.deepEqual(
        rows.map((row: { id: string }) => row.id),
        [newer, id],
      );
      assert.equal(rows[1].title, "新主题");
      assert.equal((await create(author, id)).conversation.title, "新主题");

      await Promise.all([
        rename("修订"),
        call(author, "PATCH", path, { sentenceId: "1", text: "已校对" }),
      ]);
      const edited = await read(author, id);
      assert.equal(edited.title, "修订");
      assert.equal(edited.sentences[0].text, "已校对");
      assert.equal(edited.stale, true);
      const stale = await snapshot();
      await rename("另一设备保存");
      assert.equal((await read(author, id)).title, "另一设备保存");
      assert.deepEqual(await snapshot(), stale);
      await call(author, "DELETE", path);
      await call(author, "PATCH", path, { title: "已删除" }, 404);
      await read(host, id, 404);
    },
  );
  await t.test(
    "explicit history, per-owner atomic moves, multiple spaces and no inherited access",
    async () => {
      const privateId = randomUUID();
      await create(a, privateId);
      await complete(a, privateId);
      const foreign = randomUUID();
      await create(c, foreign);
      await complete(c, foreign);
      await make(a, "无效", [before, foreign], 404);
      assert.equal((await spaces(a)).length, 1);
      assert.equal((await read(a, before)).spaceId, null);
      const next = (await make(a, "第二个家", [before])).id;
      assert.equal((await read(a, before)).spaceName, "第二个家");
      await read(c, before, 404);
      const ticket = await invite(a, next);
      assert.deepEqual(await preview(c, ticket.code), {
        name: "第二个家",
        inviterName: a.name,
      });
      await read(c, before, 404);
      await join(c, ticket.code);
      assert.equal((await spaces(a)).length, 2);
      assert.equal((await read(c, before)).readOnly, true);
      assert.equal((await read(c, before)).spaceName, "第二个家");
      await read(c, shared, 404);
      await read(b, before, 404);
      await move(b, [shared], null, 404);
      await move(a, [], spaceId, 400);
      await move(a, [], null, 400);
      await call(
        b,
        "POST",
        "conversations",
        {
          id: shared,
          title: "ID重用",
          startedAt: new Date().toISOString(),
          durationMs: 100,
          sizeBytes: 123,
          memberIds: [],
          settingsVersion: null,
          spaceId: next,
          readOnly: false,
        },
        404,
      );
      assert.equal((await read(a, shared)).spaceId, spaceId);
      assert.equal((await read(a, shared)).title, "周末");
      await move(a, [before, privateId, foreign], spaceId, 404);
      await move(a, [before, pending], spaceId, 404);
      await move(c, [foreign], spaceId, 404);
      assert.equal((await read(c, before)).spaceId, next);
      assert.equal((await read(a, privateId)).spaceId, null);
      await move(a, [before, privateId], spaceId);
      await audio(c, before, 404);
      assert.equal((await read(b, before)).spaceId, spaceId);
      assert.equal((await read(b, privateId)).spaceId, spaceId);
      await move(a, [before, privateId], null);
      await read(b, before, 404);
      await read(b, privateId, 404);
      await move(a, [privateId], next);
      await move(c, [foreign], next);
      assert.equal((await read(a, foreign)).readOnly, true);
      await move(a, [foreign], null, 404);
      await move(c, [foreign], null);
      await read(a, foreign, 404);
      await leave(a, next);
      assert.equal((await read(a, privateId)).spaceId, null);
      await move(a, [privateId], next, 404);
      assert.equal((await read(b, shared)).spaceId, spaceId);
    },
  );
  await t.test(
    "leave while uploading, both sides lose access; rebinding never inherits past records",
    async () => {
      await leave(b, spaceId);
      await read(b, shared, 404);
      await audio(b, shared, 404);
      assert.equal((await read(a, shared)).spaceId, null);
      assert.deepEqual(await spaces(a), []);
      assert.deepEqual(await spaces(b), []);
      const next = (await make(a, "新家")).id;
      await join(c, (await invite(a, next)).code);
      await leave(b, spaceId, 404);
      assert.equal((await complete(a, pending)).spaceId, null);
      await read(c, pending, 404);
      assert.equal((await create(a, shared, next)).conversation.spaceId, null);
      const stale = randomUUID();
      assert.equal(
        (await create(a, stale, spaceId)).conversation.spaceId,
        null,
      );
      assert.equal((await create(a, stale, next)).conversation.spaceId, null);
      await complete(a, stale);
      await read(c, stale, 404);
      await read(c, shared, 404);
      const ongoing = randomUUID();
      await create(c, ongoing, next);
      await Promise.all([complete(c, ongoing), leave(a, next)]);
      await read(a, ongoing, 404);
      await audio(a, ongoing, 404);
      assert.equal((await read(c, ongoing)).spaceId, null);
    },
  );
  await t.test(
    "concurrent issuance, two simultaneous joiners, dissolution and stale invitations",
    async () => {
      const u = await account("U"),
        v = await account("V"),
        w = await account("W");
      const race = (user: User, code: string) =>
        app.inject({
          method: "POST",
          url: "/api/spaces/join",
          payload: { code },
          headers: { authorization: "Bearer " + user.token },
        });
      const first = (await make(u, "周末")).id;
      const [one, two] = await Promise.all([
        invite(u, first),
        invite(u, first),
      ]);
      const attempts = await Promise.all([
        race(v, one.code),
        race(w, two.code),
      ]);
      assert.deepEqual(attempts.map((r) => r.statusCode).sort(), [200, 404]);
      await leave(u, first);
      const second = (await make(u, "工作日")).id;
      const { code } = await invite(u, second);
      const result = await Promise.all([race(v, code), race(w, code)]);
      assert.deepEqual(result.map((r) => r.statusCode).sort(), [200, 404]);
      assert.equal([...(await spaces(v)), ...(await spaces(w))].length, 1);
      await leave(u, second);
      const third = (await make(u, "第三个")).id;
      const invite3 = await invite(u, third);
      const [winner] = await Promise.all([
        race(w, invite3.code),
        revoke(u, third),
      ]);
      assert.ok([200, 404].includes(winner.statusCode));
      assert.equal((await spaces(w)).length, winner.statusCode === 200 ? 1 : 0);
      await join(v, invite3.code, 404);
      const fourth = (await make(u, "第四个")).id;
      const stale = await invite(u, fourth);
      await leave(u, fourth);
      await join(v, stale.code, 404);
    },
  );
  await t.test(
    "parallel opposite batch moves cannot split a selection or leak on dissolution",
    async () => {
      const u = await account("A2"),
        v = await account("B2"),
        w = await account("C2");
      const first = (await make(u, "第一组")).id,
        second = (await make(u, "第二组")).id;
      await join(v, (await invite(u, first)).code);
      await join(w, (await invite(u, second)).code);
      const ids = [randomUUID(), randomUUID()];
      for (const id of ids) {
        await create(u, id);
        await complete(u, id);
      }
      await Promise.all([
        move(u, ids, first),
        move(u, [...ids].reverse(), second),
      ]);
      const current = (await read(u, ids[0])).spaceId;
      assert.equal((await read(u, ids[1])).spaceId, current);
      assert.equal((await list(v)).length + (await list(w)).length, 2);
      await Promise.all([leave(u, first), leave(u, second)]);
      assert.deepEqual(await list(v), []);
      assert.deepEqual(await list(w), []);
      for (const id of ids) assert.equal((await read(u, id)).spaceId, null);
    },
  );
  await t.test(
    "late summary completion cannot recreate sharing after the partner has left",
    async () => {
      const host = await account("发起人"),
        visitor = await account("参与者");
      const home = (await make(host, "临时分享")).id;
      await join(visitor, (await invite(host, home)).code);
      const id = randomUUID();
      await create(host, id, home);
      await complete(host, id);
      const settings = await call(host, "POST", "settings/providers", {
        label: "dummy",
        baseUrl: "https://example.invalid/v1",
        models: ["dummy"],
        apiKey: "fake",
      });
      const cfg = await call(host, "PUT", "settings/route", {
        providerId: settings.providers[0].id,
        model: "dummy",
      });
      const sentences = [
        {
          id: "1",
          speaker: "A",
          memberId: null,
          text: "我们出发",
          startMs: 0,
          endMs: 250,
        },
      ];
      await db.execute(sql`UPDATE conversations SET status='summarizing',
      sentences=${JSON.stringify(sentences)}::jsonb,due=now()-interval '10 minutes',config=${cfg.version}
      WHERE id=${id}`);
      await tick(db, Buffer.from(env.ENCRYPTION_KEY, "hex"), signed, 25, {
        submit: async () => {
          throw Error("unexpected submit");
        },
        poll: async () => {
          throw Error("unexpected poll");
        },
        chat: async () => {
          await call(host, "PATCH", "conversations/" + id, {
            title: "处理中改名",
          });
          await leave(visitor, home);
          return JSON.stringify({
            views: [],
            agreements: [],
            open: [],
            actions: [],
          });
        },
      });
      const done = await read(host, id);
      assert.equal(done.status, "done");
      assert.equal(done.title, "处理中改名");
      assert.equal(done.stale, false);
      assert.equal(done.spaceId, null);
      await read(visitor, id, 404);
      await audio(visitor, id, 404);
      const late = randomUUID();
      assert.equal(
        (await create(visitor, late, home)).conversation.spaceId,
        null,
      );
      await complete(visitor, late);
      await read(host, late, 404);
    },
  );
  await t.test(
    "space creation accepts a full-size photo together with 1,000 selections",
    async () => {
      const u = await account("大相册");
      const jpeg = await sharp({
        create: { width: 256, height: 256, channels: 3, background: "red" },
      })
        .jpeg()
        .toBuffer();
      // Pad to the size limit using valid JPEG comment segments.
      const comment = (size: number) => {
        const marker = Buffer.alloc(size, 0x20);
        marker.writeUInt16BE(0xfffe, 0);
        marker.writeUInt16BE(size - 2, 2);
        return marker;
      };
      const image = Buffer.concat([
        jpeg.subarray(0, 2),
        comment(40960),
        comment(40960 - jpeg.length),
        jpeg.subarray(2),
      ]);
      const photo = "data:image/jpeg;base64," + image.toString("base64");
      await db.execute(sql`INSERT INTO conversations(id,owner,title,started_at,duration_ms,object_key,size_bytes,uploaded,status,member_ids)
      SELECT gen_random_uuid(),${u.id},'历史',now(),100,gen_random_uuid()::text,50,true,'needs_speech','[]'::jsonb
      FROM generate_series(1, 1000)`);
      const conversationIds = (await list(u)).map((c: { id: string }) => c.id);
      assert.equal(conversationIds.length, 1000);
      const space = await call(u, "POST", "spaces", {
        name: "完整记录",
        photo,
        conversationIds,
      });
      assert.ok(space.photoId);
      assert.ok(
        (await list(u)).every(
          (c: { spaceId: string }) => c.spaceId === space.id,
        ),
      );
    },
  );
  await t.test(
    "invite attempts are rate limited per authenticated account",
    async () => {
      const user = await account("围炉成员");
      for (let i = 0; i < 20; i++) await preview(user, "A".repeat(16), 404);
      await preview(user, "A".repeat(16), 429);
      await preview(c, "A".repeat(16), 404);
    },
  );
});

test("production-shaped legacy schema migrates without losing rows; old writes preserve photo bytes and space isolation", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  t.after(() => pg.close());
  const owner = randomUUID(),
    member = randomUUID(),
    record = randomUUID();
  await pg.exec(`
   CREATE TABLE accounts(id uuid PRIMARY KEY,issuer text NOT NULL,subject text NOT NULL,name text NOT NULL,unique(issuer,subject));
   CREATE TABLE members(id uuid PRIMARY KEY,owner uuid REFERENCES accounts,name text,avatar text,color text,created timestamptz DEFAULT now());
   CREATE TABLE conversations(id uuid PRIMARY KEY,owner uuid REFERENCES accounts,started_at timestamptz,due timestamptz);
 `);
  await db.execute(
    sql`INSERT INTO accounts VALUES(${owner},'issuer','subject','旧账户')`,
  );
  await db.execute(
    sql`INSERT INTO members(id,owner,name,avatar,color) VALUES(${member},${owner},'旧成员','🐈','#ffffff')`,
  );
  await db.execute(
    sql`INSERT INTO conversations(id,owner) VALUES(${record},${owner})`,
  );
  await migrate(db);
  const legacy = await first(
    db,
    sql`SELECT m.avatar,m.photo_id AS profile,c.space_id AS destination
   FROM members m JOIN conversations c ON c.owner=m.owner WHERE m.id=${member}`,
  );
  assert.deepEqual(legacy, { avatar: "🐈", profile: null, destination: null });
  const photo = randomUUID();
  await db.execute(
    sql`UPDATE members SET photo_id=${photo},photo=${Buffer.from("sample")} WHERE id=${member}`,
  );
  await migrate(db);
  // A previous build writes only its own columns during a rollback.
  await db.execute(
    sql`UPDATE members SET name='旧版更新' WHERE id=${member} AND owner=${owner}`,
  );
  assert.deepEqual(
    await first(
      db,
      sql`SELECT name,photo_id AS profile,octet_length(photo) AS bytes FROM members WHERE id=${member}`,
    ),
    { name: "旧版更新", profile: photo, bytes: 6 },
  );
  assert.deepEqual(
    await first(db, sql`SELECT name FROM accounts WHERE id=${owner}`),
    { name: "旧账户" },
  );
});

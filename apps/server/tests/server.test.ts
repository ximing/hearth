import sharp from "sharp";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { first, migrate, type Db } from "../src/db.js";
import { environment, hash, secret, seal, unseal } from "../src/base.js";
import { tick, type AI } from "../src/worker.js";
import { parseSentences, parseSummary, render } from "../src/transcript.js";
import { publicUrl } from "../src/vendor.js";
import { readSettings } from "../src/settings.js";

const env = environment.parse({
  DATABASE_URL: "postgres://test",
  ENCRYPTION_KEY: "ab".repeat(32),
  S3_ENDPOINT: "https://files.example.org",
  S3_BUCKET: "example-audio-bucket",
  S3_ACCESS_KEY_ID: "fake",
  S3_SECRET_ACCESS_KEY: "fake",
  OIDC_ISSUER: "https://sso.example.org/realms/example",
  OIDC_CLIENT_ID: "hearth",
  OIDC_CLIENT_SECRET: "fake",
  OIDC_REDIRECT_URI: "https://hearth.example.org/api/auth/oidc/callback",
});
const key = Buffer.from(env.ENCRYPTION_KEY, "hex");
const transcript = {
  Transcription: {
    Paragraphs: [
      {
        SpeakerId: "1",
        Words: [
          { SentenceId: 1, Text: "周六", Start: 100, End: 200 },
          { SentenceId: 1, Text: "出发？", Start: 220, End: 320 },
        ],
      },
      {
        SpeakerId: "2",
        Words: [{ SentenceId: 2, Text: "好。", Start: 490, End: 720 }],
      },
    ],
  },
};
const summary = {
  views: [],
  agreements: [{ text: "周六出发", sentenceIds: ["1", "2"] }],
  open: [],
  actions: [],
};
test("encrypted settings bind each ciphertext to the owner", () => {
  const enc = seal(key, "a", { secret: "abc" });
  assert.throws(() => unseal(key, "b", enc));
  assert.deepEqual(unseal(key, "a", enc), { secret: "abc" });
  assert.throws(() => unseal(key, "a", enc.slice(0, -8) + "AAAAAAAA"));
});
test("transcript evidence and consensus", () => {
  const lines = parseSentences(transcript);
  const merged = lines.map((line) => ({ ...line, memberId: "one" }));
  assert.equal(render(summary, merged, [])!.agreements.length, 0);
  assert.equal(render(summary, merged, [])!.open.length, 1);
  assert.equal(lines[0].text, "周六出发？");
  assert.equal(lines[0].endMs, 320);
  const result = (id: string) =>
    parseSummary(
      JSON.stringify({
        ...summary,
        agreements: [{ text: "约定", sentenceIds: [id] }],
      }),
      lines,
    );
  const rejected = result("99");
  assert.equal(rejected.excerptReason, "filtered");
  assert.deepEqual(rejected.agreements, []);
  assert.deepEqual(
    render(rejected, lines, [])!.views.map((p) => p.sentenceIds),
    [["1"], ["2"]],
  );
  assert.equal(result("1").open.length, 1);
  assert.equal(result("2").agreements.length, 0);
  assert.equal(
    parseSummary(JSON.stringify(summary), lines).agreements.length,
    1,
  );
});
test("custom model URL validation", () => {
  for (const bad of [
    "http://foo.test",
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "https://user:key@example.org",
  ])
    assert.throws(() => publicUrl(bad));
  assert.equal(
    publicUrl("https://dashscope.aliyuncs.com/compatible-mode/v1").protocol,
    "https:",
  );
});

test("login, personal settings, upload, jobs, corrections, deletion and concurrency", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  await migrate(db);
  await migrate(db);
  let verified = 0,
    deleted = 0;
  const appStorage = {
    upload: async () => "https://upload.invalid",
    verify: async () => {
      verified++;
    },
    read: async () => "https://read.invalid",
    clear: async () => {
      deleted++;
    },
    close: () => {},
  };
  const app = buildApp(db, env, appStorage);
  t.after(async () => {
    await app.close();
    await pg.close();
  });
  const owner = randomUUID(),
    other = randomUUID(),
    otherToken = secret();
  await db.execute(sql`insert into accounts(id,issuer,subject,name) values
    (${owner},'https://sso.example.org/realms/example','a','Account One'),(${other},'https://sso.example.org/realms/example','b','Account Two')`);
  await db.execute(
    sql`insert into sessions(digest,owner,expires) values(${hash(otherToken)},${other},now()+interval '1 day')`,
  );
  const verifier = secret(),
    code = secret();
  const login = await app.inject({
    url: "/api/auth/oidc/start?challenge=" + hash(verifier),
  });
  assert.equal(login.statusCode, 302);
  assert.match(login.headers.location!, /code_challenge_method=S256/);
  await db.execute(
    sql`insert into auth_codes(digest,challenge,owner,expires) values(${hash(code)},${hash(verifier)},${owner},now()+interval '1 minute')`,
  );
  let token = "";
  async function api(
    method: any,
    path: string,
    body?: any,
    status = 200,
    access = token,
  ) {
    const r = await app.inject({
      method,
      url: "/api/" + path,
      payload: body,
      headers: access ? { authorization: "Bearer " + access } : {},
    });
    assert.equal(
      r.statusCode,
      status,
      method +
        " " +
        path +
        " " +
        r.statusCode +
        " " +
        (r.statusCode >= 400 ? r.body : ""),
    );
    return r.json();
  }
  const exchange = "auth/oidc/mobile-exchange";
  await api("GET", "me", undefined, 401);
  await api("POST", exchange, { code, verifier: secret() }, 401);
  token = (await api("POST", exchange, { code, verifier })).token;
  await api("POST", exchange, { code, verifier }, 401);
  assert.equal((await api("GET", "me")).id, owner);
  const prefix = "data:image/jpeg;base64,";
  const solid = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#cc5500" } });
  const image =
    prefix +
    (await solid(256, 256).withMetadata().jpeg().toBuffer()).toString("base64");
  await t.test(
    "private profile photos: isolate accounts, strip metadata, rotate IDs and clear",
    async () => {
      await api("GET", "me/photo", undefined, 401, "");
      await api("PUT", "me/photo", { photo: null }, 401, "");
      await api("GET", "me/photo", undefined, 404);
      assert.equal((await api("GET", "me")).photoId, null);
      const { photoId } = await api("PUT", "me/photo", { photo: image });
      assert.match(photoId, /^[0-9a-f-]{36}$/);
      const profile = await api("GET", "me");
      assert.equal(profile.photoId, photoId);
      assert.equal(profile.photo, undefined);
      const result = await api("GET", "me/photo");
      assert.equal(result.photoId, photoId);
      assert.ok(result.photo.startsWith(prefix));
      assert.notEqual(result.photo, image);
      const decoded = await sharp(
        Buffer.from(result.photo.slice(prefix.length), "base64"),
      ).metadata();
      assert.equal(decoded.width, 256);
      assert.equal(decoded.height, 256);
      assert.equal(decoded.format, "jpeg");
      assert.equal(decoded.exif, undefined);
      assert.equal(decoded.icc, undefined);
      await api("GET", "me/photo", undefined, 404, otherToken);
      await api("PUT", "me/photo", { photo: null, owner }, 400, otherToken);
      assert.equal((await api("GET", "me/photo")).photoId, photoId);
      const again = await api("PUT", "me/photo", { photo: image });
      assert.notEqual(again.photoId, photoId);
      await api("PUT", "me/photo", { photo: null, photoId }, 400);
      assert.equal((await api("GET", "me/photo")).photoId, again.photoId);
      assert.deepEqual(await api("PUT", "me/photo", { photo: null }), {
        photoId: null,
      });
      await api("GET", "me/photo", undefined, 404);
    },
  );
  await t.test(
    "family photos: patch semantics, forged fields, invalid files, isolation and deletion",
    async () => {
      const payload = { name: "小林", color: "#ffddaa", avatar: "👨‍👧" };
      const m = await api("POST", "members", { ...payload, photo: image });
      assert.ok(m.photoId);
      assert.equal(m.photo, undefined);
      const path = "members/" + m.id;
      const list = await api("GET", "members");
      assert.deepEqual(list, [m]);
      await api("GET", path + "/photo", undefined, 404, otherToken);
      await api("PATCH", path, { photo: image }, 404, otherToken);
      await api("PATCH", path, { photo: null }, 404, otherToken);
      await api("POST", "members", { ...payload, photoId: m.photoId }, 400);
      await api("PATCH", path, { photoId: randomUUID() }, 400);
      await api("PATCH", path, { avatar: "data:image/jpeg;base64,xyz" }, 400);
      const renamed = await api("PATCH", path, {
        name: "新名字",
        avatar: "林",
      });
      assert.equal(renamed.photoId, m.photoId);
      assert.equal(renamed.avatar, "林");
      const saved = await api("GET", path + "/photo");
      assert.equal(saved.photoId, m.photoId);
      assert.ok(saved.photo.startsWith(prefix));
      const malformed = [
        "https://files.example.org/avatar.jpg",
        "data:image/png;base64," + image.slice(prefix.length),
        prefix + Buffer.from("fake").toString("base64"),
        prefix + Buffer.from([255, 216, 0, 255, 217]).toString("base64"),
        prefix + Buffer.alloc(80 * 1024 + 1).toString("base64"),
        prefix + (await solid(256, 256).png().toBuffer()).toString("base64"),
        prefix + (await solid(256, 257).jpeg().toBuffer()).toString("base64"),
        prefix + (await solid(256, 128).jpeg().toBuffer()).toString("base64"),
        image.slice(0, -12),
        image + "!bad-base64!",
      ];
      for (const photo of malformed) {
        await api("PATCH", path, { photo }, 400);
        await api("PUT", "me/photo", { photo }, 400);
      }
      assert.deepEqual(await api("GET", path + "/photo"), saved);
      const next = await api("PATCH", path, { photo: image });
      assert.notEqual(next.photoId, m.photoId);
      assert.equal((await api("GET", path + "/photo")).photoId, next.photoId);
      assert.equal((await api("PATCH", path, { photo: null })).photoId, null);
      await api("GET", path + "/photo", undefined, 404);
      await api("PATCH", path, { photo: image });
      await api("DELETE", path);
      await api("GET", path + "/photo", undefined, 404);
    },
  );
  const member = await api("POST", "members", {
    name: "家人",
    color: "#ff2244",
    avatar: "🌻",
  });
  await api("PATCH", "members/" + member.id, { name: "oops" }, 404, otherToken);
  assert.equal(member.photoId, null);
  const plain = await api("GET", "settings");
  const upload = {
    id: randomUUID(),
    sizeBytes: 100,
    durationMs: 1000,
    startedAt: new Date().toISOString(),
    memberIds: [member.id],
    settingsVersion: plain.version,
    title: "周末",
  };
  const path = "conversations/" + upload.id;
  await api("POST", "conversations", upload);
  await api("POST", "conversations", upload);
  assert.equal((await api("GET", "conversations")).length, 1);
  assert.equal(
    (await api("POST", path + "/complete", {})).status,
    "needs_speech",
  );
  await api("POST", path + "/complete", {});
  assert.equal(verified, 1);
  assert.equal((await api("GET", path)).reviewMode, null);
  await api("GET", path + "/audio", undefined, 404, otherToken);
  await api("GET", path, undefined, 404, otherToken);
  const speech = {
    appKey: "app",
    accessKeyId: "id",
    accessKeySecret: "mysecret",
  };
  const p = {
    label: "provider",
    baseUrl: "https://provider.example.org/v1",
    apiKey: "model-key",
    models: ["test"],
  };
  await t.test(
    "per-model parameters preserve legacy settings, resets and account boundaries",
    async () => {
      const path = "settings/providers";
      const name = "deepseek-flash";
      const created = await api("POST", path, {
        ...p,
        baseUrl: "https://api.deepseek.com/v1",
        models: [name, "deepseek-v4-pro"],
        temperature: 0.25,
      });
      assert.equal(created.modelParametersVersion, 1);
      const initial = created.providers[0];
      assert.deepEqual(initial.modelParameters, {
        [name]: { temperature: 0.25 },
      });
      assert.equal(initial.modelCapabilities[name].protocol, "deepseek/chat");
      assert.equal(initial.modelCapabilities[name].temperature, true);
      assert.equal(
        initial.modelCapabilities["deepseek-v4-pro"].temperature,
        false,
      );
      assert.ok(!JSON.stringify(created).includes(p.apiKey));
      const endpoint = path + "/" + initial.id;
      const patch = async (update: object) =>
        (await api("PATCH", endpoint, update)).providers[0];
      const values = { [name]: { temperature: 0 } };
      await api(
        "PATCH",
        endpoint,
        { modelParameters: values },
        404,
        otherToken,
      );
      for (const invalid of [
        { [name]: { temperature: 2.1 } },
        { [name]: { temperature: -1 } },
        { [name]: { temperature: "0" } },
        { [name]: { extraBody: {} } },
        { [name]: { max_tokens: 5 } },
        { missing: { temperature: 1 } },
        { "deepseek-v4-pro": { temperature: 1 } },
      ]) {
        await api("PATCH", endpoint, { modelParameters: invalid }, 400);
      }
      await api("PATCH", endpoint, { baseUrl: "https://example.test" }, 400);
      assert.equal((await api("GET", "settings")).version, created.version);
      const updated = await patch({ modelParameters: values });
      assert.deepEqual(updated.modelParameters, values);
      const renamed = await patch({
        label: "another",
        models: [name],
        temperature: 0.25,
      });
      assert.deepEqual(renamed.modelParameters, values);
      assert.equal(renamed.apiKeySet, true);
      assert.equal(renamed.apiKey, undefined);
      await patch({ modelParameters: {} });
      assert.deepEqual(
        (await patch({ label: "legacy", temperature: 0.25 })).modelParameters,
        {},
      );
      await patch({ modelParameters: values });
      assert.deepEqual((await patch({ models: ["new"] })).modelParameters, {});
      await api("DELETE", endpoint, {});
      const fresh = (
        await api("POST", path, { ...p, models: ["toString", "test"] })
      ).providers[0];
      assert.equal(fresh.temperature, undefined);
      assert.deepEqual(fresh.modelParameters, {});
      assert.equal(fresh.modelCapabilities.toString.temperature, true);
      const first = await api("PATCH", path + "/" + fresh.id, {
        modelParameters: { toString: { temperature: 2 } },
      });
      assert.deepEqual(first.providers[0].modelParameters, {
        toString: { temperature: 2 },
      });
      await api("DELETE", path + "/" + fresh.id, {});
    },
  );
  await t.test(
    "alternating old and new clients preserve sibling overrides, routing and encrypted keys",
    async () => {
      const legacy = {
        ...p,
        id: randomUUID(),
        models: ["a", "b"],
        temperature: 0.45,
      };
      const sibling = {
        ...p,
        id: randomUUID(),
        apiKey: "synthetic-sibling",
        temperature: 0,
      };
      const route = { providerId: legacy.id, model: "b" };
      const stored = seal(key, owner, {
        providers: [legacy, sibling],
        speech,
        route,
      });
      const version = randomUUID();
      await db.execute(sql`INSERT INTO settings(owner,version,encrypted) VALUES(${owner},${version},${stored})
      ON CONFLICT(owner) DO UPDATE SET version=excluded.version,encrypted=excluded.encrypted`);
      const endpoint = "settings/providers/" + legacy.id;
      const initial = await api("GET", "settings");
      assert.equal(initial.version, version);
      assert.deepEqual(initial.providers[0].modelParameters, {
        a: { temperature: 0.45 },
        b: { temperature: 0.45 },
      });
      assert.ok(!JSON.stringify(initial).includes(sibling.apiKey));
      await api("PATCH", endpoint, { label: "newer", models: ["a", "b", "c"] });
      const first = await api("PATCH", endpoint, {
        modelParameters: { a: { temperature: 0 }, b: { temperature: 1 } },
      });
      const old = {
        label: "older",
        baseUrl: p.baseUrl,
        models: ["c", "b", "a"],
        temperature: 0.25,
      };
      const renamed = await api("PATCH", endpoint, old);
      assert.deepEqual(
        renamed.providers[0].modelParameters,
        first.providers[0].modelParameters,
      );
      const reset = { a: { temperature: 0 } };
      await api("PATCH", endpoint, { modelParameters: reset });
      await api("PATCH", endpoint, old);
      const after = await readSettings(db, key, owner);
      assert.deepEqual(after.providers[0].modelParameters, reset);
      assert.deepEqual(after.providers[0].models, old.models);
      assert.equal(after.providers[0].apiKey, legacy.apiKey);
      assert.deepEqual(after.providers[1], sibling);
      assert.deepEqual(after.speech, speech);
      assert.deepEqual(after.route, route);
      await api("DELETE", endpoint, {});
      await api("DELETE", "settings/providers/" + sibling.id, {});
    },
  );
  await api("PUT", "settings/speech", speech);
  const vendor = (await api("POST", "settings/providers", p)).providers[0];
  assert.equal(vendor.apiKey, undefined);
  const route = { providerId: vendor.id, model: "test" };
  await api("PUT", "settings/route", route, 400, otherToken);
  const settings = await api("PUT", "settings/route", route);
  assert.equal(JSON.stringify(settings).includes("mysecret"), false);
  assert.equal(
    (await api("GET", "settings", undefined, 200, otherToken)).speechConfigured,
    false,
  );
  const dbSettings = await first<{ encrypted: string }>(
    db,
    sql`SELECT encrypted FROM settings WHERE owner=${owner}`,
  );
  assert(!dbSettings?.encrypted.includes("model-key"));
  const retry = () =>
    api("POST", path + "/retry", { settingsVersion: settings.version });
  assert.equal((await retry()).status, "transcribing");
  let submitted = 0,
    queries = 0,
    chat = 0;
  let resolve: any;
  const ai: AI = {
    submit: async () => {
      submitted++;
      return "tx";
    },
    poll: async () => {
      queries++;
      return parseSentences(transcript);
    },
    chat: async () => {
      chat++;
      if (chat === 1) return "invalid";
      return JSON.stringify(
        chat === 2 ? { ...summary, agreements: [] } : summary,
      );
    },
  };
  async function process() {
    await db.execute(
      sql`UPDATE conversations SET due=now() WHERE due is not null`,
    );
    return tick(db, key, appStorage, 25, ai);
  }
  await process();
  assert.equal(submitted, 1);
  await process();
  assert.equal(queries, 1);
  assert.equal((await api("GET", path)).status, "summarizing");
  await process();
  assert.equal((await api("GET", path)).status, "failed");
  assert.equal((await retry()).status, "summarizing");
  await process();
  assert.equal((await api("GET", path)).status, "done");
  assert.equal(submitted, 1);
  const brief = await api("GET", path);
  assert.equal(brief.error, null);
  assert.equal(brief.reviewMode, "excerpts");
  assert.deepEqual(brief.summary.agreements, []);
  assert.deepEqual(
    brief.summary.views.map((p: any) => p.sentenceIds),
    [["1"], ["2"]],
  );
  assert.match(brief.summary.views[0].text, /原话摘录/);
  assert.equal((await retry()).status, "summarizing");
  await process();
  assert.equal((await api("GET", path)).status, "done");
  assert.equal(submitted, 1);
  const mapped = await api("PATCH", path, {
    speaker: "A",
    memberId: member.id,
  });
  assert.equal(mapped.reviewMode, "summary");
  assert.match(mapped.summary.agreements[0].text, /家人/);
  const edited = await api("PATCH", path, {
    sentenceId: "1",
    text: "周六出发",
    memberId: null,
  });
  assert.equal(edited.stale, true);
  await api("DELETE", "members/" + member.id);
  assert.equal((await api("GET", path)).memberIds.length, 0);
  await retry();
  const started = new Promise<void>((done) => {
    ai.chat = async () => {
      done();
      return new Promise((r) => {
        resolve = r;
      });
    };
  });
  const job = process();
  await started;
  await api("DELETE", path);
  resolve(JSON.stringify(summary));
  await job;
  assert.equal(deleted, 1);
  await api("GET", path, undefined, 404);
  assert.equal((await api("GET", "conversations")).length, 0);
  const second = {
    ...upload,
    id: randomUUID(),
    settingsVersion: settings.version,
  };
  await api("POST", "conversations", second);
  await api("POST", "conversations/" + second.id + "/complete", {});
  await api("DELETE", "settings/speech");
  await tick(db, key, appStorage, 25, ai);
  assert.equal(
    (await api("GET", "conversations/" + second.id)).status,
    "needs_speech",
  );
  assert.equal(submitted, 1);
  const s2 = await api("PUT", "settings/speech", speech);
  const retry2 = () =>
    api("POST", "conversations/" + second.id + "/retry", {
      settingsVersion: s2.version,
    });
  await retry2();
  const submit = ai.submit;
  ai.submit = async () => {
    throw Error("timeout");
  };
  await tick(db, key, appStorage, 25, ai);
  assert.equal(
    (await api("GET", "conversations/" + second.id)).status,
    "failed",
  );
  ai.submit = submit;
  await retry2();
  await tick(db, key, appStorage, 25, ai);
  assert.equal(submitted, 2);
  await api("POST", "logout", {});
  await api("GET", "me", undefined, 401);
});
test("omit unsupported collective claims and never treat silence as consent", () => {
  const lines = parseSentences(transcript);
  const out = parseSummary(
    JSON.stringify({
      ...summary,
      views: [{ text: "P1想出发", sentenceIds: ["1"] }],
      agreements: [{ text: "全家出发", sentenceIds: ["1", "2"] }],
      open: [{ text: "对方未反对", sentenceIds: ["1"] }],
    }),
    lines,
  );
  assert.equal(out.agreements.length, 0);
  assert.equal(out.open.length, 0);
  assert.equal(out.views[0].text, "想出发");
});

test("one missing or invented reference cannot hide the rest of the review", () => {
  const lines = parseSentences(transcript);
  const out = parseSummary(
    JSON.stringify({
      ...summary,
      open: [{ text: "下周呢？" }, { text: "什么时候？", sentenceIds: ["99"] }],
      views: [{ text: "想出发", sentenceIds: ["1", "2"] }],
    }),
    lines,
  );
  assert.deepEqual(out, summary);
  assert.deepEqual(
    render(
      { ...summary, actions: [{ text: "全家出发", sentenceIds: ["1"] }] },
      lines,
      [],
    )!.actions,
    [],
  );
});

test("keep the original subjects when one sentence includes a suggestion for someone else", () => {
  const lines = parseSentences(transcript);
  lines[0].text = "我带孩子出门，你可以在家休息。";
  const views = ["想带孩子出门", "在家休息"].map((text) => ({
    text,
    sentenceIds: ["1"],
  }));
  const raw = { ...summary, agreements: [], views, actions: views };
  const parsed = parseSummary(JSON.stringify(raw), lines);
  assert.deepEqual(parsed.views, [
    { text: "「我带孩子出门，你可以在家休息。」", sentenceIds: ["1"] },
  ]);
  assert.deepEqual(parsed.actions, []);
  assert.deepEqual(render(raw, lines, []), render(parsed, lines, []));
});

test("empty result renders real, editable quotes without making up agreements or tasks", () => {
  const lines = parseSentences(transcript);
  const empty = { ...summary, agreements: [] };
  const saved = parseSummary(JSON.stringify(empty), lines);
  assert.equal(saved.excerptReason, "empty");
  assert.deepEqual(saved.views, []);
  assert.throws(() => parseSummary("{}", lines));
  assert.throws(() => parseSummary(JSON.stringify(empty), []));
  const rejected = parseSummary(
    JSON.stringify({ ...empty, actions: [{ text: "虚构行动" }] }),
    lines,
  );
  assert.equal(rejected.excerptReason, "filtered");
  lines[0].text = "更正后的话";
  lines[0].memberId = "a";
  const reloaded = render(saved, lines, [
    { id: "a", name: "小林", color: "#fff", avatar: "", photoId: null },
  ])!;
  assert.equal(reloaded.views[0].text, "小林 · 原话摘录 · 「更正后的话」");
  assert.deepEqual(reloaded.actions, []);
  assert.deepEqual(reloaded.open, []);
  assert.deepEqual(reloaded.agreements, []);
  assert.deepEqual(reloaded.views[0].sentenceIds, ["1"]);
  const injected = parseSummary(
    JSON.stringify({ ...summary, excerptReason: "legacy" }),
    lines,
  );
  assert.equal(injected.excerptReason, undefined);
});
test("excerpt links remain bounded, chronological and cover the first and last line", () => {
  const line = parseSentences(transcript)[0];
  for (const n of [1, 6, 50]) {
    const lines = Array.from({ length: n }, (_, i) => ({
      ...line,
      id: String(i + 1),
    }));
    const saved = parseSummary(
      JSON.stringify({ ...summary, agreements: [] }),
      lines,
    );
    const ids = render(saved, lines, [])!
      .views.flatMap((p) => p.sentenceIds)
      .map(Number);
    assert.equal(ids.length, Math.min(n, 6));
    assert.deepEqual(
      ids,
      [...new Set(ids)].sort((a, b) => a - b),
    );
    assert.equal(ids[0], 1);
    assert.equal(ids.at(-1), n);
  }
});

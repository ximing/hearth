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
    (${owner},'issuer','a','Account One'),(${other},'issuer','b','Account Two')`);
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
  const member = await api("POST", "members", {
    name: "家人",
    color: "#ff2244",
    avatar: "🌻",
  });
  await api("PATCH", "members/" + member.id, { name: "oops" }, 404, otherToken);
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
    { id: "a", name: "小林", color: "#fff", avatar: "" },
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

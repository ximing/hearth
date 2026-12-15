import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { environment, Fault, hash, secret } from "../src/base.js";
import { first, migrate, type Db } from "../src/db.js";
import { change } from "../src/settings.js";
import {
  instruction,
  summaryInput,
  parseSummary,
  render,
} from "../src/transcript.js";
import { chat, ProviderStatus, type ModelMetrics } from "../src/vendor.js";
import { tick, type AI } from "../src/worker.js";

const sentinel = "synthetic-do-not-log";
const model = "deepseek-flash";
const provider = {
  id: randomUUID(),
  label: "synthetic",
  models: [model],
  temperature: 0.25,
  apiKey: sentinel,
  baseUrl: "https://api.deepseek.com/v1/",
};
const lines = Array.from({ length: 360 }, (_, i) => ({
  id: String(i + 1),
  speaker: i % 2 ? "B" : "A",
  memberId: null,
  text: (sentinel + i).padEnd(25, "测"),
  startMs: i * 5000,
  endMs: i * 5000 + 4500,
}));
const summary = JSON.stringify({
  views: [{ text: "希望早点准备", sentenceIds: ["1"] }],
  open: [{ text: "几点出发？", sentenceIds: ["180"] }],
  agreements: [],
  actions: [{ text: "准备清单", sentenceIds: ["360"] }],
});
const reply = (finish: unknown, content: unknown) => ({
  choices: [
    {
      finish_reason: finish,
      message: { content, reasoning_content: sentinel },
    },
  ],
  usage: {
    prompt_tokens: 8010,
    completion_tokens: 203,
    completion_tokens_details: { reasoning_tokens: 0 },
    other: sentinel,
  },
});

test("only official Flash uses non-thinking mode and summary JSON output; probes stay plain text", async (t) => {
  const deadlines: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    deadlines.push(ms);
    return original(ms);
  });
  const cases = [
    ["https://api.deepseek.com", model, false, true],
    [provider.baseUrl, model, false, true],
    [provider.baseUrl, model, true, true],
    ["https://api.deepseek.com/custom", model, false, false],
    ["https://api.deepseek.com.proxy.invalid/v1", model, false, false],
    ["https://api.deepseek.com:8443/v1", model, false, false],
    [
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "qwen-plus",
      false,
      false,
    ],
    [provider.baseUrl, "other", false, false],
  ] as const;
  for (const [baseUrl, name, probe, flash] of cases) {
    let body: any;
    const result = await chat(
      { ...provider, baseUrl },
      name,
      probe ? "请仅回复 OK" : instruction,
      probe ? "测试" : summaryInput(lines),
      { probe },
      async (url, key, data, signal) => {
        assert.equal(url.pathname.endsWith("/chat/completions"), true);
        assert.equal(signal?.aborted, false);
        body = JSON.parse(data!);
        return reply("stop", probe ? "OK" : summary);
      },
    );
    assert.equal(result, probe ? "OK" : summary);
    assert.equal(deadlines.pop(), flash && !probe ? 120000 : 90000);
    assert.equal(body.model, name);
    assert.equal(body.temperature, 0.25);
    assert.equal(body.max_tokens, probe ? 20 : 4096);
    assert.deepEqual(body.thinking, flash ? { type: "disabled" } : undefined);
    assert.deepEqual(
      body.response_format,
      flash && !probe ? { type: "json_object" } : undefined,
    );
    assert.equal(
      body.enable_thinking,
      name === "qwen-plus" ? false : undefined,
    );
  }
});

test("timeouts cover the response body, HTTP and completion errors are classified without exposing raw data", async (t) => {
  const cases = [
    [new ProviderStatus(401), "MODEL_AUTH"],
    [new ProviderStatus(402), "MODEL_BALANCE"],
    [new ProviderStatus(429), "MODEL_RATE"],
    [new ProviderStatus(500), "MODEL_SERVICE"],
    [new ProviderStatus(422), "MODEL_REQUEST"],
    [new SyntaxError(sentinel), "MODEL_RESPONSE"],
    [new Error(sentinel), "MODEL_NETWORK"],
    [reply("length", summary), "MODEL_LENGTH"],
    [reply("length", null), "MODEL_LENGTH"],
    [reply("content_filter", sentinel), "MODEL_FILTER"],
    [reply("insufficient_system_resource", sentinel), "MODEL_SERVICE"],
    [reply("stop", "   "), "MODEL_EMPTY"],
    [{ error: sentinel }, "MODEL_RESPONSE"],
  ] as const;
  for (const [result, code] of cases) {
    const metrics: ModelMetrics = {};
    await assert.rejects(
      chat(provider, model, instruction, "input", { metrics }, async () => {
        if (result instanceof Error) throw result;
        return result;
      }),
      (err: unknown) => {
        assert.ok(err instanceof Fault);
        assert.equal(err.code, code);
        assert.ok(!JSON.stringify([err.message, metrics]).includes(sentinel));
        return true;
      },
    );
  }
  const controller = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => controller.signal);
  let calls = 0;
  await assert.rejects(
    chat(
      provider,
      model,
      instruction,
      "input",
      {},
      async (_url, _auth, _body, signal) => {
        calls++;
        assert.equal(signal, controller.signal);
        queueMicrotask(() =>
          controller.abort(new DOMException(sentinel, "TimeoutError")),
        );
        return new Promise(() => {});
      },
    ),
    { code: "MODEL_TIMEOUT" },
  );
  assert.equal(calls, 1);
});

test(
  "full synthetic transcript, polling, expired leases, manual retry and redacted diagnostics",
  { timeout: 30000 },
  async (t) => {
    const pg = new PGlite();
    const db = drizzle(pg) as unknown as Db;
    const key = Buffer.alloc(32, 9);
    const storage = {
      async upload() {
        throw Error("unexpected upload");
      },
      async verify() {
        throw Error("unexpected verify");
      },
      async read() {
        throw Error("unexpected S3 read");
      },
      async clear() {},
      close() {},
    };
    const app = buildApp(
      db,
      environment.parse({
        DATABASE_URL: "postgres://unused",
        ENCRYPTION_KEY: key.toString("hex"),
        S3_ENDPOINT: "https://files.invalid",
        S3_BUCKET: "mock",
        S3_ACCESS_KEY_ID: "mock",
        S3_SECRET_ACCESS_KEY: "mock",
        OIDC_ISSUER: "https://sso.invalid",
        OIDC_CLIENT_ID: "mock",
        OIDC_CLIENT_SECRET: "mock",
        OIDC_REDIRECT_URI: "https://app.invalid/callback",
      }),
      storage,
    );
    t.after(async () => {
      await app.close();
      await pg.close();
    });
    await migrate(db);
    const owner = randomUUID(),
      id = randomUUID(),
      token = secret();
    await db.execute(
      sql`INSERT INTO accounts(id,issuer,subject,name) VALUES(${owner},'mock','synthetic','demo')`,
    );
    await db.execute(
      sql`INSERT INTO sessions(digest,owner,expires) VALUES(${hash(token)},${owner},now()+interval '1 hour')`,
    );
    const cfg = await change(db, key, owner, (s) => {
      s.speech = {
        accessKeyId: "mock",
        accessKeySecret: "mock",
        appKey: "mock",
      };
      s.providers = [provider];
      s.route = { providerId: provider.id, model };
    });
    await db.execute(sql`INSERT INTO conversations(id,owner,title,started_at,duration_ms,member_ids,object_key,size_bytes,uploaded,status,task,submitted_at,attempts,config,due,lease)
   VALUES(${id},${owner},'demo',now(),1800000,'[]','test.m4a',100,true,'transcribing','existing',now(),3,${cfg.version},now(),gen_random_uuid())`);
    const logs: string[] = [];
    t.mock.method(console, "info", (...args: unknown[]) =>
      logs.push(args.join(" ")),
    );
    const row = async () =>
      (await first<any>(
        db,
        sql`SELECT status,error,summary,attempts,lease,due,jsonb_array_length(sentences) AS count FROM conversations WHERE id=${id}`,
      ))!;
    const retry = async () => {
      const result = await app.inject({
        method: "POST",
        url: "/api/conversations/" + id + "/retry",
        headers: { authorization: "Bearer " + token },
        payload: { settingsVersion: cfg.version },
      });
      assert.equal(result.statusCode, 200);
      assert.equal(result.json().status, "summarizing");
    };
    let polls = 0,
      calls = 0;
    let response: unknown = reply("length", summary);
    const ai: AI = {
      submit: async () => {
        throw Error("unexpected second speech charge");
      },
      poll: async () => {
        polls++;
        return lines;
      },
      chat: (p, name, system, prompt, options) =>
        chat(p, name, system, prompt, options, async (_url, _auth, raw) => {
          calls++;
          const sent = JSON.parse(JSON.parse(raw!).messages[1].content);
          assert.equal(sent.length, 360);
          assert.equal(sent.map((s: any) => s[2]).join("").length, 9000);
          assert.deepEqual(
            sent.map((s: any) => s[2]),
            lines.map((l) => l.text),
          );
          return response;
        }),
    };
    const work = () => tick(db, key, storage, 25, ai);
    await work(); // An expired polling lease may still query its existing task.
    assert.equal(polls, 1);
    assert.equal((await row()).lease, null);
    assert.equal((await row()).status, "summarizing");
    await db.execute(sql`UPDATE conversations SET attempts=2 WHERE id=${id}`); // Historical counters are not leases.
    await work();
    assert.equal(calls, 1);
    assert.equal((await row()).status, "failed");
    assert.match((await row()).error, /截断/);
    assert.equal((await row()).count, 360);
    assert.equal((await row()).summary, null);
    assert.equal(await work(), false);
    await retry();
    response = reply("stop", sentinel);
    await work();
    assert.match((await row()).error, /格式/);
    assert.equal((await row()).summary, null);
    await retry();
    response = reply("stop", summary);
    await work();
    const success = await row();
    assert.equal(success.status, "done");
    assert.deepEqual(success.summary, JSON.parse(summary));
    const out = logs.join("\n");
    assert.ok(
      !out.includes(sentinel) && !out.includes(owner) && !out.includes(id),
    );
    assert.match(out, /MODEL_LENGTH/);
    assert.match(out, /MODEL_FORMAT/);
    assert.match(out, /"inputTokens":8010/);
    assert.match(out, /"outputTokens":203/);
    assert.match(out, /"reasoningTokens":0/);
    assert.match(out, /"elapsedMs":\d+/);

    // Lose the lease while a request is in flight. A second worker must never resubmit it.
    await retry();
    const original = ai.chat;
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    let ready!: () => void;
    const entered = new Promise<void>((resolve) => {
      ready = resolve;
    });
    ai.chat = async (...args) => {
      ready();
      await gate;
      return original(...args);
    };
    const firstWorker = work();
    await entered;
    assert.equal(await work(), false); // Unexpired lease.
    await db.execute(
      sql`UPDATE conversations SET due=now()-interval '1 second' WHERE id=${id}`,
    );
    await work();
    unblock();
    await firstWorker;
    assert.equal(calls, 4);
    const interrupted = await row();
    assert.equal(interrupted.status, "failed");
    assert.match(interrupted.error, /中断/);
    assert.deepEqual(interrupted.summary, success.summary);
    assert.equal(interrupted.due, null);
    ai.chat = original;
    await retry();
    await work();
    assert.equal((await row()).status, "done");
    assert.equal(calls, 5);
    assert.equal(polls, 1);
  },
);

test("persisted open questions can include reassigned agreements without widening the model schema", () => {
  const points = (kind: string) =>
    Array.from({ length: 80 }, (_, n) => ({
      text: kind + n,
      sentenceIds: [String(n + 1)],
    }));
  const raw = {
    views: [],
    actions: [],
    open: points("open"),
    agreements: points("solo"),
  };
  const saved = parseSummary(JSON.stringify(raw), lines);
  assert.equal(saved.agreements.length, 0);
  assert.equal(saved.open.length, 160);
  const response = JSON.parse(JSON.stringify(render(saved, lines, [])));
  assert.equal(response.open.length, 160);
  assert.deepEqual(response.open.at(-1).sentenceIds, ["80"]);
  assert.throws(() => parseSummary(JSON.stringify(saved), lines));
});

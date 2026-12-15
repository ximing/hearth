import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import Fastify from "fastify";
import { ZodError } from "zod";
import { Fault } from "../src/base.js";
import { type Db, first, migrate } from "../src/db.js";
import { readSettings, registerSettings } from "../src/settings.js";
import { target } from "../src/state.js";
import { chat, ProviderStatus } from "../src/vendor.js";

test("versioned model settings use encrypted account state and a saved-only probe", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  await migrate(db);
  const key = randomBytes(32);
  const owner = randomUUID(),
    other = randomUUID();
  await db.execute(sql`INSERT INTO accounts(id,issuer,subject,name) VALUES
   (${owner},'test','a','a'),(${other},'test','b','b')`);
  const app = Fastify();
  // Test identity injection and transport are local to this isolated Fastify instance.
  app.addHook("onRequest", async (req) => {
    req.userId = req.headers["x-test-other"] ? other : owner;
  });
  app.setErrorHandler((err, _, reply) => {
    if (err instanceof Fault)
      return reply
        .code(err.status)
        .send({ code: err.code, message: err.message });
    if (err instanceof ZodError)
      return reply.code(400).send({ code: "INVALID" });
    throw err;
  });
  const wire: Record<string, unknown>[] = [];
  let truncate = false,
    denied = false;
  let changeDuringProbe: (() => Promise<void>) | undefined;
  const fake = async (url: URL, auth?: string, body?: string) => {
    assert.equal(url.href, "https://gateway.example.org/v1/chat/completions");
    assert.equal(auth, "fake-model-secret");
    wire.push(JSON.parse(body!));
    if (denied) throw new ProviderStatus(401);
    await changeDuringProbe?.();
    return {
      choices: [
        {
          finish_reason: truncate ? "length" : "stop",
          message: { role: "assistant", content: "OK" },
        },
      ],
    };
  };
  registerSettings(app, db, key, (p, name, system, prompt, opts) =>
    chat(p, name, system, prompt, opts, fake),
  );
  t.after(async () => {
    await app.close();
    await pg.close();
  });
  async function api(
    method: "GET" | "POST" | "PATCH" | "PUT",
    path: string,
    payload?: object,
    status = 200,
    foreign = false,
  ) {
    const response = await app.inject({
      url: "/api/settings" + path,
      method,
      payload,
      headers: foreign ? { "x-test-other": "1" } : {},
    });
    assert.equal(
      response.statusCode,
      status,
      method +
        " " +
        path +
        " " +
        response.statusCode +
        " " +
        (response.statusCode >= 400 ? response.body : ""),
    );
    assert.ok(!response.body.includes("fake-model-secret"));
    return response.json();
  }
  const current = () => api("GET", "");
  const provider = {
    label: "Test",
    baseUrl: "https://gateway.example.org/v1",
    apiKey: "fake-model-secret",
    models: ["a", "b", "c", "toString"],
  };
  const initial = await api("POST", "/providers", {
    ...provider,
    temperature: 0.3,
  });
  const path = "/providers/" + initial.providers[0].id;
  const patch = async (modelOptions: object) =>
    api("PATCH", path, { version: (await current()).version, modelOptions });
  const saved = async () => (await readSettings(db, key, owner)).providers[0];
  const openai = {
    protocol: "openai/chat",
    reasoningEffort: "low",
    verbosity: "high",
    maxOutputTokens: 8192,
  };
  const kimi = {
    protocol: "kimi/chat",
    cacheTtl: "1h",
    reasoningEffort: "high",
  };
  const deep = {
    protocol: "deepseek/chat",
    thinking: "enabled",
    reasoningEffort: "low",
  };
  const sampling = { topP: 0.8 };
  await t.test(
    "preview is local, owner-scoped and restricted to saved models",
    async () => {
      assert.equal(initial.modelSchemaVersion, 1);
      assert.equal(initial.modelProtocols.length, 5);
      assert.deepEqual(initial.providers[0].modelOptions.a, {
        temperature: 0.3,
      });
      const schema = await api("POST", path + "/schema", {
        model: "a",
        protocol: "openai/chat",
      });
      assert.equal(schema.protocol, "openai/chat");
      assert.ok(
        schema.fields.some((f: { key: string }) => f.key === "verbosity"),
      );
      assert.ok(
        !schema.fields.some((f: { key: string }) => f.key === "temperature"),
      );
      await api("POST", path + "/schema", { model: "missing" }, 404);
      await api(
        "POST",
        path + "/schema",
        { model: "a", protocol: "openai/responses" },
        400,
      );
      await api(
        "POST",
        path + "/schema",
        { model: "a", baseUrl: "https://another.example" },
        400,
      );
      await api("POST", path + "/schema", { model: "a" }, 404, true);
      await api("POST", path + "/test", { model: "a" }, 404, true);
      await api(
        "PATCH",
        path,
        { version: initial.version, modelOptions: { a: openai } },
        404,
        true,
      );
      assert.equal((await current()).version, initial.version);
      assert.equal(wire.length, 0);
    },
  );
  await t.test(
    "multiple models migrate independently and no secret or plaintext config leaks",
    async () => {
      const a = await patch({ a: openai });
      assert.deepEqual(a.providers[0].modelOptions, {
        a: openai,
        b: { temperature: 0.3 },
        c: { temperature: 0.3 },
        toString: { temperature: 0.3 },
      });
      const updated = await patch({ b: kimi, c: deep, toString: sampling });
      assert.deepEqual(updated.providers[0].modelOptions, {
        a: openai,
        b: kimi,
        c: deep,
        toString: sampling,
      });
      assert.deepEqual(updated.providers[0].modelParameters, {});
      assert.equal(
        updated.providers[0].modelCapabilities.toString.temperature,
        false,
      );
      assert.equal(
        (await api("POST", path + "/schema", { model: "a" })).protocol,
        "openai/chat",
      );
      assert.equal(
        (await api("POST", path + "/schema", { model: "a", protocol: "auto" }))
          .protocol,
        "openai-compatible/v1/chat",
      );
      const row = await first<{ encrypted: string }>(
        db,
        sql`SELECT encrypted FROM settings WHERE owner=${owner}`,
      );
      assert.ok(
        !row!.encrypted.includes("fake-model-secret") &&
          !row!.encrypted.includes("verbosity"),
      );
      const p = await saved();
      assert.equal(p.apiKey, provider.apiKey);
      assert.equal(p.temperature, undefined);
      assert.equal(p.modelParameters, undefined);
      assert.equal((await patch({ a: openai })).version, updated.version);
    },
  );
  await t.test(
    "invalid or conflicting fields, stale versions and address changes fail atomically",
    async () => {
      const { version } = await current();
      for (const bad of [
        { a: { apiKey: "override" } },
        { a: { maxOutputTokens: 4095 } },
        { a: { maxOutputTokens: 16385 } },
        { a: { maxOutputTokens: 4096.1 } },
        { a: { thinking: "disabled", reasoningEffort: "high" } },
        { a: { temperature: 1, topP: 0.3 } },
        { a: { ...openai, temperature: 1 } },
        { a: { ...deep, temperature: 1 } },
        { a: { ...kimi, cacheTtl: "never" } },
        { a: { extraBody: { enable_thinking: true } } },
        { a: { ...openai, store: true } },
        { a: { protocol: "unknown" } },
        { missing: openai },
      ])
        await api(
          "PATCH",
          path,
          { version, modelOptions: { b: {}, ...bad } },
          400,
        );
      await api("PATCH", path, { modelOptions: { a: {} } }, 400);
      await api(
        "PATCH",
        path,
        { version, modelOptions: { a: {} }, modelParameters: {} },
        400,
      );
      await api(
        "PATCH",
        path,
        { version, baseUrl: "https://another.example.org/v1" },
        400,
      );
      await api(
        "PATCH",
        path,
        {
          version,
          baseUrl: "https://api.openai.com/v1",
          apiKey: "replacement",
        },
        400,
      );
      const stale = { version: randomUUID(), model: "a" };
      await api("POST", path + "/test", stale, 409);
      await api("POST", path + "/schema", stale, 409);
      await api(
        "POST",
        path + "/test",
        { version, model: "a", modelOptions: {} },
        400,
      );
      assert.equal((await current()).version, version);
      assert.equal((await saved()).apiKey, provider.apiKey);
      assert.equal(wire.length, 0);
    },
  );
  await t.test(
    "saved-only probes and summaries share SDK encoding, with separate output budgets",
    async () => {
      const { version } = await current();
      assert.deepEqual(
        await api("POST", path + "/test", { version, model: "a" }),
        { ok: true },
      );
      assert.equal((await current()).version, version);
      await chat(await saved(), "a", "prompt", "input", {}, fake);
      assert.equal(wire.length, 2);
      const [
        { messages: _, max_completion_tokens: probeTokens, ...probe },
        { messages: __, max_completion_tokens: summaryTokens, ...summary },
      ] = wire;
      assert.equal(probeTokens, 20);
      assert.equal(summaryTokens, 8192);
      assert.deepEqual(probe, summary);
      assert.equal(probe.verbosity, "high");
      assert.equal(probe.reasoning_effort, "low");
    },
  );
  await t.test(
    "old temperature writes preserve thinking, topP and all other hidden options",
    async () => {
      const existing = (await saved()).modelOptions;
      const result = await api("PATCH", path, {
        modelParameters: {
          a: { temperature: 1 },
          b: { temperature: 1 },
          c: { temperature: 1 },
          toString: { temperature: 0 },
        },
      });
      assert.deepEqual(result.providers[0].modelOptions, existing);
      await patch({ a: { temperature: 1, maxOutputTokens: 8192 } });
      await api("PATCH", path, { modelParameters: { a: { temperature: 0 } } });
      assert.deepEqual((await saved()).modelOptions!.a, {
        temperature: 0,
        maxOutputTokens: 8192,
      });
      await api("PATCH", path, { modelParameters: {} });
      assert.deepEqual((await saved()).modelOptions!.a, {
        maxOutputTokens: 8192,
      });
      await patch({ a: { protocol: "auto" } });
      await api("PATCH", path, { label: "legacy", temperature: 1 });
      assert.deepEqual((await saved()).modelOptions, {
        b: kimi,
        c: deep,
        toString: sampling,
      });
      await api("PATCH", path, { models: ["a", "c", "toString"] });
      await api("PATCH", path, { models: provider.models });
      assert.deepEqual((await saved()).modelOptions, {
        c: deep,
        toString: sampling,
      });
    },
  );
  await t.test(
    "only one concurrent write to a version commits, and old consent is invalidated",
    async () => {
      const route = await api("PUT", "/route", {
        providerId: initial.providers[0].id,
        model: "a",
      });
      const writes = await Promise.all(
        [openai, kimi].map((a) =>
          app.inject({
            url: "/api/settings" + path,
            method: "PATCH",
            payload: { version: route.version, modelOptions: { a } },
          }),
        ),
      );
      assert.deepEqual(writes.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal(
        writes.find((r) => r.statusCode === 409)!.json().code,
        "SETTINGS_CHANGED",
      );
      const now = await readSettings(db, key, owner);
      assert.equal(target(now, route.version, true), "needs_model");
      assert.equal(target(now, now.version, true), "summarizing");
      assert.deepEqual(now.providers[0].modelOptions?.c, deep);
    },
  );
  await t.test(
    "an in-flight probe never reports success for a newer configuration or retries",
    async () => {
      const { version } = await current();
      changeDuringProbe = async () => {
        await patch({ a: {} });
      };
      await api("POST", path + "/test", { model: "a", version }, 409);
      assert.equal(wire.length, 3);
      assert.deepEqual((await saved()).modelOptions, {
        c: deep,
        toString: sampling,
      });
    },
  );

  await t.test(
    "a truncated reasoning probe reports the test budget without leaking content or retrying",
    async () => {
      changeDuringProbe = undefined;
      truncate = true;
      const { version } = await current();
      const error = await api(
        "POST",
        path + "/test",
        { model: "c", version },
        502,
      );
      assert.equal(error.code, "TEST_FAILED");
      assert.match(error.message, /已连通.*20 Token.*被截断/);
      denied = true;
      const authError = await api(
        "POST",
        path + "/test",
        { model: "c", version },
        502,
      );
      assert.match(authError.message, /拒绝认证/);
      assert.doesNotMatch(authError.message, /已连通/);
      assert.equal(wire.length, 5);
      assert.equal((await current()).version, version);
    },
  );
});

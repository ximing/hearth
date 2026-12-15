import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { createSummaryTrace, flushTraces } from "../src/trace.js";

const token =
  "soil_ing_" +
  randomBytes(12).toString("base64url") +
  "_" +
  randomBytes(32).toString("base64url");
const origin = "https://af.aimo.plus";
const requests: { url: string; init: RequestInit }[] = [];
const nativeFetch = globalThis.fetch;

function receipt(body: string) {
  const items = JSON.parse(body).items.map(
    (item: { updateId: string }, index: number) => ({
      index,
      updateId: item.updateId,
      status: "accepted",
      id: randomUUID(),
      revision: 1,
      duplicate: false,
      collectionStatus: "open",
    }),
  );
  return Response.json({ items });
}

beforeEach(() => {
  requests.length = 0;
  process.env.AF_CLOUD_ENABLED = "true";
  process.env.AF_CLOUD_ENDPOINT = origin;
  process.env.AF_CLOUD_INGEST_TOKEN = token;
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init: init! });
    return receipt(String(init?.body));
  };
});

afterEach(async () => {
  await flushTraces();
  globalThis.fetch = nativeFetch;
  delete process.env.AF_CLOUD_ENABLED;
  delete process.env.AF_CLOUD_ENDPOINT;
  delete process.env.AF_CLOUD_INGEST_TOKEN;
});

test("real reporter emits only the bounded summary metadata and one physical call", async () => {
  const trace = createSummaryTrace();
  trace.start("request");
  trace.start("parse");
  trace.start("validate");
  trace.start("persist");
  const metrics = {
    protocolId: "deepseek/chat",
    finish: "stop",
    status: 200,
    inputTokens: 1200,
    outputTokens: 320,
    reasoningTokens: 40,
    label: "SENTINEL",
    prompt: "SENTINEL",
    model: "SENTINEL",
    tags: ["SENTINEL"],
    user: "SENTINEL",
    apiKey: token,
  };
  trace.finish("EXCERPTS", metrics);
  trace.finish("MODEL_ERROR");
  assert.equal(requests.length, 0);
  await flushTraces();
  assert.equal(requests.length, 1);
  const { url, init } = requests[0];
  assert.equal(url, origin + "/api/ingest/traces");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert.ok(
    new Headers(init.headers).get("authorization") === "Bearer " + token,
  );
  const raw = String(init.body);
  assert.ok(!raw.includes(token) && !raw.includes("SENTINEL"));
  const batch = JSON.parse(raw);
  assert.equal(batch.schemaVersion, 1);
  assert.equal(batch.producer, "hearth");
  assert.equal(batch.items.length, 1);
  const item = batch.items[0];
  assert.equal(item.externalTraceId, trace.id);
  assert.equal(item.mode, "replace");
  assert.equal(item.trace.executionStatus, "completed");
  assert.equal(item.trace.collectionStatus, "open");
  assert.equal(item.completion, undefined);
  for (const entity of [item.trace, ...item.spans]) {
    assert.equal(entity.inputRef, null);
    assert.equal(entity.outputRef, null);
    assert.equal(entity.metadata, undefined);
    assert.equal(entity.sessionId, undefined);
    assert.equal(entity.hostRunId, undefined);
  }
  const [root, generation, parse, validate, persist] = item.spans;
  assert.equal(item.spans.length, 5);
  assert.equal(root.attributes.stopReason, "EXCERPTS");
  assert.equal(generation.kind, "generation");
  assert.deepEqual(generation.attributes, {
    callId: trace.id,
    modelId: "DeepSeek",
    requestStage: "HTTP 200",
    finishReason: "stop",
    usage: {
      inputTokens: 1200,
      outputTokens: 320,
      outputReasoningTokens: 40,
      completeness: "partial",
      source: "provider",
    },
  });
  for (const span of [generation, parse, validate, persist]) {
    assert.equal(span.parentSpanId, root.spanId);
    assert.ok(span.durationMs >= 0);
  }
  assert.deepEqual(
    [parse.name, validate.name, persist.name],
    ["parse", "validate", "persist"],
  );
});

test("transport, parse, lease and save failures are distinct, manual retries get new IDs", async () => {
  createSummaryTrace().finish("MODEL_UNCERTAIN");
  const first = createSummaryTrace();
  first.start("request");
  first.finish("MODEL_RATE", { status: 429 });
  const retry = createSummaryTrace();
  retry.start("request");
  retry.start("parse");
  retry.finish("MODEL_FORMAT", { status: 200 });
  const saved = createSummaryTrace();
  saved.start("persist");
  saved.finish("LEASE_LOST");
  await flushTraces();
  const items = JSON.parse(String(requests[0].init.body)).items;
  assert.equal(
    new Set(items.map((i: { externalTraceId: string }) => i.externalTraceId))
      .size,
    4,
  );
  assert.equal(items[0].spans.length, 1);
  assert.equal(items[1].spans[1].status, "failed");
  assert.equal(items[1].spans[1].attributes.requestStage, "HTTP 429");
  assert.equal(items[2].spans[1].status, "completed");
  assert.equal(items[2].spans[1].attributes.requestStage, "HTTP 200");
  assert.equal(items[2].spans[2].status, "failed");
  assert.equal(items[3].spans[1].status, "failed");
  for (const item of items) assert.equal(item.trace.executionStatus, "failed");
});

test("untrusted labels and counters cannot enter receipt names or usage", async () => {
  const trace = createSummaryTrace();
  trace.start("request");
  trace.start("request");
  trace.start("SENTINEL" as never);
  trace.finish("MODEL_SENTINEL", {
    status: 9999999,
    protocolId: "SENTINEL",
    finish: "SENTINEL",
    inputTokens: NaN,
    outputTokens: -1,
    reasoningTokens: 2_147_483_648,
  });
  await flushTraces();
  const body = String(requests[0].init.body);
  assert.doesNotMatch(body, /SENTINEL|9999999|2147483648/);
  const [root, generation, ...rest] = JSON.parse(body).items[0].spans;
  assert.equal(root.attributes.stopReason, "UNKNOWN");
  assert.deepEqual(generation.attributes, { callId: trace.id });
  assert.deepEqual(rest, []);
});

test("disabled, malformed credentials and unexpected hosts never send", async () => {
  delete process.env.AF_CLOUD_ENABLED;
  createSummaryTrace().finish("SUMMARY");
  process.env.AF_CLOUD_ENABLED = "true";
  process.env.AF_CLOUD_ENDPOINT = origin + ".example.com";
  createSummaryTrace().finish("SUMMARY");
  delete process.env.AF_CLOUD_ENDPOINT;
  process.env.AF_CLOUD_INGEST_TOKEN = "invalid";
  createSummaryTrace().finish("SUMMARY");
  await flushTraces();
  assert.equal(requests.length, 0);
});

test("reporter outage does not throw or replay a model request", async () => {
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init: init! });
    throw new Error("SENTINEL");
  };
  const trace = createSummaryTrace();
  trace.start("request");
  assert.equal(trace.finish("SUMMARY"), undefined);
  assert.equal(requests.length, 0);
  await flushTraces();
  assert.ok(requests.length >= 1);
  for (const req of requests) {
    assert.equal(req.url, origin + "/api/ingest/traces");
    assert.equal(req.init.body, requests[0].init.body);
  }
});

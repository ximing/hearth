import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_PROTOCOLS } from "@soiljs/models";
import { Fault } from "../src/base.js";
import {
  modelSchema,
  modelPlan,
  effectiveOptions,
  temperatureSupported,
  validateModelOptions,
  type ModelOptions,
} from "../src/model-schema.js";
import { chat, type ModelMetrics } from "../src/vendor.js";

const gateway = "https://models.example.org/proxy/v1/";
const official = "https://api.deepseek.com/v1";
const flash = "deepseek-flash";
const pro = "deepseek-v4-pro";
const seven = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const seed = {
  label: "private-name",
  id: "synthetic",
  apiKey: "never-return-this",
  baseUrl: gateway,
  models: [flash, pro, "other"],
};

// Use the installed SDK's bind and generate. Only replace the final pinned
// transport, so no actual network or user credential is needed.
async function request(
  baseUrl: string,
  model: string,
  options: ModelOptions,
  probe = false,
) {
  const metrics: ModelMetrics = {};
  let wire: Record<string, any> = {};
  let calls = 0;
  const result = await chat(
    { ...seed, baseUrl, modelOptions: { [model]: options } },
    model,
    "system",
    "synthetic input",
    { probe, metrics },
    async (url, key, body, signal) => {
      calls++;
      assert.equal(url.href, baseUrl.replace(/\/+$/, "") + "/chat/completions");
      assert.equal(key, seed.apiKey);
      assert.equal(signal?.aborted, false);
      wire = JSON.parse(body!);
      return Response.json({
        choices: [{ message: { content: "OK" }, finish_reason: "stop" }],
      });
    },
  );
  assert.equal(calls, 1);
  assert.equal(result, "OK");
  assert.equal(wire.model, model);
  assert.equal(wire.messages.length, 2);
  for (const forbidden of [
    "tools",
    "store",
    "apiKey",
    "headers",
    "protocol",
    "fetch",
    "temperatureDefault",
    "tool_choice",
  ]) {
    assert.equal(Object.hasOwn(wire, forbidden), false);
  }
  assert.ok(!JSON.stringify([metrics, wire]).includes(seed.apiKey));
  return { wire, protocol: metrics.protocolId };
}

test("summary schema projects only the allowed metadata and model enums from the installed adapters", () => {
  const protocols = modelSchema(gateway, flash).allowedProtocols;
  assert.deepEqual(protocols, [
    "auto",
    "deepseek/chat",
    "openai/chat",
    "kimi/chat",
    "openai-compatible/v1/chat",
  ]);
  const fieldsByAdapter = {
    "openai/chat": ["reasoningEffort", "verbosity", "maxOutputTokens"],
    "kimi/chat": ["reasoningEffort", "cacheTtl", "maxOutputTokens"],
    "openai-compatible/v1/chat": [
      "thinking",
      "reasoningEffort",
      "temperature",
      "topP",
      "maxOutputTokens",
    ],
    "deepseek/chat": [
      "thinking",
      "reasoningEffort",
      "temperature",
      "topP",
      "maxOutputTokens",
    ],
  };
  for (const protocol of protocols) {
    if (protocol === "auto") continue;
    const schema = modelSchema(gateway, flash, protocol);
    assert.deepEqual(
      schema.fields.map((f) => f.key),
      fieldsByAdapter[protocol],
    );
    const meta = ALL_PROTOCOLS.find(
      (p) => p.meta.protocolId === protocol,
    )!.meta;
    for (const field of schema.fields) {
      const spec = meta.fields[field.key];
      assert.ok(spec);
      assert.ok(field.label && field.description);
      if (field.type === "enum") {
        assert.ok(field.values?.length);
        for (const value of field.values!) {
          assert.ok(spec.values!.includes(value));
          assert.ok(field.labels![value]);
        }
      }
      if (field.key === "maxOutputTokens") {
        assert.equal(field.type, "integer");
        assert.deepEqual(
          [field.minimum, field.defaultValue, field.maximum],
          [4096, 4096, 16384],
        );
      }
    }
    assert.doesNotMatch(
      JSON.stringify(schema),
      /https:|apiKey|wireKey|extraBody|headers|responseFormat|toolChoice|private-name/,
    );
  }
  const values = (id: ModelOptions["protocol"], key: string) =>
    modelSchema(gateway, flash, id).fields.find((f) => f.key === key)!.values;
  assert.deepEqual(values("openai/chat", "reasoningEffort"), seven);
  assert.deepEqual(
    values("openai-compatible/v1/chat", "reasoningEffort"),
    seven,
  );
  assert.deepEqual(values("kimi/chat", "reasoningEffort"), [
    "low",
    "high",
    "max",
  ]);
  assert.deepEqual(values("kimi/chat", "cacheTtl"), ["5m", "1h"]);
  assert.deepEqual(values("openai/chat", "verbosity"), [
    "low",
    "medium",
    "high",
  ]);
  assert.deepEqual(values("deepseek/chat", "reasoningEffort"), [
    "low",
    "high",
    "max",
  ]);
});

test("official Flash and Pro apply opposite top-p policies with no surprise request defaults", async () => {
  const disabled = await request(official, flash, {});
  assert.deepEqual(disabled.wire.thinking, { type: "disabled" });
  assert.deepEqual(disabled.wire.response_format, { type: "json_object" });
  assert.equal(disabled.wire.max_tokens, 4096);
  assert.equal(disabled.wire.temperature, undefined);
  assert.equal(disabled.wire.reasoning_effort, undefined);
  const on = {
    thinking: "enabled",
    reasoningEffort: "high",
    topP: 0.95,
    maxOutputTokens: 16384,
  };
  for (const probe of [true, false]) {
    const { wire } = await request(official, flash, on, probe);
    assert.deepEqual(wire.thinking, { type: "enabled" });
    assert.equal(wire.max_tokens, probe ? 20 : 16384);
    assert.equal(wire.reasoning_effort, "high");
    assert.equal(wire.temperature, undefined);
    assert.equal(wire.top_p, 0.95);
    assert.deepEqual(
      wire.response_format,
      probe ? undefined : { type: "json_object" },
    );
  }
  assert.equal(
    (await request(official, flash, { temperature: 0 })).wire.temperature,
    0,
  );
  const defaultPro = await request(official, pro, { reasoningEffort: "max" });
  assert.equal(defaultPro.wire.thinking, undefined);
  assert.equal(defaultPro.wire.reasoning_effort, "max");
  assert.equal(defaultPro.wire.top_p, undefined);
  const plain = await request(official, pro, {
    thinking: "disabled",
    topP: 0.6,
  });
  assert.equal(plain.wire.top_p, 0.6);
  assert.equal(plain.wire.response_format, undefined);
  assert.equal(
    modelPlan({ ...seed, baseUrl: official }, flash, false).timeoutMs,
    120000,
  );
  assert.equal(
    modelPlan({ ...seed, baseUrl: official }, flash, true).timeoutMs,
    90000,
  );
});

test("per-model explicit profiles change only protocol fields, never target host, credentials or sibling behavior", async () => {
  const mapping = {
    [flash]: {
      protocol: "openai/chat" as const,
      verbosity: "high",
      reasoningEffort: "medium",
    },
    [pro]: {
      protocol: "kimi/chat" as const,
      cacheTtl: "1h",
      reasoningEffort: "low",
    },
  };
  const p = { ...seed, modelOptions: mapping };
  const openai = await request(gateway, flash, effectiveOptions(p, flash));
  assert.equal(openai.protocol, "openai/chat");
  assert.equal(openai.wire.verbosity, "high");
  assert.equal(openai.wire.reasoning_effort, "medium");
  assert.equal(openai.wire.max_completion_tokens, 4096);
  assert.equal(openai.wire.max_tokens, undefined);
  assert.equal(openai.wire.thinking, undefined);
  const kimi = await request(gateway, pro, effectiveOptions(p, pro));
  assert.equal(kimi.protocol, "kimi/chat");
  assert.equal(kimi.wire.prompt_cache_options.ttl, "1h");
  assert.equal(kimi.wire.reasoning_effort, "low");
  const other = await request(gateway, "other", effectiveOptions(p, "other"));
  assert.equal(other.protocol, "openai-compatible/v1/chat");
  assert.equal(other.wire.max_tokens, 4096);
  const proxy = await request(gateway, flash, {
    protocol: "deepseek/chat",
    thinking: "disabled",
    temperature: 0.5,
  });
  assert.equal(proxy.protocol, "deepseek/chat");
  assert.equal(proxy.wire.temperature, 0.5);
  assert.equal(proxy.wire.response_format, undefined);
  const compatible = await request(gateway, "test", {
    thinking: "disabled",
    topP: 0.7,
  });
  assert.equal(compatible.wire.top_p, 0.7);
  assert.deepEqual(compatible.wire.thinking, { type: "disabled" });
  const dash = await request(
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "qwen-plus",
    { temperature: 0.3 },
  );
  assert.equal(dash.wire.enable_thinking, false);
  assert.equal(dash.wire.thinking, undefined);
});

test("schema and dispatch reject invalid combinations and non-task fields before any transport call", async () => {
  const invalid: [string, string, unknown][] = [
    [official, flash, { protocol: "openai-compatible/v1/chat" }],
    [official, flash, { thinking: "enabled", topP: 0.94 }],
    [official, flash, { thinking: "enabled", temperature: 0 }],
    [official, flash, { thinking: "disabled", topP: 1 }],
    [official, flash, { reasoningEffort: "high" }],
    [official, pro, { thinking: "enabled", topP: 0.95 }],
    [official, pro, { temperature: 0.5 }],
    [official, pro, { reasoningEffort: "minimal" }],
    [official + "/proxy", flash, { temperature: 0.5 }],
    ["https://api.openai.com/v1", "x", { temperature: 0.5 }],
    [
      "https://api.moonshot.cn/v1",
      "x",
      { protocol: "openai-compatible/v1/chat" },
    ],
    [
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "x",
      { thinking: "enabled" },
    ],
    [gateway, flash, { protocol: "kimi/chat", cacheTtl: "3d" }],
    [gateway, flash, { protocol: "openai/chat", verbosity: "max" }],
    [gateway, flash, { protocol: "openai/chat", temperature: 0.1 }],
    [gateway, flash, { protocol: "toString" }],
    [gateway, flash, { thinking: "disabled", reasoningEffort: "none" }],
    [gateway, flash, { thinking: "enabled", temperature: 0 }],
    [gateway, flash, { reasoningEffort: "max", topP: 0.3 }],
    [gateway, flash, { topP: 0.1, temperature: 0 }],
    [gateway, flash, { maxOutputTokens: 4095 }],
    [gateway, flash, { maxOutputTokens: 16385 }],
    [gateway, flash, { maxOutputTokens: 4096.5 }],
    [gateway, flash, { topP: NaN }],
    [gateway, flash, { temperature: "1" }],
    ...[
      "extraBody",
      "messages",
      "tools",
      "headers",
      "responseFormat",
      "store",
      "fetch",
      "apiKey",
      "timeoutMs",
      "baseUrl",
      "max_tokens",
      "constructor",
    ].map(
      (key) =>
        [gateway, flash, { [key]: "hidden-value" }] as [
          string,
          string,
          unknown,
        ],
    ),
  ];
  let calls = 0;
  for (const [baseUrl, name, input] of invalid) {
    const options = input as ModelOptions;
    const failed = (e: unknown) =>
      e instanceof Fault &&
      e.code === "INVALID_PARAMETERS" &&
      !e.message.includes("hidden-value");
    assert.throws(
      () =>
        validateModelOptions(
          modelSchema(baseUrl, name, options.protocol),
          options,
        ),
      failed,
    );
    await assert.rejects(
      chat(
        { ...seed, baseUrl, modelOptions: { [name]: options } },
        name,
        "system",
        "prompt",
        {},
        async () => {
          calls++;
        },
      ),
      failed,
    );
  }
  assert.equal(calls, 0);
});

test("temperature compatibility distinguishes reset from zero and ignores prototype names", () => {
  const legacy = { ...seed, temperature: 0.25 };
  assert.deepEqual(effectiveOptions(legacy, flash), { temperature: 0.25 });
  assert.deepEqual(
    effectiveOptions(
      { ...legacy, modelParameters: { [flash]: { temperature: 0 } } },
      flash,
    ),
    { temperature: 0 },
  );
  assert.deepEqual(
    effectiveOptions({ ...legacy, modelOptions: {} }, flash),
    {},
  );
  assert.deepEqual(
    effectiveOptions({ ...legacy, modelOptions: {} }, "toString"),
    {},
  );
  assert.equal(
    temperatureSupported(
      { ...legacy, modelOptions: { [flash]: { thinking: "enabled" } } },
      flash,
    ),
    false,
  );
  assert.equal(
    temperatureSupported(
      { ...legacy, modelOptions: { [flash]: { topP: 1 } } },
      flash,
    ),
    false,
  );
});

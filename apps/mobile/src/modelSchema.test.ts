import { expect, it } from "vitest";
import {
  defaultLabel,
  evaluateOptions,
  initialDraft,
  modelPatch,
  numberHint,
  own,
  sameDraft,
  supportedSchema,
  updateDraft,
  visible,
  type Schema,
} from "./modelSchema";

// Synthetic third-party keys intentionally do not match existing Foundation fields.
const schema: Schema = {
  protocol: "example/chat",
  allowedProtocols: ["auto", "example/chat"],
  notes: [],
  fields: [
    {
      key: "mode",
      type: "enum",
      label: "模式",
      description: "",
      values: ["on", "off"],
      labels: { on: "开启", off: "关闭" },
      defaultValue: "off",
    },
    {
      key: "level",
      type: "enum",
      label: "强度",
      description: "",
      values: ["high", "low"],
      visibleWhen: [{ key: "mode", values: ["on"] }],
    },
    {
      key: "fraction",
      type: "number",
      label: "范围",
      description: "",
      minimum: 0.95,
      maximum: 1,
      visibleWhen: [
        { key: "level", values: ["high"] },
        { key: "mode", values: ["on"] },
      ],
    },
    {
      key: "probability",
      type: "number",
      label: "概率",
      description: "",
      minimum: 0,
      maximum: 2,
      visibleWhen: [{ key: "mode", values: [null, "off"] }],
    },
    {
      key: "alternate",
      type: "number",
      label: "互斥",
      description: "",
      minimum: 0,
      maximum: 1,
      conflictsWith: ["probability"],
    },
    {
      key: "count",
      type: "integer",
      label: "输出",
      description: "",
      minimum: 4096,
      maximum: 16384,
      defaultValue: 4096,
    },
  ],
};
const change = (
  options: Record<string, string | number>,
  key: string,
  text: string,
) => updateDraft(schema, initialDraft(options), key, text);
it("renders server labels and defaults without forwarding implied values", () => {
  expect(supportedSchema(schema)).toBe(true);
  expect(defaultLabel(schema.fields[0])).toBe("自动 · 关闭");
  expect(defaultLabel(schema.fields[5])).toBe("自动 · 4096");
  expect(numberHint(schema.fields[5])).toBe("4096 到 16384 · 整数");
  expect(evaluateOptions(schema, initialDraft()).options).toEqual({});
  expect(visible(schema.fields[3], initialDraft())).toBe(true);
  expect(visible(schema.fields[1], initialDraft())).toBe(false);
});
it("removes stale dependent values when changing mode and does not revive them", () => {
  const before = initialDraft({
    mode: "on",
    level: "high",
    fraction: 0.96,
    count: 8192,
  });
  expect(visible(schema.fields[2], before)).toBe(true);
  const after = updateDraft(schema, before, "mode", "off");
  expect(evaluateOptions(schema, after).options).toEqual({
    mode: "off",
    count: 8192,
  });
  const again = updateDraft(schema, after, "mode", "on");
  expect(own(again.values, "level")).toBeUndefined();
  expect(visible(schema.fields[2], again)).toBe(false);
  expect(updateDraft(schema, again, "fraction", "1")).toBe(again);
  expect(own(before.values, "fraction")).toBe("0.96");
});
it("replaces conflicts in both directions and never drops zero", () => {
  expect(change({ probability: 0 }, "alternate", "0.2").values).toEqual({
    alternate: "0.2",
  });
  expect(
    evaluateOptions(schema, change({ alternate: 1 }, "probability", "0"))
      .options,
  ).toEqual({ probability: 0 });
  expect(
    evaluateOptions(schema, initialDraft({ alternate: 1, probability: 1 }))
      .options,
  ).toBeUndefined();
});
it("enforces enum membership, range, dependency and integer limits", () => {
  for (const draft of [
    change({}, "mode", "other"),
    change({}, "count", "4095"),
    change({}, "count", "16384.5"),
    change({}, "count", "1e4"),
    change({ mode: "on", level: "high" }, "fraction", "0.94"),
    initialDraft({ level: "high" }),
    initialDraft({ unexpected: "1" }),
    initialDraft({ protocol: "other" }),
  ]) {
    expect(evaluateOptions(schema, draft).options).toBeUndefined();
  }
  for (const count of [4096, 16384])
    expect(
      evaluateOptions(schema, change({}, "count", String(count))).options,
    ).toEqual({ count });
  expect(
    evaluateOptions(
      schema,
      change({ mode: "on", level: "high" }, "fraction", "0，95"),
    ).options?.fraction,
  ).toBe(0.95);
});
it("only sends a versioned single-model replacement including an explicit reset", () => {
  const saved = { protocol: "example/chat", probability: 0 };
  const draft = initialDraft(saved);
  expect(evaluateOptions(schema, draft).options).toEqual(saved);
  expect(sameDraft(draft, initialDraft())).toBe(false);
  expect(modelPatch("v", "target", saved)).toEqual({
    version: "v",
    modelOptions: { target: saved },
  });
  expect(
    modelPatch("v", "target", evaluateOptions(schema, initialDraft()).options!),
  ).toEqual({ version: "v", modelOptions: { target: {} } });
});
it("fails closed on malformed schemas, duplicate controls or reserved keys", () => {
  for (const field of [
    schema.fields[0],
    { ...schema.fields[0], key: "prototype" },
    { ...schema.fields[0], key: "raw", type: "json" },
    { ...schema.fields[0], key: "bad", values: [] },
  ])
    expect(
      supportedSchema({
        ...schema,
        fields: [...schema.fields, field],
      } as Schema),
    ).toBe(false);
  expect(own({}, "toString")).toBeUndefined();
});

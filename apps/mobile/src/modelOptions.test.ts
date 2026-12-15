import { expect, it } from "vitest";
import {
  modelOption,
  providerBody,
  temperatureChange,
  type Provider,
} from "./modelOptions";

const sample: Provider = {
  id: "custom",
  label: "自定义",
  baseUrl: "https://models.example.com/custom/v1",
  models: ["a", "b", "c"],
  apiKeySet: true,
  temperature: 0.25,
  modelCapabilities: {
    a: { protocol: "openai-compatible/v1/chat", temperature: true },
    b: { protocol: "openai-compatible/v1/chat", temperature: true },
    c: { protocol: "openai/chat", temperature: false },
  },
  modelParameters: { a: { temperature: 0 }, b: { temperature: 0.25 } },
};

it("does not force a provider temperature on new accounts", () => {
  const body = providerBody(
    undefined,
    "  兼容网关 ",
    sample.baseUrl,
    "a，b, a",
    " sample ",
  );
  expect(body).toEqual({
    label: "兼容网关",
    baseUrl: sample.baseUrl,
    models: ["a", "b"],
    apiKey: "sample",
  });
});

it("keeps legacy and custom values untouched when renaming and requires new credentials on URL change", () => {
  const provider = {
    ...sample,
    models: ["my model", "m,1"],
    modelCapabilities: undefined,
    modelParameters: undefined,
  };
  expect(
    providerBody(
      provider,
      "新名称",
      provider.baseUrl,
      provider.models.join(", "),
      "",
    ),
  ).toEqual({
    label: "新名称",
    baseUrl: provider.baseUrl,
    models: provider.models,
  });
  expect(
    providerBody(provider, "更换地址", "https://other.example.com", "a", ""),
  ).toBeUndefined();
  expect(
    providerBody(provider, "更新凭据", provider.baseUrl, "a", "replacement")
      ?.apiKey,
  ).toBe("replacement");
  expect(modelOption(provider, "my model")).toBeUndefined();
});

it("preserves zero-valued siblings and resets only the named model", () => {
  expect(temperatureChange(sample, "b", "").parameters).toEqual({
    a: { temperature: 0 },
  });
  expect(temperatureChange(sample, "a", "").parameters).toEqual({
    b: { temperature: 0.25 },
  });
  expect(
    temperatureChange(
      { ...sample, modelParameters: { a: { temperature: 0 } } },
      "a",
      "",
    ).parameters,
  ).toEqual({});
  expect(
    modelOption({ ...sample, modelParameters: {} }, "a")?.value,
  ).toBeUndefined();
  expect(temperatureChange(sample, "b", "0.250").changed).toBe(false);
});

it("only builds updates from enabled, own capabilities", () => {
  const p = {
    ...sample,
    models: [...sample.models, "toString", "__proto__"],
    modelParameters: {
      ...sample.modelParameters,
      c: { temperature: 1 },
      removed: { temperature: 1 },
    },
  };
  for (const id of ["c", "removed", "toString", "__proto__"]) {
    expect(temperatureChange(p, id, "1").parameters).toBeUndefined();
    expect(modelOption(p, id)?.value).toBeUndefined();
  }
  expect(temperatureChange(p, "a", "1").parameters).toEqual({
    a: { temperature: 1 },
    b: { temperature: 0.25 },
  });
});

it("accepts localized decimals, enforces inclusive 0–2 and rejects invalid drafts", () => {
  for (const [text, value] of [
    ["0", 0],
    ["2", 2],
    ["0,65", 0.65],
    [".5", 0.5],
    ["1。2", 1.2],
  ] as const)
    expect(temperatureChange(sample, "b", text).parameters?.b.temperature).toBe(
      value,
    );
  for (const invalid of ["-1", "2.01", ".", "NaN", "1e-1", "0x1", "0..2"]) {
    const next = temperatureChange(sample, "a", invalid);
    expect(next.error).toBeTruthy();
    expect(next.parameters).toBeUndefined();
  }
});

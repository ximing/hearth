import type { Services } from "./model";

type Capability = { protocol: string; temperature: boolean };
export type ModelParameters = Record<string, { temperature?: number }>;
export type Provider = Services["providers"][number] & {
  models: string[];
  apiKeySet: boolean;
  // Older services only expose a single provider-level temperature. Never
  // infer per-model support from it or write it back on an unrelated edit.
  temperature?: number;
  modelCapabilities?: Record<string, Capability>;
  modelParameters?: ModelParameters;
};
export type Config = Omit<Services, "providers"> & {
  providers: Provider[];
  modelParametersVersion?: number;
};

function own<T>(values: Record<string, T> | undefined, key: string) {
  return values && Object.prototype.hasOwnProperty.call(values, key)
    ? values[key]
    : undefined;
}

export function modelOption(p: Provider, model: string) {
  const cap = own(p.modelCapabilities, model);
  if (!cap || !p.models.includes(model)) return;
  const editable = cap.temperature === true;
  const value = editable
    ? own(p.modelParameters, model)?.temperature
    : undefined;
  return { editable, value, protocol: cap.protocol };
}

export function temperatureChange(p: Provider, model: string, draft: string) {
  const option = modelOption(p, model);
  if (!option?.editable) return { changed: false };
  const text = draft.trim().replace(/[，,。]/, ".");
  const value = text === "" ? undefined : Number(text);
  if (
    value !== undefined &&
    (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 2)
  )
    return {
      changed: true,
      error: "请输入 0 到 2 之间的数字，或留空使用模型默认值。",
    };
  if (value === option.value) return { changed: false };

  // This PATCH replaces the whole map. A reset removes only the chosen entry.
  const entries: [string, { temperature: number }][] = [];
  for (const id of p.models) {
    const temperature = id === model ? value : modelOption(p, id)?.value;
    if (temperature !== undefined) entries.push([id, { temperature }]);
  }
  return { changed: true, parameters: Object.fromEntries(entries) };
}

export function providerBody(
  provider: Provider | undefined,
  label: string,
  address: string,
  ids: string,
  key: string,
) {
  const baseUrl = address.trim();
  const apiKey = key.trim();
  const models =
    provider && ids === provider.models.join(", ")
      ? provider.models
      : [
          ...new Set(
            ids
              .split(/[,，\n]+/)
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        ];
  if (
    !label.trim() ||
    !models.length ||
    !baseUrl.startsWith("https://") ||
    ((!provider?.apiKeySet || provider.baseUrl !== baseUrl) && !apiKey)
  )
    return;
  return {
    label: label.trim(),
    baseUrl,
    models,
    ...(apiKey ? { apiKey } : {}),
  };
}

import { isIP } from "node:net";
import { z } from "zod";
import type { ProtocolFieldMetadata } from "@soiljs/models";
import { deepseekChat } from "@soiljs/models/deepseek";
import { kimiChat } from "@soiljs/models/kimi";
import { openaiChat } from "@soiljs/models/openai";
import { openaiCompatibleChat } from "@soiljs/models/openai-compatible";
import { Fault } from "./base.js";

export function publicUrl(raw: string, signed = false) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (!signed && url.search) ||
    isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
    !url.hostname.includes(".") ||
    url.hostname.endsWith(".local")
  )
    throw new Fault("INVALID_URL", "仅支持公网 HTTPS 服务地址");
  return url;
}

const adapters = {
  "deepseek/chat": deepseekChat,
  "openai/chat": openaiChat,
  "kimi/chat": kimiChat,
  "openai-compatible/v1/chat": openaiCompatibleChat,
};
export const protocolSchema = z.enum([
  "auto",
  "deepseek/chat",
  "openai/chat",
  "kimi/chat",
  "openai-compatible/v1/chat",
]);
type Protocol = z.infer<typeof protocolSchema>;
const protocolLabels: Record<Protocol, string> = {
  auto: "自动识别",
  "deepseek/chat": "DeepSeek Chat",
  "openai/chat": "OpenAI Chat",
  "kimi/chat": "Kimi Chat",
  "openai-compatible/v1/chat": "OpenAI 兼容",
};
export const modelProtocols = protocolSchema.options.map((id) => ({
  id,
  label: protocolLabels[id],
}));

const choice = z.string().min(1).max(64).optional();
const number = z.number().finite().optional();
// A small allowlist is intentional. SDK transport, tools, storage, arbitrary
// extensions and output structure are owned by the server, never by the form.
export const modelOptionsSchema = z
  .object({
    protocol: protocolSchema.optional(),
    thinking: choice,
    reasoningEffort: choice,
    verbosity: choice,
    cacheTtl: choice,
    temperature: number,
    topP: number,
    maxOutputTokens: number,
  })
  .strict();
export type ModelOptions = z.infer<typeof modelOptionsSchema>;
type Key = Exclude<keyof ModelOptions, "protocol">;
type Condition = { key: Key; values: (string | null)[] };
type Field = {
  key: Key;
  label: string;
  type: "enum" | "number" | "integer";
  description: string;
  values?: string[];
  labels?: Record<string, string>;
  minimum?: number;
  maximum?: number;
  defaultValue?: string | number;
  conflictsWith?: Key[];
  visibleWhen?: Condition[];
};

const copy: Record<Key, [string, string]> = {
  thinking: [
    "思考模式",
    "开启后可能增加耗时和费用。思考模式会影响可用的采样参数。",
  ],
  reasoningEffort: [
    "推理强度",
    "较高的强度可能消耗更多推理额度，减少正文可用的输出空间。",
  ],
  verbosity: ["回复详略", "控制措辞的详略，回顾仍按固定结构生成。"],
  cacheTtl: ["提示缓存时长", "指定服务商提示缓存的有效时间。"],
  temperature: [
    "采样温度",
    "数值越低，措辞通常越稳定。温度与 Top P 只选一项。",
  ],
  topP: ["Top P", "只在累计概率范围内采样。温度与 Top P 只选一项。"],
  maxOutputTokens: [
    "最大输出 Token 数",
    "总结默认 4096。提高上限可能增加耗时和费用，包含推理消耗时正文仍可能被截断。连通性测试固定为 20。",
  ],
};
const labels: Record<string, string> = {
  enabled: "开启",
  disabled: "关闭",
  none: "不推理",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
  "5m": "5 分钟",
  "1h": "1 小时",
};

function invalid(): never {
  throw new Fault("INVALID_PARAMETERS", "请核对协议、模型参数范围和互斥选项");
}

function routing(baseUrl: string, model: string, requested: Protocol = "auto") {
  const url = publicUrl(baseUrl);
  const host = url.hostname.replace(/\.$/, "");
  const base = url.pathname.replace(/\/+$/, "");
  const deepSeek =
    url.origin === "https://api.deepseek.com" &&
    (base === "" || base === "/v1");
  const dash = host === "dashscope.aliyuncs.com";
  const auto = deepSeek
    ? "deepseek/chat"
    : host === "api.openai.com"
      ? "openai/chat"
      : host === "api.moonshot.cn" || host === "api.moonshot.ai"
        ? "kimi/chat"
        : "openai-compatible/v1/chat";
  const locked =
    auto !== "openai-compatible/v1/chat" ||
    dash ||
    host === "api.deepseek.com" ||
    host === "ark.cn-beijing.volces.com";
  const allowedProtocols: Protocol[] = locked
    ? ["auto", auto]
    : [...protocolSchema.options];
  if (!allowedProtocols.includes(requested)) invalid();
  const protocol = requested === "auto" ? auto : requested;
  const flash = deepSeek && model === "deepseek-flash";
  const pro = deepSeek && model === "deepseek-v4-pro";
  return {
    protocol,
    allowedProtocols,
    adapter: adapters[protocol],
    flash,
    pro,
    dash,
    unknownDeepSeek: host === "api.deepseek.com" && !flash && !pro,
    ark: host === "ark.cn-beijing.volces.com",
  };
}

function fieldFromMeta(key: Key, meta: ProtocolFieldMetadata): Field {
  const [label, description] = copy[key];
  const result: Field = {
    key,
    label,
    description,
    type:
      meta.type === "number" ? (meta.integer ? "integer" : "number") : "enum",
  };
  if (meta.minimum !== undefined) result.minimum = meta.minimum;
  if (meta.maximum !== undefined) result.maximum = meta.maximum;
  if (
    typeof meta.serverDefault === "string" ||
    typeof meta.serverDefault === "number"
  )
    result.defaultValue = meta.serverDefault;
  if (meta.values) {
    result.values = meta.values.filter(
      (v): v is string => typeof v === "string",
    );
  }
  return result;
}

export function modelSchema(
  baseUrl: string,
  model: string,
  requested?: Protocol,
) {
  const {
    protocol,
    allowedProtocols,
    adapter,
    flash,
    pro,
    dash,
    ark,
    unknownDeepSeek,
  } = routing(baseUrl, model, requested);
  const notes: string[] = [];
  const fields: Field[] = [];
  const compatible = adapter === openaiCompatibleChat;
  const deep = adapter === deepseekChat;
  if (compatible)
    notes.push(
      "兼容网关可接受哪些参数由具体服务商和模型决定。无法确认时请保留默认值。",
    );
  if (flash)
    notes.push(
      "官方 Flash 默认关闭思考并按 JSON 输出。开启思考后可设置推理强度和 Top P。",
    );
  if (pro) notes.push("官方 V4 Pro 默认开启思考。关闭后可调整温度或 Top P。");
  if (unknownDeepSeek)
    notes.push("此地址或模型尚未核实思考和采样能力，仅提供输出上限。");
  if (dash) notes.push("百炼使用兼容接口，围炉固定关闭思考。");
  if (ark)
    notes.push(
      "火山方舟的思考能力取决于接入点，围炉沿用原接口，不发送通用思考参数。",
    );
  const order = Object.keys(copy) as Key[];
  for (const key of order) {
    const meta = adapter.meta.fields[key];
    if (!meta || (unknownDeepSeek && key !== "maxOutputTokens")) continue;
    if ((dash || ark) && (key === "thinking" || key === "reasoningEffort"))
      continue;
    const f = fieldFromMeta(key, meta);
    if (key === "maxOutputTokens") {
      f.minimum = Math.max(4096, meta.minimum ?? 0);
      f.maximum = Math.min(16384, meta.maximum ?? Infinity);
      f.defaultValue = 4096;
    }
    if (key === "thinking") {
      if (deep) f.defaultValue = flash ? "disabled" : "enabled";
      if (compatible) f.conflictsWith = ["reasoningEffort"];
    }
    if (key === "reasoningEffort") {
      if (compatible) f.conflictsWith = ["thinking"];
      if (deep) {
        // Official Chat maps minimal to low and medium/xhigh to high.
        // Disabling thinking is owned by the dedicated switch.
        f.values = f.values?.filter((v) => ["low", "high", "max"].includes(v));
        f.visibleWhen = [
          { key: "thinking", values: flash ? ["enabled"] : [null, "enabled"] },
        ];
      }
    }
    if (key === "temperature" || key === "topP") {
      if (deep) {
        if (key === "topP" && flash) {
          f.minimum = Math.max(f.minimum ?? 0, 0.95);
          f.description =
            "Flash 开启思考时可设为 0.95 到 1。关闭思考时服务商固定使用 1。";
          f.visibleWhen = [{ key: "thinking", values: ["enabled"] }];
        } else {
          f.visibleWhen = [
            {
              key: "thinking",
              values: flash ? [null, "disabled"] : ["disabled"],
            },
          ];
          if (flash)
            f.description = "关闭思考时生效，数值越低，措辞通常越稳定。";
        }
      } else if (!dash && !ark) {
        f.visibleWhen = [
          { key: "thinking", values: [null, "disabled"] },
          { key: "reasoningEffort", values: [null, "none"] },
        ];
      }
      f.conflictsWith = [key === "temperature" ? "topP" : "temperature"];
    }
    if (f.values) {
      f.labels = Object.fromEntries(f.values.map((v) => [v, labels[v] ?? v]));
    }
    fields.push(f);
  }
  return { protocol, allowedProtocols, fields, notes };
}
export type ModelSchema = ReturnType<typeof modelSchema>;
function active(f: Field, values: ModelOptions) {
  return (f.visibleWhen ?? []).every((c) =>
    c.values.some((value) => value === (values[c.key] ?? null)),
  );
}

export function validateModelOptions(
  schema: ModelSchema,
  options: ModelOptions,
): void {
  const parsed = modelOptionsSchema.safeParse(options);
  if (!parsed.success) invalid();
  const input = parsed.data;
  if (
    input.protocol &&
    input.protocol !== "auto" &&
    input.protocol !== schema.protocol
  )
    invalid();
  for (const [key, value] of Object.entries(input)) {
    if (key === "protocol" || value === undefined) continue;
    const field = schema.fields.find((f) => f.key === key);
    if (
      !field ||
      !active(field, input) ||
      field.conflictsWith?.some((other) => input[other] !== undefined)
    )
      invalid();
    if (field.type === "enum") {
      if (typeof value !== "string" || !field.values?.includes(value))
        invalid();
    } else if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (field.type === "integer" && !Number.isSafeInteger(value)) ||
      (field.minimum !== undefined && value < field.minimum) ||
      (field.maximum !== undefined && value > field.maximum)
    )
      invalid();
  }
}

type Configured = {
  baseUrl: string;
  temperature?: number;
  modelParameters?: Record<string, { temperature?: number }>;
  modelOptions?: Record<string, ModelOptions>;
};
export function effectiveOptions(p: Configured, model: string): ModelOptions {
  if (p.modelOptions)
    return Object.hasOwn(p.modelOptions, model)
      ? { ...p.modelOptions[model] }
      : {};
  const legacy =
    p.modelParameters === undefined
      ? p.temperature
      : Object.hasOwn(p.modelParameters, model)
        ? p.modelParameters[model].temperature
        : undefined;
  if (legacy === undefined || !availableTemperature(p.baseUrl, model, {}))
    return {};
  return { temperature: legacy };
}
function availableTemperature(
  baseUrl: string,
  model: string,
  options: ModelOptions,
) {
  const field = modelSchema(baseUrl, model, options.protocol).fields.find(
    (f) => f.key === "temperature",
  );
  return !!field && active(field, options) && options.topP === undefined;
}
export function temperatureSupported(p: Configured, model: string) {
  return availableTemperature(p.baseUrl, model, effectiveOptions(p, model));
}

// Re-evaluate the task policy at dispatch. Never pass an unchecked object to
// the SDK, even if the settings were once valid or came from an older build.
export function modelPlan(p: Configured, model: string, probe: boolean) {
  const options = effectiveOptions(p, model);
  const schema = modelSchema(p.baseUrl, model, options.protocol);
  validateModelOptions(schema, options);
  const { adapter, flash, dash } = routing(p.baseUrl, model, options.protocol);
  const fields: Record<string, unknown> = {};
  for (const field of schema.fields) {
    const value = options[field.key];
    if (value !== undefined)
      fields[field.key] = field.key === "thinking" ? { type: value } : value;
  }
  if (flash) {
    fields.thinking ??= { type: "disabled" };
    if (!probe) fields.responseFormat = { type: "json_object" };
  }
  if (dash) fields.extraBody = { enable_thinking: false };
  fields.maxOutputTokens = probe ? 20 : (options.maxOutputTokens ?? 4096);
  return { adapter, fields, timeoutMs: flash && !probe ? 120_000 : 90_000 };
}

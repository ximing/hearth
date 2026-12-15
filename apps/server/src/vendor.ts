import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { randomUUID, createHmac } from "node:crypto";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { z } from "zod";
import { ModelError, type BoundModel } from "@soiljs/models";
import { deepseekChat } from "@soiljs/models/deepseek";
import { kimiChat } from "@soiljs/models/kimi";
import { openaiChat } from "@soiljs/models/openai";
import { openaiCompatibleChat } from "@soiljs/models/openai-compatible";
import { Fault, hash } from "./base.js";
import type { Speech, Provider } from "./settings.js";
import { parseSentences } from "./transcript.js";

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
// Resolve once per request and pin the validated address. Never follow redirects with secrets.
async function external(
  url: URL,
  auth?: string,
  body?: string,
  signal = AbortSignal.timeout(90_000),
  onRequest?: () => void,
): Promise<unknown> {
  const endpoints = await lookup(url.hostname, { all: true, family: 4 });
  signal.throwIfAborted();
  if (
    !endpoints.length ||
    endpoints.some((e) => ipaddr.parse(e.address).range() !== "unicast")
  )
    throw Error("blocked");
  return new Promise((resolve, reject) => {
    onRequest?.();
    const req = request(
      url,
      {
        agent: false,
        family: 4,
        lookup: (_name, _opts, cb) => cb(null, endpoints[0].address, 4),
        method: body ? "POST" : "GET",
        signal,
        headers: auth
          ? {
              "content-type": "application/json",
              authorization: "Bearer " + auth,
            }
          : {},
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new ProviderStatus(res.statusCode ?? 0));
          return;
        }
        const chunks: Buffer[] = [];
        let n = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          if ((n += chunk.length) > 48 * 1024 * 1024)
            res.destroy(Error("oversize"));
          else chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const bytes = Buffer.concat(chunks);
            // Soil decodes model responses. Only the standalone Tingwu
            // transcript download needs local JSON parsing.
            resolve(
              body ? new Response(bytes) : JSON.parse(bytes.toString("utf8")),
            );
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
export class ProviderStatus extends Error {
  constructor(readonly status: number) {
    super("HTTP response error");
  }
}

export type ModelMetrics = {
  protocolId?: string;
  status?: number;
  finish?: string;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
};

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

const response = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.unknown(),
        message: z.object({ content: z.unknown() }).nullish(),
      }),
    )
    .nonempty(),
  usage: z
    .object({
      prompt_tokens: z.unknown(),
      completion_tokens: z.unknown(),
      completion_tokens_details: z
        .object({ reasoning_tokens: z.unknown() })
        .nullish()
        .catch(null),
    })
    .nullish()
    .catch(null),
});

// Do not propagate an HTTP body, provider message, credentials, or a parser exception.
function modelFault(error: unknown, metrics: ModelMetrics) {
  if (error instanceof ProviderStatus) {
    metrics.status = error.status;
    switch (error.status) {
      case 401:
      case 403:
        return new Fault(
          "MODEL_AUTH",
          "总结服务拒绝授权，请核对密钥和模型权限",
        );
      case 402:
        return new Fault("MODEL_BALANCE", "总结服务余额不足，请核对供应商账户");
      case 429:
        return new Fault(
          "MODEL_RATE",
          "总结服务请求受限，请核对额度或稍后重试",
        );
      case 408:
      case 504:
        return new Fault("MODEL_TIMEOUT", "总结服务响应超时，请稍后重试总结");
      case 400:
      case 404:
      case 422:
        return new Fault(
          "MODEL_REQUEST",
          "总结服务拒绝请求，请核对服务地址、模型和输入长度",
        );
      default:
        return new Fault("MODEL_SERVICE", "总结服务暂时不可用，请稍后重试");
    }
  }
  if (
    error instanceof Error &&
    ["AbortError", "TimeoutError"].includes(error.name)
  )
    return new Fault("MODEL_TIMEOUT", "总结服务响应超时，请稍后重试总结");
  if (error instanceof SyntaxError)
    return new Fault(
      "MODEL_RESPONSE",
      "总结服务响应无法解析，请检查接口兼容性",
    );
  return new Fault(
    "MODEL_NETWORK",
    "无法连接总结服务，请检查服务地址或稍后重试",
  );
}

// Paths belong to the account. Never infer vendor-specific parameters just
// from a model name on a third-party gateway, or rewrite the configured URL.
export function modelPolicy(baseUrl: string, model: string) {
  const url = publicUrl(baseUrl);
  const host = url.hostname.replace(/\.$/, "");
  const base = url.pathname.replace(/\/+$/, "");
  const deepSeek =
    url.origin === "https://api.deepseek.com" &&
    (base === "" || base === "/v1");
  const flash = deepSeek && model === "deepseek-flash";
  const adapter = deepSeek
    ? deepseekChat
    : host === "api.openai.com"
      ? openaiChat
      : host === "api.moonshot.cn" || host === "api.moonshot.ai"
        ? kimiChat
        : openaiCompatibleChat;
  const temperature =
    !!adapter.meta.fields.temperature && (host !== "api.deepseek.com" || flash);
  return { adapter, protocol: adapter.meta.protocolId, flash, temperature };
}

export function modelTemperature(p: Provider, name: string) {
  if (!modelPolicy(p.baseUrl, name).temperature) return undefined;
  if (p.modelParameters === undefined) return p.temperature;
  return Object.hasOwn(p.modelParameters, name)
    ? p.modelParameters[name].temperature
    : undefined;
}

type ChatOptions = {
  probe?: boolean;
  metrics?: ModelMetrics;
  onRequest?: () => void;
};

export async function chat(
  p: Provider,
  model: string,
  system: string,
  prompt: string,
  options: ChatOptions = {},
  transport = external,
) {
  const url = publicUrl(p.baseUrl);
  const metrics = options.metrics ?? {};
  const { adapter, flash } = modelPolicy(p.baseUrl, model);
  const temperature = modelTemperature(p, model);
  const base = url.pathname.replace(/\/+$/, "");
  const baseUrl = url.origin + base;
  url.pathname = base + "/chat/completions";
  const signal = AbortSignal.timeout(
    flash && !options.probe ? 120_000 : 90_000,
  );
  let failure: Fault | undefined;
  let sent = false;
  // The SDK must always use Hearth's pinned HTTPS transport, including probes.
  // Refuse any unexpected endpoint, request shape, or second physical attempt.
  const pinnedFetch: typeof fetch = async (input, init) => {
    if (
      sent ||
      String(input) !== url.href ||
      init?.method !== "POST" ||
      typeof init.body !== "string" ||
      new Headers(init.headers).get("authorization") !== "Bearer " + p.apiKey
    )
      throw Error("Invalid model dispatch");
    signal.throwIfAborted();
    sent = true;
    try {
      const data = await transport(
        url,
        p.apiKey,
        init.body,
        signal,
        options.onRequest,
      );
      signal.throwIfAborted();
      metrics.status = 200;
      return data instanceof Response ? data : Response.json(data);
    } catch (error) {
      failure = modelFault(signal.aborted ? signal.reason : error, metrics);
      throw failure;
    }
  };
  let result;
  try {
    const common = {
      model,
      baseUrl,
      apiKey: p.apiKey,
      fetch: pinnedFetch,
      maxOutputTokens: options.probe ? 20 : 4096,
    };
    const sampling = temperature !== undefined ? { temperature } : {};
    let bound: BoundModel;
    if (adapter === deepseekChat)
      bound = deepseekChat.bind({
        ...common,
        ...sampling,
        ...(flash ? { thinking: { type: "disabled" as const } } : {}),
        ...(flash && !options.probe
          ? { responseFormat: { type: "json_object" as const } }
          : {}),
      });
    else if (adapter === openaiChat) bound = openaiChat.bind(common);
    else if (adapter === kimiChat) bound = kimiChat.bind(common);
    else
      bound = openaiCompatibleChat.bind({
        ...common,
        ...sampling,
        ...(url.hostname === "dashscope.aliyuncs.com"
          ? { extraBody: { enable_thinking: false } }
          : {}),
      });
    metrics.protocolId = bound.protocolId;
    result = await bound.generate({
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      signal,
    });
  } catch (error) {
    if (failure) throw failure;
    if (error instanceof ModelError && error.code === "invalid_response")
      throw new Fault(
        "MODEL_RESPONSE",
        "总结服务响应格式不兼容，请检查模型接口",
      );
    if (error instanceof ModelError && error.code === "invalid_request")
      throw new Fault("MODEL_REQUEST", "总结请求无效，请核对模型参数");
    throw modelFault(signal.aborted ? signal.reason : error, metrics);
  }
  // Keep the original finish reason and reasoning counter where Soil's
  // normalized result would collapse them. Never log or store the raw payload.
  const parsed = response.safeParse(result.rawResponse);
  if (!parsed.success)
    throw new Fault("MODEL_RESPONSE", "总结服务响应格式不兼容，请检查模型接口");
  const { choices, usage } = parsed.data;
  metrics.inputTokens = count(result.usage.inputTokens);
  metrics.outputTokens = count(result.usage.outputTokens);
  metrics.reasoningTokens = count(
    usage?.completion_tokens_details?.reasoning_tokens,
  );
  const { finish_reason: reason, message } = choices[0];
  switch (
    reason === "insufficient_system_resource" ? reason : result.finishReason
  ) {
    case "length":
      metrics.finish = "length";
      throw new Fault(
        "MODEL_LENGTH",
        "总结输出被截断，逐字稿已保留，请重试总结",
      );
    case "content_filter":
      metrics.finish = "content_filter";
      throw new Fault("MODEL_FILTER", "总结服务未返回可用内容，逐字稿已保留");
    case "insufficient_system_resource":
      metrics.finish = "resource";
      throw new Fault("MODEL_SERVICE", "总结服务资源不足，请稍后重试");
    default:
      metrics.finish = result.finishReason === "stop" ? "stop" : "other";
  }
  const text = result.text;
  if (typeof message?.content !== "string" || !text.trim())
    throw new Fault(
      "MODEL_EMPTY",
      "总结服务未返回正文，逐字稿已保留，请重试总结",
    );
  return text;
}

const host = "tingwu.cn-beijing.aliyuncs.com";
async function call(cfg: Speech, task: string | null, data?: unknown) {
  const method = task ? "GET" : "PUT";
  const uri =
    "/openapi/tingwu/v2/tasks" + (task ? "/" + encodeURIComponent(task) : "");
  const query = task ? "" : "type=offline";
  const body = task ? "" : JSON.stringify(data);
  const headers: Record<string, string> = {
    host,
    "x-acs-action": task ? "GetTaskInfo" : "CreateTask",
    "x-acs-version": "2023-09-30",
    "x-acs-date": new Date().toISOString().slice(0, 19) + "Z",
    "x-acs-content-sha256": hash(body),
    "x-acs-signature-nonce": randomUUID(),
  };
  if (!task) headers["content-type"] = "application/json";
  const names = Object.keys(headers).sort();
  const canonical = [
    method,
    uri,
    query,
    names.map((k) => k + ":" + headers[k] + "\n").join(""),
    names.join(";"),
    hash(body),
  ].join("\n");
  const algo = "ACS3-HMAC-SHA256";
  const signature = createHmac("sha256", cfg.accessKeySecret)
    .update(algo + "\n" + hash(canonical))
    .digest("hex");
  headers.authorization =
    algo +
    " Credential=" +
    cfg.accessKeyId +
    ",SignedHeaders=" +
    names.join(";") +
    ",Signature=" +
    signature;
  const res = await fetch(
    "https://" + host + uri + (query ? "?" + query : ""),
    {
      method,
      headers,
      body: body || undefined,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    },
  );
  const json = (await res.json()) as {
    Code?: string;
    Message?: string;
    Data?: {
      TaskId: string;
      TaskStatus: string;
      Result?: { Transcription?: string };
    };
  };
  return { ok: res.ok && String(json.Code) === "0", ...json };
}
export async function checkSpeech(cfg: Speech) {
  const r = await call(cfg, randomUUID().replaceAll("-", ""));
  if (
    !r.ok &&
    !/Task.*(NotExist|NotFound|Not[_ ]Exist|不存在|not found|does not exist)/i.test(
      (r.Code ?? "") + " " + (r.Message ?? ""),
    )
  )
    throw Error("denied");
}
export async function submit(
  cfg: Speech,
  url: string,
  id: string,
  count: number,
) {
  const r = await call(cfg, null, {
    AppKey: cfg.appKey,
    Input: { FileUrl: url, SourceLanguage: "cn", TaskKey: id },
    Parameters: {
      Transcription: {
        DiarizationEnabled: true,
        Diarization: { SpeakerCount: count === 2 ? 2 : 0 },
      },
    },
  });
  if (!r.ok || !r.Data?.TaskId)
    throw new Fault("SPEECH", "听悟任务未能创建，请检查个人授权与余额");
  return r.Data.TaskId;
}
export async function poll(cfg: Speech, task: string) {
  const r = await call(cfg, task);
  if (!r.ok || !r.Data) throw Error("lookup");
  if (["INVALID", "FAILED"].includes(r.Data.TaskStatus))
    throw new Fault("TRANSCRIPTION", "听悟未能识别本次录音");
  if (r.Data.TaskStatus !== "COMPLETED") return null;
  const path = r.Data.Result?.Transcription;
  if (!path) throw Error("no transcript");
  const url = publicUrl(path.replace(/^http:/, "https:"), true);
  return parseSentences(await external(url));
}

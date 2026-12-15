import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { randomUUID, createHmac } from "node:crypto";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { z } from "zod";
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
): Promise<unknown> {
  const endpoints = await lookup(url.hostname, { all: true, family: 4 });
  signal.throwIfAborted();
  if (
    !endpoints.length ||
    endpoints.some((e) => ipaddr.parse(e.address).range() !== "unicast")
  )
    throw Error("blocked");
  return new Promise((resolve, reject) => {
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
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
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

type ChatOptions = { probe?: boolean; metrics?: ModelMetrics };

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
  const base = url.pathname.replace(/\/+$/, "");
  // Only the native DeepSeek Chat Completions endpoint supports this exact option set.
  const flash =
    url.origin === "https://api.deepseek.com" &&
    (base === "" || base === "/v1") &&
    model === "deepseek-flash";
  url.pathname = base + "/chat/completions";
  const body = JSON.stringify({
    model,
    temperature: p.temperature,
    max_tokens: options.probe ? 20 : 4096,
    ...(url.hostname === "dashscope.aliyuncs.com"
      ? { enable_thinking: false }
      : {}),
    ...(flash ? { thinking: { type: "disabled" } } : {}),
    ...(flash && !options.probe
      ? { response_format: { type: "json_object" } }
      : {}),
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ],
  });
  const signal = AbortSignal.timeout(
    flash && !options.probe ? 120_000 : 90_000,
  );
  let result: unknown;
  // DNS lookup is not abortable. Bound the wait and never send a request after the deadline.
  const timeout = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
  try {
    result = await Promise.race([
      transport(url, p.apiKey, body, signal),
      timeout,
    ]);
    metrics.status = 200;
  } catch (error) {
    throw modelFault(signal.aborted ? signal.reason : error, metrics);
  }
  const parsed = response.safeParse(result);
  if (!parsed.success)
    throw new Fault("MODEL_RESPONSE", "总结服务响应格式不兼容，请检查模型接口");
  const { choices, usage } = parsed.data;
  metrics.inputTokens = count(usage?.prompt_tokens);
  metrics.outputTokens = count(usage?.completion_tokens);
  metrics.reasoningTokens = count(
    usage?.completion_tokens_details?.reasoning_tokens,
  );
  const { finish_reason: reason, message } = choices[0];
  switch (reason) {
    case "length":
    case "max_tokens":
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
      metrics.finish = reason === "stop" ? "stop" : "other";
  }
  const text = message?.content;
  if (typeof text !== "string" || !text.trim())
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

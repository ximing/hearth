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
): Promise<unknown> {
  const endpoints = await lookup(url.hostname, { all: true, family: 4 });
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
        signal: AbortSignal.timeout(90_000),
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
          reject(Error("external"));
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
export async function chat(
  p: Provider,
  model: string,
  system: string,
  prompt: string,
  limit = 4096,
) {
  const url = publicUrl(p.baseUrl);
  url.pathname = url.pathname.replace(/\/+$/, "") + "/chat/completions";
  const result = await external(
    url,
    p.apiKey,
    JSON.stringify({
      model,
      temperature: p.temperature,
      max_tokens: limit,
      ...(url.hostname === "dashscope.aliyuncs.com"
        ? { enable_thinking: false }
        : {}),
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }),
  );
  return z
    .object({
      choices: z
        .array(z.object({ message: z.object({ content: z.string().min(1) }) }))
        .nonempty(),
    })
    .parse(result).choices[0].message.content;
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

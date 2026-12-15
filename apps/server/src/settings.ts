import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Fault, uid, idOf, seal, unseal, missing } from "./base.js";
import { type Db, type Conn, first } from "./db.js";
import { checkSpeech, chat } from "./vendor.js";
import { isDeepStrictEqual } from "node:util";
import {
  modelOptionsSchema,
  modelProtocols,
  modelSchema,
  validateModelOptions,
  effectiveOptions,
  temperatureSupported,
  protocolSchema,
  publicUrl,
} from "./model-schema.js";

const token = z.string().trim().min(1).max(4096).regex(/^\S+$/);
export const speech = z.object({
  appKey: token,
  accessKeyId: token,
  accessKeySecret: token,
});
const model = z.string().trim().min(1).max(128);
const temperature = z.number().min(0).max(2);
const modelParameters = z.record(
  z.string().min(1).max(128),
  z.object({ temperature: temperature.optional() }).strict(),
);
export const provider = z.object({
  label: z.string().trim().min(1).max(64),
  baseUrl: z.string().url().max(512),
  apiKey: token,
  models: z.array(model).min(1).max(100),
  temperature: temperature.optional(), // Legacy clients used one setting per provider.
  modelParameters: modelParameters.optional(),
  modelOptions: z
    .record(z.string().min(1).max(128), modelOptionsSchema)
    .optional(),
});
export type Provider = z.infer<typeof provider> & { id: string };
export type Speech = z.infer<typeof speech>;
const route = z.object({ providerId: uid, model });
export type State = {
  speech: Speech | null;
  providers: Provider[];
  route: z.infer<typeof route> | null;
};
type Stored = { version: string; encrypted: string };
export async function readSettings(db: Conn, key: Buffer, id: string) {
  const row = await first<Stored>(
    db,
    sql`SELECT version,encrypted FROM settings WHERE owner=${id}`,
  );
  const state: State = row
    ? unseal(key, id, row.encrypted)
    : { speech: null, providers: [], route: null };
  return {
    version: row?.version ?? "00000000-0000-0000-0000-000000000000",
    ...state,
  };
}
function savedOptions(p: Provider) {
  return Object.fromEntries(
    p.models.flatMap((name) => {
      const params = effectiveOptions(p, name);
      return Object.keys(params).length ? [[name, params] as const] : [];
    }),
  );
}

function requireVersion(actual: string, expected?: string) {
  if (expected !== undefined && expected !== actual)
    throw new Fault(
      "SETTINGS_CHANGED",
      "个人设置已变化，请刷新后重新编辑",
      409,
    );
}

const writeProvider = provider.extend({ version: uid.optional() }).strict();
const editProvider = writeProvider.partial();
type Update = z.infer<typeof editProvider>;
function validateWrite(input: Update, current: string) {
  requireVersion(current, input.version);
  if (
    input.modelOptions !== undefined &&
    (!input.version ||
      input.modelParameters !== undefined ||
      input.temperature !== undefined)
  )
    throw new Fault(
      "INVALID_PARAMETERS",
      "请使用当前设置版本，仅提交新版模型参数",
    );
}

function validateNames(p: Provider, values: object) {
  if (Object.keys(values).some((name) => !p.models.includes(name)))
    throw new Fault("INVALID_PARAMETERS", "请核对模型及可用参数");
}

// Older clients replace the temperature map. They cannot change a protocol,
// erase other keys or reintroduce sampling while thinking disables it.
function updateOptions(p: Provider, previous: Provider, input: Update) {
  publicUrl(p.baseUrl);
  validateNames(p, input.modelOptions ?? {});
  validateNames(p, input.modelParameters ?? {});
  const prior = savedOptions(previous);
  if (previous.modelOptions !== undefined || input.modelOptions !== undefined) {
    const values = new Map(Object.entries({ ...prior, ...input.modelOptions }));
    for (const name of values.keys())
      if (!p.models.includes(name)) values.delete(name);
    delete p.temperature;
    delete p.modelParameters;
    p.modelOptions = Object.fromEntries(values);
    for (const name of p.models) {
      const options = { ...values.get(name) };
      if (input.modelParameters && temperatureSupported(p, name)) {
        const temperature = Object.hasOwn(input.modelParameters, name)
          ? input.modelParameters[name].temperature
          : undefined;
        if (temperature === undefined) delete options.temperature;
        else options.temperature = temperature;
      }
      if (options.protocol === "auto") delete options.protocol;
      if (Object.keys(options).length) {
        validateModelOptions(
          modelSchema(p.baseUrl, name, options.protocol),
          options,
        );
        values.set(name, options);
      } else values.delete(name);
    }
    p.modelOptions = Object.fromEntries(values);
    return;
  }
  // Keep v1 encrypted records readable until an advanced edit migrates the
  // whole provider. A cleared override never falls back to a provider default.
  if (
    previous.modelParameters === undefined &&
    input.modelParameters === undefined &&
    input.temperature !== undefined
  )
    return;
  delete p.temperature;
  p.modelParameters =
    input.modelParameters ??
    Object.fromEntries(
      Object.entries(prior).filter(
        ([name]) => p.models.includes(name) && temperatureSupported(p, name),
      ),
    );
  for (const [name, params] of Object.entries(p.modelParameters)) {
    if (params.temperature !== undefined && !temperatureSupported(p, name))
      throw new Fault("INVALID_PARAMETERS", "请核对模型及可用参数");
  }
}

function view(s: State & { version: string }) {
  return {
    modelSchemaVersion: 1,
    modelProtocols,
    modelParametersVersion: 1,
    version: s.version,
    speechConfigured: !!s.speech,
    route: s.route,
    providers: s.providers.map((p) => {
      const options = savedOptions(p);
      const capabilities = Object.fromEntries(
        p.models.map((name) => [
          name,
          {
            protocol: modelSchema(
              p.baseUrl,
              name,
              Object.hasOwn(options, name) ? options[name].protocol : undefined,
            ).protocol,
            temperature: temperatureSupported(p, name),
          },
        ]),
      );
      return {
        id: p.id,
        label: p.label,
        baseUrl: p.baseUrl,
        models: p.models,
        temperature: p.temperature,
        apiKeySet: !!p.apiKey,
        modelOptions: options,
        modelCapabilities: capabilities,
        modelParameters: Object.fromEntries(
          Object.entries(options).flatMap(([name, { temperature }]) =>
            temperature === undefined || !capabilities[name].temperature
              ? []
              : [[name, { temperature }]],
          ),
        ),
      };
    }),
  };
}
export function change(
  db: Db,
  key: Buffer,
  id: string,
  fn: (s: State, version: string) => void,
) {
  return db.transaction(async (tx) => {
    if (
      !(await first(tx, sql`SELECT id FROM accounts WHERE id=${id} FOR UPDATE`))
    )
      throw missing();
    const { version: old, ...state } = await readSettings(tx, key, id);
    const before = structuredClone(state);
    fn(state, old);
    if (isDeepStrictEqual(before, state))
      return view({ ...state, version: old });
    if (
      state.route &&
      !state.providers.some(
        (p) =>
          p.id === state.route?.providerId &&
          p.models.includes(state.route.model),
      )
    )
      throw new Fault("INVALID_ROUTE", "请先选择有效的总结模型");
    const version = randomUUID();
    const enc = seal(key, id, state);
    await tx.execute(sql`INSERT INTO settings(owner,version,encrypted) VALUES(${id},${version},${enc})
    ON CONFLICT(owner) DO UPDATE SET version=excluded.version,encrypted=excluded.encrypted`);
    return view({ ...state, version });
  });
}
function get(s: State, id: string) {
  const p = s.providers.find((p) => p.id === id);
  if (!p) throw missing();
  return p;
}
export function registerSettings(
  app: FastifyInstance,
  db: Db,
  key: Buffer,
  probe: typeof chat = chat,
) {
  const base = "/api/settings",
    providers = base + "/providers",
    asr = base + "/speech";
  app.get(base, async (req) => view(await readSettings(db, key, req.userId)));
  app.put(asr, (req) =>
    change(db, key, req.userId, (s) => {
      s.speech = speech.parse(req.body);
    }),
  );
  app.delete(asr, (req) =>
    change(db, key, req.userId, (s) => {
      s.speech = null;
    }),
  );
  app.put(base + "/route", (req) =>
    change(db, key, req.userId, (s) => {
      s.route = route.parse(req.body);
    }),
  );
  app.post(providers, (req) =>
    change(db, key, req.userId, (s, version) => {
      const input = writeProvider.parse(req.body);
      validateWrite(input, version);
      const { version: _, ...value } = input;
      const p = { ...value, id: randomUUID() };
      if (s.providers.length >= 50)
        throw new Fault("LIMIT", "供应商数量已达上限");
      updateOptions(p, p, input);
      s.providers.push(p);
    }),
  );
  app.patch(providers + "/:id", (req) =>
    change(db, key, req.userId, (s, version) => {
      const p = get(s, idOf(req.params));
      const input = editProvider.parse(req.body);
      validateWrite(input, version);
      if (input.baseUrl && input.baseUrl !== p.baseUrl && !input.apiKey)
        throw new Fault("NEW_KEY", "切换服务地址时请重新填写密钥");
      const { version: _, ...changes } = input;
      const next = { ...p, ...changes };
      updateOptions(next, p, input);
      s.providers[s.providers.indexOf(p)] = next;
      if (s.route?.providerId === p.id && !next.models.includes(s.route.model))
        s.route = null;
    }),
  );
  app.delete(providers + "/:id", (req) =>
    change(db, key, req.userId, (s) => {
      const id = idOf(req.params);
      s.providers = s.providers.filter((p) => p.id !== id);
      if (s.route?.providerId === id) s.route = null;
    }),
  );
  const selectedModel = z.object({ model, version: uid.optional() }).strict();
  app.post(providers + "/:id/schema", async (req) => {
    const input = selectedModel
      .extend({ protocol: protocolSchema.optional() })
      .parse(req.body);
    const state = await readSettings(db, key, req.userId);
    const p = get(state, idOf(req.params));
    if (!p.models.includes(input.model)) throw missing();
    requireVersion(state.version, input.version);
    return modelSchema(
      p.baseUrl,
      input.model,
      input.protocol ?? effectiveOptions(p, input.model).protocol,
    );
  });
  app.post(providers + "/:id/test", async (req) => {
    const input = selectedModel.parse(req.body);
    const state = await readSettings(db, key, req.userId);
    const p = get(state, idOf(req.params));
    if (!p.models.includes(input.model)) throw missing();
    requireVersion(state.version, input.version);
    try {
      await probe(p, input.model, "请仅回复 OK", "测试", { probe: true });
    } catch (error) {
      const code = error instanceof Fault ? error.code : "";
      const reason =
        code === "MODEL_LENGTH"
          ? "模型已连通。测试达到 20 Token 上限，回复被截断。正式总结使用单独的输出上限。"
          : code === "MODEL_EMPTY"
            ? "模型已响应，但没有返回正文。开启思考时，测试的 20 Token 可能只够用于推理。"
            : code === "MODEL_AUTH"
              ? "模型服务拒绝认证，请核对密钥和模型访问权限。"
              : "模型测试失败，请核对地址和模型参数。";
      throw new Fault("TEST_FAILED", reason, 502);
    }
    const current = await first<{ version: string }>(
      db,
      sql`SELECT version FROM settings WHERE owner=${req.userId}`,
    );
    if (!current) throw missing();
    requireVersion(current.version, state.version);
    return { ok: true };
  });
  app.post(asr + "/test", async (req) => {
    const cfg = await readSettings(db, key, req.userId);
    if (!cfg.speech) throw missing();
    try {
      await checkSpeech(cfg.speech);
    } catch {
      throw new Fault(
        "TEST_FAILED",
        "听悟鉴权未能验证，请核对访问密钥及查询权限",
        502,
      );
    }
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Fault, uid, idOf, seal, unseal, missing } from "./base.js";
import { type Db, type Conn, first } from "./db.js";
import { checkSpeech, chat, publicUrl } from "./vendor.js";

const token = z.string().trim().min(1).max(4096).regex(/^\S+$/);
export const speech = z.object({
  appKey: token,
  accessKeyId: token,
  accessKeySecret: token,
});
const model = z.string().trim().min(1).max(128);
export const provider = z.object({
  label: z.string().trim().min(1).max(64),
  baseUrl: z.string().url().max(512),
  apiKey: token,
  models: z.array(model).min(1).max(100),
  temperature: z.number().min(0).max(2).default(0.25),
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
function view(s: State & { version: string }) {
  return {
    version: s.version,
    speechConfigured: !!s.speech,
    route: s.route,
    providers: s.providers.map(({ apiKey, ...rest }) => ({
      ...rest,
      apiKeySet: !!apiKey,
    })),
  };
}
export function change(
  db: Db,
  key: Buffer,
  id: string,
  fn: (s: State) => void,
) {
  return db.transaction(async (tx) => {
    if (
      !(await first(tx, sql`SELECT id FROM accounts WHERE id=${id} FOR UPDATE`))
    )
      throw missing();
    const { version: old, ...state } = await readSettings(tx, key, id);
    fn(state);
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
export function registerSettings(app: FastifyInstance, db: Db, key: Buffer) {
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
    change(db, key, req.userId, (s) => {
      const p = provider.parse(req.body);
      publicUrl(p.baseUrl);
      if (s.providers.length >= 50)
        throw new Fault("LIMIT", "供应商数量已达上限");
      s.providers.push({ ...p, id: randomUUID() });
    }),
  );
  app.patch(providers + "/:id", (req) =>
    change(db, key, req.userId, (s) => {
      const p = get(s, idOf(req.params)),
        input = provider.partial().parse(req.body);
      if (input.baseUrl && input.baseUrl !== p.baseUrl && !input.apiKey)
        throw new Fault("NEW_KEY", "切换服务地址时请重新填写密钥");
      Object.assign(p, input);
      publicUrl(p.baseUrl);
      if (s.route?.providerId === p.id && !p.models.includes(s.route.model))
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
  app.post(providers + "/:id/test", async (req) => {
    const p = get(await readSettings(db, key, req.userId), idOf(req.params));
    const name = z.object({ model }).parse(req.body).model;
    if (!p.models.includes(name)) throw missing();
    try {
      await chat(p, name, "请仅回复 OK", "测试", { probe: true });
    } catch {
      throw new Fault(
        "TEST_FAILED",
        "模型测试失败，请核对地址、密钥和模型名称",
        502,
      );
    }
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

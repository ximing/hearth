import { z } from "zod";
import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
export const uid = z.string().uuid();
export const idOf = (param: unknown) => z.object({ id: uid }).parse(param).id;
const str = z.string().trim().min(1);
export const environment = z.object({
  HOST: str.default("127.0.0.1"),
  PORT: z.coerce.number().int().positive().default(13210),
  DATABASE_URL: str,
  ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
  OIDC_ISSUER: str.url().transform((x) => x.replace(/\/$/, "")),
  OIDC_CLIENT_ID: str,
  OIDC_AUDIENCE: str.default("hearth-api"),
  OIDC_CLIENT_SECRET: str,
  OIDC_DEDICATED_SECRET: str.optional(),
  OIDC_DEDICATED_SUBJECT: uid.optional(),
  OIDC_REDIRECT_URI: str.url(),
  MOBILE_REDIRECT_URI: str.url().default("hearth://auth/callback"),
  TINGWU_URL_HOURS: z.coerce.number().int().min(4).max(25).default(25),
  S3_ENDPOINT: str.url(),
  S3_BUCKET: str,
  S3_REGION: str.default("cn-beijing"),
  S3_ACCESS_KEY_ID: str,
  S3_SECRET_ACCESS_KEY: str,
});
export type Config = z.infer<typeof environment>;
export class Fault extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export const missing = () => new Fault("NOT_FOUND", "没有找到这条记录", 404);
export const denied = () => new Fault("AUTH", "请重新登录", 401);
export const secret = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function seal(key: Buffer, context: string, obj: unknown) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([
    c.update(JSON.stringify(obj), "utf8"),
    c.final(),
  ]);
  return Buffer.concat([iv, c.getAuthTag(), bytes]).toString("base64");
}
export function unseal<T>(key: Buffer, context: string, encrypted: string): T {
  const data = Buffer.from(encrypted, "base64");
  const c = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  c.setAAD(Buffer.from(context));
  c.setAuthTag(data.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([c.update(data.subarray(28)), c.final()]).toString("utf8"),
  );
}

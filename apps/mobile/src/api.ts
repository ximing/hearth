import * as SecureStore from "expo-secure-store";
import * as Browser from "expo-web-browser";
import * as Crypto from "expo-crypto";
import { Service } from "@rabjs/react";
import type { User } from "./model";
const base = (
  process.env.EXPO_PUBLIC_API_URL || "https://hearth.aimo.plus"
).replace(/\/+$/, "");
const key = "hearth-session-" + base.replace(/[^a-z0-9.-]/gi, "_");
type Session = { user: User; token: string };
let session: Session | null = null;
let onExpired: (() => void) | undefined;
export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function message(error: unknown) {
  return error instanceof RequestError
    ? error.message
    : "暂时无法连接，请检查网络后再试。";
}
export function assertOwner(id: string) {
  if (session?.user.id !== id) throw new RequestError(401, "请重新登录。");
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const auth = session;
  if (!auth && path !== "/api/auth/oidc/mobile-exchange")
    throw new RequestError(401, "请重新登录。");
  const cancel = new AbortController();
  // The model probe may consume up to 90 seconds upstream, including reasoning.
  const probe =
    method === "POST" && /^\/api\/settings\/providers\/[^/]+\/test$/.test(path);
  const timeout = setTimeout(() => cancel.abort(), probe ? 95000 : 30000);
  try {
    const res = await fetch(base + path, {
      method,
      signal: cancel.signal,
      headers: {
        ...(auth ? { Authorization: "Bearer " + auth.token } : {}),
        ...(method === "GET" || method === "DELETE"
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body:
        method === "GET" || method === "DELETE"
          ? undefined
          : JSON.stringify(body ?? {}),
    });
    const result = await res.json().catch(() => null);
    if (res.status === 401 && auth && auth === session) onExpired?.();
    if (!res.ok || !result)
      throw new RequestError(
        res.status,
        result?.message || "服务暂时不可用，请稍后再试。",
      );
    return result as T;
  } catch (e) {
    if (probe && cancel.signal.aborted)
      throw new RequestError(
        408,
        "测试等待超时。请求可能已经送达，请先核对服务商用量再决定是否重试。",
      );
    throw e;
  } finally {
    clearTimeout(timeout);
  }
}
// Authenticated thumbnails live only in this session's bounded memory cache.
// Multiple transcript rows for the same speaker share one in-flight request.
const photos = new Map<string, Promise<string>>();
export function loadPhoto(
  photoId: string,
  memberId?: string,
  spaceId?: string,
) {
  const path = spaceId
    ? "/api/spaces/" + spaceId + "/photo"
    : memberId
      ? "/api/members/" + memberId + "/photo"
      : "/api/me/photo";
  const id = path + ":" + photoId;
  const pending = photos.get(id);
  if (pending) return pending;
  const request = api<{ photoId: string; photo: string }>(path).then(
    (result) => {
      if (result.photoId !== photoId) throw new Error("Photo changed");
      return result.photo;
    },
  );
  photos.set(id, request);
  if (photos.size > 32) photos.delete(photos.keys().next().value!);
  void request.catch(() => {
    if (photos.get(id) === request) photos.delete(id);
  });
  return request;
}
let pendingVerifier = "";
export class Account extends Service {
  manual = false;
  cancelLogin() {
    this.manual = false;
    pendingVerifier = "";
    this.error = "";
  }
  async finishLogin(code: string) {
    const next = await api<Session>("/api/auth/oidc/mobile-exchange", "POST", {
      code,
      verifier: pendingVerifier,
    });
    next.user.email ??= "";
    await SecureStore.setItemAsync(key, JSON.stringify(next));
    photos.clear();
    session = next;
    this.user = next.user;
    this.expired = false;
    this.cancelLogin();
  }
  async enterCode(code: string) {
    if (this.busy || !pendingVerifier || !/^[0-9]{8}$/.test(code)) return;
    this.busy = true;
    try {
      await this.finishLogin(code);
    } catch (e) {
      this.error =
        e instanceof RequestError && e.status === 401
          ? "登录码有误或已过期，请核对或重新登录。"
          : message(e);
    } finally {
      this.busy = false;
    }
  }
  ready = false;
  busy = false;
  error = "";
  expired = false;
  user: User | null = null;

  async restore() {
    onExpired = () => {
      this.expired = true;
    };
    try {
      const raw = await SecureStore.getItemAsync(key);
      if (raw) {
        session = JSON.parse(raw);
        this.user = session!.user;
      }
    } catch {
      this.error = "请重新登录以继续。";
    }
    this.ready = true;
  }
  async login() {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    try {
      const bytes = await Crypto.getRandomBytesAsync(32);
      const verifier = Array.from(bytes, (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      const challenge = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        verifier,
      );
      pendingVerifier = verifier;
      const callback = "hearth://auth/callback";
      const result = await Browser.openAuthSessionAsync(
        base + "/api/auth/oidc/start?challenge=" + challenge,
        callback,
      );
      if (result.type !== "success") {
        this.manual = true;
        return;
      }
      const url = new URL(result.url);
      const code = url.searchParams.get("code");
      if (
        url.protocol !== "hearth:" ||
        url.hostname !== "auth" ||
        url.pathname !== "/callback" ||
        !code
      )
        throw new RequestError(400, "登录未完成，请重新授权。");
      await this.finishLogin(code);
    } catch (e) {
      this.error = message(e);
    } finally {
      this.busy = false;
    }
  }
  async logout() {
    if (this.expired)
      this.error = "登录已过期，请重新登录。未上传的录音会保留在这台设备。";
    else void api("/api/logout", "POST").catch(() => {});
    photos.clear();
    session = null;
    this.user = null;
    this.expired = false;
    await SecureStore.deleteItemAsync(key);
  }
}

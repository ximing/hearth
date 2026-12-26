import { returnPage, needsReturnPage } from "./return-page.js";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { type Config, denied, secret, hash, Fault } from "./base.js";
import { type Db, first } from "./db.js";

declare module "fastify" {
  interface FastifyRequest {
    userId: string;
  }
}
type User = { id: string; name: string; photoId: string | null };
type Code = { challenge: string; nonce: string; verifier: string };
export function registerAuth(app: FastifyInstance, db: Db, env: Config) {
  // No issuer or client ID is ever accepted from a browser or the mobile app.
  // Dedicated accounts live on the same identity service in an isolated realm.
  const dedicatedIssuer = new URL("/realms/hearth-only", env.OIDC_ISSUER).href;
  const dedicatedSecret = env.OIDC_DEDICATED_SECRET;
  const subject = env.OIDC_DEDICATED_SUBJECT;
  if (
    Boolean(subject) !== Boolean(dedicatedSecret) ||
    (subject &&
      (!dedicatedIssuer.startsWith("https://") ||
        env.OIDC_ISSUER === dedicatedIssuer ||
        !env.OIDC_REDIRECT_URI.endsWith("/api/auth/oidc/callback") ||
        !env.OIDC_REDIRECT_URI.startsWith("https://") ||
        env.OIDC_CLIENT_SECRET === dedicatedSecret))
  )
    throw new Error("Invalid dedicated identity provider");
  // Recheck on exchange and on each request, so removing the dedicated
  // subject also revokes already-issued sessions, without touching SSO users.
  const permitted = sql`(accounts.issuer <> ${dedicatedIssuer} OR accounts.subject = ${subject ?? null})`;
  app.decorateRequest("userId", "");
  const publicPaths = new Set([
    "/health",
    "/privacy",
    "/terms",
    "/support",
    "/api/auth/oidc/mobile-exchange",
  ]);
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    if (publicPaths.has(req.routeOptions.url ?? "")) return;
    const bearer = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(
      req.headers.authorization ?? "",
    )?.[1];
    if (!bearer) throw denied();
    const session = await first<{ owner: string }>(
      db,
      sql`SELECT owner FROM sessions JOIN accounts ON accounts.id=sessions.owner WHERE digest=${hash(bearer)} AND expires>now() AND ${permitted}`,
    );
    if (!session) throw denied();
    req.userId = session.owner;
  });
  const recent = new Map<string, { count: number; until: number }>();
  function limit(ip: string) {
    const now = Date.now();
    if (recent.size > 1000)
      for (const [k, v] of recent) if (v.until < now) recent.delete(k);
    const r = recent.get(ip);
    if (!r || r.until < now) recent.set(ip, { count: 1, until: now + 60_000 });
    else if (++r.count > 50) throw new Fault("RATE_LIMIT", "请稍后再试", 429);
  }
  function flow(issuer: string, clientSecret: string, allowedSubject?: string) {
    const dedicated = !!allowedSubject;
    const base = "/api/auth/oidc" + (dedicated ? "/dedicated" : "");
    const redirect = dedicated
      ? new URL(base + "/callback", env.OIDC_REDIRECT_URI).href
      : env.OIDC_REDIRECT_URI;
    const protocol = issuer + "/protocol/openid-connect/";
    const jwks = createRemoteJWKSet(new URL(protocol + "certs"));
    const mobile = env.MOBILE_REDIRECT_URI;
    const client = env.OIDC_CLIENT_ID;
    const cookie = dedicated ? "hearth_dedicated_oidc" : "hearth_oidc";
    const browserKey = (state: string, browser: string) =>
      hash((dedicated ? issuer + ":" : "") + state + ":" + browser);
    publicPaths.add(base + "/start");
    publicPaths.add(base + "/callback");
    app.get(base + "/start", async (req, res) => {
      limit(req.ip);
      const { challenge } = z
        .object({ challenge: z.string().regex(/^[a-f0-9]{64}$/) })
        .parse(req.query);
      const state = secret(),
        nonce = secret(),
        verifier = secret(),
        browser = secret();
      const digest = browserKey(state, browser);
      await db.execute(sql`INSERT INTO auth_codes(digest,challenge,nonce,verifier,expires)
     VALUES (${digest},${challenge},${nonce},${verifier},now()+interval '10 minutes')`);
      const params = new URLSearchParams({
        state,
        nonce,
        response_type: "code",
        scope: dedicated ? "openid profile" : "openid profile email",
        ...(dedicated ? { prompt: "login" } : {}),
        client_id: client,
        redirect_uri: redirect,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
      });
      res.header(
        "Set-Cookie",
        cookie +
          "=" +
          browser +
          "; Max-Age=600; Path=" +
          base +
          "; HttpOnly; SameSite=Lax" +
          (redirect.startsWith("https:") ? "; Secure" : ""),
      );
      return res.redirect(protocol + "auth?" + params);
    });
    app.get(base + "/callback", async (req, res) => {
      const resume = (url: string) => {
        if (!needsReturnPage(req.headers["user-agent"] ?? ""))
          return res.redirect(url);
        return res
          .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
          )
          .type("text/html; charset=utf-8")
          .send(returnPage(url));
      };
      try {
        const { state, code, iss } = z
          .object({
            state: z.string().length(43),
            iss: z.string().optional(),
            code: z.string().min(1).max(4096),
          })
          .parse(req.query);
        const browser = req.headers.cookie
          ?.split(";")
          .map((x) => x.trim())
          .find((x) => x.startsWith(cookie + "="))
          ?.slice(cookie.length + 1);
        if (
          !browser ||
          !/^[a-zA-Z0-9_-]{43}$/.test(browser) ||
          (iss !== undefined && iss !== issuer)
        )
          throw denied();
        const record = await first<Code>(
          db,
          sql`DELETE FROM auth_codes WHERE digest=${browserKey(state, browser)}
       AND owner IS NULL AND expires>now() RETURNING challenge,nonce,verifier`,
        );
        if (!record) throw denied();
        const r = await fetch(protocol + "token", {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          redirect: "error",
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: client,
            client_secret: clientSecret,
            redirect_uri: redirect,
            code_verifier: record.verifier,
          }),
        });
        if (!r.ok) throw denied();
        const token = z
          .object({ id_token: z.string(), access_token: z.string() })
          .parse(await r.json());
        const opts = {
          issuer,
          algorithms: ["RS256"],
          requiredClaims: ["sub", "exp", "iat"],
        };
        const { payload: p } = await jwtVerify(token.id_token, jwks, {
          ...opts,
          audience: client,
        });
        const { payload: a } = await jwtVerify(token.access_token, jwks, {
          ...opts,
          audience: env.OIDC_AUDIENCE,
        });
        if (
          !p.sub ||
          (allowedSubject && p.sub !== allowedSubject) ||
          p.nonce !== record.nonce ||
          a.sub !== p.sub ||
          a.azp !== client ||
          (p.azp && p.azp !== client)
        )
          throw denied();
        const name = String(p.name || p.preferred_username || "围炉成员").slice(
          0,
          100,
        );
        const user = await first<User>(
          db,
          sql`INSERT INTO accounts(issuer,subject,name) VALUES (${issuer},${p.sub},${name})
       ON CONFLICT (issuer,subject) DO UPDATE SET name=excluded.name RETURNING id,name,photo_id AS "photoId"`,
        );
        if (!user) throw denied();
        const typed = needsReturnPage(req.headers["user-agent"] ?? "");
        const oneTime = typed
          ? String(randomInt(10_000_000, 100_000_000))
          : secret();
        const digest = typed
          ? hash(record.challenge + ":" + oneTime)
          : hash(oneTime);
        await db.execute(sql`INSERT INTO auth_codes(digest,challenge,owner,expires)
       VALUES(${digest},${record.challenge},${user.id},now()+interval '90 seconds')`);
        return resume(mobile + "?code=" + oneTime);
      } catch {
        return resume(mobile + "?error=oidc_failed");
      }
    });
  }
  flow(env.OIDC_ISSUER, env.OIDC_CLIENT_SECRET);
  if (dedicatedSecret && subject)
    flow(dedicatedIssuer, dedicatedSecret, subject);

  app.post("/api/auth/oidc/mobile-exchange", async (req) => {
    limit(req.ip);
    const { code, verifier } = z
      .object({
        code: z.union([z.string().length(43), z.string().regex(/^[0-9]{8}$/)]),
        verifier: z.string().min(43).max(128),
      })
      .parse(req.body);
    const token = secret();
    return db.transaction(async (tx) => {
      const user = await first<User & { dedicated: boolean }>(
        tx,
        sql`WITH consumed AS (
       DELETE FROM auth_codes WHERE digest=${code.length === 8 ? hash(hash(verifier) + ":" + code) : hash(code)} AND expires>now() AND owner IS NOT NULL
       AND challenge=${hash(verifier)} RETURNING owner)
       SELECT id,name,photo_id AS "photoId",issuer=${dedicatedIssuer} AS dedicated FROM accounts JOIN consumed ON id=owner WHERE ${permitted}`,
      );
      if (!user) throw denied();
      await tx.execute(
        sql`INSERT INTO sessions(digest,owner,expires) VALUES (${hash(token)},${user.id},now()+${user.dedicated ? sql`interval '1 day'` : sql`interval '30 days'`})`,
      );
      return {
        user: { id: user.id, name: user.name, photoId: user.photoId },
        token,
      };
    });
  });
  app.get("/api/me", (req) =>
    first<User>(
      db,
      sql`SELECT id,name,photo_id AS "photoId" FROM accounts WHERE id=${req.userId}`,
    ),
  );
  app.post("/api/logout", async (req) => {
    await db.execute(
      sql`DELETE FROM sessions WHERE digest=${hash(req.headers.authorization!.slice(7))}`,
    );
    return { ok: true };
  });
}

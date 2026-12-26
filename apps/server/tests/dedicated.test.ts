import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { buildApp } from "../src/app.js";
import { environment, hash, secret } from "../src/base.js";
import { migrate, rows, type Db } from "../src/db.js";

test("a dedicated identity is confined to the separate issuer, allowed subject and callback", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as Db;
  await migrate(db);
  const shared = "https://identity.example/realms/primary";
  const dedicated = "https://identity.example/realms/hearth-only";
  const subject = randomUUID();
  const primary = environment.parse({
    DATABASE_URL: "postgres://unused",
    ENCRYPTION_KEY: "ef".repeat(32),
    S3_ENDPOINT: "https://files.invalid",
    S3_BUCKET: "mock",
    S3_ACCESS_KEY_ID: "fake",
    S3_SECRET_ACCESS_KEY: "fake",
    OIDC_ISSUER: shared,
    OIDC_CLIENT_ID: "hearth",
    OIDC_CLIENT_SECRET: "sso-fixture",
    OIDC_REDIRECT_URI: "https://api.example/api/auth/oidc/callback",
  });
  const config = {
    ...primary,
    OIDC_DEDICATED_SECRET: "separate-fixture",
    OIDC_DEDICATED_SUBJECT: subject,
  };
  const store = {
    async upload() {
      throw Error();
    },
    async read() {
      throw Error();
    },
    async clear() {},
    async verify() {},
    close() {},
  };
  const mainPath = "/api/auth/oidc",
    otherPath = mainPath + "/dedicated";
  const key = await generateKeyPair("RS256");
  const pub = await exportJWK(key.publicKey);
  let login: URL, challenge: string;
  let id = subject;
  let responses = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const issuer = url.split("/protocol/openid-connect/")[0];
      assert.ok([shared, dedicated].includes(issuer));
      if (url.endsWith("/certs"))
        return Response.json({ keys: [{ ...pub, kid: "fixture" }] });
      assert.ok(url.endsWith("/token"));
      const form = init!.body as URLSearchParams;
      assert.equal(
        form.get("client_secret"),
        issuer === shared ? "sso-fixture" : "separate-fixture",
      );
      assert.equal(
        form.get("redirect_uri"),
        login.searchParams.get("redirect_uri"),
      );
      assert.equal(
        createHash("sha256")
          .update(form.get("code_verifier")!)
          .digest("base64url"),
        challenge,
      );
      const jwt = (aud: string) =>
        new SignJWT({
          sub: id,
          iss: issuer,
          aud,
          azp: "hearth",
          name: "围炉",
          nonce: login.searchParams.get("nonce"),
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 120,
        })
          .setProtectedHeader({ alg: "RS256", kid: "fixture" })
          .sign(key.privateKey);
      responses++;
      return Response.json({
        access_token: await jwt("hearth-api"),
        id_token: await jwt("hearth"),
      });
    },
  );
  const app = buildApp(db, config, store);
  const disabled = buildApp(db, primary, store);
  t.after(async () => {
    await app.close();
    await disabled.close();
    await pg.close();
  });
  const verifier = secret();
  const start = async (path: string) => {
    const res = await app.inject({
      url: path + "/start?challenge=" + hash(verifier),
    });
    assert.equal(res.statusCode, 302);
    login = new URL(res.headers.location!);
    assert.ok(
      login.href.startsWith(
        (path === mainPath ? shared : dedicated) +
          "/protocol/openid-connect/auth?",
      ),
    );
    assert.equal(login.searchParams.get("client_id"), "hearth");
    assert.equal(
      login.searchParams.get("redirect_uri"),
      "https://api.example" + path + "/callback",
    );
    assert.equal(login.searchParams.get("code_challenge_method"), "S256");
    assert.equal(
      login.searchParams.get("prompt"),
      path === mainPath ? null : "login",
    );
    challenge = login.searchParams.get("code_challenge")!;
    const cookie = String(res.headers["set-cookie"]).split(";")[0];
    const state = login.searchParams.get("state")!;
    return async (
      target = path,
      iss = path === mainPath ? shared : dedicated,
    ) => {
      const response = await app.inject({
        url:
          target +
          "/callback?" +
          new URLSearchParams({ code: "fixture-code", state, iss }),
        headers: { cookie },
      });
      return new URL(response.headers.location!).searchParams;
    };
  };
  const exchange = (code: string) =>
    app.inject({
      method: "POST",
      url: mainPath + "/mobile-exchange",
      payload: { code, verifier },
    });
  const me = (token: string, server = app) =>
    server.inject({
      url: "/api/me",
      headers: { authorization: "Bearer " + token },
    });
  // This fixture deliberately uses the same subject and signing key in both realms.
  const finish = await start(otherPath);
  assert.ok((await finish(mainPath)).has("error"));
  assert.ok((await finish(otherPath, shared)).has("error"));
  assert.equal(responses, 0);
  const first = await finish();
  assert.ok(first.has("code"));
  assert.ok((await finish()).has("error"));
  const result = await exchange(first.get("code")!);
  assert.equal(result.statusCode, 200);
  const visitor = result.json();
  assert.equal((await me(visitor.token)).statusCode, 200);
  assert.equal((await me(visitor.token, disabled)).statusCode, 401);
  assert.equal(
    (
      await disabled.inject({
        url: otherPath + "/start?challenge=" + hash(verifier),
      })
    ).statusCode,
    401,
  );
  const regular = await (await start(mainPath))();
  const base = await exchange(regular.get("code")!);
  assert.equal(base.statusCode, 200);
  assert.notEqual(visitor.user.id, base.json().user.id);
  assert.equal((await me(base.json().token, disabled)).statusCode, 200);
  id = randomUUID();
  assert.ok((await (await start(otherPath))()).has("error"));
  const results = await rows<{ issuer: string; short: boolean }>(
    db,
    sql`select issuer,expires<now()+interval '2 days' as short from accounts join sessions on accounts.id=sessions.owner`,
  );
  assert.equal(results.length, 2);
  assert.equal(results.find((r) => r.issuer === dedicated)?.short, true);
  assert.equal(results.find((r) => r.issuer === shared)?.short, false);
  assert.equal((await rows(db, sql`select id from accounts`)).length, 2);
});

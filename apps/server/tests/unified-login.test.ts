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

test("Harmony uses the configured issuer and rejects retired credentials", async (t) => {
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
  const id = subject;
  let responses = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const issuer = url.split("/protocol/openid-connect/")[0];
      assert.equal(issuer, shared);
      if (url.endsWith("/certs"))
        return Response.json({ keys: [{ ...pub, kid: "fixture" }] });
      assert.ok(url.endsWith("/token"));
      const form = init!.body as URLSearchParams;
      assert.equal(form.get("client_secret"), "sso-fixture");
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
  const app = buildApp(db, primary, store);
  t.after(async () => {
    await app.close();
    await pg.close();
  });
  const verifier = secret();
  const start = async (path: string) => {
    const res = await app.inject({
      url: path + "/start?client=harmony&challenge=" + hash(verifier),
    });
    assert.equal(res.statusCode, 302);
    login = new URL(res.headers.location!);
    assert.ok(login.href.startsWith(shared + "/protocol/openid-connect/auth?"));
    assert.equal(login.searchParams.get("client_id"), "hearth");
    assert.equal(
      login.searchParams.get("redirect_uri"),
      "https://api.example" + path + "/callback",
    );
    assert.equal(login.searchParams.get("code_challenge_method"), "S256");
    assert.equal(login.searchParams.get("prompt"), null);
    challenge = login.searchParams.get("code_challenge")!;
    const cookie = String(res.headers["set-cookie"]).split(";")[0];
    const state = login.searchParams.get("state")!;
    return async (target = path, iss = shared) => {
      const response = await app.inject({
        url:
          target +
          "/callback?" +
          new URLSearchParams({ code: "fixture-code", state, iss }),
        headers: { cookie },
      });
      assert.equal(response.statusCode, 200);
      assert.match(response.headers["cache-control"] as string, /no-store/);
      if (response.body.includes("登录未完成")) return "";
      const nonce = /<script nonce="([^"]+)"/.exec(response.body)?.[1];
      assert.ok(
        nonce &&
          String(response.headers["content-security-policy"]).includes(nonce),
      );
      return /hearth:\/\/auth\/callback[?]code=(\d{8})"/.exec(
        response.body,
      )?.[1];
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
  for (const endpoint of ["/start?challenge=" + hash(verifier), "/callback"]) {
    assert.equal(
      (await app.inject({ url: otherPath + endpoint })).statusCode,
      401,
    );
  }
  const finish = await start(mainPath);
  assert.equal(await finish(mainPath, dedicated), "");
  assert.equal(responses, 0);
  const pin = await finish();
  assert.ok(pin);
  assert.equal(await finish(), "");
  const result = await exchange(pin);
  assert.equal(result.statusCode, 200);
  assert.equal((await me(result.json().token)).statusCode, 200);
  assert.equal((await exchange(pin)).statusCode, 401);

  const oldId = randomUUID(),
    token = secret(),
    code = secret();
  await db.execute(
    sql`INSERT INTO accounts(id,issuer,subject,name) VALUES(${oldId},${dedicated},${subject},'old')`,
  );
  await db.execute(
    sql`INSERT INTO sessions VALUES(${hash(token)},${oldId},now()+interval '1 hour')`,
  );
  await db.execute(sql`INSERT INTO auth_codes(digest,challenge,owner,expires)
       VALUES(${hash(code)},${hash(verifier)},${oldId},now()+interval '90 seconds')`);
  assert.equal((await me(token)).statusCode, 401);
  assert.equal((await exchange(code)).statusCode, 401);
  assert.equal((await rows(db, sql`SELECT id FROM accounts`)).length, 2);
});

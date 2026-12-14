import { test } from "node:test";
import assert from "node:assert/strict";
import { returnPage } from "../src/return-page.js";
test("mobile return page uses a manual link and escapes markup", () => {
  const page = returnPage("hearth://auth/callback?code=test");
  assert.ok(page.includes('href="hearth://auth/callback?code=test"'));
  assert.ok(!page.includes("<script"));
  assert.ok(!returnPage('"><img src=x>').includes("<img"));
  assert.ok(
    returnPage("hearth://auth/callback?error=oidc_failed").includes(
      "登录未完成",
    ),
  );
});
import { item, type Conversation } from "../src/state.js";
test("native mobile dates have ISO milliseconds and timezone", () => {
  const row = item({
    started_at: "2026-12-14 11:09:51.351907+00",
    updated_at: "2026-12-14 11:09:52.122000+00",
  } as unknown as Conversation);
  assert.equal(row.startedAt, "2026-12-14T11:09:51.351Z");
  assert.equal(row.updatedAt, "2026-12-14T11:09:52.122Z");
});

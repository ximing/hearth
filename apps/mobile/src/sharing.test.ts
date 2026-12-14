import { describe, it, expect } from "vitest";
import {
  audience,
  recoveryScope,
  canMove,
  cleanCode,
  displayCode,
  fallbackNotice,
  filtered,
  matchingSpace,
  moveNotice,
  ownership,
  preferenceKey,
  snapshot,
  statusText,
  validCode,
  type Space,
} from "./sharing";
import type { Conversation } from "./model";

const shared: Space = {
  id: "one",
  name: "小家",
  partnerName: "夏",
  photoId: null,
  owner: true,
  inviteExpiresAt: null,
};
const original: Conversation = {
  id: "mine",
  title: "旧对话",
  status: "needs_model",
  durationMs: 4000,
  updatedAt: "",
  startedAt: "",
  memberIds: [],
  stale: false,
  error: null,
};
const partner = {
  ...original,
  id: "family",
  spaceId: shared.id,
  spaceName: shared.name,
  readOnly: true,
  ownerName: "夏",
};
describe("space privacy", () => {
  it("restores only this account’s verified selection", () => {
    expect(preferenceKey("a")).not.toEqual(preferenceKey("b"));
    expect(matchingSpace([shared], "one")).toBe(shared);
    expect(matchingSpace([shared], null)).toBeNull();
    expect(matchingSpace(null, "one")).toBeNull();
    expect(matchingSpace([{ ...shared, id: "replacement" }], "one")).toBeNull();
  });
  it("distinguishes personal, invited and future viewers before recording or moving", () => {
    expect(audience(snapshot(null))).toContain("仅自己");
    const notice = audience(snapshot(shared));
    for (const phrase of [shared.name, "夏", "原声", "逐字稿", "总结"])
      expect(notice).toContain(phrase);
    expect(moveNotice(2, { ...shared, partnerName: null })).toContain(
      "日后接受邀请的人",
    );
    expect(moveNotice(1, null)).toContain("原空间的对方将无法");
  });
  it("filters older records as private and hides other owner actions and config status", () => {
    const items = [original, partner];
    expect(filtered(items, null, false)).toEqual([original]);
    expect(filtered(items, "one", false)).toEqual([partner]);
    expect(filtered(items, "one", true)).toEqual(items);
    expect(ownership(partner)).toContain("夏发起 · 只读");
    expect(canMove(original)).toBe(true);
    expect(canMove(partner)).toBe(false);
    expect(canMove({ ...original, status: "uploading" })).toBe(false);
    expect(statusText(partner, "等待总结配置")).toBe("等待发起人处理");
  });
  it("only signals private fallback on an actual downgrade", () => {
    expect(fallbackNotice(snapshot(shared), { spaceId: null })).toBe(true);
    expect(fallbackNotice(snapshot(null), { spaceId: null })).toBe(false);
    expect(fallbackNotice(snapshot(shared), undefined)).toBe(false);
    expect(fallbackNotice(snapshot(shared), { spaceId: "one" })).toBe(false);
  });
  it("accepts manually entered invite codes and rejects ambiguous characters", () => {
    const code = "2345-6789 abcd efgh";
    expect(validCode(code)).toBe(true);
    expect(cleanCode(code)).toBe("23456789ABCDEFGH");
    expect(displayCode(code)).toBe("2345 6789 ABCD EFGH");
    expect(validCode("0".repeat(16))).toBe(false);
    expect(validCode("LOST")).toBe(false);
  });
});

it("reconfirms a recovered recording against only its original space and the current audience", () => {
  expect(
    recoveryScope({ spaceId: "one" }, [{ ...shared, partnerName: "月" }]),
  ).toContain("月");
  expect(
    recoveryScope({ spaceId: "one" }, [{ ...shared, id: "two" }]),
  ).toContain("已失效");
  expect(recoveryScope({}, [shared])).toContain("仅自己");
});

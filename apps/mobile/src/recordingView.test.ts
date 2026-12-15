import { it, expect } from "vitest";
import {
  countdownNotice,
  listScope,
  localNotice,
  meterPath,
} from "./recordingView";
import type { Conversation } from "./model";

const sample: Conversation = {
  id: "1",
  title: "Test",
  spaceId: "space",
  spaceName: "Shared",
  ownerName: "Partner",
  readOnly: true,
  memberIds: [],
  status: "done",
  startedAt: "2026-01-01",
  updatedAt: "2026-01-01",
  error: null,
  durationMs: 1000,
  stale: false,
};

it("distinguishes automatic recording from a reminder awaiting consent", () => {
  expect(countdownNotice(true)).toContain("自动录音");
  expect(countdownNotice(false)).toContain("确认再开始录音");
  expect(countdownNotice(false)).not.toContain("自动");
});

it("keeps the read-only warning in both scopes without exposing stale private details", () => {
  expect(listScope(sample, false, false)).toBe("Partner发起 · 只读");
  expect(listScope(sample, true, false)).toBe("Shared · Partner发起 · 只读");
  expect(listScope({ ...sample, readOnly: false }, true, false)).toBe("Shared");
  expect(listScope({ ...sample, spaceId: null }, true, false)).toBe(
    "个人空间 · 仅自己",
  );
  expect(listScope(sample, true, true)).toBe("空间已失效 · 仅自己可见");
});

it("surfaces damaged, missing and empty recordings separately from a normal recovery", () => {
  const item = { state: "recovered", durationMs: 5300 } as const;
  expect(localNotice(item)).toContain("回听确认后再上传");
  expect(localNotice({ ...item, gap: true })).toContain("有缺口");
  expect(localNotice({ ...item, cloudMissing: true })).toContain(
    "已停止自动上传",
  );
  expect(localNotice({ ...item, durationMs: 0 })).toContain("未找到");
});

it("never prompts for recovery while already transferring or deleting", () => {
  const item = { state: "recovered", durationMs: 5300 } as const;
  for (const stage of ["checking", "confirm", "upload"] as const)
    expect(localNotice(item, { stage })).toBeUndefined();
  expect(localNotice(item, { stage: "export", fraction: 0.2 })).toBeUndefined();
  expect(
    localNotice({ ...item, state: "deleting", gap: true }),
  ).toBeUndefined();
  expect(localNotice({ ...item, state: "pending" })).toBeUndefined();
  expect(
    localNotice(
      { ...item, state: "pending" },
      { stage: "error", message: "offline", manual: false },
    ),
  ).toContain("未同步");
});

it("draws measured levels in order, clamping invalid values without synthetic activity", () => {
  const path = meterPath([0, 0.5, 1]);
  expect(path).toBe("M2.0 52.0v2.0 M169.0 29.5v47.0 M336.0 7.0v92.0");
  expect(meterPath([NaN, Infinity, -1])).toBe(meterPath([0, 0, 0]));
  expect(meterPath([2])).toBe(meterPath([1]));
  expect(meterPath([])).toBe("");
});

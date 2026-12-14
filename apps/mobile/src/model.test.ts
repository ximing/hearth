import { describe, it, expect } from "vitest";
import {
  remaining,
  clock,
  representative,
  timeline,
  localDetail,
  destinations,
  type Local,
} from "./model";
const entry: Local = {
  title: "周末",
  uri: "private",
  id: "x",
  durationMs: 1234,
  memberIds: [],
  startedAt: "2026-12-01",
  settingsVersion: null,
  state: "pending",
};
describe("conversation presentation", () => {
  it("counts down against a deadline, including skipped ticks", () => {
    expect(
      [0, 25, 120000, 599999, 600000, 601000].map((t) =>
        clock(remaining(600000, t)),
      ),
    ).toEqual(["10:00", "10:00", "08:00", "00:01", "00:00", "00:00"]);
  });
  it("deduplicates retries, hides pending deletion and keeps local state until confirmation", () => {
    const remote = { ...localDetail(entry), status: "done" as const };
    expect(timeline([entry], [remote]).map((x) => x.status)).toEqual([
      "uploading",
    ]);
    expect(timeline([{ ...entry, state: "deleting" }], [remote])).toEqual([]);
    expect(timeline([], [remote])).toEqual([remote]);
  });
  it("selects a useful sample for this speaker only", () => {
    const line = {
      speaker: "A",
      id: "1",
      text: "嗯",
      memberId: null,
      startMs: 0,
      endMs: 100,
    };
    const longer = { ...line, id: "2", endMs: 3700 };
    expect(
      representative([line, { ...longer, speaker: "B" }, longer], "A"),
    ).toEqual(longer);
    expect(representative([line], "B")).toBeUndefined();
  });
  it("discloses the routed destination", () => {
    expect(destinations(null)).toContain("暂不发送");
    expect(
      destinations({
        version: "1",
        speechConfigured: true,
        providers: [
          { id: "x", baseUrl: "https://example.test", label: "百炼" },
        ],
        route: { providerId: "x", model: "qwen-plus" },
      }),
    ).toContain("百炼（qwen-plus）");
  });
});

import { describe, expect, it } from "vitest";
import { canCollapseDetails, transcriptRows } from "./transcript";
import type { Member, Sentence } from "./model";

const members: Member[] = ["清禾", "阿远", "清禾"].map((name, i) => ({
  id: "user" + i,
  name,
  avatar: "",
  color: "#526C56",
}));
const line: Sentence = {
  id: "1",
  startMs: 4650,
  endMs: 6010,
  speaker: "A",
  memberId: "user0",
  text: "好呀。",
};

describe("transcript identity and playback", () => {
  it("keeps sentence boundaries, long timestamps and speaker identity across corrections", () => {
    const lines = [
      line,
      { ...line, id: "2", memberId: "user1" },
      { ...line, id: "3", speaker: "B", startMs: 6000123, endMs: 6002000 },
      { ...line, id: "4", speaker: "C", memberId: "user2" },
    ];
    const { labels, rows } = transcriptRows(lines, members, false);
    expect(rows.map((r) => r.line)).toEqual(lines);
    expect(rows[0].time).toBe("00:04");
    expect(rows[2].time).toBe("100:00");
    expect(
      rows.filter((row) => row.key === rows[0].key).map((row) => row.line.id),
    ).toEqual(["1", "3"]);
    expect([...labels.values()]).toEqual([
      { name: "清禾 · 1", index: 0 },
      { name: "阿远", index: 1 },
      { name: "清禾 · 2", index: 2 },
    ]);
  });
  it("keeps shared display names separate even when a speaker channel is reused", () => {
    const { labels } = transcriptRows(
      [
        { ...line, speakerName: "外婆" },
        { ...line, id: "2", speakerName: "妈妈" },
        { ...line, id: "3", speakerName: null },
        { ...line, id: "4", speaker: "?", speakerName: null },
      ],
      members,
      true,
    );
    expect([...labels.values()].map((l) => l.name)).toEqual([
      "外婆",
      "妈妈",
      "发言人 A",
      "未识别",
    ]);
    expect([...labels.keys()].every((k) => !k.includes("user0"))).toBe(true);
  });
  it("preserves long names and unabridged, multiline text", () => {
    const speakerName = "爱在窗边读诗的阿姨";
    const text = "我想先说一件事。\n" + "今天一起慢慢聊。".repeat(40);
    const { rows, labels } = transcriptRows(
      [{ ...line, speakerName, text }],
      [],
      true,
    );
    expect(labels.get(rows[0].key)?.name).toBe(speakerName);
    expect(rows[0].line.text).toBe(text);
  });
});

it("only collapses routine completed details; stale summaries, visibility changes and pending work remain visible", () => {
  const done = { status: "done", stale: false, error: null } as const;
  expect(canCollapseDetails(done, false)).toBe(true);
  expect(canCollapseDetails(done, true)).toBe(false);
  expect(canCollapseDetails({ ...done, stale: true }, false)).toBe(false);
  expect(canCollapseDetails({ ...done, error: "失败" }, false)).toBe(false);
  for (const status of [
    "failed",
    "needs_model",
    "needs_speech",
    "summarizing",
    "transcribing",
    "uploading",
  ] as const) {
    expect(canCollapseDetails({ ...done, status }, false)).toBe(false);
  }
});

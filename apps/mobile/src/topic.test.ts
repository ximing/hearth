import { refreshDetail } from "./detailRequest";
import { expect, it, vi } from "vitest";
import type { api } from "./api";
import type { Detail } from "./model";
import {
  canRename,
  DEFAULT_TOPIC,
  normalizedTitle,
  saveTopic,
  topicLimit,
} from "./topic";

const detail: Detail = {
  id: "one",
  title: "晚饭后",
  spaceId: null,
  spaceName: null,
  startedAt: "",
  durationMs: 1000,
  memberIds: [],
  status: "done",
  error: null,
  stale: false,
  updatedAt: "",
  sentences: [],
  summary: null,
};
function server(...replies: Detail[]) {
  const call = vi.fn(async (..._args: Parameters<typeof api>) =>
    replies.shift()!,
  );
  return call as typeof call & typeof api;
}

it("only sends a normalized title and keeps the default when cleared", async () => {
  for (const [text, title] of [
    ["  看花去  ", "看花去"],
    ["   ", DEFAULT_TOPIC],
  ]) {
    const call = server(detail, { ...detail, title });
    const result = await saveTopic(detail.id, detail.title, text, call, detail);
    expect(result.kind).toBe("saved");
    expect(call.mock.calls).toEqual([
      ["/api/conversations/one"],
      ["/api/conversations/one", "PATCH", { title }],
    ]);
  }
  expect(normalizedTitle("  ")).toBe(DEFAULT_TOPIC);
});
it("accepts old long topics without silently truncating edits", async () => {
  const legacy = { ...detail, title: "一".repeat(200) };
  expect(topicLimit(detail.title)).toBe(64);
  expect(topicLimit(legacy.title)).toBe(200);
  const title = "二".repeat(200);
  const call = server(legacy, { ...legacy, title });
  await saveTopic(legacy.id, legacy.title, title, call, legacy);
  expect(call.mock.calls[1][2]).toEqual({ title });
  await expect(
    saveTopic(legacy.id, legacy.title, title + "三", call, legacy),
  ).rejects.toThrow();
  expect(call).toHaveBeenCalledTimes(2);
});
it("does not re-send a PATCH after a lost response", async () => {
  const call = server({ ...detail, title: "今天" });
  const result = await saveTopic(
    detail.id,
    detail.title,
    " 今天 ",
    call,
    detail,
  );
  expect(result.kind).toBe("saved");
  expect(call.mock.calls).toEqual([["/api/conversations/one"]]);
});
it("checks the title and shared destination again on confirmation", async () => {
  const shared = { ...detail, spaceId: "s", spaceName: "一起" };
  const renamed = { ...shared, spaceName: "春日" };
  const edited = { ...renamed, title: "他端修改" };
  const call = server(shared, renamed, edited, edited, {
    ...edited,
    title: "今天",
  });
  let base = detail;
  for (const reason of ["space", "space", "title"]) {
    const next = await saveTopic(detail.id, base.title, "今天", call, base);
    expect(next).toMatchObject({ kind: "conflict", reason });
    base = next.detail;
  }
  expect(call.mock.calls.every((a) => a.length === 1)).toBe(true);
  const final = await saveTopic(detail.id, base.title, "今天", call, base);
  expect(final.kind).toBe("saved");
  expect(call.mock.calls.filter((a) => a[1] === "PATCH")).toHaveLength(1);
});
it("never edits local recordings, incomplete uploads, other owners or unexpected responses", async () => {
  expect(canRename(detail, true)).toBe(false);
  expect(canRename(null, false)).toBe(false);
  expect(canRename({ ...detail, status: "transcribing" }, false)).toBe(true);
  for (const item of [
    { ...detail, readOnly: true },
    { ...detail, status: "uploading" as const },
    { ...detail, id: "wrong" },
  ]) {
    const call = server(item);
    await expect(
      saveTopic(detail.id, detail.title, "今天", call, detail),
    ).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(1);
  }
});
it("lets a slower request finish across automatic poll ticks and retries after failure", async () => {
  vi.useFakeTimers();
  try {
    const state = { generation: 0 };
    const read = vi.fn(
      () =>
        new Promise<Detail>((resolve) =>
          setTimeout(() => resolve(detail), 6000),
        ),
    );
    const show = vi.fn();
    const fail = vi.fn();
    const poll = () => refreshDetail(state, read, show, fail);
    const first = poll();
    await vi.advanceTimersByTimeAsync(4500);
    await poll();
    expect(read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1500);
    await first;
    expect(show).toHaveBeenCalledWith(detail);
    read
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ...detail, title: "新话题" });
    await poll();
    expect(fail).toHaveBeenCalledOnce();
    await poll();
    expect(show).toHaveBeenLastCalledWith({ ...detail, title: "新话题" });
  } finally {
    vi.useRealTimers();
  }
});
it("discards pre-edit success and failure without releasing a newer read", async () => {
  for (const reject of [false, true]) {
    const state = { generation: 0 };
    const show = vi.fn();
    const fail = vi.fn();
    let settle!: () => void;
    let finish!: (value: Detail) => void;
    const first = refreshDetail(
      state,
      () =>
        new Promise<Detail>((resolve, failRead) => {
          settle = () =>
            reject ? failRead(new Error("stale")) : resolve(detail);
        }),
      show,
      fail,
    );
    state.generation++;
    const second = refreshDetail(
      state,
      () =>
        new Promise<Detail>((resolve) => {
          finish = resolve;
        }),
      show,
      fail,
    );
    settle();
    await first;
    const duplicate = vi.fn(async () => detail);
    await refreshDetail(state, duplicate, show, fail);
    expect(duplicate).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
    const edited = { ...detail, title: "新话题" };
    finish(edited);
    await second;
    expect(show).toHaveBeenCalledWith(edited);
  }
});

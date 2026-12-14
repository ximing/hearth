import { requireOptionalNativeModule } from "expo";
import type { Draft } from "../../src/model";

export type CaptureStatus = {
  id: string;
  state: "recording" | "paused" | "interrupted" | "limit";
  durationMs: number;
  savedMs: number;
  metering: number;
  warning: string | null;
};

type Entry = Draft & { id: string; startedAt: string };
export type SavedCapture = Entry & {
  native: true;
  state: "pending" | "recovered" | "deleting";
  durationMs: number;
  attempted: boolean;
  uri: string;
  md5?: string;
  sizeBytes?: number;
  parts: number;
  gap: boolean;
};
type Encoded = SavedCapture & { uri: string; md5: string; sizeBytes: number };
type Bridge = {
  execute(
    command: string,
    owner: string,
    id: string,
    arg: string,
  ): Promise<string>;
  progress(owner: string, id: string): number;
};
const native = requireOptionalNativeModule<Bridge>("HearthRecorder");
async function run<T>(
  command: string,
  user: string,
  id = "",
  arg: object = {},
): Promise<T> {
  if (!native) throw Error("当前应用缺少原生录音组件，请更新后再试。");
  try {
    const result = await native.execute(command, user, id, JSON.stringify(arg));
    return JSON.parse(result) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Do not expose file paths or platform internals to the UI.
    const safe = message.match(/围炉提示：([^\n]+)/);
    throw Error(safe?.[1] || "操作未完成，请检查麦克风权限和本机存储空间。");
  }
}

export const recorder = {
  available: !!native,
  start: (user: string, draft: Entry) =>
    run<CaptureStatus>("start", user, draft.id, draft),
  pause: (user: string, id: string) => run<CaptureStatus>("pause", user, id),
  resume: (user: string, id: string) => run<CaptureStatus>("resume", user, id),
  status: (user: string, id: string) =>
    run<CaptureStatus | null>("status", user, id),
  stop: (user: string, id: string, interrupted = false) =>
    run<SavedCapture>("stop", user, id, { interrupted }),
  list: (user: string) => run<SavedCapture[]>("list", user),
  get: (user: string, id: string) => run<SavedCapture | null>("get", user, id),
  async prepare(
    user: string,
    id: string,
    onProgress?: (fraction: number) => void,
  ) {
    const timer =
      onProgress &&
      setInterval(() => onProgress(native?.progress(user, id) ?? 0), 250);
    try {
      const output = await run<Encoded>("prepare", user, id);
      onProgress?.(1);
      return output;
    } finally {
      clearInterval(timer);
    }
  },
  freeze: (user: string, id: string, md5: string, sizeBytes: number) =>
    run<void>("freeze", user, id, { md5, sizeBytes }),
  markDeleting: (user: string, id: string) =>
    run<void>("markDeleting", user, id),
  discard: (user: string, id: string) => run<void>("discard", user, id),
  preview: (user: string, id: string, part = 0, seekMs = 0) =>
    run<void>("preview", user, id, { part, seekMs }),
  stopPreview: () =>
    native ? run<void>("stopPreview", "") : Promise.resolve(),
  noteReminder: (user: string, id: string) =>
    run<void>("noteReminder", user, id),
};

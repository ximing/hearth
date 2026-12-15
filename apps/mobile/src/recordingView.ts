import type { Local, Conversation } from "./model";
import type { Transfer } from "./outbox";
import { ownership } from "./sharing";

export function localNotice(
  item?: Pick<Local, "state" | "durationMs" | "cloudMissing" | "gap">,
  transfer?: Transfer,
) {
  if (!item || (item.state !== "recovered" && item.state !== "pending")) return;
  // A confirmed recovery may be checking/exporting before its state changes.
  if (transfer && transfer.stage !== "error") return;
  if (item.cloudMissing) return "云端找不到原会话，已停止自动上传";
  if (item.gap) return "原声有缺口，可分段试听";
  if (item.state === "recovered")
    return item.durationMs
      ? "仅在本机，回听确认后再上传"
      : "未找到可回听的完整片段，请检查原声";
  if (transfer?.stage === "error") return "尚未同步完成，点此检查";
}

export function listScope(row: Conversation, all: boolean, fallback: boolean) {
  if (fallback) return "空间已失效 · 仅自己可见";
  if (!row.spaceId) return ownership(row);
  if (!row.readOnly) return row.spaceName || "共同空间";
  return all ? ownership(row) : (row.ownerName || "对方") + "发起 · 只读";
}

export function countdownNotice(automatic: boolean) {
  return automatic
    ? "提醒音结束后将自动录音。"
    : "时间到后，请大家确认再开始录音。";
}

// A single SVG path draws the latest meter samples without mounting one view
// per sample. Idle and invalid levels stay at baseline, never simulated speech.
export function meterPath(levels: readonly number[]) {
  const step = 334 / Math.max(1, levels.length - 1);
  return levels
    .map((n, i) => {
      const value = Number.isFinite(n)
        ? 1 + 45 * Math.min(1, Math.max(0, n))
        : 1;
      return (
        "M" +
        (2 + i * step).toFixed(1) +
        " " +
        (53 - value).toFixed(1) +
        "v" +
        (2 * value).toFixed(1)
      );
    })
    .join(" ");
}

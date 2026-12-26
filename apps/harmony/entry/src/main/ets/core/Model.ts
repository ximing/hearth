export interface User {
  id: string;
  name: string;
  email: string;
  photoId?: string | null;
};
export interface Member {
  id: string;
  name: string;
  color: string;
  avatar: string;
  photoId?: string | null;
};
export interface Sentence {
  id: string;
  startMs: number;
  endMs: number;
  speaker: string;
  speakerName?: string | null;
  memberId: string | null;
  text: string;
};
export interface Point { text: string; sentenceIds: string[] };
export interface Summary { views: Point[]; agreements: Point[]; open: Point[]; actions: Point[] }
export interface Space {
  id: string; name: string; photoId: string | null; owner: boolean; partnerName: string | null; inviteExpiresAt: string | null
}
export function statusLabel(status: string): string { return labels[status] || '等待同步' }
export const labels: Record<string,string> = {
  uploading: "等待上传",
  needs_speech: "等待转写配置",
  transcribing: "正在转写",
  needs_model: "等待总结配置",
  summarizing: "整理回顾中",
  done: "已完成",
  failed: "处理遇到问题",
};
export interface Conversation {
  readOnly?: boolean;
  ownerName?: string;
  spaceId?: string | null;
  spaceName?: string | null;
  id: string;
  title: string;
  startedAt: string;
  durationMs: number;
  memberIds: string[];
  status: string;
  error: string | null;
  updatedAt: string;
  stale: boolean;
};
export interface Detail extends Conversation {
  sentences: Sentence[];
  summary: Summary | null;
  reviewMode?: "summary" | "excerpts" | null;
};
export interface ProviderInfo { id:string; label:string; baseUrl:string }
export interface Route { providerId:string; model:string }
export interface Services {
  version: string;
  speechConfigured: boolean;
  providers: ProviderInfo[];
  route: Route | null;
};
export interface Draft {
  spaceId?: string | null;
  spaceName?: string | null;
  partnerName?: string | null;
  title: string;
  memberIds: string[];
  settingsVersion: string | null;
};
export function savedDuration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  if (!seconds) return ms > 0 ? "不到 1 秒" : "时长待核实";
  return (
    (seconds >= 60 ? Math.floor(seconds / 60) + " 分 " : "") +
    (seconds % 60) +
    " 秒"
  );
}
export function clock(seconds: number) {
  const n = Math.max(0, Math.floor(seconds));
  return [Math.floor(n / 60), n % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export function remaining(until: number, now: number) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}
export function when(iso: string) {
  const d = new Date(iso);
  return (
    (d.getFullYear() === new Date().getFullYear()
      ? ""
      : d.getFullYear() + " 年 ") +
    (d.getMonth() + 1) +
    " 月 " +
    d.getDate() +
    " 日  ·  " +
    clock(d.getHours() * 60 + d.getMinutes())
  );
}
export function destinations(cfg: Services | null, summaryOnly = false) {
  const provider = cfg?.providers.find((p) => p.id === cfg.route?.providerId);
  const summary =
    provider && cfg?.route
      ? "转写文字交给 " + provider.label + "（" + cfg.route.model + "）总结。"
      : "暂不生成总结。";
  if (summaryOnly) return summary;
  return (
    "原声会保存在云端。" +
    (cfg?.speechConfigured
      ? "阿里云听悟负责转写，" + summary
      : "暂不发送给转写或总结服务。")
  );
}
export function representative(lines: Sentence[], speaker: string) {
  const candidates = lines.filter((l) => l.speaker === speaker);
  return (
    candidates.find(
      (l) => l.endMs - l.startMs >= 1800 && l.endMs - l.startMs <= 12000,
    ) ?? candidates[0]
  );
}

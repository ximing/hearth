import type { api } from "./api";
import type { Conversation, Detail } from "./model";

export const DEFAULT_TOPIC = "围炉时光";

export function normalizedTitle(value: string) {
  return value.trim() || DEFAULT_TOPIC;
}

export function topicLimit(title: string) {
  // New recordings use 64. Older/API-created titles can be up to 200.
  return normalizedTitle(title).length > 64 ? 200 : 64;
}

export function canRename(record: Conversation | null, local: boolean) {
  return (
    !!record && !local && !record.readOnly && record.status !== "uploading"
  );
}

export class TopicError extends Error {}

export async function saveTopic(
  id: string,
  base: string,
  draft: string,
  request: typeof api,
  scope: Pick<Detail, "spaceId" | "spaceName">,
) {
  const path = "/api/conversations/" + id;
  const title = normalizedTitle(draft);
  if (title.length > topicLimit(base))
    throw new TopicError("请缩短话题后再保存。");
  const check = (detail: Detail) => {
    if (
      detail.id !== id ||
      !canRename(detail, false) ||
      typeof detail.title !== "string"
    )
      throw new TopicError("这次对话暂时无法编辑，请刷新后重试。");
    return detail;
  };
  // Preflight catches intervening edits and retries after a lost response.
  // The existing API has no compare-and-set token.
  const latest = check(await request<Detail>(path));
  if (latest.title === title) return { kind: "saved", detail: latest } as const;
  if (
    (latest.spaceId ?? null) !== (scope.spaceId ?? null) ||
    (latest.spaceId && latest.spaceName !== scope.spaceName)
  )
    return { kind: "conflict", reason: "space", detail: latest } as const;
  if (normalizedTitle(latest.title) !== normalizedTitle(base))
    return { kind: "conflict", reason: "title", detail: latest } as const;
  const detail = check(await request<Detail>(path, "PATCH", { title }));
  if (detail.title !== title) throw new TopicError("话题未保存，请重试。");
  return { kind: "saved", detail } as const;
}

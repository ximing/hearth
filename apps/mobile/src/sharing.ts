import type { Conversation, Draft } from "./model";

export type Space = {
  id: string;
  name: string;
  photoId: string | null;
  owner: boolean;
  partnerName: string | null;
  inviteExpiresAt: string | null;
};
export type Invitation = { code: string; expiresAt: string };
export const preferenceKey = (account: string) => "selected-space/" + account;
export const cleanCode = (code: string) =>
  code.toUpperCase().replace(/[\s-]+/g, "");
export const validCode = (code: string) =>
  /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/.test(cleanCode(code));
export function displayCode(code: string) {
  return cleanCode(code).replace(/(.{4})(?=.)/g, "$1 ");
}
export function matchingSpace(
  spaces: Space[] | null | undefined,
  id: string | null | undefined,
) {
  return (id && spaces?.find((item) => item.id === id)) || null;
}
export function snapshot(space: Space | null) {
  return {
    spaceId: space?.id ?? null,
    spaceName: space?.name ?? null,
    partnerName: space?.partnerName ?? null,
  };
}
export function audience(
  draft: Pick<Draft, "spaceId" | "partnerName" | "spaceName">,
) {
  if (!draft.spaceId) return "个人空间 · 仅自己可见。";
  return (
    "「" +
    draft.spaceName +
    "」中，" +
    (draft.partnerName ? "「" + draft.partnerName + "」" : "日后接受邀请的人") +
    "可回听原声、查看逐字稿和总结。"
  );
}
export function ownership(row: Conversation, pending = false) {
  if (!row.spaceId) return "个人空间 · 仅自己";
  return (
    (row.spaceName || "共同空间") +
    " · " +
    (pending
      ? "待同步"
      : row.readOnly
        ? (row.ownerName || "对方") + "发起 · 只读"
        : "我发起")
  );
}
export function statusText(row: Conversation, label: string) {
  if (
    row.readOnly &&
    ["needs_speech", "needs_model", "failed"].includes(row.status)
  )
    return "等待发起人处理";
  return label;
}
export function fallbackNotice(
  item: Pick<Draft, "spaceId">,
  result: Pick<Conversation, "spaceId"> | undefined,
) {
  return !!item.spaceId && !!result && !result.spaceId;
}
export function canMove(row: Conversation | null | undefined) {
  return !!row && !row.readOnly && row.status !== "uploading";
}
export function moveNotice(count: number, space: Space | null) {
  return (
    "将移动 " +
    count +
    " 条我发起的对话。移出后，原空间的对方将无法继续查看。" +
    audience(snapshot(space)) +
    (space ? "请确认所有参与者都同意分享。" : "")
  );
}
export function filtered(
  rows: Conversation[],
  spaceId: string | null,
  all: boolean,
) {
  return all ? rows : rows.filter((row) => (row.spaceId ?? null) === spaceId);
}

export function recoveryScope(item: Pick<Draft, "spaceId">, spaces: Space[]) {
  if (!item.spaceId) return audience(snapshot(null));
  const original = matchingSpace(spaces, item.spaceId);
  return original
    ? audience(snapshot(original))
    : "原共同空间已失效，会改存个人空间，仅自己可见。";
}

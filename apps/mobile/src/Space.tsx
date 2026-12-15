import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  House,
  Ticket,
  Info,
  KeyRound,
  LockKeyhole,
  Plus,
  UsersRound,
} from "lucide-react-native";
import { api, assertOwner, message } from "./api";
import { SectionHeading } from "./SectionHeading";
import { Avatar, Button, c, QuietLink, s, Scene } from "./ui";
import { EditableAvatar } from "./EditableAvatar";
import { useScreenDialog } from "./Dialog";
import {
  audience,
  canMove,
  cleanCode,
  displayCode,
  matchingSpace,
  moveNotice,
  preferenceKey,
  snapshot,
  validCode,
  type Invitation,
  type Space,
} from "./sharing";
import { normalizedTitle } from "./topic";
import { when, type Conversation } from "./model";

export function useSpaces(userId: string) {
  const [items, setItems] = useState<Space[]>([]);
  const [active, setActive] = useState<Space | null>(null);
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState("");
  const generation = useRef(0);
  const alive = useRef(true);
  const key = preferenceKey(userId);
  const remember = async (id: string | null) => {
    try {
      if (id) await Storage.setItem(key, id);
      else await Storage.removeItem(key);
    } catch {
      setIssue("选择未能保存，下次开始前请核对空间。");
    }
  };
  const select = (space: Space | null) => {
    generation.current++;
    setLoading(false);
    setActive(space);
    void remember(space?.id ?? null);
  };
  const refresh = async () => {
    const seq = ++generation.current;
    try {
      const [spaces, id] = await Promise.all([
        api<Space[]>("/api/spaces"),
        Storage.getItem(key).catch(() => null),
      ]);
      if (!alive.current || seq !== generation.current) return;
      const selected = matchingSpace(spaces, id);
      setItems(spaces);
      setActive(selected);
      setIssue(id && !selected ? "上次选择的空间已失效，已回到个人空间。" : "");
      if (id && !selected) void remember(null);
    } catch {
      if (alive.current && seq === generation.current) {
        setItems([]);
        setActive(null);
        setIssue("无法确认空间关系，新录音仅自己可见。");
      }
    } finally {
      if (alive.current && seq === generation.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    void refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
      else {
        generation.current++;
        // Keep the editor mounted while the native photo picker is open.
        setActive(null);
        setLoading(true);
      }
    });
    return () => {
      alive.current = false;
      generation.current++;
      listener.remove();
    };
  }, [userId]);
  return { userId, items, active, select, refresh, loading, issue };
}
export type Spaces = ReturnType<typeof useSpaces>;

function SpaceBadge({
  space,
  size = 36,
}: {
  space: Space | null;
  size?: number;
}) {
  if (space?.photoId)
    return (
      <Avatar
        label={space.name}
        tone="mint"
        size={size}
        spaceId={space.id}
        photoId={space.photoId}
      />
    );
  const Icon = space ? House : LockKeyhole;
  return (
    <View
      style={[
        s.center,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: c.sky,
        },
      ]}
    >
      <Icon size={18} color="#2E7086" strokeWidth={1.7} />
    </View>
  );
}
function descriptor(item: Space | null) {
  return item
    ? item.partnerName
      ? "与「" + item.partnerName + "」共同回看"
      : "受邀人加入后可回看"
    : "仅自己可见";
}

export function SpaceChooser({
  spaces,
  onSelect,
  selected,
  disabled,
  omit,
}: {
  spaces: Spaces;
  onSelect: (item: Space | null) => void;
  selected?: string | null;
  disabled?: boolean;
  omit?: string | null;
}) {
  return (
    <View style={{ gap: 6 }}>
      {[null, ...spaces.items]
        .filter((item) => (item?.id ?? null) !== omit)
        .map((item) => {
          const active = (item?.id ?? null) === selected;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              key={item?.id ?? "personal"}
              disabled={disabled || (spaces.loading && !!item)}
              onPress={() => onSelect(item)}
              style={({ pressed }) => [
                s.row,
                {
                  padding: 10,
                  borderRadius: 17,
                  backgroundColor: active ? c.leaf : pressed ? c.faint : c.card,
                },
              ]}
            >
              <SpaceBadge space={item} />
              <View style={s.grow}>
                <Text style={[s.body, s.bold]}>{item?.name || "个人空间"}</Text>
                <Text style={s.note}>{descriptor(item)}</Text>
              </View>
              {active ? (
                <Check size={20} color={c.green} />
              ) : (
                <ChevronRight color={c.soft} size={16} />
              )}
            </Pressable>
          );
        })}
    </View>
  );
}

export function SpaceSwitch({
  spaces,
  manage,
  disabled,
}: {
  spaces: Spaces;
  manage: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { active } = spaces;
  return (
    <View style={{ gap: 9 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        disabled={disabled}
        onPress={() => {
          if (!open) void spaces.refresh();
          setOpen(!open);
        }}
        style={({ pressed }) => [
          s.row,
          {
            gap: 9,
            minHeight: 44,
            opacity: pressed || disabled ? 0.68 : 1,
          },
        ]}
      >
        <SpaceBadge space={active} size={32} />
        <View
          style={[s.row, s.grow, { flexWrap: "wrap", columnGap: 9, rowGap: 0 }]}
        >
          <Text style={[s.body, { fontWeight: "600", maxWidth: "100%" }]}>
            {active?.name || "个人空间"}
          </Text>
          <Text style={[s.note, { maxWidth: "100%" }]}>
            {spaces.loading
              ? "正在确认空间，暂时仅自己可见"
              : active?.partnerName
                ? "与" + active.partnerName + "共享"
                : descriptor(active)}
          </Text>
        </View>
        <View style={[s.row, { gap: 4 }]}>
          <Text style={[s.note, { color: c.primary, fontSize: 14 }]}>
            {open ? "收起" : "切换"}
          </Text>
          <ChevronDown color={c.primary} size={16} />
        </View>
      </Pressable>
      {open && (
        <View style={s.card}>
          <SpaceChooser
            spaces={spaces}
            selected={active?.id ?? null}
            disabled={disabled}
            onSelect={(item) => {
              spaces.select(item);
              setOpen(false);
            }}
          />
          <Text style={s.note}>
            下次打开会记住这个账号的选择。切换不会移动已有对话。
          </Text>
          <Button
            quiet
            label="创建、加入或管理空间"
            icon={UsersRound}
            onPress={() => {
              if (!disabled) manage();
            }}
          />
        </View>
      )}
      {!!spaces.issue && (
        <Text style={[s.note, { color: c.warm }]}>{spaces.issue}</Text>
      )}
    </View>
  );
}

type Mode = "list" | "join" | "create" | "manage" | "edit" | "add" | "move";
export function SpacePanel({
  spaces,
  changed,
  navigation,
  scrollTop,
}: {
  spaces: Spaces;
  changed: () => void;
  navigation: React.MutableRefObject<(() => boolean) | null>;
  scrollTop: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const narrow = width < 365 || fontScale > 1.12;
  const current = spaces.active;
  const others = [null, ...spaces.items].filter(
    (item) => (item?.id ?? null) !== (current?.id ?? null),
  );
  const [mode, setMode] = useState<Mode>("list");
  const [target, setTarget] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [photo, setPhoto] = useState<string | null>();
  const [invitation, setInvitation] = useState<Invitation>();
  const [code, setCode] = useState("");
  const [records, setRecords] = useState<Conversation[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const alive = useRef(true);
  const prompt = useScreenDialog(mode);
  const space = matchingSpace(spaces.items, target);
  const base = "/api/spaces";
  const path = base + "/" + target;
  const manage = (item: Space | null) => {
    setTarget(item?.id ?? null);
    setName(item?.name ?? "");
    setMode("manage");
    setPhoto(undefined);
    setInvitation(undefined);
    setIds([]);
    setError("");
  };
  const back = () => {
    if (!lock.current) {
      setMode("list");
      setTarget(null);
      setPhoto(undefined);
      setError("");
      setIds([]);
      setName("");
      setCode("");
      setInvitation(undefined);
    }
  };
  useEffect(() => {
    scrollTop();
  }, [mode]);
  useEffect(() => {
    navigation.current = () => {
      if (lock.current) return true;
      if (mode === "list") return false;
      if (["edit", "add", "move"].includes(mode) && (!target || space))
        manage(space);
      else back();
      return true;
    };
    return () => {
      navigation.current = null;
    };
  });
  const load = async () => {
    try {
      const rows = await api<Conversation[]>("/api/conversations");
      if (alive.current) setRecords(rows.filter(canMove));
    } catch {
      if (alive.current) setError("暂时无法读取自己的历史对话。");
    }
  };
  useEffect(() => {
    alive.current = true;
    void spaces.refresh();
    void load();
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!space?.inviteExpiresAt || space.partnerName || mode !== "manage")
      return;
    const listener = setInterval(() => {
      if (AppState.currentState === "active" && !lock.current)
        void spaces.refresh();
    }, 12000);
    return () => clearInterval(listener);
  }, [space?.id, space?.partnerName, space?.inviteExpiresAt, mode]);
  async function run(work: () => Promise<void>) {
    if (lock.current || !alive.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      assertOwner(spaces.userId);
      await work();
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const updated = async () => {
    changed();
    await Promise.all([spaces.refresh(), load()]);
  };
  const invite = () =>
    prompt(
      "生成一次性邀请？",
      "只把邀请码交给信任的人。对方加入后，可回听这个空间里的全部原声、查看逐字稿和总结。",
      [
        { text: "取消", style: "cancel" },
        {
          text: "生成邀请码",
          onPress: () =>
            void run(async () => {
              const created = await api<Invitation>(path + "/invite", "POST");
              setInvitation(created);
              await spaces.refresh();
            }),
        },
      ],
    );
  const cancel = () =>
    prompt("撤销邀请码？", "发出的旧码将立即失效。", [
      { text: "保留", style: "cancel" },
      {
        text: "撤销",
        style: "destructive",
        onPress: () =>
          void run(async () => {
            await api(path + "/invite", "DELETE");
            setInvitation(undefined);
            await spaces.refresh();
          }),
      },
    ]);
  const preview = () =>
    void run(async () => {
      const normalized = cleanCode(code);
      const info = await api<{ inviterName: string; name: string }>(
        base + "/preview",
        "POST",
        { code: normalized },
      );
      prompt(
        "加入「" + info.name + "」？",
        "邀请人是「" +
          info.inviterName +
          "」。你们都能回听该空间内的原声、查看逐字稿和总结。你的旧对话不会自动加入。",
        [
          { text: "取消", style: "cancel" },
          {
            text: "确认加入",
            onPress: () =>
              void run(async () => {
                const next = await api<Space>(base + "/join", "POST", {
                  code: normalized,
                });
                setCode("");
                manage(next);
                await updated();
              }),
          },
        ],
      );
    });
  const leave = () => {
    if (!space) return;
    const action = space.owner ? "解散" : "退出";
    prompt(
      action + "「" + space.name + "」？",
      "这个共同空间将关闭，邀请码会失效。所有对话都将退回各自发起人的个人空间，双方无法再回看对方的内容。",
      [
        { text: "保留", style: "cancel" },
        {
          text: action + "空间",
          style: "destructive",
          onPress: () =>
            void run(async () => {
              await api(path, "DELETE");
              if (spaces.active?.id === space.id) spaces.select(null);
              setTarget(null);
              setMode("list");
              setInvitation(undefined);
              await updated();
            }),
        },
      ],
    );
  };
  const commit = () => {
    const create = mode === "create";
    const save = () =>
      void run(async () => {
        const result = await api<Space>(
          create ? base : path,
          create ? "POST" : "PATCH",
          {
            name: name.trim(),
            ...(photo !== undefined ? { photo } : {}),
            ...(create ? { conversationIds: ids } : {}),
          },
        );
        manage(result);
        await updated();
      });
    if (create && ids.length)
      prompt(
        "将已有对话放入新空间？",
        moveNotice(ids.length, {
          id: "new",
          name: name.trim(),
          owner: true,
          photoId: null,
          partnerName: null,
          inviteExpiresAt: null,
        }),
        [
          { text: "取消", style: "cancel" },
          { text: "确认创建", onPress: save },
        ],
      );
    else save();
  };
  const move = (next: Space | null) =>
    prompt(
      "移到「" + (next?.name || "个人空间") + "」？",
      moveNotice(ids.length, next),
      [
        { text: "取消", style: "cancel" },
        {
          text: "确认移动",
          onPress: () =>
            void run(async () => {
              await api("/api/conversations/move", "POST", {
                ids,
                spaceId: next?.id ?? null,
              });
              setMode("manage");
              setIds([]);
              await updated();
            }),
        },
      ],
    );
  const choices = records.filter(
    (r) =>
      mode === "create" ||
      ((r.spaceId ?? null) === target) === (mode !== "add"),
  );
  const selection = (
    <View style={{ gap: 10 }}>
      <Text style={[s.heading, s.serif]}>
        {mode === "create" ? "选择历史对话（可选）" : "选择我发起的对话"} ·{" "}
        {ids.length} 条
      </Text>
      <Text style={s.note}>
        {mode === "create"
          ? "默认不选。受邀人加入后，可以回看选中的全部内容。"
          : "只能移动自己发起、已完成上传的对话。"}
        {ids.length >= 1000 ? "每次最多选择 1000 条。" : ""}
      </Text>
      {!choices.length && <Text style={s.note}>暂无可选对话。</Text>}
      {choices.map((row) => {
        const chosen = ids.includes(row.id);
        return (
          <Pressable
            key={row.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: chosen }}
            disabled={busy || (!chosen && ids.length >= 1000)}
            onPress={() =>
              setIds((old) =>
                old.includes(row.id)
                  ? old.filter((k) => k !== row.id)
                  : old.length >= 1000
                    ? old
                    : [...old, row.id],
              )
            }
            style={[s.row, { paddingVertical: 8 }]}
          >
            {chosen ? (
              <CircleCheck size={22} color={c.green} fill={c.leaf} />
            ) : (
              <Circle size={22} color={c.soft} fill="none" />
            )}
            <View style={s.grow}>
              <Text style={[s.body, s.bold]}>{normalizedTitle(row.title)}</Text>
              <Text style={s.note}>
                {row.spaceName || "个人空间"} · {when(row.startedAt)}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  const missing = target && !space && mode !== "list";
  return (
    <>
      {mode !== "list" && (
        <View style={s.between}>
          <QuietLink label="返回空间列表" onPress={back} />
          {busy && <ActivityIndicator color={c.warm} />}
        </View>
      )}
      {!!error && (
        <Text style={[s.body, { color: c.warm }]} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {!!spaces.issue && (
        <View style={s.card}>
          <Text style={s.note}>{spaces.issue}</Text>
          <QuietLink label="刷新空间" onPress={() => void spaces.refresh()} />
        </View>
      )}
      {missing ? (
        <Text style={s.note}>
          {spaces.loading ? "正在核对空间…" : "当前空间不可用，请返回列表。"}
        </Text>
      ) : (
        <>
          {mode === "list" && (
            <>
              <View style={{ gap: 14 }}>
                <View style={{ overflow: "hidden", borderRadius: 21 }}>
                  <Scene
                    kind={current ? "home" : "ritual"}
                    height={Math.min(198, Math.round((width - 48) * 0.51))}
                  />
                  <View
                    style={[
                      s.row,
                      {
                        position: "absolute",
                        top: 13,
                        left: 13,
                        backgroundColor: c.paper,
                        paddingVertical: 5,
                        paddingHorizontal: 11,
                        gap: 5,
                        borderRadius: 18,
                      },
                    ]}
                  >
                    <Check color={c.primary} size={15} />
                    <Text style={[s.note, s.bold, { color: c.primary }]}>
                      {spaces.loading ? "正在确认…" : "当前空间"}
                    </Text>
                  </View>
                </View>
                <View style={s.row}>
                  {current?.photoId && <SpaceBadge space={current} size={48} />}
                  <View style={[s.grow, { gap: 5 }]}>
                    <Text
                      accessibilityRole="header"
                      style={[
                        s.title,
                        s.serif,
                        { fontSize: 25, lineHeight: 35 },
                      ]}
                    >
                      {current?.name || "个人空间"}
                    </Text>
                    <View style={[s.row, { gap: 8 }]}>
                      {current?.partnerName && (
                        <View style={[s.row, { gap: 0 }]}>
                          <Avatar label="我" tone="mint" size={27} />
                          <Avatar
                            label={current.partnerName}
                            tone="sun"
                            size={27}
                          />
                        </View>
                      )}
                      <Text style={[s.note, s.grow]}>
                        {descriptor(current)}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={"管理" + (current?.name || "个人空间")}
                    onPress={() => manage(current)}
                    disabled={spaces.loading}
                    style={[
                      s.row,
                      { minHeight: 44, paddingHorizontal: 3, gap: 4 },
                    ]}
                  >
                    <Text
                      style={[
                        s.body,
                        s.bold,
                        { color: c.primary, fontSize: 14 },
                      ]}
                    >
                      管理
                    </Text>
                    <ChevronRight size={15} color={c.primary} />
                  </Pressable>
                </View>
              </View>
              {!!others.length && (
                <View style={{ gap: 14, paddingTop: 9 }}>
                  <SectionHeading>切换空间</SectionHeading>
                  {others.map((item) => (
                    <View key={item?.id ?? "personal"} style={s.row}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          "管理" +
                          (item?.name || "个人空间") +
                          "，" +
                          descriptor(item)
                        }
                        style={[s.row, s.grow, { minHeight: 52 }]}
                        onPress={() => manage(item)}
                        disabled={spaces.loading}
                      >
                        <SpaceBadge space={item} size={44} />
                        <View style={s.grow}>
                          <View style={[s.row, { gap: 4 }]}>
                            <Text
                              style={[
                                s.body,
                                s.bold,
                                { flexShrink: 1, fontSize: 16 },
                              ]}
                            >
                              {item?.name || "个人空间"}
                            </Text>
                            <ChevronRight size={14} color={c.soft} />
                          </View>
                          <Text style={s.note}>{descriptor(item)}</Text>
                        </View>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          "切换到" + (item?.name || "个人空间")
                        }
                        disabled={spaces.loading || busy}
                        style={[
                          s.center,
                          {
                            minHeight: 44,
                            paddingHorizontal: 18,
                            borderRadius: 24,
                            backgroundColor: c.tint,
                          },
                        ]}
                        onPress={() => spaces.select(item)}
                      >
                        <Text
                          style={[
                            s.body,
                            s.bold,
                            { color: c.primary, fontSize: 14 },
                          ]}
                        >
                          切换
                        </Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
              <View style={{ gap: 17, paddingTop: 14 }}>
                <SectionHeading>和另一位家人一起</SectionHeading>
                <View style={narrow ? { gap: 10 } : s.row}>
                  <Button
                    label="创建空间"
                    icon={Plus}
                    style={narrow ? undefined : s.grow}
                    onPress={() => setMode("create")}
                  />
                  <Button
                    quiet
                    label="输入邀请码"
                    icon={Ticket}
                    style={narrow ? undefined : s.grow}
                    onPress={() => setMode("join")}
                  />
                </View>
                <View style={[s.row, { alignItems: "flex-start" }]}>
                  <Info color={c.soft} size={16} style={{ marginTop: 3 }} />
                  <Text style={[s.note, s.grow]}>
                    每个共同空间限两人。新对话会存入当前空间。切换不会移动已有对话，点空间名称可管理自己的对话。
                  </Text>
                </View>
              </View>
            </>
          )}
          {mode === "join" && (
            <View style={{ gap: 14 }}>
              <Text style={[s.heading, s.serif]}>我收到了邀请</Text>
              <Text style={s.note}>
                先核对邀请人和空间名称，再决定是否加入。
              </Text>
              <TextInput
                value={code}
                placeholder="输入 16 位邀请码"
                accessibilityLabel="邀请码"
                placeholderTextColor={c.placeholder}
                onChangeText={setCode}
                style={s.input}
                autoCorrect={false}
                autoCapitalize="characters"
                maxLength={32}
                autoComplete="off"
                editable={!busy}
              />
              <Button
                icon={KeyRound}
                label="核对邀请人"
                disabled={!validCode(code)}
                loading={busy}
                onPress={preview}
              />
            </View>
          )}
          {(mode === "create" || mode === "edit") && (
            <>
              <EditableAvatar
                label={name || "空间"}
                spaceId={target || ""}
                photoId={space?.photoId}
                preview={photo}
                disabled={busy}
                onSave={async (data) => setPhoto(data)}
              />
              <TextInput
                placeholder="给这个空间起个名字"
                accessibilityLabel="空间名称"
                placeholderTextColor={c.placeholder}
                style={s.input}
                value={name}
                onChangeText={setName}
                maxLength={32}
                editable={!busy}
              />
              {mode === "create" && selection}
              <Button
                label={mode === "create" ? "创建空间" : "保存修改"}
                disabled={!name.trim()}
                loading={busy}
                onPress={commit}
              />
            </>
          )}
          {mode === "manage" && (
            <>
              <View style={s.card}>
                <View style={s.row}>
                  <SpaceBadge space={space} />
                  <View style={s.grow}>
                    <Text style={[s.heading, s.serif]}>
                      {space?.name || "个人空间"}
                    </Text>
                    <Text style={s.note}>{descriptor(space)}</Text>
                  </View>
                  {space?.owner && (
                    <QuietLink label="编辑" onPress={() => setMode("edit")} />
                  )}
                </View>
                <Text style={s.note}>{audience(snapshot(space))}</Text>
                <Button
                  quiet
                  label={
                    target === (spaces.active?.id ?? null)
                      ? "当前录音空间"
                      : "切换到这个空间"
                  }
                  disabled={
                    target === (spaces.active?.id ?? null) ||
                    busy ||
                    spaces.loading
                  }
                  onPress={() => spaces.select(space)}
                />
              </View>
              {space?.owner && !space.partnerName && (
                <View style={s.card}>
                  <Text style={[s.heading, s.serif]}>
                    {space.inviteExpiresAt ? "等待对方加入" : "邀请一位家人"}
                  </Text>
                  <Text style={s.note}>
                    邀请码仅交给信任的人。受邀人加入后将能回看这个空间里的已有对话。
                  </Text>
                  {space.inviteExpiresAt ? (
                    <>
                      {invitation ? (
                        <View
                          style={[
                            s.center,
                            {
                              borderRadius: 15,
                              backgroundColor: c.faint,
                              padding: 15,
                              gap: 7,
                            },
                          ]}
                        >
                          <Text
                            selectable
                            accessibilityLabel="共同空间邀请码"
                            style={{
                              fontSize: 18,
                              color: c.ink,
                              fontFamily: "monospace",
                              fontWeight: "700",
                              textAlign: "center",
                            }}
                          >
                            {displayCode(invitation.code)}
                          </Text>
                          <Text style={s.note}>长按复制，仅展示本次。</Text>
                        </View>
                      ) : (
                        <Text style={s.note}>
                          忘记邀请码时，可撤销后重新生成。
                        </Text>
                      )}
                      <Text style={s.note}>
                        有效期至 {when(space.inviteExpiresAt)}，仅可使用一次。
                      </Text>
                      <View style={s.between}>
                        <QuietLink
                          label="刷新状态"
                          onPress={() => void spaces.refresh()}
                        />
                        <QuietLink label="撤销邀请" onPress={cancel} />
                      </View>
                    </>
                  ) : (
                    <Button
                      icon={Plus}
                      label="生成邀请码"
                      loading={busy}
                      onPress={invite}
                    />
                  )}
                </View>
              )}
              <View style={s.card}>
                <View style={s.row}>
                  <UsersRound color={c.green} size={20} />
                  <Text style={[s.heading, s.serif]}>
                    我发起的对话 · {choices.length} 条
                  </Text>
                </View>
                <Button
                  quiet
                  label="从其他空间移入"
                  onPress={() => setMode("add")}
                />
                <Button
                  quiet
                  label="移出或转到其他空间"
                  disabled={!choices.length}
                  onPress={() => setMode("move")}
                />
              </View>
              {space && (
                <QuietLink
                  label={space.owner ? "解散空间" : "退出空间"}
                  onPress={leave}
                />
              )}
            </>
          )}
          {(mode === "add" || mode === "move") && (
            <>
              <Text style={[s.heading, s.serif]}>
                {mode === "add" ? "移入" : "移出"}「{space?.name || "个人空间"}
                」
              </Text>
              {selection}
              {mode === "add" ? (
                <Button
                  disabled={!ids.length}
                  loading={busy}
                  label="移入所选对话"
                  onPress={() => move(space)}
                />
              ) : (
                <View style={s.card}>
                  <Text style={[s.heading, s.serif]}>移动到</Text>
                  {!target && !spaces.items.length && (
                    <Text style={s.note}>请先创建或加入一个共同空间。</Text>
                  )}
                  <SpaceChooser
                    spaces={spaces}
                    omit={target}
                    disabled={busy || !ids.length}
                    onSelect={move}
                  />
                </View>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

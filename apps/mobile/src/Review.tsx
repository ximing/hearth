import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { canCollapseDetails, transcriptRows } from "./transcript";
import { TranscriptLine } from "./TranscriptLine";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  CloudCheck,
  CloudUpload,
  Ear,
  Pause,
  Pencil,
  Play,
  Trash2,
  UserRoundCheck,
} from "lucide-react-native";
import {
  DialogHost,
  showDialog,
  dismissDialog,
  useScreenDialog,
} from "./Dialog";
import { api, message, RequestError } from "./api";
import { SpaceChooser, type Spaces } from "./Space";
import {
  ownership,
  canMove,
  moveNotice,
  statusText,
  recoveryScope,
  type Space,
} from "./sharing";
import { remove, type Transfer } from "./outbox";
import {
  clock,
  when,
  labels,
  destinations,
  localDetail,
  representative,
  type Local,
  type Detail,
  type Member,
  type Services,
  type Sentence,
} from "./model";
import { Avatar, Button, QuietLink, IconButton, Top, Tag, c, s } from "./ui";

type Props = {
  id: string;
  userId: string;
  spaces: Spaces;
  fallbackPrivate: boolean;

  members: Member[];
  local?: Local;
  transfer?: Transfer;
  submit: (ms?: number) => void;
  back: () => void;
  changed: () => void;
  settings: (initial: "family" | "ai" | "speech" | "space") => void;
};
type Editor = {
  mode: "speaker" | "line";
  line: Sentence;
  member: string | null;
  text: string;
};
const groups = [
  ["views", "各自的心声"],
  ["agreements", "一起说定的事"],
  ["open", "留到下次再聊"],
  ["actions", "接下来要做的事"],
] as const;
const tabs = ["回顾", "逐字稿", "发言人"] as const;

export default function Review({
  id,
  userId,
  spaces,
  fallbackPrivate,

  members,
  local,
  transfer,
  submit,
  back,
  changed,
  settings,
}: Props) {
  const [record, setRecord] = useState<Detail | null>(
    local ? localDetail(local) : null,
  );
  const busy = !!transfer && transfer.stage !== "error";
  const [moving, setMoving] = useState(false);
  const readOnly = !!record?.readOnly;
  const [error, setError] = useState("");
  const lock = useRef(false);
  const [doing, setDoing] = useState(false);
  const [tab, setTab] = useState<(typeof tabs)[number]>("回顾");
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState(false);
  const reading = tab === "逐字稿";
  const collapsible =
    reading && !!record && canCollapseDetails(record, fallbackPrivate);
  const showDetails = !collapsible || expanded || moving;
  const [editor, setEditor] = useState<Editor | null>(null);
  const prompt = useScreenDialog(editor?.line.id, !!editor);
  const [playError, setPlayError] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(local?.uri ?? null);
  const player = useAudioPlayer(audioUrl, { updateInterval: 200 });
  const audio = useAudioPlayerStatus(player);
  const [seek, setSeek] = useState<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const width = useRef(1);
  const path = "/api/conversations/" + id;
  const lines = record?.sentences ?? [];
  const speakers = useMemo(
    () => Array.from(new Set(lines.map((l) => l.speaker))),
    [lines],
  );
  const transcript = useMemo(
    () => transcriptRows(lines, members, readOnly),
    [lines, members, readOnly],
  );
  const currentFilter = transcript.labels.has(filter) ? filter : "";
  const visible = useMemo(
    () =>
      currentFilter
        ? transcript.rows.filter((row) => row.key === currentFilter)
        : transcript.rows,
    [currentFilter, transcript],
  );
  const member = (line: Sentence) =>
    readOnly ? undefined : members.find((m) => m.id === line.memberId);
  const person = (line: Sentence) =>
    member(line)?.name || line.speakerName || "发言人 " + line.speaker;
  const updating =
    record &&
    ["uploading", "transcribing", "summarizing"].includes(record.status);
  const load = async () => {
    if (local) return;
    try {
      const item = await api<Detail>(path);
      setRecord(item);
      setError("");
    } catch (e) {
      if (readOnly || (e instanceof RequestError && e.status === 404)) {
        setRecord(null);
        setAudioUrl(null);
        setSeek(null);
        setEditor(null);
        setMoving(false);
        changed();
      }
      setError(message(e));
    }
  };
  useEffect(() => {
    let active = true;
    if (local) {
      setRecord(localDetail(local));
      setAudioUrl(local.uri);
      return;
    }
    setAudioUrl(null);
    void load();
    void api<{ url: string }>(path + "/audio")
      .then((a) => {
        if (active) setAudioUrl(a.url);
      })
      .catch(() => {
        if (active) setPlayError("未能读取原声，点播放重试。");
      });
    return () => {
      active = false;
    };
  }, [local?.uri]);
  useEffect(() => {
    if ((!updating && !readOnly) || local || doing) return;
    const tick = setInterval(
      () => {
        if (AppState.currentState === "active") void load();
      },
      updating ? 4500 : 15000,
    );
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      clearInterval(tick);
      listener.remove();
    };
  }, [updating, local?.uri, doing, readOnly]);
  useEffect(() => {
    if (seek === null) return;
    if (audio.isLoaded && audioUrl) {
      const time = seek;
      setSeek(null);
      void player
        .seekTo(time)
        .then(() => player.play())
        .catch(() => setPlayError("回听失败，请重试。"));
    } else {
      const timeout = setTimeout(() => {
        setSeek(null);
        setPlayError("无法播放，请确认录音可用或重新加载。");
      }, 10000);
      return () => clearTimeout(timeout);
    }
  }, [seek, audio.isLoaded, audioUrl]);
  useEffect(() => {
    if (
      limit !== null &&
      audio.playing &&
      audio.currentTime >= limit &&
      seek === null
    ) {
      player.pause();
      setLimit(null);
    }
  }, [audio.currentTime, limit, seek]);
  async function listen(start?: number, end?: number) {
    setPlayError("");
    try {
      if (audio.playing) {
        player.pause();
        if (start == null) {
          setLimit(null);
          return;
        }
      }
      if (!audioUrl || (!audio.isLoaded && !local))
        setAudioUrl((await api<{ url: string }>(path + "/audio")).url);
      setLimit(end === undefined ? null : end / 1000);
      setSeek(
        start !== undefined
          ? start / 1000
          : audio.currentTime >= audio.duration - 0.1
            ? 0
            : audio.currentTime,
      );
    } catch {
      setPlayError("未能读取原声，请检查网络。");
    }
  }
  const playLine = (line: Sentence) => void listen(line.startMs, line.endMs);
  async function act(work: () => Promise<void>) {
    if (readOnly || lock.current) return;
    lock.current = true;
    setDoing(true);
    try {
      await work();
    } catch (e) {
      prompt("未能完成", message(e));
    } finally {
      lock.current = false;
      setDoing(false);
    }
  }
  function moveTo(next: Space | null) {
    if (!canMove(record)) return;
    prompt(
      "移动到「" + (next?.name || "个人空间") + "」？",
      moveNotice(1, next),
      [
        { text: "取消", style: "cancel" },
        {
          text: "确认移动",
          onPress: () =>
            void act(async () => {
              await api("/api/conversations/move", "POST", {
                ids: [id],
                spaceId: next?.id ?? null,
              });
              setMoving(false);
              await load();
              changed();
            }),
        },
      ],
    );
  }
  function retry() {
    void act(async () => {
      const cfg = await api<Services>("/api/settings");
      if (
        (!lines.length && !cfg.speechConfigured) ||
        (lines.length && !cfg.route)
      ) {
        prompt(
          "还需要配置服务",
          lines.length ? "请为对话总结选择模型。" : "请先配置个人听悟凭据。",
          [
            { text: "稍后" },
            {
              text: "去设置",
              onPress: () => settings(lines.length ? "ai" : "speech"),
            },
          ],
        );
        return;
      }
      prompt(
        lines.length ? "重新生成总结？" : "重新处理本次录音？",
        destinations(cfg, lines.length > 0) + " 请确认参与者已同意。",
        [
          { text: "取消" },
          {
            text: "已同意，继续",
            onPress: () =>
              void act(async () => {
                setRecord(
                  await api<Detail>(path + "/retry", "POST", {
                    settingsVersion: cfg.version,
                  }),
                );
                setError("");
              }),
          },
        ],
      );
    });
  }
  function uploadLocal() {
    if (!local || busy || doing) return;
    if (local.state !== "recovered") {
      submit();
      return;
    }
    const duration = Math.round(audio.duration * 1000);
    if (!(duration > 0)) {
      prompt(
        "无法读取旧录音",
        "先前的录音没有正常结束，可能无法回听。原件会继续保留，除非你选择删除。",
      );
      return;
    }
    void act(async () => {
      const spacesAtUpload = local.spaceId
        ? await api<Space[]>("/api/spaces")
        : [];
      prompt(
        local.cloudMissing ? "重新上传到个人空间？" : "确认上传找回的录音？",
        recoveryScope(local, spacesAtUpload) +
          " 请确认所有在场人同意上传和处理。",
        [
          { text: "留在本机", style: "cancel" },
          { text: "确认上传", onPress: () => submit(duration) },
        ],
      );
    });
  }
  function discard() {
    if (readOnly || !record || lock.current) return;
    prompt("删除这次对话？", "原声、转写和总结都会删除。删除后无法恢复。", [
      { text: "保留" },
      {
        text: "删除",
        style: "destructive",
        onPress: () =>
          void act(async () => {
            player.pause();
            try {
              await remove(userId, id);
            } catch (e) {
              if (!local) throw e;
              showDialog("删除尚未完成", "联网后将继续删除。");
            }
            changed();
            back();
          }),
      },
    ]);
  }
  const edit = (line: Sentence, mode: Editor["mode"]) => {
    setEditor({ line, mode, text: line.text, member: line.memberId });
  };
  const save = () =>
    void act(async () => {
      if (!editor) return;
      const data =
        editor.mode === "speaker"
          ? { speaker: editor.line.speaker, memberId: editor.member }
          : {
              sentenceId: editor.line.id,
              ...(editor.member !== editor.line.memberId
                ? { memberId: editor.member }
                : {}),
              ...(editor.text.trim() !== editor.line.text
                ? { text: editor.text.trim() }
                : {}),
            };
      if (Object.keys(data).length === 1) {
        setEditor(null);
        return;
      }
      setRecord(await api<Detail>(path, "PATCH", data));
      setEditor(null);
      setFilter("");
    });
  const duration = audio.duration || (record?.durationMs ?? 0) / 1000;
  const activeId = audio.playing
    ? lines.find(
        (l) =>
          l.startMs <= audio.currentTime * 1000 &&
          l.endMs > audio.currentTime * 1000,
      )?.id
    : null;
  const status = local
    ? local.state === "recovered"
      ? "中断后恢复，请先试听"
      : busy
        ? "已保存，正在同步"
        : "已保存到本机"
    : record
      ? statusText(record, labels[record.status])
      : "正在加载";
  const header = (
    <View
      style={[
        { gap: 18, paddingBottom: 12 },
        reading && {
          paddingHorizontal: 13,
          gap: 12,
          paddingBottom: 6,
        },
      ]}
    >
      {!!error && (
        <View style={s.card}>
          <Text style={s.note}>{error}</Text>
          <QuietLink label="重新加载" onPress={() => void load()} />
        </View>
      )}
      {!record && !error && <ActivityIndicator color={c.warm} />}
      {record && (
        <>
          {collapsible && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showDetails }}
              accessibilityHint={
                readOnly
                  ? "查看对话时间与详情"
                  : "查看对话时间、移动空间或重做总结"
              }
              onPress={() => {
                setExpanded(!showDetails);
                setMoving(false);
              }}
              style={({ pressed }) => [
                s.row,
                { minHeight: 44, opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Text
                style={[
                  s.note,
                  s.grow,
                  { color: record.spaceId ? c.green : c.soft },
                ]}
              >
                {showDetails ? when(record.startedAt) : ownership(record)}
              </Text>
              <Text style={[s.note, s.bold, { color: c.warm }]}>
                {showDetails ? "收起详情" : "详情"}
              </Text>
              {showDetails ? (
                <ChevronUp size={16} color={c.warm} />
              ) : (
                <ChevronDown size={16} color={c.warm} />
              )}
            </Pressable>
          )}
          {showDetails && (
            <>
              {reading && (
                <View style={{ gap: 5 }}>
                  <Text style={s.heading}>{record.title}</Text>
                  {!collapsible && (
                    <Text style={s.note}>{when(record.startedAt)}</Text>
                  )}
                </View>
              )}
              <View style={s.between}>
                <Text
                  style={[
                    s.note,
                    s.grow,
                    { color: record.spaceId ? c.green : c.soft },
                  ]}
                >
                  {ownership(record, !!local)}
                </Text>
                {canMove(record) && (
                  <QuietLink
                    label={moving ? "收起" : "移动空间"}
                    onPress={() => {
                      if (!moving) void spaces.refresh();
                      setMoving(!moving);
                    }}
                  />
                )}
              </View>
              {fallbackPrivate && !record.spaceId && (
                <Text style={[s.note, { color: c.warm }]}>
                  原空间已失效，录音已保存到个人空间，仅你可见。
                </Text>
              )}
              {canMove(record) && moving && (
                <View style={s.card}>
                  <Text style={s.heading}>选择新的空间</Text>
                  {!record.spaceId && !spaces.items.length && (
                    <QuietLink
                      label="创建或加入共同空间"
                      onPress={() => settings("space")}
                    />
                  )}
                  <SpaceChooser
                    spaces={spaces}
                    omit={record.spaceId ?? null}
                    onSelect={moveTo}
                    disabled={doing}
                  />
                </View>
              )}
              <View style={[s.row, { alignItems: "flex-start" }]}>
                {local ? (
                  <CloudUpload size={20} color={c.green} />
                ) : (
                  <CloudCheck size={20} color={c.green} />
                )}
                <View style={s.grow}>
                  <Text style={[s.body, s.bold, { color: c.green }]}>
                    {status}
                  </Text>
                  {!!record.error && <Text style={s.note}>{record.error}</Text>}
                  {local?.state === "recovered" && (
                    <Text style={s.note}>
                      {local.cloudMissing
                        ? "云端找不到原会话，可能已在其他设备删除。不会自动上传，确认后仅存入个人空间。"
                        : "旧版录音仅保存在本机，无法回听时会保留原件。"}
                    </Text>
                  )}
                  {transfer?.stage === "error" && (
                    <Text style={{ color: c.warm }}>{transfer.message}</Text>
                  )}
                  {!!updating && !local && (
                    <Text style={s.note}>
                      {record.status === "uploading"
                        ? "请在原设备继续上传。"
                        : "可先离开，处理完成后在回顾中查看。"}
                    </Text>
                  )}
                  {record.stale && (
                    <Text style={s.note}>
                      原话或归属已修改，当前总结可能过时。
                    </Text>
                  )}
                </View>
                {local ? (
                  <QuietLink
                    label={
                      busy
                        ? "上传中…"
                        : local.state === "recovered"
                          ? "确认上传"
                          : "补传"
                    }
                    onPress={uploadLocal}
                  />
                ) : (
                  !readOnly &&
                  !updating && (
                    <QuietLink
                      label={
                        record.summary
                          ? "重做总结"
                          : record.status === "failed"
                            ? "重试"
                            : "继续处理"
                      }
                      onPress={retry}
                    />
                  )
                )}
              </View>
            </>
          )}
          {!!lines.length && (
            <View
              style={[
                s.row,
                {
                  backgroundColor: c.faint,
                  borderRadius: 16,
                  padding: 4,
                  gap: 2,
                },
              ]}
            >
              {tabs
                .filter((item) => !readOnly || item !== "发言人")
                .map((item) => (
                  <Pressable
                    key={item}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: tab === item }}
                    onPress={() => setTab(item)}
                    style={[
                      s.center,
                      s.grow,
                      {
                        backgroundColor: item === tab ? c.card : undefined,
                        paddingVertical: 11,
                        borderRadius: 13,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontWeight: "600",
                        color: item === tab ? c.ink : c.soft,
                        fontSize: 14,
                      }}
                    >
                      {item}
                    </Text>
                  </Pressable>
                ))}
            </View>
          )}
          {tab === "回顾" && (
            <>
              {!readOnly && lines.some((l) => !l.memberId) && (
                <Pressable
                  style={[
                    s.row,
                    { padding: 14, backgroundColor: c.leaf, borderRadius: 16 },
                  ]}
                  onPress={() => setTab("发言人")}
                >
                  <UserRoundCheck size={21} color={c.green} />
                  <Text style={[s.body, s.grow, { color: c.green }]}>
                    试听并关联发言人
                  </Text>
                  <Chevron />
                </Pressable>
              )}
              {record.reviewMode === "excerpts" && record.summary ? (
                <View style={s.card}>
                  <View style={s.row}>
                    <Ear size={21} color={c.green} />
                    <Text style={s.heading}>原话摘录</Text>
                  </View>
                  <Text style={s.note}>点选一句，回听当时的声音。</Text>
                  {record.summary.views.map((point) => {
                    const line = lines.find(
                      (l) => l.id === point.sentenceIds[0],
                    );
                    if (!line) return null;
                    return (
                      <Pressable
                        key={line.id}
                        accessibilityRole="button"
                        onPress={() => playLine(line)}
                        style={({ pressed }) => ({
                          gap: 8,
                          paddingTop: 13,
                          borderTopWidth: 1,
                          borderColor: c.line,
                          opacity: pressed ? 0.62 : 1,
                        })}
                      >
                        <View style={s.row}>
                          <Avatar
                            member={member(line)}
                            size={27}
                            label={line.speaker}
                          />
                          <Text style={[s.note, s.bold, s.grow]}>
                            {person(line)}
                          </Text>
                          <Play size={12} color={c.warm} fill={c.warm} />
                          <Text style={[s.note, { color: c.warm }]}>
                            {clock(line.startMs / 1000)}
                          </Text>
                        </View>
                        <Text style={s.body}>「{line.text}」</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : record.summary ? (
                <>
                  {groups.map(([key, label]) => (
                    <View key={key} style={s.card}>
                      <Text style={s.heading}>{label}</Text>
                      {!record.summary?.[key].length && (
                        <Text style={s.note}>这次没有明确提及。</Text>
                      )}
                      {record.summary?.[key].map((point, index) => (
                        <View key={index} style={{ gap: 8 }}>
                          <Text style={s.body}>{point.text}</Text>
                          <View
                            style={{
                              flexDirection: "row",
                              gap: 7,
                              flexWrap: "wrap",
                            }}
                          >
                            {point.sentenceIds.map((ref, k) => {
                              const l = lines.find((line) => line.id === ref);
                              return l ? (
                                <Pressable
                                  key={k}
                                  onPress={() => playLine(l)}
                                  style={[
                                    s.row,
                                    {
                                      paddingVertical: 6,
                                      paddingHorizontal: 11,
                                      gap: 5,
                                      backgroundColor: c.light,
                                      borderRadius: 15,
                                    },
                                  ]}
                                >
                                  <Play
                                    size={11}
                                    color={c.warm}
                                    fill={c.warm}
                                  />
                                  <Text style={[s.note, { color: c.warm }]}>
                                    {clock(l.startMs / 1000)}
                                  </Text>
                                </Pressable>
                              ) : null;
                            })}
                          </View>
                        </View>
                      ))}
                    </View>
                  ))}
                  <Text style={s.note}>由 AI 整理，请回听原话核对。</Text>
                </>
              ) : (
                <View style={[s.card, s.center, { paddingVertical: 30 }]}>
                  <AudioLines size={29} color={c.green} />
                  <Text style={s.heading}>
                    {lines.length ? "逐字稿已就绪" : "先听听原声"}
                  </Text>
                  <Text style={s.note}>
                    {lines.length
                      ? readOnly
                        ? "可以先查看发起人分享的原文。"
                        : "可以先查看原文，补全发言人的名字。"
                      : "转写和总结准备好后会出现在这里。"}
                  </Text>
                </View>
              )}
            </>
          )}
          {tab === "逐字稿" && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              <Tag
                active={!currentFilter}
                label="全部"
                onPress={() => setFilter("")}
              />
              {[...transcript.labels].map(([key, { name: label }]) => (
                <Tag
                  key={key}
                  label={label}
                  active={key === currentFilter}
                  onPress={() => setFilter(key)}
                />
              ))}
            </ScrollView>
          )}
          {!readOnly && tab === "发言人" && (
            <>
              <Text style={s.note}>
                试听代表句后，关联本次对话中的发言。错分的一句可以在逐字稿中单独改正。
              </Text>
              {speakers.map((speaker) => {
                const sample = representative(lines, speaker)!;
                const representativeMember = member(sample);
                return (
                  <View key={speaker} style={s.card}>
                    <View style={s.row}>
                      <Avatar member={representativeMember} label={speaker} />
                      <Text style={[s.body, s.grow, s.bold]}>
                        发言人 {speaker}
                        {representativeMember
                          ? " · " + representativeMember.name
                          : ""}
                      </Text>
                      <QuietLink
                        label="关联成员"
                        onPress={() => edit(sample, "speaker")}
                      />
                    </View>
                    <Pressable onPress={() => playLine(sample)} style={s.row}>
                      <Ear size={19} color={c.warm} />
                      <Text numberOfLines={3} style={[s.note, s.grow]}>
                        {sample.text}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
              <Button
                quiet
                label="管理家庭成员"
                onPress={() => settings("family")}
              />
            </>
          )}
        </>
      )}
    </View>
  );
  return (
    <View style={s.grow}>
      <Top
        onBack={back}
        title={reading && record?.title ? record.title : "这次围炉"}
        compactTitle={reading}
        right={
          record && !readOnly && !busy ? (
            <IconButton icon={Trash2} label="删除对话" onPress={discard} />
          ) : undefined
        }
      />
      <View
        style={{
          paddingHorizontal: 22,
          paddingBottom: reading ? 4 : 17,
          gap: 9,
        }}
      >
        {!reading && (
          <>
            <Text
              numberOfLines={2}
              style={[s.heading, { fontSize: 22, lineHeight: 31 }]}
            >
              {record?.title}
            </Text>
            {!!record && <Text style={s.note}>{when(record.startedAt)}</Text>}
          </>
        )}
        <View
          style={[
            s.row,
            { padding: 13, borderRadius: 21, backgroundColor: c.ink },
          ]}
        >
          <Pressable
            onPress={() => void listen()}
            accessibilityLabel={audio.playing ? "暂停" : "回听"}
            accessibilityRole="button"
            style={[
              s.center,
              {
                width: 43,
                height: 43,
                borderRadius: 24,
                backgroundColor: c.light,
              },
            ]}
          >
            {audio.playing ? (
              <Pause size={16} color={c.warm} fill={c.warm} />
            ) : seek !== null ? (
              <ActivityIndicator color={c.warm} />
            ) : (
              <Play size={16} color={c.warm} fill={c.warm} />
            )}
          </Pressable>
          <View style={s.grow}>
            <View style={s.between}>
              <Text style={[s.time, { color: c.paper, fontSize: 12 }]}>
                {clock(audio.currentTime)}
              </Text>
              <Text style={[s.time, { color: c.paper, fontSize: 12 }]}>
                {clock(duration)}
              </Text>
            </View>
            <Pressable
              onLayout={(e) => (width.current = e.nativeEvent.layout.width)}
              style={{ paddingVertical: 10 }}
              onPress={(e) =>
                void listen(
                  Math.max(
                    0,
                    Math.min(1, e.nativeEvent.locationX / width.current),
                  ) *
                    duration *
                    1000,
                )
              }
            >
              <View
                pointerEvents="none"
                style={{
                  height: 4,
                  borderRadius: 5,
                  backgroundColor: "#6A5B50",
                }}
              >
                <View
                  style={{
                    backgroundColor: "#FFA877",
                    height: 4,
                    borderRadius: 5,
                    width: (100 *
                      Math.min(1, audio.currentTime / (duration || 1)) +
                      "%") as `${number}%`,
                  }}
                />
              </View>
            </Pressable>
          </View>
        </View>
        {!!playError && (
          <Text style={[s.note, { color: c.warm }]}>{playError}</Text>
        )}
      </View>
      <FlatList
        data={reading ? visible : []}
        contentContainerStyle={[
          s.page,
          reading && { paddingHorizontal: 10, gap: 0 },
        ]}
        keyExtractor={({ line }) => line.id}
        ListHeaderComponent={header}
        renderItem={({ item: { line, time, key } }) => (
          <TranscriptLine
            line={line}
            time={time}
            speaker={transcript.labels.get(key)!}
            active={activeId === line.id}
            listen={playLine}
            correct={readOnly ? undefined : edit}
          />
        )}
      />
      <Modal
        transparent
        visible={!readOnly && !!editor}
        animationType="slide"
        onRequestClose={() => {
          if (!dismissDialog()) setEditor(null);
        }}
      >
        <KeyboardAvoidingView
          style={[
            s.grow,
            { justifyContent: "flex-end", backgroundColor: "#211A1366" },
          ]}
          behavior="padding"
        >
          <Pressable style={s.grow} onPress={() => setEditor(null)} />
          {editor && (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{
                maxHeight: "84%",
                flexGrow: 0,
                backgroundColor: c.paper,
                borderTopLeftRadius: 28,
                borderTopRightRadius: 28,
              }}
              contentContainerStyle={[
                s.page,
                { paddingTop: 22, paddingBottom: 48 },
              ]}
            >
              <View style={s.between}>
                <Text style={s.heading}>
                  {editor.mode === "line"
                    ? "纠正这一句"
                    : "关联发言人 " + editor.line.speaker}
                </Text>
                <QuietLink label="取消" onPress={() => setEditor(null)} />
              </View>
              {editor.mode === "line" ? (
                <TextInput
                  value={editor.text}
                  onChangeText={(text) => setEditor({ ...editor, text })}
                  multiline
                  style={s.input}
                />
              ) : (
                <Text style={s.note}>
                  将本次标为 {editor.line.speaker}{" "}
                  的发言关联到同一位成员。保留已单独纠正的归属。
                </Text>
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9 }}>
                <Tag
                  label="待确认"
                  active={!editor.member}
                  onPress={() => setEditor({ ...editor, member: null })}
                />
                {[...members]
                  .sort(
                    (a, b) =>
                      Number(record?.memberIds.includes(b.id)) -
                      Number(record?.memberIds.includes(a.id)),
                  )
                  .map((m) => (
                    <Tag
                      key={m.id}
                      label={m.name}
                      active={editor.member === m.id}
                      onPress={() => setEditor({ ...editor, member: m.id })}
                    />
                  ))}
              </View>
              {!members.length && (
                <QuietLink
                  label="先添加家庭成员"
                  onPress={() => {
                    setEditor(null);
                    settings("family");
                  }}
                />
              )}
              <Button
                loading={doing}
                label="确认修改"
                disabled={!editor.text.trim()}
                onPress={save}
              />
            </ScrollView>
          )}
        </KeyboardAvoidingView>
        <DialogHost embedded />
      </Modal>
    </View>
  );
}
function Chevron() {
  return <Text style={{ fontSize: 22, color: c.green }}>›</Text>;
}

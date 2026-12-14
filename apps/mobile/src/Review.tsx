import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import {
  AudioLines,
  CloudCheck,
  CloudUpload,
  Ear,
  Pause,
  Pencil,
  Play,
  Trash2,
  UserRoundCheck,
} from "lucide-react-native";
import { api, message, RequestError } from "./api";
import { remove, send } from "./outbox";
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
  members: Member[];
  local?: Local;
  busy: boolean;
  back: () => void;
  changed: () => void;
  settings: (initial: "family" | "ai" | "speech") => void;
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
  members,
  local,
  busy,
  back,
  changed,
  settings,
}: Props) {
  const [record, setRecord] = useState<Detail | null>(
    local ? localDetail(local) : null,
  );
  const [error, setError] = useState("");
  const [doing, setDoing] = useState(false);
  const [tab, setTab] = useState<(typeof tabs)[number]>("回顾");
  const [filter, setFilter] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [playError, setPlayError] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(local?.uri ?? null);
  const player = useAudioPlayer(audioUrl, { updateInterval: 200 });
  const audio = useAudioPlayerStatus(player);
  const [seek, setSeek] = useState<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const width = useRef(1);
  const path = "/api/conversations/" + id;
  const lines = record?.sentences ?? [];
  const speakers = Array.from(new Set(lines.map((l) => l.speaker)));
  const member = (line: Sentence) =>
    members.find((m) => m.id === line.memberId);
  const person = (line: Sentence) =>
    member(line)?.name || "发言人 " + line.speaker;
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
    if (!updating || local || doing) return;
    const tick = setInterval(load, 4500);
    return () => clearInterval(tick);
  }, [updating, local?.uri, doing]);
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
    if (doing) return;
    setDoing(true);
    try {
      await work();
    } catch (e) {
      Alert.alert("未能完成", message(e));
    } finally {
      setDoing(false);
    }
  }
  function retry() {
    void act(async () => {
      const cfg = await api<Services>("/api/settings");
      if (
        (!lines.length && !cfg.speechConfigured) ||
        (lines.length && !cfg.route)
      ) {
        Alert.alert(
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
      Alert.alert(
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
  function discard() {
    Alert.alert(
      "删除这次对话？",
      "原声、转写和总结都会删除。删除后无法恢复。",
      [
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
                Alert.alert("删除尚未完成", "联网后将继续删除。");
              }
              changed();
              back();
            }),
        },
      ],
    );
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
      ? labels[record.status]
      : "正在加载";
  const header = (
    <View style={{ gap: 18, paddingBottom: 12 }}>
      {!!error && (
        <View style={s.card}>
          <Text style={s.note}>{error}</Text>
          <QuietLink label="重新加载" onPress={() => void load()} />
        </View>
      )}
      {!record && !error && <ActivityIndicator color={c.warm} />}
      {record && (
        <>
          <View style={[s.row, { alignItems: "flex-start" }]}>
            {local ? (
              <CloudUpload size={20} color={c.green} />
            ) : (
              <CloudCheck size={20} color={c.green} />
            )}
            <View style={s.grow}>
              <Text style={[s.body, s.bold, { color: c.green }]}>{status}</Text>
              {!!record.error && <Text style={s.note}>{record.error}</Text>}
              {!!updating && !local && (
                <Text style={s.note}>
                  {record.status === "uploading"
                    ? "请在原设备继续上传。"
                    : "可先离开，处理完成后在回顾中查看。"}
                </Text>
              )}
              {record.stale && (
                <Text style={s.note}>原话或归属已修改，当前总结可能过时。</Text>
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
                onPress={() => {
                  if (busy) return;
                  void act(async () => {
                    if (local.state === "recovered" && !(audio.duration > 0))
                      throw new RequestError(400, "录音未完整保存，无法上传。");
                    await send(
                      userId,
                      id,
                      local.state === "recovered"
                        ? Math.round(audio.duration * 1000)
                        : undefined,
                    );
                    changed();
                  });
                }}
              />
            ) : (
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
              {tabs.map((item) => (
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
              {lines.some((l) => !l.memberId) && (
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
              {record.summary ? (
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
                      ? "可以先查看原文，补全发言人的名字。"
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
                active={!filter}
                label="全部"
                onPress={() => setFilter("")}
              />
              {[
                ...new Map(
                  lines.map((l) => [l.memberId || l.speaker, person(l)]),
                ).entries(),
              ].map(([key, label]) => (
                <Tag
                  key={key}
                  label={label}
                  active={key === filter}
                  onPress={() => setFilter(key)}
                />
              ))}
            </ScrollView>
          )}
          {tab === "发言人" && (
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
        title="这次围炉"
        right={<IconButton icon={Trash2} label="删除对话" onPress={discard} />}
      />
      <View style={{ paddingHorizontal: 22, paddingBottom: 17, gap: 9 }}>
        <Text
          numberOfLines={2}
          style={[s.heading, { fontSize: 22, lineHeight: 31 }]}
        >
          {record?.title}
        </Text>
        {!!record && <Text style={s.note}>{when(record.startedAt)}</Text>}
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
        data={
          tab === "逐字稿"
            ? lines.filter(
                (l) => !filter || (l.memberId || l.speaker) === filter,
              )
            : []
        }
        contentContainerStyle={s.page}
        keyExtractor={(l) => l.id}
        ListHeaderComponent={header}
        renderItem={({ item: l }) => (
          <View
            style={[
              s.card,
              activeId === l.id && {
                borderColor: c.warm,
                backgroundColor: c.light,
              },
            ]}
          >
            <View style={s.row}>
              <Avatar member={member(l)} label={l.speaker} size={29} />
              <Text style={[s.body, s.bold, s.grow]}>{person(l)}</Text>
              <QuietLink
                label={clock(l.startMs / 1000)}
                onPress={() => playLine(l)}
              />
              <IconButton
                label="纠正这句"
                icon={Pencil}
                onPress={() => edit(l, "line")}
              />
            </View>
            <Pressable onPress={() => playLine(l)}>
              <Text style={s.body}>{l.text}</Text>
            </Pressable>
          </View>
        )}
      />
      <Modal
        transparent
        visible={!!editor}
        animationType="slide"
        onRequestClose={() => setEditor(null)}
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
      </Modal>
    </View>
  );
}
function Chevron() {
  return <Text style={{ fontSize: 22, color: c.green }}>›</Text>;
}

import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
  useWindowDimensions,
} from "react-native";
import {
  RecordingPresets,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioRecorder,
  type AudioRecorder,
} from "expo-audio";
import { useKeepAwake } from "expo-keep-awake";
import { randomUUID } from "expo-crypto";
import {
  Bell,
  BellOff,
  Check,
  ArrowRight,
  HardDrive,
  MicOff,
  Pause,
  Pencil,
  Play,
  UsersRound,
  Wind,
  LockKeyhole,
  Mic,
  Plus,
  Square,
  Timer,
} from "lucide-react-native";
import Svg, {
  Circle,
  Path,
  Defs,
  LinearGradient,
  Stop,
} from "react-native-svg";
import { Avatar, Button, Scene, QuietLink, Top, c, s } from "./ui";
import {
  clock,
  destinations,
  remaining,
  type Draft,
  type Local,
  type Member,
  type Services,
} from "./model";
import { showDialog, dismissDialog, useScreenDialog } from "./Dialog";
import { api, assertOwner } from "./api";
import { recorder, type CaptureStatus } from "../modules/hearth-recorder";
import { SpaceSwitch, type Spaces } from "./Space";
import { audience, matchingSpace, type Space, snapshot } from "./sharing";
import { journal, persist, recordingError } from "./outbox";
import { useReminder } from "./useReminder";
import { countdownNotice, meterPath } from "./recordingView";
import { RECORDING_LIMIT_MS } from "./reminder";

export function Setup({
  spaces,
  manageSpace,
  members,
  services,
  back,
  begin,
  family,
  initial,
}: {
  spaces: Spaces;
  manageSpace: (title: string, memberIds: string[]) => void;
  initial?: Pick<Draft, "memberIds" | "title">;
  members: Member[];
  services: Services | null;
  back: () => void;
  begin: (draft: Draft, auto: boolean) => boolean;
  family: (topic: string, selected: string[]) => void;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 735 || fontScale > 1.2;
  const input = useRef<TextInput>(null);
  const [selected, setSelected] = useState<string[]>(initial?.memberIds ?? []);
  const [topic, setTopic] = useState(initial?.title ?? "");
  const openFamily = () => {
    if (!locked.current) family(topic, selected);
  };
  const space = spaces.active;
  const [approvedVersion, approve] = useState<string>();

  const visibleTo = snapshot(space);
  const version = JSON.stringify([services?.version, visibleTo, selected]);
  const consent = approvedVersion === version;
  const alive = useRef(true);
  const locked = useRef(false);
  const prompt = useScreenDialog();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const [busy, setBusy] = useState(false);
  const toggle = (id: string) =>
    setSelected((old) =>
      old.includes(id) ? old.filter((x) => x !== id) : [...old, id],
    );
  const start = async () => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    if (space) {
      const current = await api<Space[]>("/api/spaces").catch(() => null);
      if (!alive.current) return;
      const checked = matchingSpace(current, space.id);
      if (
        !checked ||
        checked.name !== space.name ||
        checked.partnerName !== space.partnerName
      ) {
        approve(undefined);
        spaces.select(null);
        setBusy(false);
        locked.current = false;
        prompt(
          "先确认可见范围",
          "共同空间已变更或暂时无法验证。这次已切回仅自己可见，请重新确认。",
        );
        return;
      }
    }
    const allowed =
      consent &&
      (await requestRecordingPermissionsAsync()
        .then((r) => r.granted)
        .catch(() => false));
    if (!alive.current) return;
    const started = begin(
      {
        ...visibleTo,
        title: topic.trim() || "围炉时光",
        memberIds: selected.filter((id) => members.some((m) => m.id === id)),
        settingsVersion: services?.version ?? null,
      },
      allowed,
    );
    if (!started) {
      locked.current = false;
      setBusy(false);
    }
  };
  return (
    <View style={s.grow}>
      <Top title="准备围炉" onBack={back} />
      <ScrollView
        contentContainerStyle={[
          s.page,
          {
            flexGrow: 1,
            paddingTop: compact ? 4 : 8,
            paddingBottom: 18,
            gap: 0,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[s.between, { gap: 4, minHeight: 40 }]}>
          <Text
            accessibilityRole="header"
            style={[
              s.title,
              {
                fontSize: compact ? 24 : 26,
                lineHeight: 38,
                letterSpacing: 0.5,
                flexShrink: 1,
              },
            ]}
          >
            今天，想聊些什么？
          </Text>
          {width >= 370 && fontScale <= 1.05 && (
            <Scene kind="flower" height={48} width={84} />
          )}
        </View>
        <View style={[s.row, { borderBottomWidth: 1, borderColor: c.track }]}>
          <TextInput
            ref={input}
            editable={!busy}
            maxLength={64}
            value={topic}
            onChangeText={setTopic}
            accessibilityLabel="话题，可留空"
            placeholder="写下话题，或留到开口时再说"
            placeholderTextColor={c.placeholder}
            style={[s.input, s.grow, { borderBottomWidth: 0, minHeight: 48 }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="编辑话题"
            disabled={busy}
            onPress={() => input.current?.focus()}
            style={[s.center, { width: 44, height: 44, marginRight: -10 }]}
          >
            <Pencil size={17} color={c.primary} strokeWidth={1.7} />
          </Pressable>
        </View>
        <View
          style={[
            s.between,
            { marginTop: compact ? 10 : 16, marginBottom: 8, flexWrap: "wrap" },
          ]}
        >
          <Text
            accessibilityRole="header"
            style={[s.heading, { fontSize: 19 }]}
          >
            在场的家人
          </Text>
          <QuietLink label="管理成员" onPress={openFamily} />
        </View>
        <View style={{ flexDirection: "row", gap: 12, flexWrap: "wrap" }}>
          {members.map((m) => {
            const yes = selected.includes(m.id);
            return (
              <Pressable
                disabled={busy}
                key={m.id}
                onPress={() => toggle(m.id)}
                accessibilityRole="checkbox"
                accessibilityLabel={m.name}
                accessibilityState={{ checked: yes, disabled: busy }}
                style={({ pressed }) => [
                  s.row,
                  {
                    maxWidth: "100%",
                    minHeight: 46,
                    gap: 9,
                    opacity: pressed ? 0.6 : 1,
                    borderRadius: 24,
                    borderWidth: 1,
                    borderColor: yes ? c.track : c.line,
                    backgroundColor: yes ? c.paper : c.white,
                    paddingVertical: 5,
                    paddingLeft: 6,
                    paddingRight: 13,
                  },
                ]}
              >
                <Avatar member={m} />
                <Text
                  style={[
                    s.body,
                    { flexShrink: 1, fontWeight: yes ? "600" : "400" },
                  ]}
                >
                  {m.name}
                </Text>
                {yes && <Check size={17} color={c.primary} strokeWidth={2.3} />}
              </Pressable>
            );
          })}
          {!members.length && (
            <Button onPress={openFamily} icon={Plus} label="添加家人" quiet />
          )}
        </View>
        <Text style={[s.note, { marginTop: 8 }]}>
          也可以稍后回听，再标记是谁说的。
        </Text>
        <View style={{ marginVertical: compact ? 11 : 17 }}>
          <SpaceSwitch
            spaces={spaces}
            disabled={busy}
            manage={() => manageSpace(topic, selected)}
          />
        </View>
        <View
          style={{
            borderTopWidth: 1,
            borderColor: c.line,
            paddingTop: compact ? 12 : 17,
            gap: 8,
          }}
        >
          <View style={s.row}>
            <LockKeyhole size={18} color={c.primary} strokeWidth={1.7} />
            <Text
              accessibilityRole="header"
              style={[s.heading, s.grow, { fontSize: 18, lineHeight: 26 }]}
            >
              录音前，先征得每个人同意
            </Text>
          </View>
          <Text style={[styles.copy, { color: c.ink }]}>
            {audience(visibleTo)}
          </Text>
          <Text style={styles.copy}>{destinations(services)}</Text>
          <Text style={styles.copy}>
            可在录音页开关每 10 分钟的提示音。外放时，提示音可能被录入。
          </Text>
          <Pressable
            disabled={busy}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent, disabled: busy }}
            onPress={() => approve(consent ? undefined : version)}
            style={[
              s.row,
              {
                paddingVertical: 7,
                minHeight: 48,
                alignItems: "flex-start",
                gap: 12,
              },
            ]}
          >
            <View
              style={[
                s.center,
                {
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  borderColor: c.primary,
                  borderWidth: 1.5,
                  backgroundColor: consent ? c.primary : c.white,
                  marginTop: 1,
                },
              ]}
            >
              {consent && <Check color={c.white} size={16} strokeWidth={2.5} />}
            </View>
            <Text style={[s.body, s.grow, { fontWeight: "500" }]}>
              大家已同意上述处理方式，静心提醒音结束后自动开始录音。
            </Text>
          </Pressable>
        </View>
        <View
          style={{ marginTop: "auto", paddingTop: compact ? 12 : 20, gap: 10 }}
        >
          <Button
            onPress={start}
            loading={busy}
            icon={Timer}
            label="开始 10 分钟思考"
          />
          <Text style={[s.note, { textAlign: "center" }]}>
            {consent
              ? "请保持应用在前台，思考时不录音。"
              : "未勾选时只提醒，等大家同意后再录音。"}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  copy: { color: c.soft, fontSize: 14, lineHeight: 22 },
  centered: { textAlign: "center" },
});

function LakeTimer({ size, remaining }: { size: number; remaining: number }) {
  const theta = Math.PI * ((2 * remaining) / 600 - 0.5);
  const picture = Math.round((size * 233) / 270);
  const circumference = 2 * Math.PI * 127;
  return (
    <View style={[s.center, { width: size, height: size }]}>
      <View
        style={{
          width: picture,
          height: picture,
          borderRadius: picture / 2,
          overflow: "hidden",
          backgroundColor: c.sky,
        }}
      >
        <Scene kind="ritual" height={picture} />
      </View>
      <Svg
        width={size}
        height={size}
        style={{ position: "absolute" }}
        viewBox="0 0 270 270"
      >
        <Circle
          cx="135"
          cy="135"
          r="127"
          fill="none"
          stroke={c.line}
          strokeWidth="3"
        />
        {remaining > 0 && (
          <>
            <Circle
              cx="135"
              cy="135"
              r="127"
              fill="none"
              stroke={c.primary}
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray={[
                (circumference * remaining) / 600,
                circumference,
              ]}
              rotation="-90"
              origin="135,135"
            />
            <Circle
              cx={135 + 127 * Math.cos(theta)}
              cy={135 + 127 * Math.sin(theta)}
              r="7.5"
              fill={c.apricot}
              stroke={c.paper}
              strokeWidth="3"
            />
          </>
        )}
      </Svg>
    </View>
  );
}

const samples = 75;
function Waveform({
  levels,
  muted,
  height,
}: {
  levels: number[];
  muted: boolean;
  height: number;
}) {
  const path = meterPath(levels);
  return (
    <View style={{ height, width: "100%", maxWidth: 400 }}>
      <Svg width="100%" height={height} viewBox="0 0 338 106">
        <Defs>
          <LinearGradient id="signal" x1="0%" x2="100%" y1="0%" y2="0%">
            <Stop offset="0%" stopColor={c.primary} stopOpacity={0.3} />
            <Stop offset="40%" stopColor={c.primary} />
            <Stop offset="68%" stopColor={c.primary} />
            <Stop offset="100%" stopColor={c.blue} stopOpacity={0.7} />
          </LinearGradient>
        </Defs>
        <Path
          d={path}
          stroke={muted ? c.track : "url(#signal)"}
          strokeLinecap="round"
          strokeWidth="2.8"
          fill="none"
        />
      </Svg>
    </View>
  );
}
const options = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  sampleRate: 16000,
  bitRate: 64000,
  isMeteringEnabled: true,
};
type Phase =
  | "waiting"
  | "ringing"
  | "ready"
  | "starting"
  | "recording"
  | "paused"
  | "saving";
type Props = {
  userId: string;
  draft: Draft;
  auto: boolean;
  notice: string;
  back: () => void;
  onSaved: (record: Local) => void;
};
export function Ritual(props: Props) {
  return recorder.available ? (
    <RitualBody {...props} />
  ) : (
    <LegacyRitual {...props} />
  );
}
// Only create the Expo recorder on platforms without native PCM capture.
function LegacyRitual(props: Props) {
  const legacy = useAudioRecorder(options);
  return <RitualBody {...props} legacy={legacy} />;
}
function RitualBody({
  userId,
  draft,
  auto,
  notice,
  back,
  onSaved,
  legacy,
}: Props & { legacy?: AudioRecorder }) {
  useKeepAwake();
  const until = useRef(Date.now() + 600000);
  const [left, setLeft] = useState(600);
  const [stage, setStage] = useState<Phase>("waiting");
  const prompt = useScreenDialog();
  const phase = useRef<Phase>("waiting");
  const reminder = useReminder(userId);
  const [duration, setDuration] = useState(0);
  const [saved, setSaved] = useState(0);
  const lastMs = useRef(0);
  const synced = useRef(0);
  const revision = useRef(0);
  const foreground = useRef(0);
  const toggling = useRef(false);
  const [switching, setSwitching] = useState(false);
  const [retrySave, setRetrySave] = useState(false);
  const stoppedWithError = useRef(false);
  const polling = useRef(false);
  function change(next: Phase) {
    revision.current++;
    if (next === "recording" && item.current && phase.current !== "recording") {
      reminder.start(item.current.id, () => lastMs.current);
    } else if (phase.current === "recording" && next !== "recording")
      reminder.stop();
    phase.current = next;
    setStage(next);
  }
  const [warning, setWarning] = useState(() => countdownNotice(auto));
  const canAuto = useRef(auto);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const item = useRef<Local | null>(null);
  const bell = useAudioPlayer(require("../assets/chime.wav"));
  useEffect(() => {
    if (!legacy) return;
    const sub = legacy.addListener("recordingStatusUpdate", (event) => {
      if (event.hasError) void finish(true, "录音器已中断。");
    });
    return () => sub.remove();
  }, [legacy]);
  const [levels, setLevels] = useState<number[]>(Array(samples).fill(0));
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 735 || fontScale > 1.2;
  const tight = height / fontScale < 565;
  const size = Math.max(
    68,
    Math.min(
      270,
      width - 84,
      height * (tight ? 0.125 : compact ? 0.235 : 0.32),
    ),
  );

  function updateTime(ms: number, savedMs = 0) {
    lastMs.current = ms;
    synced.current = savedMs;
    setDuration(ms);
    setSaved(savedMs);
  }
  function apply(state: CaptureStatus) {
    if (
      !mounted.current ||
      state.id !== item.current?.id ||
      phase.current === "saving"
    )
      return;
    updateTime(state.durationMs, state.savedMs);
    if (
      state.state === "interrupted" ||
      state.state === "limit" ||
      state.durationMs >= RECORDING_LIMIT_MS
    ) {
      void finish(state.state === "interrupted", state.warning || "");
      return;
    }
    if (state.state === "paused") {
      change("paused");
      setWarning(state.warning || "录音已暂停，请确认后继续。");
      return;
    }
    if (AppState.currentState !== "active") return;
    if (phase.current !== "recording") change("recording");
    setWarning(
      state.warning ||
        (!legacy && state.durationMs - state.savedMs > 3000
          ? "本机写入有延迟，正在检查存储。"
          : ""),
    );
    if (reminder.sample(state.durationMs) && !legacy)
      void recorder.noteReminder(userId, state.id).catch(() => {});
    setLevels((old) => [
      ...old.slice(1),
      Math.min(1, Math.max(0, (state.metering + 60) / 54)),
    ]);
  }
  function legacyStatus(id: string): CaptureStatus {
    const info = legacy!.getStatus();
    return {
      id,
      state: info.isRecording ? "recording" : "paused",
      durationMs: info.durationMillis,
      savedMs: 0,
      metering: info.metering ?? -60,
      warning: null,
    };
  }
  async function record(automatic = false) {
    if (!["ready", "ringing"].includes(phase.current)) return;
    change("starting");
    try {
      const permission = await (automatic
        ? getRecordingPermissionsAsync()
        : requestRecordingPermissionsAsync());
      if (!mounted.current) return;
      if (!permission.granted) {
        setWarning("尚未取得麦克风权限，没有开始录音。");
        if (!permission.canAskAgain)
          prompt("需要麦克风权限", "可在系统设置中允许围炉录音。", [
            { text: "稍后" },
            { text: "去设置", onPress: () => void Linking.openSettings() },
          ]);
        change("ready");
        return;
      }
      const epoch = foreground.current;
      if (legacy) {
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
          shouldPlayInBackground: false,
        });
        if (!mounted.current) return;
        if (!legacy.getStatus().canRecord) {
          try {
            await legacy.prepareToRecordAsync();
          } catch {
            await legacy.prepareToRecordAsync({
              ...options,
              sampleRate: 48000,
            });
          }
        }
        if (!legacy.uri) throw Error();
      }
      const identity = {
        ...draft,
        id: randomUUID(),
        startedAt: new Date().toISOString(),
      };
      const entry: Local = {
        ...identity,
        uri: legacy?.uri ?? "",
        state: "recording",
        durationMs: 0,
      };
      if (legacy) await journal(userId, entry);
      if (!mounted.current) return;
      if (
        AppState.currentState !== "active" ||
        foreground.current !== epoch ||
        (automatic && !canAuto.current)
      ) {
        setWarning("准备时离开了应用，请重新确认。");
        change("ready");
        return;
      }
      assertOwner(userId);
      let state: CaptureStatus;
      if (legacy) {
        legacy.record();
        state = legacyStatus(entry.id);
      } else {
        state = await recorder.start(userId, identity);
        if (!mounted.current) {
          await recorder.stop(userId, entry.id, true).catch(() => {});
          return;
        }
      }
      item.current = entry;
      if (foreground.current !== epoch || AppState.currentState !== "active") {
        change("paused");
        await pauseForBackground(entry.id);
        return;
      }
      apply(state);
    } catch (e) {
      if (!mounted.current) return;
      setWarning(
        recordingError(e, "无法启动录音。请检查麦克风权限和剩余空间后再试。"),
      );
      change("ready");
    }
  }
  async function finish(interrupted = false, reason = "") {
    const entry = item.current;
    if (!entry || !["recording", "paused", "starting"].includes(phase.current))
      return;
    dismissDialog();
    change("saving");
    try {
      let stored: Local;
      if (!legacy) {
        try {
          stored = await recorder.stop(
            userId,
            entry.id,
            interrupted || stoppedWithError.current,
          );
        } catch (e) {
          const existing = await recorder
            .get(userId, entry.id)
            .catch(() => null);
          if (!existing) {
            const active = await recorder
              .status(userId, entry.id)
              .catch(() => undefined);
            if (active === null && mounted.current) {
              item.current = null;
              showDialog(
                "录音已停止",
                recordingError(e, "暂时无法核验录音，请稍后在首页重新检查。"),
              );
              back();
              return;
            }
            throw e;
          }
          stored = existing;
        }
      } else {
        let ms = lastMs.current;
        try {
          ms = Math.max(ms, legacy.getStatus().durationMillis);
          await legacy.stop();
        } catch {
          interrupted = true;
        }
        stored = await persist(
          userId,
          { ...entry, durationMs: Math.max(1, ms) },
          interrupted,
        );
      }
      if (!mounted.current) return;
      item.current = null;
      if (!stored) {
        showDialog(
          "录音已停止",
          "没有找到可保存的完整声音，请回到首页重新检查。",
        );
        back();
        return;
      }
      if (stored.state === "recovered" || reason)
        showDialog(
          stored.state === "recovered" ? "录音中断" : "录音已结束",
          (reason || "已保留本机录音。") +
            (stored.state === "recovered" ? "请回听并确认后再上传。" : ""),
        );
      onSaved(stored);
    } catch (e) {
      if (!mounted.current) return;
      stoppedWithError.current = true;
      setRetrySave(true);
      change("paused");
      setWarning(
        recordingError(e, "暂时无法完成保存。请检查可用空间并重试。") +
          " 已确认保存至 " +
          clock(synced.current / 1000) +
          "。",
      );
    }
  }
  async function pauseForBackground(id: string) {
    try {
      if (legacy) {
        if (legacy.getStatus().isRecording) legacy.pause();
      } else {
        const state = await recorder.pause(userId, id);
        if (mounted.current && phase.current === "paused" && !toggling.current)
          apply(state);
      }
    } catch {
      if (mounted.current && phase.current === "paused" && !toggling.current)
        void finish(true, "无法确认录音状态，已停止采集。");
    }
  }
  async function toggle() {
    const entry = item.current;
    if (
      !entry ||
      toggling.current ||
      AppState.currentState !== "active" ||
      !["recording", "paused"].includes(phase.current)
    )
      return;
    const resume = phase.current === "paused";
    const seq = ++revision.current;
    const epoch = foreground.current;
    toggling.current = true;
    setSwitching(true);
    try {
      let state: CaptureStatus;
      if (legacy) {
        if (resume) legacy.record();
        else legacy.pause();
        state = legacyStatus(entry.id);
      } else
        state = await (resume
          ? recorder.resume(userId, entry.id)
          : recorder.pause(userId, entry.id));
      if (!mounted.current) return;
      if (epoch !== foreground.current || AppState.currentState !== "active") {
        if (state.state === "recording") await pauseForBackground(entry.id);
        else if (state.state === "interrupted" || state.state === "limit")
          apply(state);
        else updateTime(state.durationMs, state.savedMs);
        return;
      }
      if (seq === revision.current) {
        apply(state);
        if (!resume && state.state === "paused" && !state.warning)
          setWarning("");
      }
    } catch (e) {
      if (mounted.current && seq === revision.current)
        void finish(true, recordingError(e, "无法继续录音。"));
    } finally {
      toggling.current = false;
      if (mounted.current) setSwitching(false);
    }
  }
  async function poll() {
    const entry = item.current;
    if (
      !entry ||
      polling.current ||
      toggling.current ||
      phase.current !== "recording"
    )
      return;
    const seq = revision.current;
    polling.current = true;
    try {
      const state = legacy
        ? legacyStatus(entry.id)
        : await recorder.status(userId, entry.id);
      if (seq !== revision.current || !mounted.current) return;
      if (!state) void finish(true, "录音意外中断。");
      else apply(state);
    } catch (e) {
      if (seq === revision.current && mounted.current)
        void finish(true, recordingError(e, "录音状态异常。"));
    } finally {
      polling.current = false;
    }
  }
  const leave = () => {
    if (toggling.current) return;
    if (retrySave) {
      void finish(true);
      return;
    }
    if (["recording", "paused"].includes(phase.current)) {
      prompt(
        "结束这次对话？",
        "原声先保存在本机，随后上传处理。" + audience(draft),
        [
          {
            text: phase.current === "paused" ? "保持暂停" : "继续录音",
            style: "cancel",
          },
          { text: "结束并保存", onPress: () => void finish() },
        ],
      );
    } else if (phase.current === "waiting") {
      prompt("取消思考计时？", "取消后不会提醒或录音。", [
        { text: "继续思考", style: "cancel" },
        {
          text: "取消计时",
          onPress: () => {
            if (phase.current === "waiting") back();
          },
        },
      ]);
    } else if (phase.current === "ready") back();
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const ring = () => {
    if (phase.current !== "waiting") return;
    setWarning("");
    // Never auto-record while a decision to cancel the countdown was pending.
    if (dismissDialog()) canAuto.current = false;
    change("ringing");
    setLeft(0);
    const foreground = AppState.currentState === "active";
    if (foreground) {
      Vibration.vibrate([0, 170, 110, 170]);
      try {
        bell.play();
      } catch {
        canAuto.current = false;
      }
    }
    timer.current = setTimeout(() => {
      if (!mounted.current) return;
      bell.pause();
      if (canAuto.current && foreground && AppState.currentState === "active")
        void record(true);
      else change("ready");
    }, 1950);
  };
  useEffect(() => {
    mounted.current = true;
    const interval = setInterval(() => {
      if (phase.current !== "waiting") return;
      const next = remaining(until.current, Date.now());
      setLeft(next);
      if (next === 0) ring();
    }, 200);
    const navigation = BackHandler.addEventListener("hardwareBackPress", () => {
      leaveRef.current();
      return true;
    });
    const monitor = setInterval(() => void poll(), 150);
    const listener = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void poll();
        return;
      }
      foreground.current++;
      canAuto.current = false;
      if (phase.current === "recording" && item.current) {
        change("paused");
        setWarning("已离开前台，录音暂停。请确认后继续。");
        void pauseForBackground(item.current.id);
      } else if (phase.current === "waiting")
        setWarning("离开过前台，计时结束后请手动确认。");
    });
    return () => {
      mounted.current = false;
      revision.current++;
      clearInterval(monitor);
      clearInterval(interval);
      clearTimeout(timer.current);
      listener.remove();
      navigation.remove();
      Vibration.cancel();
      if (!legacy && item.current && phase.current !== "saving")
        void recorder.stop(userId, item.current.id, true).catch(() => {});
    };
  }, []);
  const capture = ["recording", "paused", "saving"].includes(stage);
  const waiting = stage === "waiting";
  const paused = stage === "paused";
  const saving = stage === "saving";
  const muted = paused || saving;
  const ready = stage === "ready";
  const label = paused
    ? "已暂停"
    : saving
      ? "正在保存"
      : reminder.minutes
        ? "已聊 " + reminder.minutes + " 分钟"
        : "正在录音";
  const SpaceIcon = draft.spaceId ? UsersRound : LockKeyhole;
  const bellDisabled = saving || reminder.sound === null;
  const stackActions = (width - 48) / fontScale < 193;
  const showActionIcons = stackActions || (width - 48) / fontScale >= 265;
  return (
    <ScrollView
      key={capture ? "record" : "ritual"}
      contentContainerStyle={[
        s.page,
        {
          flexGrow: 1,
          paddingTop: compact ? 12 : 20,
          paddingBottom: compact ? 14 : capture ? 34 : 16,
          alignItems: "center",
          gap: 0,
        },
      ]}
    >
      <View style={[s.row, s.center, { gap: 8 }]}>
        {capture ? (
          <Mic size={19} color={c.primary} strokeWidth={1.7} />
        ) : (
          <Wind size={19} color={c.primary} strokeWidth={1.7} />
        )}
        <Text
          style={[
            s.label,
            { fontSize: 14, lineHeight: 24, letterSpacing: 0.8 },
          ]}
        >
          {capture ? "围炉交谈" : "静心时刻"}
        </Text>
      </View>
      <Text
        accessibilityRole="header"
        style={[
          s.title,
          styles.centered,
          {
            fontSize: compact ? 23 : 27,
            lineHeight: compact ? 32 : 39,
            letterSpacing: 0.8,
            marginTop: compact ? 8 : 17,
          },
        ]}
        numberOfLines={2}
      >
        {draft.title}
      </Text>
      <View style={[s.row, s.center, { gap: 7, marginTop: 7 }]}>
        <SpaceIcon size={15} color={c.soft} strokeWidth={1.7} />
        <Text style={[s.note, styles.centered, { flexShrink: 1 }]}>
          {draft.spaceId
            ? [
                draft.spaceName || "共同空间",
                draft.partnerName
                  ? "与" + draft.partnerName + "共享"
                  : "日后加入的人可见",
              ].join(" · ")
            : "个人空间 · 仅自己可见"}
        </Text>
      </View>
      {capture ? (
        <>
          <View
            style={[
              s.row,
              {
                gap: 11,
                marginTop: tight
                  ? 12
                  : compact
                    ? 25
                    : Math.min(73, height * 0.08),
              },
            ]}
          >
            <View
              style={[
                s.center,
                {
                  width: 17,
                  height: 17,
                  borderRadius: 9,
                  backgroundColor: muted ? c.sky : c.cream,
                },
              ]}
            >
              <View
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: 5,
                  backgroundColor: muted ? c.blue : c.warm,
                }}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              style={[
                s.body,
                { color: muted ? c.blue : c.warm, fontWeight: "500" },
              ]}
            >
              {label}
            </Text>
          </View>
          <Text
            accessibilityRole="timer"
            style={[
              s.numLight,
              styles.centered,
              {
                fontSize: Math.min(77, width * (tight ? 0.16 : 0.198)),
                color: c.ink,
                marginTop: compact ? 5 : 12,
                width: "100%",
                letterSpacing: -1.6,
              },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.25}
          >
            {clock(duration / 1000)}
          </Text>
          {!legacy && (
            <View style={[s.row, { gap: 6, marginTop: 4 }]}>
              <HardDrive size={16} color={c.primary} strokeWidth={1.7} />
              <Text style={[s.note, s.num, { flexShrink: 1 }]}>
                本机已保存至 {clock(saved / 1000)}
              </Text>
            </View>
          )}
          <View
            style={[
              s.center,
              {
                width: "100%",
                marginTop: tight ? 11 : compact ? 22 : 40,
                marginBottom: tight ? 5 : compact ? 18 : 42,
              },
            ]}
          >
            <Waveform
              levels={levels}
              muted={muted}
              height={tight ? 58 : compact ? 76 : 106}
            />
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="录音每 10 分钟提示音"
            accessibilityState={{
              checked: !!reminder.sound,
              disabled: bellDisabled,
            }}
            disabled={bellDisabled}
            onPress={reminder.toggle}
            style={({ pressed }) => [
              s.row,
              {
                gap: 8,
                minHeight: 48,
                opacity: pressed || bellDisabled ? 0.6 : 1,
              },
            ]}
          >
            {reminder.sound ? (
              <Bell size={18} color={c.primary} strokeWidth={1.7} />
            ) : (
              <BellOff size={18} color={c.soft} strokeWidth={1.7} />
            )}
            <Text style={[s.body, { fontSize: 14, flexShrink: 1 }]}>
              每 10 分钟提示音
            </Text>
            <View
              style={{
                width: 40,
                height: 24,
                borderRadius: 12,
                marginLeft: 5,
                padding: 3,
                alignItems: reminder.sound ? "flex-end" : "flex-start",
                backgroundColor: reminder.sound ? c.primary : c.soft,
              }}
            >
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: c.white,
                }}
              />
            </View>
          </Pressable>
        </>
      ) : (
        <>
          <View
            style={{
              marginTop: tight ? 12 : compact || ready ? 16 : 28,
              marginBottom: tight ? 4 : compact ? 7 : 14,
            }}
          >
            <LakeTimer
              size={ready ? Math.min(180, size) : size}
              remaining={waiting ? left : 0}
            />
          </View>
          {waiting ? (
            <Text
              accessibilityRole="timer"
              style={[
                s.numLight,
                {
                  fontSize: tight ? 38 : compact ? 48 : 60,
                  color: c.ink,
                  letterSpacing: -1.6,
                },
              ]}
              maxFontSizeMultiplier={1.25}
            >
              {clock(left)}
            </Text>
          ) : (
            <Text
              accessibilityLiveRegion="polite"
              style={[s.title, styles.centered, { fontSize: 26 }]}
            >
              {ready
                ? "可以开聊了"
                : stage === "starting"
                  ? "准备录音"
                  : "时间到了"}
            </Text>
          )}
          <View style={[s.row, { marginTop: 5, gap: 6 }]}>
            <MicOff size={15} color={c.soft} strokeWidth={1.7} />
            <Text style={[s.note, { flexShrink: 1 }]}>
              {waiting
                ? "静心时不会录音"
                : stage === "starting"
                  ? "正在准备麦克风"
                  : stage === "ringing" && canAuto.current
                    ? "提醒音结束后自动开始录音"
                    : "当前未录音"}
            </Text>
          </View>
        </>
      )}
      <View
        style={{
          marginTop: "auto",
          paddingTop: compact ? 12 : 20,
          width: "100%",
          gap: 8,
        }}
      >
        {waiting && (
          <Text
            style={[
              s.heading,
              styles.centered,
              {
                fontSize: tight ? 16 : 18,
                lineHeight: tight ? 23 : 28,
                letterSpacing: 0.6,
              },
            ]}
          >
            今天，最想让对方听见哪句话？
          </Text>
        )}
        {!!warning && (
          <Text
            accessibilityLiveRegion="polite"
            style={[
              s.note,
              styles.centered,
              (!waiting || canAuto.current !== auto) && { color: c.warm },
            ]}
          >
            {warning}
          </Text>
        )}
        {capture ? (
          <>
            <Text
              style={[
                s.note,
                styles.centered,
                { marginBottom: compact ? 4 : 11 },
              ]}
            >
              {paused
                ? "暂停期间不会采集声音。"
                : saving
                  ? "正在保存原声，请保持应用在前台。"
                  : "请保持应用在前台，结束后先保存原声。"}
            </Text>
            <View style={stackActions ? { gap: 10 } : [s.row, { gap: 13 }]}>
              <Button
                style={stackActions ? undefined : s.grow}
                quiet
                label={paused ? "继续" : "暂停"}
                disabled={saving || switching || retrySave}
                icon={showActionIcons ? (paused ? Play : Pause) : undefined}
                onPress={toggle}
              />
              <Button
                style={stackActions ? undefined : { flex: 1.18 }}
                loading={saving}
                label={retrySave ? "重试保存" : "结束保存"}
                disabled={switching || (duration < 1000 && !paused)}
                icon={showActionIcons ? Square : undefined}
                onPress={() => leave()}
              />
            </View>
          </>
        ) : waiting ? (
          <>
            <Button
              label="已想好，提前开聊"
              style={{ marginTop: compact ? 3 : 13 }}
              icon={ArrowRight}
              iconEnd
              onPress={() => {
                canAuto.current = false;
                setWarning("");
                change("ready");
              }}
            />
            <View style={[s.center, { minHeight: 44 }]}>
              <QuietLink label="取消本次计时" onPress={leave} />
            </View>
          </>
        ) : ready ? (
          <>
            <Text style={[styles.copy, { color: c.ink, marginBottom: 8 }]}>
              {notice}
            </Text>
            <Button
              label="大家已同意，开始录音"
              icon={Mic}
              onPress={() => void record()}
            />
            <View style={[s.center, { minHeight: 44 }]}>
              <QuietLink label="先不录了" onPress={back} />
            </View>
          </>
        ) : (
          <Text style={[s.note, styles.centered]}>请保持应用在前台</Text>
        )}
      </View>
    </ScrollView>
  );
}

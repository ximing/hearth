import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  Linking,
  Pressable,
  ScrollView,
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
  ChevronRight,
  CircleCheck,
  CirclePause,
  CirclePlay,
  LockKeyhole,
  Mic,
  Plus,
  Square,
  Timer,
} from "lucide-react-native";
import Svg, { Circle } from "react-native-svg";
import { Avatar, Breath, Button, Fire, QuietLink, Top, c, s } from "./ui";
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
  begin: (draft: Draft, auto: boolean) => void;
  family: (topic: string, selected: string[]) => void;
}) {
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
    begin(
      {
        ...visibleTo,
        title: topic.trim() || "围炉时光",
        memberIds: selected.filter((id) => members.some((m) => m.id === id)),
        settingsVersion: services?.version ?? null,
      },
      allowed,
    );
  };
  return (
    <View style={s.grow}>
      <Top title="准备围炉" onBack={back} />
      <ScrollView
        contentContainerStyle={[s.page, { paddingTop: 14 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={s.title}>今天，想聊些什么？</Text>
        <TextInput
          editable={!busy}
          maxLength={64}
          value={topic}
          onChangeText={setTopic}
          placeholder="写下话题，或留到开口时再说"
          placeholderTextColor={c.soft}
          style={s.input}
        />
        <View style={[s.between, { marginTop: 5 }]}>
          <Text style={s.heading}>在场的家人</Text>
          <QuietLink label="管理成员" onPress={openFamily} />
        </View>
        <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
          {members.map((m) => {
            const yes = selected.includes(m.id);
            return (
              <Pressable
                disabled={busy}
                key={m.id}
                onPress={() => toggle(m.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: yes }}
                style={[
                  s.row,
                  {
                    backgroundColor: yes ? c.leaf : c.card,
                    borderRadius: 22,
                    borderWidth: 1,
                    borderColor: yes ? c.green : c.line,
                    padding: 6,
                    paddingRight: 14,
                  },
                ]}
              >
                <Avatar member={m} />
                <Text style={s.body}>{m.name}</Text>
                {yes && <Check size={15} color={c.green} />}
              </Pressable>
            );
          })}
          {!members.length && (
            <Button onPress={openFamily} icon={Plus} label="添加家人" quiet />
          )}
        </View>
        <Text style={s.note}>可以稍后试听发言，再关联到具体成员。</Text>
        <SpaceSwitch
          spaces={spaces}
          disabled={busy}
          manage={() => manageSpace(topic, selected)}
        />
        <View style={s.card}>
          <View style={s.row}>
            <LockKeyhole size={18} color={c.green} />
            <Text style={[s.body, s.bold]}>开始前，先征得每个人同意</Text>
          </View>
          <Text style={[s.body, s.bold, { color: space ? c.green : c.ink }]}>
            {audience(visibleTo)}
          </Text>
          <Text style={s.note}>{destinations(services)}</Text>
          <Text style={s.note}>
            录音每满 10 分钟会轻声提醒，外放可能录入原声，可在录音页关闭。
          </Text>
          <Pressable
            disabled={busy}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent }}
            onPress={() => approve(consent ? undefined : version)}
            style={[s.row, { paddingVertical: 6 }]}
          >
            {consent ? (
              <CircleCheck size={25} color={c.green} />
            ) : (
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  borderColor: c.soft,
                  borderWidth: 1.5,
                }}
              />
            )}
            <Text style={[s.body, s.grow]}>
              大家已同意上述处理方式，提醒音结束后自动开始录音。
            </Text>
          </Pressable>
        </View>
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
      </ScrollView>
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
  const [warning, setWarning] = useState(
    auto ? "提醒音结束后将自动录音。" : "时间到后，请大家确认再开始录音。",
  );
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
  const [levels, setLevels] = useState<number[]>(Array(39).fill(0));
  const size = Math.min(294, useWindowDimensions().width - 80);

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
      prompt("结束这次对话？", "已录内容会保存在本机。", [
        { text: "继续", style: "cancel" },
        { text: "结束并保存", onPress: () => void finish() },
      ]);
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
  return (
    <ScrollView
      contentContainerStyle={[
        s.page,
        {
          flexGrow: 1,
          justifyContent: "space-between",
          paddingTop: 24,
          alignItems: "center",
        },
      ]}
    >
      <View style={s.center}>
        <Text style={s.label}>
          {capture ? "围炉  /  交谈" : "围炉  /  静心"}
        </Text>
        <Text style={[s.heading, { marginTop: 10 }]} numberOfLines={2}>
          {draft.title}
        </Text>
        <Text style={s.note} numberOfLines={2}>
          {draft.spaceId
            ? "共同空间 · " + draft.spaceName
            : "个人空间 · 仅自己可见"}
        </Text>
      </View>
      {capture ? (
        <View style={[s.center, { width: "100%", gap: 16 }]}>
          <View
            style={[
              s.row,
              {
                borderRadius: 20,
                paddingHorizontal: 14,
                paddingVertical: 7,
                backgroundColor: paused ? c.faint : c.light,
              },
            ]}
          >
            <View
              style={{
                width: 9,
                height: 9,
                borderRadius: 5,
                backgroundColor: paused ? c.soft : c.warm,
              }}
            />
            <Text style={[s.body, { color: paused ? c.soft : c.warm }]}>
              {paused
                ? "已暂停"
                : stage === "saving"
                  ? "保存中"
                  : reminder.minutes
                    ? "已聊 " + reminder.minutes + " 分钟"
                    : "正在录音"}
            </Text>
          </View>
          <Text style={[s.time, { fontSize: 63, letterSpacing: 1 }]}>
            {clock(duration / 1000)}
          </Text>
          {!legacy && (
            <Text
              style={[
                s.note,
                { color: c.green, fontVariant: ["tabular-nums"] },
              ]}
            >
              本机已保存至 {clock(saved / 1000)}
            </Text>
          )}
          <View
            style={[s.row, s.center, { gap: 4, height: 78, width: "100%" }]}
          >
            {levels.map((n, i) => (
              <View
                key={i}
                style={{
                  height: 4 + 72 * n,
                  width: 3,
                  borderRadius: 2,
                  backgroundColor: paused ? c.line : c.warm,
                  opacity: 0.25 + (0.75 * i) / 39,
                }}
              />
            ))}
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="录音每 10 分钟提示音"
            accessibilityState={{ checked: !!reminder.sound }}
            disabled={stage === "saving" || reminder.sound === null}
            onPress={reminder.toggle}
            hitSlop={5}
            style={({ pressed }) => [
              s.row,
              {
                gap: 6,
                minHeight: 36,
                borderRadius: 18,
                paddingHorizontal: 14,
                backgroundColor: reminder.sound ? c.leaf : c.faint,
                opacity: pressed ? 0.68 : 1,
              },
            ]}
          >
            {reminder.sound ? (
              <Bell size={15} color={c.green} />
            ) : (
              <BellOff size={15} color={c.soft} />
            )}
            <Text
              style={[s.note, { color: reminder.sound ? c.green : c.soft }]}
            >
              每 10 分钟提示音 ·{" "}
              {reminder.sound === null ? "…" : reminder.sound ? "开" : "关"}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={[s.center, { width: size, height: size }]}>
          <Svg
            width={size}
            height={size}
            style={{ position: "absolute" }}
            viewBox="0 0 280 280"
          >
            <Circle
              cx="140"
              cy="140"
              r="129"
              fill="#F7EFDF"
              stroke={c.line}
              strokeWidth="5"
            />
            <Circle
              cx="140"
              cy="140"
              r="129"
              stroke={c.warm}
              strokeWidth="5"
              strokeLinecap="round"
              fill="none"
              strokeDasharray={[811, 811]}
              strokeDashoffset={811 * (1 - left / 600)}
              rotation="-90"
              origin="140,140"
            />
            <Circle
              cx="140"
              cy="140"
              r="118"
              stroke="#DBBD9C"
              strokeWidth="2"
              strokeDasharray={[2, 10.36]}
              fill="none"
            />
          </Svg>
          <Breath>
            <Fire width={waiting ? 48 : 65} />
          </Breath>
          <Text
            style={[
              s.time,
              {
                fontSize: waiting ? 48 : 25,
                marginVertical: 5,
                fontWeight: waiting ? "400" : "700",
              },
            ]}
          >
            {waiting
              ? clock(left)
              : stage === "starting"
                ? "准备录音"
                : "时间到了"}
          </Text>
          <Text style={s.note}>
            {waiting
              ? "思考时不会录音"
              : stage === "ringing"
                ? "准备好开聊了吗？"
                : "当前未录音"}
          </Text>
        </View>
      )}
      <View style={{ width: "100%", gap: 13 }}>
        {!!warning && (
          <Text style={[s.note, { textAlign: "center", color: c.warm }]}>
            {warning}
          </Text>
        )}
        {capture ? (
          <>
            <Text style={[s.note, { textAlign: "center" }]}>
              {paused
                ? "暂停期间不会采集声音。"
                : "请保持应用在前台，结束后先保存原声。"}
            </Text>
            <View style={s.row}>
              <Button
                style={s.grow}
                quiet
                label={paused ? "继续" : "暂停"}
                disabled={stage === "saving" || switching || retrySave}
                icon={paused ? CirclePlay : CirclePause}
                onPress={toggle}
              />
              <Button
                style={s.grow}
                loading={stage === "saving"}
                label={retrySave ? "重试保存" : "结束保存"}
                disabled={switching || (duration < 1000 && stage !== "paused")}
                icon={Square}
                onPress={() => leave()}
              />
            </View>
          </>
        ) : waiting ? (
          <>
            <Text style={[s.body, { textAlign: "center" }]}>
              想想今天最想让家人听见的一句话。
            </Text>
            <Button
              label="已想好，提前开聊"
              quiet
              icon={ChevronRight}
              onPress={() => {
                canAuto.current = false;
                setWarning("");
                change("ready");
              }}
            />
            <View style={s.center}>
              <QuietLink label="取消本次计时" onPress={leave} />
            </View>
          </>
        ) : stage === "ready" ? (
          <>
            <Text style={s.note}>{notice}</Text>
            <Button
              label="大家已同意，开始录音"
              icon={Mic}
              onPress={() => void record()}
            />
            <View style={s.center}>
              <QuietLink label="先不录了" onPress={back} />
            </View>
          </>
        ) : (
          <Text style={[s.note, { textAlign: "center" }]}>
            请保持应用在前台
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

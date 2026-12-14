import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import {
  CheckCircle2,
  CloudUpload,
  Headphones,
  LockKeyhole,
  Pause,
  Play,
  Trash2,
} from "lucide-react-native";
import { recorder } from "../modules/hearth-recorder";
import { api, assertOwner } from "./api";
import { useScreenDialog } from "./Dialog";
import { clock, savedDuration, when, type Local } from "./model";
import { recordingError, remove, type Transfer } from "./outbox";
import { audience, recoveryScope, type Space } from "./sharing";
import { Button, IconButton, QuietLink, Top, c, s } from "./ui";

export function transferLabel(row: Local, transfer?: Transfer) {
  if (row.state === "deleting") return "等待删除";
  if (row.gap) return "原声有缺口";
  switch (transfer?.stage) {
    case "checking":
      return "正在检查本机原声";
    case "export":
      return "正在导出 · " + Math.floor(transfer.fraction * 100) + "%";
    case "upload":
      return "正在同步原声";
    case "confirm":
      return "等待云端确认";
    case "error":
      return transfer.manual ? "需要检查本机原声" : "等待补传";
    default:
      return row.state === "recovered" ? "本机找回 · 待确认" : "已保存到本机";
  }
}

type Props = {
  userId: string;
  row: Local;
  transfer?: Transfer;
  submit: (duration?: number) => void;
  back: () => void;
  changed: () => void;
};
export function LocalReview({
  userId,
  row,
  transfer,
  submit,
  back,
  changed,
}: Props) {
  const { id, gap, durationMs } = row;
  const recovered = row.state === "recovered";
  const deleting = row.state === "deleting";
  const busy = !!transfer && transfer.stage !== "error";
  const [acting, setActing] = useState(false);
  const lock = useRef(false);
  const prompt = useScreenDialog(id);
  const [preview, setPreview] = useState<{
    part: number;
    since: number;
  } | null>(null);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");
  const progressWidth = useRef(1);
  const playId = useRef(0);
  const alive = useRef(true);
  const halt = () => {
    playId.current++;
    setPreview(null);
    return recorder.stopPreview().catch(() => {});
  };
  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") void halt();
    });
    return () => {
      alive.current = false;
      playId.current++;
      sub.remove();
      void recorder.stopPreview().catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!preview || gap) return;
    const tick = setInterval(
      () =>
        setPosition(
          Math.max(0, Math.min(durationMs, performance.now() - preview.since)),
        ),
      250,
    );
    return () => clearInterval(tick);
  }, [preview, gap, durationMs]);
  async function play(part = 0, offset = 0) {
    const seq = ++playId.current;
    try {
      await recorder.stopPreview();
      if (
        !alive.current ||
        seq !== playId.current ||
        AppState.currentState !== "active"
      )
        return;
      assertOwner(userId);
      const start = Math.max(0, Math.min(durationMs - 1, Math.floor(offset)));
      setError("");
      setPosition(start);
      setPreview({ part, since: performance.now() - start });
      await recorder.preview(userId, id, part, start);
      if (seq === playId.current) setPosition(0);
    } catch (e) {
      if (seq === playId.current)
        setError(recordingError(e, "回听未能开始，请稍后再试。"));
    } finally {
      if (seq === playId.current) setPreview(null);
    }
  }
  const discard = () =>
    prompt(
      "删除这次录音？",
      row.attempted
        ? "会删除本机原声及已同步的云端内容。离线时，联网后继续删除。此操作无法恢复。"
        : "所有本机片段都会永久删除，无法恢复。",
      [
        { text: "保留", style: "cancel" },
        {
          text: "删除",
          style: "destructive",
          onPress: () => {
            if (lock.current) return;
            lock.current = true;
            setActing(true);
            void (async () => {
              await halt();
              try {
                await remove(userId, id);
                if (alive.current) back();
              } catch (e) {
                if (alive.current)
                  setError(
                    recordingError(
                      e,
                      "暂未删除完成。请检查网络和可用空间后重试。",
                    ),
                  );
              } finally {
                lock.current = false;
                if (alive.current) setActing(false);
                changed();
              }
            })();
          },
        },
      ],
    );
  const send = () => {
    if (lock.current || busy || gap || deleting || !durationMs) return;
    void halt();
    if (!recovered) {
      submit();
      return;
    }
    lock.current = true;
    setActing(true);
    setError("");
    void (async () => {
      try {
        let scope = audience(row);
        if (row.spaceId) {
          const available = await api<Space[]>("/api/spaces");
          assertOwner(userId);
          scope = recoveryScope(row, available);
        }
        if (alive.current)
          prompt(
            row.cloudMissing ? "重新上传到个人空间？" : "确认上传找回的原声？",
            "仅上传已找回的 " +
              savedDuration(durationMs) +
              "。" +
              scope +
              " 将按录音时的服务设置处理，请确认所有在场人同意。",
            [
              { text: "留在本机", style: "cancel" },
              { text: "确认上传", onPress: () => submit(durationMs) },
            ],
          );
      } catch {
        if (alive.current)
          setError("暂时无法核对原共同空间。原声已保留，请联网后重试。");
      } finally {
        lock.current = false;
        if (alive.current) setActing(false);
      }
    })();
  };
  if (deleting)
    return (
      <View style={s.grow}>
        <Top title="等待删除" onBack={back} />
        <View style={s.page}>
          <Text style={s.heading}>已经记录删除请求</Text>
          <Text style={s.body}>
            不会再上传这次录音。联网后将继续删除本机和云端副本。
          </Text>
          <Button label="返回" quiet onPress={back} />
        </View>
      </View>
    );
  const color = gap || transfer?.stage === "error" ? c.warm : c.green;
  const parts = row.parts || 0;
  return (
    <View style={s.grow}>
      <Top
        title={recovered ? "找回的录音" : "这次围炉"}
        onBack={back}
        right={
          !busy && !acting && !deleting ? (
            <IconButton icon={Trash2} label="删除录音" onPress={discard} />
          ) : undefined
        }
      />
      <ScrollView contentContainerStyle={s.page}>
        <View style={{ gap: 6 }}>
          <Text style={[s.heading, { fontSize: 22, lineHeight: 31 }]}>
            {row.title}
          </Text>
          <Text style={s.note}>{when(row.startedAt)}</Text>
        </View>
        <View
          style={[
            s.card,
            { backgroundColor: recovered ? c.light : c.leaf, borderWidth: 0 },
          ]}
        >
          <View style={s.row}>
            {recovered ? (
              <LockKeyhole size={19} color={c.warm} />
            ) : (
              <CheckCircle2 size={20} color={c.green} />
            )}
            <Text style={[s.heading, s.grow]}>
              {recovered ? "本机找回 " : "本机已保存 "}
              {savedDuration(durationMs)}
            </Text>
          </View>
          <Text style={s.body}>
            {row.cloudMissing
              ? "云端找不到原会话，可能已在其他设备删除。不会自动上传。你可以删除本机副本，或确认只上传到个人空间。"
              : recovered
                ? "仅保存在这台设备。录音中断后没有继续采集，请先回听。"
                : "云端确认前会保留本机原声。你可以离开此页，稍后在回顾中查看。"}
          </Text>
          {gap && (
            <Text style={[s.body, s.bold, { color: c.warm }]}>
              原声中间有缺口。已保留 {parts} 段可听内容，不会跨缺口拼接或上传。
            </Text>
          )}
          {!durationMs && (
            <Text style={s.note}>尚未找到可回听的完整片段，未删除原文件。</Text>
          )}
        </View>
        {!!durationMs &&
          !deleting &&
          (gap ? (
            <View style={s.card}>
              <Text style={s.heading}>分段回听</Text>
              {Array.from({ length: parts }, (_, part) => (
                <Button
                  key={part}
                  quiet
                  icon={preview?.part === part ? Pause : Headphones}
                  label={
                    (preview?.part === part ? "停止播放" : "回听") +
                    "第 " +
                    (part + 1) +
                    " 段"
                  }
                  onPress={() =>
                    preview?.part === part ? void halt() : void play(part)
                  }
                />
              ))}
            </View>
          ) : (
            <View
              style={[
                s.row,
                { padding: 16, borderRadius: 21, backgroundColor: c.ink },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={preview ? "暂停回听" : "回听本机原声"}
                style={[
                  s.center,
                  {
                    width: 46,
                    height: 46,
                    borderRadius: 23,
                    backgroundColor: c.light,
                  },
                ]}
                onPress={() => (preview ? void halt() : void play(0, position))}
              >
                {preview ? (
                  <Pause size={16} color={c.warm} fill={c.warm} />
                ) : (
                  <Play size={16} color={c.warm} fill={c.warm} />
                )}
              </Pressable>
              <View style={s.grow}>
                <View style={s.between}>
                  <Text style={[s.time, { color: c.paper }]}>
                    {clock(position / 1000)}
                  </Text>
                  <Text style={[s.time, { color: c.paper }]}>
                    {clock(durationMs / 1000)}
                  </Text>
                </View>
                <Pressable
                  style={{ paddingVertical: 11 }}
                  onLayout={(e) =>
                    (progressWidth.current = e.nativeEvent.layout.width)
                  }
                  onPress={(e) =>
                    void play(
                      0,
                      (durationMs * e.nativeEvent.locationX) /
                        progressWidth.current,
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
                        height: 4,
                        borderRadius: 5,
                        backgroundColor: "#FFA877",
                        width: ((100 * position) / durationMs +
                          "%") as `${number}%`,
                      }}
                    />
                  </View>
                </Pressable>
              </View>
            </View>
          ))}
        {!!error && <Text style={[s.body, { color: c.warm }]}>{error}</Text>}
        {!gap && !!durationMs && (
          <View style={s.card}>
            <View style={s.row}>
              {busy ? (
                <ActivityIndicator color={c.green} />
              ) : (
                <CloudUpload size={19} color={color} />
              )}
              <Text style={[s.body, s.bold, { color }]}>
                {transferLabel(row, transfer)}
              </Text>
            </View>
            {transfer?.stage === "export" && (
              <View
                style={{ height: 5, borderRadius: 5, backgroundColor: c.faint }}
              >
                <View
                  style={{
                    height: 5,
                    borderRadius: 5,
                    backgroundColor: c.green,
                    width: (100 * transfer.fraction + "%") as `${number}%`,
                  }}
                />
              </View>
            )}
            {transfer?.stage === "error" && (
              <Text style={[s.body, { color: c.warm }]}>
                {transfer.message}
              </Text>
            )}
            <Text style={s.note}>
              {row.cloudMissing ? "重新上传至" : "录音时的选择"} ·{" "}
              {audience(row)}
            </Text>
            {!busy && !deleting && (
              <Button
                label={
                  row.cloudMissing
                    ? "上传至个人空间"
                    : recovered
                      ? "确认并上传"
                      : transfer?.stage === "error" && transfer.manual
                        ? "重试导出"
                        : "重新同步"
                }
                loading={acting}
                onPress={send}
              />
            )}
          </View>
        )}
        {!busy && !acting && !deleting && (
          <View style={s.center}>
            <QuietLink label="删除这次录音" onPress={discard} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

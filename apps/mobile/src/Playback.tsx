import React, { useRef, useMemo } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Pause, Play } from "lucide-react-native";
import { c, s, Scene } from "./ui";
import { speechCoverage } from "./speechCoverage";
import { clock, when, type Sentence } from "./model";

export function RecordingTitle({
  title,
  startedAt,
  scope,
}: {
  title: string;
  startedAt: string;
  scope?: string;
}) {
  const { width, fontScale, height } = useWindowDimensions();
  const decorate =
    width >= 360 && fontScale <= 1.2 && height >= 580 && title.length <= 14;
  return (
    <View style={[s.row, { gap: 4 }]}>
      <View style={[s.grow, { gap: 4 }]}>
        <Text
          accessibilityRole="header"
          style={[
            s.title,
            s.serif,
            {
              fontSize: width < 350 ? 23 : 26,
              lineHeight: width < 350 ? 32 : 37,
            },
          ]}
          numberOfLines={2}
        >
          {title}
        </Text>
        <Text style={s.note}>
          {when(startedAt)}
          {scope ? "  ·  " + scope : ""}
        </Text>
      </View>
      {decorate && <Scene kind="flower" width={84} height={68} />}
    </View>
  );
}

type Props = {
  lines?: readonly Sentence[];
  position: number;
  duration: number;
  playing: boolean;
  waiting?: boolean;
  toggle: () => void;
  seek: (seconds: number) => void;
};

export function Playback({
  lines,
  position,
  duration,
  playing,
  waiting,
  toggle,
  seek,
}: Props) {
  const width = useRef(0);
  const canSeek = Number.isFinite(duration) && duration > 0;
  const end = canSeek ? duration : 0;
  const time = Number.isFinite(position)
    ? Math.max(0, Math.min(end, position))
    : 0;
  const percent = canSeek ? (100 * time) / end : 0;
  const bars = useMemo(
    () => (lines ? speechCoverage(lines, end * 1000) : null),
    [lines, end],
  );
  const go = (next: number) => {
    if (canSeek && Number.isFinite(next))
      seek(Math.max(0, Math.min(end, next)));
  };
  return (
    <View
      style={[
        s.row,
        {
          borderRadius: 19,
          backgroundColor: c.tint,
          paddingLeft: 11,
          paddingRight: 16,
          paddingVertical: 9,
          gap: 15,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? "暂停回听" : "回听原声"}
        accessibilityState={{ busy: !!waiting }}
        onPress={toggle}
        style={({ pressed }) => [
          s.center,
          {
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: c.primary,
            opacity: pressed ? 0.75 : 1,
          },
        ]}
      >
        {playing ? (
          <Pause size={17} color={c.white} fill={c.white} />
        ) : waiting ? (
          <ActivityIndicator color={c.white} />
        ) : (
          <Play size={17} color={c.white} fill={c.white} />
        )}
      </Pressable>
      <Pressable
        style={[
          s.grow,
          {
            marginHorizontal: 5,
            minHeight: 44,
            justifyContent: "center",
            gap: 4,
          },
        ]}
        disabled={!canSeek}
        accessibilityRole="adjustable"
        accessibilityLabel={
          bars ? "回听进度，竖条表示各时段的发言占比" : "回听进度"
        }
        accessibilityHint="向上或向下调整十秒并回听"
        accessibilityValue={{
          min: 0,
          max: 100,
          now: Math.round(percent),
          text: clock(time) + " / " + clock(end),
        }}
        accessibilityActions={[
          { name: "increment", label: "快进十秒" },
          { name: "decrement", label: "快退十秒" },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") go(time + 10);
          if (nativeEvent.actionName === "decrement") go(time - 10);
        }}
        onLayout={(e) => {
          width.current = e.nativeEvent.layout.width;
        }}
        onPress={(e) => {
          if (width.current > 0)
            go((end * e.nativeEvent.locationX) / width.current);
        }}
      >
        <View
          pointerEvents="none"
          style={{
            justifyContent: "center",
            height: bars ? 28 : 20,
          }}
        >
          {bars ? (
            <View style={[s.between, { gap: 0 }]}>
              {bars.map((fraction, i) => (
                <View
                  key={i}
                  style={{
                    borderRadius: 2,
                    width: "0.95%",
                    height: 3 + fraction * 21,
                    backgroundColor:
                      (i + 0.5) * 100 < bars.length * percent
                        ? c.primary
                        : "#95B8A8",
                  }}
                />
              ))}
            </View>
          ) : (
            <View
              style={{ height: 5, borderRadius: 3, backgroundColor: c.track }}
            >
              <View
                style={{
                  width: (percent + "%") as `${number}%`,
                  backgroundColor: c.primary,
                  height: 5,
                  borderRadius: 3,
                }}
              />
            </View>
          )}
          <View
            style={{
              position: "absolute",
              left: (percent + "%") as `${number}%`,
              marginLeft: bars ? -1.5 : -6,
              width: bars ? 3 : 12,
              height: bars ? 28 : 12,
              borderRadius: bars ? 2 : 6,
              backgroundColor: bars ? "#BE7128" : c.apricot,
              borderWidth: bars ? 0 : 2,
              borderColor: c.primary,
            }}
          />
        </View>
        <View
          pointerEvents="none"
          style={[s.between, { gap: 3, flexWrap: "wrap" }]}
        >
          <Text
            style={[
              s.num,
              { fontWeight: "600", color: c.primary, fontSize: 12 },
            ]}
          >
            {clock(time)}
          </Text>
          <Text style={[s.num, { color: c.soft, fontSize: 12 }]}>
            {clock(end)}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Pencil } from "lucide-react-native";
import { c, s } from "./ui";
import type { Sentence } from "./model";

const ink = [c.green, "#A43D22", "#5A5785", "#2E6873", "#815633", "#924362"];

type Props = {
  line: Sentence;
  time: string;
  speaker: { name: string; index: number };
  active: boolean;
  listen: (line: Sentence) => void;
  correct?: (line: Sentence, mode: "line") => void;
};

export function TranscriptLine({
  line,
  time,
  speaker,
  active,
  listen,
  correct,
}: Props) {
  const label = speaker.name;
  return (
    <View style={[styles.row, active && styles.playing]}>
      {active && <View pointerEvents="none" style={styles.marker} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={time + "，" + label + "，" + line.text}
        accessibilityHint="回听这一句"
        accessibilityState={{ selected: active }}
        onPress={() => listen(line)}
        style={({ pressed }) => [
          styles.listen,
          !correct && styles.readOnly,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.words} textBreakStrategy="balanced">
          <Text style={[styles.time, active && styles.activeTime]}>
            {"▸\u00a0" + time + "\u2002"}
          </Text>
          <Text
            style={[styles.name, { color: ink[speaker.index % ink.length] }]}
          >
            {label + "\u2002"}
          </Text>
          {line.text}
        </Text>
      </Pressable>
      {correct && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"纠正这句，" + time + "，" + label}
          accessibilityHint="修改原话或更换发言人"
          style={({ pressed }) => [
            s.center,
            styles.edit,
            pressed && styles.pressed,
          ]}
          onPress={() => correct(line, "line")}
        >
          <Pencil
            size={16}
            strokeWidth={1.75}
            color={active ? c.warm : c.soft}
          />
        </Pressable>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
  },
  playing: {
    backgroundColor: c.light,
    borderRadius: 12,
    borderColor: "transparent",
  },
  marker: {
    position: "absolute",
    left: 0,
    top: 10,
    bottom: 10,
    width: 3,
    borderRadius: 2,
    backgroundColor: c.warm,
  },
  listen: {
    flex: 1,
    minWidth: 0,
    minHeight: 50,
    paddingLeft: 12,
    paddingVertical: 12,
    justifyContent: "center",
  },
  readOnly: { paddingRight: 12 },
  words: { color: c.ink, fontSize: 16, lineHeight: 26 },
  time: {
    fontVariant: ["tabular-nums"],
    fontSize: 12,
    color: c.soft,
    fontWeight: "500",
  },
  activeTime: { color: "#A43D22" },
  name: { fontSize: 14, fontWeight: "700" },
  edit: { width: 48, height: 50, borderRadius: 18 },
  pressed: { opacity: 0.6 },
});

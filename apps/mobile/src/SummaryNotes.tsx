import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Play, AudioLines } from "lucide-react-native";
import { clock, type Sentence, type Summary } from "./model";
import { s, c } from "./ui";

const groups = [
  ["views", "各自的心声"],
  ["agreements", "一起说定的事"],
  ["open", "留到下次再聊"],
  ["actions", "接下来要做的事"],
] as const;

export function SummaryNotes({
  summary,
  lines,
  person,
  listen,
}: {
  summary: Summary;
  lines: Map<string, Sentence>;
  person: (line: Sentence) => string;
  listen: (line: Sentence) => void;
}) {
  const [opened, setOpened] = useState<{ point: string; id: string }>();
  return (
    <View style={{ gap: 18 }}>
      {groups.map(([key, label], chapter) => (
        <View key={key} style={{ gap: 6 }}>
          <View style={[s.row, { flexWrap: "wrap", gap: 9 }]}>
            <Text
              style={[
                s.num,
                { fontStyle: "italic", fontSize: 17, color: c.primary },
              ]}
            >
              0{chapter + 1}
            </Text>
            <Text
              accessibilityRole="header"
              style={[s.heading, s.serif, { fontSize: 19 }]}
            >
              {label}
            </Text>
            {!chapter && (
              <Text style={[s.note, { marginLeft: "auto", fontSize: 12 }]}>
                点时间听原话
              </Text>
            )}
          </View>
          {!summary[key].length && (
            <Text style={s.note}>这次没有明确提及。</Text>
          )}
          {summary[key].map((point, index) => {
            const pointId = key + index;
            const selected =
              opened?.point === pointId && point.sentenceIds.includes(opened.id)
                ? lines.get(opened.id)
                : undefined;
            return (
              <View key={index} style={{ gap: 5 }}>
                <View
                  style={[s.row, { flexWrap: "wrap", columnGap: 7, rowGap: 4 }]}
                >
                  <Text style={[s.body, { lineHeight: 26, maxWidth: "100%" }]}>
                    {point.text}
                  </Text>
                  {point.sentenceIds.map((id, k) => {
                    const line = lines.get(id);
                    if (!line) return null;
                    const active = selected?.id === id;
                    const tint = active ? c.white : "#285E76";
                    const stamp = clock(line.startMs / 1000);
                    return (
                      <Pressable
                        key={k}
                        accessibilityRole="button"
                        accessibilityLabel={stamp + "，" + person(line)}
                        accessibilityHint={
                          active ? "收起这句原话" : "展开并回听这句原话"
                        }
                        accessibilityState={{ expanded: active }}
                        hitSlop={{ top: 4, bottom: 4, left: 3, right: 3 }}
                        onPress={() => {
                          if (active) setOpened(undefined);
                          else {
                            setOpened({ point: pointId, id });
                            listen(line);
                          }
                        }}
                        style={[
                          s.row,
                          {
                            gap: 4,
                            borderRadius: 18,
                            paddingHorizontal: 9,
                            backgroundColor: active ? c.primary : c.sky,
                            minHeight: 28,
                          },
                        ]}
                      >
                        <Play size={10} color={tint} fill={tint} />
                        <Text style={[s.num, { fontSize: 12, color: tint }]}>
                          {stamp}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {selected && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      "回听" + person(selected) + "，" + selected.text
                    }
                    onPress={() => listen(selected)}
                    style={[
                      s.row,
                      {
                        alignItems: "flex-start",
                        backgroundColor: c.cream,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                        borderRadius: 15,
                        borderTopLeftRadius: 3,
                        gap: 6,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        s.serif,
                        { fontSize: 26, lineHeight: 31, color: c.warm },
                      ]}
                    >
                      “
                    </Text>
                    <Text
                      style={[s.body, s.grow, { fontSize: 14, lineHeight: 23 }]}
                    >
                      <Text style={[s.bold, { color: c.warm }]}>
                        {person(selected) + "  "}
                      </Text>
                      {selected.text}
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      ))}
      <View style={s.row}>
        <AudioLines color={c.soft} size={15} />
        <Text style={[s.note, s.grow]}>由 AI 整理，请回听原话核对。</Text>
      </View>
    </View>
  );
}

import React, { useEffect, useRef } from "react";
import {
  Image,
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { ChevronLeft, type LucideIcon } from "lucide-react-native";
import Svg, {
  Circle,
  Ellipse,
  G,
  Path,
  Rect,
  Defs,
  LinearGradient,
  Stop,
} from "react-native-svg";
import { loadPhoto } from "./api";
import type { Member } from "./model";

export const c = {
  paper: "#FAF7F0",
  ink: "#30251F",
  soft: "#74645A",
  faint: "#EEE7D9",
  line: "#E7DFD0",
  warm: "#B94929",
  light: "#F7E6D8",
  green: "#526C56",
  leaf: "#E7ECE0",
  card: "#FFFEFA",
};
export const s = StyleSheet.create({
  grow: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  center: { alignItems: "center", justifyContent: "center" },
  page: { paddingHorizontal: 23, paddingBottom: 36, gap: 18 },
  label: { fontWeight: "600", color: c.warm, fontSize: 12, letterSpacing: 1.8 },
  title: {
    fontSize: 30,
    lineHeight: 42,
    color: c.ink,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  heading: { fontSize: 18, lineHeight: 26, color: c.ink, fontWeight: "700" },
  body: { fontSize: 15, lineHeight: 24, color: c.ink },
  note: { fontSize: 13, lineHeight: 21, color: c.soft },
  card: {
    borderRadius: 22,
    backgroundColor: c.card,
    borderColor: c.line,
    borderWidth: 1,
    padding: 17,
    gap: 13,
  },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: c.line },
  input: {
    borderBottomWidth: 1,
    borderColor: c.line,
    paddingVertical: 12,
    color: c.ink,
    fontSize: 17,
    paddingHorizontal: 0,
  },
  muted: { color: c.soft },
  bold: { fontWeight: "700" },
  ink: { color: c.ink },
  time: { fontVariant: ["tabular-nums"], color: c.ink, fontSize: 14 },
});
export function Button({
  label,
  icon: Icon,
  onPress,
  quiet,
  loading,
  disabled,
  style,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  quiet?: boolean;
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const color = quiet ? c.ink : c.card;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        s.center,
        s.row,
        {
          backgroundColor: quiet ? c.faint : c.warm,
          minHeight: 56,
          paddingHorizontal: 18,
          borderRadius: 20,
          opacity: disabled ? 0.5 : pressed ? 0.82 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <>
          {Icon && <Icon size={19} color={color} />}
          <Text
            style={{
              fontSize: 16,
              fontWeight: "700",
              color,
              letterSpacing: 0.5,
            }}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}
export function IconButton({
  icon: Icon,
  label,
  onPress,
  color = c.ink,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  color?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        s.center,
        {
          width: 42,
          height: 42,
          borderRadius: 21,
          backgroundColor: pressed ? c.faint : c.card,
          borderWidth: 1,
          borderColor: c.line,
        },
      ]}
    >
      <Icon color={color} size={20} strokeWidth={1.8} />
    </Pressable>
  );
}
export function Top({
  onBack,
  title,
  right,
  compactTitle,
}: {
  onBack: () => void;
  title: string;
  right?: React.ReactNode;
  compactTitle?: boolean;
}) {
  return (
    <View style={[s.between, { paddingHorizontal: 20, paddingVertical: 11 }]}>
      <IconButton label="返回" icon={ChevronLeft} onPress={onBack} />
      <Text
        numberOfLines={compactTitle ? 1 : undefined}
        style={[
          s.body,
          s.bold,
          compactTitle && { flexShrink: 1, fontSize: 17 },
        ]}
      >
        {title}
      </Text>
      {right ?? <View style={{ width: 42 }} />}
    </View>
  );
}
export function Avatar({
  member,
  size = 32,
  label = "?",
  photoId = member?.photoId,
  spaceId,
  preview,
}: {
  member?: Member;
  photoId?: string | null;
  spaceId?: string;
  preview?: string | null;
  size?: number;
  label?: string;
}) {
  const [loaded, setLoaded] = React.useState<{ id: string; uri: string }>();
  useEffect(() => {
    if (!photoId || preview !== undefined) return;
    let active = true;
    void loadPhoto(photoId, member?.id, spaceId)
      .then((uri) => {
        if (active) setLoaded({ id: photoId, uri });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [photoId, member?.id, preview, spaceId]);
  const uri =
    preview !== undefined
      ? preview
      : loaded && loaded.id === photoId
        ? loaded.uri
        : undefined;
  if (uri)
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        fadeDuration={0}
      />
    );
  return (
    <View
      style={[
        s.center,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: member?.color || c.green,
        },
      ]}
    >
      <Text style={{ fontSize: size * 0.44, color: c.card, fontWeight: "700" }}>
        {member?.avatar || Array.from(member?.name || label)[0]}
      </Text>
    </View>
  );
}
export function Tag({
  label,
  active,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      style={{
        backgroundColor: active ? c.ink : c.faint,
        paddingHorizontal: 15,
        borderRadius: 30,
        minHeight: 41,
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          color: active ? c.card : c.ink,
          fontWeight: "600",
          fontSize: 14,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function QuietLink({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        paddingVertical: 7,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Text style={{ color: c.warm, fontSize: 14, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Breath({ children }: { children: React.ReactNode }) {
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const pulse = (toValue: number) =>
      Animated.timing(scale, {
        toValue,
        duration: 2900,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
      });
    const animation = Animated.loop(
      Animated.sequence([pulse(1.035), pulse(1)]),
    );
    animation.start();
    return () => animation.stop();
  }, [scale]);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>
  );
}
export function Fire({ width = 80 }: { width?: number }) {
  return (
    <Svg viewBox="0 0 100 110" width={width} height={width * 1.1}>
      <Path
        fill="#AB3921"
        d="M51 5C56 28 27 35 32 57Q24 54 22 43C-3 84 29 100 50 100C92 100 98 63 78 40Q81 54 68 58C79 35 61 12 51 5Z"
      />
      <Path
        fill="#EC6735"
        d="M50 98C28 98 14 76 26 62Q31 72 38 69C31 55 56 41 54 25C68 39 64 53 64 67Q77 65 81 55C90 78 72 99 50 98"
      />
      <Path
        fill="#FFB967"
        d="M42 96Q23 82 46 60L53 47Q56 57 61 66Q79 88 56 97Z"
      />
      <Path fill="#FFF4CF" d="M50 97Q37 94 47 79L53 67Q65 93 50 97Z" />
      <Path
        d="M21 103L76 93M78 103L25 93"
        stroke="#5C3626"
        strokeWidth={8}
        strokeLinecap="round"
      />
      <Path
        d="M22 101L41 98M72 92L56 95"
        stroke="#996343"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}
export function Landscape({ height = 215 }: { height?: number }) {
  return (
    <View style={{ height, alignItems: "center" }}>
      <Svg
        width="100%"
        height={height}
        viewBox="0 0 350 216"
        preserveAspectRatio="xMidYMid meet"
      >
        <Defs>
          <LinearGradient id="dawn" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#F3D6B5" />
            <Stop offset=".65" stopColor="#FBEAC9" />
            <Stop offset="1" stopColor="#FFE7BB" />
          </LinearGradient>
        </Defs>
        <Circle cx="175" cy="111" r="97" fill="url(#dawn)" />
        <Circle cx="219" cy="61" r="20" fill="#FFFAE6" />
        <Path
          d="M13 152L91 92Q102 85 114 94L139 109L157 98L201 117L247 92Q258 84 267 96L337 152Z"
          fill="#DCC5A6"
        />
        <Path
          d="M12 160Q80 110 123 119T214 123Q269 92 339 160Z"
          fill="#A5AD8A"
        />
        <Path
          d="M3 156Q43 139 68 134Q124 124 190 161Q238 143 260 136Q304 132 347 156Z"
          fill="#7D916E"
        />
        {[
          [69, 91, 0.86],
          [82, 116, 0.5],
          [102, 116, 0.5],
          [273, 102, 0.8],
          [252, 110, 0.73],
          [298, 112, 0.55],
        ].map(([x, y, n]) => (
          <G
            key={x}
            transform={"translate(" + x + "," + y + ") scale(" + n + ")"}
          >
            <Path
              d="M0 0L-12 29H-6L-18 48H-7L-23 66H22L8 48H17L6 29H11Z"
              fill="#536B54"
            />
            <Rect x="-2" y="60" width="4" height="12" fill="#536B54" />
          </G>
        ))}
        <Path
          d="M3 156Q65 145 112 155Q177 136 236 155Q285 145 347 156Q268 178 175 178Q81 178 3 156Z"
          fill="#ECD5AC"
        />
        <Ellipse cx="175" cy="177" rx="88" ry="16" fill="#F3DFBF" />
        <Ellipse cx="175" cy="181" rx="47" ry="6" fill="#CF9765" />
        <Path
          d="M43 175h29m210 0h26M69 186h13m179 1h13m-142 14h44m13 0h11"
          stroke="#CEAF90"
          strokeLinecap="round"
          strokeWidth="2"
        />
        <Path
          d="M110 53q7 0 10 5q3-5 10-5m-1-11q5 0 7 3q3-4 8-4"
          stroke="#7B6F56"
          strokeLinecap="round"
          strokeWidth="2"
          fill="none"
        />
        <Path
          d="M162 75Q166 66 159 61Q151 52 160 42M176 65Q171 58 177 50"
          stroke="#FFFBF0"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />
        {[
          [143, 100],
          [195, 82],
          [157, 86],
          [209, 116],
        ].map(([x, y]) => (
          <Circle key={x} cx={x} cy={y} r="2.5" fill="#D96A32" />
        ))}
        <G x={130} y={85}>
          <Fire width={90} />
        </G>
      </Svg>
    </View>
  );
}

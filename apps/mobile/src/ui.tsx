import React, { useEffect } from "react";
import {
  Image,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { ChevronLeft, type LucideIcon } from "lucide-react-native";
import { loadPhoto } from "./api";
import type { Member } from "./model";

export const c = {
  paper: "#FCFAF4",
  ink: "#203C34",
  soft: "#5D736A",
  muted: "#78887C",
  line: "#E3E7DC",
  primary: "#277059",
  tint: "#E4F1E5",
  blue: "#3985A3",
  sky: "#E2F1F6",
  apricot: "#F7C06F",
  warm: "#AA582D",
  cream: "#FAEED7",
  white: "#FFFFFF",
  card: "#FFFFFF",
  placeholder: "#687A6F",
  faint: "#F0F1E9",
  green: "#277059",
  leaf: "#E4F1E5",
  light: "#FAEED7",
  accent: "#F7C06F",
  danger: "#AE3E34",
  dangerBg: "#FBE7E2",
  scrim: "#0D292567",
  track: "#B8D5C8",
};
export const s = StyleSheet.create({
  serif: { fontFamily: "HearthSerif", fontWeight: "600" },
  num: { fontVariant: ["tabular-nums"] },
  numLight: {
    fontFamily: "sans-serif-light",
    fontWeight: "300",
    fontVariant: ["tabular-nums"],
  },
  grow: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  center: { alignItems: "center", justifyContent: "center" },
  page: { paddingHorizontal: 24, paddingBottom: 36, gap: 18 },
  label: {
    fontWeight: "600",
    color: c.primary,
    fontSize: 13,
    letterSpacing: 1,
  },
  title: {
    fontSize: 30,
    lineHeight: 44,
    color: c.ink,
    fontFamily: "HearthSerif",
    fontWeight: "600",
    letterSpacing: 1,
  },
  heading: {
    fontFamily: "HearthSerif",
    fontSize: 20,
    lineHeight: 30,
    color: c.ink,
    fontWeight: "600",
  },
  body: { fontSize: 15, lineHeight: 24, color: c.ink },
  note: { fontSize: 13, lineHeight: 21, color: c.soft },
  card: {
    borderRadius: 18,
    backgroundColor: c.paper,
    borderColor: c.line,
    borderWidth: 1,
    padding: 16,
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
  danger,
  iconEnd,
  loading,
  disabled,
  style,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  quiet?: boolean;
  danger?: boolean;
  iconEnd?: boolean;
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const fill = danger ? c.danger : c.primary;
  const color = quiet ? fill : c.card;
  const glyph = Icon && <Icon size={19} color={color} strokeWidth={1.8} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      accessibilityState={{
        disabled: Boolean(disabled || loading),
        busy: Boolean(loading),
      }}
      disabled={disabled || loading}
      style={({ pressed }) => [
        s.center,
        s.row,
        {
          backgroundColor: quiet ? (danger ? c.dangerBg : c.tint) : fill,
          minHeight: 56,
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderRadius: 28,
          opacity: disabled ? 0.5 : pressed ? 0.82 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <>
          {!iconEnd && glyph}
          <Text
            style={{
              fontSize: 16,
              fontWeight: "700",
              color,
              letterSpacing: 0.5,
              flexShrink: 1,
              textAlign: "center",
            }}
          >
            {label}
          </Text>
          {iconEnd && glyph}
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
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: pressed ? c.tint : "transparent",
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
  center,
}: {
  onBack: () => void;
  title: string;
  right?: React.ReactNode;
  compactTitle?: boolean;
  center?: React.ReactNode;
}) {
  return (
    <View style={[s.between, { paddingHorizontal: 12, paddingVertical: 6 }]}>
      <IconButton label="返回" icon={ChevronLeft} onPress={onBack} />
      {center ?? (
        <Text
          numberOfLines={compactTitle ? 1 : undefined}
          style={[
            s.body,
            s.bold,
            { flex: 1, textAlign: "center", fontSize: compactTitle ? 16 : 17 },
          ]}
        >
          {title}
        </Text>
      )}
      {right ?? <View style={{ width: 44 }} />}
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
  tone,
}: {
  member?: Member;
  photoId?: string | null;
  spaceId?: string;
  preview?: string | null;
  tone?: "mint" | "sun" | "sky";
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
  const backgroundColor =
    member?.color ||
    (tone === "sun" ? c.cream : tone === "sky" ? c.sky : c.tint);
  const color = backgroundColor.toUpperCase();
  const foreground =
    color === c.tint
      ? c.primary
      : color === c.cream
        ? c.warm
        : color === c.sky
          ? "#2E7086"
          : c.white;
  return (
    <View
      style={[
        s.center,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor,
        },
      ]}
    >
      <Text
        style={{
          fontSize: size * 0.44,
          color: foreground,
          fontWeight: "600",
        }}
      >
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
        backgroundColor: active ? c.primary : c.faint,
        paddingHorizontal: 15,
        borderRadius: 30,
        minHeight: 42,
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
      <Text style={{ color: c.primary, fontSize: 14, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Wordmark({ size = 26 }: { size?: number }) {
  return (
    <View
      style={[s.row, { gap: 11 }]}
      accessible
      accessibilityLabel="围炉 Hearth"
    >
      <Text
        style={[
          s.serif,
          { fontSize: size, color: c.ink, letterSpacing: size * 0.08 },
        ]}
      >
        围炉
      </Text>
      <View
        style={{
          backgroundColor: c.primary,
          width: 1,
          height: size * 0.7,
          opacity: 0.45,
          transform: [{ rotate: "19deg" }],
        }}
      />
      <Text
        style={{
          fontFamily: "serif",
          fontStyle: "italic",
          letterSpacing: -0.65,
          color: c.primary,
          fontSize: size * 0.8,
        }}
      >
        Hearth
      </Text>
    </View>
  );
}

export function Fire({ width = 80 }: { width?: number }) {
  return (
    <Image
      accessible={false}
      source={require("../assets/mark.png")}
      style={{ width, height: width }}
      resizeMode="contain"
      fadeDuration={0}
    />
  );
}

const scenes = {
  home: () => require("../assets/home.webp"),
  login: () => require("../assets/login.webp"),
  ritual: () => require("../assets/ritual.webp"),
  flower: () => require("../assets/flower.webp"),
};
export function Scene({
  kind,
  height,
  width,
}: {
  kind: keyof typeof scenes;
  height: number;
  width?: number;
}) {
  return (
    <Image
      accessible={false}
      source={scenes[kind]()}
      style={{ width: width ?? "100%", height }}
      resizeMode={kind === "flower" ? "contain" : "cover"}
      resizeMethod="resize"
      fadeDuration={0}
    />
  );
}

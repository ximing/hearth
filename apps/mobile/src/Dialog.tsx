import React, {
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  CircleCheck,
  Info,
  LogOut,
  Mic,
  Timer,
  Trash2,
  TriangleAlert,
} from "lucide-react-native";
import { c, Fire, Scene, s } from "./ui";
import {
  createDialogs,
  type DialogButton,
  type DialogRequest,
} from "./dialog-state";

const dialogs = createDialogs();
export function showDialog(
  title: string,
  message = "",
  buttons?: readonly DialogButton[],
) {
  dialogs.show(title, message, buttons);
}
export function dismissDialog() {
  return dialogs.dismiss();
}

// Async callbacks from a screen that has since closed must not prompt a new user.
export function useScreenDialog(key?: string, embedded = false) {
  const scope = useMemo(() => dialogs.scope(embedded), [key, embedded]);
  useLayoutEffect(scope.mount, [scope]);
  return scope.show;
}

function DialogCard({ entry }: { entry: DialogRequest }) {
  const { title, message, buttons } = entry;
  const { width, fontScale } = useWindowDimensions();
  const menu =
    buttons.length > 2 && buttons.some((button) => button.style === "cancel");
  const dangerous = buttons.some((b) => b.style === "destructive");
  const positive = title.includes("成功");
  const ending = title === "结束这次对话？";
  const iconColor = dangerous ? c.danger : positive ? c.primary : c.warm;
  const Icon = title.includes("退出")
    ? LogOut
    : dangerous
      ? Trash2
      : positive
        ? CircleCheck
        : title.includes("计时")
          ? Timer
          : title.includes("麦克风")
            ? Mic
            : /中断|未能|无法/.test(title)
              ? TriangleAlert
              : buttons.length === 1
                ? Info
                : null;
  const stacked =
    buttons.length > 2 ||
    buttons.some(
      (b) =>
        b.text.length * 16 * fontScale + 26 >
        (Math.min(410, width - 44) - 54) / buttons.length,
    );
  // The card fades in over the control that opened it. Ignore the second tap
  // of a double-tap on that control, especially for irreversible actions.
  const openedAt = useRef(Date.now());
  useLayoutEffect(() => {
    Keyboard.dismiss();
  }, [entry]);
  return (
    <View
      style={styles.layer}
      accessibilityViewIsModal
      onAccessibilityEscape={() => dialogs.dismiss(entry)}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        accessible={false}
        onPress={() => dialogs.dismiss(entry)}
      />
      <View style={styles.card}>
        <ScrollView
          contentContainerStyle={styles.content}
          style={{ flexGrow: 0 }}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          {ending ? (
            <View style={{ marginBottom: 10 }}>
              <Scene kind="flower" width={110} height={73} />
            </View>
          ) : menu ? null : (
            <View
              style={[
                styles.emblem,
                {
                  backgroundColor: dangerous
                    ? c.dangerBg
                    : positive
                      ? c.tint
                      : c.cream,
                },
              ]}
              importantForAccessibility="no-hide-descendants"
            >
              {Icon ? (
                <Icon size={27} color={iconColor} strokeWidth={1.75} />
              ) : (
                <Fire width={29} />
              )}
            </View>
          )}
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {!!message && <Text style={styles.body}>{message}</Text>}
          <View
            style={[
              styles.actions,
              stacked && { flexDirection: "column" },
              menu && { gap: 0, marginTop: 18 },
            ]}
          >
            {buttons.map((button, i) => {
              const option = menu && button.style !== "cancel";
              const secondary =
                button.style === "cancel" ||
                (!menu &&
                  button.style !== "destructive" &&
                  buttons.length > 1 &&
                  i === 0);
              const fill = secondary
                ? c.tint
                : button.style === "destructive"
                  ? c.danger
                  : c.primary;
              return (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={button.text}
                  onPress={() => {
                    if (
                      !secondary &&
                      buttons.length > 1 &&
                      Date.now() - openedAt.current < 275
                    )
                      return;
                    dialogs.dismiss(entry, button);
                  }}
                  style={({ pressed }) => [
                    styles.button,
                    !stacked && { flex: 1 },
                    { backgroundColor: fill, opacity: pressed ? 0.78 : 1 },
                    option && styles.option,
                    menu && secondary && { marginTop: 10 },
                    option && pressed && { backgroundColor: c.faint },
                  ]}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      { color: secondary ? c.primary : c.white },
                      option && {
                        color:
                          button.style === "destructive" ? c.danger : c.ink,
                      },
                    ]}
                  >
                    {button.text}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

export function DialogHost({ embedded = false }: { embedded?: boolean }) {
  const entry = useSyncExternalStore(
    dialogs.subscribe,
    dialogs.snapshot,
    dialogs.snapshot,
  );
  if (!entry || entry.embedded !== embedded) return null;
  const card = <DialogCard entry={entry} />;
  // Show errors over the editor's native window without stacking native modals.
  if (embedded) return card;
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={() => dialogs.dismiss(entry)}
    >
      {card}
    </Modal>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: c.scrim,
    paddingHorizontal: 22,
    paddingVertical: 40,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 10,
  },
  card: {
    backgroundColor: c.paper,
    borderRadius: 28,
    maxWidth: 410,
    maxHeight: "100%",
    width: "100%",
    overflow: "hidden",
    elevation: 12,
  },
  content: {
    paddingTop: 22,
    paddingHorizontal: 20,
    paddingBottom: 21,
    alignItems: "center",
  },
  emblem: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  title: {
    ...s.serif,
    fontSize: 24,
    color: c.ink,
    lineHeight: 35,
    textAlign: "center",
  },
  body: {
    marginTop: 9,
    fontSize: 15,
    lineHeight: 24,
    textAlign: "center",
    color: c.soft,
  },
  actions: { flexDirection: "row", width: "100%", marginTop: 27, gap: 10 },
  option: {
    backgroundColor: "transparent",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.line,
    borderRadius: 0,
    minHeight: 52,
  },
  button: {
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 8,
    minHeight: 48,
    borderRadius: 24,
  },
  buttonText: {
    fontWeight: "600",
    fontSize: 15,
    lineHeight: 23,
    textAlign: "center",
  },
});

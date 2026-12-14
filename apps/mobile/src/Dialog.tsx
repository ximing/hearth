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
import { c, Fire } from "./ui";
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
  const dangerous = buttons.some((b) => b.style === "destructive");
  const positive = title.includes("成功");
  const iconColor = positive ? c.green : c.warm;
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
          <View
            style={[
              styles.emblem,
              { backgroundColor: positive ? c.leaf : c.light },
            ]}
            importantForAccessibility="no-hide-descendants"
          >
            {Icon ? (
              <Icon size={27} color={iconColor} strokeWidth={1.75} />
            ) : (
              <Fire width={29} />
            )}
          </View>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {!!message && <Text style={styles.body}>{message}</Text>}
          <View
            style={[styles.actions, stacked && { flexDirection: "column" }]}
          >
            {buttons.map((button, i) => {
              const secondary =
                button.style === "cancel" ||
                (button.style !== "destructive" &&
                  buttons.length > 1 &&
                  i === 0);
              const fill = secondary
                ? c.faint
                : button.style === "destructive"
                  ? "#A43C25"
                  : iconColor;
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
                  ]}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      { color: secondary ? c.ink : c.card },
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
    backgroundColor: "rgba(37, 25, 17, 0.48)",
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
    paddingTop: 26,
    paddingHorizontal: 22,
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
    fontSize: 21,
    fontWeight: "700",
    color: c.ink,
    lineHeight: 30,
    textAlign: "center",
  },
  body: {
    marginTop: 9,
    fontSize: 15,
    lineHeight: 24,
    textAlign: "center",
    color: c.soft,
  },
  actions: { flexDirection: "row", width: "100%", marginTop: 23, gap: 10 },
  button: {
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 13,
    paddingHorizontal: 8,
    minHeight: 50,
    borderRadius: 17,
  },
  buttonText: {
    fontWeight: "700",
    fontSize: 16,
    lineHeight: 23,
    textAlign: "center",
  },
});

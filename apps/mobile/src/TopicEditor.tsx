import React, { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { PencilLine, X } from "lucide-react-native";
import { message } from "./api";
import {
  DEFAULT_TOPIC,
  normalizedTitle,
  topicLimit,
  TopicError,
  type saveTopic,
} from "./topic";
import { Button, c, IconButton, s } from "./ui";

type Props = {
  title: string;
  space: string | null;
  close: () => void;
  save: (base: string, draft: string) => ReturnType<typeof saveTopic>;
};

export function TopicEditor({ title, space, save, close }: Props) {
  const { width, fontScale } = useWindowDimensions();
  const [base, setBase] = useState(() => normalizedTitle(title));
  const [draft, setDraft] = useState(() =>
    base === DEFAULT_TOPIC ? "" : title,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<"space" | "title">();
  const input = useRef<TextInput>(null);
  const lock = useRef(false);
  const limit = topicLimit(base);
  const length = draft.trim().length;
  const invalid = length > limit;
  const dirty = normalizedTitle(draft) !== base;
  const stacked = (Math.min(width, 540) - 60) / fontScale < 200;
  const cancel = () => {
    if (!lock.current) close();
  };
  const submit = async () => {
    if (lock.current || invalid || !dirty) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await save(base, draft);
      if (result.kind === "saved") {
        close();
        return;
      }
      setBase(normalizedTitle(result.detail.title));
      setConflict(result.reason);
    } catch (e) {
      setError(e instanceof TopicError ? e.message : message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={cancel}
      onShow={() => input.current?.focus()}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[
          s.grow,
          {
            backgroundColor: c.scrim,
            justifyContent: "flex-end",
            alignItems: "center",
          },
        ]}
        accessibilityViewIsModal
        onAccessibilityEscape={cancel}
      >
        <Pressable
          style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
          accessible={false}
          onPress={cancel}
        />
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={{
            flexGrow: 0,
            width: "100%",
            maxWidth: 540,
            maxHeight: "94%",
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            backgroundColor: c.paper,
          }}
          contentContainerStyle={{
            paddingHorizontal: 24,
            paddingTop: 15,
            paddingBottom: 26,
            gap: 13,
          }}
        >
          <View style={s.row}>
            <PencilLine color={c.primary} size={20} strokeWidth={1.8} />
            <Text
              accessibilityRole="header"
              style={[s.heading, s.grow, { fontSize: 23, lineHeight: 34 }]}
            >
              编辑话题
            </Text>
            <IconButton icon={X} label="关闭" onPress={cancel} />
          </View>
          <TextInput
            ref={input}
            accessibilityLabel="对话话题"
            placeholder={DEFAULT_TOPIC}
            placeholderTextColor={c.placeholder}
            value={draft}
            editable={!busy}
            onChangeText={(value) => {
              setDraft(value);
              setError("");
            }}
            multiline
            submitBehavior="newline"
            textAlignVertical="top"
            cursorColor={c.primary}
            style={[
              s.body,
              {
                paddingHorizontal: 14,
                paddingVertical: 13,
                minHeight: 88,
                maxHeight: 160,
                backgroundColor: c.white,
                borderRadius: 16,
                borderColor: invalid ? c.danger : c.track,
                borderWidth: 1,
                fontSize: 17,
                lineHeight: 26,
              },
            ]}
          />
          <View style={[s.row, { alignItems: "flex-start", gap: 12 }]}>
            <Text style={[s.note, s.grow]}>
              留空时显示「{DEFAULT_TOPIC}」。
              {space && conflict !== "space"
                ? "「" + space + "」的成员也会看到新话题。"
                : ""}
            </Text>
            <Text style={[s.note, s.num, invalid && { color: c.danger }]}>
              {length} / {limit}
            </Text>
          </View>
          {invalid && (
            <Text
              accessibilityRole="alert"
              style={[s.note, { color: c.danger }]}
            >
              话题最多 {limit} 个字符，请缩短后保存。
            </Text>
          )}
          {conflict && (
            <View
              style={{
                gap: 5,
                padding: 13,
                backgroundColor: c.cream,
                borderRadius: 15,
              }}
            >
              <Text accessibilityRole="alert" style={[s.body, s.bold]}>
                {conflict === "space"
                  ? "对话所在空间已变更"
                  : "其他设备已修改话题"}
              </Text>
              {conflict === "space" && (
                <Text style={s.body}>
                  {space
                    ? "将保存到「" + space + "」，该空间的成员可见。"
                    : "已移至个人空间，仅自己可见。"}
                </Text>
              )}
              <Text style={s.body}>
                当前话题为「{base}」。
                {dirty ? "请确认是否用你的修改覆盖它。" : ""}
              </Text>
            </View>
          )}
          {!!error && (
            <Text
              accessibilityRole="alert"
              style={[s.body, { color: c.danger }]}
            >
              {error}
            </Text>
          )}
          <View style={stacked ? { gap: 10 } : [s.row, { gap: 12 }]}>
            <Button
              label="取消"
              quiet
              disabled={busy}
              onPress={cancel}
              style={stacked ? undefined : s.grow}
            />
            <Button
              label={
                conflict === "space"
                  ? "确认保存"
                  : conflict
                    ? "覆盖保存"
                    : "保存话题"
              }
              disabled={!dirty || invalid}
              loading={busy}
              onPress={() => void submit()}
              style={stacked ? undefined : { flex: 1.25 }}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

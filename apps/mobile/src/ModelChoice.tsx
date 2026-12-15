import React, { useRef, useState } from "react";
import {
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Check, ChevronDown, X } from "lucide-react-native";
import { c, s } from "./ui";

type Item = { value: string; label: string; detail?: string };
export function ModelChoice({
  title,
  value,
  items,
  disabled = false,
  onChange,
  detail,
}: {
  title: string;
  value: string;
  items: Item[];
  disabled?: boolean;
  onChange: (value: string) => void;
  detail?: string;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const selecting = useRef(false);
  const current = items.find((item) => item.value === value);
  const display = current?.label ?? value;
  const filtered = items.filter((item) =>
    (item.label + " " + item.value)
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const close = () => {
    selecting.current = false;
    setOpen(false);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title + "，" + display}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          selecting.current = true;
          setFilter("");
          setOpen(true);
        }}
        style={({ pressed }) => [
          s.between,
          {
            minHeight: detail ? 44 : 50,
            flexWrap: "wrap",
            paddingVertical: 6,
            opacity: pressed ? 0.6 : 1,
          },
        ]}
      >
        <Text style={[s.body, s.bold]}>{title}</Text>
        <View
          style={[
            s.row,
            { maxWidth: "100%", gap: 6, marginLeft: "auto", flexShrink: 1 },
          ]}
        >
          <Text
            style={[
              s.body,
              {
                color: value ? c.primary : c.soft,
                flexShrink: 1,
                textAlign: "right",
              },
            ]}
          >
            {display}
          </Text>
          <ChevronDown size={16} color={c.primary} />
        </View>
      </Pressable>
      {open && (
        <Modal
          transparent
          visible
          animationType="fade"
          statusBarTranslucent
          onRequestClose={close}
        >
          <View
            style={styles.layer}
            accessibilityViewIsModal
            onAccessibilityEscape={close}
          >
            <Pressable
              style={StyleSheet.absoluteFill}
              accessible={false}
              onPress={close}
            />
            <View style={styles.sheet}>
              <View style={s.between}>
                <Text accessibilityRole="header" style={[s.heading, s.grow]}>
                  {title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="取消选择"
                  style={[s.center, { width: 44, height: 44 }]}
                  onPress={close}
                >
                  <X color={c.soft} size={19} />
                </Pressable>
              </View>
              {!!detail && <Text style={s.note}>{detail}</Text>}
              {items.length > 10 && (
                <TextInput
                  style={s.input}
                  accessibilityLabel="筛选选项"
                  placeholder="输入名称筛选"
                  placeholderTextColor={c.placeholder}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={setFilter}
                  value={filter}
                />
              )}
              <ScrollView
                keyboardShouldPersistTaps="handled"
                style={{ flexGrow: 0 }}
                contentContainerStyle={{ gap: 5 }}
              >
                {!filtered.length && (
                  <Text style={[s.note, { padding: 14 }]}>没有匹配的选项</Text>
                )}
                {filtered.map((item) => {
                  const selected = item.value === value;
                  return (
                    <Pressable
                      key={item.value}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      style={({ pressed }) => [
                        s.row,
                        styles.item,
                        {
                          backgroundColor: selected
                            ? c.tint
                            : pressed
                              ? c.faint
                              : c.paper,
                        },
                      ]}
                      onPress={() => {
                        if (!selecting.current) return;
                        close();
                        if (!selected && !disabled) onChange(item.value);
                      }}
                    >
                      <View style={s.grow}>
                        <Text
                          style={[
                            s.body,
                            s.bold,
                            selected && { color: c.green },
                          ]}
                        >
                          {item.label}
                        </Text>
                        {!!item.detail && (
                          <Text style={s.note}>{item.detail}</Text>
                        )}
                      </View>
                      {selected && <Check color={c.green} size={19} />}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}
const styles = StyleSheet.create({
  layer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.scrim,
    paddingHorizontal: 22,
    paddingVertical: 44,
  },
  sheet: {
    width: "100%",
    maxWidth: 430,
    maxHeight: "100%",
    borderRadius: 25,
    backgroundColor: c.paper,
    padding: 18,
    gap: 11,
    elevation: 4,
  },
  item: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
  },
});

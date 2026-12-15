import React from "react";
import { Pressable, TextInput, Text, View } from "react-native";
import { ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react-native";
import {
  modelOption,
  temperatureChange,
  type Provider,
  type ModelParameters,
} from "./modelOptions";
import { Button, c, s } from "./ui";

export type ModelEdit = { providerId: string; model: string; text: string };

type Props = {
  provider: Provider;
  current?: string;
  edit?: ModelEdit;
  busy: boolean;
  select: (next?: ModelEdit) => void;
  onInput: (next: ModelEdit) => void;
  save: (params: ModelParameters) => void;
  test: (model: string) => void;
};
function protocolLabel(protocol: string) {
  switch (protocol) {
    case "deepseek/chat":
      return "DeepSeek Chat";
    case "openai/chat":
      return "OpenAI Chat";
    case "kimi/chat":
      return "Kimi Chat";
    case "openai-compatible/v1/chat":
      return "OpenAI 兼容";
    default:
      return protocol;
  }
}
export function ModelOptionsPanel({
  provider,
  current,
  edit,
  busy,
  select,
  onInput,
  save,
  test,
}: Props) {
  const models = provider.models.filter((id) => modelOption(provider, id));
  if (!models.length) return null;
  const model =
    edit?.model ?? (current && models.includes(current) ? current : models[0]);
  const option = modelOption(provider, model)!;
  const change = edit && temperatureChange(provider, model, edit.text);
  const choose = (id: string) => {
    if (busy || edit?.model === id) return;
    select({
      providerId: provider.id,
      model: id,
      text: String(modelOption(provider, id)?.value ?? ""),
    });
  };
  const summary =
    models.length > 1
      ? models.length + " 个模型"
      : option.value !== undefined
        ? "已自定义"
        : "模型默认";
  return (
    <>
      <View style={s.rule} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={provider.label + " 高级选项，" + summary}
        accessibilityState={{ expanded: !!edit }}
        disabled={busy}
        onPress={() => (edit ? select() : choose(model))}
        style={({ pressed }) => [
          s.row,
          { minHeight: 44, opacity: pressed ? 0.6 : 1 },
        ]}
      >
        <SlidersHorizontal color={c.soft} size={17} />
        <Text style={[s.grow, s.body, s.bold]}>高级选项</Text>
        <Text style={s.note}>{summary}</Text>
        {edit ? (
          <ChevronUp color={c.soft} size={17} />
        ) : (
          <ChevronDown color={c.soft} size={17} />
        )}
      </Pressable>
      {edit && change && (
        <>
          {models.length > 1 && (
            <View style={{ flexDirection: "row", gap: 7, flexWrap: "wrap" }}>
              {models.map((id) => (
                <Pressable
                  key={id}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ selected: id === model }}
                  onPress={() => choose(id)}
                  style={{
                    backgroundColor: id === model ? c.primary : c.faint,
                    borderRadius: 22,
                    paddingHorizontal: 14,
                    minHeight: 44,
                    maxWidth: "100%",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={[
                      s.note,
                      s.bold,
                      { color: id === model ? c.card : c.ink },
                    ]}
                  >
                    {id}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <View
            style={{
              borderRadius: 16,
              padding: 14,
              gap: 8,
              backgroundColor: c.paper,
            }}
          >
            <Text style={[s.note, s.bold, { color: c.green }]}>
              {protocolLabel(option.protocol)}
              {current === model ? "  ·  正在使用" : ""}
            </Text>
            {option.editable ? (
              <>
                <View style={[s.between, { flexWrap: "wrap", minHeight: 44 }]}>
                  <Text style={[s.body, s.bold]}>采样温度</Text>
                  {!!edit.text && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={model + " 恢复默认温度"}
                      disabled={busy}
                      onPress={() => onInput({ ...edit, text: "" })}
                      style={[s.center, { minHeight: 44 }]}
                    >
                      <Text style={[s.note, s.bold, { color: c.primary }]}>
                        恢复默认
                      </Text>
                    </Pressable>
                  )}
                </View>
                <TextInput
                  key={model}
                  value={edit.text}
                  onChangeText={(text) => onInput({ ...edit, text })}
                  accessibilityLabel={
                    model + " 采样温度，0 到 2，留空使用默认值"
                  }
                  editable={!busy}
                  keyboardType="decimal-pad"
                  autoCorrect={false}
                  placeholder="模型默认"
                  placeholderTextColor={c.placeholder}
                  style={[
                    s.input,
                    {
                      borderWidth: 1,
                      borderRadius: 12,
                      backgroundColor: c.card,
                      paddingHorizontal: 13,
                    },
                  ]}
                />
                {change.error ? (
                  <Text
                    style={[s.note, { color: c.danger }]}
                    accessibilityRole="alert"
                  >
                    {change.error}
                  </Text>
                ) : (
                  <Text style={s.note}>
                    范围 0 到 2。数值越低，措辞通常越稳定。留空由模型决定。
                  </Text>
                )}
                {option.protocol === "openai-compatible/v1/chat" && (
                  <Text style={s.note}>
                    兼容接口是否采用温度设置，取决于服务商和模型。
                  </Text>
                )}
              </>
            ) : (
              <Text style={s.note}>
                此模型由服务商控制采样。可在这里测试连接。
              </Text>
            )}
          </View>
          {change.changed ? (
            <Button
              label="保存模型参数"
              loading={busy}
              disabled={!change.parameters}
              onPress={() => {
                if (change.parameters) save(change.parameters);
              }}
            />
          ) : (
            <Button
              quiet
              label="测试这个模型"
              loading={busy}
              onPress={() => test(model)}
            />
          )}
        </>
      )}
    </>
  );
}

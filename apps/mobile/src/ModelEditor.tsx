import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { CircleCheck, RotateCcw, X } from "lucide-react-native";
import { api, message, RequestError } from "./api";
import { useScreenDialog } from "./Dialog";
import { Button, Top, c, s } from "./ui";
import { ModelChoice } from "./ModelChoice";
import type { Provider } from "./modelOptions";
import {
  defaultLabel,
  evaluateOptions,
  initialDraft,
  numberHint,
  own,
  sameDraft,
  supportedSchema,
  updateDraft,
  valueLabel,
  visible,
  type Draft,
  type Field,
  type Options,
  type Protocol,
  type Schema,
} from "./modelSchema";

type Props = {
  provider: Provider;
  version: string;
  refreshPrompt: () => void;
  protocols: Protocol[];
  initialModel: string;
  current?: string;
  busy: boolean;
  backRef: React.MutableRefObject<(() => void) | null>;
  back: () => void;
  save: (model: string, options: Options) => void;
  test: (model: string) => void;
};

export function ModelControl({
  field: f,
  value,
  error,
  disabled,
  onInput,
}: {
  field: Field;
  value: string;
  error?: string;
  disabled: boolean;
  onInput: (value: string) => void;
}) {
  const defaults = defaultLabel(f);
  return (
    <View style={{ paddingVertical: 8 }}>
      {f.type === "enum" ? (
        <ModelChoice
          title={f.label}
          value={value}
          detail={f.description}
          disabled={disabled}
          onChange={onInput}
          items={[
            { value: "", label: defaults },
            ...(f.values ?? []).map((id) => {
              const label = valueLabel(f, id);
              return {
                value: id,
                label,
                detail: label !== id ? id : undefined,
              };
            }),
          ]}
        />
      ) : (
        <View
          style={[
            s.between,
            { flexWrap: "wrap", minHeight: 50, paddingVertical: 2 },
          ]}
        >
          <View style={{ flexGrow: 1, flexShrink: 1 }}>
            <Text style={[s.body, s.bold]}>{f.label}</Text>
            {!!numberHint(f) && <Text style={s.note}>{numberHint(f)}</Text>}
          </View>
          <View
            style={[
              s.row,
              {
                marginLeft: "auto",
                minWidth: 122,
                maxWidth: "100%",
                gap: 0,
                backgroundColor: c.card,
                borderWidth: 1,
                borderColor: error ? c.danger : "#CCD6CC",
                borderRadius: 13,
              },
            ]}
          >
            <TextInput
              style={[
                s.body,
                {
                  minHeight: 44,
                  fontVariant: ["tabular-nums"],
                  flexGrow: 1,
                  flexShrink: 1,
                  paddingHorizontal: 12,
                  color: value ? c.green : c.soft,
                },
              ]}
              accessibilityLabel={[f.label, numberHint(f), defaults]
                .filter(Boolean)
                .join("，")}
              placeholder={defaults}
              placeholderTextColor={c.soft}
              editable={!disabled}
              keyboardType={f.type === "integer" ? "number-pad" : "decimal-pad"}
              autoCorrect={false}
              autoComplete="off"
              value={value}
              onChangeText={onInput}
            />
            {!!value && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={"清除" + f.label + "，使用默认值"}
                disabled={disabled}
                style={[s.center, { width: 44, minHeight: 46 }]}
                onPress={() => onInput("")}
              >
                <X size={15} color={c.soft} />
              </Pressable>
            )}
          </View>
        </View>
      )}
      {!!f.description && <Text style={s.note}>{f.description}</Text>}
      {!!error && (
        <Text accessibilityRole="alert" style={[s.note, { color: c.warm }]}>
          {error}
        </Text>
      )}
    </View>
  );
}

export default function ModelEditor({
  provider,
  protocols,
  current,
  initialModel,
  version,
  refreshPrompt,
  busy,
  back,
  backRef,
  save,
  test,
}: Props) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 590 || fontScale > 1.3;
  const [model, setModel] = useState(initialModel);
  const stored = initialDraft(own(provider.modelOptions, model));
  const [draft, setDraft] = useState<Draft>(() => stored);

  const [revision, retry] = useState(0);
  const requestKey = JSON.stringify([
    provider.id,
    model,
    draft.protocol,
    revision,
  ]);
  const [reply, setReply] = useState<{
    key: string;
    schema?: Schema;
    error?: string;
  }>();
  const prompt = useScreenDialog(requestKey);
  const scroll = useRef<ScrollView>(null);
  const protocol = draft.protocol;
  const onStale = useRef(refreshPrompt);
  const currentKey = useRef(requestKey);
  useLayoutEffect(() => {
    onStale.current = refreshPrompt;
    currentKey.current = requestKey;
  });
  useEffect(() => {
    let active = true;
    api<Schema>("/api/settings/providers/" + provider.id + "/schema", "POST", {
      model,
      protocol,
      version,
    })
      .then((schema) => {
        if (!active) return;
        if (!supportedSchema(schema))
          setReply({
            key: requestKey,
            error: "参数格式无法识别，请检查应用是否需要更新。",
          });
        else setReply({ key: requestKey, schema });
      })
      .catch((e) => {
        if (!active) return;
        const stale =
          e instanceof RequestError && (e.status === 409 || e.status === 404);
        setReply({ key: requestKey, error: message(e) });
        if (stale) onStale.current();
      });
    return () => {
      active = false;
    };
  }, [requestKey, provider.id, model, protocol, version]);
  const schema = reply?.key === requestKey ? reply.schema : undefined;
  const error = reply?.key === requestKey ? reply.error : undefined;
  const result = schema && evaluateOptions(schema, draft);
  const dirty = !sameDraft(
    stored,
    result?.options ? initialDraft(result.options) : draft,
  );
  function confirm(
    title: string,
    detail: string,
    label: string,
    action: () => void,
  ) {
    prompt(title, detail, [
      { text: "取消", style: "cancel" },
      { text: label, onPress: action },
    ]);
  }
  function leave(next: () => void) {
    if (busy) return;
    if (dirty)
      confirm(
        "放弃参数修改？",
        "对 " + model + " 的修改还没有保存。",
        "放弃修改",
        next,
      );
    else next();
  }
  useLayoutEffect(() => {
    backRef.current = () => leave(back);
    return () => {
      backRef.current = null;
    };
  });
  const switchModel = (next: string) =>
    leave(() => {
      setModel(next);
      setDraft(initialDraft(own(provider.modelOptions, next)));
      scroll.current?.scrollTo({ y: 0, animated: false });
    });
  const switchProtocol = (next: string) => {
    if (
      schema &&
      (next === schema.protocol ||
        (next === "auto" && schema.allowedProtocols.length === 2))
    ) {
      setDraft({ ...draft, protocol: next });
      return;
    }
    const replace = () => setDraft({ protocol: next, values: {} });
    if (Object.keys(draft.values).length)
      confirm(
        "切换协议？",
        "不同协议支持的参数有差异。将清空这个模型的自定义参数，保存后生效。",
        "切换协议",
        replace,
      );
    else replace();
  };
  const reset = () =>
    confirm(
      "恢复此模型的默认设置？",
      "将恢复自动识别协议并清空 " +
        model +
        " 的自定义参数。保存后生效，其他模型保持不变。",
      "恢复默认",
      () => setDraft(initialDraft()),
    );
  const resolved = protocols.find(
    (item) => item.id === schema?.protocol,
  )?.label;
  const choices = protocols
    .filter((item) => !schema || schema.allowedProtocols.includes(item.id))
    .map((item) => ({
      value: item.id,
      label:
        item.label +
        (item.id === "auto" && protocol === "auto" && resolved
          ? " · " + resolved
          : ""),
    }));
  const fields = schema?.fields.filter((field) => visible(field, draft)) ?? [];
  const active = provider.models.length > 1;
  const customized =
    protocol !== "auto" || Object.keys(draft.values).length > 0;
  return (
    <KeyboardAvoidingView
      style={[s.grow, { backgroundColor: c.paper }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Top title="模型参数与协议" onBack={() => leave(back)} />
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        style={s.grow}
        contentContainerStyle={[
          s.page,
          { paddingTop: 10, paddingBottom: 22, gap: 8 },
        ]}
      >
        <View style={[s.between, { flexWrap: "wrap", rowGap: 4 }]}>
          <Text
            accessibilityRole="header"
            style={[
              s.title,
              { maxWidth: "100%", fontSize: width < 365 ? 26 : 30 },
            ]}
          >
            {provider.label}
          </Text>
          <View style={[s.row, { gap: 5 }]}>
            {model === current && <CircleCheck color={c.primary} size={16} />}
            <Text
              style={[
                s.note,
                { color: model === current ? c.primary : c.soft },
              ]}
            >
              {model === current
                ? "正在用于总结"
                : "调整参数不会切换当前总结模型"}
            </Text>
          </View>
        </View>
        <View style={{ borderBottomWidth: 1, borderColor: c.line }}>
          {active ? (
            <ModelChoice
              title="模型"
              value={model}
              items={provider.models.map((value) => ({
                value,
                label: value,
                detail: value === current ? "正在使用" : undefined,
              }))}
              onChange={switchModel}
              disabled={busy}
            />
          ) : (
            <View style={[s.between, { minHeight: 50 }]}>
              <Text style={[s.body, s.bold]}>模型</Text>
              <Text
                style={[
                  s.body,
                  { color: c.primary, flexShrink: 1, textAlign: "right" },
                ]}
              >
                {model}
              </Text>
            </View>
          )}
          <View style={s.rule} />
          <ModelChoice
            title="调用协议"
            value={protocol}
            items={choices}
            disabled={busy || !schema}
            detail="自动识别会根据服务地址匹配协议。若使用中转服务，请选择它明确支持的协议。"
            onChange={switchProtocol}
          />
        </View>
        {error ? (
          <View style={s.card}>
            <Text style={[s.body, { color: c.warm }]} accessibilityRole="alert">
              {error}
            </Text>
            <Button
              quiet
              label="重新读取参数"
              onPress={() => retry((n) => n + 1)}
            />
            {protocol !== "auto" && (
              <Button
                quiet
                label="改用自动识别"
                onPress={() => switchProtocol("auto")}
              />
            )}
          </View>
        ) : !schema ? (
          <ActivityIndicator accessibilityLabel="读取模型参数" color={c.warm} />
        ) : (
          <>
            <View style={[s.between, { flexWrap: "wrap", paddingTop: 4 }]}>
              <Text style={s.heading}>生成设置</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="恢复此模型的默认设置"
                disabled={busy || !customized}
                style={[s.row, { minHeight: 44, gap: 5 }]}
                onPress={reset}
              >
                {customized && <RotateCcw color={c.primary} size={15} />}
                <Text
                  style={[
                    s.note,
                    s.bold,
                    { color: customized ? c.primary : c.soft },
                  ]}
                >
                  {customized ? "恢复默认" : "使用默认值"}
                </Text>
              </Pressable>
            </View>
            {!!result?.errors.get("protocol") && (
              <Text
                style={[s.note, { color: c.warm }]}
                accessibilityRole="alert"
              >
                {result.errors.get("protocol")}
              </Text>
            )}
            <View style={{ gap: 0 }}>
              {!fields.length && (
                <Text style={[s.note, { paddingVertical: 13 }]}>
                  此模型没有可调参数。
                </Text>
              )}
              {fields.map((field, i) => (
                <React.Fragment key={requestKey + ":" + field.key}>
                  {i > 0 && <View style={s.rule} />}
                  <ModelControl
                    field={field}
                    value={own(draft.values, field.key) ?? ""}
                    disabled={busy}
                    error={result?.errors.get(field.key)}
                    onInput={(raw) =>
                      setDraft((prev) =>
                        prev.protocol === protocol &&
                        currentKey.current === requestKey
                          ? updateDraft(schema, prev, field.key, raw)
                          : prev,
                      )
                    }
                  />
                </React.Fragment>
              ))}
            </View>
            {schema.notes.map((note, i) => (
              <Text style={s.note} key={i}>
                {note}
              </Text>
            ))}
          </>
        )}
      </ScrollView>
      <View
        style={{
          paddingHorizontal: 24,
          paddingTop: compact ? 4 : 10,
          paddingBottom: compact ? 6 : 14,
          borderTopWidth: 1,
          borderColor: c.line,
          gap: compact ? 2 : 8,
        }}
      >
        {dirty && (
          <View style={[s.between, { flexWrap: "wrap" }]}>
            <Text style={[s.note, s.grow]}>
              {compact ? "保存后可测试" : "保存后可测试此模型"}
            </Text>
            <Pressable
              accessibilityRole="button"
              style={[s.center, { minHeight: 42 }]}
              disabled={busy}
              onPress={() => setDraft(stored)}
            >
              <Text style={[s.note, s.bold, { color: c.primary }]}>
                撤销修改
              </Text>
            </Pressable>
          </View>
        )}
        <Button
          label={dirty ? "保存模型参数" : "测试这个模型"}
          loading={busy}
          disabled={!result?.options}
          onPress={() => {
            Keyboard.dismiss();
            if (!result?.options || busy) return;
            if (dirty) save(model, result.options);
            else test(model);
          }}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

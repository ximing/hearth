import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  AudioLines,
  ChevronRight,
  Check,
  Feather,
  LogOut,
  Plus,
  ShieldCheck,
  UsersRound,
  House,
  NotebookPen,
  KeyRound,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react-native";
import { api, message, RequestError } from "./api";
import { SpacePanel, type Spaces } from "./Space";
import { EditableAvatar } from "./EditableAvatar";
import { useScreenDialog } from "./Dialog";
import { SectionHeading } from "./SectionHeading";
import { s, c, Scene, Avatar, Tag, Button, Top, QuietLink } from "./ui";
import type { Member, User } from "./model";
import ModelEditor from "./ModelEditor";
import { modelPatch } from "./modelSchema";
import { ModelOptionsPanel, type ModelEdit } from "./ModelOptionsPanel";
import {
  providerBody,
  temperatureChange,
  type Config,
  type Provider,
} from "./modelOptions";

type Panel =
  | "mine"
  | "space"
  | "family"
  | "member"
  | "ai"
  | "parameters"
  | "provider"
  | "speech"
  | "route";
type Props = {
  user: User;
  onClose: () => void;
  onSignOut: () => void;
  spaces: Spaces;
  onSpaceChange: () => void;
  initialSection?: "space" | "family" | "ai" | "speech";
};
const palettes = [
  c.tint,
  c.cream,
  c.sky,
  "#B94929",
  "#526C56",
  "#526A87",
  "#965777",
  "#876332",
  "#665B90",
];
const avatars = ["", "🌲", "🐻", "🦊", "🐳", "🌙", "🍊", "🌻", "🐈", "🐼"];
const presets = [
  [
    "阿里云百炼",
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "qwen-plus-2025-12-01",
  ],
  ["DeepSeek", "https://api.deepseek.com/v1", "deepseek-flash"],
  ["火山方舟", "https://ark.cn-beijing.volces.com/api/v3", ""],
  ["自定义", "", ""],
];
const titles = {
  mine: "我的",
  space: "空间管理",
  family: "家庭成员",
  member: "成员档案",
  ai: "总结模型",
  provider: "供应商设置",
  parameters: "模型参数",
  speech: "语音转写",
  route: "选择总结模型",
};
const parent: Record<Panel, Panel> = {
  mine: "mine",
  space: "mine",
  family: "mine",
  ai: "mine",
  member: "family",
  provider: "ai",
  parameters: "ai",
  speech: "mine",
  route: "ai",
};
const wrap = {
  flexDirection: "row" as const,
  flexWrap: "wrap" as const,
  gap: 9,
};
function Preference({
  icon: Icon,
  label,
  detail,
  tone = "mint",
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  detail: React.ReactNode;
  tone?: "sky" | "mint" | "sun";
  onPress: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stack = width < 355 || fontScale > 1.2;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        s.row,
        {
          gap: 11,
          minHeight: 70,
          paddingVertical: 9,
          opacity: pressed ? 0.65 : 1,
        },
      ]}
    >
      <View
        style={[
          s.center,
          {
            width: 39,
            height: 39,
            borderRadius: 20,
            backgroundColor:
              tone === "mint" ? c.tint : tone === "sky" ? c.sky : c.cream,
          },
        ]}
      >
        <Icon
          size={19}
          strokeWidth={1.7}
          color={
            tone === "mint" ? c.primary : tone === "sky" ? "#2E7086" : c.warm
          }
        />
      </View>
      <View style={[s.grow, stack ? { gap: 5 } : [s.between, { gap: 7 }]]}>
        <Text style={[s.body, { fontSize: 16, fontWeight: "600" }]}>
          {label}
        </Text>
        {typeof detail === "string" ? (
          <Text
            style={[
              s.note,
              {
                flexShrink: 1,
                fontSize: 14,
                textAlign: stack ? "left" : "right",
              },
            ]}
            numberOfLines={2}
          >
            {detail}
          </Text>
        ) : (
          detail
        )}
      </View>
      <ChevronRight size={17} color={c.soft} />
    </Pressable>
  );
}
function Row({
  label,
  detail,
  icon: Icon,
  member,
  onPress,
  active,
}: {
  label: string;
  detail?: string;
  icon?: LucideIcon;
  member?: Member;
  onPress: () => void;
  active?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        s.row,
        { minHeight: 55, opacity: pressed ? 0.55 : 1 },
      ]}
    >
      {member ? (
        <Avatar member={member} size={45} />
      ) : Icon ? (
        <View
          style={[
            s.center,
            {
              borderRadius: 20,
              width: 40,
              height: 40,
              backgroundColor: active ? c.leaf : c.cream,
            },
          ]}
        >
          <Icon size={20} color={active ? c.green : c.warm} />
        </View>
      ) : null}
      <View style={s.grow}>
        <Text style={[s.body, s.bold]}>{label}</Text>
        {!!detail && (
          <Text numberOfLines={2} style={s.note}>
            {detail}
          </Text>
        )}
      </View>
      {active && !Icon ? (
        <Check size={18} color={c.green} />
      ) : (
        <ChevronRight size={18} color={c.soft} />
      )}
    </Pressable>
  );
}
function Field({
  label,
  value,
  set,
  hint,
  secret = false,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  hint?: string;
  secret?: boolean;
}) {
  return (
    <View>
      <Text style={s.note}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={s.input}
        placeholder={hint}
        placeholderTextColor={c.placeholder}
        secureTextEntry={secret}
        autoComplete="off"
        importantForAutofill="no"
        autoCapitalize="none"
        autoCorrect={false}
        value={value}
        onChangeText={set}
      />
    </View>
  );
}
export default function Settings({
  user,
  onClose,
  onSignOut,
  spaces,
  onSpaceChange,
  initialSection,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const showFlowers = width >= 360 && fontScale <= 1.2;
  const scroll = useRef<ScrollView>(null);
  const spaceBack = useRef<(() => boolean) | null>(null);
  const [page, setPage] = useState<Panel>(initialSection || "mine");
  const prompt = useScreenDialog(page);
  function confirm(title: string, body: string, label: string, fn: () => void) {
    prompt(title, body, [
      { text: "取消", style: "cancel" },
      { text: label, onPress: fn, style: "destructive" },
    ]);
  }
  const [cfg, setCfg] = useState<Config>();
  const [members, setMembers] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const lock = useRef(false);
  const [photoId, setPhotoId] = useState(user.photoId);
  const [photo, setPhoto] = useState<string | null>();
  const [person, setPerson] = useState<Member>({
    id: "",
    name: "",
    avatar: "",
    color: palettes[0],
  });
  const hasPhoto = photo === undefined ? !!person.photoId : !!photo;
  const [provider, setProvider] = useState<Provider>();
  const [label, setLabel] = useState(""),
    [base, setBase] = useState(""),
    [models, setModels] = useState("");
  const modelBack = useRef<(() => void) | null>(null);
  const [focusedModel, setFocusedModel] = useState("");
  const protocols =
    cfg?.modelSchemaVersion === 1 ? cfg.modelProtocols : undefined;
  function openParameters(p: Provider) {
    if (lock.current) return;
    setProvider(p);
    setFocusedModel(
      p.id === cfg?.route?.providerId ? cfg.route.model : p.models[0],
    );
    go("parameters");
  }
  const [edit, setEdit] = useState<ModelEdit>();
  const editing = cfg?.providers.find((p) => p.id === edit?.providerId);
  const unsaved =
    edit &&
    editing &&
    temperatureChange(editing, edit.model, edit.text).changed;
  function leaveOptions(next: () => void) {
    if (lock.current) return;
    if (unsaved)
      confirm("放弃参数修改？", "刚才调整的参数还未保存。", "放弃修改", next);
    else next();
  }
  const [secret, setSecret] = useState(""),
    [ak, setAk] = useState(""),
    [appKey, setAppKey] = useState("");
  const route = cfg?.route;
  const selected = cfg?.providers.find((p) => p.id === route?.providerId);
  const go = (next: Panel) => {
    setPage(next);
    setEdit(undefined);
    if (next !== "member") setPhoto(undefined);
    setSecret("");
    setAk("");
    setAppKey("");
    setErr("");
  };
  const back = () => {
    if (!lock.current) {
      if (page === "space" && spaceBack.current?.()) return;
      if (page === "parameters") {
        modelBack.current?.();
        return;
      }
      if (edit) {
        leaveOptions(() => setEdit(undefined));
        return;
      }
      if (page === "mine" || page === initialSection) onClose();
      else go(parent[page]);
    }
  };
  useEffect(() => {
    const h = BackHandler.addEventListener("hardwareBackPress", () => {
      back();
      return true;
    });
    return () => h.remove();
  });
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      await action();
    } catch (e) {
      if (
        ["ai", "parameters", "provider"].includes(page) &&
        e instanceof RequestError &&
        (e.status === 409 || e.status === 404)
      ) {
        refreshPrompt();
      } else if (page === "ai" || page === "parameters")
        prompt("未能完成操作", message(e));
      else setErr(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function refreshPrompt() {
    prompt(
      "设置已更新",
      "当前配置已变化。重新读取后，请核对并重新编辑。未保存的修改会丢弃。",
      [
        { text: "取消", style: "cancel" },
        {
          text: "重新读取",
          onPress: () =>
            run(async () => {
              setCfg(await api<Config>("/api/settings"));
              go("ai");
            }),
        },
      ],
    );
  }
  const load = () =>
    run(async () => {
      const [people, config, me] = await Promise.all([
        api<Member[]>("/api/members"),
        api<Config>("/api/settings"),
        api<User>("/api/me"),
      ]);
      setMembers(people);
      setPhotoId(me.photoId);
      setCfg(config);
    });
  useEffect(() => {
    void load();
  }, [user.id]);
  const change = (url: string, method: string, body: unknown, next: Panel) =>
    run(async () => {
      const updated = await api<Config>("/api/settings/" + url, method, body);
      setCfg(updated);
      if (initialSection === "speech" && page === "speech") onClose();
      else go(next);
    });
  const test = (url: string, body: object, success: string) =>
    run(async () => {
      await api("/api/settings/" + url + "/test", "POST", body);
      prompt("连接成功", success);
    });
  function editPerson(m?: Member) {
    setPhoto(undefined);
    setPerson(
      m || {
        id: "",
        name: "",
        color: palettes[members.length % 3],
        avatar: "",
      },
    );
    go("member");
  }
  function savePerson(remove = false) {
    return run(async () => {
      const { id, name, color, avatar } = person;
      const path = "/api/members" + (id ? "/" + id : "");
      if (remove) {
        await api(path, "DELETE");
        setMembers((list) => list.filter((m) => m.id !== id));
      } else {
        const saved = await api<Member>(path, id ? "PATCH" : "POST", {
          name: name.trim(),
          color,
          avatar,
          ...(photo === undefined ? {} : { photo }),
        });
        setMembers((list) =>
          id ? list.map((m) => (m.id === id ? saved : m)) : [...list, saved],
        );
      }
      go("family");
    });
  }
  function preset(i: number) {
    const [title, url, model] = presets[i];
    setLabel(url ? title : "");
    setBase(url);
    setModels(model);
    setSecret("");
  }
  function editProvider(p?: Provider) {
    go("provider");
    setProvider(p);
    if (!p) {
      preset(0);
      return;
    }
    setLabel(p.label);
    setBase(p.baseUrl);
    setModels(p.models.join(", "));
  }
  const path = provider ? "providers/" + provider.id : "providers";
  const needsKey = !provider?.apiKeySet || provider.baseUrl !== base.trim();
  const body = providerBody(provider, label, base, models, secret);
  function saveProvider() {
    if (!body || lock.current) return;
    const submit = () =>
      change(
        path,
        provider ? "PATCH" : "POST",
        protocols ? { ...body, version: cfg?.version } : body,
        "ai",
      );
    if (provider && provider.models.some((id) => !body.models.includes(id))) {
      confirm(
        "移除部分模型？",
        "移除的模型会同时清空参数。若移除正在使用的模型，需重新选择总结模型。",
        "移除并保存",
        submit,
      );
    } else void submit();
  }
  const speech = cfg?.speechConfigured;
  const testSummary = (id: string, model: string) =>
    prompt(
      "测试模型",
      "向 " +
        model +
        " 发送简短消息，不会发送家庭对话。测试可能产生少量费用，输出上限为 20 个 Token。开启思考时可能没有正文返回。",
      [
        { text: "取消" },
        {
          text: "测试",
          onPress: () =>
            test(
              "providers/" + id,
              protocols ? { model, version: cfg?.version } : { model },
              "已收到模型回复。",
            ),
        },
      ],
    );
  if (page === "parameters" && provider && cfg && protocols)
    return (
      <ModelEditor
        key={cfg.version}
        provider={provider}
        version={cfg.version}
        protocols={protocols}
        initialModel={focusedModel}
        current={
          cfg.route?.providerId === provider.id ? cfg.route.model : undefined
        }
        busy={busy}
        backRef={modelBack}
        back={() => go("ai")}
        refreshPrompt={refreshPrompt}
        test={(model) => testSummary(provider.id, model)}
        save={(model, options) =>
          run(async () => {
            const updated = await api<Config>(
              "/api/settings/providers/" + provider.id,
              "PATCH",
              modelPatch(cfg.version, model, options),
            );
            const fresh = updated.providers.find((p) => p.id === provider.id);
            if (
              updated.modelSchemaVersion !== 1 ||
              !fresh?.models.includes(model)
            ) {
              refreshPrompt();
              return;
            }
            setProvider(fresh);
            setFocusedModel(model);
            setCfg(updated);
          })
        }
      />
    );
  return (
    <KeyboardAvoidingView
      style={[s.grow, { backgroundColor: c.paper }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {page !== "mine" && <Top title={titles[page]} onBack={back} />}
      <ScrollView
        key={page}
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          s.page,
          page === "mine"
            ? { paddingTop: 16, paddingBottom: 22, gap: 22 }
            : { paddingTop: 8, paddingBottom: 70 },
        ]}
      >
        {page === "mine" && (
          <View style={[s.row, { minHeight: 120, gap: 17 }]}>
            <EditableAvatar
              label={user.name || "我"}
              disabled={busy}
              photoId={photoId}
              onSave={async (data) => {
                const result = await api<{ photoId: string | null }>(
                  "/api/me/photo",
                  "PUT",
                  { photo: data },
                );
                setPhotoId(result.photoId);
              }}
            />
            <View style={[s.grow, { gap: 4 }]}>
              <Text
                accessibilityRole="header"
                style={[s.title, s.serif, { fontSize: 28, lineHeight: 38 }]}
              >
                {user.name || "我的围炉"}
              </Text>
              <Text style={s.note}>{user.email || "统一账号已登录"}</Text>
            </View>
            {showFlowers && (
              <Scene kind="flower" width={user.email ? 98 : 122} height={114} />
            )}
          </View>
        )}
        {!cfg ? (
          busy ? (
            <ActivityIndicator color={c.warm} />
          ) : (
            <Button label="重新加载设置" onPress={load} />
          )
        ) : (
          <>
            {page === "mine" && (
              <>
                <View style={{ gap: 3 }}>
                  <SectionHeading>家人与空间</SectionHeading>
                  <Preference
                    label="家庭成员"
                    icon={UsersRound}
                    detail={
                      members.length ? (
                        <View
                          style={[
                            s.row,
                            { gap: 0, flexWrap: "wrap", flexShrink: 1 },
                          ]}
                        >
                          {members.slice(0, 3).map((m) => (
                            <Pressable
                              key={m.id}
                              accessibilityRole="button"
                              onPress={() => editPerson(m)}
                              hitSlop={{ top: 5, bottom: 5 }}
                              accessibilityLabel={"编辑" + m.name}
                              style={{
                                marginLeft: 0,
                                borderRadius: 19,
                                borderWidth: 2,
                                borderColor: c.paper,
                              }}
                            >
                              <Avatar member={m} size={31} />
                            </Pressable>
                          ))}
                          {members.length > 3 && (
                            <Text style={s.note}> +{members.length - 3}</Text>
                          )}
                        </View>
                      ) : (
                        "添加家人"
                      )
                    }
                    onPress={() => go("family")}
                  />
                  <View style={[s.rule, { marginLeft: 50 }]} />
                  <Preference
                    label="共同空间"
                    icon={House}
                    tone="sun"
                    detail={
                      spaces.loading
                        ? "正在确认…"
                        : spaces.active?.name || "个人空间"
                    }
                    onPress={() => go("space")}
                  />
                </View>
                <View style={{ gap: 3 }}>
                  <SectionHeading>转写与总结</SectionHeading>
                  <Preference
                    label="语音转写"
                    icon={AudioLines}
                    tone="sky"
                    detail={speech ? "通义听悟 · 已配置" : "配置个人听悟项目"}
                    onPress={() => go("speech")}
                  />
                  <View style={[s.rule, { marginLeft: 50 }]} />
                  <Preference
                    label="总结模型"
                    icon={NotebookPen}
                    detail={selected ? route?.model : "选择供应商与模型"}
                    onPress={() => go("ai")}
                  />
                </View>
                <View style={[s.row, { alignItems: "flex-start" }]}>
                  <ShieldCheck color={c.green} size={18} />
                  <Text style={[s.note, s.grow]}>
                    私密对话仅自己可见。只有选入共同空间的对话才会分享。成员档案仅用于标注发言，围炉不注册声纹。
                  </Text>
                </View>
              </>
            )}
            {page === "space" && (
              <SpacePanel
                spaces={spaces}
                changed={onSpaceChange}
                navigation={spaceBack}
                scrollTop={() =>
                  scroll.current?.scrollTo({ y: 0, animated: false })
                }
              />
            )}
            {page === "family" && (
              <>
                <Text style={s.note}>
                  为每个人选个头像。每次转写后，试听一句，再把发言关联到这里的成员。
                </Text>
                {members.length ? (
                  <View style={{ gap: 10 }}>
                    {members.map((m) => (
                      <Row
                        member={m}
                        key={m.id}
                        label={m.name}
                        onPress={() => editPerson(m)}
                      />
                    ))}
                  </View>
                ) : (
                  <View style={[s.card, s.center, { paddingVertical: 38 }]}>
                    <UsersRound size={42} color={c.green} />
                    <Text style={[s.heading, s.serif]}>今天和谁一起聊？</Text>
                    <Text style={s.note}>可以从你自己开始。</Text>
                  </View>
                )}
                <Button
                  icon={Plus}
                  label="添加成员"
                  onPress={() => editPerson()}
                />
              </>
            )}
            {page === "member" && (
              <>
                <View style={s.center}>
                  <EditableAvatar
                    member={person}
                    preview={photo}
                    disabled={busy}
                    onSave={async (data) => setPhoto(data)}
                  />
                </View>
                <View style={s.card}>
                  <Field
                    label="昵称"
                    value={person.name}
                    hint="你平时怎么称呼对方？"
                    set={(name) => setPerson({ ...person, name })}
                  />
                  <Text style={s.note}>使用表情或首字</Text>
                  <View style={wrap}>
                    {avatars.map((a) => (
                      <Pressable
                        key={a}
                        accessibilityLabel={a || "使用首字"}
                        accessibilityRole="button"
                        accessibilityState={{
                          selected: !hasPhoto && a === person.avatar,
                        }}
                        onPress={() => {
                          setPhoto(null);
                          setPerson({ ...person, avatar: a });
                        }}
                        style={[
                          s.center,
                          {
                            width: 46,
                            height: 46,
                            borderRadius: 15,
                            backgroundColor:
                              !hasPhoto && a === person.avatar
                                ? c.light
                                : c.paper,
                          },
                        ]}
                      >
                        <Text style={{ fontSize: a ? 22 : 13, color: c.ink }}>
                          {a || "首字"}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={s.note}>代表色</Text>
                  <View style={wrap}>
                    {palettes.map((color, i) => (
                      <Pressable
                        key={color}
                        accessibilityLabel={
                          [
                            "薄荷",
                            "浅杏",
                            "天蓝",
                            "炉红",
                            "松绿",
                            "湖蓝",
                            "莓紫",
                            "赭黄",
                            "丁香",
                          ][i]
                        }
                        accessibilityRole="button"
                        accessibilityState={{
                          selected: color === person.color,
                        }}
                        style={[
                          s.center,
                          {
                            backgroundColor: color,
                            width: 41,
                            height: 41,
                            borderRadius: 21,
                          },
                        ]}
                        onPress={() => setPerson({ ...person, color })}
                      >
                        {color === person.color && (
                          <Check size={18} color={i < 3 ? c.ink : c.card} />
                        )}
                      </Pressable>
                    ))}
                  </View>
                </View>
                <Button
                  loading={busy}
                  disabled={!person.name.trim()}
                  label="保存成员"
                  onPress={() => savePerson()}
                />
                {!!person.id && (
                  <QuietLink
                    label="移除成员"
                    onPress={() =>
                      confirm(
                        "移除成员？",
                        "这会影响关联的发言，原始录音仍会保留。",
                        "移除",
                        () => savePerson(true),
                      )
                    }
                  />
                )}
              </>
            )}
            {page === "speech" && (
              <>
                <Text style={[s.title, s.serif, { fontSize: 25 }]}>
                  阿里云 · 通义听悟
                </Text>
                <Text style={s.note}>
                  使用你的听悟项目做会后转写。请使用仅有听悟任务权限的 RAM
                  用户，不要填写阿里云主账号密钥。
                </Text>
                {speech && (
                  <View style={{ gap: 10 }}>
                    <Text style={[s.body, s.bold]}>已保存个人配置</Text>
                    <Button
                      quiet
                      label="验证已保存的访问权限"
                      loading={busy}
                      onPress={() =>
                        test(
                          "speech",
                          {},
                          "签名和访问权限有效。项目 AppKey 需在首次实际转写时验证。",
                        )
                      }
                    />
                  </View>
                )}
                <View style={s.card}>
                  <Text style={[s.heading, s.serif]}>
                    {speech ? "更新凭据" : "配置凭据"}
                  </Text>
                  <Field
                    label="项目 AppKey"
                    value={appKey}
                    set={setAppKey}
                    secret
                  />
                  <Field label="AccessKey ID" value={ak} set={setAk} secret />
                  <Field
                    label="AccessKey Secret"
                    value={secret}
                    set={setSecret}
                    secret
                  />
                </View>
                <Button
                  label="保存转写设置"
                  loading={busy}
                  disabled={!appKey.trim() || !ak.trim() || !secret.trim()}
                  onPress={() =>
                    change(
                      "speech",
                      "PUT",
                      {
                        appKey: appKey.trim(),
                        accessKeyId: ak.trim(),
                        accessKeySecret: secret.trim(),
                      },
                      "mine",
                    )
                  }
                />
                {speech && (
                  <QuietLink
                    label="移除转写配置"
                    onPress={() =>
                      confirm(
                        "停止使用听悟？",
                        "移除后仍可录音和回听，未提交的转写将暂停。",
                        "移除",
                        () => change("speech", "DELETE", undefined, "mine"),
                      )
                    }
                  />
                )}
              </>
            )}
            {page === "ai" && (
              <>
                <View style={{ gap: 12 }}>
                  <SectionHeading>当前总结模型</SectionHeading>
                  <Row
                    icon={Feather}
                    active={!!selected}
                    label={route?.model || "选择总结模型"}
                    detail={
                      selected
                        ? selected.label + "  ·  切换模型"
                        : cfg.providers.length
                          ? "从下方已保存的供应商中选择"
                          : "添加供应商后，选择用于回顾的模型"
                    }
                    onPress={() =>
                      leaveOptions(() =>
                        cfg.providers.length ? go("route") : editProvider(),
                      )
                    }
                  />
                  {selected && route && !edit && (
                    <Button
                      quiet
                      label="测试当前模型"
                      loading={busy}
                      onPress={() => testSummary(selected.id, route.model)}
                    />
                  )}
                </View>
                <SectionHeading>我的供应商</SectionHeading>
                {cfg.providers.map((p) => (
                  <View style={s.card} key={p.id}>
                    <Row
                      icon={KeyRound}
                      label={p.label}
                      detail={p.models.join("、")}
                      onPress={() => leaveOptions(() => editProvider(p))}
                    />
                    {protocols && (
                      <>
                        <View style={s.rule} />
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          accessibilityLabel={p.label + "，模型参数与协议"}
                          onPress={() => openParameters(p)}
                          style={({ pressed }) => [
                            s.row,
                            { minHeight: 46, opacity: pressed ? 0.6 : 1 },
                          ]}
                        >
                          <SlidersHorizontal color={c.green} size={17} />
                          <Text
                            style={[s.body, s.bold, s.grow, { color: c.green }]}
                          >
                            模型参数与协议
                          </Text>
                          <Text style={s.note}>{p.models.length} 个模型</Text>
                          <ChevronRight size={17} color={c.soft} />
                        </Pressable>
                      </>
                    )}
                    {!cfg.modelSchemaVersion &&
                      cfg.modelParametersVersion === 1 && (
                        <ModelOptionsPanel
                          provider={p}
                          current={
                            p.id === route?.providerId ? route.model : undefined
                          }
                          edit={p.id === edit?.providerId ? edit : undefined}
                          busy={busy}
                          select={(next) =>
                            leaveOptions(() => {
                              setErr("");
                              setEdit(next);
                            })
                          }
                          onInput={(next) =>
                            setEdit((open) =>
                              open?.providerId === next.providerId &&
                              open.model === next.model
                                ? next
                                : open,
                            )
                          }
                          save={(modelParameters) =>
                            change(
                              "providers/" + p.id,
                              "PATCH",
                              { modelParameters },
                              "ai",
                            )
                          }
                          test={(model) => testSummary(p.id, model)}
                        />
                      )}
                  </View>
                ))}
                <Button
                  icon={Plus}
                  label="添加供应商"
                  onPress={() => leaveOptions(() => editProvider())}
                />
                <Text style={s.note}>
                  总结只发送必要的转写文本和发言人代号。服务费用由你选择的供应商收取。
                </Text>
              </>
            )}
            {page === "route" &&
              cfg.providers.map((p) => (
                <View style={s.card} key={p.id}>
                  <Text style={s.label}>{p.label}</Text>
                  {p.models.map((model) => (
                    <Row
                      key={model}
                      label={model}
                      active={
                        p.id === route?.providerId && model === route.model
                      }
                      onPress={() =>
                        change(
                          "route",
                          "PUT",
                          { providerId: p.id, model },
                          "ai",
                        )
                      }
                    />
                  ))}
                </View>
              ))}
            {page === "provider" && (
              <>
                {!provider && (
                  <View style={wrap}>
                    {presets.map(([name, url], i) => (
                      <Tag
                        label={name}
                        key={name}
                        active={
                          url
                            ? url === base
                            : !presets.some((a) => a[1] && a[1] === base)
                        }
                        onPress={() => preset(i)}
                      />
                    ))}
                  </View>
                )}
                <View style={s.card}>
                  <Field
                    label="显示名称"
                    value={label}
                    set={setLabel}
                    hint="我的供应商"
                  />
                  <Field
                    label="服务地址 · HTTPS"
                    value={base}
                    set={(v) => {
                      setBase(v);
                      setSecret("");
                    }}
                    hint="https://…/v1"
                  />
                  <Field
                    secret
                    label="API Key"
                    value={secret}
                    set={setSecret}
                    hint={needsKey ? "请输入密钥" : "已加密保存，留空不修改"}
                  />
                  <Field
                    label="模型 ID · 多个用逗号分隔"
                    value={models}
                    set={setModels}
                    hint="填写服务商提供的模型 ID"
                  />
                </View>
                <Text style={s.note}>
                  请核实服务在中国大陆处理数据。更换服务地址需重新输入密钥。
                  {protocols
                    ? "保存后可为每个模型选择协议和参数。"
                    : cfg.modelParametersVersion === 1 &&
                      "保存后可在高级选项中查看各模型的参数。"}
                </Text>
                <Button
                  label="保存供应商"
                  loading={busy}
                  disabled={!body}
                  onPress={saveProvider}
                />
                {provider && (
                  <QuietLink
                    label="删除供应商"
                    onPress={() =>
                      confirm(
                        "删除供应商？",
                        "使用此配置的总结将停止，已生成的回顾会保留。",
                        "删除",
                        () => change(path, "DELETE", undefined, "ai"),
                      )
                    }
                  />
                )}
              </>
            )}
          </>
        )}
        {!!err && (
          <Text accessibilityRole="alert" style={[s.body, { color: c.warm }]}>
            {err}
          </Text>
        )}
        {page === "mine" && (
          <Pressable
            accessibilityRole="button"
            style={[s.row, s.center, { minHeight: 48 }]}
            onPress={() =>
              confirm(
                "退出当前账号？",
                "重新登录该账号后，才能继续上传未完成的录音。",
                "退出登录",
                onSignOut,
              )
            }
          >
            <LogOut size={16} color={c.soft} />
            <Text style={[s.body, { color: c.soft, fontSize: 14 }]}>
              退出登录
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

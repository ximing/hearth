import React, { useEffect, useState, useRef } from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { bindServices, observer, useService } from "@rabjs/react";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  UserRound,
  Clock3,
  House,
  HardDrive,
  Layers,
  LockKeyhole,
  Search,
  Timer,
} from "lucide-react-native";
import { useScreenDialog } from "../src/Dialog";
import { Account, api, message, RequestError, assertOwner } from "../src/api";
import {
  destinations,
  savedDuration,
  timeline,
  labels,
  clock,
  when,
  type Draft,
  type Member,
  type Services,
  type User,
  type Conversation,
  type Local,
} from "../src/model";
import { useSpaces, SpaceSwitch } from "../src/Space";
import { audience, fallbackNotice, statusText, filtered } from "../src/sharing";
import {
  entries,
  send,
  recordingError,
  exportBusy,
  type Transfer,
} from "../src/outbox";
import { localNotice, listScope } from "../src/recordingView";
import { normalizedTitle } from "../src/topic";
import { LocalReview, transferLabel } from "../src/LocalReview";
import { Button, Fire, Scene, Wordmark, QuietLink, c, s } from "../src/ui";
import { Ritual, Setup } from "../src/Ritual";
import Settings from "../src/Settings";
import Review from "../src/Review";

const Login = observer(function Login() {
  const account = useService(Account);
  const [pin, setPin] = useState("");
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 730 || fontScale > 1.2;
  const coverWidth = Math.min(width - 68, 376);
  const coverHeight = Math.min(
    coverWidth * 1.045,
    height * (compact ? 0.32 : 0.405),
  );
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        s.page,
        {
          flexGrow: 1,
          paddingTop: compact ? 14 : 30,
          paddingBottom: 22,
          gap: 0,
          alignItems: "center",
        },
      ]}
    >
      <Wordmark size={29} />
      {!account.manual && (
        <View
          style={{
            width: coverWidth,
            height: coverHeight,
            marginTop: compact ? 22 : 38,
            marginBottom: compact ? 18 : 34,
            borderTopLeftRadius: Math.min(coverWidth / 2, coverHeight - 12),
            borderTopRightRadius: Math.min(coverWidth / 2, coverHeight - 12),
            borderBottomLeftRadius: 12,
            borderBottomRightRadius: 12,
            overflow: "hidden",
            backgroundColor: c.sky,
          }}
        >
          <Scene kind="login" height={coverHeight} />
        </View>
      )}
      <Text
        accessibilityRole="header"
        style={[
          s.title,
          s.serif,
          {
            fontSize: compact ? 26 : 30,
            lineHeight: 42,
            textAlign: "center",
            letterSpacing: 1.4,
            marginTop: account.manual ? 28 : 0,
          },
        ]}
      >
        {account.manual ? "输入登录码" : "留一点时间给彼此"}
      </Text>
      <Text style={[s.body, s.muted, { textAlign: "center", marginTop: 10 }]}>
        {account.manual
          ? "请填入浏览器显示的 8 位数字"
          : "先静心十分钟，再听听彼此的心里话。"}
      </Text>
      <View
        style={{
          width: "100%",
          gap: 16,
          marginTop: account.manual ? 26 : "auto",
          paddingTop: 24,
        }}
      >
        {!!account.error && (
          <Text accessibilityRole="alert" style={[s.note, { color: c.danger }]}>
            {account.error}
          </Text>
        )}
        {account.manual ? (
          <View style={{ gap: 16 }}>
            <TextInput
              accessibilityLabel="登录码"
              style={[
                s.input,
                s.num,
                {
                  fontSize: 26,
                  textAlign: "center",
                  letterSpacing: width < 350 ? 3 : 6,
                },
              ]}
              keyboardType="number-pad"
              maxLength={8}
              placeholder="········"
              placeholderTextColor={c.placeholder}
              value={pin}
              onChangeText={(v) => setPin(v.replace(/[^0-9]/g, ""))}
            />
            <Button
              label="完成登录"
              onPress={() => void account.enterCode(pin)}
              disabled={pin.length !== 8}
              loading={account.busy}
            />
            <View style={s.center}>
              <QuietLink
                label="重新登录"
                onPress={() => {
                  if (!account.busy) {
                    setPin("");
                    account.cancelLogin();
                  }
                }}
              />
            </View>
          </View>
        ) : (
          <Button
            label="使用统一账号登录"
            icon={ArrowRight}
            iconEnd
            loading={account.busy}
            onPress={() => void account.login()}
          />
        )}
        <View style={[s.row, s.center, { gap: 6 }]}>
          <LockKeyhole size={14} color={c.soft} />
          <Text style={[s.note, { flexShrink: 1 }]}>
            录音前可选择个人或共同空间
          </Text>
        </View>
      </View>
    </ScrollView>
  );
});

function Entry({
  row,
  pending,
  transfer,
  fallback,
  home,
  all,
  open,
}: {
  row: Conversation;
  pending?: Local;
  transfer?: Transfer;
  fallback: boolean;
  home: boolean;
  all: boolean;
  open: (id: string) => void;
}) {
  const day = new Date(row.startedAt);
  const year = day.getFullYear();
  const currentYear = year === new Date().getFullYear();
  const notice = localNotice(pending, transfer);
  const needsReview = !!notice;
  const scopeLabel = listScope(row, all, fallback);
  const audienceLabel = all ? scopeLabel : listScope(row, true, fallback);
  const duration = clock(row.durationMs / 1000);
  const status = pending
    ? transferLabel(pending, transfer)
    : statusText(row, labels[row.status]);
  const stateLabel =
    needsReview &&
    pending?.state === "recovered" &&
    !pending.gap &&
    !pending.cloudMissing &&
    !transfer
      ? "本机找回"
      : status;
  const alert =
    needsReview ||
    fallback ||
    ["failed", "needs_speech", "needs_model"].includes(row.status);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        normalizedTitle(row.title),
        when(row.startedAt),
        savedDuration(row.durationMs),
        audienceLabel,
        status,
        notice,
      ]
        .filter(Boolean)
        .join("，")}
      onPress={() => open(row.id)}
      style={({ pressed }) => [
        s.row,
        {
          gap: 14,
          minHeight: home ? 72 : 80,
          paddingVertical: 12,
          opacity: pressed ? 0.62 : 1,
        },
        needsReview && {
          backgroundColor: c.cream,
          marginHorizontal: -10,
          paddingHorizontal: 10,
          borderRadius: 15,
        },
      ]}
    >
      <View style={[s.center, { minWidth: 39, gap: 2 }]} accessible={false}>
        <Text
          maxFontSizeMultiplier={1.3}
          style={[
            s.serif,
            {
              fontSize: 24,
              lineHeight: 28,
              color: needsReview ? c.warm : c.primary,
            },
          ]}
        >
          {String(day.getDate()).padStart(2, "0")}
        </Text>
        <Text
          maxFontSizeMultiplier={1.3}
          style={[
            s.note,
            {
              fontSize: 12,
              lineHeight: 16,
              color: needsReview ? c.warm : c.soft,
            },
          ]}
        >
          {day.getMonth() + 1} 月
        </Text>
      </View>
      <View style={[s.grow, { gap: 3 }]}>
        <Text
          style={[s.body, s.bold, { fontSize: 16 }]}
          numberOfLines={home ? 1 : 2}
        >
          {normalizedTitle(row.title)}
        </Text>
        <View style={[s.row, { gap: 5, rowGap: 1, flexWrap: "wrap" }]}>
          <View style={[s.row, { gap: 5 }]}>
            <Clock3 size={13} color={c.soft} />
            <Text style={[s.note, s.num, { fontSize: 12.5, lineHeight: 20 }]}>
              {!currentYear && year + " 年 · "}
              {duration}
            </Text>
          </View>
          <Text
            style={[
              s.note,
              { fontSize: 12.5, lineHeight: 20, maxWidth: "100%" },
            ]}
          >
            · {scopeLabel}
          </Text>
          <Text
            style={[
              s.note,
              { fontSize: 12.5, lineHeight: 20, maxWidth: "100%" },
              !!alert && { color: c.warm },
            ]}
          >
            · {stateLabel}
          </Text>
        </View>
        {!!notice && (
          <View style={[s.row, { gap: 5 }]}>
            <HardDrive size={14} color={c.warm} />
            <Text style={[s.note, { color: c.warm, flexShrink: 1 }]}>
              {notice}
            </Text>
          </View>
        )}
      </View>
      <ChevronRight color={needsReview ? c.warm : c.soft} size={17} />
    </Pressable>
  );
}
type Screen = "home" | "history" | "settings" | "setup" | "ritual" | "review";
function Home({
  user,
  logout,
  expired,
}: {
  user: User;
  logout: () => void;
  expired: boolean;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 730 || fontScale > 1.2;
  const [screen, setScreen] = useState<Screen>("home");
  const showDialog = useScreenDialog(screen);
  const [previous, setPrevious] = useState<Screen>("home");
  const [section, setSection] = useState<
    "family" | "ai" | "speech" | "space"
  >();
  const [returnTo, setReturn] = useState<Screen>("home");
  const [remote, setRemote] = useState<Conversation[]>([]);
  const [local, setLocal] = useState<Local[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [cfg, setCfg] = useState<Services | null>(null);
  const [draft, setDraft] = useState<{
    draft: Draft;
    auto: boolean;
    notice: string;
  }>();
  const [setupDraft, setSetupDraft] =
    useState<Pick<Draft, "memberIds" | "title">>();
  const [detail, setDetail] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [transfers, setTransfers] = useState<
    Record<string, Transfer | undefined>
  >({});
  const inFlight = useRef(new Set<string>());
  const held = useRef(new Set<string>());
  const [syncIssue, setSyncIssue] = useState("");
  const spaces = useSpaces(user.id);
  const [all, setAll] = useState(false);
  const [privateFallback, setPrivateFallback] = useState<string[]>([]);
  const latestList = useRef(0);
  const clearShared = () => {
    latestList.current++;
    setRemote([]);
    setPrivateFallback([]);
    void cloudList();
  };
  const fallback = (id: string) => {
    void spaces.refresh();
    setPrivateFallback((old) => (old.includes(id) ? old : [...old, id]));
  };
  const working = useRef(false);
  const first = useRef(true);
  const current = useRef(screen);
  current.current = screen;
  const localSeq = useRef(0);
  const localList = async () => {
    const sequence = ++localSeq.current;
    const rows = await entries(user.id, first.current);
    first.current = false;
    if (sequence === localSeq.current && current.current !== "ritual")
      setLocal(rows);
    return rows;
  };
  const refreshLocal = () =>
    void localList().catch((e) =>
      setSyncIssue(recordingError(e, "暂时无法检查本机录音，请稍后重试。")),
    );
  const cloudList = async () => {
    const req = ++latestList.current;
    try {
      assertOwner(user.id);
      const records = await api<Conversation[]>("/api/conversations?shared=1");
      assertOwner(user.id);
      if (req !== latestList.current) return;
      setRemote(records);
      setOffline(false);
    } catch {
      if (req !== latestList.current) return;
      setRemote((rows) => rows.filter((r) => !r.readOnly));
      setOffline(true);
    }
  };
  const submit = async (row: Local, confirmedDuration?: number) => {
    const { id } = row;
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    held.current.delete(id);
    const notify = (next?: Transfer) => {
      if (next?.stage === "upload" && row.state === "recovered") {
        setLocal((rows) =>
          rows.map((r) =>
            r.id === id ? { ...r, state: "pending", attempted: true } : r,
          ),
        );
      }
      setTransfers((old) => {
        const prior = old[id];
        if (
          next?.stage === "export" &&
          prior?.stage === "export" &&
          Math.floor(next.fraction * 100) === Math.floor(prior.fraction * 100)
        )
          return old;
        return { ...old, [id]: next };
      });
    };
    notify({ stage: "checking" });
    try {
      const result = await send(
        user.id,
        id,
        confirmedDuration,
        notify,
        !!row.cloudMissing && !!confirmedDuration,
      );
      if (fallbackNotice(row, result)) fallback(id);
      notify();
      if (result) {
        latestList.current++;
        setRemote((old) => [result, ...old.filter((r) => r.id !== id)]);
      }
    } catch (e) {
      const manual = e instanceof RequestError && e.status === 422;
      if (manual) held.current.add(id);
      const reason = message(e);
      notify({ stage: "error", message: reason, manual });
      return reason;
    } finally {
      inFlight.current.delete(id);
      refreshLocal();
    }
  };
  const preparingCapture = () =>
    current.current === "ritual" || current.current === "setup";
  const sync = async (manual = false) => {
    if (working.current || current.current === "ritual") return;
    working.current = true;
    if (manual) setLoading(true);
    try {
      const rows = await localList();
      assertOwner(user.id);
      const network = Promise.all([
        cloudList(),
        api<Member[]>("/api/members")
          .then(setMembers)
          .catch(() => {}),
        api<Services>("/api/settings")
          .then(setCfg)
          .catch(() => setCfg(null)),
      ]);
      let issue = "";
      for (const r of rows) {
        if (preparingCapture() || AppState.currentState !== "active") break;
        if (!["pending", "deleting"].includes(r.state)) continue;
        if (!manual && held.current.has(r.id) && r.state !== "deleting")
          continue;
        const problem = await submit(r);
        if (problem) issue = problem;
      }
      await network;
      if (rows.some((r) => r.state === "deleting" || r.state === "pending"))
        void cloudList();
      setSyncIssue(issue);
      if (manual && issue) showDialog("等待同步", issue);
    } catch (e) {
      setSyncIssue(recordingError(e, "暂时无法检查本机录音，请下拉重试。"));
    } finally {
      working.current = false;
      setLoading(false);
    }
  };
  useEffect(() => {
    if (["ritual", "setup", "settings"].includes(screen)) return;
    void spaces.refresh();
    void sync();
    const tick = setInterval(() => {
      if (AppState.currentState === "active") void sync();
    }, 30000);
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") void sync();
    });
    return () => {
      clearInterval(tick);
      app.remove();
    };
  }, [screen]);
  useEffect(() => {
    if (screen === "ritual") return;
    if (expired) {
      logout();
      return;
    }
    if (screen === "settings") return;
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "home") return false;
      setScreen(screen === "review" ? previous : "home");
      return true;
    });
    return () => handler.remove();
  }, [screen, previous, expired]);
  const settings = (initial?: "family" | "ai" | "speech" | "space") => {
    setSection(initial);
    setReturn(initial ? screen : "home");
    setScreen("settings");
  };
  const closeSettings = () => {
    setScreen(returnTo);
    void api<Member[]>("/api/members")
      .then(setMembers)
      .catch(() => {});
    void api<Services>("/api/settings")
      .then(setCfg)
      .catch(() => setCfg(null));
  };
  const open = (id: string) => {
    setPrevious(screen === "history" ? "history" : "home");
    setDetail(id);
    setScreen("review");
  };
  const list = filtered(
    timeline(local, remote),
    spaces.active?.id ?? null,
    screen === "history" && all,
  );
  const home = screen === "home";
  const d = new Date();
  const shown = home
    ? list.slice(0, 2)
    : list.filter((row) =>
        (normalizedTitle(row.title) + when(row.startedAt)).includes(
          query.trim(),
        ),
      );
  const exporting = exportBusy(transfers);
  const selectedLocal = local.find((r) => r.id === detail);
  const transfer = transfers[detail];
  const backups = local.filter(
    (row) =>
      home &&
      !shown.some((item) => item.id === row.id) &&
      !!localNotice(row, transfers[row.id]),
  );
  if (screen === "setup")
    return (
      <Setup
        spaces={spaces}
        manageSpace={(title, memberIds) => {
          setSetupDraft({ title, memberIds });
          settings("space");
        }}
        members={members}
        services={cfg}
        initial={setupDraft}
        family={(title, memberIds) => {
          setSetupDraft({ title, memberIds });
          settings("family");
        }}
        back={() => setScreen("home")}
        begin={(data, auto) => {
          if (exporting) {
            showDialog("正在导出上一场", "请等本机导出完成后再开始录音。");
            return false;
          }
          setDraft({
            draft: data,
            auto,
            notice: audience(data) + " " + destinations(cfg),
          });
          setScreen("ritual");
          return true;
        }}
      />
    );
  if (screen === "ritual" && draft)
    return (
      <Ritual
        userId={user.id}
        {...draft}
        back={() => setScreen("home")}
        onSaved={(r) => {
          localSeq.current++;
          if (r.state === "pending" && AppState.currentState === "active")
            void submit(r);
          setLocal((old) => [r, ...old.filter((v) => v.id !== r.id)]);
          open(r.id);
        }}
      />
    );
  if (screen === "review" && selectedLocal?.native)
    return (
      <LocalReview
        key={detail}
        userId={user.id}
        row={selectedLocal}
        transfer={transfer}
        submit={(duration) => void submit(selectedLocal, duration)}
        back={() => setScreen(previous)}
        changed={() => {
          refreshLocal();
          void cloudList();
        }}
      />
    );
  if (screen === "review")
    return (
      <Review
        key={detail}
        id={detail}
        spaces={spaces}
        fallbackPrivate={privateFallback.includes(detail)}
        userId={user.id}
        members={members}
        local={selectedLocal}
        submit={(ms) => selectedLocal && void submit(selectedLocal, ms)}
        transfer={transfer}
        back={() => setScreen(previous)}
        changed={() => {
          refreshLocal();
          void cloudList();
        }}
        topicChanged={({ id, title, spaceId, spaceName, updatedAt }) => {
          // Update cached rows before returning to a filtered list. cloudList
          // advances latestList synchronously, invalidating pre-edit requests.
          setRemote((rows) =>
            rows.map((row) =>
              row.id === id
                ? { ...row, title, spaceId, spaceName, updatedAt }
                : row,
            ),
          );
          void cloudList();
        }}
        settings={settings}
      />
    );
  return (
    <View style={s.grow}>
      {screen === "settings" ? (
        <Settings
          spaces={spaces}
          onSpaceChange={clearShared}
          onClose={closeSettings}
          onSignOut={logout}
          user={user}
          initialSection={section}
        />
      ) : (
        <ScrollView
          key={screen}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            s.page,
            { paddingTop: home ? 11 : 16, gap: 0, paddingBottom: 22 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => {
                void spaces.refresh();
                void sync(true);
              }}
              colors={[c.primary]}
            />
          }
        >
          {home ? (
            <>
              <View
                style={[
                  s.between,
                  { minHeight: 40, flexWrap: "wrap", rowGap: 5 },
                ]}
              >
                <Wordmark size={compact ? 23 : 25} />
                <Text style={[s.note, { letterSpacing: 0.4 }]}>
                  {d.getMonth() + 1} 月 {d.getDate()} 日 · 周
                  {"日一二三四五六"[d.getDay()]}
                </Text>
              </View>
              <View
                style={{
                  marginTop: compact ? 10 : 15,
                  borderRadius: 18,
                  overflow: "hidden",
                  backgroundColor: c.sky,
                }}
              >
                <Scene
                  kind="home"
                  height={Math.min(
                    ((width - 48) * 9) / 16,
                    height *
                      (height / fontScale < 565
                        ? 0.125
                        : compact
                          ? 0.19
                          : 0.245),
                  )}
                />
              </View>
              <Text
                accessibilityRole="header"
                style={[
                  s.title,
                  s.serif,
                  {
                    marginTop: compact ? 10 : 19,
                    fontSize: compact ? 26 : 31,
                    lineHeight: compact ? 34 : 42,
                    letterSpacing: 1.2,
                  },
                ]}
              >
                慢慢说，慢慢听
              </Text>
              <Text style={[s.body, s.muted, { marginTop: 4 }]}>
                各自静心十分钟，再聊聊今天的心事。
              </Text>
              <View style={{ marginTop: compact ? 8 : 14, marginBottom: 11 }}>
                <SpaceSwitch spaces={spaces} manage={() => settings("space")} />
              </View>
              <Button
                label={exporting ? "上一场正在导出…" : "开始一次围炉"}
                disabled={exporting}
                icon={Timer}
                onPress={() => {
                  setSetupDraft(undefined);
                  setScreen("setup");
                }}
              />
              {backups.map((row) => (
                <Pressable
                  accessibilityRole="button"
                  key={row.id}
                  style={({ pressed }) => [
                    s.row,
                    {
                      backgroundColor: c.cream,
                      padding: 14,
                      borderRadius: 15,
                      marginTop: 14,
                      opacity: pressed ? 0.65 : 1,
                    },
                  ]}
                  onPress={() => open(row.id)}
                >
                  <HardDrive size={18} color={c.warm} />
                  <View style={s.grow}>
                    <Text style={[s.body, s.bold]}>
                      {row.state === "recovered" ? "本机找回 " : "本机保留 "}
                      {savedDuration(row.durationMs)}
                    </Text>
                    <Text style={s.note} numberOfLines={2}>
                      {normalizedTitle(row.title)} · {when(row.startedAt)}
                    </Text>
                    <Text style={[s.note, { color: c.warm }]}>
                      {localNotice(row, transfers[row.id])}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={c.warm} />
                </Pressable>
              ))}
              <View style={[s.between, { marginTop: compact ? 12 : 22 }]}>
                <Text
                  accessibilityRole="header"
                  style={[
                    s.heading,
                    s.serif,
                    { fontSize: 21, lineHeight: 30, flexShrink: 1 },
                  ]}
                >
                  最近的对话
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setScreen("history")}
                  style={({ pressed }) => [
                    s.row,
                    { gap: 3, minHeight: 44, opacity: pressed ? 0.6 : 1 },
                  ]}
                >
                  <Text style={[s.note, { color: c.primary }]}>查看全部</Text>
                  <ChevronRight size={15} color={c.primary} />
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <View style={[s.between, { flexWrap: "wrap", marginBottom: 14 }]}>
                <Text
                  accessibilityRole="header"
                  style={[s.title, s.serif, { fontSize: 28, lineHeight: 40 }]}
                >
                  对话回顾
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={all ? "只看当前空间" : "查看全部空间"}
                  onPress={() => setAll(!all)}
                  style={({ pressed }) => [
                    s.row,
                    { gap: 6, minHeight: 44, opacity: pressed ? 0.6 : 1 },
                  ]}
                >
                  <Layers size={17} color={c.primary} />
                  <Text
                    style={[
                      s.body,
                      { color: c.primary, fontSize: 14, fontWeight: "500" },
                    ]}
                  >
                    {all ? "当前空间" : "全部空间"}
                  </Text>
                </Pressable>
              </View>
              {all ? (
                <Text style={s.note}>全部空间 · 包含家人分享的对话</Text>
              ) : (
                <SpaceSwitch spaces={spaces} manage={() => settings("space")} />
              )}
              <View
                style={[
                  s.row,
                  {
                    backgroundColor: c.faint,
                    borderRadius: 24,
                    paddingHorizontal: 16,
                    marginTop: 14,
                    marginBottom: 13,
                  },
                ]}
              >
                <Search color={c.soft} size={18} />
                <TextInput
                  accessibilityLabel="查找话题或日期"
                  style={[
                    s.input,
                    s.grow,
                    {
                      fontSize: 15,
                      borderBottomWidth: 0,
                      minHeight: 46,
                      paddingVertical: 9,
                      paddingHorizontal: 0,
                      backgroundColor: "transparent",
                    },
                  ]}
                  value={query}
                  onChangeText={setQuery}
                  placeholder="查找话题或日期"
                  placeholderTextColor={c.soft}
                />
              </View>
            </>
          )}
          {remote.some(
            (row) => !row.spaceId && privateFallback.includes(row.id),
          ) && (
            <Text style={[s.note, { color: c.warm, marginVertical: 8 }]}>
              原空间已失效，相关录音已保存到个人空间，仅你可见。
            </Text>
          )}
          {offline && (
            <Text style={[s.note, { color: c.warm, marginVertical: 8 }]}>
              暂时连不上云端。正常保存的录音会在联网后补传，找回的录音需手动确认。
            </Text>
          )}
          {!!syncIssue && (
            <Text style={[s.note, { color: c.warm, marginVertical: 8 }]}>
              同步未完成。{syncIssue} 下拉可重试。
            </Text>
          )}
          {local.some((r) => r.state === "deleting") && (
            <Text style={s.note}>部分对话等待删除，联网后会继续。</Text>
          )}
          {shown.length === 0 ? (
            <View style={[s.row, { paddingVertical: 16, gap: 14 }]}>
              <View style={{ width: home ? 75 : 94 }}>
                <Scene kind="flower" height={home ? 54 : 70} />
              </View>
              <View style={s.grow}>
                <Text style={[s.body, s.bold]}>
                  {list.length ? "没有符合的话题" : "等一场好好聊聊"}
                </Text>
                <Text style={s.note}>
                  {list.length
                    ? "换个关键词试试"
                    : "聊过的事、说好的约定，都会留在这里。"}
                </Text>
              </View>
            </View>
          ) : (
            shown.map((row, index) => {
              const pending = local.find((r) => r.id === row.id);
              return (
                <React.Fragment key={row.id}>
                  {index > 0 && <View style={s.rule} />}
                  <Entry
                    row={row}
                    transfer={transfers[row.id]}
                    pending={pending}
                    fallback={
                      !row.spaceId &&
                      privateFallback.includes(row.id) &&
                      !pending
                    }
                    home={home}
                    all={!home && all}
                    open={open}
                  />
                </React.Fragment>
              );
            })
          )}
        </ScrollView>
      )}
      <View
        style={[
          s.between,
          {
            backgroundColor: c.paper,
            borderTopWidth: 1,
            borderColor: c.line,
            minHeight: 68,
            paddingHorizontal: 10,
            paddingVertical: 5,
          },
        ]}
      >
        {(
          [
            ["home", "围炉", House],
            ["history", "回顾", BookOpen],
            ["settings", "我的", UserRound],
          ] as const
        ).map(([key, text, Icon]) => {
          const active = screen === key;
          const color = active ? c.primary : c.soft;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => (key === "settings" ? settings() : setScreen(key))}
              style={({ pressed }) => [
                s.center,
                { flex: 1, minHeight: 56, gap: 4, opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <Icon
                color={color}
                size={22}
                strokeWidth={active ? 2 : 1.7}
                fill={active ? c.tint : "none"}
              />
              <Text
                style={{
                  color,
                  fontSize: 12,
                  fontWeight: active ? "700" : "500",
                  letterSpacing: 0.25,
                }}
              >
                {text}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const Root = observer(function Root() {
  const account = useService(Account);
  useEffect(() => {
    void account.restore();
  }, [account]);
  if (!account.ready)
    return (
      <View style={[s.center, s.grow]}>
        <Fire width={68} />
        <ActivityIndicator color={c.primary} style={{ marginTop: 16 }} />
      </View>
    );
  if (!account.user) return <Login />;
  return (
    <Home
      key={account.user.id}
      user={account.user}
      expired={account.expired}
      logout={() => void account.logout()}
    />
  );
});
export default bindServices(Root, [Account]);

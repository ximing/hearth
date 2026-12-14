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
  CircleUserRound,
  Clock3,
  Flame,
  Leaf,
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
import {
  audience,
  fallbackNotice,
  ownership,
  statusText,
  filtered,
} from "../src/sharing";
import {
  entries,
  send,
  recordingError,
  exportBusy,
  type Transfer,
} from "../src/outbox";
import { LocalReview, transferLabel } from "../src/LocalReview";
import { Breath, Button, Fire, Landscape, QuietLink, c, s } from "../src/ui";
import { Ritual, Setup } from "../src/Ritual";
import Settings from "../src/Settings";
import Review from "../src/Review";

const Login = observer(function Login() {
  const account = useService(Account);
  const [pin, setPin] = useState("");
  const { height } = useWindowDimensions();
  return (
    <ScrollView
      contentContainerStyle={[
        s.page,
        {
          flexGrow: 1,
          justifyContent: "space-between",
          paddingTop: 32,
          paddingBottom: 30,
        },
      ]}
    >
      <View style={[s.row, s.center]}>
        <Fire width={27} />
        <Text
          style={{
            fontWeight: "700",
            letterSpacing: 3,
            color: c.ink,
            fontSize: 18,
          }}
        >
          围炉
        </Text>
        <Text style={[s.label, { letterSpacing: 3 }]}>HEARTH</Text>
      </View>
      <View style={{ gap: 22 }}>
        <Breath>
          <Landscape height={Math.min(268, height * 0.32)} />
        </Breath>
        <View style={{ gap: 12, alignItems: "center" }}>
          <Text style={[s.title, { fontSize: 29 }]}>留一点时间给彼此</Text>
          <Text
            style={[s.body, s.muted, { textAlign: "center", lineHeight: 26 }]}
          >
            先安静十分钟，再听听家人的心里话。{"\n"}
            让每一次交谈，都能被好好记住。
          </Text>
        </View>
      </View>
      <View style={{ gap: 16 }}>
        {!!account.error && (
          <Text style={[s.note, { color: c.warm }]}>{account.error}</Text>
        )}
        {account.manual ? (
          <View style={{ gap: 12 }}>
            <Text style={[s.body, s.bold]}>输入浏览器显示的 8 位登录码</Text>
            <TextInput
              accessibilityLabel="登录码"
              style={[
                s.input,
                { fontSize: 26, textAlign: "center", letterSpacing: 6 },
              ]}
              keyboardType="number-pad"
              maxLength={8}
              placeholder="· · · · · · · ·"
              placeholderTextColor={c.soft}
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
          <>
            {" "}
            <Button
              label="使用统一账号登录"
              icon={ArrowRight}
              loading={account.busy}
              onPress={() => void account.login()}
            />
          </>
        )}
        <View style={[s.row, s.center]}>
          <LockKeyhole size={14} color={c.soft} />
          <Text style={s.note}>录音前可选择个人或共同空间</Text>
        </View>
      </View>
    </ScrollView>
  );
});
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
        (row.title + when(row.startedAt)).includes(query.trim()),
      );
  const exporting = exportBusy(transfers);
  const selectedLocal = local.find((r) => r.id === detail);
  const transfer = transfers[detail];
  const backups = local.filter(
    (row) =>
      row.state === "recovered" ||
      (row.state === "pending" &&
        (row.gap || transfers[row.id]?.stage === "error")),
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
            return;
          }
          setDraft({
            draft: data,
            auto,
            notice: audience(data) + " " + destinations(cfg),
          });
          setScreen("ritual");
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
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[s.page, { paddingTop: 19 }]}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => {
                void spaces.refresh();
                void sync(true);
              }}
              colors={[c.warm]}
            />
          }
        >
          {home ? (
            <>
              <View style={s.between}>
                <View style={s.row}>
                  <Fire width={27} />
                  <Text style={[s.heading, { fontSize: 21, letterSpacing: 2 }]}>
                    围炉
                  </Text>
                  <Text style={s.label}>HEARTH</Text>
                </View>
                <Text style={s.note}>
                  {d.getMonth() + 1} 月 {d.getDate()} 日 · 周
                  {"日一二三四五六"[d.getDay()]}
                </Text>
              </View>
              <SpaceSwitch spaces={spaces} manage={() => settings("space")} />
              {backups.map((row) => (
                <Pressable
                  accessibilityRole="button"
                  key={row.id}
                  style={[s.card, s.row, { backgroundColor: c.light }]}
                  onPress={() => open(row.id)}
                >
                  <LockKeyhole size={18} color={c.warm} />
                  <View style={s.grow}>
                    <Text style={[s.body, s.bold]}>
                      {row.state === "recovered" ? "本机找回 " : "本机保留 "}
                      {savedDuration(row.durationMs)}
                    </Text>
                    <Text style={s.note} numberOfLines={1}>
                      {row.title} · {when(row.startedAt)}
                    </Text>
                    <Text style={s.note}>
                      {row.cloudMissing
                        ? "云端找不到原会话，已停止自动上传"
                        : row.gap
                          ? "原声有缺口，可分段试听"
                          : row.state === "recovered"
                            ? "仅保存在这台设备，点此回听并确认"
                            : "尚未同步完成，点此检查"}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={c.warm} />
                </Pressable>
              ))}
              <View
                style={{
                  backgroundColor: "#F4EDDF",
                  borderRadius: 30,
                  paddingHorizontal: 20,
                  paddingBottom: 20,
                  paddingTop: 19,
                  gap: 7,
                }}
              >
                <Text style={[s.title, { fontSize: 27, textAlign: "center" }]}>
                  坐下来，聊一会儿
                </Text>
                <Text style={[s.note, { textAlign: "center" }]}>
                  各自静心十分钟，然后轮流说与听。
                </Text>
                <Breath>
                  <Landscape height={186} />
                </Breath>
                <Button
                  label={exporting ? "上一场正在导出…" : "开始一次围炉"}
                  disabled={exporting}
                  icon={Timer}
                  onPress={() => {
                    setSetupDraft(undefined);
                    setScreen("setup");
                  }}
                />
              </View>
              <View style={s.between}>
                <Text style={s.heading}>最近的对话</Text>
                <QuietLink
                  label="查看全部"
                  onPress={() => setScreen("history")}
                />
              </View>
            </>
          ) : (
            <>
              <View style={s.between}>
                <Text style={s.title}>对话回顾</Text>
                <QuietLink
                  label={all ? "当前空间" : "全部空间"}
                  onPress={() => setAll(!all)}
                />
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
                    borderRadius: 18,
                    paddingHorizontal: 14,
                  },
                ]}
              >
                <Search color={c.soft} size={19} />
                <TextInput
                  style={[
                    s.input,
                    s.grow,
                    { fontSize: 15, borderBottomWidth: 0 },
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
            <Text style={[s.note, { color: c.warm }]}>
              原空间已失效，相关录音已保存到个人空间，仅你可见。
            </Text>
          )}
          {offline && (
            <Text style={[s.note, { color: c.warm }]}>
              暂时连不上云端。正常保存的录音会在联网后补传，找回的录音需手动确认。
            </Text>
          )}
          {!!syncIssue && (
            <Text style={[s.note, { color: c.warm }]}>
              同步未完成。{syncIssue} 下拉可重试。
            </Text>
          )}
          {local.some((r) => r.state === "deleting") && (
            <Text style={s.note}>部分对话等待删除，联网后会继续。</Text>
          )}
          {shown.length === 0 ? (
            <View
              style={[s.row, { paddingVertical: 16, paddingHorizontal: 4 }]}
            >
              <View
                style={[
                  s.center,
                  {
                    width: 52,
                    height: 52,
                    borderRadius: 26,
                    backgroundColor: c.leaf,
                  },
                ]}
              >
                <Leaf color={c.green} size={23} />
              </View>
              <View style={s.grow}>
                <Text style={[s.body, s.bold]}>
                  {list.length ? "没有符合的话题" : "等一场好好聊聊"}
                </Text>
                <Text style={s.note}>
                  {list.length
                    ? "换个关键词试试"
                    : "原声、对话和约定都会留在这里。"}
                </Text>
              </View>
            </View>
          ) : (
            shown.map((row) => {
              const pending = local.find((r) => r.id === row.id);
              return (
                <Pressable
                  key={row.id}
                  accessibilityRole="button"
                  onPress={() => open(row.id)}
                  style={({ pressed }) => [
                    s.row,
                    {
                      paddingBottom: 15,
                      borderBottomWidth: 1,
                      borderColor: c.line,
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      s.center,
                      {
                        backgroundColor: c.card,
                        borderRadius: 15,
                        paddingVertical: 8,
                        width: 49,
                        borderWidth: 1,
                        borderColor: c.line,
                      },
                    ]}
                  >
                    <Text style={[s.heading, { fontWeight: "500" }]}>
                      {new Date(row.startedAt).getDate()}
                    </Text>
                    <Text style={{ fontSize: 11, color: c.warm }}>
                      {new Date(row.startedAt).getMonth() + 1} 月
                    </Text>
                  </View>
                  <View style={s.grow}>
                    <Text style={[s.body, s.bold]} numberOfLines={1}>
                      {row.title}
                    </Text>
                    <View style={[s.row, { gap: 5 }]}>
                      <Clock3 color={c.soft} size={12} />
                      <Text style={s.note}>
                        {clock(row.durationMs / 1000)} ·{" "}
                        {pending
                          ? transferLabel(pending, transfers[pending.id])
                          : statusText(row, labels[row.status])}
                      </Text>
                    </View>
                    <Text
                      style={[
                        s.note,
                        { color: row.spaceId ? c.green : c.soft },
                      ]}
                      numberOfLines={2}
                    >
                      {!row.spaceId &&
                      privateFallback.includes(row.id) &&
                      !pending
                        ? "空间已失效 · 仅自己可见"
                        : ownership(row, !!pending)}
                    </Text>
                  </View>
                  <ChevronRight color={c.soft} size={17} />
                </Pressable>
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
            paddingVertical: 8,
            paddingHorizontal: 19,
          },
        ]}
      >
        {(
          [
            ["home", "围炉", Flame],
            ["history", "回顾", BookOpen],
            ["settings", "我的", CircleUserRound],
          ] as const
        ).map(([key, text, Icon]) => {
          const active = screen === key;
          const color = active ? c.warm : c.soft;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => (key === "settings" ? settings() : setScreen(key))}
              style={({ pressed }) => [
                s.center,
                { flex: 1, minHeight: 56, gap: 5, opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <Icon color={color} size={23} strokeWidth={active ? 2.3 : 1.7} />
              <Text
                style={{
                  color,
                  fontSize: 12,
                  fontWeight: active ? "700" : "400",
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
        <ActivityIndicator color={c.warm} />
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

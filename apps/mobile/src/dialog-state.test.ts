import { expect, it, vi } from "vitest";
import { createDialogs } from "./dialog-state";

it("dismisses on back or mask without accepting a destructive action", () => {
  const dialogs = createDialogs();
  const onPress = vi.fn();
  dialogs.show("移除成员？", "", [
    { text: "保留" },
    { text: "移除", style: "destructive", onPress },
  ]);
  expect(dialogs.dismiss()).toBe(true);
  expect(dialogs.snapshot()).toBeNull();
  expect(onPress).not.toHaveBeenCalled();
});
it("rejects stale taps and concurrent requests, consumes once before invoking", () => {
  const dialogs = createDialogs();
  const onPress = vi.fn(() => dialogs.show("已保存"));
  dialogs.show("结束并保存", "", [{ text: "确认", onPress }]);
  const first = dialogs.snapshot()!;
  dialogs.show("结束并保存");
  expect(dialogs.snapshot()).toBe(first);
  dialogs.dismiss(first, first.buttons[0]);
  dialogs.dismiss(first, first.buttons[0]);
  expect(onPress).toHaveBeenCalledOnce();
  expect(dialogs.snapshot()?.title).toBe("已保存");
});
it("routes editor errors to its own layer and drops late responses", () => {
  const dialogs = createDialogs();
  const screen = dialogs.scope(true);
  const unmount = screen.mount();
  screen.show("未能完成");
  expect(dialogs.snapshot()?.embedded).toBe(true);
  unmount();
  screen.show("迟到的错误");
  expect(dialogs.snapshot()).toBeNull();
  dialogs.show("录音中断");
  expect(dialogs.snapshot()?.embedded).toBe(false);
});

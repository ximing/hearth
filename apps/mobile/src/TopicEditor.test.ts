import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { TopicEditor } from "./TopicEditor";
import type { saveTopic } from "./topic";

let cursor = 0;
let values: unknown[] = [];
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in values))
      values[index] = typeof initial === "function" ? initial() : initial;
    return [
      values[index],
      (v: unknown) => {
        values[index] = v;
      },
    ];
  },
  useRef: (initial: unknown) => (values[cursor++] ??= { current: initial }),
}));
vi.mock("./ui", () => ({
  c: {},
  s: {},
  Button: "Button",
  IconButton: "IconButton",
}));
vi.mock("./api", () => ({ message: () => "连接失败" }));
vi.mock("lucide-react-native", () => ({ X: "X", PencilLine: "PencilLine" }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  useWindowDimensions: () => ({ width: 320, fontScale: 1.4 }),
  Modal: "Modal",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  ScrollView: "ScrollView",
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
type Control = {
  children: ReactNode;
  label: string;
  value: string;
  disabled: boolean;
  loading: boolean;
  onPress: () => void;
  onChangeText: (v: string) => void;
  onRequestClose: () => void;
};
function controls(node: ReactNode, type: string): Control[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Control>(child)) return [];
    return child.type === type
      ? [child.props]
      : controls(child.props.children, type);
  });
}
it("retains the draft after failure, ignores unchanged and duplicate saves, and lets back cancel only while idle", async () => {
  values = [];
  const close = vi.fn();
  const save = vi
    .fn<(base: string, draft: string) => ReturnType<typeof saveTopic>>()
    .mockRejectedValue(new Error("offline"));
  function render() {
    cursor = 0;
    const view = TopicEditor({ title: "原标题", space: null, save, close });
    return {
      input: controls(view, "TextInput")[0],
      button: controls(view, "Button")[1],
      back: controls(view, "Modal")[0].onRequestClose,
    };
  }
  render().input.onChangeText(" 原标题 ");
  expect(render().button.disabled).toBe(true);
  render().button.onPress();
  expect(save).not.toHaveBeenCalled();
  render().input.onChangeText("雨后散步");
  const ready = render();
  ready.button.onPress();
  ready.button.onPress();
  ready.back();
  expect(save).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(render().button.loading).toBe(true);
  await Promise.resolve();
  expect(render().input.value).toBe("雨后散步");
  expect(render().button.loading).toBe(false);
  render().back();
  expect(close).toHaveBeenCalledOnce();
});

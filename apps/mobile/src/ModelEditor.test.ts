import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ModelControl } from "./ModelEditor";
import { ModelChoice } from "./ModelChoice";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  TextInput: "TextInput",
  StyleSheet: { create: (s: object) => s },
}));
vi.mock("lucide-react-native", () => ({ X: "X" }));
vi.mock("./api", () => ({}));
vi.mock("./ui", () => ({ s: {}, c: {} }));
vi.mock("./Dialog", () => ({}));

type Props = {
  children: ReactNode;
  onPress: () => void;
  onChangeText: (value: string) => void;
  keyboardType: string;
  accessibilityLabel?: string;
  value?: string;
  editable: boolean;
  items: { label: string; value: string }[];
};
function find(el: ReactNode, type: unknown): Props | undefined {
  for (const node of Children.toArray(el)) {
    if (!isValidElement<Props>(node)) continue;
    if (node.type === type) return node.props;
    const match = find(node.props.children, type);
    if (match) return match;
  }
}

it("derives all choices, labels and defaults from a future enum", () => {
  const control = ModelControl({
    field: {
      type: "enum",
      key: "style",
      label: "风格",
      values: ["quiet", "bright"],
      labels: { quiet: "轻柔", bright: "明快" },
      defaultValue: "quiet",
      description: "",
    },
    value: "bright",
    disabled: false,
    onInput: vi.fn(),
  });
  const pick = find(control, ModelChoice)!;
  expect(pick.value).toBe("bright");
  expect(pick.items.map((item) => [item.value, item.label])).toEqual([
    ["", "自动 · 轻柔"],
    ["quiet", "轻柔"],
    ["bright", "明快"],
  ]);
  expect(find(control, "TextInput")).toBeUndefined();
});
it("exposes number constraints to screen readers and resets separately from editing", () => {
  const input = vi.fn();
  const control = ModelControl({
    field: {
      type: "integer",
      key: "width",
      label: "宽度",
      minimum: 1,
      maximum: 15,
      description: "",
    },
    value: "12",
    disabled: false,
    onInput: input,
  });
  const edit = find(control, "TextInput")!;
  expect(edit.accessibilityLabel).toContain("1 到 15");
  expect(edit.keyboardType).toBe("number-pad");
  edit.onChangeText("7");
  expect(input).toHaveBeenCalledWith("7");
  find(control, "Pressable")!.onPress();
  expect(input).toHaveBeenLastCalledWith("");
});

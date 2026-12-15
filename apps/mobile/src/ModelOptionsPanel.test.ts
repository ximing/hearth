import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ModelOptionsPanel, type ModelEdit } from "./ModelOptionsPanel";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("lucide-react-native", () => ({
  ChevronDown: "ChevronDown",
  ChevronUp: "ChevronUp",
  SlidersHorizontal: "SlidersHorizontal",
}));
vi.mock("./ui", () => ({ Button: "Button", c: {}, s: {} }));

const provider = {
  id: "p",
  label: "自定义",
  models: ["pro", "flash"],
  apiKeySet: true,
  baseUrl: "https://example.com",
  modelCapabilities: {
    flash: { protocol: "deepseek/chat", temperature: true },
    pro: { protocol: "deepseek/chat", temperature: false },
  },
  modelParameters: { flash: { temperature: 0 } },
};
type Props = {
  accessibilityLabel: string;
  accessibilityState: { expanded?: boolean };
  onPress: () => void;
  disabled?: boolean;
  children: ReactNode;
  label?: string;
};
function controls(element: ReactNode, type: string): Props[] {
  return Children.toArray(element).flatMap((node) => {
    if (!isValidElement<Props>(node)) return [];
    return node.type === type
      ? [node.props]
      : controls(node.props.children, type);
  });
}
function render(edit?: ModelEdit) {
  const props = {
    provider,
    edit,
    current: "flash",
    select: vi.fn(),
    onInput: vi.fn(),
    busy: false,
    save: vi.fn(),
    test: vi.fn(),
  };
  const element = ModelOptionsPanel(props);
  return {
    ...props,
    fields: controls(element, "TextInput"),
    clicks: controls(element, "Pressable"),
    action: controls(element, "Button")[0],
  };
}
const flash = { providerId: "p", model: "flash", text: "0" };
it("opens the active model with its saved zero value and hides inputs by default", () => {
  const closed = render();
  expect(closed.fields).toHaveLength(0);
  expect(closed.clicks[0].accessibilityState.expanded).toBe(false);
  closed.clicks[0].onPress();
  expect(closed.select).toHaveBeenCalledWith(flash);
});
it("never offers unsupported parameters and tests the chosen model only", () => {
  const pro = render({ ...flash, model: "pro", text: "" });
  expect(pro.fields).toHaveLength(0);
  pro.action.onPress();
  expect(pro.test).toHaveBeenCalledWith("pro");
  expect(pro.save).not.toHaveBeenCalled();
});
it("uses an explicit save for reset and never triggers a probe while editing", () => {
  const item = render(flash);
  expect(item.fields).toHaveLength(1);
  const reset = item.clicks.find((x) =>
    x.accessibilityLabel?.includes("恢复默认"),
  )!;
  reset.onPress();
  expect(item.onInput).toHaveBeenCalledWith({ ...flash, text: "" });
  expect(item.save).not.toHaveBeenCalled();
  const next = render({ ...flash, text: "" });
  expect(next.action.label).toBe("保存模型参数");
  next.action.onPress();
  expect(next.save).toHaveBeenCalledWith({});
  expect(next.test).not.toHaveBeenCalled();
  const invalid = render({ ...flash, text: "3" });
  expect(invalid.action.disabled).toBe(true);
  invalid.action.onPress();
  expect(invalid.save).not.toHaveBeenCalled();
});

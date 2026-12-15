import { Children, isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { TranscriptLine } from "./TranscriptLine";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  View: "View",
  Text: "Text",
  StyleSheet: { create: (s: object) => s, hairlineWidth: 0.5 },
}));
vi.mock("lucide-react-native", () => ({ Pencil: "Pencil" }));
vi.mock("./ui", () => ({
  c: { green: "green", soft: "grey", warm: "red" },
  s: { center: {} },
}));

const line = {
  id: "2",
  speaker: "A",
  memberId: null,
  startMs: 4200,
  endMs: 6730,
  text: "好呀。",
};
const props = {
  line,
  speaker: { name: "清禾", index: 0 },
  time: "00:04",
  active: true,
};
function controls(el: ReactElement<{ children: React.ReactNode }>) {
  return Children.toArray(el.props.children).filter(
    (
      entry,
    ): entry is ReactElement<{
      accessibilityRole: string;
      accessibilityLabel: string;
      accessibilityState: { selected: boolean };
      onPress: () => void;
    }> => isValidElement(entry) && entry.type === "Pressable",
  );
}

it("keeps playback and editing in separate tap targets and announces the active speaker", () => {
  const listen = vi.fn(),
    correct = vi.fn();
  const [play, edit] = controls(TranscriptLine({ ...props, listen, correct }));
  expect(play.props.accessibilityRole).toBe("button");
  expect(play.props.accessibilityLabel).toContain("00:04，清禾，好呀。");
  expect(play.props.accessibilityState.selected).toBe(true);
  play.props.onPress();
  expect(listen).toHaveBeenCalledWith(line);
  expect(correct).not.toHaveBeenCalled();
  edit.props.onPress();
  expect(correct).toHaveBeenCalledWith(line, "line");
  expect(listen).toHaveBeenCalledOnce();
});

it("shared read-only lines expose only playback", () => {
  const actions = controls(
    TranscriptLine({ ...props, active: false, listen: vi.fn() }),
  );
  expect(actions).toHaveLength(1);
  expect(actions[0].props.accessibilityState.selected).toBe(false);
});

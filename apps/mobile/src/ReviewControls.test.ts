import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { Playback } from "./Playback";
import { SummaryNotes } from "./SummaryNotes";

let open: unknown;
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: (fn: () => unknown) => fn(),
  useRef: (current: number) => ({ current }),
  useState: () => [
    open,
    (value: unknown) => {
      open = value;
    },
  ],
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  View: "View",
  Text: "Text",
}));
vi.mock("lucide-react-native", () => ({
  Play: "Play",
  Pause: "Pause",
  AudioLines: "AudioLines",
}));
vi.mock("./ui", () => ({ c: {}, s: {} }));

type Control = {
  children: ReactNode;
  accessibilityLabel: string;
  accessibilityRole: string;
  accessibilityValue: { now: number };
  accessibilityState: { expanded: boolean };
  onPress: (event?: { nativeEvent: { locationX: number } }) => void;
  onLayout: (event: { nativeEvent: { layout: { width: number } } }) => void;
  onAccessibilityAction: (event: {
    nativeEvent: { actionName: string };
  }) => void;
};
function targets(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Control>(child)) return [];
    return child.type === "Pressable"
      ? [child.props]
      : targets(child.props.children);
  });
}
const line = {
  id: "a",
  startMs: 1500,
  endMs: 3000,
  text: "去花市。",
  speaker: "a",
  memberId: null,
};
it("exposes only valid citations, expands with playback and collapses without a second playback", () => {
  const listen = vi.fn();
  const render = () =>
    targets(
      SummaryNotes({
        summary: {
          views: [{ text: "周末", sentenceIds: ["missing", "a"] }],
          open: [],
          agreements: [],
          actions: [],
        },
        lines: new Map([["a", line]]),
        person: () => "小满",
        listen,
      }),
    );
  expect(render()).toHaveLength(1);
  const [citation] = render();
  expect(citation.accessibilityLabel).toBe("00:01，小满");
  citation.onPress();
  expect(listen).toHaveBeenCalledWith(line);
  const [expanded, quote] = render();
  expect(expanded.accessibilityState.expanded).toBe(true);
  expect(quote.accessibilityLabel).toContain(line.text);
  expanded.onPress();
  expect(render()).toHaveLength(1);
  expect(listen).toHaveBeenCalledOnce();
});
it("keeps time, transcript coverage, tap and accessible seek targets on the same clock", () => {
  const seek = vi.fn(),
    toggle = vi.fn();
  const [button, bar] = targets(
    Playback({
      position: 5,
      duration: 20,
      lines: [line],
      playing: false,
      toggle,
      seek,
    }),
  );
  button.onPress();
  expect(toggle).toHaveBeenCalledOnce();
  expect(bar.accessibilityRole).toBe("adjustable");
  expect(bar.accessibilityLabel).toContain("发言占比");
  expect(bar.accessibilityValue.now).toBe(25);
  bar.onLayout({ nativeEvent: { layout: { width: 200 } } });
  bar.onPress({ nativeEvent: { locationX: 120 } });
  bar.onAccessibilityAction({ nativeEvent: { actionName: "decrement" } });
  bar.onAccessibilityAction({ nativeEvent: { actionName: "increment" } });
  expect(seek.mock.calls).toEqual([[12], [0], [15]]);
});
it("disables seek for unavailable durations with a plain time track", () => {
  const seek = vi.fn();
  const [, bar] = targets(
    Playback({
      position: 0,
      duration: NaN,
      playing: false,
      toggle: vi.fn(),
      seek,
    }),
  );
  expect(bar.accessibilityLabel).toBe("回听进度");
  bar.onAccessibilityAction({ nativeEvent: { actionName: "increment" } });
  expect(seek).not.toHaveBeenCalled();
});

import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import { ReminderClock, reminderKey } from "./reminder";
import { reminderTone } from "./reminderTone";

function tone(action: "prepare" | "play" | "release") {
  // A failed cue must not enter the recorder's failure or retry path.
  try {
    reminderTone?.[action]();
  } catch {}
}

export function useReminder(userId: string) {
  const clock = useRef(new ReminderClock());
  const active = useRef(false);
  const enabled = useRef(false);
  const [sound, setSound] = useState<boolean | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const key = reminderKey(userId);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clear = () => {
    clearTimeout(timer.current);
    setMinutes(null);
  };
  function configure(value: boolean) {
    enabled.current = value;
    setSound(value);
    if (!value) {
      tone("release");
      clear();
    } else if (active.current) tone("prepare");
  }
  useEffect(() => {
    let live = true;
    void Storage.getItem(key)
      .catch(() => null)
      .then((saved) => {
        if (live) configure(saved !== "off");
      });
    return () => {
      live = false;
      active.current = false;
      clearTimeout(timer.current);
      tone("release");
    };
  }, [key]);
  return {
    sound,
    minutes,
    toggle() {
      const value = !enabled.current;
      configure(value);
      void Storage.setItem(key, value ? "on" : "off").catch(() => {});
    },
    start(id: string, duration: () => number) {
      let baseline = Number.NaN;
      try {
        baseline = duration();
      } catch {}
      clock.current.start(id, baseline);
      active.current = true;
      if (enabled.current) tone("prepare");
    },
    stop() {
      active.current = false;
      clock.current.stop();
      clear();
      tone("release");
    },
    sample(ms: number) {
      if (!active.current) return;
      const hit = clock.current.observe(
        ms,
        enabled.current && AppState.currentState === "active",
      );
      if (hit === null) return;
      tone("play");
      setMinutes(hit);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setMinutes(null), 2600);
      return true;
    },
  };
}

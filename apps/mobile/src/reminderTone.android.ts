import { requireOptionalNativeModule } from "expo";

// No fallback to a focus-requesting media player on Android. An older native
// shell without the module still gets the visual cue.
export const reminderTone = requireOptionalNativeModule<{
  prepare(): void;
  play(): void;
  release(): void;
}>("HearthTone");

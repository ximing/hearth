import { createAudioPlayer, type AudioPlayer } from "expo-audio";

// The Android implementation instead uses a SoundPool with no audio focus.
let player: AudioPlayer | null = null;
export const reminderTone = {
  prepare() {
    if (player) return;
    const next = createAudioPlayer(
      require("../modules/hearth-tone/native/src/main/res/raw/hearth_hint.wav"),
      { keepAudioSessionActive: true },
    );
    player = next;
    next.addListener("playbackStatusUpdate", (event) => {
      if (event.didJustFinish && player === next)
        void next.seekTo(0).catch(() => {});
    });
  },
  play() {
    if (player?.isLoaded) player.play();
  },
  release() {
    const current = player;
    player = null;
    current?.remove();
  },
};

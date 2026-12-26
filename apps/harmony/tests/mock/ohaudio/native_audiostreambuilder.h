#pragma once

// Host-only stand-in for the subset of OHAudio used by Mic.cpp. No SDK
// dependency. Exercise the production capture thread, queue, and file I/O.
#include <cstdint>

using OH_AudioStream_Result = int;
using OH_AudioStream_SampleFormat = int;
using OH_AudioInterrupt_ForceType = int;
using OH_AudioInterrupt_Hint = int;
enum {
    AUDIOSTREAM_SUCCESS, AUDIOSTREAM_TYPE_CAPTURER, AUDIOSTREAM_SAMPLE_S16LE,
    AUDIOSTREAM_ENCODING_TYPE_RAW, AUDIOSTREAM_SOURCE_TYPE_MIC,
    AUDIOSTREAM_INTERRUPT_HINT_PAUSE, AUDIOSTREAM_INTERRUPT_HINT_STOP, AUDIOSTREAM_INTERRUPT_HINT_MUTE
};

struct OH_AudioStreamBuilder { int rate; };
struct OH_AudioCapturer { int rate; };

namespace mock {
inline bool only48 = false;
inline bool stopOnStart = false;
inline bool overflow = false;
using Interrupt = void (*)(OH_AudioCapturer *, void *, int, int);
inline Interrupt interrupt = nullptr;
inline void *context = nullptr;
inline void stop() { interrupt(nullptr, context, 0, AUDIOSTREAM_INTERRUPT_HINT_STOP); }
} // namespace mock

inline int OH_AudioStreamBuilder_Create(OH_AudioStreamBuilder **p, int) {
    *p = new OH_AudioStreamBuilder{};
    return 0;
}
inline int OH_AudioStreamBuilder_Destroy(OH_AudioStreamBuilder *p) { delete p; return 0; }
inline int OH_AudioStreamBuilder_SetSamplingRate(OH_AudioStreamBuilder *p, int rate) { p->rate = rate; return 0; }
inline int OH_AudioStreamBuilder_SetChannelCount(OH_AudioStreamBuilder *, int n) { return n != 1; }
inline int OH_AudioStreamBuilder_SetSampleFormat(OH_AudioStreamBuilder *, int f) { return f != AUDIOSTREAM_SAMPLE_S16LE; }
inline int OH_AudioStreamBuilder_SetEncodingType(OH_AudioStreamBuilder *, int) { return 0; }
inline int OH_AudioStreamBuilder_SetCapturerInfo(OH_AudioStreamBuilder *, int) { return 0; }
inline int OH_AudioStreamBuilder_SetCapturerReadDataCallback(
    OH_AudioStreamBuilder *, void (*)(OH_AudioCapturer *, void *, void *, int), void *) { return 0; }
inline int OH_AudioStreamBuilder_SetCapturerErrorCallback(
    OH_AudioStreamBuilder *, void (*)(OH_AudioCapturer *, void *, int), void *) { return 0; }
inline int OH_AudioStreamBuilder_SetCapturerInterruptCallback(
    OH_AudioStreamBuilder *, mock::Interrupt fn, void *context) {
    mock::interrupt = fn;
    mock::context = context;
    return 0;
}
inline int OH_AudioStreamBuilder_GenerateCapturer(OH_AudioStreamBuilder *b, OH_AudioCapturer **p) {
    *p = new OH_AudioCapturer{b->rate};
    return 0;
}
inline int OH_AudioCapturer_GetSamplingRate(OH_AudioCapturer *p, int *rate) { *rate = p->rate; return 0; }
inline int OH_AudioCapturer_GetChannelCount(OH_AudioCapturer *, int *n) { *n = 1; return 0; }
inline int OH_AudioCapturer_GetSampleFormat(OH_AudioCapturer *, int *f) { *f = AUDIOSTREAM_SAMPLE_S16LE; return 0; }
inline int OH_AudioCapturer_GetOverflowCount(OH_AudioCapturer *, uint32_t *n) { *n = mock::overflow; return 0; }
inline int OH_AudioCapturer_Start(OH_AudioCapturer *p) {
    if (mock::stopOnStart) mock::stop();
    return p->rate != 48000 && (mock::only48 || p->rate != 16000);
}
inline int OH_AudioCapturer_Stop(OH_AudioCapturer *) { return 0; }
inline int OH_AudioCapturer_Release(OH_AudioCapturer *p) { delete p; return 0; }

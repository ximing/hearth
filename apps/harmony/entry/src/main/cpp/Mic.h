#pragma once

#include "Pcm.h"
#include "Resampler.h"
#include <ohaudio/native_audiostreambuilder.h>
#include <thread>

namespace hearth {
struct Status {
    uint32_t captured = 0;
    uint32_t saved = 0;
    double level = 0;
    const char *warning = "";
    const char *reason = "interrupted";
    bool recording = false;
};

class Mic {
public:
    const std::string dir;
    explicit Mic(const std::string &path);
    ~Mic();
    void start();
    void pause();
    void interrupt(const char *message);
    void read(const int16_t *data, int32_t bytes);
    Status status() const;
    bool hasGap() const { return gap; }
    bool wasInterrupted() const { return interrupted; }

private:
    static constexpr size_t CAPACITY = RATE * 16;
    Journal journal;
    bool gap = false;
    OH_AudioCapturer *audio = nullptr;
    bool downsample = false;
    Decimator filter;
    std::thread worker;
    std::vector<int16_t> ring;
    std::atomic<bool> accepting{false};
    std::atomic<bool> failed{false};
    std::atomic<bool> interrupted{false};
    std::atomic<bool> lowSpace{false};
    std::atomic<const char *> warning{nullptr};
    std::atomic<uint32_t> captured{0};
    std::atomic<int> peak{0};
    std::atomic<int64_t> lastSound{0};
    void openAudio(int32_t requestedRate);
    void checkOverflow();
    void release();
    void write();
    void commit(uint32_t frames);
};
} // namespace hearth

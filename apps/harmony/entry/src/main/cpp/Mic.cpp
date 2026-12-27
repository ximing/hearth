#include "Mic.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <memory>

namespace hearth {
namespace {
constexpr char MIC_ERROR[] = "麦克风暂不可用，请检查权限或其他应用占用情况。";
constexpr char TIME_LIMIT[] = "已达 5 小时上限。";
constexpr char LOW_SPACE[] = "可用空间不足，请检查本机存储。";

int64_t now() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

void onRead(OH_AudioCapturer *, void *ptr, void *data, int32_t bytes) {
    static_cast<Mic *>(ptr)->read(static_cast<int16_t *>(data), bytes);
}

void onInterrupt(OH_AudioCapturer *, void *ptr, OH_AudioInterrupt_ForceType, OH_AudioInterrupt_Hint hint) {
    if (hint == AUDIOSTREAM_INTERRUPT_HINT_PAUSE || hint == AUDIOSTREAM_INTERRUPT_HINT_STOP ||
        hint == AUDIOSTREAM_INTERRUPT_HINT_MUTE) {
        static_cast<Mic *>(ptr)->interrupt("录音被系统中断，请核对本机原声。");
    }
}

void onError(OH_AudioCapturer *, void *ptr, OH_AudioStream_Result) {
    static_cast<Mic *>(ptr)->interrupt(MIC_ERROR);
}
} // namespace

Mic::Mic(const std::string &path) : dir(path), journal(path), ring(CAPACITY) {}

Mic::~Mic() { pause(); }

void Mic::openAudio(int32_t requestedRate) {
    OH_AudioStreamBuilder *b = nullptr;
    require(OH_AudioStreamBuilder_Create(&b, AUDIOSTREAM_TYPE_CAPTURER) == AUDIOSTREAM_SUCCESS && b, MIC_ERROR);
    std::unique_ptr<OH_AudioStreamBuilder, decltype(&OH_AudioStreamBuilder_Destroy)>
        builder(b, OH_AudioStreamBuilder_Destroy);
    require(OH_AudioStreamBuilder_SetSamplingRate(b, requestedRate) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetChannelCount(b, 1) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetSampleFormat(b, AUDIOSTREAM_SAMPLE_S16LE) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetEncodingType(b, AUDIOSTREAM_ENCODING_TYPE_RAW) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetCapturerInfo(b, AUDIOSTREAM_SOURCE_TYPE_MIC) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetCapturerReadDataCallback(b, onRead, this) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetCapturerInterruptCallback(b, onInterrupt, this) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_SetCapturerErrorCallback(b, onError, this) == AUDIOSTREAM_SUCCESS &&
            OH_AudioStreamBuilder_GenerateCapturer(b, &audio) == AUDIOSTREAM_SUCCESS && audio, MIC_ERROR);
    int32_t rate = 0;
    int32_t channels = 0;
    OH_AudioStream_SampleFormat format{};
    require(OH_AudioCapturer_GetSamplingRate(audio, &rate) == AUDIOSTREAM_SUCCESS &&
            (rate == RATE || rate == 3 * RATE) &&
            OH_AudioCapturer_GetChannelCount(audio, &channels) == AUDIOSTREAM_SUCCESS && channels == 1 &&
            OH_AudioCapturer_GetSampleFormat(audio, &format) == AUDIOSTREAM_SUCCESS &&
            format == AUDIOSTREAM_SAMPLE_S16LE, "设备无法使用 16 或 48 kHz 单声道输入，录音未开始。");
    downsample = rate == 3 * RATE;
    filter = Decimator{};
    require(!interrupted, MIC_ERROR);
    accepting = true;
    if (interrupted) {
        accepting = false;
        throw std::runtime_error(MIC_ERROR);
    }
    if (OH_AudioCapturer_Start(audio) != AUDIOSTREAM_SUCCESS) {
        accepting = false;
        throw std::runtime_error(MIC_ERROR);
    }
}

void Mic::start() {
    require(!accepting, "请先暂停录音。");
    if (worker.joinable()) worker.join();
    require(!gap, "麦克风接收不连续，请结束并核对本机原声。");
    require(!failed, DISK_ERROR);
    require(!interrupted, "录音已中断，请核对本机原声。");
    require(captured < LIMIT, TIME_LIMIT);
    auto left = secondsLeft(available(dir), captured);
    require(left >= 60, LOW_SPACE);
    lowSpace = left < 600;
    warning = nullptr;
    lastSound = now();
    peak = 0;
    try {
        try {
            openAudio(RATE);
        } catch (const std::runtime_error &) {
            accepting = false;
            release();
            captured = journal.saved.load();
            // Never restart through a system audio interruption.
            if (interrupted) throw;
            openAudio(3 * RATE);
        }
        worker = std::thread(&Mic::write, this);
    } catch (...) {
        accepting = false;
        release();
        captured = journal.saved.load();
        throw;
    }
}

void Mic::pause() {
    accepting = false;
    if (worker.joinable()) worker.join();
}

void Mic::release() {
    if (!audio) return;
    OH_AudioCapturer_Stop(audio);
    OH_AudioCapturer_Release(audio);
    audio = nullptr;
}

void Mic::interrupt(const char *message) {
    warning = message;
    interrupted = true;
    accepting = false;
}

// Single producer. Never allocate memory, lock or touch files on the audio callback.
void Mic::read(const int16_t *data, int32_t bytes) {
    if (!accepting) return;
    if (!data || bytes < 2 || bytes % 2) return interrupt(MIC_ERROR);
    const uint32_t start = captured.load();
    const uint32_t frames = bytes / 2;
    const uint32_t count = std::min(downsample ? filter.outputCount(frames) : frames, LIMIT - start);
    if (start - journal.saved.load() + count > CAPACITY) {
        return interrupt("写入速度过慢，请检查本机存储。");
    }
    int amplitude = 0;
    uint32_t end = start;
    for (uint32_t i = 0; i < frames && end < LIMIT; i++) {
        int16_t sample = data[i];
        if (downsample && !filter.push(data[i], sample)) continue;
        ring[end++ % CAPACITY] = sample;
        amplitude = std::max(amplitude, std::abs(static_cast<int>(sample)));
    }
    peak = amplitude;
    if (amplitude > 32) lastSound = now();
    captured = end;
    if (end == LIMIT) accepting = false;
}

void Mic::commit(uint32_t frames) {
    const size_t begin = journal.saved % CAPACITY;
    if (begin + frames <= CAPACITY) {
        journal.commit(ring.data() + begin, frames);
    } else {
        std::vector<int16_t> block(frames);
        std::copy(ring.begin() + begin, ring.end(), block.begin());
        std::copy_n(ring.begin(), begin + frames - CAPACITY, block.begin() + CAPACITY - begin);
        journal.commit(block.data(), frames);
    }
}

void Mic::checkOverflow() {
    uint32_t overflows = 0;
    if (!gap && OH_AudioCapturer_GetOverflowCount(audio, &overflows) == AUDIOSTREAM_SUCCESS && overflows) {
        interrupt("麦克风接收不连续，请核对原声。");
        gap = true;
        markGap(dir);
    }
}

void Mic::write() {
    try {
        uint32_t previous = captured;
        int64_t lastInput = now(), lastCheck = 0;
        while (accepting) {
            auto samples = captured.load();
            if (samples - journal.saved.load() >= BLOCK) {
                commit(BLOCK);
                continue;
            }
            auto time = now();
            if (previous != samples) lastInput = time;
            previous = samples;
            if (time - lastInput > 3000) interrupt(MIC_ERROR);
            if (time - lastCheck > 10000) {
                lastCheck = time;
                auto left = secondsLeft(available(dir), samples);
                lowSpace = left < 600;
                if (left < 60) interrupt(LOW_SPACE);
                checkOverflow();
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
        }
        checkOverflow();
        release();
        while (journal.saved < captured) {
            commit(std::min(BLOCK, captured.load() - journal.saved.load()));
        }
        journal.finalize();
    } catch (...) {
        failed = true;
        interrupt(DISK_ERROR);
        release();
    }
}

Status Mic::status() const {
    Status s;
    s.recording = accepting;
    s.saved = journal.saved;
    s.captured = captured;
    s.reason = s.recording ? "recording" : interrupted ? "interrupted" : s.captured == LIMIT ? "limit" : "paused";
    s.level = s.recording ? std::sqrt(peak.load() / 32768.0) : 0;
    if (const auto message = warning.load()) s.warning = message;
    else if (s.captured == LIMIT) s.warning = TIME_LIMIT;
    else if (s.captured - s.saved > 3 * RATE) s.warning = "正在等待本机写入。";
    else if (lowSpace) s.warning = "存储空间预计不足 10 分钟，请尽快保存。";
    else if (s.recording && now() - lastSound.load() > 30000) s.warning = "长时间未检测到声音，请检查麦克风。";
    return s;
}
} // namespace hearth

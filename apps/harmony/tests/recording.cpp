#include "Aac.h"
#include "Mic.h"
#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

namespace fs = std::filesystem;
using namespace hearth;

template <class F>
void rejected(F fn) {
    bool failed = false;
    try { fn(); } catch (const std::runtime_error &) { failed = true; }
    assert(failed);
}

void record(const std::string &dir, std::initializer_list<uint32_t> frames, bool end = true) {
    assert(fs::create_directory(dir));
    Journal writer(dir);
    uint32_t total = 0;
    int16_t marker = 1;
    for (auto n : frames) {
        std::vector<int16_t> pcm(n, marker++);
        writer.commit(pcm.data(), n);
        total += n;
        assert(writer.saved == total);
    }
    if (end) writer.finalize();
}

void checkPreview(const std::string &dir, uint32_t part, uint32_t expected, int16_t first) {
    auto path = preview(dir, part);
    File file(path, O_RDONLY);
    uint32_t length = 0;
    int16_t sample = 0;
    assert(file.readAt(&length, sizeof(length), 40) && length == expected * 2);
    assert(file.readAt(&sample, sizeof(sample), HEADER) && sample == first);
}

void damaged(const std::string &dir, uint32_t offset) {
    int16_t changed = 100;
    File(dir + "/voice.wav", O_RDWR).writeAt(&changed, sizeof(changed), HEADER + offset * 2);
}

double resampleTone(double frequency) {
    Decimator filter;
    int16_t out = 0;
    uint32_t total = 0;
    double sum = 0;
    for (int pos = 0; pos < 48000;) {
        // Odd callback sizes exercise both residual phases.
        const int frames = std::min(353, 48000 - pos);
        const uint32_t expected = total + filter.outputCount(frames);
        for (int i = 0; i < frames; ++i, ++pos) {
            int16_t sample = static_cast<int16_t>(12000 * std::sin(2 * std::acos(-1) * frequency * pos / 48000));
            if (filter.push(sample, out) && ++total > 32) sum += double(out) * out;
        }
        assert(total == expected);
    }
    assert(total == RATE);
    return std::sqrt(sum / (total - 32));
}

void capture(const std::string &base) {
    auto dir = [&](const std::string &name) {
        auto path = base + "/" + name;
        assert(fs::create_directory(path));
        return path;
    };
    std::vector<int16_t> buf(BLOCK * 3, 3000);
    Mic mic(dir("pause"));
    mic.start();
    assert(mic.status().recording);
    mic.read(buf.data(), 333 * 2);
    mic.pause();
    assert(mic.status().saved == 333 && std::string(mic.status().reason) == "paused");

    mock::only48 = true;
    mic.start();
    mic.read(buf.data(), 4);
    mic.read(buf.data() + 2, (BLOCK * 3 - 2) * 2);
    mic.pause();
    assert(mic.status().saved == 333 + BLOCK);
    mock::only48 = false;
    mic.start();
    mic.read(buf.data(), BLOCK * 2);
    mock::stop();
    mic.pause();
    assert(mic.wasInterrupted() && std::string(mic.status().reason) == "interrupted");
    assert(mic.status().saved == 333 + 2 * BLOCK);
    rejected([&] { mic.start(); });

    Mic stopped(dir("stopped"));
    mock::stopOnStart = true;
    stopped.start();
    stopped.pause();
    assert(stopped.wasInterrupted());
    mock::stopOnStart = false;

    // Interruption during 16 kHz start failure must not fall back to 48 kHz.
    Mic stopped48(dir("stopped48"));
    mock::only48 = true;
    mock::stopOnStart = true;
    rejected([&] { stopped48.start(); });
    assert(stopped48.wasInterrupted());
    mock::only48 = false;
    mock::stopOnStart = false;

    // Expanded ring buffer (CAPACITY = RATE * 16) absorbs a 10-second burst
    // without overflowing even before the writer thread drains it.
    Mic burst(dir("burst"));
    burst.start();
    std::vector<int16_t> bigBurst(RATE * 10, 1234);
    burst.read(bigBurst.data(), static_cast<int32_t>(bigBurst.size() * 2));
    burst.pause();
    assert(!burst.wasInterrupted() && burst.status().saved == RATE * 10);

    Mic overflow(dir("overflow"));
    mock::overflow = true;
    overflow.start();
    overflow.pause();
    assert(overflow.wasInterrupted() && overflow.hasGap() && scan(overflow.dir).gap);
    mock::overflow = false;

    Mic error(dir("error"));
    error.start();
    error.read(nullptr, 2);
    error.pause();
    assert(error.wasInterrupted());
    std::cout << "Mock capture pause, fallback, interrupt, overflow and error passed.\n";

    // Drive the actual writer thread with accelerated input. The final
    // callback straddles the limit and must be clipped to exactly five hours.
    if (std::getenv("HEARTH_MIC_LONG_TEST")) {
        using namespace std::chrono;
        Mic actual(dir("capture-limit"));
        actual.start();
        for (uint32_t i = 0; i < LIMIT / BLOCK; ++i) {
            auto deadline = steady_clock::now() + seconds(10);
            while (actual.status().captured - actual.status().saved > BLOCK * 2) {
                assert(actual.status().recording && steady_clock::now() < deadline);
                std::this_thread::sleep_for(microseconds(500));
            }
            assert(actual.status().recording);
            actual.read(buf.data(), 2 * (BLOCK + (i == LIMIT / BLOCK - 1)));
        }
        actual.pause();
        assert(std::string(actual.status().reason) == "limit" && !actual.wasInterrupted());
        assert(actual.status().saved == LIMIT && scan(actual.dir).samples == LIMIT);
        std::cout << "Five-hour mock capture limit passed.\n";
    }
}

int main(int argc, char **argv) {
    assert(argc == 2);
    const std::string base = argv[1];
    assert(std::abs(resampleTone(1000) - 8485) < 50);
    assert(resampleTone(12000) < 50); // prevent aliasing to 4 kHz
    capture(base);

    // Multiple pauses. AAC frames can cross arbitrary journal boundaries.
    auto clean = base + "/clean";
    record(clean, {BLOCK, 64, 700, BLOCK});
    auto s = scan(clean);
    assert(s.samples == BLOCK * 2 + 764 && !s.gap && !s.damagedTail && s.parts.size() == 1);
    Reader reader(clean, s, 0);
    int16_t pcm[AAC_FRAME];
    size_t position = 0;
    while (size_t n = reader.read(pcm, AAC_FRAME)) {
        for (size_t i = 0; i < n; i++, position++) {
            assert(pcm[i] == (position < BLOCK ? 1 : position < BLOCK + 64 ? 2 : position < BLOCK + 764 ? 3 : 4));
        }
    }
    assert(position == s.samples);
    checkPreview(clean, 0, s.samples, 1);
    rejected([&] { Journal duplicate(clean); });

    // Clean finalized WAV preview must be read-only (no write / mtime bump).
    {
        const auto wavPath = clean + "/voice.wav";
        const auto oldTime = fs::last_write_time(wavPath) - std::chrono::seconds(60);
        fs::last_write_time(wavPath, oldTime);
        checkPreview(clean, 0, s.samples, 1);
        assert(fs::last_write_time(wavPath) == oldTime);
    }

    // Fast-path scan accepts clean identical double indexes without scanning PCM,
    // while Reader still validates every block's CRC32 on read.
    {
        Scan fast;
        assert(tryFastScan(clean, fast));
        assert(fast.samples == s.samples && fast.parts.size() == 1 && !fast.gap && !fast.damagedTail);
        Reader fastReader(clean, fast, 0);
        size_t total = 0;
        while (size_t n = fastReader.read(pcm, AAC_FRAME)) total += n;
        assert(total == s.samples);
    }

    // Process death before writing a RIFF length or finalizing the next block.
    auto killed = base + "/killed";
    record(killed, {BLOCK, BLOCK}, false);
    checkPreview(killed, 0, BLOCK * 2, 1);
    fs::resize_file(killed + "/voice.wav", HEADER + BLOCK * 4 + 123);
    s = scan(killed);
    assert(s.samples == BLOCK * 2 && !s.gap && s.damagedTail);
    checkPreview(killed, 0, BLOCK * 2, 1);
    assert(fs::file_size(killed + "/voice.wav") == HEADER + BLOCK * 4 + 123);
    fs::resize_file(killed + "/blocks.v1", sizeof(Entry) + 2);
    s = scan(killed);
    assert(s.samples == BLOCK * 2 && s.damagedTail && !s.gap);
    fs::remove(killed + "/blocks.mirror.v1"); // legacy recording
    s = scan(killed);
    assert(s.samples == BLOCK && s.damagedTail && !s.gap);

    // Lose or damage the primary index, then lose both. A lone canonical
    // WAV may be previewed, never uploaded. A malformed WAV is not trusted.
    auto repair = base + "/repair";
    record(repair, {BLOCK, 16, 800, BLOCK});
    Entry bad{UINT32_MAX, 19, 1};
    File(repair + "/blocks.v1", O_RDWR).writeAt(&bad, sizeof(bad), sizeof(Entry));
    s = scan(repair);
    assert(s.samples == BLOCK * 2 + 816 && !s.gap && s.damagedTail);
    checkPreview(repair, 0, s.samples, 1);
    fs::remove(repair + "/blocks.v1");
    s = scan(repair);
    assert(s.samples == BLOCK * 2 + 816 && !s.gap && s.damagedTail);
    fs::remove(repair + "/blocks.mirror.v1");
    s = scan(repair);
    assert(s.samples == BLOCK * 2 + 816 && s.gap && s.damagedTail);
    checkPreview(repair, 0, s.samples, 1);
    rejected([&] { checkDuration(s, 0); });
    File(repair + "/voice.wav", O_RDWR).writeAt("INVALID", 7, 0);
    auto invalidWav = scan(repair);
    assert(invalidWav.parts.empty() && invalidWav.samples == 0 && invalidWav.damagedTail && invalidWav.gap);

    // Non-empty truncated WAV with no index is flagged damaged; a fresh 44-byte
    // empty WAV is clean (0 samples, not damaged) so empty dirs can be cleaned.
    auto truncWav = base + "/trunc-wav";
    assert(fs::create_directory(truncWav));
    {
        File f(truncWav + "/voice.wav", O_RDWR | O_CREAT | O_TRUNC);
        f.writeAt("RIFF1234", 8, 0);
    }
    auto truncScan = scan(truncWav);
    assert(truncScan.parts.empty() && truncScan.samples == 0 && truncScan.damagedTail && truncScan.gap);

    auto emptyWav = base + "/empty-wav";
    record(emptyWav, {});
    auto emptyScan = scan(emptyWav);
    assert(emptyScan.parts.empty() && emptyScan.samples == 0 && !emptyScan.damagedTail && !emptyScan.gap);

    // Fast-path scan rejects torn tails, overflow markers, and mismatched indexes.
    {
        Scan fast;
        assert(!tryFastScan(killed, fast));
    }

    auto tail = base + "/tail";
    record(tail, {BLOCK, 3200});
    damaged(tail, BLOCK + 37);
    s = scan(tail);
    assert(!s.gap && s.damagedTail && s.samples == BLOCK);
    checkPreview(tail, 0, BLOCK, 1);
    rejected([&] { checkDuration(s, 2200); });
    checkDuration(s, 2000);
    markGap(tail);
    assert(scan(tail).gap);
    rejected([&] { checkDuration(scan(tail), 2000); });

    // Loss in the middle allows preview of both sides but cannot be spliced.
    auto gap = base + "/gap";
    record(gap, {BLOCK, BLOCK, BLOCK, 31});
    damaged(gap, BLOCK);
    s = scan(gap);
    assert(s.gap && !s.damagedTail && s.parts.size() == 2 && s.samples == 2 * BLOCK + 31);
    rejected([&] { checkDuration(s, 0); });
    checkPreview(gap, 0, BLOCK, 1);
    checkPreview(gap, 1, BLOCK + 31, 3);
    rejected([&] { preview(gap, 2); });
    damaged(gap, 0);
    s = scan(gap);
    assert(s.gap && s.parts.size() == 1 && s.samples == BLOCK + 31);

    // A stale index after validation or a copied journal must not be trusted.
    s = scan(clean);
    damaged(clean, 120);
    {
        // Fast-path accepts matching indexes, then Reader catches the PCM CRC error.
        Scan fast;
        assert(tryFastScan(clean, fast));
        Reader fastBad(clean, fast, 0);
        rejected([&] { fastBad.read(pcm, AAC_FRAME); });
    }
    Reader stale(clean, s, 0);
    rejected([&] { stale.read(pcm, AAC_FRAME); });
    fs::rename(clean, base + "/other");
    assert(scan(base + "/other").samples == 0);
    // Overflow marker disables fast-path scan.
    {
        Scan fast;
        assert(!tryFastScan(tail, fast));
    }

    // Capacity includes a reserve for the final encoded copy.
    assert(secondsLeft(100000000, 0) == 0);
    assert(secondsLeft(100000000 + 48000 * 60, 0) == 60);
    assert(secondsLeft(100000000 + 9600 * 18000, LIMIT) == 0);
    assert(secondsLeft(100000000 + 9600 * 18000 + 48000 * 600, LIMIT) == 600);

    uint8_t adts[] = {0xff, 0xf1, 0x60, 0x40, 0x01, 0x7f, 0xfc, 1, 2, 3, 4};
    assert(adtsLength(adts, sizeof(adts)) == 7);
    adts[1] = 0xf0;
    assert(adtsLength(adts, sizeof(adts)) == 9);
    rejected([&] { adtsLength(adts, 10); });
    adts[2] = 0x50;
    rejected([&] { adtsLength(adts, 11); });
    assert(adtsLength(adts + 7, 4) == 0);
    // Optional full-size disk exercise, approximately 577 MB temporary space.
    if (std::getenv("HEARTH_LONG_TEST")) {
        const auto dir = base + "/five-hours";
        assert(fs::create_directory(dir));
        std::vector<int16_t> block(BLOCK, 0);
        {
            Journal writer(dir);
            for (uint32_t k = 0; k < LIMIT / BLOCK; k++) {
                block.front() = static_cast<int16_t>(k + 1);
                block.back() = -block.front();
                writer.commit(block.data(), BLOCK);
            }
            rejected([&] { writer.commit(block.data(), 1); });
            assert(writer.saved == LIMIT);
            writer.finalize();
        }
        auto longScan = scan(dir);
        checkDuration(longScan, 5 * 3600000);
        assert(!longScan.damagedTail && longScan.parts[0].size() == 9000);
        Reader r(dir, longScan, 0);
        for (uint32_t k = 0; k < LIMIT / BLOCK; k++) {
            assert(r.read(block.data(), BLOCK) == BLOCK);
            assert(block.front() == static_cast<int16_t>(k + 1) && block.back() == -block.front());
        }
        assert(!r.read(block.data(), 1));
        assert(fs::file_size(preview(dir, 0)) == HEADER + 2 * LIMIT);
        std::cout << "Five-hour synthetic PCM journal passed.\n";
    }

    std::cout << "Resampling, recording journal, index recovery, preview, space budget and AAC framing passed.\n";
}

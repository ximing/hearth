#include "Aac.h"
#include <cassert>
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

int main(int argc, char **argv) {
    assert(argc == 2);
    const std::string base = argv[1];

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
    assert(s.samples == BLOCK && s.damagedTail && !s.gap);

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
    Reader stale(clean, s, 0);
    rejected([&] { stale.read(pcm, AAC_FRAME); });
    fs::rename(clean, base + "/other");
    assert(scan(base + "/other").samples == 0);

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

    std::cout << "Recording journal, preview, space budget and AAC framing passed.\n";
}

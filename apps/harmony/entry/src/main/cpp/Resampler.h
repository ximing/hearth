#pragma once

#include <algorithm>
#include <array>
#include <cstdint>

namespace hearth {
// Keep the journal, storage budget and encoder in 16 kHz units even on
// hardware that accepts only 48 kHz. Audio callbacks can split a triplet.
class Decimator {
    // Hamming-windowed sinc, 7.2 kHz cutoff at 48 kHz, unity DC gain in Q15.
    // Sum of absolute taps = 54132, so int32_t cannot overflow for S16 input.
    static constexpr std::array<int16_t, 47> taps{
        11, 38, 39, 0, -65, -101, -43, 105, 228, 169, -110, -420,
        -437, 0, 649, 930, 370, -871, -1867, -1427, 1031, 4865, 8385,
        9810, 8385, 4865, 1031, -1427, -1867, -871, 370, 930, 649, 0,
        -437, -420, -110, 169, 228, 105, -43, -101, -65, 0, 39, 38, 11
    };
    std::array<int16_t, taps.size()> history{};
    size_t pos = 0;
    uint32_t phase = 0;
public:
    uint32_t outputCount(uint32_t frames) const { return (phase + frames) / 3; }

    bool push(int16_t input, int16_t &output) {
        history[pos] = input;
        pos = (pos + 1) % taps.size();
        if (++phase != 3) return false;
        phase = 0;
        int32_t sum = 0;
        for (size_t i = 0; i < taps.size(); ++i) {
            sum += taps[i] * history[(pos + i) % taps.size()];
        }
        output = static_cast<int16_t>(std::clamp((sum + 16384) >> 15, -32768, 32767));
        return true;
    }
};
} // namespace hearth

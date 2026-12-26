#pragma once

#include "Pcm.h"

namespace hearth {
constexpr char CODEC_ERROR[] = "设备无法导出 M4A，请检查可用空间后重试。原声已保留。";
constexpr uint32_t AAC_FRAME = 1024;
static_assert(RATE == 16000);
// ISO/IEC 14496-3 AudioSpecificConfig, AAC-LC, frequency index 8, mono.
constexpr uint8_t AAC_CONFIG[] = {0x14, 0x08};

// M4A stores one raw access unit per sample. HarmonyOS encoders normally
// prepend a 7-byte ADTS header. Validate the frame and strip any CRC too.
inline size_t adtsLength(const uint8_t *p, size_t n) {
    if (n < 2 || p[0] != 0xff || (p[1] & 0xf6) != 0xf0) return 0;
    size_t header = (p[1] & 1) ? 7 : 9;
    require(n > header && (p[2] >> 6) == 1 && ((p[2] >> 2) & 15) == 8 &&
            ((p[2] & 1) << 2 | (p[3] >> 6)) == 1 && (p[6] & 3) == 0, CODEC_ERROR);
    size_t frame = ((p[3] & 3) << 11) | (p[4] << 3) | (p[5] >> 5);
    require(frame == n, CODEC_ERROR);
    return header;
}
} // namespace hearth

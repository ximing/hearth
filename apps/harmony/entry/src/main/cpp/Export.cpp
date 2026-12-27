#include "Aac.h"
#include <cerrno>
#include <chrono>
#include <cstring>
#include <fcntl.h>
#include <memory>
#include <unistd.h>
#include <multimedia/native_audio_channel_layout.h>
#include <multimedia/player_framework/native_avbuffer.h>
#include <multimedia/player_framework/native_avcodec_audiocodec.h>
#include <multimedia/player_framework/native_avdemuxer.h>
#include <multimedia/player_framework/native_avmuxer.h>
#include <multimedia/player_framework/native_avsource.h>

namespace hearth {
namespace {
// A non-blocking input query can return AV_ERR_INVALID_VAL once the
// synchronous AAC codec fills its initial buffers on real devices. Give
// both stages a bounded wait and drain output before requesting more input.
constexpr int64_t INPUT_WAIT_US = 5000;
constexpr int64_t OUTPUT_WAIT_US = 500;
constexpr int64_t DRAIN_WAIT_US = 3000;
constexpr char CANCELLED_ERROR[] = "导出已取消，本机原声已保留。";

using Codec = std::unique_ptr<OH_AVCodec, decltype(&OH_AudioCodec_Destroy)>;
using Format = std::unique_ptr<OH_AVFormat, decltype(&OH_AVFormat_Destroy)>;
using Muxer = std::unique_ptr<OH_AVMuxer, decltype(&OH_AVMuxer_Destroy)>;
using Source = std::unique_ptr<OH_AVSource, decltype(&OH_AVSource_Destroy)>;
using Demuxer = std::unique_ptr<OH_AVDemuxer, decltype(&OH_AVDemuxer_Destroy)>;
using Buffer = std::unique_ptr<OH_AVBuffer, decltype(&OH_AVBuffer_Destroy)>;

void check(OH_AVErrCode code) { require(code == AV_ERR_OK, CODEC_ERROR); }

int64_t timestamp(uint32_t samples) { return int64_t(samples) * 1000000 / RATE; }

Format format() {
    Format result(OH_AVFormat_CreateAudioFormat(OH_AVCODEC_MIMETYPE_AUDIO_AAC, RATE, 1), OH_AVFormat_Destroy);
    require(result && OH_AVFormat_SetLongValue(result.get(), OH_MD_KEY_BITRATE, 64000) &&
            OH_AVFormat_SetIntValue(result.get(), OH_MD_KEY_PROFILE, AAC_PROFILE_LC) &&
            OH_AVFormat_SetLongValue(result.get(), OH_MD_KEY_CHANNEL_LAYOUT, CH_LAYOUT_MONO), CODEC_ERROR);
    return result;
}

// Decode bounded windows, including EOS. Metadata alone can look valid after
// the final media samples have been truncated. Times from the codec are in us.
void decodeWindow(OH_AVDemuxer *demux, OH_AVFormat *audio, int64_t start, int64_t end,
                  const std::atomic<bool> &cancelled) {
    using namespace std::chrono;
    require(!cancelled.load(std::memory_order_relaxed), CANCELLED_ERROR);
    Codec decoder(OH_AudioCodec_CreateByMime(OH_AVCODEC_MIMETYPE_AUDIO_AAC, false), OH_AudioCodec_Destroy);
    require(decoder != nullptr, CODEC_ERROR);
    auto codec = decoder.get();
    check(OH_AudioCodec_Configure(codec, audio));
    check(OH_AudioCodec_Prepare(codec));
    check(OH_AudioCodec_Start(codec));

    const auto frame = timestamp(AAC_FRAME);
    const auto deadline = steady_clock::now() + seconds(15);
    int count = 0;
    int64_t lastInput = -1, lastDecoded = -1;
    bool inputEnded = false;
    for (;;) {
        if (cancelled.load(std::memory_order_relaxed)) {
            OH_AudioCodec_Stop(codec);
            throw std::runtime_error(CANCELLED_ERROR);
        }
        require(steady_clock::now() < deadline, CODEC_ERROR);
        uint32_t index = 0;
        bool pushed = false;
        if (!inputEnded) {
            auto code = OH_AudioCodec_QueryInputBuffer(codec, &index, INPUT_WAIT_US);
            if (code != AV_ERR_TRY_AGAIN_LATER) {
                check(code);
                auto in = OH_AudioCodec_GetInputBuffer(codec, index);
                require(in != nullptr, CODEC_ERROR);
                OH_AVCodecBufferAttr a{};
                if (!end && count == 6) {
                    a.flags = AVCODEC_BUFFER_FLAGS_EOS;
                    a.pts = lastInput + frame;
                    check(OH_AVBuffer_SetBufferAttr(in, &a));
                } else {
                    check(OH_AVDemuxer_ReadSampleBuffer(demux, 0, in));
                    check(OH_AVBuffer_GetBufferAttr(in, &a));
                }
                inputEnded = (a.flags & AVCODEC_BUFFER_FLAGS_EOS) != 0;
                if (!inputEnded) {
                    require(a.size > 0 && a.pts > lastInput && count < 16, CODEC_ERROR);
                    if (!count) require(a.pts >= start - frame - 2000 && a.pts <= start + 2000, CODEC_ERROR);
                    lastInput = a.pts;
                    ++count;
                }
                check(OH_AudioCodec_PushInputBuffer(codec, index));
                pushed = true;
            }
        }
        auto code = OH_AudioCodec_QueryOutputBuffer(codec, &index, pushed ? OUTPUT_WAIT_US : DRAIN_WAIT_US);
        if (code == AV_ERR_TRY_AGAIN_LATER) continue;
        if (code == AV_ERR_STREAM_CHANGED) {
            Format info(OH_AudioCodec_GetOutputDescription(codec), OH_AVFormat_Destroy);
            require(info != nullptr, CODEC_ERROR);
            continue;
        }
        check(code);
        auto out = OH_AudioCodec_GetOutputBuffer(codec, index);
        OH_AVCodecBufferAttr a{};
        const bool ok = out && OH_AVBuffer_GetBufferAttr(out, &a) == AV_ERR_OK;
        check(OH_AudioCodec_FreeOutputBuffer(codec, index));
        require(ok, CODEC_ERROR);
        if (a.size > 0 && !(a.flags & AVCODEC_BUFFER_FLAGS_CODEC_DATA)) lastDecoded = a.pts;
        if (a.flags & AVCODEC_BUFFER_FLAGS_EOS) break;
    }
    check(OH_AudioCodec_Stop(codec));
    require(inputEnded && count && lastDecoded >= 0, CODEC_ERROR);
    if (end) require(lastInput + frame >= end - 2000 && lastDecoded + 2 * frame >= end - 2000, CODEC_ERROR);
}

void verify(const File &m4a, uint32_t samples, const std::atomic<bool> &cancelled) {
    require(!cancelled.load(std::memory_order_relaxed), CANCELLED_ERROR);
    Source source(OH_AVSource_CreateWithFD(m4a.fd, 0, m4a.size()), OH_AVSource_Destroy);
    require(source != nullptr, CODEC_ERROR);
    Format info(OH_AVSource_GetSourceFormat(source.get()), OH_AVFormat_Destroy);
    Format audio(OH_AVSource_GetTrackFormat(source.get(), 0), OH_AVFormat_Destroy);
    int64_t duration = 0;
    int32_t rate = 0, channels = 0, tracks = 0;
    const char *mime = nullptr;
    require(info && audio &&
            OH_AVFormat_GetIntValue(info.get(), OH_MD_KEY_TRACK_COUNT, &tracks) && tracks == 1 &&
            OH_AVFormat_GetLongValue(info.get(), OH_MD_KEY_DURATION, &duration) && duration > 0 &&
            duration >= timestamp(samples) - 2000 && duration <= timestamp(samples + 4 * AAC_FRAME) + 2000 &&
            OH_AVFormat_GetIntValue(audio.get(), OH_MD_KEY_AUD_CHANNEL_COUNT, &channels) && channels == 1 &&
            OH_AVFormat_GetIntValue(audio.get(), OH_MD_KEY_AUD_SAMPLE_RATE, &rate) && rate == RATE &&
            OH_AVFormat_GetStringValue(audio.get(), OH_MD_KEY_CODEC_MIME, &mime) &&
            mime && std::strcmp(mime, OH_AVCODEC_MIMETYPE_AUDIO_AAC) == 0, CODEC_ERROR);
    Demuxer demux(OH_AVDemuxer_CreateWithSource(source.get()), OH_AVDemuxer_Destroy);
    require(demux && OH_AVFormat_SetIntValue(audio.get(), OH_MD_KEY_ENABLE_SYNC_MODE, 1) &&
            OH_AVFormat_SetIntValue(audio.get(), OH_MD_KEY_AUDIO_SAMPLE_FORMAT, SAMPLE_S16LE), CODEC_ERROR);
    check(OH_AVDemuxer_SelectTrackByID(demux.get(), 0));
    const int64_t tail = duration - timestamp(10 * AAC_FRAME);
    decodeWindow(demux.get(), audio.get(), 0, tail > 0 ? 0 : duration, cancelled);
    if (tail > 0) {
        check(OH_AVDemuxer_SeekToTime(demux.get(), tail / 1000, SEEK_MODE_PREVIOUS_SYNC));
        decodeWindow(demux.get(), audio.get(), tail, duration, cancelled);
    }
}

class Encoder {
    Codec codec{OH_AudioCodec_CreateByMime(OH_AVCODEC_MIMETYPE_AUDIO_AAC, true), OH_AudioCodec_Destroy};
    Buffer packet{OH_AVBuffer_Create(8192), OH_AVBuffer_Destroy};
    Muxer mux;
    int32_t track = -1;
    bool inputEnded = false;
    bool outputEnded = false;
    uint32_t consumed = 0;
    uint32_t produced = 0;

    bool feed(Reader &reader) {
        if (inputEnded) return false;
        uint32_t index = 0;
        auto code = OH_AudioCodec_QueryInputBuffer(codec.get(), &index, INPUT_WAIT_US);
        if (code == AV_ERR_TRY_AGAIN_LATER) return false;
        check(code);
        auto input = OH_AudioCodec_GetInputBuffer(codec.get(), index);
        require(input && OH_AVBuffer_GetCapacity(input) >= static_cast<int32_t>(AAC_FRAME * 2), CODEC_ERROR);
        auto ptr = reinterpret_cast<int16_t *>(OH_AVBuffer_GetAddr(input));
        require(ptr != nullptr, CODEC_ERROR);
        auto n = reader.read(ptr, AAC_FRAME);
        OH_AVCodecBufferAttr a{};
        a.pts = timestamp(consumed);
        if (n) {
            std::fill(ptr + n, ptr + AAC_FRAME, 0);
            a.size = AAC_FRAME * 2;
            consumed += n;
        } else {
            a.flags = AVCODEC_BUFFER_FLAGS_EOS;
            inputEnded = true;
        }
        check(OH_AVBuffer_SetBufferAttr(input, &a));
        check(OH_AudioCodec_PushInputBuffer(codec.get(), index));
        return true;
    }

    bool drain(int64_t waitUs) {
        uint32_t index = 0;
        auto code = OH_AudioCodec_QueryOutputBuffer(codec.get(), &index, waitUs);
        if (code == AV_ERR_TRY_AGAIN_LATER) return false;
        if (code == AV_ERR_STREAM_CHANGED) {
            Format info(OH_AudioCodec_GetOutputDescription(codec.get()), OH_AVFormat_Destroy);
            require(info != nullptr, CODEC_ERROR);
            return false;
        }
        check(code);
        auto output = OH_AudioCodec_GetOutputBuffer(codec.get(), index);
        OH_AVCodecBufferAttr a{};
        require(output != nullptr, CODEC_ERROR);
        check(OH_AVBuffer_GetBufferAttr(output, &a));
        if (a.size > 0 && !(a.flags & AVCODEC_BUFFER_FLAGS_CODEC_DATA)) {
            const auto data = OH_AVBuffer_GetAddr(output);
            auto dst = OH_AVBuffer_GetAddr(packet.get());
            require(data && dst && a.offset >= 0 && a.offset <= OH_AVBuffer_GetCapacity(output) - a.size &&
                    a.size <= OH_AVBuffer_GetCapacity(packet.get()), CODEC_ERROR);
            auto header = adtsLength(data + a.offset, a.size);
            int32_t size = a.size - static_cast<int32_t>(header);
            std::memcpy(dst, data + a.offset + header, size);
            OH_AVCodecBufferAttr sample{timestamp(produced), size, 0, AVCODEC_BUFFER_FLAGS_SYNC_FRAME};
            check(OH_AVBuffer_SetBufferAttr(packet.get(), &sample));
            check(OH_AVMuxer_WriteSampleBuffer(mux.get(), track, packet.get()));
            produced += AAC_FRAME;
        }
        outputEnded = (a.flags & AVCODEC_BUFFER_FLAGS_EOS) != 0;
        check(OH_AudioCodec_FreeOutputBuffer(codec.get(), index));
        return true;
    }

public:
    explicit Encoder(const File &target) : mux(OH_AVMuxer_Create(target.fd, AV_OUTPUT_FORMAT_M4A), OH_AVMuxer_Destroy) {
        auto in = format();
        auto out = format();
        require(codec && packet && mux &&
                OH_AVFormat_SetIntValue(in.get(), OH_MD_KEY_AUDIO_SAMPLE_FORMAT, SAMPLE_S16LE) &&
                OH_AVFormat_SetIntValue(in.get(), OH_MD_KEY_ENABLE_SYNC_MODE, 1) &&
                OH_AVFormat_SetBuffer(out.get(), OH_MD_KEY_CODEC_CONFIG, AAC_CONFIG, sizeof(AAC_CONFIG)), CODEC_ERROR);
        check(OH_AudioCodec_Configure(codec.get(), in.get()));
        check(OH_AudioCodec_Prepare(codec.get()));
        check(OH_AVMuxer_AddTrack(mux.get(), &track, out.get()));
        check(OH_AVMuxer_Start(mux.get()));
        check(OH_AudioCodec_Start(codec.get()));
    }

    void run(Reader &reader, uint32_t expected, std::atomic<uint32_t> &percent,
             const std::atomic<bool> &cancelled) {
        using namespace std::chrono;
        auto last = steady_clock::now();
        while (!outputEnded) {
            if (cancelled.load(std::memory_order_relaxed)) {
                OH_AudioCodec_Stop(codec.get());
                throw std::runtime_error(CANCELLED_ERROR);
            }
            bool pushed = feed(reader);
            if (drain(pushed ? OUTPUT_WAIT_US : DRAIN_WAIT_US) || pushed) last = steady_clock::now();
            // Keep the last percent for closing and validating the finished file.
            percent.store(std::min<uint32_t>(99, uint64_t(produced) * 100 / expected), std::memory_order_relaxed);
            require(steady_clock::now() - last < seconds(15), CODEC_ERROR);
        }
        if (cancelled.load(std::memory_order_relaxed)) {
            OH_AudioCodec_Stop(codec.get());
            throw std::runtime_error(CANCELLED_ERROR);
        }
        require(consumed == expected && produced >= expected && produced <= expected + 4 * AAC_FRAME, CODEC_ERROR);
        check(OH_AudioCodec_Stop(codec.get()));
        check(OH_AVMuxer_Stop(mux.get()));
    }
};
} // namespace

std::string encode(const std::string &dir, uint32_t expectedMs, std::atomic<uint32_t> &percent,
                   const std::atomic<bool> &cancelled) {
    require(!cancelled.load(std::memory_order_relaxed), CANCELLED_ERROR);
    const auto path = dir + "/audio.m4a";
    const auto tmp = dir + "/audio.tmp";
    bool hasM4a = false;
    if (access(path.c_str(), F_OK) == 0) {
        hasM4a = true;
    } else {
        require(errno == ENOENT, READ_ERROR);
    }
    Scan s;
    if (!hasM4a && tryFastScan(dir, s)) {
        checkDuration(s, expectedMs);
    } else {
        s = scan(dir);
        checkDuration(s, expectedMs);
    }
    if (hasM4a) {
        std::unique_ptr<File> existing(new File(path, O_RDONLY));
        try {
            verify(*existing, s.samples, cancelled);
            return path;
        } catch (...) {
            if (cancelled.load(std::memory_order_relaxed)) throw;
            existing.reset();
            unlink(path.c_str());
            syncDirectory(dir);
        }
    }
    try {
        require(!cancelled.load(std::memory_order_relaxed), CANCELLED_ERROR);
        File file(tmp, O_RDWR | O_CREAT | O_TRUNC);
        require(available(dir) > static_cast<int64_t>(s.samples) * 9600 / RATE + 4000000,
                "本机空间不足，原声仍保留，请腾出空间后重试导出。");
        Reader reader(dir, s, 0);
        Encoder(file).run(reader, s.samples, percent, cancelled);
        require(!cancelled.load(std::memory_order_relaxed), CANCELLED_ERROR);
        file.sync();
        verify(file, s.samples, cancelled);
        require(rename(tmp.c_str(), path.c_str()) == 0, DISK_ERROR);
        syncDirectory(dir);
        return path;
    } catch (...) {
        unlink(tmp.c_str());
        throw;
    }
}
} // namespace hearth

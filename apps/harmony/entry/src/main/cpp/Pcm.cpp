#include "Pcm.h"
#include <algorithm>
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <unistd.h>
#include <zlib.h>

namespace hearth {
namespace {
constexpr char WAV[] = "/voice.wav";
constexpr char INDEX[] = "/blocks.v1";
constexpr char MIRROR[] = "/blocks.mirror.v1";
static_assert(sizeof(Entry) == 12);

uint32_t identity(const std::string &dir) {
    const std::string id = dir.substr(dir.find_last_of('/') + 1);
    require(!id.empty() && id != "." && id != "..", READ_ERROR);
    return crc32(RATE, reinterpret_cast<const Bytef *>(id.data()), id.size());
}

uint32_t checksum(uint32_t id, const Entry &entry, const int16_t *samples) {
    auto crc = crc32(id, reinterpret_cast<const Bytef *>(&entry), offsetof(Entry, checksum));
    return crc32(crc, reinterpret_cast<const Bytef *>(samples), entry.frames * 2);
}

struct Wave {
    // OHOS ARM64 / x86_64 store little endian PCM and RIFF lengths.
    char riff[4] = {'R','I','F','F'};
    uint32_t length;
    char wave[8] = {'W','A','V','E','f','m','t',' '};
    uint32_t fmtSize = 16;
    uint16_t pcm = 1;
    uint16_t channels = 1;
    uint32_t rate = RATE;
    uint32_t byteRate = RATE * 2;
    uint16_t align = 2;
    uint16_t bits = 16;
    char data[4] = {'d','a','t','a'};
    uint32_t bytes;
    explicit Wave(uint32_t frames) : length(HEADER - 8 + frames * 2), bytes(frames * 2) {}
};
static_assert(sizeof(Wave) == HEADER);

void header(const File &file, uint32_t frames) {
    Wave h(frames);
    file.writeAt(&h, sizeof(h), 0);
    file.sync();
}

bool exists(const std::string &path) {
    if (access(path.c_str(), F_OK) == 0) return true;
    require(errno == ENOENT, READ_ERROR);
    return false;
}

std::vector<Entry> loadIndex(const std::string &path, bool &damaged) {
    if (!exists(path)) return {};
    const File file(path, O_RDONLY);
    const auto size = file.size();
    if (size > 4 * 1024 * 1024) {
        damaged = true;
        return {};
    }
    if (size % sizeof(Entry)) damaged = true;
    std::vector<Entry> entries(size / sizeof(Entry));
    require(file.readAt(entries.data(), entries.size() * sizeof(Entry), 0), READ_ERROR);
    return entries;
}

// If no index survives, a canonical WAV may still be listened to, but we
// cannot authenticate its blocks or prove continuity. Never allow export.
void salvageWav(const File &wav, Scan &s, std::vector<int16_t> &buf) {
    const auto size = wav.size();
    auto markDamaged = [&] {
        if (size > 0 && size != HEADER) {
            s.gap = true;
            s.damagedTail = true;
        }
    };
    Wave actual(0);
    if (!wav.readAt(&actual, HEADER, 0)) {
        markDamaged();
        return;
    }
    if (size < HEADER + 2 || size > HEADER + LIMIT * 2 || actual.bytes > LIMIT * 2) {
        markDamaged();
        return;
    }
    Wave expected(actual.bytes / 2);
    if (std::memcmp(&actual, &expected, HEADER) != 0) {
        markDamaged();
        return;
    }
    s.gap = true;
    s.damagedTail = true;
    s.parts.emplace_back();
    const uint32_t total = (size - HEADER) / 2;
    while (s.samples < total) {
        Entry e{s.samples, std::min(BLOCK, total - s.samples), 0};
        require(wav.readAt(buf.data(), e.frames * 2, HEADER + e.start * 2), READ_ERROR);
        e.checksum = checksum(s.session, e, buf.data());
        s.parts.back().push_back(e);
        s.samples += e.frames;
    }
}
} // namespace

File::File(const std::string &path, int flags) : fd(open(path.c_str(), flags | O_CLOEXEC | O_NOFOLLOW, 0600)) {
    require(fd >= 0, (flags & O_CREAT) ? DISK_ERROR : READ_ERROR);
}

File::~File() { close(fd); }

int64_t File::size() const {
    struct stat st{};
    require(fstat(fd, &st) == 0, READ_ERROR);
    return st.st_size;
}

bool File::readAt(void *dst, size_t length, int64_t offset) const {
    size_t pos = 0;
    while (pos < length) {
        auto n = pread(fd, static_cast<char *>(dst) + pos, length - pos, offset + pos);
        if (n < 0 && errno == EINTR) continue;
        require(n >= 0, READ_ERROR);
        if (n == 0) return false;
        pos += n;
    }
    return true;
}

void File::writeAt(const void *src, size_t length, int64_t offset) const {
    size_t pos = 0;
    while (pos < length) {
        auto n = pwrite(fd, static_cast<const char *>(src) + pos, length - pos, offset + pos);
        if (n < 0 && errno == EINTR) continue;
        require(n > 0, DISK_ERROR);
        pos += n;
    }
}

void File::sync() const { require(fsync(fd) == 0, DISK_ERROR); }

void syncDirectory(const std::string &dir) { File(dir, O_RDONLY | O_DIRECTORY).sync(); }

int64_t available(const std::string &dir) {
    struct statvfs v{};
    require(statvfs(dir.c_str(), &v) == 0, DISK_ERROR);
    return static_cast<int64_t>(v.f_bavail) * v.f_frsize;
}

int64_t secondsLeft(int64_t freeBytes, uint32_t samples) {
    // Leave room for the M4A, a 20% safety margin and 100 MB for the system.
    int64_t reserve = 100000000 + static_cast<int64_t>(samples) * 9600 / RATE;
    return std::max<int64_t>(0, freeBytes - reserve) * 10 / (12 * (RATE * 2 + 8000));
}

Journal::Journal(const std::string &dir)
    : wav(dir + WAV, O_RDWR | O_CREAT | O_EXCL),
      index(dir + INDEX, O_RDWR | O_CREAT | O_EXCL),
      mirror(dir + MIRROR, O_RDWR | O_CREAT | O_EXCL), session(identity(dir)) {
    header(wav, 0);
    index.sync();
    mirror.sync();
    syncDirectory(dir);
}

void Journal::commit(const int16_t *samples, uint32_t frames) {
    const uint32_t start = saved.load();
    require(frames && frames <= BLOCK && start <= LIMIT - frames, DISK_ERROR);
    Entry e{start, frames, 0};
    e.checksum = checksum(session, e, samples);
    wav.writeAt(samples, frames * 2, HEADER + start * 2);
    wav.sync();
    index.writeAt(&e, sizeof(e), sequence * sizeof(e));
    mirror.writeAt(&e, sizeof(e), sequence * sizeof(e));
    index.sync();
    mirror.sync();
    sequence++;
    saved = start + frames;
}

void Journal::finalize() { header(wav, saved.load()); }

void markGap(const std::string &dir) {
    File(dir + "/overflow", O_CREAT | O_RDWR).sync();
    syncDirectory(dir);
}

void checkDuration(const Scan &source, uint32_t expectedMs) {
    require(!source.gap && source.samples && source.parts.size() == 1, "原声有缺口或没有完整片段，无法自动合并。");
    require(!expectedMs || uint64_t(source.samples) * 1000 / RATE == expectedMs,
            "原声时长与保存时不符，已停止补传并保留本机文件。");
}

Scan scan(const std::string &dir) {
    Scan s;
    s.session = identity(dir);
    s.gap = exists(dir + "/overflow");
    if (!exists(dir + WAV)) return s;
    const File wav(dir + WAV, O_RDONLY);
    const auto entries = loadIndex(dir + INDEX, s.damagedTail);
    const auto mirror = loadIndex(dir + MIRROR, s.damagedTail);
    std::vector<int16_t> buf(BLOCK);
    if (entries.empty() && mirror.empty()) {
        salvageWav(wav, s, buf);
        return s;
    }
    // Older recordings have no mirror. Any repair from the backup must
    // go through the explicit recovery flow, even when all CRCs match.
    if (exists(dir + MIRROR) && entries.size() != mirror.size()) s.damagedTail = true;
    uint32_t end = 0;
    bool broken = false;
    auto valid = [&](const Entry &e) {
        return e.frames > 0 && e.frames <= BLOCK && e.start >= end && e.start <= LIMIT - e.frames &&
            wav.readAt(buf.data(), e.frames * 2, HEADER + e.start * 2) &&
            checksum(s.session, e, buf.data()) == e.checksum;
    };
    for (size_t i = 0; i < std::max(entries.size(), mirror.size()); ++i) {
        Entry e = i < entries.size() ? entries[i] : Entry{};
        bool ok = valid(e);
        if (i < mirror.size() && std::memcmp(&e, &mirror[i], sizeof(e)) != 0) {
            s.damagedTail = true;
            if ((!ok || e.start != end) && valid(mirror[i])) {
                e = mirror[i];
                ok = true;
            }
        }
        if (!ok) {
            broken = true;
            continue;
        }
        if (broken || e.start != end) s.gap = true;
        if (s.parts.empty() || broken || e.start != end) s.parts.emplace_back();
        s.parts.back().push_back(e);
        s.samples += e.frames;
        end = e.start + e.frames;
        broken = false;
    }
    s.damagedTail = s.damagedTail || broken || wav.size() != HEADER + end * 2;
    return s;
}

bool tryFastScan(const std::string &dir, Scan &out) {
    if (exists(dir + "/overflow")) return false;
    if (!exists(dir + WAV) || !exists(dir + INDEX) || !exists(dir + MIRROR)) return false;
    const File wav(dir + WAV, O_RDONLY);
    const File idx(dir + INDEX, O_RDONLY);
    const File mir(dir + MIRROR, O_RDONLY);
    const auto idxSize = idx.size();
    if (idxSize <= 0 || idxSize != mir.size() || idxSize > 4 * 1024 * 1024 ||
        idxSize % static_cast<int64_t>(sizeof(Entry)) != 0) {
        return false;
    }
    const size_t count = static_cast<size_t>(idxSize) / sizeof(Entry);
    std::vector<Entry> entries(count);
    std::vector<Entry> mirror(count);
    if (!idx.readAt(entries.data(), static_cast<size_t>(idxSize), 0) ||
        !mir.readAt(mirror.data(), static_cast<size_t>(idxSize), 0)) {
        return false;
    }
    if (std::memcmp(entries.data(), mirror.data(), static_cast<size_t>(idxSize)) != 0) {
        return false;
    }
    uint32_t end = 0;
    for (const auto &e : entries) {
        if (e.frames == 0 || e.frames > BLOCK || e.start != end || e.start > LIMIT - e.frames) {
            return false;
        }
        end += e.frames;
    }
    if (end == 0 || wav.size() != static_cast<int64_t>(HEADER) + static_cast<int64_t>(end) * 2) {
        return false;
    }
    out = Scan{};
    out.session = identity(dir);
    out.samples = end;
    out.gap = false;
    out.damagedTail = false;
    out.parts.push_back(std::move(entries));
    return true;
}

Reader::Reader(const std::string &dir, const Scan &s, uint32_t part)
    : wav(dir + WAV, O_RDONLY), source(s), entries(s.parts.at(part)) {}

size_t Reader::read(int16_t *dst, size_t frames) {
    size_t n = 0;
    while (n < frames) {
        if (position == block.size()) {
            if (next == entries.size()) break;
            const Entry &e = entries[next++];
            block.resize(e.frames);
            require(wav.readAt(block.data(), e.frames * 2, HEADER + e.start * 2) &&
                    checksum(source.session, e, block.data()) == e.checksum, READ_ERROR);
            position = 0;
        }
        auto count = std::min(frames - n, block.size() - position);
        std::copy_n(block.data() + position, count, dst + n);
        n += count;
        position += count;
    }
    return n;
}

std::string preview(const std::string &dir, uint32_t part) {
    auto s = scan(dir);
    require(part < s.parts.size(), "未找到可回听的完整录音片段。");
    if (!s.gap) {
        const auto wavPath = dir + WAV;
        Wave expected(s.samples);
        Wave actual(0);
        bool needHeader = true;
        {
            File ro(wavPath, O_RDONLY);
            if (ro.readAt(&actual, HEADER, 0) && std::memcmp(&actual, &expected, HEADER) == 0) {
                needHeader = false;
            }
        }
        if (needHeader) {
            // A force quit can leave an old RIFF length. Keep any torn tail intact.
            header(File(wavPath, O_RDWR), s.samples);
        }
        return wavPath;
    }
    uint64_t partSamples = 0;
    for (const auto &e : s.parts[part]) partSamples += e.frames;
    const uint64_t partBytes = HEADER + partSamples * 2;
    require(available(dir) > static_cast<int64_t>(partBytes) + 20 * 1024 * 1024,
            "本机可用空间不足，无法生成回听片段，原声仍保留。");
    Reader reader(dir, s, part);
    const auto tmp = dir + "/listen.tmp";
    const auto path = dir + "/listen.wav";
    try {
        {
            File file(tmp, O_RDWR | O_CREAT | O_TRUNC);
            std::vector<int16_t> buf(BLOCK);
            uint32_t total = 0;
            while (size_t n = reader.read(buf.data(), buf.size())) {
                file.writeAt(buf.data(), n * 2, HEADER + static_cast<int64_t>(total) * 2);
                total += static_cast<uint32_t>(n);
            }
            Wave h(total);
            file.writeAt(&h, sizeof(h), 0);
        }
        require(rename(tmp.c_str(), path.c_str()) == 0, DISK_ERROR);
        return path;
    } catch (...) {
        unlink(tmp.c_str());
        throw;
    }
}
} // namespace hearth

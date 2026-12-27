#pragma once

#include <atomic>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace hearth {
constexpr uint32_t RATE = 16000;
constexpr uint32_t BLOCK = RATE * 2;
constexpr uint32_t LIMIT = RATE * 5 * 3600;
constexpr uint32_t HEADER = 44;
constexpr char DISK_ERROR[] = "无法保存录音，请检查本机可用空间。";
constexpr char READ_ERROR[] = "原声校验失败，请保留本机文件。";

inline void require(bool condition, const char *message) {
    if (!condition) throw std::runtime_error(message);
}

class File {
public:
    const int fd;
    File(const std::string &path, int flags);
    File(const File &) = delete;
    ~File();
    int64_t size() const;
    bool readAt(void *dst, size_t size, int64_t offset) const;
    void writeAt(const void *src, size_t size, int64_t offset) const;
    void sync() const;
};

int64_t available(const std::string &dir);
int64_t secondsLeft(int64_t freeBytes, uint32_t samples);
void syncDirectory(const std::string &dir);

// A contiguous WAV payload allows immediate replay without copying an entire
// long recording. Each sidecar independently identifies and validates each
// block. Only a synced entry counts towards saved duration.
struct Entry {
    uint32_t start;
    uint32_t frames;
    uint32_t checksum;
};

class Journal {
    File wav;
    File index;
    File mirror;
    uint32_t session;
    uint32_t sequence = 0;
public:
    std::atomic<uint32_t> saved{0};
    explicit Journal(const std::string &dir);
    void commit(const int16_t *samples, uint32_t frames);
    void finalize();
};

struct Scan {
    uint32_t samples = 0;
    std::vector<std::vector<Entry>> parts;
    bool gap = false;
    bool damagedTail = false;
    uint32_t session = 0;
};

Scan scan(const std::string &dir);
bool tryFastScan(const std::string &dir, Scan &out);
std::string preview(const std::string &dir, uint32_t part);
void markGap(const std::string &dir);
void checkDuration(const Scan &source, uint32_t expectedMs);
std::string encode(const std::string &dir, uint32_t expectedMs, std::atomic<uint32_t> &percent,
                   const std::atomic<bool> &cancelled);

class Reader {
    File wav;
    const Scan &source;
    const std::vector<Entry> &entries;
    std::vector<int16_t> block;
    size_t next = 0;
    size_t position = 0;
public:
    Reader(const std::string &dir, const Scan &source, uint32_t part);
    size_t read(int16_t *dst, size_t frames);
};
} // namespace hearth

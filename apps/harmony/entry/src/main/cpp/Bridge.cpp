#include "Mic.h"
#include <memory>
#include <mutex>
#include <napi/native_api.h>

namespace hearth {
namespace {
std::mutex controls;
std::mutex exports;
std::mutex previews;
std::shared_ptr<Mic> active;

struct Progress {
    const std::string dir;
    std::atomic<uint32_t> percent{0};
    explicit Progress(const std::string &path) : dir(path) {}
};
std::shared_ptr<Progress> exporting;

struct Job {
    std::string op;
    std::string dir;
    uint32_t argument = 0;
    std::string path;
    std::string error;
    Scan result;
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;

    void run() {
        require(!dir.empty() && dir[0] == '/' && dir.find("/../") == std::string::npos, READ_ERROR);
        if (op == "scan" || op == "prepare" || op == "preview") {
            auto current = std::atomic_load(&active);
            require(!current || current->dir != dir, "正在录音，请先结束录音。");
            if (op == "scan") {
                result = scan(dir);
            } else if (op == "prepare") {
                std::lock_guard<std::mutex> lock(exports);
                auto progress = std::make_shared<Progress>(dir);
                std::atomic_store(&exporting, progress);
                try {
                    path = encode(dir, argument, progress->percent);
                } catch (...) {
                    std::atomic_store(&exporting, std::shared_ptr<Progress>());
                    throw;
                }
                std::atomic_store(&exporting, std::shared_ptr<Progress>());
            } else {
                std::lock_guard<std::mutex> lock(previews);
                path = preview(dir, argument);
            }
            return;
        }
        std::lock_guard<std::mutex> lock(controls);
        auto current = std::atomic_load(&active);
        if (op == "start") {
            require(!current, "请先结束上一场录音。");
            auto mic = std::make_shared<Mic>(dir);
            mic->start();
            std::atomic_store(&active, mic);
            return;
        }
        require(current && current->dir == dir, "本次录音已结束，请在本机找回中检查。");
        if (op == "resume") {
            current->start();
        } else if (op == "pause") {
            current->pause();
        } else if (op == "stop") {
            current->pause();
            std::atomic_store(&active, std::shared_ptr<Mic>());
            result = scan(dir);
            // A stop may race the last status poll. Don't silently accept a
            // clean-looking file when the device actually interrupted capture.
            if (current->status().captured != result.samples || current->wasInterrupted()) result.damagedTail = true;
            if (current->hasGap()) result.gap = true;
        } else {
            throw std::runtime_error("不支持此录音操作。");
        }
    }
};

napi_value string(napi_env env, const char *value) {
    napi_value result;
    napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &result);
    return result;
}

std::string arg(napi_env env, napi_value argument) {
    char buffer[4096]{};
    size_t n = 0;
    if (napi_get_value_string_utf8(env, argument, buffer, sizeof(buffer), &n) != napi_ok ||
        !n || n >= sizeof(buffer) - 1) return "";
    return std::string(buffer);
}

void number(napi_env env, napi_value obj, const char *key, double value) {
    napi_value n;
    napi_create_double(env, value, &n);
    napi_set_named_property(env, obj, key, n);
}

void boolean(napi_env env, napi_value obj, const char *key, bool value) {
    napi_value b;
    napi_get_boolean(env, value, &b);
    napi_set_named_property(env, obj, key, b);
}

uint32_t ms(uint32_t samples) { return uint64_t(samples) * 1000 / RATE; }

napi_value status(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value argv[1]{};
    napi_get_cb_info(env, info, &count, argv, nullptr, nullptr);
    auto current = std::atomic_load(&active);
    Status s;
    if (current && count && current->dir == arg(env, argv[0])) s = current->status();
    napi_value result;
    napi_create_object(env, &result);
    auto progress = std::atomic_load(&exporting);
    number(env, result, "percent", progress && count && progress->dir == arg(env, argv[0])
        ? progress->percent.load(std::memory_order_relaxed) : 0);
    number(env, result, "durationMs", ms(s.captured));
    number(env, result, "savedMs", ms(s.saved));
    number(env, result, "level", s.level);
    boolean(env, result, "recording", s.recording);
    napi_set_named_property(env, result, "reason", string(env, s.reason));
    napi_set_named_property(env, result, "warning", string(env, s.warning));
    return result;
}

void execute(napi_env, void *data) {
    Job &job = *static_cast<Job *>(data);
    try {
        job.run();
    } catch (const std::runtime_error &e) {
        job.error = e.what();
    } catch (...) {
        job.error = "无法处理本机录音，原件已保留。";
    }
}

void complete(napi_env env, napi_status state, void *data) {
    std::unique_ptr<Job> job(static_cast<Job *>(data));
    napi_value result;
    if (state != napi_ok || !job->error.empty()) {
        auto msg = string(env, job->error.empty() ? "录音操作已取消。" : job->error.c_str());
        napi_create_error(env, nullptr, msg, &result);
        napi_reject_deferred(env, job->deferred, result);
    } else {
        const auto &s = job->result;
        napi_create_object(env, &result);
        number(env, result, "durationMs", ms(s.samples));
        number(env, result, "parts", s.parts.size());
        boolean(env, result, "gap", s.gap);
        boolean(env, result, "damagedTail", s.damagedTail);
        napi_set_named_property(env, result, "path", string(env, job->path.c_str()));
        napi_resolve_deferred(env, job->deferred, result);
    }
    if (job->work) napi_delete_async_work(env, job->work);
}

napi_value run(napi_env env, napi_callback_info info) {
    std::unique_ptr<Job> job(new Job());
    size_t count = 3;
    napi_value argv[3]{};
    napi_get_cb_info(env, info, &count, argv, nullptr, nullptr);
    if (count == 3) {
        job->op = arg(env, argv[0]);
        job->dir = arg(env, argv[1]);
        napi_get_value_uint32(env, argv[2], &job->argument);
    }
    napi_value promise;
    if (napi_create_promise(env, &job->deferred, &promise) != napi_ok) return nullptr;
    if (napi_create_async_work(env, nullptr, string(env, "HearthRecorder"), execute, complete,
                               job.get(), &job->work) != napi_ok ||
        napi_queue_async_work(env, job->work) != napi_ok) {
        complete(env, napi_generic_failure, job.release());
    } else {
        job.release();
    }
    return promise;
}

napi_value init(napi_env env, napi_value module) {
    napi_property_descriptor descriptors[] = {
        {"run", nullptr, run, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"status", nullptr, status, nullptr, nullptr, nullptr, napi_default, nullptr}
    };
    if (napi_define_properties(env, module, sizeof(descriptors) / sizeof(descriptors[0]), descriptors) != napi_ok) {
        napi_throw_error(env, nullptr, "无法注册录音模块。");
        return nullptr;
    }
    return module;
}
} // namespace
} // namespace hearth

NAPI_MODULE(hearth, hearth::init)

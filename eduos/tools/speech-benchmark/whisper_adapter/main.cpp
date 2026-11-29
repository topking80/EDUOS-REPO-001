#include "whisper.h"

#include <openssl/evp.h>
#include <sys/resource.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <limits>
#include <memory>
#include <stdexcept>
#include <thread>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

static std::string json_string(const std::string &line, const std::string &key) {
    const std::string needle = "\"" + key + "\"";
    auto pos = line.find(needle);
    if (pos == std::string::npos) throw std::runtime_error("missing JSON field: " + key);
    pos = line.find(':', pos + needle.size());
    if (pos == std::string::npos) throw std::runtime_error("invalid JSON field: " + key);
    ++pos;
    while (pos < line.size() && (line[pos] == ' ' || line[pos] == '\t')) ++pos;
    if (pos >= line.size() || line[pos++] != '"') throw std::runtime_error("expected JSON string: " + key);
    std::string out;
    while (pos < line.size()) {
        char c = line[pos++];
        if (c == '"') return out;
        if (c != '\\') { out.push_back(c); continue; }
        if (pos >= line.size()) break;
        char e = line[pos++];
        switch (e) {
            case '"': out.push_back('"'); break;
            case '\\': out.push_back('\\'); break;
            case '/': out.push_back('/'); break;
            case 'b': out.push_back('\b'); break;
            case 'f': out.push_back('\f'); break;
            case 'n': out.push_back('\n'); break;
            case 'r': out.push_back('\r'); break;
            case 't': out.push_back('\t'); break;
            default: throw std::runtime_error("unsupported JSON escape in field: " + key);
        }
    }
    throw std::runtime_error("unterminated JSON string: " + key);
}

static std::string escape_json(const std::string &value) {
    std::string out = "\"";
    const char *hex = "0123456789abcdef";
    for (unsigned char c : value) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) { out += "\\u00"; out += hex[c >> 4]; out += hex[c & 15]; }
                else out.push_back(static_cast<char>(c));
        }
    }
    out += '"';
    return out;
}

static std::string sha256_file(const fs::path &path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw std::runtime_error("cannot open model for hashing");
    EVP_MD_CTX *raw = EVP_MD_CTX_new();
    if (!raw) throw std::runtime_error("cannot allocate SHA-256 context");
    std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> ctx(raw, EVP_MD_CTX_free);
    if (EVP_DigestInit_ex(ctx.get(), EVP_sha256(), nullptr) != 1)
        throw std::runtime_error("SHA-256 initialization failed");
    char buffer[1024 * 1024];
    while (input) {
        input.read(buffer, sizeof(buffer));
        const auto count = input.gcount();
        if (count > 0 && EVP_DigestUpdate(ctx.get(), buffer, static_cast<size_t>(count)) != 1)
            throw std::runtime_error("SHA-256 update failed");
    }
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int length = 0;
    if (EVP_DigestFinal_ex(ctx.get(), digest, &length) != 1 || length != 32)
        throw std::runtime_error("SHA-256 finalization failed");
    static const char *hex = "0123456789abcdef";
    std::string result;
    result.reserve(64);
    for (unsigned int i = 0; i < length; ++i) {
        result.push_back(hex[digest[i] >> 4]);
        result.push_back(hex[digest[i] & 15]);
    }
    return result;
}

static uint16_t u16(const unsigned char *p) {
    return static_cast<uint16_t>(p[0] | (static_cast<uint16_t>(p[1]) << 8));
}
static uint32_t u32(const unsigned char *p) {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) |
           (static_cast<uint32_t>(p[3]) << 24);
}

static std::vector<float> read_pcm16_wav(const fs::path &path) {
    const auto file_size = fs::file_size(path);
    if (file_size > 128ULL * 1024ULL * 1024ULL)
        throw std::runtime_error("WAV exceeds 128 MiB safety limit");
    std::ifstream file(path, std::ios::binary);
    if (!file) throw std::runtime_error("cannot open WAV");
    std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(file)), {});
    if (bytes.size() < 44 || std::string(bytes.begin(), bytes.begin() + 4) != "RIFF" ||
        std::string(bytes.begin() + 8, bytes.begin() + 12) != "WAVE")
        throw std::runtime_error("input must be a RIFF/WAVE file");
    bool have_fmt = false, have_data = false;
    uint16_t format = 0, channels = 0, bits = 0, block_align = 0;
    uint32_t sample_rate = 0;
    size_t data_offset = 0, data_size = 0;
    size_t offset = 12;
    while (offset + 8 <= bytes.size()) {
        const std::string id(bytes.begin() + offset, bytes.begin() + offset + 4);
        const uint32_t size = u32(bytes.data() + offset + 4);
        offset += 8;
        if (size > bytes.size() - offset) throw std::runtime_error("truncated WAV chunk");
        if (id == "fmt ") {
            if (size < 16) throw std::runtime_error("invalid WAV fmt chunk");
            format = u16(bytes.data() + offset);
            channels = u16(bytes.data() + offset + 2);
            sample_rate = u32(bytes.data() + offset + 4);
            block_align = u16(bytes.data() + offset + 12);
            bits = u16(bytes.data() + offset + 14);
            have_fmt = true;
        } else if (id == "data" && !have_data) {
            data_offset = offset;
            data_size = size;
            have_data = true;
        }
        offset += size + (size & 1U);
    }
    if (!have_fmt || !have_data || format != 1 || channels != 1 ||
        sample_rate != WHISPER_SAMPLE_RATE || bits != 16 || block_align != 2 ||
        data_size == 0 || data_size % 2 != 0)
        throw std::runtime_error("only non-empty PCM16, mono, 16 kHz WAV is supported");
    if (data_size / 2 > static_cast<size_t>(std::numeric_limits<int>::max()))
        throw std::runtime_error("WAV is too long for whisper.cpp API");
    std::vector<float> samples;
    samples.reserve(data_size / 2);
    for (size_t i = 0; i < data_size; i += 2) {
        const int16_t sample = static_cast<int16_t>(u16(bytes.data() + data_offset + i));
        samples.push_back(static_cast<float>(sample) / 32768.0f);
    }
    return samples;
}

static long peak_rss_bytes() {
    struct rusage usage {};
    if (getrusage(RUSAGE_SELF, &usage) != 0) return -1;
#if defined(__APPLE__)
    return usage.ru_maxrss;
#else
    return usage.ru_maxrss * 1024L;
#endif
}

int main(int argc, char **argv) {
    try {
        if (argc != 4) throw std::runtime_error("usage: eduos-whisper-adapter MODEL MODEL_NAME AUDIO_ROOT");
        const fs::path model = fs::canonical(argv[1]);
        const std::string model_name = argv[2];
        if (model_name.empty() || model_name.size() > 128)
            throw std::runtime_error("model name must contain 1-128 characters");
        const fs::path audio_root = fs::canonical(argv[3]);
        if (!fs::is_regular_file(model) || !fs::is_directory(audio_root))
            throw std::runtime_error("model/audio root must be regular file/directory");
        const std::string model_hash = sha256_file(model);

        const auto load_start = Clock::now();
        whisper_context_params context_params = whisper_context_default_params();
        context_params.use_gpu = false; // CPU-only baseline; acceleration is a separate profile.
        context_params.flash_attn = false;
        whisper_context *ctx = whisper_init_from_file_with_params(model.c_str(), context_params);
        if (!ctx) throw std::runtime_error("whisper model initialization failed");
        const double model_load_seconds =
            std::chrono::duration<double>(Clock::now() - load_start).count();

        std::cout << "{\"type\":\"ready\",\"engine\":\"whisper.cpp\",\"model\":"
                  << escape_json(model_name) << ",\"runtime_version\":"
                  << escape_json(whisper_version()) << ",\"model_sha256\":"
                  << escape_json(model_hash) << ",\"model_load_seconds\":"
                  << model_load_seconds << "}" << std::endl;

        std::string line;
        while (std::getline(std::cin, line)) {
            if (line.size() > 4 * 1024 * 1024) throw std::runtime_error("protocol line exceeds 4 MiB");
            const std::string type = json_string(line, "type");
            if (type == "shutdown") break;
            if (type != "transcribe") throw std::runtime_error("unsupported protocol message");
            const std::string clip_id = json_string(line, "clip_id");
            if (clip_id.empty() || clip_id.size() > 128 ||
                !std::all_of(clip_id.begin(), clip_id.end(), [](unsigned char c) {
                    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                           (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
                })) throw std::runtime_error("invalid clip_id");
            const fs::path requested = fs::canonical(json_string(line, "audio_path"));
            const auto relative = requested.lexically_relative(audio_root);
            if (relative.empty() || relative.is_absolute() ||
                (!relative.empty() && *relative.begin() == "..") ||
                !fs::is_regular_file(requested))
                throw std::runtime_error("audio path is outside approved corpus root");
            const std::string language = json_string(line, "language");
            if (whisper_lang_id(language.c_str()) < 0) throw std::runtime_error("unsupported language code");
            std::vector<float> samples = read_pcm16_wav(requested);

            whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
            params.n_threads = static_cast<int>(std::max(1u, std::thread::hardware_concurrency() > 4 ? 4u : std::thread::hardware_concurrency()));
            params.language = language.c_str();
            params.translate = false;
            params.no_context = true;
            params.no_timestamps = true;
            params.print_progress = false;
            params.print_realtime = false;
            params.print_timestamps = false;
            params.print_special = false;
            params.single_segment = false;

            const auto start = Clock::now();
            const int status = whisper_full(ctx, params, samples.data(), static_cast<int>(samples.size()));
            const double inference_seconds = std::chrono::duration<double>(Clock::now() - start).count();
            if (status != 0) throw std::runtime_error("whisper inference failed");
            std::string transcript;
            const int segments = whisper_full_n_segments(ctx);
            for (int i = 0; i < segments; ++i) {
                const char *part = whisper_full_get_segment_text(ctx, i);
                if (part) transcript += part;
            }
            const long rss = peak_rss_bytes();
            std::cout << "{\"type\":\"result\",\"clip_id\":" << escape_json(clip_id)
                      << ",\"hypothesis_text\":" << escape_json(transcript)
                      << ",\"inference_seconds\":" << inference_seconds;
            if (rss >= 0) std::cout << ",\"peak_rss_bytes\":" << rss;
            std::cout << "}" << std::endl;
        }
        whisper_free(ctx);
        return 0;
    } catch (const std::exception &error) {
        std::cerr << "adapter error: " << error.what() << std::endl;
        return 2;
    }
}

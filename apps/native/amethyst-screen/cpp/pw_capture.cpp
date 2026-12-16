#include "pw_capture.h"

#include <pipewire/pipewire.h>
#include <spa/param/video/format-utils.h>
#include <spa/pod/builder.h>

extern "C" {
#include <libswscale/swscale.h>
#include <libavutil/pixfmt.h>
}

#include <chrono>
#include <cstring>
#include <sys/mman.h>
#include <unistd.h>
#include <vector>

namespace {

struct CaptureState {
    pw_main_loop* loop = nullptr;
    pw_stream* stream = nullptr;
    int target_w = 1280;
    int target_h = 720;
    int src_w = 0;
    int src_h = 0;
    AVPixelFormat src_fmt = AV_PIX_FMT_NONE;
    SwsContext* sws = nullptr;
    std::vector<uint8_t> nv12;
    AmethystFrameCb cb = nullptr;
    void* user_data = nullptr;
    const volatile uint8_t* stop_flag = nullptr;
    std::chrono::steady_clock::time_point t0 = std::chrono::steady_clock::now();
};

AVPixelFormat spa_to_av_fmt(uint32_t fmt) {
    switch (fmt) {
        case SPA_VIDEO_FORMAT_BGRx: return AV_PIX_FMT_BGR0;
        case SPA_VIDEO_FORMAT_BGRA: return AV_PIX_FMT_BGRA;
        case SPA_VIDEO_FORMAT_RGBx: return AV_PIX_FMT_RGB0;
        case SPA_VIDEO_FORMAT_RGBA: return AV_PIX_FMT_RGBA;
        case SPA_VIDEO_FORMAT_NV12: return AV_PIX_FMT_NV12;
        default: return AV_PIX_FMT_NONE;
    }
}

void on_param_changed(void* userdata, uint32_t id, const struct spa_pod* param) {
    auto* st = static_cast<CaptureState*>(userdata);
    if (!param || id != SPA_PARAM_Format) return;
    struct spa_video_info_raw info{};
    if (spa_format_video_raw_parse(param, &info) < 0) return;

    AVPixelFormat fmt = spa_to_av_fmt(info.format);
    if (fmt == AV_PIX_FMT_NONE || info.size.width == 0 || info.size.height == 0) return;

    if (st->sws) {
        sws_freeContext(st->sws);
        st->sws = nullptr;
    }
    st->src_w = static_cast<int>(info.size.width);
    st->src_h = static_cast<int>(info.size.height);
    st->src_fmt = fmt;
    st->sws = sws_getContext(
        st->src_w, st->src_h, st->src_fmt,
        st->target_w, st->target_h, AV_PIX_FMT_NV12,
        SWS_FAST_BILINEAR, nullptr, nullptr, nullptr
    );
    st->nv12.resize(static_cast<size_t>(st->target_w) * st->target_h * 3 / 2);
}

void on_process(void* userdata) {
    auto* st = static_cast<CaptureState*>(userdata);
    if (st->stop_flag && *st->stop_flag) {
        pw_main_loop_quit(st->loop);
        return;
    }
    pw_buffer* b = pw_stream_dequeue_buffer(st->stream);
    if (!b) return;

    struct spa_buffer* buf = b->buffer;
    if (buf->n_datas > 0 && st->sws && !st->nv12.empty()) {
        struct spa_data& d = buf->datas[0];
        uint8_t* mapped = nullptr;
        size_t map_len = 0;
        const uint8_t* src_ptr = nullptr;

        if (d.data) {
            src_ptr = static_cast<const uint8_t*>(d.data) + d.chunk->offset;
        } else if (d.type == SPA_DATA_MemFd && d.fd >= 0) {
            map_len = d.maxsize;
            void* m = mmap(nullptr, map_len, PROT_READ, MAP_SHARED, d.fd, d.mapoffset);
            if (m != MAP_FAILED) {
                mapped = static_cast<uint8_t*>(m);
                src_ptr = mapped + d.chunk->offset;
            }
        }

        if (src_ptr && d.chunk->size > 0) {
            int src_stride = d.chunk->stride > 0 ? d.chunk->stride : (st->src_w * 4);
            const uint8_t* src_slices[4] = {src_ptr, nullptr, nullptr, nullptr};
            int src_strides[4] = {src_stride, 0, 0, 0};
            if (st->src_fmt == AV_PIX_FMT_NV12) {
                src_slices[1] = src_ptr + static_cast<size_t>(src_stride) * st->src_h;
                src_strides[1] = src_stride;
            }
            uint8_t* dst_slices[4] = {
                st->nv12.data(),
                st->nv12.data() + static_cast<size_t>(st->target_w) * st->target_h,
                nullptr,
                nullptr,
            };
            int dst_strides[4] = {st->target_w, st->target_w, 0, 0};
            sws_scale(st->sws, src_slices, src_strides, 0, st->src_h, dst_slices, dst_strides);

            auto now = std::chrono::steady_clock::now();
            int64_t pts_us = std::chrono::duration_cast<std::chrono::microseconds>(now - st->t0).count();
            st->cb(st->nv12.data(), st->nv12.size(), pts_us, st->user_data);
        }

        if (mapped) {
            munmap(mapped, map_len);
        }
    }
    pw_stream_queue_buffer(st->stream, b);
}

void on_state_changed(void* userdata, enum pw_stream_state, enum pw_stream_state state, const char*) {
    auto* st = static_cast<CaptureState*>(userdata);
    if (state == PW_STREAM_STATE_ERROR || state == PW_STREAM_STATE_UNCONNECTED) {
        pw_main_loop_quit(st->loop);
    }
}

} // namespace

extern "C" int amethyst_pw_capture_run(
    int pw_fd,
    uint32_t node_id,
    int target_w,
    int target_h,
    int fps,
    AmethystFrameCb cb,
    void* user_data,
    const volatile uint8_t* stop_flag
) {
    pw_init(nullptr, nullptr);
    CaptureState st;
    st.target_w = target_w;
    st.target_h = target_h;
    st.cb = cb;
    st.user_data = user_data;
    st.stop_flag = stop_flag;

    st.loop = pw_main_loop_new(nullptr);
    if (!st.loop) return -1;

    pw_context* ctx = pw_context_new(pw_main_loop_get_loop(st.loop), nullptr, 0);
    if (!ctx) {
        pw_main_loop_destroy(st.loop);
        return -2;
    }

    int dup_fd = dup(pw_fd);
    pw_core* core = pw_context_connect_fd(ctx, dup_fd, nullptr, 0);
    if (!core) {
        pw_context_destroy(ctx);
        pw_main_loop_destroy(st.loop);
        return -3;
    }

    static pw_stream_events events{};
    events.version = PW_VERSION_STREAM_EVENTS;
    events.state_changed = on_state_changed;
    events.param_changed = on_param_changed;
    events.process = on_process;

    pw_properties* props = pw_properties_new(
        PW_KEY_MEDIA_TYPE, "Video",
        PW_KEY_MEDIA_CATEGORY, "Capture",
        PW_KEY_MEDIA_ROLE, "Screen",
        nullptr
    );
    st.stream = pw_stream_new(core, "amethyst-screen", props);
    if (!st.stream) {
        pw_core_disconnect(core);
        pw_context_destroy(ctx);
        pw_main_loop_destroy(st.loop);
        return -4;
    }

    struct spa_hook listener{};
    pw_stream_add_listener(st.stream, &listener, &events, &st);

    uint8_t pod_buf[1024];
    struct spa_pod_builder b = SPA_POD_BUILDER_INIT(pod_buf, sizeof(pod_buf));
    struct spa_rectangle def_size = SPA_RECTANGLE(static_cast<uint32_t>(target_w), static_cast<uint32_t>(target_h));
    struct spa_rectangle min_size = SPA_RECTANGLE(1, 1);
    struct spa_rectangle max_size = SPA_RECTANGLE(8192, 8192);
    struct spa_fraction def_fps = SPA_FRACTION(static_cast<uint32_t>(fps), 1);
    struct spa_fraction min_fps = SPA_FRACTION(0, 1);
    struct spa_fraction max_fps = SPA_FRACTION(120, 1);

    const struct spa_pod* params[1];
    params[0] = static_cast<const struct spa_pod*>(spa_pod_builder_add_object(
        &b,
        SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat,
        SPA_FORMAT_mediaType, SPA_POD_Id(SPA_MEDIA_TYPE_video),
        SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw),
        SPA_FORMAT_VIDEO_format, SPA_POD_CHOICE_ENUM_Id(
            6,
            SPA_VIDEO_FORMAT_BGRx,
            SPA_VIDEO_FORMAT_BGRx,
            SPA_VIDEO_FORMAT_BGRA,
            SPA_VIDEO_FORMAT_RGBx,
            SPA_VIDEO_FORMAT_RGBA,
            SPA_VIDEO_FORMAT_NV12
        ),
        SPA_FORMAT_VIDEO_size, SPA_POD_CHOICE_RANGE_Rectangle(&def_size, &min_size, &max_size),
        SPA_FORMAT_VIDEO_framerate, SPA_POD_CHOICE_RANGE_Fraction(&def_fps, &min_fps, &max_fps)
    ));

    int res = pw_stream_connect(
        st.stream,
        PW_DIRECTION_INPUT,
        node_id,
        static_cast<pw_stream_flags>(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS),
        params,
        1
    );
    if (res >= 0) {
        pw_main_loop_run(st.loop);
    }

    if (st.sws) sws_freeContext(st.sws);
    pw_stream_destroy(st.stream);
    pw_core_disconnect(core);
    pw_context_destroy(ctx);
    pw_main_loop_destroy(st.loop);
    return res;
}


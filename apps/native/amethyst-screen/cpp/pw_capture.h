#pragma once

#include <cstddef>
#include <cstdint>

extern "C" {
using AmethystFrameCb = void (*)(const uint8_t* nv12, size_t len, int64_t pts_us, void* user_data);

int amethyst_pw_capture_run(
    int pw_fd,
    uint32_t node_id,
    int target_w,
    int target_h,
    int fps,
    AmethystFrameCb cb,
    void* user_data,
    const volatile uint8_t* stop_flag
);
}


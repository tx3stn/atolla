#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

const char* atolla_logo_color_from_argb(const uint32_t* pixels, uint32_t width, uint32_t height);

const char* atolla_logo_color_from_premultiplied_rgba(const uint8_t* pixels, uint32_t width, uint32_t height);

#ifdef __cplusplus
}
#endif

#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

uint8_t atolla_update_install(const unsigned char *bytes,
                              size_t bytes_len,
                              const unsigned char *digest,
                              size_t digest_len,
                              const unsigned char *version,
                              size_t version_len);

const char *atolla_update_platform(void);

#ifdef __cplusplus
}
#endif

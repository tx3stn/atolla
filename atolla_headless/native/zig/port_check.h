#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

bool atolla_port_in_use(const unsigned char *host, size_t host_len, uint16_t port, bool udp);

#ifdef __cplusplus
}
#endif

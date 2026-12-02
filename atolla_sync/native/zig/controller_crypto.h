#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

bool atolla_controller_finish_pairing(
    const uint8_t* secret_hex,
    size_t secret_hex_len,
    const uint8_t* session_id_hex,
    size_t session_id_hex_len,
    const uint8_t* initiator_share_hex,
    size_t initiator_share_hex_len,
    const uint8_t* responder_share_hex,
    size_t responder_share_hex_len,
    uint8_t initiator_confirmation_hex_out[128],
    uint8_t responder_confirmation_hex_out[128],
    uint8_t token_out[64]
);

bool atolla_controller_seal(
    const uint8_t* token,
    size_t token_len,
    const uint8_t* ad,
    size_t ad_len,
    const uint8_t* plaintext,
    size_t plaintext_len,
    uint8_t* sealed_out,
    size_t sealed_len
);

size_t atolla_controller_sealed_length(size_t plaintext_len);

bool atolla_controller_sign_request(
    const uint8_t* token,
    size_t token_len,
    const uint8_t* method,
    size_t method_len,
    const uint8_t* target,
    size_t target_len,
    const uint8_t* body,
    size_t body_len,
    const uint8_t* boot_hex,
    size_t boot_hex_len,
    uint64_t time_ms,
    uint8_t* header_out,
    size_t header_capacity,
    size_t* header_len_out,
    uint8_t nonce_hex_out[32]
);

bool atolla_controller_start_pairing(
    const uint8_t* code,
    size_t code_len,
    const uint8_t* controller_id,
    size_t controller_id_len,
    const uint8_t* controller_name,
    size_t controller_name_len,
    const uint8_t* player_id,
    size_t player_id_len,
    uint8_t secret_hex_out[64],
    uint8_t session_id_hex_out[32],
    uint8_t share_hex_out[64]
);

bool atolla_controller_unseal(
    const uint8_t* token,
    size_t token_len,
    const uint8_t* ad,
    size_t ad_len,
    const uint8_t* sealed,
    size_t sealed_len,
    uint8_t* plaintext_out,
    size_t plaintext_capacity,
    size_t* plaintext_len_out
);

size_t atolla_controller_unsealed_capacity(size_t sealed_len);

bool atolla_controller_verify_stale_refusal(
    const uint8_t* token,
    size_t token_len,
    const uint8_t* boot_hex,
    size_t boot_hex_len,
    uint64_t time_ms,
    const uint8_t* nonce_hex,
    size_t nonce_hex_len,
    const uint8_t* mac_hex,
    size_t mac_hex_len
);

#ifdef __cplusplus
}
#endif

#include "controller_crypto.h"
#include "valdi_core/cpp/JavaScript/ModuleFactoryRegistry.hpp"
#include "valdi_core/cpp/Utils/ValueFunctionWithCallable.hpp"

#include <string>
#include <string_view>

namespace atolla::app {

constexpr const char* kModulePath = "atolla_app/src/ControllerCryptoNative";
constexpr size_t kSignatureCapacity = 256;

namespace {

const uint8_t* bytesOf(std::string_view text) {
    return reinterpret_cast<const uint8_t*>(text.data());
}

Valdi::Value stringValue(const uint8_t* bytes, size_t length) {
    return Valdi::Value(Valdi::StringBox::fromString(std::string(reinterpret_cast<const char*>(bytes), length)));
}

Valdi::Value refuse(const Valdi::ValueFunctionCallContext& callContext, const char* message) {
    callContext.getExceptionTracker().onError(Valdi::Error(message));
    return Valdi::Value::undefined();
}

Valdi::Value finishPairing(const Valdi::ValueFunctionCallContext& callContext) {
    const Valdi::StringBox secret = callContext.getParameterAsString(0);
    const Valdi::StringBox sessionId = callContext.getParameterAsString(1);
    const Valdi::StringBox initiatorShare = callContext.getParameterAsString(2);
    const Valdi::StringBox responderShare = callContext.getParameterAsString(3);
    if (!callContext.getExceptionTracker()) {
        return Valdi::Value::undefined();
    }

    uint8_t initiatorConfirmation[128];
    uint8_t responderConfirmation[128];
    uint8_t token[64];

    if (!atolla_controller_finish_pairing(bytesOf(secret.toStringView()),
                                          secret.toStringView().size(),
                                          bytesOf(sessionId.toStringView()),
                                          sessionId.toStringView().size(),
                                          bytesOf(initiatorShare.toStringView()),
                                          initiatorShare.toStringView().size(),
                                          bytesOf(responderShare.toStringView()),
                                          responderShare.toStringView().size(),
                                          initiatorConfirmation,
                                          responderConfirmation,
                                          token)) {
        return Valdi::Value::undefined();
    }

    return Valdi::Value()
        .setMapValue("initiatorConfirmation", stringValue(initiatorConfirmation, sizeof(initiatorConfirmation)))
        .setMapValue("responderConfirmation", stringValue(responderConfirmation, sizeof(responderConfirmation)))
        .setMapValue("token", stringValue(token, sizeof(token)));
}

Valdi::Value seal(const Valdi::ValueFunctionCallContext& callContext) {
    const Valdi::StringBox token = callContext.getParameterAsString(0);
    const Valdi::StringBox ad = callContext.getParameterAsString(1);
    const Valdi::StringBox plaintext = callContext.getParameterAsString(2);
    if (!callContext.getExceptionTracker()) {
        return Valdi::Value::undefined();
    }

    std::string sealed(atolla_controller_sealed_length(plaintext.toStringView().size()), '\0');

    if (!atolla_controller_seal(bytesOf(token.toStringView()),
                                token.toStringView().size(),
                                bytesOf(ad.toStringView()),
                                ad.toStringView().size(),
                                bytesOf(plaintext.toStringView()),
                                plaintext.toStringView().size(),
                                reinterpret_cast<uint8_t*>(sealed.data()),
                                sealed.size())) {
        return refuse(callContext, "seal: refused its inputs");
    }

    return Valdi::Value(Valdi::StringBox::fromString(sealed));
}

Valdi::Value signRequest(const Valdi::ValueFunctionCallContext& callContext) {
    const Valdi::StringBox token = callContext.getParameterAsString(0);
    const Valdi::StringBox method = callContext.getParameterAsString(1);
    const Valdi::StringBox target = callContext.getParameterAsString(2);
    const Valdi::StringBox body = callContext.getParameterAsString(3);
    const Valdi::StringBox boot = callContext.getParameterAsString(4);
    const double timeMs = callContext.getParameterAsDouble(5);
    if (!callContext.getExceptionTracker()) {
        return Valdi::Value::undefined();
    }

    uint8_t header[kSignatureCapacity];
    size_t headerLength = 0;
    uint8_t nonce[32];

    if (!atolla_controller_sign_request(bytesOf(token.toStringView()),
                                        token.toStringView().size(),
                                        bytesOf(method.toStringView()),
                                        method.toStringView().size(),
                                        bytesOf(target.toStringView()),
                                        target.toStringView().size(),
                                        bytesOf(body.toStringView()),
                                        body.toStringView().size(),
                                        bytesOf(boot.toStringView()),
                                        boot.toStringView().size(),
                                        static_cast<uint64_t>(timeMs),
                                        header,
                                        sizeof(header),
                                        &headerLength,
                                        nonce)) {
        return refuse(callContext, "signRequest: refused its inputs");
    }

    return Valdi::Value()
        .setMapValue("header", stringValue(header, headerLength))
        .setMapValue("nonce", stringValue(nonce, sizeof(nonce)));
}

Valdi::Value startPairing(const Valdi::ValueFunctionCallContext& callContext) {
    const Valdi::StringBox code = callContext.getParameterAsString(0);
    const Valdi::StringBox controllerId = callContext.getParameterAsString(1);
    const Valdi::StringBox controllerName = callContext.getParameterAsString(2);
    const Valdi::StringBox playerId = callContext.getParameterAsString(3);
    if (!callContext.getExceptionTracker()) {
        return Valdi::Value::undefined();
    }

    uint8_t secret[64];
    uint8_t sessionId[32];
    uint8_t share[64];

    if (!atolla_controller_start_pairing(bytesOf(code.toStringView()),
                                         code.toStringView().size(),
                                         bytesOf(controllerId.toStringView()),
                                         controllerId.toStringView().size(),
                                         bytesOf(controllerName.toStringView()),
                                         controllerName.toStringView().size(),
                                         bytesOf(playerId.toStringView()),
                                         playerId.toStringView().size(),
                                         secret,
                                         sessionId,
                                         share)) {
        return refuse(callContext, "startPairing: could not start");
    }

    return Valdi::Value()
        .setMapValue("secret", stringValue(secret, sizeof(secret)))
        .setMapValue("sessionId", stringValue(sessionId, sizeof(sessionId)))
        .setMapValue("share", stringValue(share, sizeof(share)));
}

Valdi::Value unseal(const Valdi::ValueFunctionCallContext& callContext) {
    const Valdi::StringBox token = callContext.getParameterAsString(0);
    const Valdi::StringBox ad = callContext.getParameterAsString(1);
    const Valdi::StringBox sealed = callContext.getParameterAsString(2);
    if (!callContext.getExceptionTracker()) {
        return Valdi::Value::undefined();
    }

    std::string plaintext(atolla_controller_unsealed_capacity(sealed.toStringView().size()), '\0');
    size_t plaintextLength = 0;

    if (!atolla_controller_unseal(bytesOf(token.toStringView()),
                                  token.toStringView().size(),
                                  bytesOf(ad.toStringView()),
                                  ad.toStringView().size(),
                                  bytesOf(sealed.toStringView()),
                                  sealed.toStringView().size(),
                                  reinterpret_cast<uint8_t*>(plaintext.data()),
                                  plaintext.size(),
                                  &plaintextLength)) {
        return Valdi::Value::undefined();
    }

    plaintext.resize(plaintextLength);

    return Valdi::Value(Valdi::StringBox::fromString(plaintext));
}

Valdi::Value verifyStaleRefusal(const Valdi::ValueFunctionCallContext& callContext) {
    const Valdi::StringBox token = callContext.getParameterAsString(0);
    const Valdi::StringBox boot = callContext.getParameterAsString(1);
    const double timeMs = callContext.getParameterAsDouble(2);
    const Valdi::StringBox nonce = callContext.getParameterAsString(3);
    const Valdi::StringBox mac = callContext.getParameterAsString(4);
    if (!callContext.getExceptionTracker()) {
        return Valdi::Value::undefined();
    }

    return Valdi::Value(atolla_controller_verify_stale_refusal(bytesOf(token.toStringView()),
                                                              token.toStringView().size(),
                                                              bytesOf(boot.toStringView()),
                                                              boot.toStringView().size(),
                                                              static_cast<uint64_t>(timeMs),
                                                              bytesOf(nonce.toStringView()),
                                                              nonce.toStringView().size(),
                                                              bytesOf(mac.toStringView()),
                                                              mac.toStringView().size()));
}

Valdi::Value function(Valdi::Value (*body)(const Valdi::ValueFunctionCallContext&)) {
    return Valdi::Value(Valdi::makeShared<Valdi::ValueFunctionWithCallable>(body));
}

} // namespace

class AtollaControllerCryptoModule : public snap::valdi_core::ModuleFactory {
public:
    AtollaControllerCryptoModule() = default;
    ~AtollaControllerCryptoModule() override = default;

    Valdi::StringBox getModulePath() final {
        return Valdi::StringBox::fromCString(kModulePath);
    }

    Valdi::Value loadModule() final {
        return Valdi::Value()
            .setMapValue("finishPairing", function(finishPairing))
            .setMapValue("seal", function(seal))
            .setMapValue("signRequest", function(signRequest))
            .setMapValue("startPairing", function(startPairing))
            .setMapValue("unseal", function(unseal))
            .setMapValue("verifyStaleRefusal", function(verifyStaleRefusal));
    }
};

static auto kRegisterModule = Valdi::RegisterModuleFactory::registerTyped<AtollaControllerCryptoModule>();

} // namespace atolla::app

#include "update.h"
#include "valdi_core/cpp/JavaScript/ModuleFactoryRegistry.hpp"
#include "valdi_core/cpp/Utils/ValueFunctionWithCallable.hpp"
#include "valdi_core/cpp/Utils/ValueTypedArray.hpp"

namespace atolla::headless {

constexpr const char* kModulePath = "atolla_headless/src/UpdateNative";

class AtollaUpdateModule : public snap::valdi_core::ModuleFactory {
public:
    AtollaUpdateModule() = default;
    ~AtollaUpdateModule() override = default;

    Valdi::StringBox getModulePath() final {
        return Valdi::StringBox::fromCString(kModulePath);
    }

    Valdi::Value loadModule() final {
        return Valdi::Value()
            .setMapValue(
                "atollaUpdateInstall",
                Valdi::Value(Valdi::makeShared<Valdi::ValueFunctionWithCallable>(
                    [](const Valdi::ValueFunctionCallContext& callContext) -> Valdi::Value {
                        const Valdi::ValueTypedArray* release = callContext.getParameter(0).getTypedArray();
                        const Valdi::StringBox digest = callContext.getParameterAsString(1);
                        const Valdi::StringBox version = callContext.getParameterAsString(2);
                        if (!callContext.getExceptionTracker()) {
                            return Valdi::Value::undefined();
                        }

                        if (release == nullptr) {
                            callContext.getExceptionTracker().onError(
                                Valdi::Error("atollaUpdateInstall: release must be a Uint8Array"));
                            return Valdi::Value::undefined();
                        }

                        const Valdi::BytesView& bytes = release->getBuffer();
                        const std::string_view digestBytes = digest.toStringView();
                        const std::string_view versionBytes = version.toStringView();

                        return Valdi::Value(static_cast<int32_t>(atolla_update_install(
                            reinterpret_cast<const unsigned char*>(bytes.data()),
                            bytes.size(),
                            reinterpret_cast<const unsigned char*>(digestBytes.data()),
                            digestBytes.size(),
                            reinterpret_cast<const unsigned char*>(versionBytes.data()),
                            versionBytes.size())));
                    })))
            .setMapValue("atollaUpdatePlatform",
                         Valdi::Value(Valdi::makeShared<Valdi::ValueFunctionWithCallable>(
                             [](const Valdi::ValueFunctionCallContext&) -> Valdi::Value {
                                 return Valdi::Value(atolla_update_platform());
                             })));
    }
};

static auto kRegisterModule = Valdi::RegisterModuleFactory::registerTyped<AtollaUpdateModule>();

} // namespace atolla::headless

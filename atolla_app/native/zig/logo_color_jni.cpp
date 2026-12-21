#include <jni.h>
#include <cstdint>
#include "logo_color.h"

extern "C" JNIEXPORT jstring JNICALL
Java_com_tx3stn_atolla_AtollaCacheImageLoader_nativeLogoColorFromPixels(
    JNIEnv* env, jobject, jintArray pixels, jint width, jint height) {

    const jsize len = env->GetArrayLength(pixels);
    if (width <= 0 || height <= 0) return nullptr;
    if (static_cast<int64_t>(width) * static_cast<int64_t>(height) > len) return nullptr;

    jint* argb = env->GetIntArrayElements(pixels, nullptr);
    if (!argb) return nullptr;

    const char* color = atolla_logo_color_from_argb(
        reinterpret_cast<const uint32_t*>(argb),
        static_cast<uint32_t>(width),
        static_cast<uint32_t>(height));
    env->ReleaseIntArrayElements(pixels, argb, JNI_ABORT);

    return env->NewStringUTF(color);
}

#!/usr/bin/env bash
# Native pieces of the Android app that CI adds next to llama.cpp (.github/workflows/android.yml):
#   ci-native.sh deps <abi>     the sherpa-onnx voice runtime (pinned AAR, SHA-256 checked) and its C header,
#                               then exports SHERPA_DIR for the Gradle build
#   ci-native.sh sd <abi>       stable-diffusion.cpp's sd-cli at the desktop's pinned tag, built with the NDK and
#                               put in the app's library folder as libhivesd.so (run as a process by ImageEngine)
#   ci-native.sh vulkan <abi>   llama.cpp's Vulkan backend as libggml-vulkan.so (optional: the tuner measures it)
# Needs ANDROID_HOME, NDK_VERSION, CMAKE_VERSION, and for sd/vulkan the native project (android/native).
# Pins (env, set in the workflow): SHERPA_VERSION, SHERPA_AAR_SHA256, SHERPA_CAPI_SHA256, SD_CPP_TAG,
# SD_CPP_COMMIT, VULKAN_HEADERS_TAG, VULKAN_HEADERS_COMMIT, LLAMA_DIR.
set -euo pipefail

cmd="${1:?deps|sd|vulkan}"
abi="${2:?abi}"
sdk="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
ndk="$sdk/ndk/$NDK_VERSION"
cmake="$sdk/cmake/$CMAKE_VERSION/bin/cmake"
ninja="$sdk/cmake/$CMAKE_VERSION/bin/ninja"
work="${RUNNER_TEMP:-/tmp}/hivedesk-native"
root="$(cd "$(dirname "$0")/../.." && pwd)"
jnilibs="$root/android/native/app/src/main/jniLibs/$abi"
mkdir -p "$work"

case "$cmd" in
  deps)
    aar="$work/sherpa-onnx-${SHERPA_VERSION#v}.aar"
    [ -f "$aar" ] || curl -fsSL --retry 3 -o "$aar" "https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_VERSION}/sherpa-onnx-${SHERPA_VERSION#v}.aar"
    echo "${SHERPA_AAR_SHA256}  $aar" | sha256sum -c -
    out="$work/sherpa"
    rm -rf "$out" && mkdir -p "$out/jni/$abi" "$out/include"
    unzip -q -j -o "$aar" "jni/$abi/libonnxruntime.so" "jni/$abi/libsherpa-onnx-c-api.so" -d "$out/jni/$abi"
    curl -fsSL --retry 3 -o "$out/include/c-api.h" "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/${SHERPA_VERSION}/sherpa-onnx/c-api/c-api.h"
    echo "${SHERPA_CAPI_SHA256}  $out/include/c-api.h" | sha256sum -c -
    ls -la "$out/jni/$abi"
    if [ -n "${GITHUB_ENV:-}" ]; then echo "SHERPA_DIR=$out" >> "$GITHUB_ENV"; else echo "SHERPA_DIR=$out"; fi
    ;;
  sd)
    src="$work/stable-diffusion.cpp"
    if [ ! -d "$src/.git" ]; then
      git clone --depth 1 --branch "$SD_CPP_TAG" --recurse-submodules --shallow-submodules https://github.com/leejet/stable-diffusion.cpp "$src"
    fi
    test "$(git -C "$src" rev-parse HEAD)" = "$SD_CPP_COMMIT" || { echo "::error::stable-diffusion.cpp $SD_CPP_TAG is not commit $SD_CPP_COMMIT"; exit 1; }
    # No network code (SD_OPENSSL), no WebP/WebM; one static program; Android 9 (API 28) and later: it starts helper processes with posix_spawn; older phones send pictures to the computer.
    "$cmake" -S "$src" -B "$work/sd-$abi" -G Ninja -DCMAKE_MAKE_PROGRAM="$ninja" \
      -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-28 \
      -DCMAKE_BUILD_TYPE=Release -DSD_OPENSSL=OFF -DSD_WEBP=OFF -DSD_WEBM=OFF -DSD_BUILD_SHARED_LIBS=OFF -DSD_BUILD_PCH=OFF \
      -DGGML_OPENMP=OFF -DGGML_NATIVE=OFF
    "$cmake" --build "$work/sd-$abi" --target sd-cli -j "$(nproc)"
    bin="$(find "$work/sd-$abi" -type f -name sd-cli | head -1)"
    test -n "$bin" || { echo "::error::sd-cli was not built"; exit 1; }
    mkdir -p "$jnilibs"
    "$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip" -o "$jnilibs/libhivesd.so" "$bin"
    file "$jnilibs/libhivesd.so" || true
    ls -la "$jnilibs/libhivesd.so"
    ;;
  vulkan)
    vkh="$work/Vulkan-Headers"
    if [ ! -d "$vkh/.git" ]; then git clone --depth 1 --branch "$VULKAN_HEADERS_TAG" https://github.com/KhronosGroup/Vulkan-Headers "$vkh"; fi
    test "$(git -C "$vkh" rev-parse HEAD)" = "$VULKAN_HEADERS_COMMIT" || { echo "::error::Vulkan-Headers $VULKAN_HEADERS_TAG is not commit $VULKAN_HEADERS_COMMIT"; exit 1; }
    "$cmake" -S "$LLAMA_DIR" -B "$work/vk-$abi" -G Ninja -DCMAKE_MAKE_PROGRAM="$ninja" \
      -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-28 \
      -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DGGML_BACKEND_DL=ON -DGGML_VULKAN=ON -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
      -DLLAMA_BUILD_COMMON=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_TOOLS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_SERVER=OFF -DLLAMA_OPENSSL=OFF \
      -DVulkan_INCLUDE_DIR="$vkh/include" -DVulkan_GLSLC_EXECUTABLE="$ndk/shader-tools/linux-x86_64/glslc" -DCMAKE_CXX_FLAGS="-I$vkh/include"
    "$cmake" --build "$work/vk-$abi" --target ggml-vulkan -j "$(nproc)"
    lib="$(find "$work/vk-$abi" -type f -name 'libggml-vulkan.so' | head -1)"
    test -n "$lib" || { echo "::error::libggml-vulkan.so was not built"; exit 1; }
    mkdir -p "$jnilibs"
    "$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip" -o "$jnilibs/libggml-vulkan.so" "$lib"
    ls -la "$jnilibs/libggml-vulkan.so"
    ;;
  *) echo "unknown command $cmd" >&2; exit 2 ;;
esac

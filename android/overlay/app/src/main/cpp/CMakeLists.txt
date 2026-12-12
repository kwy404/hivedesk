# The on-device model: llama.cpp (cloned by CI at the pinned tag into LLAMA_DIR) and the JNI bridge.
# The on-device voice: the prebuilt sherpa-onnx C API (SHERPA_DIR, unpacked by CI from the pinned AAR:
# include/c-api.h and jni/<abi>/lib*.so) and its JNI bridge, a separate library so the chat still
# works on a build without it.
cmake_minimum_required(VERSION 3.22.1)
project(hivellama LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT DEFINED LLAMA_DIR OR NOT EXISTS "${LLAMA_DIR}/CMakeLists.txt")
  message(FATAL_ERROR "LLAMA_DIR must point at a llama.cpp checkout (see .github/workflows/android.yml)")
endif()

# Shared ggml backends, one CPU variant per ARM feature level, picked at run time for this phone.
set(BUILD_SHARED_LIBS ON CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_BACKEND_DL ON CACHE BOOL "" FORCE)
set(GGML_CPU_ALL_VARIANTS ON CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)

add_subdirectory(${LLAMA_DIR} build-llama)

add_library(hivellama SHARED hive_llama.cpp)
target_compile_options(hivellama PRIVATE -O3 -Wno-deprecated-declarations)
target_link_libraries(hivellama llama ggml android log)

if(DEFINED SHERPA_DIR AND EXISTS "${SHERPA_DIR}/jni/${ANDROID_ABI}/libsherpa-onnx-c-api.so")
  add_library(sherpa_capi SHARED IMPORTED)
  set_target_properties(sherpa_capi PROPERTIES IMPORTED_LOCATION "${SHERPA_DIR}/jni/${ANDROID_ABI}/libsherpa-onnx-c-api.so")
  add_library(onnxruntime SHARED IMPORTED)
  set_target_properties(onnxruntime PROPERTIES IMPORTED_LOCATION "${SHERPA_DIR}/jni/${ANDROID_ABI}/libonnxruntime.so")
  add_library(hivevoice SHARED hive_voice.cpp)
  target_include_directories(hivevoice PRIVATE "${SHERPA_DIR}/include")
  target_compile_options(hivevoice PRIVATE -O2 -Wno-deprecated-declarations)
  target_link_libraries(hivevoice sherpa_capi onnxruntime android log)
else()
  message(WARNING "SHERPA_DIR is not set: the APK has no on-device voice (the system voice is used)")
endif()

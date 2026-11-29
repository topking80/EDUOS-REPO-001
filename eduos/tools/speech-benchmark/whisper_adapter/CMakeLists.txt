cmake_minimum_required(VERSION 3.20)
project(eduos_whisper_adapter LANGUAGES C CXX)

if(NOT DEFINED WHISPER_CPP_SOURCE_DIR OR NOT IS_DIRECTORY "${WHISPER_CPP_SOURCE_DIR}")
  message(FATAL_ERROR "Set WHISPER_CPP_SOURCE_DIR to the verified whisper.cpp v1.9.6 source checkout")
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Evaluation build: disable optional network/audio examples and accelerator backends.
set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(WHISPER_CURL OFF CACHE BOOL "" FORCE)
set(WHISPER_SDL2 OFF CACHE BOOL "" FORCE)
set(WHISPER_COMMON_FFMPEG OFF CACHE BOOL "" FORCE)
set(WHISPER_OPENVINO OFF CACHE BOOL "" FORCE)
set(WHISPER_VITISAI OFF CACHE BOOL "" FORCE)
set(GGML_CUDA OFF CACHE BOOL "" FORCE)
set(GGML_METAL OFF CACHE BOOL "" FORCE)
set(GGML_VULKAN OFF CACHE BOOL "" FORCE)
set(GGML_RPC OFF CACHE BOOL "" FORCE)

find_package(OpenSSL REQUIRED COMPONENTS Crypto)
add_subdirectory("${WHISPER_CPP_SOURCE_DIR}" "${CMAKE_BINARY_DIR}/whisper.cpp" EXCLUDE_FROM_ALL)

add_executable(eduos-whisper-adapter main.cpp)
target_link_libraries(eduos-whisper-adapter PRIVATE whisper OpenSSL::Crypto)
target_compile_options(eduos-whisper-adapter PRIVATE
  $<$<CXX_COMPILER_ID:GNU,Clang>:-Wall;-Wextra;-Wpedantic;-Wconversion;-Werror>
)

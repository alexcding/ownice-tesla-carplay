#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
cd "$src/../../../../build/carplay-audio"
export ZIG_GLOBAL_CACHE_DIR="$PWD/../airplay-alac/zig" ZIG_LOCAL_CACHE_DIR="$PWD/bench/zig-cache"
lib=bench/ffmpeg-7.1.3
zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -O3 -std=c++11 -fno-exceptions -fno-rtti -fno-sanitize=all -static -s \
    -Wall -Wextra -Werror -I"$src/.." -Imhi2/apac_decoder/include -isystem "$lib" \
    "$src/run.cpp" "$src/../buffer.cpp" objects/*.cpp.o "$lib/libavcodec/libavcodec.a" "$lib/libavutil/libavutil.a" -lm -o bench/run
file bench/run

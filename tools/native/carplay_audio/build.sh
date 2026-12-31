#!/bin/sh
set -eu
src="$(cd "$(dirname "$0")" && pwd)"
python3 -I "$src/fetch.py"
cd "$src/../../../build/carplay-audio"
export ZIG_GLOBAL_CACHE_DIR="$PWD/../airplay-alac/zig" ZIG_LOCAL_CACHE_DIR="$PWD/../airplay-alac/zig-local"
export CXXFLAGS="-target arm-linux-musleabihf -mcpu=cortex_a7 -O3 -fno-exceptions -fno-rtti -fno-sanitize=all -Imhi2/apac_decoder/include -std=c++11"
mkdir -p objects
printf '%s\n' mhi2/apac_decoder/src/*.cpp | xargs -P 4 -n 1 sh -ec '
    zig cc $CXXFLAGS -c "$1" -o "objects/${1##*/}.o"
' arm
zig cc $CXXFLAGS -Wall -Wextra -Werror -static -s "$src/buffer.cpp" "$src/check.cpp" objects/*.cpp.o -lm -o check

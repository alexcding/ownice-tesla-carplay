#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
cd "$src/../../../build/carplay-audio"
out=stereo-pcm
case "${1:-}" in
    --rate-events) out=rate-events; set -- -DOWNICE_TWO_CHANNEL -DOWNICE_RATE_EVENTS ;;
    --two-channel) out=two-channel; set -- -DOWNICE_TWO_CHANNEL ;;
    '') set -- ;;
    *) exit 2 ;;
esac
mkdir -p "$out"
export ZIG_GLOBAL_CACHE_DIR="$PWD/../airplay-alac/zig" ZIG_LOCAL_CACHE_DIR="$PWD/../airplay-alac/zig-local"
zig cc -target arm-linux-gnueabihf.2.17 -mcpu=cortex_a7 -O2 -std=c11 -s -Wall -Wextra -Werror \
    -DOWNICE_STEREO_PCM "$@" -shared -fPIC -fvisibility=hidden -Wl,-soname,libownice103.so -Wl,-z,defs \
    "$src/bridge.c" "$src/server.c" "$src/zlink.c" "$src/receiver.c" \
    -L../hardware-check -lCoreUtils -lpthread -ldl -o "$out/libownice103.so"
shasum -a 256 "$out/libownice103.so"

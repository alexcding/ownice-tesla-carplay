#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
sh "$src/build_session.sh"
cd "$src/../../../build/carplay-audio"
mkdir -p current
export ZIG_GLOBAL_CACHE_DIR="$PWD/../airplay-alac/zig" ZIG_LOCAL_CACHE_DIR="$PWD/../airplay-alac/zig-local"
zig cc -target arm-linux-gnueabihf.2.17 -mcpu=cortex_a7 -O2 -std=c11 -s -Wall -Wextra -Werror \
    -shared -fPIC -fvisibility=hidden -Wl,-soname,libownice103.so -Wl,-z,defs \
    "$src/bridge.c" "$src/server.c" "$src/zlink.c" "$src/receiver.c" \
    -L../hardware-check -lCoreUtils -lpthread -ldl -o current/libownice103.so
python3 -I "$src/receiver.py"

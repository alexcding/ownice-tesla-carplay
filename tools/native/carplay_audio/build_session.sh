#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
sh "$src/build.sh"
cd "$src/../../../build/carplay-audio"
mkdir -p current
sysroot="$PWD/../airplay-alac/ap2/sysroot/usr"
export ZIG_GLOBAL_CACHE_DIR="$PWD/../airplay-alac/zig" ZIG_LOCAL_CACHE_DIR="$PWD/../airplay-alac/zig-local"
zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -O3 -std=c++11 -fno-exceptions -fno-rtti \
    -static -s -Wall -Wextra -Werror -Imhi2/apac_decoder/include -isystem "$sysroot/include" \
    "$src/session.cpp" "$src/buffer.cpp" -DCP103_CHECK "$src/worker.cpp" "$src/session_check.cpp" objects/*.cpp.o \
    -L"$sysroot/lib" -lplist-2.0 -lsodium -lavcodec -lavutil -lm -o current/session-check
zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -O3 -std=c++11 -fno-exceptions -fno-rtti \
    -static -s -Wall -Wextra -Werror -Imhi2/apac_decoder/include -isystem "$sysroot/include" \
    "$src/session.cpp" "$src/buffer.cpp" "$src/worker.cpp" objects/*.cpp.o \
    -L"$sysroot/lib" -lplist-2.0 -lsodium -lavcodec -lavutil -lm -o current/cp103-worker
zig cc -target arm-linux-gnueabihf.2.17 -mcpu=cortex_a7 -O2 -std=c11 -s -Wall -Wextra -Werror \
    -DOWNICE_ASYNC_MEDIA -shared -fPIC "$src/bridge.c" "$src/server.c" "$src/zlink.c" -lpthread -ldl -o current/libcp103-bridge.so
zig cc -target arm-linux-gnueabihf.2.17 -mcpu=cortex_a7 -O2 -std=c11 -s -Wall -Wextra -Werror \
    -DDELIVERY_PROBE -DOWNICE_ASYNC_MEDIA "$src/bridge_check.c" "$src/display_delivery_check.c" \
    -Lcurrent -lcp103-bridge -ldl -lpthread -o current/bridge-check

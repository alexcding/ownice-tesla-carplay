#!/bin/sh
# Build standalone ARMv7 test programs only. Pass the official 1.1.1w source archive.
# Needs Clang/llvm-ar/llvm-ranlib on PATH and Zig with musl headers.
set -eu
tools=$(cd "$(dirname "$0")" && pwd)
source_zip=${1:?expected openssl-1.1.1w.tar.gz}
sha256=cf3098950cb4d853ad95c0841f1f9c6d3dc102dccfcacd521d93925208b76ac8
[ "$(shasum -a 256 "$source_zip" | cut -d' ' -f1)" = "$sha256" ] || exit 1
mkdir -p "$tools/../build"
work=$(mktemp -d "$tools/../build/records.XXXXXX")
echo "Building in $work"
tar -xzf "$source_zip" -C "$work"
cd "$work"
export CC="$PWD/cc" AR=llvm-ar RANLIB=llvm-ranlib
export inc="${ZIG_LIB_DIR:-$(zig env | sed -n 's/.*\.lib_dir = "\(.*\)",/\1/p')}/libc/include"
test -d "$inc/arm-linux-musl"
cat > cc <<'COMPILER'
#!/bin/sh
exec clang -target arm-linux-musleabihf -mcpu=cortex-a7 -mfpu=neon-vfpv4 -mfloat-abi=hard -marm \
    -ffunction-sections -fdata-sections -isystem "$inc/arm-linux-musl" -isystem "$inc/generic-musl" \
    -isystem "$inc/arm-linux-any" -isystem "$inc/any-linux-any" "$@"
COMPILER
chmod +x cc
for variant in arm generic; do
    mkdir "$variant"
    target=linux-armv4
    if [ "$variant" = generic ]; then target=linux-generic32; fi
    (
        cd "$variant"
        perl ../openssl-1.1.1w/Configure "$target" no-tests no-shared no-dso no-engine \
            no-async no-ui-console no-stdio -O3 >configure.log
        make -j8 build_generated >build.log 2>&1
        make -j8 libcrypto.a >>build.log 2>&1
    )
    set --
    if [ "$variant" = generic ]; then set -- -DHYBRID; fi
    ./cc -I"$variant/include" -Iopenssl-1.1.1w/include -O2 -Wall -Wextra -Werror "$@" \
        -c "$tools/bench_tls_records.c" -o "$variant/bench.o"
    # Resolve ChaCha20 from the same ARM object in both executables.
    set --
    if [ "$variant" = generic ]; then set -- arm/crypto/chacha/chacha-armv4.o; fi
    zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -static -O2 -Wl,--gc-sections \
        "$variant/bench.o" "$@" "$variant/libcrypto.a" -o "$variant/bench"
    llvm-nm "$variant/bench" >"$variant/symbols"
    grep -qi chacha20_neon "$variant/symbols"
    llvm-strip "$variant/bench"
done
grep -q poly1305_blocks_neon arm/symbols
if grep -q poly1305_blocks_neon generic/symbols; then exit 1; fi
# Isolate authentication costs by changing only the complete upstream
# Poly1305 module, including its matching initialization and finalization.
mkdir poly
zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -static -O2 -Wl,--gc-sections \
    generic/bench.o arm/crypto/chacha/chacha-armv4.o arm/crypto/poly1305/poly1305.o \
    arm/crypto/poly1305/poly1305-armv4.o generic/libcrypto.a -o poly/bench
llvm-nm poly/bench >poly/symbols
grep -qi chacha20_neon poly/symbols
grep -q poly1305_blocks_neon poly/symbols
llvm-strip poly/bench
echo "Built $work"

#!/bin/sh
# Build a separate ARM benchmark library. Leave the receiver sysroot intact.
set -eu
root=$(cd "$(dirname "$0")/../../../.." && pwd)
dir="$root/build/carplay-audio/bench"
archive="$root/build/airplay-alac/ap2/ffmpeg.tar.xz"
test "$(shasum -a 256 "$archive" | cut -d ' ' -f1)" = f0bf043299db9e3caacb435a712fc541fbb07df613c4b893e8b77e67baf3adbe
mkdir -p "$dir/bin"
cd "$dir"
tar -xf "$archive"
export ZIG_GLOBAL_CACHE_DIR="$root/build/airplay-alac/zig" ZIG_LOCAL_CACHE_DIR="$dir/zig-cache"
cat > bin/armcc <<'CC'
#!/bin/sh
exec zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -O3 -fno-sanitize=all "$@"
CC
chmod +x bin/armcc
export PATH="$dir/bin:$PATH"
cd ffmpeg-7.1.3
./configure --target-os=linux --arch=arm --enable-cross-compile --cc=armcc --host-cc=cc --ar='zig ar' --ranlib='zig ranlib' --nm=nm --disable-stripping --disable-asm --disable-runtime-cpudetect --disable-network --disable-everything --disable-programs --disable-doc --disable-debug --disable-avdevice --disable-avfilter --disable-swscale --disable-swresample --disable-avformat --disable-autodetect --enable-decoder=alac,aac,flac --enable-encoder=alac,aac,flac > ../configure.log 2>&1 || { tail -16 ffbuild/config.log; exit 1; }
make -j8 libavcodec/libavcodec.a libavutil/libavutil.a > ../compile.log 2>&1 || { tail -20 ../compile.log; exit 1; }

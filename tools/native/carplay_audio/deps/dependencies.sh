#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$src/../../../../build/airplay-alac/ap2"
cd "$src/../../../../build/airplay-alac/ap2"
python3 -I "$src/fetch.py"
tar -xf ffmpeg.tar.xz
set -e
export ZIG_GLOBAL_CACHE_DIR="$PWD/../zig" ZIG_LOCAL_CACHE_DIR="$PWD/../zig-local"
mkdir -p bin sysroot
cat > bin/armcc <<'EOF'
#!/bin/sh
exec zig cc -target arm-linux-musleabihf -mcpu=cortex_a7 -Os -fno-sanitize=all "$@"
EOF
chmod +x bin/armcc
export PATH="$PWD/bin:$PATH"
cd ffmpeg-7.1.3
./configure --target-os=linux --arch=arm --enable-cross-compile --cc=armcc --host-cc=cc --ar='zig ar' --ranlib='zig ranlib' --nm=nm --disable-stripping --disable-asm --disable-runtime-cpudetect --disable-network --disable-everything --disable-programs --disable-doc --disable-debug --disable-avdevice --disable-avfilter --disable-swscale --disable-autodetect --enable-small --enable-decoder=alac,aac,pcm_s16be,pcm_s16le,pcm_s24le,pcm_s24be --enable-parser=aac --enable-demuxer=aac --prefix="$PWD/../sysroot/usr" > ../config-log 2>&1 || { tail -12 ffbuild/config.log; exit 1; }
make -j6 install > ../ffbuild.log 2>&1 || { tail -13 ../ffbuild.log; exit 1; }

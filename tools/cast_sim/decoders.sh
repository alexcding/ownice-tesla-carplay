#!/bin/bash
# Build only the two decoder families used by the simulator's ARM audio bridge.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$PWD/build/cast"
mkdir -p "$work"
export ZIG_GLOBAL_CACHE_DIR="$work/cache"
cd "$work"
archive=ffmpeg-9.1.tar.xz
if [[ ! -f "$archive" ]]; then
  curl -fLsS "https://ffmpeg.org/releases/$archive" -o "$archive.part"
  mv "$archive.part" "$archive"
fi
echo "1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433  $archive" | shasum -a 256 -c -
if [[ ! -d ffmpeg-9.1 ]]; then tar -xJf "$archive"; fi
cd ffmpeg-9.1
if [[ ! -f ffbuild/config.mak || "$work/../../tools/cast_sim/decoders.sh" -nt ffbuild/config.mak ]]; then
  ./configure --enable-cross-compile --arch=arm --target-os=linux \
    --cc='zig cc -target arm-linux-musleabihf' --ar='zig ar' --ranlib='zig ranlib' \
    --disable-autodetect --disable-everything --disable-programs --disable-doc \
    --disable-network --disable-asm --disable-debug --disable-pthreads --disable-avdevice \
    --disable-avfilter --disable-avformat --disable-swscale --disable-swresample \
    --enable-decoder=alac,aac --enable-small
fi
make -j6 libavcodec/libavcodec.a libavutil/libavutil.a

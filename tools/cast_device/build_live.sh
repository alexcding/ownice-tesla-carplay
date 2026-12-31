#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=$PWD
out="$root/build/live-cast/${1:-host}"
mkdir -p "$out"
export GOCACHE="$root/build/live-cast/cache" CGO_ENABLED=0
if [ -x "$root/build/cast/go/bin/go" ]; then PATH="$root/build/cast/go/bin:$PATH"; fi
case "${1:-host}" in
 host) cc -O2 -Wall -Wextra -Werror tools/native/cast_demux.c -o "$out/cast-demux";;
 arm) export GOOS=linux GOARCH=arm GOARM=7 ZIG_GLOBAL_CACHE_DIR="$root/build/live-cast/zig"
      zig cc -target arm-linux-musleabihf -O2 -static -Wall -Wextra -Werror tools/native/cast_demux.c -o "$out/cast-demux";;
 *) exit 2;;
esac
cd tools/native/cast
go build -trimpath -ldflags='-s -w' -o "$out/receiver" .
file "$out/"*

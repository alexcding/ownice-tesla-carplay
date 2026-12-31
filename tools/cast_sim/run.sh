#!/bin/bash
# Guest contains the test programs, two pinned Debian packages and disposable test credentials.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
cache=${1:?Usage: bash tools/cast_sim/run.sh runtime-cache --source or oc28-package}
package=${2:?Pass --source or the archived view-area package}
work="$PWD/build/cast"
mkdir -p "$work"
tmp=$(mktemp -d "$work/test.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
root=$tmp/root
mkdir -p "$root"/{dev,sys,proc,bin}
export ZIG_GLOBAL_CACHE_DIR="$work/cache"
if [[ ${SIM_MIRACAST_ONLY:-0} != 1 || ${SIM_WEB:-0} == 1 ]]; then
    bash tools/cast_sim/decoders.sh
    ff="$work/ffmpeg-9.1"
    zig cc -target arm-linux-musleabihf -O2 -static -s -Wall -Wextra -Werror -I"$ff" \
        tools/cast_sim/air_audio.c "$ff/libavcodec/libavcodec.a" "$ff/libavutil/libavutil.a" -lm -o "$root/bin/air_audio"
fi
zig cc -target arm-linux-musleabihf -O2 -static -Wall -Wextra -Werror tools/cast_sim/mp2t.c -o "$root/bin/mp2t"
export GOCACHE="$work/gocache" GOTOOLCHAIN=local GOPROXY=off CGO_ENABLED=0
if [[ -x "$work/go/bin/go" ]]; then export PATH="$work/go/bin:$PATH"; fi
(cd tools/native/cast && GOOS=linux GOARCH=arm GOARM=7 go build -trimpath -ldflags="-s -w" -o "$root/bin/cast" .)
(cd tools/native/cast && GOOS=linux GOARCH=arm GOARM=7 go test -c -trimpath -ldflags="-s -w" -o "$root/bin/check" .)
# Disposable TLS identity for the paired loopback Cast sender and receiver.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$tmp/test.key" -out "$tmp/test.crt" 2>"$tmp/openssl.log"
openssl rand -hex 24 | tr -d '\n' > "$tmp/player.token"
cp "$tmp/test.crt" "$tmp/test.key" "$tmp/player.token" "$root/"
kernel="$cache/linux-image-6.1.0-50-armmp.deb"
busybox="$cache/busybox-static.deb"
printf '%s  %s\n' 2f68dbeaebeda49f3cde34ac421d5add85fb1c837ff7c4a4971945340d9d66ff "$busybox" \
    ddd1d8dd0c6beabb9eb96bcfab26549eb30c63331bae31de481ffae4af0e982a "$kernel" | shasum -a 256 -c -
ar p "$busybox" data.tar.xz | tar -xJf - -C "$root" ./bin/busybox
ar p "$kernel" data.tar.xz | tar -xJf - -C "$root" './boot/vmlinuz*' \
    './lib/modules/*/kernel/drivers/net/net_failover.ko' './lib/modules/*/kernel/drivers/net/virtio_net.ko' \
    './lib/modules/*/kernel/drivers/virtio/virtio_mmio.ko' './lib/modules/*/kernel/net/core/failover.ko'
mv "$root"/boot/vmlinuz* "$tmp/kernel"
web=$(node -p 'require("./tools/cast_sim/ports.cjs").web')
cat > "$root/init" <<'INIT'
#!/bin/busybox sh
/bin/busybox --install -s /bin
mount -t devtmpfs devtmpfs /dev
mount -t proc proc /proc
mount -t sysfs sysfs /sys
exec </dev/console >/dev/console 2>&1
for m in net/core/failover drivers/net/net_failover drivers/virtio/virtio_mmio drivers/net/virtio_net; do
    insmod /lib/modules/*/kernel/$m.ko || poweroff -f
done
ip addr add 10.0.2.15/24 dev eth0
ip link set eth0 up
ip link set lo up
/bin/check -test.v || poweroff -f
if [ -x /bin/air_audio ]; then /bin/air_audio & fi
/bin/cast -directed-discovery -bind 10.0.2.15 -key /test.key -cert /test.crt -token-file /player.token -media http://127.0.0.1:SIMULATOR_PORT/clip.mp4 &
/bin/mp2t
poweroff -f
INIT
sed "s/SIMULATOR_PORT/$web/" "$root/init" > "$root/init.new"
mv "$root/init.new" "$root/init"
chmod +x "$root/init"
(cd "$root" && find . | cpio -o -H newc) > "$tmp/initrd"
node tools/cast_sim/test.cjs "$tmp" "$cache/stock.zip" "$package"

#!/bin/bash
# Run from the repo root. No device, host mounts or vendor TLS material.
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
stock="${1:?Usage: bash tools/guest/run.sh stock.zip patched.zip}"
patch="${2:?Missing patched package}"
[[ $(md5 -q "$stock") == 3a743be56b60df524825cffcf45238cd ]] || { echo 'Unexpected stock zip'; exit 1; }
cache="$here/../../build/runtime"
mkdir -p "$cache"
work=$(mktemp -d "$cache/guest.XXXXXX")
cleanup() {
    if [[ -n ${webpid:-} ]]; then kill "$webpid" 2>/dev/null || true; fi
    rm -rf "$work"
}
trap cleanup EXIT
root="$work/root"
mkdir -p "$root"/{dev,sys,proc,tmp,run,data/local/tmp,etc,usr/z-loader/bin}
while read -r hash name path; do
    file="$cache/$name"
    if [[ ! -f $file ]]; then
        curl -fLsS "https://deb.debian.org/debian/$path" -o "$work/$name"
        echo "$hash  $work/$name" | shasum -a 256 -c -
        mv "$work/$name" "$file"
    fi
    echo "$hash  $file" | shasum -a 256 -c -
    if [[ $name == linux-image* ]]; then
        ar p "$file" data.tar.xz | tar -xJf - -C "$root" './boot/vmlinuz*' \
            './lib/modules/*/kernel/drivers/net/net_failover.ko' \
            './lib/modules/*/kernel/drivers/net/virtio_net.ko' \
            './lib/modules/*/kernel/drivers/virtio/virtio_mmio.ko' \
            './lib/modules/*/kernel/net/core/failover.ko'
        mv "$root"/boot/vmlinuz* "$work/kernel"
    else
        ar p "$file" data.tar.xz | tar -xJf - -C "$root"
    fi
done < "$here/debian.sha256"
unzip -oq "$stock" 'usr/z-loader/lib/*.so*' usr/z-loader/{zj_platform,zj_model,version,country,wifi-channel,wifi-channel-mode,bin/z-link} \
    usr/lib/libGbtsTask.so usr/bin/gocsdk -d "$root"
unzip -oq "$patch" usr/z-loader/{bin/z-tesla,zq-openssl.cnf,lib/libAirPlay.so,lib/libScreenStream.so,lib/libzlink-main.so} -d "$root"
if unzip -Z1 "$patch" usr/z-loader/lib/libzlink.so >/dev/null 2>&1; then
    unzip -oq "$patch" usr/z-loader/lib/libzlink.so -d "$root"
fi
cp "$here/init" "$root/init"
chmod +x "$root"/{init,usr/bin/gocsdk,usr/z-loader/bin/z-link,usr/z-loader/bin/z-tesla}
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
    -keyout "$root/usr/z-loader/www.zbox.link.key" -out "$root/usr/z-loader/www.zbox.link_bundle.crt" 2>"$work/openssl.log"
(cd "$root" && find . | cpio -o -H newc) > "$work/initrd"
python3 "$here/web.py" "$stock" "$patch" &
webpid=$!
echo 'Open http://127.0.0.1:19113/player.html after the guest reports LISTEN. Ctrl-C stops the guest.'
qemu-system-arm -machine virt -cpu cortex-a7 -m 512 -nographic -monitor none \
    -device virtio-net-device,netdev=local \
    -netdev user,id=local,restrict=on,hostfwd=tcp:127.0.0.1:19112-:9112,hostfwd=tcp:127.0.0.1:15002-:5002 \
    -no-reboot -kernel "$work/kernel" -initrd "$work/initrd" -append 'console=ttyAMA0 rdinit=/init panic=1 quiet'

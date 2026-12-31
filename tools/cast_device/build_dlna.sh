#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=$PWD
out="$root/build/live-cast/${1:-host}"
mkdir -p "$out"
export GOCACHE="$root/build/live-cast/cache" GOMODCACHE="$root/build/live-cast/mod" GOPATH="$root/build/live-cast/gopath" CGO_ENABLED=0
if [ -x "$root/build/cast/go/bin/go" ]; then PATH="$root/build/cast/go/bin:$PATH"; fi
case "${1:-host}" in
 host) ;;
 arm) export GOOS=linux GOARCH=arm GOARM=7;;
 *) exit 2;;
esac
cd tools/native/cast
go build -tags direct -modfile=dlna.mod -mod=readonly -trimpath -ldflags='-s -w' -o "$out/dlna" .
file "$out/dlna"

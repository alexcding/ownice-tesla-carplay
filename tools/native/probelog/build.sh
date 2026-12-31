#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
export PATH="$root/build/cast/go/bin:$PATH" GOCACHE="$root/build/live-cast/cache" GOMODCACHE="$root/build/live-cast/mod" GOPATH="$root/build/live-cast/gopath" CGO_ENABLED=0
mkdir -p build/probe-log
cd tools/native/cast
go test -modfile=dlna.mod -mod=readonly ../probelog/main.go ../probelog/main_test.go
GOOS=linux GOARCH=arm GOARM=7 go build -modfile=dlna.mod -mod=readonly -trimpath -ldflags='-s -w' -o "$root/build/probe-log/logger" ../probelog/main.go

#!/bin/sh
# Refuse to remove files changed since this test build.
set -eu
dest="${ZQ_ROOT:-}/usr/z-loader/zjinnova/web"
command -v md5sum >/dev/null
while read -r hash name; do
  [ -f "$dest/$name" ] && [ ! -L "$dest/$name" ] || exit 1
  [ "$(md5sum "$dest/$name" | cut -d ' ' -f1)" = "$hash" ] || exit 1
done < manifest
while read -r hash name; do
  rm "$dest/$name"
done < manifest

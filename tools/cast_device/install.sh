#!/bin/sh
# Only install new files, never overwrite the normal web player.
set -eu
dest="${ZQ_ROOT:-}/usr/z-loader/zjinnova/web"
cd payload
[ "$(head -n 1 "$dest/zq-build.txt")" = '@BASE@' ] || exit 1
command -v md5sum >/dev/null
while read -r hash name; do
  [ ! -e "$dest/$name" ] && [ ! -L "$dest/$name" ] || exit 1
  [ "$(md5sum "$name" | cut -d ' ' -f1)" = "$hash" ] || exit 1
done < ../manifest
# Publish the entry point last. Remove only files created during this attempt.
created=''
cleanup() {
  for name in $created; do rm -f "$dest/$name"; done
}
trap cleanup EXIT
while read -r hash name; do
  (set -C; : > "$dest/$name") || exit 1
  created="$created $name"
  cp "$name" "$dest/$name"
  [ "$(md5sum "$dest/$name" | cut -d ' ' -f1)" = "$hash" ] || exit 1
done < ../manifest
trap - EXIT

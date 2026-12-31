#!/bin/sh
# Update just the browser files in the manifest. Keep the native build
# marker intact because it also controls the adapter's Wi-Fi retry budget.
set -eu
dest="${ZQ_ROOT:-}/usr/z-loader/zjinnova/web"
[ "$(head -n 1 "$dest/zq-build.txt")" = '@BASE@' ] || exit 1
command -v md5sum >/dev/null
digest() { md5sum "$1" | cut -d ' ' -f1; }
while read -r old new name; do
  case "$name" in
    index.html|player.html|cast.html|cast-preview.html|cast-player.html|cast-main.js|cast-worker.js|cast-settings.js|cast-build.txt) ;;
    *) exit 1 ;;
  esac
  [ -f "$dest/$name" ] && [ ! -L "$dest/$name" ] || exit 1
  [ "$(digest "$dest/$name")" = "$old" ] || exit 1
  [ "$(digest "payload/$name")" = "$new" ] || exit 1
done < manifest

# Stage and verify everything first. Keep copies of the originals
# until all same-filesystem renames succeed. Publish the marker last.
stage="$dest/.cast-update-$$"
mkdir "$stage"
moved=''
cleanup() {
  for name in $moved; do mv -f "$stage/old-$name" "$dest/$name" || return 1; done
  while read -r old new name; do rm -f "$stage/old-$name" "$stage/new-$name"; done < manifest
  rmdir "$stage"
}
trap cleanup EXIT
while read -r old new name; do
  cp "$dest/$name" "$stage/old-$name"
  [ "$(digest "$stage/old-$name")" = "$old" ] || exit 1
  cp "payload/$name" "$stage/new-$name"
  [ "$(digest "$stage/new-$name")" = "$new" ] || exit 1
done < manifest
while read -r old new name; do
  [ "$(digest "$dest/$name")" = "$old" ] || exit 1
  mv -f "$stage/new-$name" "$dest/$name"
  moved="$name $moved"
done < manifest
moved=''

# BOX_1189B experiment. Keep /usr/bin/gocsdk untouched. Select the RAM
# copy only with the paired receiver, exact version and executable tmpfs.
zq_prepare_bt() {
    [ "$(cat /usr/z-loader/zj_hardware 2>/dev/null)" = BOX_1189B ] &&
    grep -q '^# zq-bt-reconnect-v1$' /usr/z-loader/bin/z-link.sh &&
    awk '$2=="/run" && $3=="tmpfs" && $4 !~ /noexec/ {ok=1} END {exit !ok}' /proc/mounts &&
    command -v sha256sum >/dev/null 2>&1 || return 1
    zq_hash=$(sha256sum "$EXE_PATH/gocsdk") || return 1
    [ "${zq_hash%% *}" = "@STOCK@" ] || return 1
    mkdir -m 700 /run/zq-bt || return 1
    cp "$EXE_PATH/gocsdk" /run/zq-bt/gocsdk || return 1
    # ON_START_AUTO_CONNECT, Thumb MOVS r0,#5 -> MOVS r0,#1.
    printf '\001' | dd of=/run/zq-bt/gocsdk bs=1 seek=96020 conv=notrunc 2>/dev/null || return 1
    zq_hash=$(sha256sum /run/zq-bt/gocsdk) || return 1
    [ "${zq_hash%% *}" = "@PATCHED@" ] && [ -x /run/zq-bt/gocsdk ]
}
if zq_prepare_bt; then
    EXE_PATH=/run/zq-bt
fi

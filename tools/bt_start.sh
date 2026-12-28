# The stock supervisor calls this once from S80 after mounting devpts.
# A previous launcher without the paired marker must keep the stock wait.
if [ "$(cat /usr/z-loader/zj_hardware 2>/dev/null)" = BOX_1189B ] &&
   grep -q '^# zq-early-bt-v1$' /usr/z-loader/bin/z-link.sh &&
   [ -c /dev/ttyS1 ] && [ -c /dev/ptmx ] && [ -d /tmp/goc ] &&
   [ -r /root/goc/bt_conf.ini ] && grep -q ' /dev/pts devpts ' /proc/mounts; then
    # Let rcS finish mdev enumeration before gocsdk creates the PTY link.
    sleep 1
    touch /dev/zq-bt-early 2>/dev/null || true
else
    sleep 2
fi

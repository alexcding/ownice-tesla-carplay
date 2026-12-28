# Temporary BOX_1189B performance probe. Only scalar counters, no addresses,
# thread names, process identifiers or packet content in the web report.
(
    [ "$(cat /usr/z-loader/zj_hardware 2>/dev/null)" = BOX_1189B ] || exit 0
    command -v usleep >/dev/null 2>&1 || exit 0
    trace=/usr/z-loader/zjinnova/web/zq-cpu.txt
    sleep 10
    # A single awk instance keeps thread baselines across samples. Resolve
    # process IDs again every time to handle a receiver restart.
    (
        i=0
        while [ "$i" -lt 360 ]; do
            read -r up _ < /proc/uptime || break
            echo "sample $up"
            for name in z-link z-tesla; do
                for process in $(pidof "$name"); do
                    echo "group $name"
                    echo "paths" /proc/"$process"/stat /proc/"$process"/task/*/stat
                done
            done
            if read -r speed < /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq; then
                echo "khz $speed"
            fi
            echo end
            i=$((i+1))
            usleep 500000 || break
        done
    ) | awk '
        BEGIN {print "uptime total0 idle0 total1 idle1 receiver peakR sender peakS rx tx kHz videoTx"}
        $1=="sample" {ts=$2; n++; speed=0; rx=tx=-1;
            peak["z-link"]=peak["z-tesla"]=proc["z-link"]=proc["z-tesla"]=-1}
        $1=="group" {group=$2}
        function record(file, line,kind,tid,key,ticks,diff) {
            if ((getline line < file)<=0) {close(file);return}
            close(file); $0=line
            kind=(file ~ /task/ ? "thread" : "process"); tid=$1
            # Field 2 can contain spaces or closing parentheses.
            sub(/^.*\) /,"")
            if (NF<20) return
            key=kind ":" tid ":" $20
            ticks=$12+$13
            if (seen[key]==n-1 && n>1) {
                diff=ticks-last[key]
                if (kind=="process") proc[group]=diff
                else if (diff>peak[group]) peak[group]=diff
            }
            seen[key]=n; last[key]=ticks
        }
        $1=="paths" {
            count=split($0,paths," ")
            for (i=2;i<=count;i++) record(paths[i])
            next
        }
        $1=="khz" {speed=$2}
        function read_queue(file, line,fields,q,i,bytes) {
            while ((getline line < file)>0) {
                split(line,fields," ")
                if (fields[2] !~ /:138A$/ || fields[4]!="01") continue
                q=fields[5]
                if (q !~ /^[A-F0-9]+:/) continue
                bytes=0
                for (i=1;i<index(q,":");i++)
                    bytes=bytes*16+index("0123456789ABCDEF",substr(q,i,1))-1
                if (bytes>queued) queued=bytes
            }
            close(file)
        }
        $1=="end" {
            while ((getline < "/proc/stat")>0) {
                if ($1 !~ /^cpu/) break
                total[$1]=$2+$3+$4+$5+$6+$7+$8+$9
                idle[$1]=$5+$6
            }
            close("/proc/stat")
            while ((getline < "/proc/net/dev")>0) if ($1=="wlan0:") {rx=$2;tx=$10}
            close("/proc/net/dev")
            queued=-1
            read_queue("/proc/net/tcp"); read_queue("/proc/net/tcp6")
            printf "%.2f %.0f %.0f %.0f %.0f %d %d %d %d %.0f %.0f %.0f %.0f\n", ts,
              total["cpu0"],idle["cpu0"],total["cpu1"],idle["cpu1"],
              proc["z-link"],peak["z-link"],proc["z-tesla"],peak["z-tesla"],rx,tx,speed,queued
            fflush()
        }
    ' > "$trace"
) </dev/null >/dev/null 2>&1 &

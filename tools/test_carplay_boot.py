"""Exercise launcher gates in a scratch directory, with no adapter."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

HERE = Path(__file__).resolve().parent


class Boot(unittest.TestCase):
    def test_serial_gate(self):
        source = (HERE / "bt_start.sh").read_text()
        with TemporaryDirectory() as d:
            root = Path(d)
            files = {
                "/usr/z-loader/zj_hardware": "BOX_1189B",
                "/usr/z-loader/bin/z-link.sh": "# zq-early-bt-v1\n",
                "/proc/mounts": "none /dev/pts devpts rw 0 0",
                "/root/goc/bt_conf.ini": "test",
            }
            for name, content in files.items():
                path = root / Path(name).name
                path.write_text(content)
                source = source.replace(name, str(path))
            source = source.replace("/dev/ttyS1", "/dev/null").replace("/dev/ptmx", "/dev/null")
            source = source.replace("/tmp/goc", d).replace("/dev/zq-bt-early", d + "/early")
            def run(text):
                return subprocess.check_output(["sh", "-c", 'sleep() { echo "$1"; }\n' + text], text=True)
            self.assertEqual(run(source), "1\n")
            self.assertTrue((root / 'early').is_file())
            self.assertEqual(run(source.replace('-c /dev/null', '-c /nonexistent')), "2\n")
            for name, content in files.items():
                path = root / Path(name).name
                path.write_text("unknown")
                if name.endswith(".ini"):
                    path.unlink()
                self.assertEqual(run(source), "2\n")
                path.write_text(content)

    def test_projection(self):
        text = (HERE / "receiver_ready.sh").read_text()
        stub = """ticks=0
usleep() { ticks=$((ticks+1)); }
cat() { echo BOX_1189B; }
pidof() { [ "$ticks" -ge 2 ]; }
zq_listening() { return 1; }
zq_wait_receiver() { echo fallback; }
"""
        for serial, mdns, expected in [(True,True,2), (False,True,12), (True,False,12)]:
            code = text.replace("/dev/goc_serial", "/dev/null" if serial else "/nonexistent")
            code = code.replace("/proc/net/udp", "/dev/stdin")
            result = subprocess.check_output(["sh", "-c", stub + code + 'echo "$ticks"'],
                                             text=True, input="0: 00000000:14E9 00000000:0000 07\n" if mdns else "")
            self.assertEqual(int(result), expected)
        self.assertEqual(subprocess.check_output(["sh", "-c", stub.replace("BOX_1189B","other") + text],
                                                text=True), "fallback\n")

    def test_observer(self):
        code = (HERE / "trace_startup.sh").read_text().split("awk '")[1].split("' /proc/net/tcp")[0]
        sample = ("a 03030303:1234 0A030303:8888 01\na 03030303:0050 0A030303:8888 01\n"
                  "a 0100007F:232A 0100007F:AF12 01\na 00000000:2398 00000000:0000 0A\n"
                  "a 00000000:0003 000080FE000000000000000000000000:FFFF 01\n")
        self.assertEqual(subprocess.check_output(["awk", code], input=sample, text=True),
                         "ctrl=1 page=1 video=0 ap4=1 ll6=1")

    def test_reconnect_observer(self):
        source = (HERE / "trace_reconnect.sh").read_text()
        with TemporaryDirectory() as d:
            report = Path(d) / "trace"
            sockets = Path(d) / "sockets"
            sockets.write_text("a 00000000:C6C8 00000000:0000 0A\n"
                               "a 0100007F:C6C8 0100007F:FACE 01\n"
                               "a 03030303:138A 0A030303:BEAD 01\n"
                               "a 03030303:0003 0A030303:8888 01\n"
                               "a 00000000:0003 000080FE000000000000000000000000:DEAD 01\n"
                               "a 00000000:0004 000080FE000000000000000000000000:BEEF 02\n")
            source = source.replace("/usr/z-loader/zjinnova/web/zq-reconnect.txt", str(report))
            source = source.replace("/proc/net/tcp /proc/net/tcp6",str(sockets))
            source = source.replace("/proc/uptime", str(Path(d) / "clock"))
            (Path(d) / "clock").write_text("5.25 0\n")
            stub = """delay=0
pidof() { return 0; }
hostapd_cli() { echo 'flags=[ASSOC]'; echo 'flags=[ASSOC]'; }
usleep() { [ "$count" -lt 2 ]; }
"""
            subprocess.run(["sh","-c",stub + source +
                            "\nfor n in 1 2 3 4 5; do zq_trace_reconnect; wait; done"],check=True)
            expected = ["receiver restarts"]
            for i in range(1,5):
                expected.extend([f"5.25 exit={i} delay=0",
                    f"5.25 trial={i} link=1 sta=2 listen=1 local=1 ap4=1 ll6=1 syn6=1"])
            self.assertEqual(report.read_text().splitlines(),expected)


if __name__ == "__main__":
    unittest.main()

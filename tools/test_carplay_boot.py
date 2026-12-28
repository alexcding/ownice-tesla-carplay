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


if __name__ == "__main__":
    unittest.main()

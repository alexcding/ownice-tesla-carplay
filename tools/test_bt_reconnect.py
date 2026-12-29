"""Check the boot gate with a scratch copy. Never execute the firmware."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_patch


original = None


class Bluetooth(unittest.TestCase):
    def setUp(self):
        if original is None:
            self.skipTest("run with --firmware and stock 2.9.11")

    def test_stock(self):
        with self.assertRaisesRegex(ValueError, "base"):
            build_patch.bt_reconnect_gate(original[:-1])

    def test_timer(self):
        gate = build_patch.bt_reconnect_gate(original)
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            binary = root / "gocsdk"
            binary.write_bytes(original)
            binary.chmod(0o755)
            gate = (gate.replace("/usr/z-loader/zj_hardware", str(root / "board"))
                    .replace("/usr/z-loader/bin/z-link.sh", str(root / "launcher"))
                    .replace("/proc/mounts", str(root / "mounts"))
                    .replace("/run/zq-bt", str(root / "ram")))
            (root / "board").write_text("BOX_1189B")
            (root / "launcher").write_text("# zq-bt-reconnect-v1\n")
            (root / "mounts").write_text("tmpfs /run tmpfs rw,nosuid 0 0\n")

            def run(script):
                result = subprocess.check_output(["sh", "-c", script + '\necho "$EXE_PATH"'],
                                                 text=True, stderr=subprocess.PIPE, env=dict(os.environ, EXE_PATH=d))
                return Path(result.strip())

            for bad in ["# zq-bt-reconnect-v1", "BOX_1189B", "tmpfs"]:
                self.assertEqual(run(gate.replace(bad, "wrong")), root)
            (root / "mounts").write_text("tmpfs /run tmpfs rw,noexec 0 0\n")
            self.assertEqual(run(gate), root)
            (root / "mounts").write_text("tmpfs /run tmpfs rw,nosuid 0 0\n")
            binary.write_bytes(original[:-1])
            self.assertEqual(run(gate), root)
            binary.write_bytes(original)
            self.assertEqual(run(gate.replace("seek=96020", "seek=96021")), root)
            self.assertEqual(run(gate), root)  # do not reuse a pre-existing directory
            (root / "ram/gocsdk").unlink()
            (root / "ram").rmdir()
            self.assertEqual(run(gate), root / "ram")
            self.assertEqual(binary.read_bytes(), original)
            self.assertEqual((root / "ram/gocsdk").read_bytes(),
                             original[:0x17714] + bytes([1]) + original[0x17715:])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--firmware", required=True)
    with zipfile.ZipFile(parser.parse_args().firmware) as stock:
        original = stock.read("usr/bin/gocsdk")
    unittest.main(argv=sys.argv[:1])

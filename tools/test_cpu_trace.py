"""Test the device sampler against synthetic Linux process accounting."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import unittest


class CpuTrace(unittest.TestCase):
    def test_counters(self):
        code = Path(__file__).with_name("trace_cpu.sh").read_text().split("| awk '")[1].split("' >")[0]
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            code = code.replace("/proc/", tmp + "/")
            (base/"stat").write_text("cpu0 4 1 2 8 5 1 2 3 0 0\ncpu1 6 0 1 7 5 5 5 2 0 0\n")
            (base/"net").mkdir()
            (base/"net/dev").write_text("wlan0: 900 1 2 3 4 5 6 7 1200 9\n")
            (base/"net/tcp").write_text("0: local:138A peer:1234 01 00004FC0:00000000\n")
            (base/"net/tcp6").write_text("0: local:138A peer:1234 0A 00007FFF:00000000\n")
            inputs = []
            for i in range(3):
                inputs.append(f"sample {i}.0\ngroup z-link")
                paths = []
                for name,tid,step in [("stat",16,31),("task1",16,20),("task2",17,11)]:
                    f = base / (name+str(i))
                    start = 70 if i<2 else 90
                    f.write_text(f"{tid} (unreported ) text) S " + "0 "*10 +
                                 f"{step*i} 3 " + "0 "*6 + f"{start} 0 0\n")
                    paths.append(str(f))
                inputs.append("paths "+" ".join(paths)+"\nkhz 800000\nend")
            data = subprocess.check_output(["awk",code], text=True, input="\n".join(inputs)+"\n")
            self.assertEqual(data.splitlines()[2], "1.00 26 13 31 12 31 20 -1 -1 900 1200 800000 20416")
            self.assertEqual(data.splitlines()[3].split()[5:9],["-1"]*4)
            self.assertNotIn("unreported",data)


if __name__ == "__main__":
    unittest.main()

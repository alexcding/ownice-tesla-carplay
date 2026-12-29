"""Offline checks for stock-driver startup, using the normal Wi-Fi test stubs."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_patch
import player_patches
import test_wifi_patches as mock
import wifi_boot
import wifi_patches


class BootTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        base = build_patch.fetch_base(firmware)
        cls.softap = base.read(wifi_patches.SOFTAP_PATH).decode()
        cls.watch = base.read(wifi_patches.CHECK_HOSTAP_PATH).decode()
        cls.rc = base.read("etc/init.d/rcS").decode()
        cls.conf = base.read("etc/hostapd.conf").decode()
        cls.module = base.read("lib/modules/5.4.61/8821cs.ko")

    def setup_root(self, channel=44, mode=44, fast=True, ht40=True):
        text = self.softap
        if fast or ht40:
            text = player_patches.apply(text, wifi_boot.patches(fast, ht40))
        root = mock.make_root(text, self.conf, mode, channel)
        self.addCleanup(shutil.rmtree, root)
        (root / "usr/z-loader/zjinnova/web").mkdir(parents=True)
        for name, body in {
            "insmod": '''echo "load $*" >> "$R/log"
case "$*" in *rtw_channel*) [ ! -f "$R/reject" ] || exit 1 ;; esac
''' + mock.STUBS["insmod"],
            "ifconfig": 'echo "ifconfig $*" >> "$R/log"\n' + mock.STUBS["ifconfig"],
            "iw": '''echo "iw $*" >> "$R/log"
if [ "$4" = type ]; then [ ! -f "$R/no-ap" ]; exit $?; fi
if [ "$4" = channel ]; then [ ! -f "$R/no-preset" ]; exit $?; fi
''' + mock.STUBS["iw"],
            "usleep": 'echo "$1" >> "$R/delays"; touch "$R/ready"; true',
        }.items():
            stub = root / "bin" / name
            stub.write_text("#!/bin/sh\n" + body + "\n")
            stub.chmod(0o755)
        return root

    def execute(self, root):
        subprocess.run(["/bin/sh", root / "script.sh"], cwd=root, env=mock.env_for(root),
                       check=True, capture_output=True, timeout=5)
        return (root / "log").read_text()

    def report(self, root):
        return (root / "usr/z-loader/zjinnova/web/zq-wifi-boot.txt").read_text()

    def test_stock_parameters(self):
        for param in (b"parmtype=rtw_channel:int", b"parmtype=rtw_country_code:charp"):
            self.assertTrue(param + b"\0" in self.module, param)

    def test_boot_order(self):
        for fast in (False, True):
            for apple in ("0", "32"):
                root = self.setup_root(fast=fast)
                (root / "data/local/tmp/local_apple").write_text(apple)
                log = self.execute(root)
                self.assertIn("/lib/modules/5.4.61/8821cs.ko ifname=wlan0 if2name=p2p0 rtw_country_code=CA rtw_channel=44", log)
                self.assertEqual(log.count("load "), 1)
                self.assertEqual(log.count("iw dev wlan0 set channel"), 1)
                self.assertLess(log.index("iw dev wlan0 set type __ap"), log.index("ifconfig wlan0"))
                self.assertLess(log.index("iw dev wlan0 set channel 44 HT40+"), log.index("hostapd -B"))
                self.assertNotIn("change_bss_chbw", (root / "script.sh").read_text())
                report = self.report(root)
                self.assertIn("seed=44 type_rc=0 preset_rc=0", report)
                self.assertEqual(report.count("width: 20 MHz"), 3)
                self.assertNotIn("T3-TEST", report)
                self.assertNotIn("aa:bb:", report)

    def test_load_fallback(self):
        root = self.setup_root()
        (root / "reject").touch()
        log = self.execute(root)
        self.assertEqual(log.count("load "), 2)
        self.assertIn("8821cs.ko ifname=wlan0 if2name=p2p0\n", log)
        self.assertNotIn("iw dev wlan0 set", log)
        self.assertIn("hostapd -B", log)

    def test_no_post_start_retry(self):
        root = self.setup_root()
        (root / "no-preset").touch()
        log = self.execute(root)
        self.assertIn("preset_rc=1", self.report(root))
        self.assertEqual(log.count("iw dev wlan0 set channel"), 1)
        self.assertEqual(log.count("hostapd -B"), 1)

    def test_unsupported_ap_preset(self):
        root = self.setup_root()
        (root / "no-ap").touch()
        log = self.execute(root)
        self.assertIn("type_rc=1 preset_rc=skip", self.report(root))
        self.assertNotIn("iw dev wlan0 set channel", log)
        self.assertEqual(log.count("hostapd -B"), 1)

    def test_next_boot_guard(self):
        for success in (False, True):
            root = self.setup_root()
            if success:
                (root / "sec").write_text("1\n")
                (root / "sta").touch()
            self.execute(root)
            self.assertEqual("associated=1 guard=clear" in self.report(root), success)
            self.assertEqual((root / "usr/z-loader/zq-boot-ht40-pending").exists(), not success)
            (root / "log").write_text("")
            self.assertEqual("rtw_channel=44" in self.execute(root), success)

    def test_skip(self):
        for path, value in [('country','US'),('wifi-channel','36'),('wifi-channel-mode','auto50')]:
            root = self.setup_root()
            (root / "usr/z-loader" / path).write_text(value)
            log = self.execute(root)
            self.assertNotIn("rtw_channel", log)
            self.assertNotIn("iw dev wlan0 set", log)

    def test_regular_boot_no_disable(self):
        root = self.setup_root()
        (root / "usr/z-loader/first_boot").write_text("0\n")
        log = self.execute(root)
        self.assertIn("first_boot=0", self.report(root))
        self.assertIn("iw dev wlan0 set channel 44 HT40+", log)
        self.assertNotIn("wlan0 disable", log)
        self.assertTrue((root / "enabled").exists())
        # Our simulated adapter stays at 20 MHz. A power cycle must
        # restore the original behavior, including its initial disable.
        (root / "log").write_text("")
        log = self.execute(root)
        self.assertIn("seed=guard", self.report(root))
        self.assertNotIn("iw dev wlan0 set", log)
        self.assertIn("wlan0 disable", log)

    def test_cold_boot_delayed_wifi_join(self):
        # A powered-off, already configured box. Association happens after
        # DHCP has started and the first station poll has returned empty.
        root = self.setup_root()
        (root / "usr/z-loader/first_boot").write_text("0\n")
        (root / "sec").write_text("1\n")
        (root / "bin/udhcpd").write_text('''#!/bin/sh
[ -f "$R/enabled" ] || exit 1
echo dhcp-ready >> "$R/log"
touch "$R/dhcp"
''')
        (root / "bin/hostapd_cli").write_text('''#!/bin/sh
if [ "$3" = all_sta ] && [ -f "$R/dhcp" ] && [ -f "$R/enabled" ]; then
    if [ -f "$R/no-clients" ] && [ -d "$R/usr/z-loader/zq-boot-ht40-pending" ]; then
        touch "$R/sta"
        echo wifi-joined >> "$R/log"
    else
        touch "$R/no-clients"
    fi
fi
''' + mock.HOSTAPD_CLI)
        log = self.execute(root)
        self.assertEqual(log.count("hostapd -B"), 1)
        self.assertNotIn("wlan0 disable", log)
        self.assertLess(log.index("hostapd -B"), log.index("dhcp-ready"))
        self.assertLess(log.index("dhcp-ready"), log.index("wifi-joined"))
        self.assertEqual(log.count("hostapd_cli -i wlan0 all_sta"), 2)
        self.assertIn("dhcp_rc=0", self.report(root))
        self.assertIn("associated=1 guard=clear", self.report(root))
        self.assertFalse((root / "usr/z-loader/zq-boot-ht40-pending").exists())
        self.assertTrue((root / "enabled").exists())

    def test_fast_config(self):
        for channel in (1, 11, 44, 48, 149, 161):
            outputs = []
            for fast in (False, True):
                root = self.setup_root(channel, channel, fast, False)
                log = self.execute(root)
                self.assertNotIn("rtw_channel", log)
                self.assertFalse((root / "delays").exists())
                outputs.append((root / "dev/hostapd.conf").read_bytes())
            self.assertTrue(outputs[0] == outputs[1], f"AP settings changed on {channel}")

    def test_wait_then_ready(self):
        root = self.setup_root(ht40=False)
        (root / "bin/ifconfig").write_text('#!/bin/sh\n[ -f "$R/ready" ] || exit 1\n' + mock.STUBS["ifconfig"])
        self.execute(root)
        self.assertEqual((root / "delays").read_text(), "100000\n")
        self.assertIn("address_waits=1", self.report(root))

    def test_missing_radio_or_address(self):
        for command, reason in [('insmod', 'radio'), ('ifconfig', 'address')]:
            root = self.setup_root()
            (root / "bin" / command).write_text('#!/bin/sh\nexit 1\n')
            with self.assertRaises(subprocess.CalledProcessError):
                self.execute(root)
            self.assertEqual(self.report(root).strip(), "timeout=" + reason)
            self.assertFalse((root / "enabled").exists())

    def test_early_start_and_rollback(self):
        self.assertIn('for i in /etc/init.d/S??*', self.rc)
        for paired in (True, False):
            root = self.setup_root(ht40=paired)
            (root / "usr/z-loader/zj_hardware").write_text("BOX_1189B\n")
            launcher = wifi_boot.early_launcher()
            for prefix in mock.PREFIXES:
                launcher = launcher.replace(prefix, str(root) + prefix)
            ap = root / "etc/wlan-softap.sh"
            ap.write_text((root / "script.sh").read_text())
            ap.chmod(0o755)
            (root / "launch").write_text(launcher)
            env = mock.env_for(root)
            with (root / "out").open("w") as out:
                subprocess.run(["/bin/sh", root / "launch", "start"], cwd=root,
                               env=env, check=True, stdout=out, stderr=out, timeout=5)
            self.assertEqual((root / "dev/zq-ap-start/pid").exists(), paired)
            self.execute(root)
            self.assertTrue(mock.wait_for(lambda: self.report(root).count('sample=') == 3
                                         if (root / "usr/z-loader/zjinnova/web/zq-wifi-boot.txt").exists()
                                         else False))
            log = (root / "log").read_text()
            self.assertEqual(log.count("load "), 1)
            self.assertEqual(log.count("hostapd -B"), 1)
            self.assertIn("stage=early" if paired else "stage=normal", self.report(root))

    def test_watchdog(self):
        text = player_patches.apply(self.watch, wifi_boot.watchdog(self.watch))
        self.assertNotIn("insmod", text)
        self.assertNotIn("country", text)
        for running in (False, True):
            root = mock.make_root(text, self.conf, 44, 44)
            self.addCleanup(shutil.rmtree, root)
            (root / "dev/hostapd.conf").write_text(self.conf.replace("channel=149", "channel=44"))
            if running:
                (root / "running").touch()
            for name, body in [('pidof','[ -f "$R/running" ]'),
                               ('sleep','echo "$1" >> "$R/ticks"; /bin/sleep 0.02')]:
                stub = root / "bin" / name
                stub.write_text("#!/bin/sh\n" + body + "\n")
                stub.chmod(0o755)
            proc = subprocess.Popen(["/bin/sh", root / "script.sh"], cwd=root, env=mock.env_for(root),
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                ticks = root / "ticks"
                self.assertTrue(mock.wait_for(lambda: ticks.exists() and len(ticks.read_text().splitlines()) >= 5))
            finally:
                proc.terminate()
                proc.wait(timeout=3)
            self.assertEqual((root / "log").read_text().count("hostapd -B"), 0 if running else 1)
            self.assertEqual((root / "usr/z-loader/wifi-channel").read_text().strip(), "44")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware", required=True)
    args, tests = parser.parse_known_args()
    firmware = args.firmware
    unittest.main(argv=[sys.argv[0], *tests])

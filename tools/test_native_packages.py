#!/usr/bin/env python3
"""Simulate native package install/upgrade/rollback in a temporary filesystem.

No device queries or deployments. TouchUpgradeTests needs only the stock archive.
PackageTests also requires packages already built by build_patch.py.
"""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_patch import CUSTOM_VERSION

FIRMWARE = None
BUILD = Path("build")
PACKAGE_VERSION = CUSTOM_VERSION
TOUCH_PATH = "usr/z-loader/lib/libzlink.so"
READER_PATH = "usr/z-loader/lib/libzlink-main.so"


class TouchUpgradeTests(unittest.TestCase):
    """Exercise the source installer with scratch files, without building firmware."""
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="touch-upgrade-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "root"
        self.meta = self.root / "misc/zq-native"
        self.scripts = Path(__file__).resolve().parent / "native"
        self.web = self.root / "usr/z-loader/zjinnova/web"
        self.web.mkdir(parents=True)
        with zipfile.ZipFile(FIRMWARE) as stock:
            self.stock = {TOUCH_PATH: stock.read(TOUCH_PATH), READER_PATH: b"stock reader"}
        for path, data in self.stock.items():
            dest = self.root / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)

    def install(self, name, fast, *, missing_sender=False, success=True):
        stage = self.root.parent / name
        meta = stage / "misc/zq-native"
        meta.mkdir(parents=True)
        (meta / "restore.sh").write_bytes((self.scripts / "restore.sh").read_bytes())
        files = {READER_PATH: b"fast reader" if fast else b"standard reader"}
        if fast:
            files[TOUCH_PATH] = b"fast sender"
        (meta / "native.list").write_text("".join(
            f"{hashlib.md5(self.stock[path]).hexdigest()} {path}\n" for path in files))
        for path, data in files.items():
            if missing_sender and path == TOUCH_PATH:
                continue
            (stage / path).parent.mkdir(parents=True, exist_ok=True)
            (stage / path).write_bytes(data)
        result = subprocess.run(["sh", str(self.scripts / "update.sh")], cwd=stage,
                                env=dict(os.environ, ZQ_ROOT=str(self.root), ZQ_MISC=str(self.root / "misc")),
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0 if success else 1,
                         result.stderr + (self.web / "zq-native.txt").read_text())

    def test_fast_to_standard_and_back(self):
        self.install("first", False)
        self.install("fast", True)
        self.assertEqual((self.root / TOUCH_PATH).read_bytes(), b"fast sender")
        self.install("standard", False)
        self.assertEqual((self.root / TOUCH_PATH).read_bytes(), self.stock[TOUCH_PATH])
        self.assertEqual((self.root / READER_PATH).read_bytes(), b"standard reader")
        self.assertIn(TOUCH_PATH, (self.meta / "stock/native.list").read_text())
        self.install("fast-again", True)
        self.assertEqual((self.root / TOUCH_PATH).read_bytes(), b"fast sender")
        self.assertEqual((self.root / READER_PATH).read_bytes(), b"fast reader")

    def test_refuse_unverified_downgrade_before_swapping(self):
        self.install("fast", True)
        manifest = (self.meta / "native.list").read_bytes()
        backup = self.meta / "stock" / TOUCH_PATH
        backup.write_bytes(b"damaged")
        self.install("bad-backup", False, success=False)
        backup.unlink()
        self.install("no-backup", False, success=False)
        self.assertEqual((self.root / TOUCH_PATH).read_bytes(), b"fast sender")
        self.assertEqual((self.root / READER_PATH).read_bytes(), b"fast reader")
        self.assertEqual((self.meta / "native.list").read_bytes(), manifest)

    def test_incomplete_fast_install_fails_before_swapping(self):
        self.install("incomplete", True, missing_sender=True, success=False)
        for path, data in self.stock.items():
            self.assertEqual((self.root / path).read_bytes(), data)
        self.assertFalse((self.meta / "active").exists())


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="zq-native-package-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "root"
        self.misc = self.root / "misc"
        self.root.mkdir(); self.misc.mkdir()
        self.env = dict(os.environ, ZQ_ROOT=str(self.root), ZQ_MISC=str(self.misc))
        self.base = zipfile.ZipFile(FIRMWARE)
        self.addCleanup(self.base.close)
        self.hevc = BUILD / f"update_tesla_hevc_{PACKAGE_VERSION}.zip"
        self.native = BUILD / f"native_test_{PACKAGE_VERSION}.zip"
        with zipfile.ZipFile(self.hevc) as z:
            self.listing = z.read("misc/zq-native/native.list").decode().splitlines()
        for line in self.listing:
            _, path = line.split()
            dest = self.root / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(self.base.read(path))
        # Reader-only updates also verify the sender installed on the box.
        (self.root / TOUCH_PATH).write_bytes(self.base.read(TOUCH_PATH))
        (self.root / "usr/z-loader/zjinnova/web").mkdir(parents=True)

    def install(self, package, name="install", success=True):
        dest = Path(self.temp.name) / name
        dest.mkdir()
        with zipfile.ZipFile(package) as z:
            for path in z.namelist():
                self.assertFalse(Path(path).is_absolute() or ".." in Path(path).parts)
                self.assertNotIn(Path(path).suffix, (".key", ".crt"))
            z.extractall(dest)
        result = subprocess.run(["sh", "update.sh"], cwd=dest, env=self.env,
                                capture_output=True, text=True)
        if success:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0)
        return dest

    def assert_stock(self):
        for line in self.listing:
            _, path = line.split()
            self.assertEqual((self.root / path).read_bytes(), self.base.read(path), path)

    def test_native_only_preserves_installed_player_and_launchers(self):
        package = Path(self.temp.name) / "native-only.zip"
        subprocess.run([sys.executable, "-I", str(Path(__file__).with_name("build_patch.py")),
                        "--firmware", str(FIRMWARE.resolve()), "--native-hevc", "--native-only",
                        "--version", PACKAGE_VERSION, "--out", str(package)],
                       check=True, capture_output=True, text=True)
        paths = ["usr/z-loader/zjinnova/web/worker.js",
                 "usr/z-loader/zjinnova/web/zq-settings.js",
                 "usr/z-loader/zjinnova/web/player.html",
                 "usr/z-loader/zjinnova/web/assets/index.0917c25d.js",
                 "usr/z-loader/bin/z-tesla-sh.sh", "usr/z-loader/zq-openssl.cnf"]
        for path in paths:
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b"independent session changes: " + path.encode())
        before = {path: (self.root / path).read_bytes() for path in paths}
        with zipfile.ZipFile(package) as z:
            self.assertFalse(any(path in z.namelist() for path in paths))
            # Only the build identity (metadata flash.sh waits for) may touch the web root.
            self.assertEqual([p for p in z.namelist() if "/web/" in p],
                             ["usr/z-loader/zjinnova/web/zq-build.txt"])
        self.install(package)
        for path, content in before.items():
            self.assertEqual((self.root / path).read_bytes(), content, path)

    def test_fresh_install_and_restore(self):
        self.install(self.hevc)
        with zipfile.ZipFile(self.hevc) as package:
            for record in json.loads(package.read("misc/zq-native/hevc-build.json")):
                name = record["file"]
                path = self.root / "usr/z-loader" / ("bin" if name == "z-tesla" else "lib") / name
                self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), record["patched_sha256"], name)
        backup = self.misc / "zq-native/stock"
        for line in self.listing:
            expected, path = line.split()
            self.assertEqual(hashlib.md5((backup / path).read_bytes()).hexdigest(), expected)
            self.assertNotEqual((self.root / path).read_bytes(), self.base.read(path))
        flag = self.root / "data/local/tmp/zq_hevc"
        flag.parent.mkdir(parents=True); flag.touch()
        codec_status = self.root / "usr/z-loader/zjinnova/web/zq-codec.txt"
        codec_status.write_text("Codec change failed")
        checkpoints = [codec_status.with_name(f"zq-video-{name}.txt")
                       for name in ("request", "phone", "sender", "output", "area", "size")]
        for checkpoint in checkpoints:
            checkpoint.write_text("00000000 00000000 00000000\n")
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore")
        self.assert_stock()
        self.assertFalse((self.misc / "zq-native/active").exists())
        self.assertFalse(flag.exists())
        self.assertFalse(codec_status.exists())
        for checkpoint in checkpoints:
            self.assertFalse(checkpoint.exists())
        status = (self.root / "usr/z-loader/zjinnova/web/zq-native.txt").read_text()
        self.assertIn("REBOOT REQUIRED: reboot the adapter before using this native package", status)
        self.assertIn("REBOOT REQUIRED: reboot the adapter to activate all restored native files", status)

    def test_native_test_backup_expands_before_hevc_install(self):
        self.install(self.native, "native-test")
        initial = (self.misc / "zq-native/stock/native.list").read_text().splitlines()
        self.assertEqual(len(initial), 2)
        self.install(self.hevc, "hevc")
        expanded = (self.misc / "zq-native/stock/native.list").read_text().splitlines()
        self.assertCountEqual(expanded, self.listing)
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore")
        self.assert_stock()

    def test_reinstall_preserves_original_backup_and_saved_codec(self):
        self.install(self.hevc, "first")
        flag = self.root / "data/local/tmp/zq_hevc"
        flag.parent.mkdir(parents=True); flag.touch()
        (flag.parent / "local_is_h264").write_text("2")
        self.install(self.hevc, "second")
        self.assertTrue(flag.exists())
        self.assertEqual((flag.parent / "local_is_h264").read_text(), "2")
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore")
        self.assert_stock()
        self.assertFalse(flag.exists())

    def test_previous_backup_expands_to_include_new_library(self):
        # Reproduce the previous generation's native file list without needing
        # a historical vendor-containing package in the repository.
        previous = Path(self.temp.name) / "previous-native.zip"
        paths = {line.split()[1] for line in self.listing}
        added = TOUCH_PATH if TOUCH_PATH in paths else "usr/z-loader/lib/libAirPlay.so"
        with zipfile.ZipFile(self.hevc) as source, zipfile.ZipFile(previous, "w") as dest:
            for entry in source.infolist():
                if entry.filename == added: continue
                data = source.read(entry.filename)
                if entry.filename == "misc/zq-native/native.list":
                    data = "".join(line + "\n" for line in data.decode().splitlines()
                                   if line.split()[1] != added).encode()
                dest.writestr(entry, data)
        self.install(previous, "previous")
        backup = self.misc / "zq-native/stock"
        self.assertEqual(len((backup / "native.list").read_text().splitlines()), len(paths) - 1)
        self.assertEqual((self.root / added).read_bytes(), self.base.read(added))
        self.install(self.hevc, "current")
        self.assertCountEqual((backup / "native.list").read_text().splitlines(), self.listing)
        self.assertEqual((backup / added).read_bytes(), self.base.read(added))
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore")
        self.assert_stock()

    def test_receiver_delta_rejects_corruption_before_install(self):
        for case in ("corrupt", "missing", "wrong-base"):
            with self.subTest(case=case):
                source = self.root / READER_PATH
                source.write_bytes(self.base.read(READER_PATH) if case != "wrong-base" else b"wrong base")
                before = {line.split()[1]: (self.root / line.split()[1]).read_bytes() for line in self.listing}
                broken = Path(self.temp.name) / (case + ".zip")
                with zipfile.ZipFile(self.hevc) as package, zipfile.ZipFile(broken, "w") as out:
                    for entry in package.infolist():
                        data = package.read(entry.filename)
                        if entry.filename == READER_PATH + ".append":
                            if case == "missing":
                                continue
                            if case == "corrupt":
                                data = data[:-1]
                        out.writestr(entry, data)
                self.install(broken, case, success=False)
                for path, data in before.items():
                    self.assertEqual((self.root / path).read_bytes(), data, path)
                self.assertFalse((self.misc / "zq-native/active").exists())

    def test_nonstock_new_file_aborts_upgrade_before_replacements(self):
        self.install(self.native, "native-test")
        airplay = self.root / "usr/z-loader/lib/libAirPlay.so"
        airplay.write_bytes(b"different receiver")
        before = {line.split()[1]: (self.root / line.split()[1]).read_bytes()
                  for line in self.listing}
        self.install(self.hevc, "hevc", success=False)
        for path, content in before.items(): self.assertEqual((self.root / path).read_bytes(), content)
        self.assertEqual(len((self.misc / "zq-native/stock/native.list").read_text().splitlines()), 2)

    def test_corrupted_existing_backup_aborts(self):
        self.install(self.native, "native-test")
        backup = self.misc / "zq-native/stock/usr/z-loader/lib/libScreenStream.so"
        backup.write_bytes(b"corrupt")
        self.install(self.hevc, "hevc", success=False)
        for line in self.listing:
            _, path = line.split()
            if path.endswith("z-link.sh"): continue  # installed by native-test
            self.assertEqual((self.root / path).read_bytes(), self.base.read(path))

    def assert_restore_refuses_without_changes(self, name):
        before = {line.split()[1]: (self.root / line.split()[1]).read_bytes()
                  for line in self.listing}
        version = self.root / "usr/z-loader/webversion"
        old_version = version.read_bytes()
        flag = self.root / "data/local/tmp/zq_hevc"
        flag.parent.mkdir(parents=True, exist_ok=True)
        flag.write_text("keep codec flag")
        checkpoint = self.root / "usr/z-loader/zjinnova/web/zq-video-request.txt"
        checkpoint.write_text("keep diagnostic")
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", name, success=False)
        for path, content in before.items():
            self.assertEqual((self.root / path).read_bytes(), content, path)
        self.assertEqual(version.read_bytes(), old_version)
        self.assertTrue((self.misc / "zq-native/active").exists())
        self.assertEqual(flag.read_text(), "keep codec flag")
        self.assertEqual(checkpoint.read_text(), "keep diagnostic")
        status = (checkpoint.parent / "zq-native.txt").read_text()
        self.assertNotIn("stock native files restored", status)
        self.assertIn("restore aborted", status)

    def test_restore_rejects_missing_empty_and_malformed_manifests(self):
        self.install(self.hevc)
        manifest = self.misc / "zq-native/stock/native.list"
        for name, contents in [
            ("missing", None), ("empty", ""), ("blank", "\n \t\n"),
            ("bad-hash", "not-an-md5 usr/z-loader/lib/libAirPlay.so\n"),
            ("extra-field", self.listing[0] + " unexpected\n"),
            ("unsafe-path", "0" * 32 + " usr/z-loader/../escape\n"),
        ]:
            with self.subTest(name=name):
                if contents is None:
                    manifest.unlink()
                else:
                    manifest.write_text(contents)
                self.assert_restore_refuses_without_changes("restore-" + name)

    def test_restore_checks_all_backups_before_any_replacement(self):
        self.install(self.hevc)
        # A failure at the LAST entry must leave the earlier live files intact.
        for index in [0, -1]:
            path = self.listing[index].split()[1]
            backup = self.misc / "zq-native/stock" / path
            original = backup.read_bytes()
            for failure in ["corrupt", "missing"]:
                with self.subTest(index=index, failure=failure):
                    if failure == "corrupt":
                        backup.write_bytes(b"corrupted backup")
                    else:
                        backup.unlink()
                    try:
                        self.assert_restore_refuses_without_changes(f"restore-{index}-{failure}")
                    finally:
                        backup.write_bytes(original)

    def test_restore_package_uses_its_validator_with_older_installed_helper(self):
        self.install(self.hevc)
        # Previously the small restore ZIP invoked the installed helper, so a
        # new ZIP could silently retain the old unchecked restoration behavior.
        (self.misc / "zq-native/restore.sh").write_text("#!/bin/sh\nexit 0\n")
        manifest = self.misc / "zq-native/stock/native.list"
        contents = manifest.read_bytes()
        manifest.unlink()
        self.assert_restore_refuses_without_changes("restore-old-helper-invalid")
        manifest.write_bytes(contents)
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore-old-helper-valid")
        self.assert_stock()
        self.assertFalse((self.misc / "zq-native/active").exists())

    def test_restore_accepts_valid_manifest_without_final_newline(self):
        self.install(self.hevc)
        manifest = self.misc / "zq-native/stock/native.list"
        manifest.write_text(manifest.read_text().rstrip("\n"))
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore-no-newline")
        self.assert_stock()

    def test_restore_rejects_truncated_and_duplicate_manifest_entries(self):
        self.install(self.hevc)
        manifest = self.misc / "zq-native/stock/native.list"
        cases = [(f"omitted-{index}", self.listing[:index] + self.listing[index + 1:])
                 for index in range(len(self.listing))]
        cases.append(("duplicate", self.listing[:-1] + [self.listing[0]]))
        for name, lines in cases:
            with self.subTest(name=name):
                manifest.write_text("\n".join(lines) + "\n")
                self.assert_restore_refuses_without_changes("restore-" + name)

    def test_restore_detects_file_omitted_from_backup_and_manifest(self):
        self.install(self.hevc)
        manifest = self.misc / "zq-native/stock/native.list"
        for index in [0, -1]:
            path = self.listing[index].split()[1]
            backup = self.misc / "zq-native/stock" / path
            original = backup.read_bytes()
            with self.subTest(path=path):
                manifest.write_text("".join(line + "\n" for line in self.listing
                                            if line.split()[1] != path))
                backup.unlink()
                try:
                    self.assert_restore_refuses_without_changes(f"restore-missing-both-{index}")
                finally:
                    backup.write_bytes(original)

    def test_restore_inventory_catches_matching_truncated_manifests(self):
        self.install(self.hevc)
        # Neither list alone reveals this missing row; its saved file does.
        truncated = "\n".join(self.listing[:-1]) + "\n"
        for path in ["zq-native/native.list", "zq-native/stock/native.list"]:
            (self.misc / path).write_text(truncated)
        self.assert_restore_refuses_without_changes("restore-both-manifests-truncated")

    def test_restore_rejects_missing_or_invalid_install_metadata(self):
        self.install(self.hevc)
        metadata = self.misc / "zq-native/native.list"
        for name, contents in [("missing", None), ("empty", ""),
                               ("checksum", "0" * 32 + " " + self.listing[0].split()[1] + "\n")]:
            with self.subTest(name=name):
                if contents is None:
                    metadata.unlink()
                else:
                    metadata.write_text(contents)
                self.assert_restore_refuses_without_changes("restore-metadata-" + name)

    def test_restore_covers_backup_union_after_installing_smaller_generation(self):
        self.install(self.hevc)
        self.install(self.native, "smaller-generation")
        metadata = self.misc / "zq-native/native.list"
        self.assertEqual(len(metadata.read_text().splitlines()), 2)
        self.install(BUILD / f"restore_native_{PACKAGE_VERSION}.zip", "restore-union")
        self.assert_stock()

    def test_restore_uses_staged_metadata_before_first_install_finishes(self):
        self.install(self.hevc)
        (self.misc / "zq-native/native.list").unlink()
        staged = Path(self.temp.name) / "staged-generation"
        with zipfile.ZipFile(self.hevc) as z:
            z.extractall(staged)
        result = subprocess.run(["sh", "misc/zq-native/restore.sh"], cwd=staged,
                                env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assert_stock()

    def test_first_boot_codec(self):
        with zipfile.ZipFile(self.hevc) as package:
            script = package.read("usr/z-loader/bin/z-tesla-sh.sh").decode()
        subprocess.run(["sh", "-n"], input=script, text=True, check=True)
        seed = script.split("# HEVC startup policy", 1)[1].split(
            'process_sender="z-tesla"', 1)[0]
        seed = seed.replace("/misc/zq-native/active", "./active").replace("/data/local/tmp", "./prefs")
        seed = seed.replace("/usr/z-loader/zjinnova/web/zq-native.txt", "./status")
        seed = seed.replace("/usr/z-loader/zjinnova/web/zq-video-size.txt", "./size")
        if "rm -f ./size" in seed:
            (self.root / "size").write_text("stale report")
        def boot():
            subprocess.run(["sh", "-c", seed], cwd=self.root, check=True)
        active = self.root / "active"
        prefs = self.root / "prefs"
        prefs.mkdir()
        mode, flag = prefs / "local_is_h264", prefs / "zq_hevc"
        boot()  # native restore leaves the TLS launcher but removes active
        self.assertFalse((self.root / "size").exists())
        self.assertEqual(list(prefs.iterdir()), [])
        active.touch()
        boot()
        self.assertEqual(mode.read_bytes(), b"2")
        self.assertTrue(flag.is_file())
        flag.write_bytes(b"unchanged")
        boot()
        self.assertEqual(flag.read_bytes(), b"unchanged")
        flag.unlink()
        for saved in (b"2", b"0", b"1", b""):
            mode.write_bytes(saved)
            boot()
            self.assertEqual(mode.read_bytes(), b"2")
            self.assertTrue(flag.is_file())
            flag.unlink()
        active.unlink()
        boot()
        self.assertFalse(flag.exists())

    def test_receiver_exit_watchdog(self):
        # Execute the actual supervisor with a scripted process and simulated
        # uptime. The final case exercises the real restore in the scratch root.
        self.install(self.hevc)
        launcher = self.root / "usr/z-loader/bin/z-link.sh"
        script = launcher.read_text().split("/usr/bin/mdnsd -debug&\n", 1)[1]
        # Run the packaged readiness check on a fixture. Skip only initial boot.
        start = "\nzq_start_projection\n" if "# zq-early-bt-v1" in script else "\nzq_wait_receiver\n"
        self.assertEqual(script.count(start), 1)
        loop = script.replace(start, "\n").replace(
            "ZQ=/misc/zq-native", 'ZQ="$ZQ_MISC/zq-native"').replace(
            "/proc/net/tcp", "tcp").replace("/proc/uptime", "uptime").replace(
            "/usr/z-loader/zjinnova/web/", '"$ZQ_ROOT"/usr/z-loader/zjinnova/web/')
        loop = loop.replace('    "$EXE_PATH/bin/z-link"', '    advance\n    "$EXE_PATH/bin/z-link"')
        receiver = self.root / "bin/z-link"
        receiver.parent.mkdir(exist_ok=True)
        receiver.write_text("#!/bin/sh\nexit \"$code\"\n")
        receiver.chmod(0o755)
        stub = """EXE_PATH="$ZQ_ROOT"
echo '0.75 0.00' > uptime
advance() {
    read -r time code || exit 0
    echo "$time.75 0.00" > uptime
    export code
}
sleep() { echo "$time $1" >> waits; }
"""
        status = self.root / "usr/z-loader/zjinnova/web/zq-native.txt"
        active = self.misc / "zq-native/active"
        waits = self.root / "waits"
        tcp = self.root / "tcp"
        tcp.write_text("0: 00000000:2398 00000000:0000 0A\n")

        def run(events):
            before = status.read_text()
            waits.write_text("")
            subprocess.run(["sh", "-c", stub + loop], input="".join(
                f"{time} {code}\n" for time, code in events), text=True,
                cwd=self.root, env=self.env, check=True, timeout=10)
            return status.read_text()[len(before):]

        self.assertIn("delay=1s", run([(20, 0)]))  # Video listener unavailable.
        self.assertEqual(waits.read_text(), "20 1\n")
        with tcp.open("a") as f:
            f.write("1: 00000000:138A 00000000:0000 0A\n")
        log = run([(12, 0), (16, 0), (21, 0), (40, 1), (50, 0)])
        self.assertIn("delay=0s", log)
        self.assertEqual(waits.read_text(), "16 1\n40 1\n")
        log = run([(i * 12, 0) for i in range(10)])
        self.assertEqual(log.count("status=0 clean stop"), 1)
        self.assertTrue(active.exists())
        log = run([(1, 139), (2, 1), (3, 1), (4, 1), (122, 1)])
        self.assertIn("status=1 failures=4 at=122", log)
        self.assertTrue(active.exists())
        # Five failures spanning 120 seconds, separated by clean disconnects.
        log = run([(1, 1), (10, 0), (30, 139), (45, 0), (60, 1),
                   (65, 0), (90, 1), (105, 0), (121, 143)])
        self.assertIn("5 failed exits in 120 s, last status=143", log)
        self.assertIn("stock native files restored", log)
        self.assertFalse(active.exists())
        self.assert_stock()
        self.assertEqual(run([(20, 0)]), "")
        self.assertEqual(waits.read_text(), "20 1\n")
        self.assertEqual(run([(i, 1) for i in range(8)]), "")

    def test_receiver_wait(self):
        with zipfile.ZipFile(self.hevc) as z:
            script = z.read("usr/z-loader/bin/z-link.sh").decode()
        wait = script.split("/usr/bin/mdnsd -debug&\n", 1)[1].split("ZQ=/misc/", 1)[0]
        tcp = self.root / "tcp"
        udp = self.root / "udp"
        wait = wait.replace("/proc/net/tcp", "tcp").replace("/proc/net/udp", "udp")
        for ready, mdns, fast, expected in [
            (250, True, True, 250), (750, True, True, 750),
            (250, False, True, 1000), (250, True, False, 1000),
            (1500, True, True, 2000), (4000, True, True, 3000),
            (4000, False, False, 3000),
        ]:
            udp.write_text("0: 00000000:14E9 00000000:0000 07\n" if mdns else "")
            tcp.write_text("0: 00000000:2398 00000000:0000 0A\n"
                           "1: 00000000:138A 00000000:0000 01\n")
            stub = """elapsed=0
            tick() {
                elapsed=$((elapsed + $1))
                if [ "$elapsed" -ge "$ready" ]; then
                    echo '2: 00000000:138A 00000000:0000 0A' >> tcp
                fi
            }
            sleep() { tick $(($1 * 1000)); }
            """
            if fast:
                stub += "usleep() { tick $(($1 / 1000)); }\n"
            else:
                stub += "usleep() { return 1; }\n"
            result = subprocess.check_output(["sh", "-c", stub + wait + '\necho "$elapsed"'],
                                             cwd=self.root, env=dict(self.env, ready=str(ready)), text=True)
            self.assertEqual(int(result), expected)

    def test_package_limits_and_compressed_video_setting(self):
        with zipfile.ZipFile(self.hevc) as z:
            names = set(z.namelist())
            # A full default build must undo any previously installed AP
            # workaround, even when upgrading directly from an HT40 build.
            from player_patches import apply
            import wifi_boot
            options = z.read("usr/z-loader/zjinnova/web/zq-build.txt").decode().split("options: ")[1].strip().split(",")
            fast, wide = "wifi-fast-boot" in options, "wifi-boot-ht40" in options
            for path in ("etc/wlan-softap.sh", "etc/check-hostap.sh"):
                expected = self.base.read(path)
                if (fast or wide) and path == "etc/wlan-softap.sh":
                    expected = apply(expected.decode(), wifi_boot.patches(fast, wide)).encode()
                if fast and wide and path == "etc/check-hostap.sh":
                    expected = apply(expected.decode(), wifi_boot.watchdog(expected.decode())).encode()
                self.assertEqual(z.read(path), expected)
                self.assertEqual(z.getinfo(path).external_attr >> 16, 0o755)
            self.assertFalse(any(path.endswith(".ko") for path in names))
            libraries = {
                "usr/z-loader/lib/libAirPlay.so", "usr/z-loader/lib/libScreenStream.so",
                "usr/z-loader/lib/libzlink-main.so"}
            if "fast-touch" in options:
                libraries.add(TOUCH_PATH)
            self.assertEqual({p for p in names if p.endswith(".so")}, libraries - {READER_PATH})
            self.assertIn(READER_PATH + ".append", names)
            self.assertNotIn(b"@READER_", z.read("update.sh"))
            for path in names:
                self.assertIsNone(re.search(
                    rb"-----BEGIN [^\r\n]{0,32}(PRIVATE KEY|CERTIFICATE)-----", z.read(path)), path)
            self.assertEqual(z.read("usr/z-loader/webversion"), (PACKAGE_VERSION + "\n").encode())
            settings = z.read("usr/z-loader/zjinnova/web/zq-settings.js")
            self.assertIn(b"const NATIVE_HEVC = true;", settings)
            self.assertNotIn(b"const NATIVE_HEVC = false;", settings)
            self.assertRegex(settings, rb"if \(NATIVE_HEVC\) \{\s*settings\.vmode = 2;[^{}]*settings\.fps = 60;")
            self.assertIn(b"This player always requests HEVC", settings)
            self.assertNotIn(b"zq-h264", settings)
            from build_patch import BUNDLE_PATH
            self.assertIn(b'var Mf=__zq.mode|0;', z.read(BUNDLE_PATH))
            manifests = json.loads(z.read("misc/zq-native/hevc-build.json"))
            touch = [item for item in manifests if item["file"] == "libzlink.so"]
            self.assertEqual(len(touch), int("fast-touch" in options))
            if touch:
                self.assertTrue(touch[0]["fast_touch"])
                self.assertEqual(touch[0]["patched_sha256"], hashlib.sha256(z.read(TOUCH_PATH)).hexdigest())
            tesla = next(item for item in manifests if item["file"] == "z-tesla")
            self.assertIn("zq_mode_exit", [p["handler"] for p in tesla["patches"]])
            self.assertIn("zq_mode_runtime_result", [p["handler"] for p in tesla["patches"]])
            self.assertIn("zq_mode_init_result", [p["handler"] for p in tesla["patches"]])
            receiver = next(item for item in manifests if item["file"] == "libzlink-main.so")
            handlers = {p["handler"] for p in receiver["patches"]}
            self.assertIn("zq_focus_exit", handlers)
            self.assertEqual(receiver.get("fast_touch", False), bool(touch))
            for handler in ("zq_header_entry", "zq_body_entry"):
                self.assertEqual(handler in handlers, bool(touch))
            # Native generations activate together on an explicit owner reboot.
            # Do not regress to restarting only z-link while z-tesla stays old.
            self.assertNotIn(b"killall z-link", z.read("update.sh"))
            self.assertNotIn(b"killall z-link", z.read("misc/zq-native/restore.sh"))
            self.assertIn(b'typeof window.PointerEvent === "function"', settings)
            self.assertNotIn(b'group("Touch"', settings)
            self.assertIn(b'__zq.touchSender(ka,au)', z.read("usr/z-loader/zjinnova/web/assets/index.0917c25d.js"))
            self.assertIn(b"Ciphersuites = TLS_CHACHA20_POLY1305_SHA256:",
                          z.read("usr/z-loader/zq-openssl.cnf"))
            self.assertIn(b"OPENSSL_CONF=$LOADER_PATH/zq-openssl.cnf",
                          z.read("usr/z-loader/bin/z-tesla-sh.sh"))
            self.assertIn(b"function checkFrameNum", z.read("usr/z-loader/zjinnova/web/worker.js"))
            self.assertCountEqual([line.split()[1] for line in self.listing],
                                  libraries | {"usr/z-loader/bin/z-tesla", "usr/z-loader/bin/z-link.sh"})
            for line in self.listing:
                checksum, path = line.split()
                self.assertEqual(hashlib.md5(self.base.read(path)).hexdigest(), checksum)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware", type=Path, required=True)
    parser.add_argument("--build-dir", type=Path, default=BUILD)
    parser.add_argument("--package-version", default=CUSTOM_VERSION)
    args, rest = parser.parse_known_args()
    FIRMWARE, BUILD, PACKAGE_VERSION = args.firmware, args.build_dir, args.package_version
    unittest.main(argv=[__file__, *rest])

#!/usr/bin/env python3
"""Compare stock and fast-touch ARM senders offline with the real input serializer."""
import argparse
from pathlib import Path
import random
import struct
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from native_hevc import TOUCH_LIB, native_components, patch_native
from test_native_hevc import (Machine, UC_ARM_REG_PC, UC_ARM_REG_SP, UC_ARM_REG_R0,
                              UC_ARM_REG_R1, UC_ARM_REG_R7, UC_HOOK_INTR)


class TouchMachine(Machine):
    def __init__(self, image, base):
        super().__init__(TOUCH_LIB, base, image=image)
        # Resolve only the local serializer and framing routines. The network
        # and pthread boundaries remain mocked on both sides of the comparison.
        symbols = self.elf.symbols(".dynsym")
        local = {name: base + value for name, value, *_ in symbols if value}
        self.functions = {name: local[name] for name in (
            "zj__control__input__init", "zj__control__input__get_packed_size",
            "zj__control__input__pack", "protobuf_c_message_get_packed_size",
            "protobuf_c_message_pack", "south_message_send", "FoxSendData2Server")}
        for addr, info in struct.iter_unpack("<II", self.elf.section(".rel.dyn")):
            kind, symbol = info & 255, symbols[info >> 8]
            if kind == 23:  # R_ARM_RELATIVE
                self.put32(base + addr, base + self.get32(base + addr)[0])
            elif kind in (2, 21) and symbol[1]:  # R_ARM_ABS32 / GLOB_DAT
                addend = self.get32(base + addr)[0] if kind == 2 else 0
                self.put32(base + addr, base + symbol[1] + addend)
        self.put32(base + 0x3fe80, 47)
        self.locked = False
        self.writes = []
        self.mallocs = 0
        self.write_limit = 100
        self.fail_after = None
        self.shutdowns = []
        self.closed = []
        self.connect_result = 0
        self.options = []
        self.uc.hook_add(UC_HOOK_INTR, self.shutdown)

    def shutdown(self, uc, interrupt, unused):
        assert self.locked and interrupt == 2 and uc.reg_read(UC_ARM_REG_R7) == 293
        assert uc.reg_read(UC_ARM_REG_R1) == 2
        self.shutdowns.append(uc.reg_read(UC_ARM_REG_R0))
        uc.reg_write(UC_ARM_REG_R0, 0)

    def hook(self, uc, address, size, unused):
        name = self.apis.get(address)
        if name in self.functions:
            uc.reg_write(UC_ARM_REG_PC, self.functions[name])
            return
        super().hook(uc, address, size, unused)

    def api(self, name, a, sp):
        if name in ("pthread_mutex_lock", "pthread_mutex_unlock"):
            assert a[0] == self.base + 0x3fe88
            assert self.locked == (name == "pthread_mutex_unlock")
            self.locked = not self.locked
            return 0
        if name == "FoxClientConnect":
            assert a[:2] == [47, 50888]
            return self.connect_result
        if name == "setsockopt":
            self.options.append((*a[:3], self.get32(a[3])[0], self.get32(sp)[0]))
            return -1  # even a rejected socket hint must preserve connect success
        if name == "close":
            assert self.locked and self.get32(self.base + 0x3fe80) == (0,)
            self.closed.append(a[0])
            return 0
        if name == "send":
            assert self.locked and a[0] == 47
            assert a[3] == (0x4000 if ".zqhevc" in self.elf.sections else 0)
            if len(self.writes) == self.fail_after:
                return -1
            n = min(self.write_limit, a[2])
            if n > 0:
                self.writes.append(bytes(self.uc.mem_read(a[1], n)))
            return n
        if name == "malloc":
            self.mallocs += 1
        return super().api(name, a, sp)

    def touch(self, args, expected=0):
        self.writes.clear()
        self.mallocs = 0
        result = self.run(0x17c68, args)
        assert result == expected & 0xffffffff
        assert not self.locked and not self.allocations
        assert self.uc.reg_read(UC_ARM_REG_SP) == self.top
        assert self.preserved() == [0x11110000 + i for i in range(4, 12)]
        return b"".join(self.writes)


class ControlMachine(Machine):
    """Run the pinned receiver's control loop up to its command dispatcher."""
    def __init__(self, image, base):
        super().__init__("libzlink-main.so", base, image=image)
        self.apis[base + 0x4f0cc] = "dispatch_control"

    def api(self, name, a, sp):
        if name == "RecvFromClient":
            assert a[0] == 47 and a[2] > 0
            if not self.chunks:
                return 0  # EOF, including in the middle of a message
            chunk = self.chunks[0]
            n = min(len(chunk), a[2])
            self.uc.mem_write(a[1], chunk[:n])
            if n == len(chunk):
                self.chunks.pop(0)
            else:
                self.chunks[0] = chunk[n:]
            return n
        if name == "dispatch_control":
            body = bytes(self.uc.mem_read(a[1], a[2])) if a[2] else b""
            self.commands.append((a[0], body))
            return 0
        if name == "zj_printf":
            return 0
        return super().api(name, a, sp)

    def receive(self, *chunks):
        self.chunks = list(chunks)
        self.commands = []
        self.run(0x4f3f8, (47, 0))
        assert not self.allocations and self.uc.reg_read(UC_ARM_REG_SP) == self.top
        return self.commands


class TouchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with zipfile.ZipFile(FIRMWARE) as archive:
            cls.stock = archive.read("usr/z-loader/lib/" + TOUCH_LIB)
            receiver = archive.read("usr/z-loader/lib/libzlink-main.so")
        with tempfile.TemporaryDirectory() as out:
            cls.fast, cls.report = patch_native(TOUCH_LIB, cls.stock, Path(out) / "tx", fast_touch=True)
            cls.receiver, cls.rx_report = patch_native(
                "libzlink-main.so", receiver, Path(out) / "rx", fast_touch=True)

    def test_optional_pinned_component(self):
        self.assertNotIn(TOUCH_LIB, native_components(False))
        self.assertIn(TOUCH_LIB, native_components(True))
        self.assertTrue(self.report["fast_touch"])
        self.assertTrue(self.rx_report["fast_touch"])
        self.assertFalse(self.report["deployment_validated"])
        with self.assertRaisesRegex(ValueError, "paired fast-touch receiver"):
            patch_native(TOUCH_LIB, self.stock, Path("unused"))
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            patch_native(TOUCH_LIB, self.stock[:-1], Path("unused"), fast_touch=True)

    def test_wire_equivalence_and_cost(self):
        rng = random.Random(27)
        events = [(0, 1079, 1), (0, 1079, 0), (1919, 0, 1), (1167, 500, 1),
                  (0, 0, 0), (0xffffffff, 0xffffffff, 0xffffffff)]
        events += [(rng.randrange(1920), rng.randrange(1080), rng.randrange(2)) for _ in range(48)]
        for base in (0, 0x31000000):
            stock, fast = TouchMachine(self.stock, base), TouchMachine(self.fast, base)
            for event in events:
                original = stock.touch(event)
                actual = fast.touch(event)
                self.assertEqual((len(stock.writes), stock.mallocs), (2, 3))
                self.assertEqual((len(fast.writes), fast.mallocs), (1, 0))
                # Stock leaves two ignored header padding bytes unspecified.
                self.assertEqual(actual, original[:2] + bytes(2) + original[4:])

    def test_partial_writes_disconnect_and_failures(self):
        m = TouchMachine(self.fast, 0x31000000)
        event = (0, 1079, 0)
        expected = m.touch(event)
        m.write_limit = 12
        self.assertEqual(m.touch(event), expected)
        for limit in (0, -1):
            m.write_limit = limit
            self.assertEqual(m.touch(event, -1), b"")
        self.assertEqual(m.shutdowns, [])
        for fd in (0, 0xffffffff):
            m.put32(m.base + 0x3fe80, fd)
            self.assertEqual(m.touch(event), b"")

    def test_split_header_body_and_following_message(self):
        for base in (0, 0x31000000):
            tx = TouchMachine(self.fast, base)
            rx = ControlMachine(self.receiver, base)
            tx.write_limit = 8
            release = tx.touch((0, 1079, 0))
            self.assertEqual(len(tx.writes[0]), 8)
            # Nonzero stock padding, then a second command in the same read.
            focus = struct.pack("<III", 0x12349988, 5, 2) + b"\x08\x01"
            expected = [(8, release[12:]), (5, focus[12:])]
            self.assertEqual(rx.receive(*tx.writes, focus), expected)
            for split in range(1, len(release)):
                self.assertEqual(rx.receive(release[:split], release[split:] + focus), expected)

    def test_interrupted_message_returns_to_reconnect(self):
        for prefix in (8, 12, 14):
            tx = TouchMachine(self.fast, 0x31000000)
            rx = ControlMachine(self.receiver, 0x32000000)
            tx.write_limit = prefix
            tx.fail_after = 1
            truncated = tx.touch((960, 540, 1), -1)
            self.assertEqual(len(truncated), prefix)
            self.assertEqual(tx.shutdowns, [47])
            self.assertEqual(rx.receive(truncated), [])
            self.assertEqual(tx.closed, [])
            tx.run(0x1697c, (47,), boundary=tx.base + 0x16980)
            self.assertEqual(tx.closed, [47])
            self.assertFalse(tx.locked)
            self.assertEqual(tx.touch((960, 540, 0)), b"")
            tx.put32(tx.base + 0x3fe80, 47)
            tx.run(0x16922, (47, 50888), boundary=tx.base + 0x16926)
            tx.fail_after = None
            release = tx.touch((960, 540, 0))
            self.assertEqual(rx.receive(release), [(8, release[12:])])

    def test_control_reconnect(self):
        m = TouchMachine(self.fast, 0x31000000)
        for result in (0, -1, 0):
            m.connect_result = result
            ret = m.run(0x16922, (47, 50888), boundary=m.base + 0x16926)
            self.assertEqual(ret, result & 0xffffffff)
            self.assertEqual(m.uc.reg_read(UC_ARM_REG_SP), m.top)
        self.assertEqual(m.options, [(47, 6, 1, 1, 4)] * 2)
        m.run(0x16934, (47,), boundary=m.base + 0x16938)
        self.assertEqual(m.closed, [47])
        self.assertFalse(m.locked)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware", type=Path, required=True)
    args, remaining = parser.parse_known_args()
    FIRMWARE = args.firmware
    unittest.main(argv=[sys.argv[0], *remaining])

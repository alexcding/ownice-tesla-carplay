"""Run oc28 audio selection blocks in Unicorn. Never save patched native code."""
import hashlib
import json
import struct
import sys
import zipfile

from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB
from unicorn.arm_const import (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2,
                               UC_ARM_REG_R3, UC_ARM_REG_R7, UC_ARM_REG_R11,
                               UC_ARM_REG_SP, UC_ARM_REG_PC)

HASH = {
    "z-tesla": "a97b58e02d2f3158272255c5531692fc1dc83f98cd917b026fbd999455e679c1",
    "libzlink.so": "980f51e20bc721abc2a1eec85eada1aad7d3d5cfdab49f1df34befa53f1161f1",
    "libzlink-main.so": "29b7d3de4d931e7a60879fcbfe54e06146a8aecddbea7b44bca45733a8ae0afa",
    "libAudioStream.so": "3330df315446c4a1bf9a8e2b72bca9613851855576729ed055b8fd3d796942df",
    "libAirPlay.so": "8e97bdf426133a6f1637e68419236a6cbf65be70ceb55562475f0baa9e6f2a13",
}


def read_images(stock, package):
    images = {}
    with zipfile.ZipFile(stock) as base, zipfile.ZipFile(package) as update:
        for name, digest in HASH.items():
            path = "usr/z-loader/" + ("bin/" if name == "z-tesla" else "lib/") + name
            data = (update if path in update.namelist() else base).read(path)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError("Unrecognized audio test image: " + name)
            images[name] = data
    return images


def trace(images, phone, fixed, *, already_patched=False):
    cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
    cpu.mem_map(0, 0x1000000)
    # Distinct bases let the emulated fragments exchange the same structs.
    z, client, main, audio, air = 0x10000, 0x400000, 0x500000, 0x700000, 0x800000
    for addr, name in zip((z, client, main, audio, air), HASH):
        cpu.mem_write(addr, images[name])
    frame, state, session, message, config = range(0x900000, 0x950000, 0x10000)
    stack = 0xa00000
    reg = cpu.reg_write
    def put(addr, n):
        cpu.mem_write(addr, struct.pack("<I", n))
    def run(base, start, end, count=60):
        cpu.emu_start((base + start) | 1, base + end, count=count)
        if cpu.reg_read(UC_ARM_REG_PC) != base + end:
            raise ValueError(f"Unexpected audio PC {cpu.reg_read(UC_ARM_REG_PC):x} instead of {base + end:x}")

    # Replace two redundant session-pointer reloads and the constant with
    # ldr r2,[r7,#20]; ldrb.w r2,[r2,#46]; strb.w r2,[r3,#48].
    # r3 still holds session after the preceding store at 0x2fdb0.
    if fixed and not already_patched:
        old = bytes.fromhex("3b69012283f830203b69")
        new = bytes.fromhex("7a6992f82e2083f83020")
        if images["z-tesla"].count(old) != 1 or cpu.mem_read(0x2fdb2, len(old)) != old:
            raise ValueError("Unexpected session setup instructions")
        cpu.mem_write(0x2fdb2, new)

    reg(UC_ARM_REG_R7, frame)
    reg(UC_ARM_REG_SP, stack)
    put(frame, state)
    put(frame + 0x34, phone)  # parsed is_use_phone_audio
    run(0, 0x22d80, 0x22d8a)
    put(frame + 0x10, session)
    put(frame + 0x14, state)
    put(session + 0x30, 0xcccccccc)
    run(0, 0x2fdaa, 0x2fdc2)
    if cpu.mem_read(session + 0x30, 4) != bytes([phone if fixed else 1, 204, 204, 204]):
        raise ValueError("Session audio field mismatch")
    if cpu.reg_read(UC_ARM_REG_R3) != session:
        raise ValueError("Lost session pointer")

    # Cross only the relevant serializer/deserializer fields. The local
    # control transport and all unrelated callbacks are omitted.
    put(frame + 4, session)
    put(frame + 0x94, message)
    run(client, 0x171dc, 0x171ea)
    put(frame + 0x14, message)
    put(frame + 4, config)
    run(main, 0x4d892, 0x4d89e)
    put(frame + 0x1c, config)
    run(main, 0x3818e, 0x381ae)
    run(main, 0x5bedc, 0x5bee2)
    run(main, 0x5bf42, 0x5bf44)
    run(audio, 0x1c84, 0x1c8a)
    reg(UC_ARM_REG_R0, 99)
    run(audio, 0x1c90, 0x1c96)
    disable = cpu.reg_read(UC_ARM_REG_R0)

    # Test the conditional format dictionary writes without constructing
    # a real Apple session. Skip CFDictionarySetInt64, inspect its key.
    run(air, 0xda5a, 0xda64)
    cpu.emu_start((air + 0xda1e) | 1, air + 0xda2a, count=1)
    pc = cpu.reg_read(UC_ARM_REG_PC) - air
    def key():
        return bytes(cpu.mem_read(cpu.reg_read(UC_ARM_REG_R1) + 8, 32)).split(b"\0")[0].decode()
    formats = []
    if pc == 0xda20:
        run(air, pc, 0xda2a, 4)
        formats.append(key())
    elif pc != 0xda2e:
        raise ValueError("Unexpected format branch")
    run(air, 0xda2e, 0xda3c, 6)
    formats.append(key())
    expected = phone if fixed else 1
    if disable != expected or formats != (["audioInputFormats"] if not expected else []) + ["audioOutputFormats"]:
        raise ValueError("Unexpected audio capabilities")
    return {"disable": disable, "formats": formats}


if __name__ == "__main__":
    images = read_images(*sys.argv[1:])
    print(json.dumps({mode: [trace(images, value, fixed) for value in (0, 1)]
                      for mode, fixed in (("archived", False), ("simulator", True))}))

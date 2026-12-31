"""Opt-in CarPlay preference forwarding on one verified final oc28 receiver."""
from hashlib import sha256

BASE = "0cf3f2b62d2574468f8ccaf68618d2298010f1ac96c0def4640dbf1e3ab98129"
OUTPUT = "5191a44d1677f812f0bdfe9abd6d5eecab0108266a5c2ddf281a53e5d588df41"


def patch_receiver(data):
    # Thumb at VA 0x2fdb2. r3 already holds the session. Load the parsed
    # preference from state+46 in place of the constant and store at session+48.
    # The simulator trace exercises the live-out r3 and both flag values.
    old = bytes.fromhex("3b69012283f830203b69")
    new = bytes.fromhex("7a6992f82e2083f83020")
    if sha256(data).hexdigest() != BASE or data.count(old) != 1 or data.find(old) != 0x1fdb2:
        raise ValueError("Unexpected paired CarPlay receiver or audio session setup")
    patched = data.replace(old, new, 1)
    if sha256(patched).hexdigest() != OUTPUT:
        raise ValueError("Unexpected CarPlay audio output image")
    return patched

"""Read aggregate Bilibili counters from the attached adapter. No media URLs."""
import argparse
from contextlib import closing
from datetime import datetime
from http.client import HTTPConnection
import json
import subprocess
import time


def fetch(port, endpoint, headers=None):
    with closing(HTTPConnection("127.0.0.1", port, timeout=4)) as conn:
        conn.request("GET", "/" + endpoint, headers={
            "Host": "127.0.0.1:19440", "Origin": "https://www.zbox.link",
            **(headers or {}),
        })
        response = conn.getresponse()
        if response.status != 200:
            raise SystemExit(f"Receiver {endpoint} returned HTTP {response.status}")
        return response.read(16384)


def counters(port):
    token = fetch(port, "connect").decode("ascii").strip()
    data = json.loads(fetch(port, "receiver", {"X-Player": token}))
    return {
        "dlnaEnabled": bool(data["settings"]["dlna"]),
        "dlna": data["dlnaStats"],
        "lastRejection": data.get("lastRejection"),
        "recentLoads": data.get("recentLoads"),
        "nva": data.get("nvaStats"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=0, help="Watch for changes for up to 600 seconds")
    duration = parser.parse_args().seconds
    if not 0 <= duration <= 600:
        parser.error("Expected 0 to 600 seconds")
    serial = subprocess.check_output(["adb", "-d", "get-serialno"], text=True).strip()
    if serial != "0402101560":
        raise SystemExit("Expected BOX_1189B on USB")
    forward = ["adb", "-s", serial, "forward"]
    port = int(subprocess.check_output(forward + ["tcp:0", "tcp:19440"], text=True))
    try:
        previous = None
        until = time.monotonic() + duration
        while True:
            snapshot = counters(port)
            if snapshot != previous:
                print(datetime.now().isoformat(timespec="seconds"), json.dumps(snapshot), flush=True)
            previous = snapshot
            remaining = until - time.monotonic()
            if remaining <= 0:
                break
            time.sleep(min(remaining, 2))
    finally:
        subprocess.run(forward + ["--remove", f"tcp:{port}"], check=False)


if __name__ == "__main__":
    main()

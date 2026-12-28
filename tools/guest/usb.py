"""Loopback-only player sockets over USB. Stop with Ctrl-C to remove forwards."""
import asyncio
import contextlib
import ssl
import subprocess

HOST = "127.0.0.1"
WEB = 19115
PORTS = (9002, 5002, 7002)


def forward(serial, *args):
    return subprocess.check_output(["adb", "-s", serial, "forward", *args], text=True, stderr=subprocess.PIPE, timeout=5).strip()


async def copy(reader, writer):
    while chunk := await reader.read(65536):
        writer.write(chunk)
        await writer.drain()


async def bridge(reader, writer, serial, remote, tls):
    local = None
    upstream = None
    try:
        header = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 5)
        line, *fields = header.split(b"\r\n")
        headers = {k.lower(): v.strip() for k, v in (h.split(b":", 1) for h in fields if h)}
        if (not line.startswith(b"GET /") or headers.get(b"origin") != f"http://{HOST}:{WEB}".encode()
                or headers.get(b"host") != f"{HOST}:{remote+10000}".encode()
                or headers.get(b"upgrade", b"").lower() != b"websocket"):
            return
        # A power cycle removes ADB forwards. Allocate one per WebSocket
        # so a browser retry reaches the same adapter after it reappears.
        local = int(await asyncio.to_thread(forward, serial, "tcp:0", f"tcp:{remote}"))
        source, upstream = await asyncio.wait_for(
            asyncio.open_connection(HOST, local, ssl=tls, server_hostname="zbox.link"), 6)
        upstream.write(header.replace(headers[b"host"], f"zbox.link:{remote}".encode()))
        response = await asyncio.wait_for(source.readuntil(b"\r\n\r\n"), 5)
        print(remote, response.split(b"\r\n")[0][:60], flush=True)
        writer.write(response)
        tasks = [asyncio.create_task(copy(reader, upstream)), asyncio.create_task(copy(source, writer))]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    except (OSError, subprocess.SubprocessError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ValueError) as error:
        print(remote, type(error).__name__, flush=True)
    finally:
        writer.close()
        if upstream:
            upstream.close()
        if local:
            with contextlib.suppress(subprocess.SubprocessError, OSError):
                await asyncio.to_thread(forward, serial, "--remove", f"tcp:{local}")


async def serve():
    serial = subprocess.check_output(["adb", "-d", "get-serialno"], text=True, timeout=5).strip()
    if not serial or serial == "unknown":
        raise RuntimeError("Connect one USB adapter before starting")
    tls = ssl.create_default_context()
    with contextlib.ExitStack() as cleanup:
        for port in PORTS:
            server = await asyncio.start_server(
                lambda r, w, p=port: bridge(r, w, serial, p, tls), HOST, 10000 + port)
            cleanup.callback(server.close)
        print("USB sockets ready", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    with contextlib.suppress(KeyboardInterrupt):
        asyncio.run(serve())

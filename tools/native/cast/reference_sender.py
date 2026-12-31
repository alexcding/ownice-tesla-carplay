"""TestReferenceSender companion. Pair only to the fresh test receiver."""
import asyncio
import logging
import sys
import os
import pyytlounge

logging.disable(logging.CRITICAL)


class Listener(pyytlounge.EventListener):
    def __init__(self):
        self.seen = asyncio.Queue()

    async def now_playing_changed(self, event):
        if event.video_id:
            self.seen.put_nowait(event.video_id)


async def test():
    listener = Listener()
    async with pyytlounge.YtLoungeApi("Ownice integration test", listener) as api:
        assert await api.pair(input().strip())
        assert await api.connect()
        print("paired", flush=True)
        updates = asyncio.create_task(api.subscribe())
        try:
            for number in (1, 2):
                selected = f"testvideo{number}0"
                assert await api.play_video(selected)
                print("sent selection", number, flush=True)
                async with asyncio.timeout(8):
                    while await listener.seen.get() != selected:
                        pass
                print("confirmed selection", number, flush=True)
                await asyncio.sleep(82 if number == 1 and os.getenv("YT_LONG_TEST") else 1)
        finally:
            updates.cancel()
            await asyncio.gather(updates, return_exceptions=True)
            if api.connected():
                await api.disconnect()


if __name__ == "__main__":
    try:
        asyncio.run(test())
    except Exception as exc:
        print(type(exc).__name__, flush=True)
        sys.exit(1)

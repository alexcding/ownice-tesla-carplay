"""Optional, short-lived YouTube test uplink over USB. No LAN listener."""
import asyncio
import subprocess
import sys

async def pump(reader, writer):
    while data := await reader.read(32768):
        writer.write(data)
        await writer.drain()


async def session(reader, writer, first):
    external = None
    try:
        if first != b'\x16':
            return
        remote, external = await asyncio.wait_for(asyncio.open_connection('www.youtube.com',443),4)
        external.write(first)
        tasks = [asyncio.create_task(pump(reader,external)),asyncio.create_task(pump(remote,writer))]
        try:
            await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks,return_exceptions=True)
    except (OSError,asyncio.TimeoutError):
        pass
    finally:
        writer.close()
        if external:
            external.close()


async def main(port):
    sessions=set()
    while True:
        writer=None
        try:
            reader,writer=await asyncio.open_connection('127.0.0.1',port)
            first=await asyncio.wait_for(reader.read(1),2)
            if first and len(sessions)<6:
                task=asyncio.create_task(session(reader,writer,first))
                sessions.add(task)
                task.add_done_callback(sessions.discard)
                writer=None
        except (OSError,asyncio.TimeoutError):
            pass
        finally:
            if writer:
                writer.close()
        await asyncio.sleep(.4)


if __name__=='__main__':
    args=['adb','-d','forward']
    p=int(subprocess.check_output(args+['tcp:0','tcp:19442']))
    try:
        print('YouTube USB test active',flush=True)
        asyncio.run(asyncio.wait_for(main(p),int(sys.argv[1]) if len(sys.argv)>1 else 1800))
    except (asyncio.TimeoutError,KeyboardInterrupt):
        pass
    finally:
        subprocess.run(args+['--remove',f'tcp:{p}'])

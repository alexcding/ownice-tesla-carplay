"""Exercise two loads on an idle BOX_1189B via Wi-Fi, with USB identity checks."""
import argparse
from html import escape
from contextlib import closing
from http.client import HTTPConnection
import subprocess
import time
from xml.etree import ElementTree as ET

BOX = "3.3.3.3"
CLIP = "https://www.zbox.link/cast-trial.mp4"
SERVICE = "urn:schemas-upnp-org:service:AVTransport:1"
BUILD = "2.9.11-oc28+4898c7273022"
SLIDER = "2.9.11-oc28+7785c787b861"
VERIFIED = "2.9.11-oc28+158677c682e0"
FRAMES = "2.9.11-oc28+bb7ff7960afb"
MEDIA = "2.9.11-oc28+96a04278009b"
NEXT = "2.9.11-oc28+56592a42df7b"
STARTUP = "2.9.11-oc28+c02018eb6752"
REFERRER = "2.9.11-oc28+f672e5fdb541"
SINGLE = "2.9.11-oc28+549836103686"
PCM_BUILDS = ("2.9.11-oc28+8b28a4e8acd5", "2.9.11-oc28+bf3efac71ec2", "2.9.11-oc28+ca16352dd54b",
              "2.9.11-oc28+f405daeab234", "2.9.11-oc28+677c047ae799")
STANDARD_DLNA = "2.9.11-oc28+9dc24987c869"
QNET = "2.9.11-oc28+57914bc8701f"
SAVED = "2.9.11-oc28+9c73a0dea53e"
RETRY = "2.9.11-oc28+aeca46f25995"
QR = "2.9.11-oc28+66383fcafa4c"
CA = "2.9.11-oc28+a95409e0567d"
DIAG = "2.9.11-oc28+25603b8ed13a"
TV_NAME = "2.9.11-oc28+2fe484379622"
TV_ID = "2.9.11-oc28+8029b9fba1ee"
DASH = "2.9.11-oc28+3d1407bd88ce"
TV = "2.9.11-oc28+6bb8fc4e1756"
SHARED = "2.9.11-oc28+55f083b27506"
HD = "2.9.11-oc28+92f48f280128"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def query(action, arguments="", *, expected_fault=None):
    envelope = (f'<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">'
                f'<s:Body><u:{action} xmlns:u="{SERVICE}"><InstanceID>0</InstanceID>'
                f'{arguments}</u:{action}></s:Body></s:Envelope>')
    with closing(HTTPConnection(BOX, 1400, timeout=12)) as conn:
        conn.request("POST", "/AVTransport", envelope, {
            "Content-Type": "text/xml", "SOAPAction": f'"{SERVICE}#{action}"'})
        response = conn.getresponse()
        if expected_fault is not None:
            require(response.status == 500 and
                    ET.fromstring(response.read(65536)).findtext(".//{*}errorCode") == str(expected_fault),
                    f"{action} did not report UPnP error {expected_fault}")
            return
        require(response.status == 200, f"{action} returned HTTP {response.status}")
        payload = ET.fromstring(response.read(65536)).find(f".//{{{SERVICE}}}{action}Response")
        require(payload is not None, f"Invalid {action} response")
        return {item.tag: item.text or "" for item in payload}


def check_clip(metadata=False, expected=CLIP):
    pos = query("GetPositionInfo")
    require(pos["TrackDuration"] == "00:00:08" and pos["TrackURI"] == expected,
            "Test clip unavailable or replaced. Leaving playback untouched.")
    if metadata:
        resource = ET.fromstring(pos["TrackMetaData"]).find(".//{*}res")
        require(resource is not None and resource.text == expected and
                resource.get("duration") == pos["TrackDuration"] and
                pos["RelCount"] == pos["AbsCount"] == "2147483647",
                "Track metadata mismatch")
    return pos["RelTime"]


def check_startup():
    # Repeat the zero requests observed on the phone with the display playing.
    for delay, minimum in ((0.6, 0), (1.35, 1), (1.0, 2)):
        time.sleep(delay)
        check_clip(True)
        query("Seek", "<Unit>REL_TIME</Unit><Target>00:00:00</Target>")
        clock = check_clip(True)
        require(clock >= f"00:00:{minimum:02d}" if minimum else clock == "00:00:00",
                f"Unexpected startup progress {clock}")
        print(f"Startup zero request returned {clock}", flush=True)
    query("Seek", "<Unit>REL_TIME</Unit><Target>00:00:05</Target>")
    require(check_clip(True) == "00:00:05", "Early slider drag did not reach 5 seconds")
    query("Seek", "<Unit>REL_TIME</Unit><Target>00:00:00</Target>")
    require(check_clip(True) == "00:00:00", "Explicit restart after early drag was lost")
    print("Early drag and intentional return to zero passed", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--play-test-clip", action="store_true", required=True)
    parser.parse_args()
    serial = subprocess.check_output(["adb", "-d", "get-serialno"], text=True).strip()
    require(serial == "0402101560", "Expected BOX_1189B over USB")
    marker = subprocess.check_output([
        "curl", "--noproxy", "*", "-fsS", "--pinnedpubkey",
        "sha256//wLX7cnc0C509LF8k+aCOMnu+Fk1MmOUOj/6RgoLMHKY=",
        "--resolve", f"www.zbox.link:443:{BOX}", "-m", "4",
        "https://www.zbox.link/zq-build.txt"], text=True)
    build = marker.splitlines()[0]
    if build in (REFERRER, SINGLE, HD, SHARED, TV, DASH, TV_ID, TV_NAME, DIAG, CA, QR, RETRY, SAVED, QNET, STANDARD_DLNA, *PCM_BUILDS):
        build = STARTUP  # Same transport and startup seek behavior.
    require(build in (BUILD, SLIDER, VERIFIED, FRAMES, MEDIA, NEXT, STARTUP), "Unexpected Home build")
    metadata = build != BUILD
    require(query("GetTransportInfo")["CurrentTransportState"] == "STOPPED",
            "Playback in progress, skipping test")
    require(query("GetMediaInfo")["NrTracks"] == "0", "Expected an idle receiver")
    if build in (MEDIA, NEXT, STARTUP):
        wrapper = "bilibili://projection"
        request = f"<CurrentURI>{wrapper}</CurrentURI>"
        query("SetAVTransportURI", request, expected_fault=714)
        require(query("GetMediaInfo")["NrTracks"] == "0", "Rejected link opened a track")
        metadata_xml = escape(f'<DIDL-Lite><item><res protocolInfo="http-get:*:video/mp4:*">{CLIP}</res></item></DIDL-Lite>')
        query("SetAVTransportURI", request+f"<CurrentURIMetaData>{metadata_xml}</CurrentURIMetaData>")
        check_clip(True, wrapper)
        query("Play", "<Speed>1</Speed>")
        time.sleep(1.2)
        require(check_clip(True, wrapper) > "00:00:00", "Alternate source did not play")
        if build in (NEXT, STARTUP):
            # Change the sender's URI during playback without disconnecting.
            query("SetAVTransportURI", "<CurrentURI>https://invalid.example/test</CurrentURI>", expected_fault=714)
            require(check_clip(True, wrapper) > "00:00:00", "Rejection closed the current video")
            require(query("GetTransportInfo")["CurrentTransportState"] == "PLAYING",
                    "Playback lost before replacement")
        else:
            query("Stop")
            require(query("GetMediaInfo")["NrTracks"] == "0", "Expected idle receiver after alternate source")
        print("Rejected wrapper, then played the validated alternate source", flush=True)
    for iteration in (1, 2):
        if iteration == 2:
            check_clip()
        query("SetAVTransportURI", f"<CurrentURI>{CLIP}</CurrentURI>")
        media = query("GetMediaInfo")
        require(media["CurrentURI"] == CLIP and media["NrTracks"] == "1" and
                media["MediaDuration"] == "00:00:08", "Unexpected media reply")
        require(check_clip() == "00:00:00", "New track did not reset to zero")
        query("Play", "<Speed>1</Speed>")
        if build == STARTUP:
            check_startup()
        time.sleep(1.2)
        first = check_clip(metadata)
        time.sleep(1.2)
        second = check_clip()
        require("00:00:00" < first < second, "No progress")
        print(f"Load {iteration} matched the clip and advanced from {first} to {second}", flush=True)
        if build in (VERIFIED, FRAMES, MEDIA, NEXT, STARTUP) and iteration == 2:
            query("Seek", "<Unit>REL_TIME</Unit><Target>00:00:45</Target>", expected_fault=701)
            require(query("GetTransportInfo")["CurrentTransportState"] == "PLAYING" and
                    check_clip(metadata) >= second, "Invalid seek interrupted playback")
            print("Out-of-range seek rejected without closing the cast", flush=True)
        for target in (5, 1, 0):
            clock = f"00:00:{target:02d}"
            query("Seek", f"<Unit>REL_TIME</Unit><Target>{clock}</Target>")
            if build in (FRAMES, MEDIA, NEXT, STARTUP) and target == 1:
                query("Seek", f"<Unit>REL_TIME</Unit><Target>{clock}</Target>")
            landed = check_clip(metadata)
            require(landed == clock, f"Requested {clock} but player reported {landed}")
            require(query("GetTransportInfo")["CurrentTransportState"] == "PLAYING",
                    "Seek interrupted playback")
            time.sleep(1.15)
            after = check_clip()
            require(after > landed, f"Playback stuck at {landed} after seek")
            print(f"Playing seek to {clock} landed at {landed} and advanced to {after}", flush=True)
    query("Pause")
    check_clip()
    if metadata:
        query("Seek", "<Unit>REL_TIME</Unit><Target>00:00:01.500</Target>")
        require(check_clip(True) == "00:00:01", "Fractional seek mismatch")
        query("Seek", "<Unit>ABS_TIME</Unit><Target>00:00:00</Target>")
        require(check_clip(True) == "00:00:00", "Zero seek mismatch")
        print("Nested metadata, fractional seek and return to zero passed")
    query("Seek", "<Unit>REL_TIME</Unit><Target>00:00:04</Target>")
    require(check_clip() == "00:00:04", "Seek mismatch")
    query("Play", "<Speed>1</Speed>")
    time.sleep(1.2)
    require(check_clip() > "00:00:04", "Resume failed")
    query("Stop")
    require(query("GetMediaInfo")["NrTracks"] == "0" and not query("GetPositionInfo")["TrackURI"],
            "Stale track after stop")
    print("Pause, seek, resume and track cleanup passed")


if __name__ == "__main__":
    main()

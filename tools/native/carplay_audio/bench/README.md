# BOX_1189B audio benchmark

The first run completed on the adapter with native build
`2.9.11-oc28+47d2226d7c4a` and Home `2.9.11-oc28+b765834c8e9d`.
The temporary diagnostic ran at reduced priority and dropped privileges.
Its peak RSS was 11,132 KiB. The temporary report was removed after USB
collection. The installed player and codecs were unchanged.

The iPhone session measured separately in Chrome negotiated index 23, AAC-LC
stereo. The browser received 24-bit 48 kHz PCM. The source bitrate and
Apple Music master quality are unavailable from those counters.

## Measurements on the adapter

The input was 1.536 seconds of generated sweeps with varying noise, encoded
to stereo AAC and six-channel APAC. Each encoder took the same 73,728
decoded PCM frames per channel for its layout. Every ALAC and FLAC
round trip matched all 24 bits. This preserves the input to the encoder.
It cannot reconstruct information already lost on the iPhone link.

| Transport | Stereo Mbps | Stereo encode CPU | 5.1 Mbps | 5.1 encode CPU |
|---|---:|---:|---:|---:|
| Packed PCM | 2.304 | No codec | 6.912 | No codec |
| FLAC 0 | 1.445 | ~1.7% | 3.809 | ~4.7% |
| FLAC 5 | 1.235 | ~3.7% | 3.037 | ~10.7% |
| ALAC 1 | 1.419 | ~3.6% | 3.980 | ~10.4% |
| ALAC 2 | 1.331 | ~4.7% | 3.892 | ~12.0% |

Numbers are payload only. CPU is the median process time across three
runs divided by signal duration, expressed as a fraction of one core.
The first test interleaved encode, decode and verification. The device CPU
clock showed coarse increments around 10 ms. Read the percentages as rough
estimates. The table uses the second run (`fc09d0ca556f` on the same builds),
which timed whole encode and decode phases separately and verified every
decoded sample independently. It completed over Wi-Fi, used 12,692 KiB
peak RSS and the matching cleanup returned the report path to HTTP 404.
FLAC 0 decoding measured 0.6% stereo and 1.3% for 5.1 on this CPU.
Browser decoding costs and end-to-end latency were not measured.

FFmpeg 7.1.3 used 1,024 frames per FLAC block (21.3 ms) and 4,096 per
ALAC block (85.3 ms). The latter needs four incoming blocks to fill an
encoder frame. These are block durations, not end-to-end latencies.
This build used the project ARM target with FFmpeg assembly disabled.
Different builds and programs can produce different costs and sizes.

Stereo AAC source decoding plus PCM packing cost about 1.7% of one core.
APAC decoding and packing cost roughly 7.3%. Encoding the stereo samples
again as AAC at a target 256 kbps took about 97% of one core in a single run
and would add another lossy generation. Forwarding an existing supported
AAC access unit is a different operation. The fixture's AAC and APAC
payloads were 246 and 311 kbps. Neither number measures a live iPhone.

For the measured Tesla, FLAC 0 is the fastest tested compressed lossless
option. The display successfully decoded the FLAC fixtures and rejected
ALAC. Keep the working PCM path until a live compressed path is measured.
The existing real-time Web Audio destination exposed two channels.

## Reproduce

Prerequisites include the verified FFmpeg 7.1.3 archive from the AirPlay
build, the pinned MHI2 objects from the native audio build, Zig, FFmpeg
and macOS afconvert with APAC available. Generated files belong in ignored
build directories. The following commands do not upload anything.

```sh
src=tools/native/carplay_audio/bench
sh "$src/codecs.sh"
python3 -I "$src/fixture.py"
sh "$src/build.sh"
python3 -I "$src/package.py"
```

The archive is paired with a cleanup archive. For a hardware run use
the adapter updater only on the pinned Home and native pair. Wait for
`complete` in the corresponding audio-bench report. Save the report, run
`python3 -I tools/native/carplay_audio/bench/report.py <report>`, then apply
the matching cleanup and check the report is gone. The box may return a
19-byte missing-page body with HTTP status 200.

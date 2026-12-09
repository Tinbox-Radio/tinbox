#!/usr/bin/env bash
# Remakes the audio fixtures with ffmpeg. The tests only read the committed files; run this
# only to add a format, and expect the hashes and levels in the tests to change with it.
#
# The source is 2 s of 44.1 kHz stereo: 0.2 s silence, then 1.6 s of 440 Hz (left) and
# 660 Hz (right) at -6 dBFS that fades out over its last 0.8 s, then 0.2 s silence.
set -euo pipefail
cd "$(dirname "$0")"

ff() { ffmpeg -hide_banner -loglevel error -y -bitexact "$@"; }

ff -f lavfi -i "sine=frequency=440:sample_rate=44100:duration=1.6" \
   -f lavfi -i "sine=frequency=660:sample_rate=44100:duration=1.6" \
   -filter_complex "[0][1]amerge=inputs=2,volume=12.06dB,afade=t=out:st=0.8:d=0.8,adelay=200|200,apad=pad_dur=0.2" \
   -ac 2 -c:a flac -sample_fmt s16 -map_metadata -1 tone.flac

ff -i tone.flac -c:a libmp3lame -b:a 96k -map_metadata -1 tone.mp3
# Two seconds without any signal, coded like tone.mp3: what a stream sounds like when the
# playout behind its encoder has stopped.
ff -f lavfi -i "anullsrc=r=44100:cl=stereo" -t 2 -c:a libmp3lame -b:a 96k -map_metadata -1 silence.mp3
ff -i tone.flac -c:a mp2 -b:a 128k -map_metadata -1 tone.mp2
ff -i tone.flac -c:a aac -b:a 96k -map_metadata -1 tone.m4a
ff -i tone.flac -c:a libvorbis -q:a 3 -map_metadata -1 tone.ogg
# AIFF is plain PCM and large, so this one is a quarter of a second of mono at 8 kHz.
ff -i tone.flac -ss 0.2 -t 0.25 -ac 1 -ar 8000 -c:a pcm_s16be -map_metadata -1 tone.aiff
# Windows Media Audio and (until its licence is taken) AAC: the box has no decoder for them,
# and the tests check that it says so.
ff -i tone.flac -c:a wmav2 -b:a 64k -map_metadata -1 tone.wma

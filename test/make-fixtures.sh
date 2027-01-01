#!/usr/bin/env bash
# Generate the e2e test clips (deterministic, via ffmpeg lavfi sources) into tmp/fixtures/, if missing.
set -euo pipefail
cd "$(dirname "$0")/.."
out=tmp/fixtures
mkdir -p "$out"
ff() { ffmpeg -hide_banner -loglevel error -y "$@"; }

# 6s landscape H.264 (MP4).
[ -f "$out/h264-landscape.mp4" ] || ff -f lavfi -i "testsrc2=s=1280x720:r=30:d=6" -c:v libx264 -pix_fmt yuv420p "$out/h264-landscape.mp4"

# 5s HEVC MOV, stored 1280x720 with a 90° display-rotation matrix (like a portrait phone video): displays 720x1280.
if [ ! -f "$out/hevc-portrait.mov" ]; then
  ff -f lavfi -i "testsrc2=s=1280x720:r=30:d=5" -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p -x265-params log-level=error "$out/hevc-raw.mp4"
  ff -display_rotation:v:0 90 -i "$out/hevc-raw.mp4" -c copy "$out/hevc-portrait.mov"
  rm "$out/hevc-raw.mp4"
fi

# 4s static gradient scene with temporal sensor-like noise and one moving object: the case where noise,
# not motion, dominates GIF size (every pixel changes every frame unless still pixels are held).
[ -f "$out/noisy-static.mp4" ] || ff -f lavfi -i "gradients=s=640x360:r=30:d=4:speed=0.00001:seed=1" -f lavfi -i "color=c=0xd03030:s=60x60:r=30:d=4" \
  -filter_complex "[0][1]overlay=x='40+t*120':y=150,noise=alls=5:allf=t" -c:v libx264 -crf 12 -pix_fmt yuv420p "$out/noisy-static.mp4"

# 4s H.264 + stereo AAC (48kHz; 440Hz left, 660Hz right), like a phone video: for audio extraction.
[ -f "$out/h264-aac.mp4" ] || ff -f lavfi -i "testsrc2=s=640x360:r=30:d=4" -f lavfi -i "sine=f=440:r=48000:d=4" -f lavfi -i "sine=f=660:r=48000:d=4" \
  -filter_complex "[1][2]amerge=inputs=2[a]" -map 0:v -map "[a]" -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k "$out/h264-aac.mp4"

# 3s H.264 + mono AAC (44.1kHz, 1kHz): a second audio source, with a different layout, for batches.
[ -f "$out/mono-aac.mp4" ] || ff -f lavfi -i "testsrc2=s=320x240:r=30:d=3" -f lavfi -i "sine=f=1000:r=44100:d=3" \
  -map 0:v -map 1:a -c:v libx264 -pix_fmt yuv420p -c:a aac -ac 1 -b:a 96k "$out/mono-aac.mp4"

# 3s MPEG-4 Part 2 (MP4): demuxes fine, but Chrome can neither play nor decode it.
[ -f "$out/mpeg4.mp4" ] || ff -f lavfi -i "testsrc2=s=320x240:r=30:d=3" -c:v mpeg4 -q:v 5 "$out/mpeg4.mp4"

# 2s of four solid quadrants (red, lime / blue, white), for checking crops pixel by pixel; and the same stored with a 90°
# display rotation.
if [ ! -f "$out/quads.mp4" ]; then
  ff -f lavfi -i "color=red:s=640x360:r=30:d=2" -f lavfi -i "color=lime:s=640x360:r=30:d=2" -f lavfi -i "color=blue:s=640x360:r=30:d=2" -f lavfi -i "color=white:s=640x360:r=30:d=2" \
    -filter_complex "[0][1]hstack[t];[2][3]hstack[b];[t][b]vstack" -c:v libx264 -crf 10 -pix_fmt yuv420p "$out/quads.mp4"
fi
[ -f "$out/quads-rotated.mov" ] || ff -display_rotation:v:0 90 -i "$out/quads.mp4" -c copy "$out/quads-rotated.mov"

# Audio files, no video: 5s stereo AAC in M4A (48kHz; 330Hz left, 550Hz right), and 3s mono MP3 (44.1kHz, 880Hz).
[ -f "$out/tones.m4a" ] || ff -f lavfi -i "sine=f=330:r=48000:d=5" -f lavfi -i "sine=f=550:r=48000:d=5" \
  -filter_complex "[0][1]amerge=inputs=2[a]" -map "[a]" -c:a aac -b:a 128k "$out/tones.m4a"
[ -f "$out/tone.mp3" ] || ff -f lavfi -i "sine=f=880:r=44100:d=3" -c:a libmp3lame -b:a 128k -ac 1 "$out/tone.mp3"

# 24s mono AAC: 440Hz for 10s, then 2kHz. Long enough that the spectrogram sketches it before the full pass; the switch
# isn't midway between two sketch columns, so the sketch misplaces it; at −26 dBFS, under the spectrogram's −20 dB ceiling,
# so only the tone's own band is brightest.
[ -f "$out/steps.m4a" ] || ff -f lavfi -i "aevalsrc='0.05*sin(2*PI*if(lt(t,10),440,2000)*t)':s=48000:d=24" \
  -c:a aac -b:a 96k "$out/steps.m4a"

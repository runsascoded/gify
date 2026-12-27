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

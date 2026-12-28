#!/usr/bin/env bash
# Rasterize the app icons from `public/icon.svg` and `public/icon-maskable.svg` (needs `rsvg-convert`).
set -euo pipefail
cd "$(dirname "$0")/../public"
rsvg-convert -w 192 -h 192 icon.svg -o icon-192.png
rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png
rsvg-convert -w 512 -h 512 icon-maskable.svg -o icon-maskable-512.png
rsvg-convert -w 180 -h 180 icon-maskable.svg -o apple-touch-icon.png

#!/usr/bin/env bash
set -euo pipefail
lab=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
out="$lab/.work/media"
mkdir -p "$out"
cd "$out"
for name in low high; do
  if [[ "$name" == low ]]; then size=320x180; rate=260k; else size=640x360; rate=650k; fi
  ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i "testsrc2=size=$size:rate=25" -f lavfi -i 'sine=frequency=440:sample_rate=48000' \
    -t 12 -c:v libx264 -profile:v baseline -level:v 3.0 -pix_fmt yuv420p -b:v "$rate" \
    -threads 1 -g 50 -keyint_min 50 -sc_threshold 0 -c:a aac -b:a 96k -ac 2 \
    -f hls -hls_time 2 -hls_list_size 0 -hls_playlist_type vod \
    -hls_segment_filename "$name-%02d.ts" "$name.m3u8"
done
cat > master.m3u8 <<'PLAYLIST'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=540000,RESOLUTION=320x180,FRAME-RATE=25.000,CODECS="avc1.42C01E,mp4a.40.2"
low.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1150000,RESOLUTION=640x360,FRAME-RATE=25.000,CODECS="avc1.42C01E,mp4a.40.2"
high.m3u8
PLAYLIST
for name in low high; do
  ffprobe -v error -show_entries stream=codec_name,profile,level,width,height,sample_rate,channels \
    -show_entries format=duration -of json "$name.m3u8" > "$name.ffprobe.json"
  ffmpeg -nostdin -hide_banner -loglevel error -xerror -i "$name.m3u8" -f null -
done
cp "$lab/media.html" "$out/index.html"
cp "$lab/.work/source/app/video-stats.js" "$out/video-stats.js"

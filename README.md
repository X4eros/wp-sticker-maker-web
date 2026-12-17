# GIF & Video to WhatsApp Sticker

A lightweight, 100% client-side static web app that converts GIFs and videos into **512×512 animated WebP** WhatsApp stickers under **500 KB** — without FFmpeg.

## Features
- **GIF & Video Support**: Accepts `.gif`, `.mp4`, `.webm`, `.mov`, and other browser-supported video formats.
- **Unified Timeline & Live Preview**:
  - Both GIFs and videos use the same interactive timeline bar with frame thumbnails, draggable start/end/window handles, playhead indicator, and ▶/⏸ loop preview.
  - Videos additionally expose a frame rate selector (`12`, `15`, `24`, `30 FPS`).
- **Fit & Crop Modes**: `Contain` (transparent padding), `Cover`, `Crop to selection` (interactive draggable/resizable square cropper), and `Stretch`.
- **Auto & Manual Optimization**:
  - **Auto (< 500 KB)**: Binary-searches WebP quality and steps down frame sampling if needed to stay under WhatsApp's 500 KB limit.
  - **Manual**: Fine-tune quality (`10%–100%`), playback speed (`0.5×–2.0×`), and frame sampling (`1×`, `½ FPS`, `⅓ FPS`).
- **Cancelable Jobs & Progress**: Cancel or restart conversions mid-flight with live clockwise border progress.
- **Works Offline**: Installable PWA with service worker caching (`sw.js` + `manifest.json`).

## Architecture
- `index.html` / `style.css` / `app.js` — UI, cropper, timeline, and cancelable job orchestration.
- `gif-decoder.js` — Native WebCodecs `ImageDecoder` with a pure-JS GIF87a/89a LZW fallback.
- `video-decoder.js` — Fast sequential `requestVideoFrameCallback` capture (with `seeked` fallback) and timeline thumbnail generation.
- `encoder.js` — Parallel `OffscreenCanvas` WebP batch encoding and Auto/Manual optimization.
- `webp-muxer.js` — Pure-JS RIFF/WebP animated muxer (`VP8X`, `ANIM`, `ANMF`).
- `sw.js` / `manifest.json` — Offline PWA caching.

# GIF, Video & Image to WhatsApp Sticker

A lightweight, 100% client-side static web app that converts GIFs, videos, and static images into **512×512 WebP** WhatsApp stickers under **500 KB** (or **100 KB** for static stickers) — without FFmpeg.

## Features
- **GIF, Video & Image Support**: Accepts `.gif`, `.mp4`, `.webm`, `.mov`, `.png`, `.jpg`, `.webp`, and other browser-supported formats via drag-and-drop anywhere on the page, clipboard paste (`Ctrl+V` / `Cmd+V`), or file picker.
- **Unified Timeline & Live Preview**:
  - GIFs and videos share an interactive timeline bar with frame thumbnails, draggable start/end/window handles, playhead indicator, and ▶/⏸ loop preview (`Space` to play/pause, `Enter` to convert).
  - Videos additionally expose a frame rate selector (`12`, `15`, `24`, `30 FPS`).
- **Fit, Crop & Overlay**:
  - `Contain` (transparent padding), `Cover`, `Crop to selection` (interactive draggable/resizable square cropper), and `Stretch`.
  - Optional bottom caption text and white sticker border overlay.
- **Auto & Manual Optimization**:
  - **Auto**: Deduplicates identical consecutive frames, caches pre-drawn canvases, and binary-searches WebP quality (plus frame sampling fallback) to stay under WhatsApp's limit (`500 KB` animated, `100 KB` static).
  - **Manual**: Fine-tune quality (`10%–100%`), playback speed (`0.5×–2.0×`), and frame sampling (`1×`, `½ FPS`, `⅓ FPS`).
  - Warns if output exceeds WhatsApp's size or 10-second duration limits.
- **Cancelable Jobs & Progress**: Cancel or restart conversions mid-flight with live clockwise border progress.
- **Works Offline**: Installable PWA with icon (`icon.svg`) and service worker caching (`sw.js` + `manifest.json`).

## Architecture
- `index.html` / `style.css` / `app.js` — UI, cropper, timeline, paste/drop handlers, shortcuts, and cancelable job orchestration.
- `gif-decoder.js` — Native WebCodecs `ImageDecoder` with a pure-JS GIF87a/89a LZW fallback.
- `video-decoder.js` — Fast sequential `requestVideoFrameCallback` capture (with `seeked` fallback) and timeline thumbnail generation.
- `encoder.js` — Frame deduplication, reusable canvas preparation, overlay rendering, parallel `OffscreenCanvas` WebP batch encoding, and Auto/Manual optimization.
- `webp-muxer.js` — Pure-JS RIFF/WebP animated muxer (`VP8X`, `ANIM`, `ANMF`).
- `sw.js` / `manifest.json` / `icon.svg` — Offline PWA caching and app icon.

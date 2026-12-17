window.StickerMaker = window.StickerMaker || {};
const STICKER_SIZE = 512;
const MAX_BYTES = 495 * 1024;

window.StickerMaker.convertFramesToWebP = async function convertFramesToWebP(frames, options) {
  const { muxAnimatedWebP } = window.StickerMaker;
  const { fitMode, cropRect, optMode, manual, isCancelled, onStatus, onProgress } = options;

  if (optMode === 'manual') {
    const sampled = sampleFrames(frames, manual.step, manual.speed);
    onStatus(
      `Encoding (${sampled.length} frames, ${Math.round(manual.quality * 100)}% quality, ${manual.speed}× speed)`
    );
    const encodedFrames = await encodeFrames(
      sampled,
      fitMode,
      cropRect,
      manual.quality,
      isCancelled,
      onProgress
    );
    if (!encodedFrames || isCancelled()) return null;
    const blob = muxAnimatedWebP(encodedFrames, STICKER_SIZE, STICKER_SIZE);
    return { blob, frameCount: sampled.length, quality: manual.quality };
  }

  const strategies = [
    { step: 1, qualities: [0.25, 0.4, 0.55, 0.7, 0.85] },
    { step: 2, qualities: [0.3, 0.45, 0.65] },
    { step: 3, qualities: [0.2, 0.3, 0.5] },
  ];

  let bestResult = null;

  for (const strategy of strategies) {
    const sampled = sampleFrames(frames, strategy.step, 1);
    const qs = strategy.qualities;
    let low = 0;
    let high = qs.length - 1;
    let foundUnderLimit = null;

    while (low <= high) {
      if (isCancelled()) return null;
      const mid = (low + high) >> 1;
      const quality = qs[mid];
      onStatus(`Optimizing (${sampled.length} frames, ${Math.round(quality * 100)}% quality)`);
      const encodedFrames = await encodeFrames(
        sampled,
        fitMode,
        cropRect,
        quality,
        isCancelled,
        onProgress
      );
      if (!encodedFrames || isCancelled()) return null;
      const blob = muxAnimatedWebP(encodedFrames, STICKER_SIZE, STICKER_SIZE);

      bestResult = { blob, frameCount: sampled.length, quality };

      if (blob.size <= MAX_BYTES) {
        foundUnderLimit = bestResult;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (foundUnderLimit) return foundUnderLimit;
  }

  return isCancelled() ? null : bestResult;
}

function sampleFrames(frames, step, speed = 1) {
  if (step === 1 && speed === 1) return frames;
  const out = [];
  for (let i = 0; i < frames.length; i += step) {
    let durationMs = 0;
    for (let j = i; j < Math.min(i + step, frames.length); j++) {
      durationMs += frames[j].durationMs;
    }
    out.push({
      image: frames[i].image,
      durationMs: Math.max(20, Math.round(durationMs / speed)),
    });
  }
  return out;
}

async function encodeFrames(frames, fitMode, cropRect, quality, isCancelled, onProgress) {
  const BATCH_SIZE = 4;
  const useOffscreen = typeof OffscreenCanvas !== 'undefined';
  const encoded = new Array(frames.length);

  for (let i = 0; i < frames.length; i += BATCH_SIZE) {
    if (isCancelled()) return null;
    const batch = frames.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (frame) => {
        const c = useOffscreen
          ? new OffscreenCanvas(STICKER_SIZE, STICKER_SIZE)
          : Object.assign(document.createElement('canvas'), {
              width: STICKER_SIZE,
              height: STICKER_SIZE,
            });
        const cCtx = c.getContext('2d');
        cCtx.imageSmoothingEnabled = true;
        cCtx.imageSmoothingQuality = 'high';
        drawFitted(cCtx, frame.image, fitMode, cropRect);
        const blob = useOffscreen
          ? await c.convertToBlob({ type: 'image/webp', quality })
          : await new Promise((resolve) => c.toBlob(resolve, 'image/webp', quality));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { webpBytes: bytes, durationMs: frame.durationMs };
      })
    );
    if (isCancelled()) return null;
    for (let j = 0; j < results.length; j++) {
      encoded[i + j] = results[j];
    }
    if (onProgress) {
      onProgress(Math.min(100, ((i + results.length) / frames.length) * 100));
    }
  }
  return encoded;
}

function drawFitted(ctx, img, mode, cropRect) {
  const iw = img.width || img.displayWidth;
  const ih = img.height || img.displayHeight;

  if (mode === 'crop') {
    ctx.drawImage(
      img,
      cropRect.x,
      cropRect.y,
      cropRect.size,
      cropRect.size,
      0,
      0,
      STICKER_SIZE,
      STICKER_SIZE
    );
    return;
  }

  if (mode === 'stretch') {
    ctx.drawImage(img, 0, 0, STICKER_SIZE, STICKER_SIZE);
    return;
  }

  const scale =
    mode === 'cover'
      ? Math.max(STICKER_SIZE / iw, STICKER_SIZE / ih)
      : Math.min(STICKER_SIZE / iw, STICKER_SIZE / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (STICKER_SIZE - dw) / 2;
  const dy = (STICKER_SIZE - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

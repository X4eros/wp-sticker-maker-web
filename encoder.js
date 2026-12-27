window.StickerMaker = window.StickerMaker || {};
const STICKER_SIZE = 512;
const MAX_ANIMATED_BYTES = 495 * 1024;
const MAX_STATIC_BYTES = 98 * 1024;

window.StickerMaker.convertFramesToWebP = async function convertFramesToWebP(frames, options) {
  const { muxAnimatedWebP } = window.StickerMaker;
  const { fitMode, cropRect, optMode, manual, overlay, isCancelled, onStatus, onProgress } = options;

  const dedupedFrames = deduplicateFrames(frames);
  const maxBytes = dedupedFrames.length === 1 ? MAX_STATIC_BYTES : MAX_ANIMATED_BYTES;
  const totalDurationMs = dedupedFrames.reduce((sum, f) => sum + f.durationMs, 0);

  if (optMode === 'manual') {
    const sampled = sampleFrames(dedupedFrames, manual.step, manual.speed);
    const outDurationMs = sampled.reduce((sum, f) => sum + f.durationMs, 0);
    onStatus(
      `Encoding (${sampled.length} frame${sampled.length === 1 ? '' : 's'}, ${Math.round(manual.quality * 100)}% quality, ${manual.speed}× speed)`
    );
    const prepared = prepareCanvases(sampled, fitMode, cropRect, overlay);
    const encodedFrames = await encodePreparedCanvases(
      prepared,
      sampled,
      manual.quality,
      isCancelled,
      onProgress
    );
    if (!encodedFrames || isCancelled()) return null;
    const blob = muxAnimatedWebP(encodedFrames, STICKER_SIZE, STICKER_SIZE);
    return {
      blob,
      frameCount: sampled.length,
      quality: manual.quality,
      durationMs: outDurationMs,
      isStatic: sampled.length === 1,
    };
  }

  const strategies = dedupedFrames.length === 1
    ? [{ step: 1, qualities: [0.3, 0.5, 0.7, 0.85, 0.95] }]
    : [
        { step: 1, qualities: [0.25, 0.4, 0.55, 0.7, 0.85] },
        { step: 2, qualities: [0.3, 0.45, 0.65] },
        { step: 3, qualities: [0.2, 0.3, 0.5] },
      ];

  let bestResult = null;

  for (const strategy of strategies) {
    const sampled = sampleFrames(dedupedFrames, strategy.step, 1);
    const prepared = prepareCanvases(sampled, fitMode, cropRect, overlay);
    const qs = strategy.qualities;
    let low = 0;
    let high = qs.length - 1;
    let foundUnderLimit = null;

    while (low <= high) {
      if (isCancelled()) return null;
      const mid = (low + high) >> 1;
      const quality = qs[mid];
      onStatus(`Optimizing (${sampled.length} frame${sampled.length === 1 ? '' : 's'}, ${Math.round(quality * 100)}% quality)`);
      const encodedFrames = await encodePreparedCanvases(
        prepared,
        sampled,
        quality,
        isCancelled,
        onProgress
      );
      if (!encodedFrames || isCancelled()) return null;
      const blob = muxAnimatedWebP(encodedFrames, STICKER_SIZE, STICKER_SIZE);

      bestResult = {
        blob,
        frameCount: sampled.length,
        quality,
        durationMs: totalDurationMs,
        isStatic: sampled.length === 1,
      };

      if (blob.size <= maxBytes) {
        foundUnderLimit = bestResult;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (foundUnderLimit) return foundUnderLimit;
  }

  return isCancelled() ? null : bestResult;
};

function deduplicateFrames(frames) {
  if (frames.length <= 1) return frames;

  const sigSize = 16;
  const sigCanvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(sigSize, sigSize)
      : Object.assign(document.createElement('canvas'), { width: sigSize, height: sigSize });
  const sigCtx = sigCanvas.getContext('2d', { willReadFrequently: true });

  const out = [];
  let prevSig = null;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    sigCtx.clearRect(0, 0, sigSize, sigSize);
    sigCtx.drawImage(f.image, 0, 0, sigSize, sigSize);
    const data = sigCtx.getImageData(0, 0, sigSize, sigSize).data;

    let same = false;
    if (prevSig) {
      same = true;
      for (let p = 0; p < data.length; p += 4) {
        if (
          Math.abs(data[p] - prevSig[p]) > 2 ||
          Math.abs(data[p + 1] - prevSig[p + 1]) > 2 ||
          Math.abs(data[p + 2] - prevSig[p + 2]) > 2 ||
          Math.abs(data[p + 3] - prevSig[p + 3]) > 2
        ) {
          same = false;
          break;
        }
      }
    }

    if (same && out.length > 0) {
      out[out.length - 1].durationMs += f.durationMs;
    } else {
      out.push({ image: f.image, durationMs: f.durationMs });
      prevSig = new Uint8ClampedArray(data);
    }
  }

  return out;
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

function prepareCanvases(frames, fitMode, cropRect, overlay) {
  const useOffscreen = typeof OffscreenCanvas !== 'undefined';
  return frames.map((frame) => {
    const c = useOffscreen
      ? new OffscreenCanvas(STICKER_SIZE, STICKER_SIZE)
      : Object.assign(document.createElement('canvas'), {
          width: STICKER_SIZE,
          height: STICKER_SIZE,
        });
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawFitted(ctx, frame.image, fitMode, cropRect);
    if (overlay) {
      drawOverlay(ctx, overlay);
    }
    return c;
  });
}

function drawOverlay(ctx, overlay) {
  if (overlay.border) {
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, STICKER_SIZE - 14, STICKER_SIZE - 14);
    ctx.restore();
  }

  const text = (overlay.text || '').trim();
  if (!text) return;

  ctx.save();
  const fontSize = Math.max(28, Math.min(54, Math.floor(460 / Math.max(8, text.length * 0.55))));
  ctx.font = `900 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = Math.max(6, Math.round(fontSize * 0.2));
  ctx.fillStyle = '#ffffff';

  const maxWidth = STICKER_SIZE - 36;
  const x = STICKER_SIZE / 2;
  const y = STICKER_SIZE - 20;
  ctx.strokeText(text, x, y, maxWidth);
  ctx.fillText(text, x, y, maxWidth);
  ctx.restore();
}

async function encodePreparedCanvases(canvases, frames, quality, isCancelled, onProgress) {
  const BATCH_SIZE = 4;
  const useOffscreen = typeof OffscreenCanvas !== 'undefined';
  const encoded = new Array(canvases.length);

  for (let i = 0; i < canvases.length; i += BATCH_SIZE) {
    if (isCancelled()) return null;
    const batch = canvases.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (c, idx) => {
        const blob = useOffscreen
          ? await c.convertToBlob({ type: 'image/webp', quality })
          : await new Promise((resolve) => c.toBlob(resolve, 'image/webp', quality));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { webpBytes: bytes, durationMs: frames[i + idx].durationMs };
      })
    );
    if (isCancelled()) return null;
    for (let j = 0; j < results.length; j++) {
      encoded[i + j] = results[j];
    }
    if (onProgress) {
      onProgress(Math.min(100, ((i + results.length) / canvases.length) * 100));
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

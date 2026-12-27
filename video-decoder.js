window.StickerMaker = window.StickerMaker || {};
window.StickerMaker.readVideoMetadata = async function readVideoMetadata(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error('Unsupported or corrupt video format.'));
    });
    const width = video.videoWidth;
    const height = video.videoHeight;
    const duration = video.duration || 0;
    if (!width || !height || !duration) {
      throw new Error('Could not read video dimensions or duration.');
    }
    video.currentTime = 0;
    await new Promise((resolve) => {
      video.onseeked = resolve;
    });
    const firstFrame = await createImageBitmap(video);
    return { width, height, duration, firstFrame };
  } finally {
    URL.revokeObjectURL(url);
  }
}

window.StickerMaker.decodeVideo = async function decodeVideo(
  file,
  startSec,
  durSec,
  fps,
  isCancelled,
  onProgress
) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error('Unsupported or corrupt video format.'));
    });
    if (isCancelled()) return null;

    const width = video.videoWidth;
    const height = video.videoHeight;
    const endSec = Math.min(video.duration, startSec + durSec);
    const frameInterval = 1 / fps;
    const durationMs = Math.round(frameInterval * 1000);
    const frames = [];

    if ('requestVideoFrameCallback' in video) {
      video.currentTime = startSec;
      await new Promise((resolve) => {
        video.onseeked = resolve;
      });
      if (isCancelled()) return null;

      // Keep effective frame rate <= ~45 FPS so 60Hz displays don't drop frames
      const targetRate = fps <= 15 ? 3.0 : fps <= 24 ? 2.0 : 1.5;
      try {
        video.playbackRate = targetRate;
      } catch (_) {
        video.playbackRate = 1.0;
      }

      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video.onended = null;
          video.onerror = null;
          video.pause();
          resolve();
        };

        video.onended = finish;
        video.onerror = () => {
          if (!settled) {
            settled = true;
            reject(new Error('Video playback error during frame extraction.'));
          }
        };

        let nextCaptureTime = startSec;
        let lastCapturedTime = startSec;
        const onFrame = async (_now, metadata) => {
          if (settled) return;
          if (isCancelled()) {
            finish();
            return;
          }
          const mediaTime = metadata.mediaTime;
          if (mediaTime >= endSec || video.ended) {
            finish();
            return;
          }
          if (mediaTime + 0.005 >= nextCaptureTime) {
            try {
              const bitmap = await createImageBitmap(video);
              const actualMs = frames.length === 0
                ? durationMs
                : Math.max(20, Math.round((mediaTime - lastCapturedTime) * 1000));
              frames.push({ image: bitmap, durationMs: actualMs });
              lastCapturedTime = mediaTime;
              while (nextCaptureTime <= mediaTime + 0.005) {
                nextCaptureTime += frameInterval;
              }
              if (onProgress && durSec > 0) {
                const pct = Math.min(100, Math.max(0, ((mediaTime - startSec) / (endSec - startSec)) * 100));
                onProgress(pct);
              }
            } catch (err) {
              if (!settled) {
                settled = true;
                video.pause();
                reject(err);
              }
              return;
            }
          }
          if (!settled && !isCancelled() && !video.ended && video.currentTime < endSec) {
            video.requestVideoFrameCallback(onFrame);
          } else {
            finish();
          }
        };

        video.requestVideoFrameCallback(onFrame);
        video.play().catch((err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
      });

      if (isCancelled()) return null;
      if (frames.length > 0) {
        return { width, height, frames };
      }
    }

    for (let t = startSec; t < endSec; t += frameInterval) {
      if (isCancelled()) return null;
      video.currentTime = t;
      await new Promise((resolve) => {
        video.onseeked = resolve;
      });
      if (isCancelled()) return null;
      const bitmap = await createImageBitmap(video);
      frames.push({ image: bitmap, durationMs });
      if (onProgress && endSec > startSec) {
        onProgress(Math.min(100, ((t - startSec + frameInterval) / (endSec - startSec)) * 100));
      }
    }

    return { width, height, frames };
  } finally {
    URL.revokeObjectURL(url);
  }
}

window.StickerMaker.populateTimelineThumbs = async function populateTimelineThumbs(canvas, url, duration, isActive) {
  const count = 8;
  const w = canvas.clientWidth || 440;
  const h = canvas.clientHeight || 44;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const thumbVid = document.createElement('video');
  thumbVid.muted = true;
  thumbVid.playsInline = true;
  thumbVid.preload = 'auto';
  thumbVid.src = url;

  try {
    await new Promise((resolve, reject) => {
      thumbVid.onloadedmetadata = resolve;
      thumbVid.onerror = reject;
    });
    const tileW = w / count;
    for (let i = 0; i < count; i++) {
      if (!isActive()) return;
      thumbVid.currentTime = (i + 0.5) * (duration / count);
      await new Promise((resolve) => {
        thumbVid.onseeked = resolve;
      });
      ctx.drawImage(thumbVid, i * tileW, 0, tileW, h);
    }
  } catch (_) {
    // Ignore thumbnail errors
  }
}

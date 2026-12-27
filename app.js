(() => {
const { decodeGif, readVideoMetadata, decodeVideo, populateTimelineThumbs, convertFramesToWebP } =
  window.StickerMaker;

const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const controls = document.getElementById('controls');
const fitModeSelect = document.getElementById('fit-mode');
const optModeSelect = document.getElementById('opt-mode');
const cropPanel = document.getElementById('crop-panel');
const cropCanvas = document.getElementById('crop-canvas');
const resetCropBtn = document.getElementById('reset-crop-btn');
const timelineMeta = document.getElementById('timeline-meta');
const videoPreview = document.getElementById('video-preview');
const gifPreview = document.getElementById('gif-preview');
const previewPlayBtn = document.getElementById('preview-play-btn');
const timelineTrack = document.getElementById('timeline-track');
const timelineThumbs = document.getElementById('timeline-thumbs');
const timelinePlayhead = document.getElementById('timeline-playhead');
const timelineSelection = document.getElementById('timeline-selection');
const handleStart = document.getElementById('handle-start');
const handleEnd = document.getElementById('handle-end');
const fpsGroup = document.getElementById('fps-group');
const vidFpsSelect = document.getElementById('vid-fps');
const manualPanel = document.getElementById('manual-panel');
const manualQuality = document.getElementById('manual-quality');
const qualityVal = document.getElementById('quality-val');
const manualSpeed = document.getElementById('manual-speed');
const speedVal = document.getElementById('speed-val');
const manualSkip = document.getElementById('manual-skip');
const overlayText = document.getElementById('overlay-text');
const overlayBorder = document.getElementById('overlay-border');
const timelinePanel = document.getElementById('timeline-panel');
const resultWarning = document.getElementById('result-warning');
const reconvertBtn = document.getElementById('reconvert-btn');
const statusBar = document.getElementById('status-bar');
const spinner = document.getElementById('spinner');
const statusText = document.getElementById('status-text');
const resultSection = document.getElementById('result');
const previewImg = document.getElementById('preview-img');
const statSize = document.getElementById('stat-size');
const statFrames = document.getElementById('stat-frames');
const statQuality = document.getElementById('stat-quality');
const downloadBtn = document.getElementById('download-btn');
const shareBtn = document.getElementById('share-btn');

let currentDecoded = null;
let currentVideoFile = null;
let currentPreviewImage = null;
let currentFileName = 'sticker';
let currentBlob = null;
let currentObjectUrl = null;
let currentJobId = 0;
let isRunning = false;
let settingsDirty = false;

let tlIsVideo = false;
let tlTotal = 0; // seconds for video, max frame index for GIF
let tlStart = 0;
let tlEnd = 5;
let vidPreviewUrl = null;
let timelineDrag = null;
let gifPlayTimer = null;
let gifPlayIdx = 0;

let cropRect = { x: 0, y: 0, size: 100 };
let dragState = null;

function setJobState(running, dirty = false) {
  isRunning = running;
  settingsDirty = running ? dirty : false;
  if (!running) {
    reconvertBtn.textContent = 'Convert';
    reconvertBtn.classList.remove('btn-danger');
    reconvertBtn.classList.add('btn-primary');
  } else if (dirty) {
    reconvertBtn.textContent = 'Cancel & Re-convert';
    reconvertBtn.classList.remove('btn-primary');
    reconvertBtn.classList.add('btn-danger');
  } else {
    reconvertBtn.textContent = 'Cancel';
    reconvertBtn.classList.remove('btn-primary');
    reconvertBtn.classList.add('btn-danger');
  }
}

function markSettingsChanged() {
  if (isRunning && !settingsDirty) {
    setJobState(true, true);
  }
}

// --- Event Listeners ---
dropZone.addEventListener('click', (e) => {
  if (e.target !== fileInput) fileInput.click();
});
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-over');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file) handleFile(file);
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (file) handleFile(file);
});

reconvertBtn.addEventListener('click', () => {
  if (isRunning && !settingsDirty) {
    currentJobId++;
    setJobState(false);
    hideStatus();
    return;
  }

  const jobId = ++currentJobId;
  setJobState(true, false);
  if (currentVideoFile) {
    runVideoJob(currentVideoFile, jobId);
  } else if (currentDecoded) {
    runEncodeJob(currentDecoded.frames, false, jobId);
  }
});

previewPlayBtn.addEventListener('click', () => {
  if (tlIsVideo) {
    if (videoPreview.paused) {
      if (videoPreview.currentTime < tlStart || videoPreview.currentTime >= tlEnd) {
        videoPreview.currentTime = tlStart;
      }
      videoPreview.play();
      previewPlayBtn.textContent = '⏸';
    } else {
      videoPreview.pause();
      previewPlayBtn.textContent = '▶';
    }
  } else if (currentDecoded) {
    if (gifPlayTimer) {
      stopGifPreview();
    } else {
      startGifPreview();
    }
  }
});

videoPreview.addEventListener('timeupdate', () => {
  if (!tlIsVideo) return;
  if (!videoPreview.paused && videoPreview.currentTime >= tlEnd) {
    videoPreview.currentTime = tlStart;
  }
  updatePlayhead(videoPreview.currentTime);
});

videoPreview.addEventListener('pause', () => {
  if (tlIsVideo) previewPlayBtn.textContent = '▶';
});

timelineTrack.addEventListener('pointerdown', (e) => {
  if (!tlTotal) return;
  let mode = 'move';
  if (e.target === handleStart) mode = 'start';
  else if (e.target === handleEnd) mode = 'end';
  else if (e.target !== timelineSelection) return;

  timelineDrag = { mode, startX: e.clientX, origStart: tlStart, origEnd: tlEnd };
  if (tlIsVideo) videoPreview.pause();
  else stopGifPreview();
  timelineTrack.setPointerCapture(e.pointerId);
});

timelineTrack.addEventListener('pointermove', (e) => {
  if (!timelineDrag || !tlTotal) return;
  const rect = timelineTrack.getBoundingClientRect();
  const dt = ((e.clientX - timelineDrag.startX) / rect.width) * tlTotal;
  const minSpan = tlIsVideo ? Math.min(0.5, tlTotal) : Math.min(1, tlTotal);
  const maxSpan = tlIsVideo ? Math.min(10, tlTotal) : tlTotal;

  let previewPos = tlStart;
  if (timelineDrag.mode === 'start') {
    tlStart = Math.max(0, Math.min(timelineDrag.origEnd - minSpan, timelineDrag.origStart + dt));
    if (timelineDrag.origEnd - tlStart > maxSpan) tlStart = timelineDrag.origEnd - maxSpan;
    previewPos = tlStart;
  } else if (timelineDrag.mode === 'end') {
    tlEnd = Math.min(tlTotal, Math.max(timelineDrag.origStart + minSpan, timelineDrag.origEnd + dt));
    if (tlEnd - timelineDrag.origStart > maxSpan) tlEnd = timelineDrag.origStart + maxSpan;
    previewPos = tlEnd;
  } else {
    const len = timelineDrag.origEnd - timelineDrag.origStart;
    const newStart = Math.max(0, Math.min(tlTotal - len, timelineDrag.origStart + dt));
    tlStart = newStart;
    tlEnd = newStart + len;
    previewPos = tlStart;
  }

  if (!tlIsVideo) {
    tlStart = Math.round(tlStart);
    tlEnd = Math.max(tlStart, Math.round(tlEnd));
    previewPos = Math.round(previewPos);
  }

  seekPreview(previewPos);
  renderTimeline();
  updatePlayhead(previewPos);
  markSettingsChanged();
});

timelineTrack.addEventListener('pointerup', () => {
  timelineDrag = null;
});

vidFpsSelect.addEventListener('change', markSettingsChanged);

fitModeSelect.addEventListener('change', () => {
  cropPanel.classList.toggle('hidden', fitModeSelect.value !== 'crop');
  if (fitModeSelect.value === 'crop' && currentPreviewImage) drawCropper();
  markSettingsChanged();
});

optModeSelect.addEventListener('change', () => {
  manualPanel.classList.toggle('hidden', optModeSelect.value !== 'manual');
  markSettingsChanged();
});

manualQuality.addEventListener('input', () => {
  qualityVal.textContent = `${manualQuality.value}%`;
  markSettingsChanged();
});

manualSpeed.addEventListener('input', () => {
  speedVal.textContent = `${Number(manualSpeed.value).toFixed(2).replace(/\.00$/, '.0')}×`;
  markSettingsChanged();
});

manualSkip.addEventListener('change', markSettingsChanged);
overlayText.addEventListener('input', markSettingsChanged);
overlayBorder.addEventListener('change', markSettingsChanged);

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('drag-over');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) document.body.classList.remove('drag-over');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('drag-over');
  if (e.target.closest && e.target.closest('#drop-zone')) return;
  const file = e.dataTransfer && e.dataTransfer.files[0];
  if (file) handleFile(file);
});

window.addEventListener('paste', (e) => {
  const cd = e.clipboardData;
  if (!cd) return;
  const items = cd.items || [];
  let file = null;
  for (const item of items) {
    if (item.kind === 'file' && (item.type.startsWith('image/') || item.type.startsWith('video/'))) {
      file = item.getAsFile();
      if (file) break;
    }
  }
  if (!file && cd.files && cd.files.length > 0) {
    file = cd.files[0];
  }
  if (file) {
    e.preventDefault();
    handleFile(file);
  }
});

window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
  if (e.code === 'Space' && !controls.classList.contains('hidden') && !timelinePanel.classList.contains('hidden')) {
    e.preventDefault();
    previewPlayBtn.click();
  } else if (e.code === 'Enter' && !controls.classList.contains('hidden')) {
    e.preventDefault();
    reconvertBtn.click();
  }
});

window.addEventListener('beforeunload', () => {
  cleanupBitmaps();
  if (vidPreviewUrl) URL.revokeObjectURL(vidPreviewUrl);
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
});

resetCropBtn.addEventListener('click', () => {
  if (!currentPreviewImage) return;
  const w = currentPreviewImage.width || currentPreviewImage.displayWidth;
  const h = currentPreviewImage.height || currentPreviewImage.displayHeight;
  initCropRect(w, h);
  drawCropper();
  markSettingsChanged();
});

cropCanvas.addEventListener('pointerdown', (e) => {
  if (!currentPreviewImage) return;
  const pt = getCanvasPoint(e);
  const handleSize = Math.max(18, cropRect.size * 0.15);
  const inHandle =
    pt.x >= cropRect.x + cropRect.size - handleSize &&
    pt.x <= cropRect.x + cropRect.size + handleSize &&
    pt.y >= cropRect.y + cropRect.size - handleSize &&
    pt.y <= cropRect.y + cropRect.size + handleSize;

  const inBox =
    pt.x >= cropRect.x &&
    pt.x <= cropRect.x + cropRect.size &&
    pt.y >= cropRect.y &&
    pt.y <= cropRect.y + cropRect.size;

  if (inHandle) {
    dragState = { mode: 'resize', startX: pt.x, startY: pt.y, orig: { ...cropRect } };
  } else if (inBox) {
    dragState = { mode: 'move', startX: pt.x, startY: pt.y, orig: { ...cropRect } };
  } else {
    return;
  }
  cropCanvas.setPointerCapture(e.pointerId);
});

cropCanvas.addEventListener('pointermove', (e) => {
  if (!dragState || !currentPreviewImage) return;
  const pt = getCanvasPoint(e);
  const dx = pt.x - dragState.startX;
  const dy = pt.y - dragState.startY;
  const maxW = currentPreviewImage.width || currentPreviewImage.displayWidth;
  const maxH = currentPreviewImage.height || currentPreviewImage.displayHeight;

  if (dragState.mode === 'move') {
    cropRect.x = Math.max(0, Math.min(maxW - cropRect.size, dragState.orig.x + dx));
    cropRect.y = Math.max(0, Math.min(maxH - cropRect.size, dragState.orig.y + dy));
  } else {
    const delta = Math.max(dx, dy);
    const maxSize = Math.min(maxW - dragState.orig.x, maxH - dragState.orig.y);
    cropRect.size = Math.max(32, Math.min(maxSize, dragState.orig.size + delta));
  }
  drawCropper();
});

cropCanvas.addEventListener('pointerup', () => {
  dragState = null;
});

shareBtn.addEventListener('click', async () => {
  if (!currentBlob) return;
  const file = new File([currentBlob], `${currentFileName}.webp`, { type: 'image/webp' });
  try {
    await navigator.share({ files: [file], title: 'WhatsApp Sticker' });
  } catch (_) {}
});

// --- Core Logic ---
async function handleFile(file) {
  const name = file.name.toLowerCase();
  const isGif = file.type.includes('gif') || name.endsWith('.gif');
  const isImage =
    !isGif &&
    (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|avif)$/.test(name));
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|avi|mkv|ogv)$/.test(name);

  if (!isGif && !isImage && !isVideo) {
    showError('Please select a valid GIF, video, or image file.');
    return;
  }

  currentJobId++;
  setJobState(false);
  stopGifPreview();
  cleanupBitmaps();
  if (vidPreviewUrl) {
    URL.revokeObjectURL(vidPreviewUrl);
    vidPreviewUrl = null;
    videoPreview.removeAttribute('src');
    videoPreview.load();
  }
  currentFileName = file.name.replace(/\.[^.]+$/, '') || 'sticker';
  currentDecoded = null;
  currentVideoFile = null;
  currentPreviewImage = null;
  resultSection.classList.add('hidden');
  controls.classList.add('hidden');

  try {
    if (isVideo) {
      timelinePanel.classList.remove('hidden');
      showStatus('Reading video');
      const meta = await readVideoMetadata(file);
      currentVideoFile = file;
      currentPreviewImage = meta.firstFrame;
      initVideoTimeline(meta.duration, file);
      initCropRect(meta.width, meta.height);
      if (fitModeSelect.value === 'crop') drawCropper();
      controls.classList.remove('hidden');
      hideStatus();
    } else if (isImage) {
      timelinePanel.classList.add('hidden');
      showStatus('Loading image');
      const bitmap = await createImageBitmap(file);
      currentDecoded = {
        width: bitmap.width,
        height: bitmap.height,
        frames: [{ image: bitmap, durationMs: 100 }],
      };
      currentPreviewImage = bitmap;
      tlIsVideo = false;
      tlStart = 0;
      tlEnd = 0;
      initCropRect(bitmap.width, bitmap.height);
      if (fitModeSelect.value === 'crop') drawCropper();
      controls.classList.remove('hidden');
      hideStatus();
    } else {
      timelinePanel.classList.remove('hidden');
      showStatus('Decoding GIF');
      const buffer = await file.arrayBuffer();
      const decoded = await decodeGif(buffer);
      if (!decoded.frames.length) throw new Error('No frames found.');
      currentDecoded = decoded;
      currentPreviewImage = decoded.frames[0].image;
      initGifTimeline(decoded);
      initCropRect(decoded.width, decoded.height);
      if (fitModeSelect.value === 'crop') drawCropper();
      controls.classList.remove('hidden');
      hideStatus();
    }
  } catch (err) {
    showError(err.message || 'Failed to load file.');
  }
}

function cleanupBitmaps() {
  if (currentPreviewImage && typeof currentPreviewImage.close === 'function') {
    currentPreviewImage.close();
  }
  if (currentDecoded && currentDecoded.frames) {
    for (const f of currentDecoded.frames) {
      if (f.image && typeof f.image.close === 'function') f.image.close();
    }
  }
}

function initVideoTimeline(duration, file) {
  tlIsVideo = true;
  tlTotal = duration;
  tlStart = 0;
  tlEnd = Math.min(5, duration);

  videoPreview.classList.remove('hidden');
  gifPreview.classList.add('hidden');
  fpsGroup.classList.remove('hidden');
  previewPlayBtn.classList.remove('hidden');

  if (vidPreviewUrl) URL.revokeObjectURL(vidPreviewUrl);
  vidPreviewUrl = URL.createObjectURL(file);
  videoPreview.src = vidPreviewUrl;
  videoPreview.currentTime = 0;
  previewPlayBtn.textContent = '▶';
  renderTimeline();
  updatePlayhead(0);
  const activeUrl = vidPreviewUrl;
  populateTimelineThumbs(timelineThumbs, activeUrl, duration, () => vidPreviewUrl === activeUrl);
}

function initGifTimeline(decoded) {
  tlIsVideo = false;
  tlTotal = Math.max(1, decoded.frames.length - 1);
  tlStart = 0;
  tlEnd = tlTotal;

  videoPreview.classList.add('hidden');
  gifPreview.classList.remove('hidden');
  fpsGroup.classList.add('hidden');
  previewPlayBtn.classList.toggle('hidden', decoded.frames.length <= 1);
  previewPlayBtn.textContent = '▶';

  gifPreview.width = decoded.width;
  gifPreview.height = decoded.height;
  seekPreview(0);
  renderTimeline();
  updatePlayhead(0);
  populateGifThumbs(decoded.frames);
}

function populateGifThumbs(frames) {
  const count = Math.min(8, frames.length);
  const w = timelineThumbs.clientWidth || 440;
  const h = timelineThumbs.clientHeight || 44;
  timelineThumbs.width = w;
  timelineThumbs.height = h;
  const ctx = timelineThumbs.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const tileW = w / count;
  for (let i = 0; i < count; i++) {
    const idx = Math.min(frames.length - 1, Math.floor((i * frames.length) / count));
    ctx.drawImage(frames[idx].image, i * tileW, 0, tileW, h);
  }
}

function seekPreview(pos) {
  if (tlIsVideo) {
    videoPreview.currentTime = pos;
  } else if (currentDecoded) {
    const idx = Math.max(0, Math.min(currentDecoded.frames.length - 1, Math.round(pos)));
    const ctx = gifPreview.getContext('2d');
    ctx.clearRect(0, 0, gifPreview.width, gifPreview.height);
    ctx.drawImage(currentDecoded.frames[idx].image, 0, 0, gifPreview.width, gifPreview.height);
  }
}

function startGifPreview() {
  if (!currentDecoded || currentDecoded.frames.length <= 1) return;
  previewPlayBtn.textContent = '⏸';
  gifPlayIdx = Math.round(tlStart);
  const step = () => {
    if (!currentDecoded) return;
    const startIdx = Math.round(tlStart);
    const endIdx = Math.round(tlEnd);
    if (gifPlayIdx < startIdx || gifPlayIdx > endIdx) gifPlayIdx = startIdx;
    seekPreview(gifPlayIdx);
    updatePlayhead(gifPlayIdx);
    const delay = currentDecoded.frames[gifPlayIdx].durationMs || 100;
    gifPlayIdx = gifPlayIdx >= endIdx ? startIdx : gifPlayIdx + 1;
    gifPlayTimer = setTimeout(step, delay);
  };
  step();
}

function stopGifPreview() {
  if (gifPlayTimer) {
    clearTimeout(gifPlayTimer);
    gifPlayTimer = null;
  }
  previewPlayBtn.textContent = '▶';
}

function renderTimeline() {
  if (!tlTotal) return;
  timelineSelection.style.left = `${(tlStart / tlTotal) * 100}%`;
  timelineSelection.style.width = `${((tlEnd - tlStart) / tlTotal) * 100}%`;
  if (tlIsVideo) {
    const dur = tlEnd - tlStart;
    timelineMeta.textContent = `${tlStart.toFixed(1)}s – ${tlEnd.toFixed(1)}s (${dur.toFixed(1)}s)`;
  } else if (currentDecoded && currentDecoded.frames.length === 1) {
    timelineMeta.textContent = '1 frame (static)';
  } else {
    const s = Math.round(tlStart) + 1;
    const e = Math.round(tlEnd) + 1;
    timelineMeta.textContent = `${s} – ${e} (${e - s + 1} frames)`;
  }
}

function updatePlayhead(pos) {
  if (!tlTotal) return;
  timelinePlayhead.style.left = `${Math.max(0, Math.min(100, (pos / tlTotal) * 100))}%`;
}

async function runVideoJob(file, jobId) {
  resultSection.classList.add('hidden');
  const fps = Number(vidFpsSelect.value);
  const isCancelled = () => jobId !== currentJobId;

  showStatus(`Extracting frames (${fps} FPS)`);
  let decoded = null;
  try {
    decoded = await decodeVideo(
      file,
      tlStart,
      tlEnd - tlStart,
      fps,
      isCancelled,
      setProgress
    );
    if (!decoded || isCancelled()) return;
    await runEncodeJob(decoded.frames, true, jobId);
  } catch (err) {
    if (!isCancelled()) {
      setJobState(false);
      showError(err.message || 'Failed to process video.');
    }
  } finally {
    if (decoded && decoded.frames) {
      for (const f of decoded.frames) {
        if (f.image && typeof f.image.close === 'function') f.image.close();
      }
    }
  }
}

async function runEncodeJob(allFrames, isVideo, jobId) {
  resultSection.classList.add('hidden');
  const isCancelled = () => jobId !== currentJobId;
  const frames = isVideo
    ? allFrames
    : allFrames.slice(Math.round(tlStart), Math.round(tlEnd) + 1);

  showStatus('Encoding');

  const result = await convertFramesToWebP(frames, {
    fitMode: fitModeSelect.value,
    cropRect,
    optMode: optModeSelect.value,
    manual: {
      quality: Number(manualQuality.value) / 100,
      step: Number(manualSkip.value),
      speed: Number(manualSpeed.value),
    },
    overlay: {
      text: overlayText.value,
      border: overlayBorder.checked,
    },
    isCancelled,
    onStatus: showStatus,
    onProgress: setProgress,
  });

  if (result && !isCancelled()) {
    displayResult(result.blob, result.frameCount, result.quality, result.durationMs, result.isStatic);
  }
}

function initCropRect(w, h) {
  const size = Math.min(w, h);
  cropRect = { x: Math.round((w - size) / 2), y: Math.round((h - size) / 2), size };
}

function getCanvasPoint(e) {
  const rect = cropCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * cropCanvas.width,
    y: ((e.clientY - rect.top) / rect.height) * cropCanvas.height,
  };
}

function drawCropper() {
  if (!currentPreviewImage) return;
  const width = currentPreviewImage.width || currentPreviewImage.displayWidth;
  const height = currentPreviewImage.height || currentPreviewImage.displayHeight;
  cropCanvas.width = width;
  cropCanvas.height = height;
  const ctx = cropCanvas.getContext('2d');
  ctx.drawImage(currentPreviewImage, 0, 0, width, height);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(0, 0, width, cropRect.y);
  ctx.fillRect(0, cropRect.y + cropRect.size, width, height - (cropRect.y + cropRect.size));
  ctx.fillRect(0, cropRect.y, cropRect.x, cropRect.size);
  ctx.fillRect(
    cropRect.x + cropRect.size,
    cropRect.y,
    width - (cropRect.x + cropRect.size),
    cropRect.size
  );

  ctx.strokeStyle = '#25d366';
  ctx.lineWidth = Math.max(2, width / 150);
  ctx.strokeRect(cropRect.x, cropRect.y, cropRect.size, cropRect.size);

  const hs = Math.max(12, width / 25);
  ctx.fillStyle = '#25d366';
  ctx.fillRect(cropRect.x + cropRect.size - hs, cropRect.y + cropRect.size - hs, hs, hs);
}

function displayResult(blob, frameCount, quality, durationMs = 0, isStatic = false) {
  setJobState(false);
  hideStatus();
  currentBlob = blob;
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = URL.createObjectURL(blob);

  previewImg.src = currentObjectUrl;
  downloadBtn.href = currentObjectUrl;
  downloadBtn.download = `${currentFileName}.webp`;

  const limitBytes = isStatic ? 100 * 1024 : 500 * 1024;
  const kb = (blob.size / 1024).toFixed(1);
  statSize.textContent = `${kb} KB`;
  const isOk = blob.size <= limitBytes;
  statSize.classList.toggle('ok', isOk);
  statSize.classList.toggle('warn', !isOk);
  statFrames.textContent = String(frameCount);
  statQuality.textContent = `${Math.round(quality * 100)}%`;

  const warnings = [];
  if (blob.size > limitBytes) {
    warnings.push(
      isStatic
        ? `Exceeds WhatsApp's 100 KB static sticker limit (${kb} KB). Try lower quality.`
        : `Exceeds WhatsApp's 500 KB animated sticker limit (${kb} KB). Try trimming shorter or lowering quality/FPS.`
    );
  }
  if (!isStatic && durationMs > 10000) {
    warnings.push(
      `Duration is ${(durationMs / 1000).toFixed(1)}s, over WhatsApp's 10s limit.`
    );
  }
  if (warnings.length > 0) {
    resultWarning.textContent = warnings.join(' ');
    resultWarning.classList.remove('hidden');
  } else {
    resultWarning.classList.add('hidden');
  }

  if (navigator.canShare) {
    const testFile = new File([blob], `${currentFileName}.webp`, { type: 'image/webp' });
    if (navigator.canShare({ files: [testFile] })) {
      shareBtn.classList.remove('hidden');
    }
  }

  resultSection.classList.remove('hidden');
}

function setProgress(pct) {
  statusBar.style.setProperty('--progress', String(Math.max(0, Math.min(100, pct))));
}

function showStatus(msg) {
  statusBar.classList.remove('hidden', 'error');
  spinner.classList.remove('hidden');
  statusText.textContent = msg;
  setProgress(0);
}

function showError(msg) {
  statusBar.classList.remove('hidden');
  statusBar.classList.add('error');
  spinner.classList.add('hidden');
  statusText.textContent = msg;
  setProgress(0);
}

function hideStatus() {
  statusBar.classList.add('hidden');
  setProgress(0);
}
})();

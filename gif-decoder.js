/**
 * Fast GIF decoder:
 * 1. Uses native WebCodecs `ImageDecoder` when available (Chrome, Edge, Android, Safari 17.4+).
 * 2. Falls back to a pure-JS GIF87a/89a LZW decoder for universal browser support.
 *
 * Returns: { width: number, height: number, frames: Array<{ image: ImageBitmap | HTMLCanvasElement, durationMs: number }> }
 */
window.StickerMaker = window.StickerMaker || {};
window.StickerMaker.decodeGif = async function decodeGif(arrayBuffer) {
  if ('ImageDecoder' in window) {
    try {
      const supported = await ImageDecoder.isTypeSupported('image/gif');
      if (supported) {
        return await decodeWithImageDecoder(arrayBuffer);
      }
    } catch (_) {
      // Fall through to JS decoder
    }
  }
  return await decodeWithJsFallback(new Uint8Array(arrayBuffer));
};

async function decodeWithImageDecoder(arrayBuffer) {
  const decoder = new ImageDecoder({
    data: arrayBuffer,
    type: 'image/gif',
  });
  await decoder.tracks.ready;
  const track = decoder.tracks.selectedTrack;
  const frameCount = track.frameCount;
  const frames = [];
  let width = 0;
  let height = 0;

  for (let i = 0; i < frameCount; i++) {
    const result = await decoder.decode({ frameIndex: i });
    const videoFrame = result.image;
    if (i === 0) {
      width = videoFrame.displayWidth;
      height = videoFrame.displayHeight;
    }
    // Convert VideoFrame to ImageBitmap so we can close VideoFrame immediately
    const bitmap = await createImageBitmap(videoFrame);
    const durationMs = Math.max(20, Math.round((videoFrame.duration || 100000) / 1000));
    videoFrame.close();
    frames.push({ image: bitmap, durationMs });
  }

  decoder.close();
  return { width, height, frames };
}

// --- Pure-JS GIF87a/89a Fallback Decoder ---
async function decodeWithJsFallback(bytes) {
  let pos = 0;
  const readByte = () => bytes[pos++];
  const readU16 = () => {
    const v = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2;
    return v;
  };
  const readSubBlocks = () => {
    const chunks = [];
    let total = 0;
    while (true) {
      const len = readByte();
      if (len === 0) break;
      chunks.push(bytes.subarray(pos, pos + len));
      pos += len;
      total += len;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  };

  // Header: GIF87a / GIF89a
  const sig = String.fromCharCode(...bytes.subarray(0, 6));
  if (!sig.startsWith('GIF')) throw new Error('Not a valid GIF file');
  pos = 6;

  const width = readU16();
  const height = readU16();
  const packed = readByte();
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = 1 << ((packed & 0x07) + 1);
  readByte(); // bgColorIndex
  readByte(); // pixelAspect

  let gct = null;
  if (hasGct) {
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const frames = [];
  let gce = { disposal: 0, transparentIndex: -1, delayMs: 100 };
  let prevImageData = null;

  while (pos < bytes.length) {
    const block = readByte();
    if (block === 0x3b) break; // Trailer

    if (block === 0x21) {
      // Extension
      const label = readByte();
      if (label === 0xf9) {
        // Graphic Control Extension
        readByte(); // block size (4)
        const flags = readByte();
        const disposal = (flags >> 2) & 0x07;
        const hasTrans = (flags & 0x01) !== 0;
        const delay = readU16();
        const transIdx = readByte();
        readByte(); // terminator
        gce = {
          disposal,
          transparentIndex: hasTrans ? transIdx : -1,
          delayMs: Math.max(20, delay * 10 || 100),
        };
      } else {
        readSubBlocks();
      }
    } else if (block === 0x2c) {
      // Image Descriptor
      const left = readU16();
      const top = readU16();
      const w = readU16();
      const h = readU16();
      const imgPacked = readByte();
      const hasLct = (imgPacked & 0x80) !== 0;
      const interlaced = (imgPacked & 0x40) !== 0;
      const lctSize = 1 << ((imgPacked & 0x07) + 1);

      let colorTable = gct;
      if (hasLct) {
        colorTable = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      const minCodeSize = readByte();
      const lzwData = readSubBlocks();
      const indices = lzwDecode(minCodeSize, lzwData, w * h);

      if (gce.disposal === 3) {
        prevImageData = ctx.getImageData(0, 0, width, height);
      }

      const frameImg = ctx.createImageData(w, h);
      const data = frameImg.data;

      for (let y = 0; y < h; y++) {
        const srcY = interlaced ? deinterlaceRow(y, h) : y;
        for (let x = 0; x < w; x++) {
          const idx = indices[srcY * w + x];
          if (idx === gce.transparentIndex) continue;
          const p = (y * w + x) * 4;
          const c = idx * 3;
          data[p] = colorTable[c];
          data[p + 1] = colorTable[c + 1];
          data[p + 2] = colorTable[c + 2];
          data[p + 3] = 255;
        }
      }

      // Composite onto main canvas
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = w;
      tempCanvas.height = h;
      tempCanvas.getContext('2d').putImageData(frameImg, 0, 0);
      ctx.drawImage(tempCanvas, left, top);

      // Snapshot full composited frame
      const snap = document.createElement('canvas');
      snap.width = width;
      snap.height = height;
      snap.getContext('2d').drawImage(canvas, 0, 0);
      frames.push({ image: snap, durationMs: gce.delayMs });

      // Apply disposal for next frame
      if (gce.disposal === 2) {
        ctx.clearRect(left, top, w, h);
      } else if (gce.disposal === 3 && prevImageData) {
        ctx.putImageData(prevImageData, 0, 0);
      }

      gce = { disposal: 0, transparentIndex: -1, delayMs: 100 };
    } else {
      break;
    }
  }

  return { width, height, frames };
}

function deinterlaceRow(y, h) {
  const passes = [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ];
  let row = 0;
  for (const [start, step] of passes) {
    const count = Math.ceil((h - start) / step);
    if (y < row + count) {
      return start + (y - row) * step;
    }
    row += count;
  }
  return y;
}

function lzwDecode(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = [];

  const resetDict = () => {
    dict = new Array(4096);
    for (let i = 0; i < clearCode; i++) dict[i] = [i];
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };
  resetDict();

  const out = new Uint8Array(pixelCount);
  let outPos = 0;
  let bitPos = 0;
  let prev = null;

  const readCode = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const byteIdx = bitPos >> 3;
      if (byteIdx >= data.length) return eoiCode;
      const bit = (data[byteIdx] >> (bitPos & 7)) & 1;
      code |= bit << i;
      bitPos++;
    }
    return code;
  };

  while (outPos < pixelCount) {
    const code = readCode();
    if (code === clearCode) {
      resetDict();
      prev = null;
      continue;
    }
    if (code === eoiCode) break;

    let entry;
    if (dict[code]) {
      entry = dict[code];
    } else if (code === nextCode && prev) {
      entry = prev.concat(prev[0]);
    } else {
      break;
    }

    for (let i = 0; i < entry.length && outPos < pixelCount; i++) {
      out[outPos++] = entry[i];
    }

    if (prev && nextCode < 4096) {
      dict[nextCode++] = prev.concat(entry[0]);
      if (nextCode === 1 << codeSize && codeSize < 12) {
        codeSize++;
      }
    }
    prev = entry;
  }

  return out;
}

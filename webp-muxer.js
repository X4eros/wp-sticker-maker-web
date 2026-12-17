/**
 * Pure-JS Animated WebP RIFF Muxer.
 * Takes an array of { webpBytes: Uint8Array, durationMs: number }
 * where each webpBytes is a 512x512 WebP produced by canvas.toBlob('image/webp', quality),
 * and muxes them into a single animated WebP Blob.
 */
window.StickerMaker = window.StickerMaker || {};
window.StickerMaker.muxAnimatedWebP = function muxAnimatedWebP(frames, width = 512, height = 512) {
  if (frames.length === 1) {
    return new Blob([frames[0].webpBytes], { type: 'image/webp' });
  }

  let hasAlpha = false;
  const parsedFrames = frames.map((f) => {
    const chunks = extractFrameChunks(f.webpBytes);
    if (chunks.some((c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8L')) {
      hasAlpha = true;
    }
    return { chunks, durationMs: f.durationMs };
  });

  const vp8xPayload = new Uint8Array(10);
  // Flags: bit 1 (0x02) = Animation, bit 4 (0x10) = Alpha
  vp8xPayload[0] = 0x02 | (hasAlpha ? 0x10 : 0x00);
  writeU24LE(vp8xPayload, 4, width - 1);
  writeU24LE(vp8xPayload, 7, height - 1);
  const vp8xChunk = makeChunk('VP8X', vp8xPayload);

  const animPayload = new Uint8Array(6); // BGRA = 0x00000000 (transparent), loop = 0 (infinite)
  const animChunk = makeChunk('ANIM', animPayload);

  const anmfChunks = parsedFrames.map((pf) => {
    let payloadSize = 16; // ANMF header
    for (const c of pf.chunks) {
      payloadSize += 8 + c.data.length + (c.data.length & 1);
    }

    const payload = new Uint8Array(payloadSize);
    // Frame X (3), Frame Y (3) = 0
    writeU24LE(payload, 6, width - 1);
    writeU24LE(payload, 9, height - 1);
    writeU24LE(payload, 12, Math.max(10, Math.min(0xffffff, pf.durationMs)));
    // Flags: bit 0 (0x01) = dispose to background, bit 1 (0x02) = do not blend
    payload[15] = 0x03;

    let offset = 16;
    for (const c of pf.chunks) {
      const chunkBytes = makeChunk(c.fourcc, c.data);
      payload.set(chunkBytes, offset);
      offset += chunkBytes.length;
    }

    return makeChunk('ANMF', payload);
  });

  let riffPayloadSize = 4 + vp8xChunk.length + animChunk.length;
  for (const c of anmfChunks) riffPayloadSize += c.length;

  const out = new Uint8Array(8 + riffPayloadSize);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  writeU32LE(out, 4, riffPayloadSize);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"

  let pos = 12;
  out.set(vp8xChunk, pos);
  pos += vp8xChunk.length;
  out.set(animChunk, pos);
  pos += animChunk.length;
  for (const c of anmfChunks) {
    out.set(c, pos);
    pos += c.length;
  }

  return new Blob([out], { type: 'image/webp' });
};

function extractFrameChunks(bytes) {
  const chunks = [];
  let pos = 12; // Skip "RIFF" + size + "WEBP"
  while (pos + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const size =
      bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | (bytes[pos + 7] << 24);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.length) break;

    if (fourcc === 'ALPH' || fourcc === 'VP8 ' || fourcc === 'VP8L') {
      chunks.push({ fourcc, data: bytes.subarray(dataStart, dataEnd) });
    }
    pos = dataEnd + (size & 1);
  }
  return chunks;
}

function makeChunk(fourcc, data) {
  const pad = data.length & 1;
  const out = new Uint8Array(8 + data.length + pad);
  out[0] = fourcc.charCodeAt(0);
  out[1] = fourcc.charCodeAt(1);
  out[2] = fourcc.charCodeAt(2);
  out[3] = fourcc.charCodeAt(3);
  writeU32LE(out, 4, data.length);
  out.set(data, 8);
  return out;
}

function writeU24LE(buf, offset, val) {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >> 8) & 0xff;
  buf[offset + 2] = (val >> 16) & 0xff;
}

function writeU32LE(buf, offset, val) {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >> 8) & 0xff;
  buf[offset + 2] = (val >> 16) & 0xff;
  buf[offset + 3] = (val >> 24) & 0xff;
}

export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

export function decodeBmp(bytes: Uint8Array, chromaKeyMagenta = true): DecodedImage {
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    throw new Error('Invalid BMP header');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const dibSize = view.getUint32(14, true);
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  const bpp = view.getUint16(28, true);
  const compression = view.getUint32(30, true);

  if (compression !== 0 && compression !== 3) {
    throw new Error(`Unsupported BMP compression mode: ${compression}`);
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  let palette: Uint8Array | null = null;
  if (bpp <= 8) {
    const colorsUsed = view.getUint32(46, true) || 1 << bpp;
    const palOffset = 14 + dibSize;
    palette = bytes.subarray(palOffset, palOffset + colorsUsed * 4);
  }

  const rowStride = Math.floor((bpp * width + 31) / 32) * 4;
  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y;
    const rowStart = pixelOffset + srcY * rowStride;
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;

      if (bpp === 8 && palette) {
        const idx = bytes[rowStart + x] * 4;
        b = palette[idx];
        g = palette[idx + 1];
        r = palette[idx + 2];
      } else if (bpp === 24) {
        const p = rowStart + x * 3;
        b = bytes[p];
        g = bytes[p + 1];
        r = bytes[p + 2];
      } else if (bpp === 32) {
        const p = rowStart + x * 4;
        b = bytes[p];
        g = bytes[p + 1];
        r = bytes[p + 2];
        a = bytes[p + 3] === 0 ? 255 : bytes[p + 3];
      } else {
        throw new Error(`Unsupported BMP bit depth: ${bpp}`);
      }

      if (chromaKeyMagenta && r >= 248 && g <= 8 && b >= 248) {
        a = 0;
      }

      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
  }

  return { width, height, rgba };
}

export function decodeTga(bytes: Uint8Array, chromaKeyMagenta = true): DecodedImage {
  if (bytes.length < 18) throw new Error('Invalid TGA file');
  const idLength = bytes[0];
  const imageType = bytes[2];
  const width = bytes[12] | (bytes[13] << 8);
  const height = bytes[14] | (bytes[15] << 8);
  const bpp = bytes[16];
  const descriptor = bytes[17];
  const topOrigin = (descriptor & 0x20) !== 0;

  if (imageType !== 2 && imageType !== 10) {
    throw new Error(`Unsupported TGA image type: ${imageType}`);
  }
  if (bpp !== 24 && bpp !== 32) {
    throw new Error(`Unsupported TGA bit depth: ${bpp}`);
  }

  const pixelBytes = bpp / 8;
  const totalPixels = width * height;
  const rawPixels = new Uint8Array(totalPixels * 4);
  let src = 18 + idLength;

  const writePixel = (idx: number, b: number, g: number, r: number, a: number) => {
    const p = idx * 4;
    if (chromaKeyMagenta && r >= 248 && g <= 8 && b >= 248) {
      a = 0;
    }
    rawPixels[p] = r;
    rawPixels[p + 1] = g;
    rawPixels[p + 2] = b;
    rawPixels[p + 3] = a;
  };

  if (imageType === 2) {
    for (let i = 0; i < totalPixels; i++) {
      const b = bytes[src++];
      const g = bytes[src++];
      const r = bytes[src++];
      const a = pixelBytes === 4 ? bytes[src++] : 255;
      writePixel(i, b, g, r, a);
    }
  } else {
    let i = 0;
    while (i < totalPixels && src < bytes.length) {
      const header = bytes[src++];
      const count = (header & 0x7f) + 1;
      if (header & 0x80) {
        const b = bytes[src++];
        const g = bytes[src++];
        const r = bytes[src++];
        const a = pixelBytes === 4 ? bytes[src++] : 255;
        for (let k = 0; k < count && i < totalPixels; k++) {
          writePixel(i++, b, g, r, a);
        }
      } else {
        for (let k = 0; k < count && i < totalPixels; k++) {
          const b = bytes[src++];
          const g = bytes[src++];
          const r = bytes[src++];
          const a = pixelBytes === 4 ? bytes[src++] : 255;
          writePixel(i++, b, g, r, a);
        }
      }
    }
  }

  const rgba = new Uint8ClampedArray(totalPixels * 4);
  for (let y = 0; y < height; y++) {
    const srcY = topOrigin ? y : height - 1 - y;
    const srcStart = srcY * width * 4;
    rgba.set(rawPixels.subarray(srcStart, srcStart + width * 4), y * width * 4);
  }

  return { width, height, rgba };
}

export function rgbaToDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

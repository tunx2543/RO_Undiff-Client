import { rgbaToDataUrl } from './bmpTga';

export interface SprFrame {
  width: number;
  height: number;
  isRgba: boolean;
  rgba: Uint8ClampedArray;
}

export interface ParsedSpr {
  version: number;
  versionString: string;
  indexedCount: number;
  rgbaCount: number;
  frames: SprFrame[];
}

export function parseSpr(bytes: Uint8Array): ParsedSpr {
  if (bytes.length < 8 || bytes[0] !== 0x53 || bytes[1] !== 0x50) {
    throw new Error('Invalid SPR header (expected "SP")');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(2, true);
  const indexedCount = view.getUint16(4, true);
  const rgbaCount = version >= 0x200 ? view.getUint16(6, true) : 0;

  let offset = version >= 0x200 ? 8 : 6;
  const indexedRaw: Array<{ width: number; height: number; indices: Uint8Array }> = [];

  for (let i = 0; i < indexedCount; i++) {
    const width = view.getUint16(offset, true);
    const height = view.getUint16(offset + 2, true);
    offset += 4;
    const pixelTotal = width * height;
    const indices = new Uint8Array(pixelTotal);

    if (version >= 0x201) {
      const rleSize = view.getUint16(offset, true);
      offset += 2;
      const rleEnd = offset + rleSize;
      let out = 0;
      while (offset < rleEnd && out < pixelTotal) {
        const val = bytes[offset++];
        if (val === 0) {
          const runLen = bytes[offset++];
          out += runLen;
        } else {
          indices[out++] = val;
        }
      }
      offset = rleEnd;
    } else {
      indices.set(bytes.subarray(offset, offset + pixelTotal));
      offset += pixelTotal;
    }

    indexedRaw.push({ width, height, indices });
  }

  const rgbaFrames: SprFrame[] = [];
  for (let i = 0; i < rgbaCount; i++) {
    const width = view.getUint16(offset, true);
    const height = view.getUint16(offset + 2, true);
    offset += 4;
    const pixelTotal = width * height;
    const rgba = new Uint8ClampedArray(pixelTotal * 4);
    for (let p = 0; p < pixelTotal; p++) {
      // SPR RGBA frames are stored as ABGR in little-endian
      const a = bytes[offset++];
      const b = bytes[offset++];
      const g = bytes[offset++];
      const r = bytes[offset++];
      const dst = p * 4;
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
    rgbaFrames.push({ width, height, isRgba: true, rgba });
  }

  // Palette sits in the final 1024 bytes for versions >= 0x101
  const paletteOffset = bytes.length - 1024;
  const hasPalette = version >= 0x101 && paletteOffset >= offset;

  const frames: SprFrame[] = indexedRaw.map((raw) => {
    const rgba = new Uint8ClampedArray(raw.width * raw.height * 4);
    for (let p = 0; p < raw.indices.length; p++) {
      const idx = raw.indices[p];
      if (idx === 0 || !hasPalette) {
        continue;
      }
      const pal = paletteOffset + idx * 4;
      const dst = p * 4;
      rgba[dst] = bytes[pal];
      rgba[dst + 1] = bytes[pal + 1];
      rgba[dst + 2] = bytes[pal + 2];
      rgba[dst + 3] = 255;
    }
    return {
      width: raw.width,
      height: raw.height,
      isRgba: false,
      rgba,
    };
  });

  frames.push(...rgbaFrames);

  const major = (version >> 8) & 0xff;
  const minor = version & 0xff;
  return {
    version,
    versionString: `${major}.${minor}`,
    indexedCount,
    rgbaCount,
    frames,
  };
}

export function sprFramesToDataUrls(spr: ParsedSpr): string[] {
  return spr.frames.map((f) => rgbaToDataUrl(f.rgba, f.width, f.height));
}

export interface GatCell {
  heights: [number, number, number, number];
  type: number;
  walkable: boolean;
  water: boolean;
}

export interface ParsedGat {
  version: string;
  width: number;
  height: number;
  cells: GatCell[];
  walkableCount: number;
}

export function parseGat(bytes: Uint8Array): ParsedGat {
  if (
    bytes.length < 14 ||
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x52 ||
    bytes[2] !== 0x41 ||
    bytes[3] !== 0x54
  ) {
    throw new Error('Invalid GAT header (expected "GRAT")');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[4];
  const minor = bytes[5];
  const width = view.getUint32(6, true);
  const height = view.getUint32(10, true);
  const total = width * height;

  if (bytes.length < 14 + total * 20) {
    throw new Error('Truncated GAT cell table');
  }

  const cells: GatCell[] = new Array(total);
  let walkableCount = 0;
  let offset = 14;

  for (let i = 0; i < total; i++) {
    const h0 = view.getFloat32(offset, true);
    const h1 = view.getFloat32(offset + 4, true);
    const h2 = view.getFloat32(offset + 8, true);
    const h3 = view.getFloat32(offset + 12, true);
    const type = view.getUint32(offset + 16, true);
    offset += 20;

    // Type 0 = walkable, 3 = walkable + water, 5 = snipable walkable
    const walkable = type === 0 || type === 3 || type === 5;
    const water = type === 2 || type === 3;
    if (walkable) walkableCount += 1;

    cells[i] = {
      heights: [h0, h1, h2, h3],
      type,
      walkable,
      water,
    };
  }

  return {
    version: `${major}.${minor}`,
    width,
    height,
    cells,
    walkableCount,
  };
}

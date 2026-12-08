export interface ParsedGnd {
  version: string;
  width: number;
  height: number;
  zoom: number;
  textures: string[];
}

export interface ParsedRsw {
  version: string;
  iniFile: string;
  gndFile: string;
  gatFile: string;
  waterLevel: number;
  objectCount: number;
  unsupportedRsmModels: string[];
}

export function parseGnd(bytes: Uint8Array): ParsedGnd {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x52 ||
    bytes[2] !== 0x47 ||
    bytes[3] !== 0x4e
  ) {
    throw new Error('Invalid GND header (expected "GRGN")');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[4];
  const minor = bytes[5];
  const width = view.getUint32(6, true);
  const height = view.getUint32(10, true);
  const zoom = view.getFloat32(14, true);
  const textureCount = view.getUint32(18, true);
  const textureLen = view.getUint32(22, true);

  let offset = 26;
  const decoder = new TextDecoder('ascii');
  const textures: string[] = [];

  for (let i = 0; i < textureCount && offset + textureLen <= bytes.length; i++) {
    const tex = decoder
      .decode(bytes.subarray(offset, offset + textureLen))
      .replace(/\0.*$/, '');
    textures.push(tex);
    offset += textureLen;
  }

  return {
    version: `${major}.${minor}`,
    width,
    height,
    zoom,
    textures,
  };
}

export function parseRsw(bytes: Uint8Array): ParsedRsw {
  if (
    bytes.length < 166 ||
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x52 ||
    bytes[2] !== 0x53 ||
    bytes[3] !== 0x57
  ) {
    throw new Error('Invalid RSW header (expected "GRSW")');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[4];
  const minor = bytes[5];
  const versionNum = major + minor / 10;
  const decoder = new TextDecoder('ascii');
  const readStr = (pos: number, len: number) =>
    decoder.decode(bytes.subarray(pos, pos + len)).replace(/\0.*$/, '');

  const iniFile = readStr(6, 40);
  const gndFile = readStr(46, 40);
  const gatFile = readStr(86, 40);

  let offset = 126;
  if (versionNum >= 1.4) {
    offset += 40; // srcFile
  }

  let waterLevel = 0;
  if (versionNum >= 1.3) {
    waterLevel = view.getFloat32(offset, true);
    offset += 4;
  }
  if (versionNum >= 1.8) offset += 16; // water type, waveHeight, waveSpeed, wavePitch
  if (versionNum >= 1.9) offset += 4; // water animSpeed

  if (versionNum >= 1.5) offset += 36; // light longitude/latitude/diffuse/ambient
  if (versionNum >= 1.7) offset += 4; // light opacity
  if (versionNum >= 1.6) offset += 16; // ground bounds

  const objectCount = offset + 4 <= bytes.length ? view.getUint32(offset, true) : 0;
  offset += 4;

  const unsupportedRsmModels: string[] = [];
  for (let i = 0; i < objectCount && offset + 4 <= bytes.length; i++) {
    const objType = view.getInt32(offset, true);
    offset += 4;
    if (objType === 1) {
      // 3D RSM Model placement
      if (versionNum >= 1.3) {
        const modelName = readStr(offset + 48, 80);
        if (modelName && !unsupportedRsmModels.includes(modelName)) {
          unsupportedRsmModels.push(modelName);
        }
        offset += 40 + 4 + 4 + 80 + 80 + 20 + 12 + 12 + 12;
      } else {
        const modelName = readStr(offset, 80);
        if (modelName) unsupportedRsmModels.push(modelName);
        offset += 80 + 80 + 12 + 12 + 12;
      }
    } else if (objType === 2) {
      offset += 80 + 12 + 12 + 4; // Light
    } else if (objType === 3) {
      offset += 80 + 80 + 12 + 4 + 4 + 4 + (versionNum >= 2.0 ? 4 : 0); // Sound
    } else if (objType === 4) {
      offset += 80 + 12 + 4 + 4 + 16; // Effect
    } else {
      break;
    }
  }

  return {
    version: `${major}.${minor}`,
    iniFile,
    gndFile,
    gatFile,
    waterLevel,
    objectCount,
    unsupportedRsmModels,
  };
}

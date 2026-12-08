export interface ActLayer {
  x: number;
  y: number;
  spriteIndex: number;
  mirror: boolean;
  color: [number, number, number, number];
  scaleX: number;
  scaleY: number;
  rotation: number;
  spriteType: number;
  width: number;
  height: number;
}

export interface ActFrame {
  layers: ActLayer[];
  eventId: number;
  anchorX: number;
  anchorY: number;
}

export interface ActAction {
  frames: ActFrame[];
  intervalMs: number;
}

export interface ParsedAct {
  version: number;
  versionString: string;
  actions: ActAction[];
  sounds: string[];
}

export function parseAct(bytes: Uint8Array): ParsedAct {
  if (bytes.length < 16 || bytes[0] !== 0x41 || bytes[1] !== 0x43) {
    throw new Error('Invalid ACT header (expected "AC")');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(2, true);
  const actionCount = view.getUint16(4, true);
  let offset = 16; // 2 magic + 2 version + 2 count + 10 reserved

  const actions: ActAction[] = [];

  for (let a = 0; a < actionCount; a++) {
    const frameCount = view.getUint32(offset, true);
    offset += 4;
    const frames: ActFrame[] = [];

    for (let f = 0; f < frameCount; f++) {
      // Skip two RangeRECT structs (8 x int32 = 32 bytes)
      offset += 32;
      const layerCount = view.getUint32(offset, true);
      offset += 4;
      const layers: ActLayer[] = [];

      for (let l = 0; l < layerCount; l++) {
        const x = view.getInt32(offset, true);
        const y = view.getInt32(offset + 4, true);
        const spriteIndex = view.getInt32(offset + 8, true);
        const mirror = view.getInt32(offset + 12, true) !== 0;
        offset += 16;

        let color: [number, number, number, number] = [255, 255, 255, 255];
        let scaleX = 1;
        let scaleY = 1;
        let rotation = 0;
        let spriteType = 0;
        let width = 0;
        let height = 0;

        if (version >= 0x200) {
          color = [
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
          ];
          offset += 4;
          scaleX = view.getFloat32(offset, true);
          offset += 4;
          if (version >= 0x204) {
            scaleY = view.getFloat32(offset, true);
            offset += 4;
          } else {
            scaleY = scaleX;
          }
          rotation = view.getInt32(offset, true);
          spriteType = view.getInt32(offset + 4, true);
          offset += 8;
          if (version >= 0x205) {
            width = view.getInt32(offset, true);
            height = view.getInt32(offset + 4, true);
            offset += 8;
          }
        }

        layers.push({
          x,
          y,
          spriteIndex,
          mirror,
          color,
          scaleX,
          scaleY,
          rotation,
          spriteType,
          width,
          height,
        });
      }

      let eventId = -1;
      if (version >= 0x200) {
        eventId = view.getInt32(offset, true);
        offset += 4;
      }

      let anchorX = 0;
      let anchorY = 0;
      if (version >= 0x203) {
        const anchorCount = view.getUint32(offset, true);
        offset += 4;
        for (let p = 0; p < anchorCount; p++) {
          offset += 4; // unknown
          const ax = view.getInt32(offset, true);
          const ay = view.getInt32(offset + 4, true);
          if (p === 0) {
            anchorX = ax;
            anchorY = ay;
          }
          offset += 12; // ax(4) + ay(4) + attr(4)
        }
      }

      frames.push({ layers, eventId, anchorX, anchorY });
    }

    actions.push({ frames, intervalMs: 150 });
  }

  const sounds: string[] = [];
  if (version >= 0x201 && offset + 4 <= bytes.length) {
    const soundCount = view.getUint32(offset, true);
    offset += 4;
    const decoder = new TextDecoder('ascii');
    for (let s = 0; s < soundCount && offset + 40 <= bytes.length; s++) {
      const name = decoder
        .decode(bytes.subarray(offset, offset + 40))
        .replace(/\0.*$/, '');
      sounds.push(name);
      offset += 40;
    }
  }

  if (version >= 0x202 && offset + actionCount * 4 <= bytes.length) {
    for (let a = 0; a < actionCount; a++) {
      const intervalTicks = view.getFloat32(offset, true);
      offset += 4;
      if (Number.isFinite(intervalTicks) && intervalTicks > 0) {
        actions[a].intervalMs = Math.max(40, Math.round(intervalTicks * 25));
      }
    }
  }

  const major = (version >> 8) & 0xff;
  const minor = version & 0xff;
  return {
    version,
    versionString: `${major}.${minor}`,
    actions,
    sounds,
  };
}

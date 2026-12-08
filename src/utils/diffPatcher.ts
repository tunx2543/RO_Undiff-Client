import type { DiffByteChange, DiffPatchEntry, ParsedDiffFile } from '../types';

export function parseDiffText(name: string, content: string): ParsedDiffFile {
  const lines = content.split(/\r?\n/);
  let ocrc = '';
  let blurb = '';
  const patchMap = new Map<string, DiffPatchEntry>();
  let totalByteChanges = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('OCRC:')) {
      ocrc = line.slice(5).trim();
      continue;
    }
    if (line.startsWith('BLURB:')) {
      blurb = line.slice(6).trim();
      continue;
    }

    const parts = line.split(':');
    if (parts.length < 4) continue;

    const rawName = parts[0];
    const offsetHex = parts[1];
    const oldByte = Number.parseInt(parts[2], 10);
    const newByte = Number.parseInt(parts[3], 10);
    const offsetDec = Number.parseInt(offsetHex, 16);

    if (Number.isNaN(offsetDec) || Number.isNaN(oldByte) || Number.isNaN(newByte)) continue;

    let entry = patchMap.get(rawName);
    if (!entry) {
      const stripped = rawName.replace(/^byte_/, '');
      const catMatch = stripped.match(/^\[([^\]]+)\]/);
      const category = catMatch ? catMatch[1] : 'General';
      let rest = catMatch ? stripped.slice(catMatch[0].length) : stripped;

      const groupMatch = rest.match(/^\(([^)]+)\)/);
      const groupId = groupMatch ? `${category}:${groupMatch[1]}` : null;
      if (groupMatch) {
        rest = rest.slice(groupMatch[0].length);
      }

      const recommended = /\(Recommended\)/i.test(rest);
      const label = rest.replace(/^_+/, '').replace(/_/g, ' ').trim();

      entry = {
        id: rawName,
        label,
        rawName,
        category,
        groupId,
        recommended,
        bytes: [],
      };
      patchMap.set(rawName, entry);
    }

    const change: DiffByteChange = {
      offsetHex: `0x${offsetHex.toUpperCase()}`,
      offsetDec,
      oldByte,
      newByte,
    };
    entry.bytes.push(change);
    totalByteChanges += 1;
  }

  return {
    relativePath: name,
    name,
    ocrc,
    blurb,
    totalByteChanges,
    patches: Array.from(patchMap.values()),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function toHexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, '0');
}

export interface PatchApplyResult {
  patchedBuffer: Uint8Array;
  appliedPatches: number;
  appliedBytes: number;
  mismatches: Array<{
    patchLabel: string;
    offsetHex: string;
    expected: number;
    actual: number | null;
  }>;
}

export function applyPatchesToBinary(
  sourceBuffer: Uint8Array,
  selectedPatches: DiffPatchEntry[],
  forceApply = false
): PatchApplyResult {
  const output = new Uint8Array(sourceBuffer);
  const mismatches: PatchApplyResult['mismatches'] = [];
  let appliedPatches = 0;
  let appliedBytes = 0;

  for (const patch of selectedPatches) {
    let patchHasMismatch = false;
    for (const change of patch.bytes) {
      if (change.offsetDec >= output.length) {
        patchHasMismatch = true;
        mismatches.push({
          patchLabel: patch.label,
          offsetHex: change.offsetHex,
          expected: change.oldByte,
          actual: null,
        });
        continue;
      }
      const actual = output[change.offsetDec];
      if (actual !== change.oldByte) {
        patchHasMismatch = true;
        mismatches.push({
          patchLabel: patch.label,
          offsetHex: change.offsetHex,
          expected: change.oldByte,
          actual,
        });
      }
    }

    if (!patchHasMismatch || forceApply) {
      let wroteAny = false;
      for (const change of patch.bytes) {
        if (change.offsetDec < output.length) {
          output[change.offsetDec] = change.newByte & 0xff;
          appliedBytes += 1;
          wroteAny = true;
        }
      }
      if (wroteAny) appliedPatches += 1;
    }
  }

  return {
    patchedBuffer: output,
    appliedPatches,
    appliedBytes,
    mismatches,
  };
}

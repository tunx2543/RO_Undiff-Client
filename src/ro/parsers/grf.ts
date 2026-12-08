import { GrfBrowser } from '@chicowall/grf-loader';

export interface GrfEntry {
  path: string;
  packSize: number;
  lengthAligned: number;
  realSize: number;
  flags: number;
  offset: number;
}

export interface ParsedGrfIndex {
  fileName: string;
  version: number;
  versionHex: string;
  entryCount: number;
  detectedEncoding: string;
  entries: GrfEntry[];
  file: File;
  loader: GrfBrowser;
}

export async function indexGrfFile(file: File): Promise<ParsedGrfIndex> {
  const loader = new GrfBrowser(file, {
    filenameEncoding: 'auto',
    cacheMaxFiles: 64,
    cacheMaxBytes: 32 * 1024 * 1024,
  });

  await loader.load();
  const stats = loader.getStats();
  const entries: GrfEntry[] = [];

  for (const [entryPath, meta] of loader.files.entries()) {
    entries.push({
      path: entryPath.replace(/\\/g, '/'),
      packSize: meta.compressedSize,
      lengthAligned: meta.lengthAligned,
      realSize: meta.realSize,
      flags: meta.type,
      offset: meta.offset,
    });
  }

  return {
    fileName: file.name,
    version: loader.version,
    versionHex: `0x${loader.version.toString(16)}`,
    entryCount: entries.length,
    detectedEncoding: stats.detectedEncoding,
    entries,
    file,
    loader,
  };
}

export async function extractGrfEntry(
  grf: ParsedGrfIndex,
  entry: GrfEntry
): Promise<Uint8Array> {
  const rawLookup = entry.path.replace(/\//g, '\\');
  let res = await grf.loader.getFile(rawLookup);
  if (res.error || !res.data) {
    res = await grf.loader.getFile(entry.path);
  }
  if (res.error || !res.data) {
    throw new Error(res.error || `Could not extract ${entry.path}`);
  }
  return res.data;
}

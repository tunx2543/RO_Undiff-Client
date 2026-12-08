import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { indexGrfFile, extractGrfEntry, type GrfEntry, type ParsedGrfIndex } from '../../ro/parsers/grf';
import { parseSpr, sprFramesToDataUrls } from '../../ro/parsers/spr';
import { parseAct } from '../../ro/parsers/act';
import { parseGat } from '../../ro/parsers/gat';
import { parseGnd, parseRsw } from '../../ro/parsers/gndRsw';
import { decodeBmp, decodeTga, rgbaToDataUrl } from '../../ro/parsers/bmpTga';
import type { CustomGatOverride, CustomSpriteOverride, MapId } from '../../ro/types';

interface AssetImporterModalProps {
  onClose: () => void;
  customAssets: Map<string, CustomSpriteOverride>;
  customGats: Map<string, CustomGatOverride>;
  unsupportedFormats: Array<{ format: string; reason: string }>;
  onBindCustomSprite: (override: CustomSpriteOverride) => Promise<void>;
  onBindCustomGat: (override: CustomGatOverride) => Promise<void>;
  onResetAssets: () => Promise<void>;
}

const SPRITE_BIND_TARGETS = [
  { key: 'novice', label: 'Player: Novice' },
  { key: 'swordsman', label: 'Player: Swordsman' },
  { key: 'mage', label: 'Player: Mage' },
  { key: 'acolyte', label: 'Player: Acolyte' },
  { key: 'archer', label: 'Player: Archer' },
  { key: 'thief', label: 'Player: Thief' },
  { key: 'merchant', label: 'Player: Merchant' },
  { key: 'poring', label: 'Monster: Poring' },
  { key: 'lunatic', label: 'Monster: Lunatic' },
  { key: 'fabre', label: 'Monster: Fabre' },
  { key: 'drops', label: 'Monster: Drops' },
  { key: 'rocker', label: 'Monster: Rocker' },
  { key: 'thiefbug', label: 'Monster: Thief Bug' },
  { key: 'spore', label: 'Monster: Spore' },
  { key: 'poporing', label: 'Monster: Poporing' },
  { key: 'skeleton', label: 'Monster: Skeleton' },
];

export const AssetImporterModal: React.FC<AssetImporterModalProps> = ({
  onClose,
  customAssets,
  customGats,
  unsupportedFormats,
  onBindCustomSprite,
  onBindCustomGat,
  onResetAssets,
}) => {
  const [grfIndex, setGrfIndex] = useState<ParsedGrfIndex | null>(null);
  const [grfSearch, setGrfSearch] = useState('');
  const [bindTarget, setBindTarget] = useState('poring');
  const [gatTarget, setGatTarget] = useState<MapId>('prt_fild08');

  const [previewFrames, setPreviewFrames] = useState<string[]>([]);
  const [previewInfo, setPreviewInfo] = useState<string>('');
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const filteredEntries = useMemo(() => {
    if (!grfIndex) return [];
    const q = grfSearch.trim().toLowerCase();
    return grfIndex.entries
      .filter((e) => {
        if (!q) {
          return /\.(spr|act|gat|gnd|rsw|bmp|tga)$/i.test(e.path);
        }
        return e.path.toLowerCase().includes(q);
      })
      .slice(0, 80);
  }, [grfIndex, grfSearch]);

  const processBinaryFile = async (name: string, bytes: Uint8Array) => {
    const ext = name.split('.').pop()?.toLowerCase() || '';
    setErrorMsg(null);
    setStatusMsg(null);
    setPreviewFrames([]);

    try {
      if (ext === 'spr') {
        const spr = parseSpr(bytes);
        const urls = sprFramesToDataUrls(spr);
        setPreviewFrames(urls);
        setPreviewInfo(
          `SPR v${spr.versionString}: ${spr.indexedCount} indexed + ${spr.rgbaCount} RGBA frames`
        );
        await onBindCustomSprite({
          key: bindTarget,
          frames: urls,
          sourceName: name,
        });
        setStatusMsg(`Parsed ${name} and bound ${urls.length} frames to "${bindTarget}".`);
      } else if (ext === 'act') {
        const act = parseAct(bytes);
        setPreviewInfo(
          `ACT v${act.versionString}: ${act.actions.length} actions, ${act.sounds.length} sound cues`
        );
        setStatusMsg(`Verified ACT animation table for ${name}.`);
      } else if (ext === 'gat') {
        const gat = parseGat(bytes);
        await onBindCustomGat({
          mapId: gatTarget,
          width: gat.width,
          height: gat.height,
          walkableCells: gat.cells.map((c) => (c.walkable ? 0 : 1)),
          sourceName: name,
        });
        setPreviewInfo(
          `GAT v${gat.version}: ${gat.width}×${gat.height} cells (${gat.walkableCount} walkable)`
        );
        setStatusMsg(`Applied GAT collision grid from ${name} to map "${gatTarget}".`);
      } else if (ext === 'gnd') {
        const gnd = parseGnd(bytes);
        setPreviewInfo(
          `GND v${gnd.version}: ${gnd.width}×${gnd.height} terrain grid, ${gnd.textures.length} textures`
        );
        setStatusMsg(`Parsed GND ground metadata (${gnd.textures.slice(0, 4).join(', ')}...)`);
      } else if (ext === 'rsw') {
        const rsw = parseRsw(bytes);
        setPreviewInfo(
          `RSW v${rsw.version}: GAT=${rsw.gatFile}, GND=${rsw.gndFile}, Objects=${rsw.objectCount}`
        );
        if (rsw.unsupportedRsmModels.length > 0) {
          setDiagnostics((prev) => [
            `RSW ${name} references ${rsw.unsupportedRsmModels.length} 3D .rsm prop models (not rendered in 2D isometric mode).`,
            ...prev.slice(0, 5),
          ]);
        }
        setStatusMsg(`Parsed RSW world header for ${name}.`);
      } else if (ext === 'bmp') {
        const img = decodeBmp(bytes, true);
        const url = rgbaToDataUrl(img.rgba, img.width, img.height);
        setPreviewFrames([url]);
        setPreviewInfo(`BMP ${img.width}×${img.height} decoded (magenta keyed)`);
      } else if (ext === 'tga') {
        const img = decodeTga(bytes, true);
        const url = rgbaToDataUrl(img.rgba, img.width, img.height);
        setPreviewFrames([url]);
        setPreviewInfo(`TGA ${img.width}×${img.height} decoded`);
      } else if (ext === 'rar' || ext === 'rsm') {
        setErrorMsg(
          `Unsupported format ".${ext}": ${
            ext === 'rar'
              ? 'RAR archives require desktop extraction before browser upload.'
              : '3D RSM meshes are not rendered by the 2D isometric PixiJS engine.'
          }`
        );
      } else {
        setErrorMsg(`Unsupported file extension ".${ext}" for live game binding.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to parse ${name}`);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);

    if (file.name.toLowerCase().endsWith('.grf')) {
      try {
        const indexed = await indexGrfFile(file);
        setGrfIndex(indexed);
        setStatusMsg(
          `Indexed ${indexed.fileName} (${indexed.versionHex}, ${indexed.detectedEncoding}) — ${indexed.entryCount.toLocaleString()} entries.`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to read GRF archive');
      }
      return;
    }

    const buf = new Uint8Array(await file.arrayBuffer());
    await processBinaryFile(file.name, buf);
  };

  const handleExtractFromGrf = async (entry: GrfEntry) => {
    if (!grfIndex) return;
    try {
      const bytes = await extractGrfEntry(grfIndex, entry);
      await processBinaryFile(entry.path.split('/').pop() || entry.path, bytes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract GRF entry');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-base font-bold">Ragnarok GRF &amp; Binary Asset Loader</h2>
              <p className="text-xs text-slate-400">
                Parse local .grf, .spr, .act, .gat, .gnd, .rsw, .bmp, or .tga files into the
                browser engine
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3.5">
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                1. Target Sprite Slot (for .spr)
              </label>
              <select
                value={bindTarget}
                onChange={(e) => setBindTarget(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-100"
              >
                {SPRITE_BIND_TARGETS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3.5">
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                2. Target Map Grid (for .gat)
              </label>
              <select
                value={gatTarget}
                onChange={(e) => setGatTarget(e.target.value as MapId)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="prt_fild08">Prontera South Field (prt_fild08)</option>
                <option value="prontera">Prontera South Gate (prontera)</option>
                <option value="prt_sewb1">Prontera Culvert F1 (prt_sewb1)</option>
                <option value="pay_dun00">Payon Cave F1 (pay_dun00)</option>
              </select>
            </div>

            <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-950 p-3.5">
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                3. Upload GRF or Asset File
              </label>
              <label className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400">
                <Upload className="h-4 w-4" />
                Choose .grf / .spr / .gat
                <input
                  type="file"
                  accept=".grf,.spr,.act,.gat,.gnd,.rsw,.bmp,.tga,.rar,.rsm"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {statusMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {previewInfo && (
            <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950 p-4">
              <div className="font-mono text-xs text-sky-300">{previewInfo}</div>
              {previewFrames.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {previewFrames.slice(0, 16).map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt={`Frame ${i}`}
                      className="h-14 w-14 rounded border border-slate-800 bg-slate-900 object-contain p-1"
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {grfIndex && (
            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  {grfIndex.fileName} ({grfIndex.entryCount.toLocaleString()} entries ·{' '}
                  {grfIndex.detectedEncoding})
                </span>
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={grfSearch}
                    onChange={(e) => setGrfSearch(e.target.value)}
                    placeholder="Filter e.g. poring.spr or prt_fild08"
                    className="w-full rounded border border-slate-700 bg-slate-900 py-1 pl-8 pr-2 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div className="max-h-48 divide-y divide-slate-800 overflow-y-auto rounded border border-slate-800">
                {filteredEntries.map((entry) => (
                  <div
                    key={entry.path}
                    className="flex items-center justify-between px-3 py-1.5 text-xs"
                  >
                    <span className="truncate font-mono text-slate-300">{entry.path}</span>
                    <button
                      type="button"
                      onClick={() => handleExtractFromGrf(entry)}
                      className="ml-2 shrink-0 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:border-amber-400"
                    >
                      Load &amp; Bind
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-200">Active Custom Overrides</h3>
                <button
                  type="button"
                  onClick={onResetAssets}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-amber-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset to Fallback
                </button>
              </div>
              {customAssets.size === 0 && customGats.size === 0 ? (
                <p className="text-xs text-slate-400">
                  Using built-in processed pixel-art sprites and Prontera maps.
                </p>
              ) : (
                <ul className="space-y-1 font-mono text-xs text-emerald-300">
                  {Array.from(customAssets.values()).map((a) => (
                    <li key={a.key}>
                      {a.key} ← {a.sourceName} ({a.frames.length} frames)
                    </li>
                  ))}
                  {Array.from(customGats.values()).map((g) => (
                    <li key={g.mapId}>
                      gat:{g.mapId} ← {g.sourceName} ({g.width}×{g.height})
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4">
              <h3 className="mb-2 text-xs font-bold text-slate-200">
                Format Compatibility &amp; Blockers
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-400">
                {unsupportedFormats.map((u) => (
                  <li key={u.format}>
                    <strong className="font-mono text-amber-300">{u.format}</strong> — {u.reason}
                  </li>
                ))}
                {diagnostics.map((d, idx) => (
                  <li key={idx} className="text-amber-200">
                    {d}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

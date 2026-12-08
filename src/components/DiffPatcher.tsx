import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { ClientArchiveItem, DiffPatchEntry, ParsedDiffFile } from '../types';
import {
  applyPatchesToBinary,
  formatBytes,
  parseDiffText,
  toHexByte,
} from '../utils/diffPatcher';

interface DiffPatcherProps {
  availableDiffs: ClientArchiveItem[];
  initialDiffPath: string | null;
}

export const DiffPatcher: React.FC<DiffPatcherProps> = ({
  availableDiffs,
  initialDiffPath,
}) => {
  const [selectedDiffPath, setSelectedDiffPath] = useState<string>(
    initialDiffPath || availableDiffs[0]?.relativePath || ''
  );
  const [parsedDiff, setParsedDiff] = useState<ParsedDiffFile | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);

  const [selectedPatchIds, setSelectedPatchIds] = useState<Set<string>>(new Set());
  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [patchSearch, setPatchSearch] = useState<string>('');
  const [inspectedPatch, setInspectedPatch] = useState<DiffPatchEntry | null>(null);

  const [exeFileName, setExeFileName] = useState<string | null>(null);
  const [exeBuffer, setExeBuffer] = useState<Uint8Array | null>(null);
  const [forceApply, setForceApply] = useState<boolean>(false);
  const [patchResultMsg, setPatchResultMsg] = useState<{
    type: 'success' | 'warning';
    text: string;
    mismatches?: Array<{
      patchLabel: string;
      offsetHex: string;
      expected: number;
      actual: number | null;
    }>;
  } | null>(null);

  useEffect(() => {
    if (initialDiffPath) {
      setSelectedDiffPath(initialDiffPath);
    } else if (!selectedDiffPath && availableDiffs.length > 0) {
      setSelectedDiffPath(availableDiffs[0].relativePath);
    }
  }, [initialDiffPath, availableDiffs, selectedDiffPath]);

  useEffect(() => {
    if (!selectedDiffPath || selectedDiffPath.startsWith('local:')) return;
    let cancelled = false;
    setLoadingDiff(true);
    setDiffError(null);
    setPatchResultMsg(null);

    fetch(`/api/diff?path=${encodeURIComponent(selectedDiffPath)}`)
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load .diff file');
        return res.json() as Promise<ParsedDiffFile>;
      })
      .then((data) => {
        if (cancelled) return;
        setParsedDiff(data);
        setSelectedPatchIds(new Set());
        setActiveCategory('ALL');
        setInspectedPatch(data.patches[0] || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setDiffError(err instanceof Error ? err.message : 'Unable to load .diff');
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDiffPath]);

  const categories = useMemo(() => {
    if (!parsedDiff) return [];
    const counts = new Map<string, number>();
    for (const p of parsedDiff.patches) {
      counts.set(p.category, (counts.get(p.category) || 0) + 1);
    }
    return Array.from(counts.entries());
  }, [parsedDiff]);

  const visiblePatches = useMemo(() => {
    if (!parsedDiff) return [];
    const q = patchSearch.trim().toLowerCase();
    return parsedDiff.patches.filter((p) => {
      if (activeCategory !== 'ALL' && p.category !== activeCategory) return false;
      if (!q) return true;
      return (
        p.label.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.rawName.toLowerCase().includes(q)
      );
    });
  }, [parsedDiff, activeCategory, patchSearch]);

  const togglePatch = (patch: DiffPatchEntry) => {
    setSelectedPatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(patch.id)) {
        next.delete(patch.id);
      } else {
        if (patch.groupId && parsedDiff) {
          for (const other of parsedDiff.patches) {
            if (other.groupId === patch.groupId && other.id !== patch.id) {
              next.delete(other.id);
            }
          }
        }
        next.add(patch.id);
      }
      return next;
    });
    setInspectedPatch(patch);
    setPatchResultMsg(null);
  };

  const selectRecommended = () => {
    if (!parsedDiff) return;
    const next = new Set<string>();
    const usedGroups = new Set<string>();
    for (const patch of parsedDiff.patches) {
      if (!patch.recommended) continue;
      if (patch.groupId) {
        if (usedGroups.has(patch.groupId)) continue;
        usedGroups.add(patch.groupId);
      }
      next.add(patch.id);
    }
    setSelectedPatchIds(next);
    setPatchResultMsg(null);
  };

  const clearSelection = () => {
    setSelectedPatchIds(new Set());
    setPatchResultMsg(null);
  };

  const handleUploadCustomDiff = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseDiffText(file.name, text);
    setSelectedDiffPath(`local:${file.name}`);
    setParsedDiff(parsed);
    setSelectedPatchIds(new Set());
    setActiveCategory('ALL');
    setInspectedPatch(parsed.patches[0] || null);
    setPatchResultMsg(null);
  };

  const handleUploadExe = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    setExeFileName(file.name);
    setExeBuffer(buf);
    setPatchResultMsg(null);
  };

  const handleApplyAndDownload = () => {
    if (!parsedDiff || !exeBuffer || !exeFileName) return;
    const selected = parsedDiff.patches.filter((p) => selectedPatchIds.has(p.id));
    if (selected.length === 0) return;

    const result = applyPatchesToBinary(exeBuffer, selected, forceApply);
    if (result.mismatches.length > 0 && !forceApply && result.appliedPatches === 0) {
      setPatchResultMsg({
        type: 'warning',
        text: `Byte verification failed (${result.mismatches.length} mismatching byte offsets). Make sure your .exe matches OCRC ${parsedDiff.ocrc} or enable Force Apply.`,
        mismatches: result.mismatches.slice(0, 10),
      });
      return;
    }

    const blob = new Blob([new Uint8Array(result.patchedBuffer)], {
      type: 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const outName = exeFileName.replace(/\.exe$/i, '') + '_patched.exe';
    link.href = url;
    link.download = outName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    setPatchResultMsg({
      type: result.mismatches.length > 0 ? 'warning' : 'success',
      text: `Downloaded ${outName} — applied ${result.appliedPatches}/${selected.length} patches (${result.appliedBytes} bytes modified)${
        result.mismatches.length > 0
          ? ` with ${result.mismatches.length} byte mismatch warning(s).`
          : '.'
      }`,
      mismatches: result.mismatches.slice(0, 10),
    });
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Select Repository .diff Script or Upload Custom .diff
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedDiffPath}
                onChange={(e) => setSelectedDiffPath(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {availableDiffs.map((d) => (
                  <option key={d.relativePath} value={d.relativePath}>
                    {d.name} ({d.relativePath})
                  </option>
                ))}
                {selectedDiffPath.startsWith('local:') && (
                  <option value={selectedDiffPath}>{parsedDiff?.name} (Uploaded)</option>
                )}
              </select>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500">
                <Upload className="h-3.5 w-3.5" />
                Load Custom .diff
                <input
                  type="file"
                  accept=".diff,.txt"
                  onChange={handleUploadCustomDiff}
                  className="hidden"
                />
              </label>

              {parsedDiff && !selectedDiffPath.startsWith('local:') && (
                <a
                  href={`/api/download?path=${encodeURIComponent(parsedDiff.relativePath)}`}
                  download={parsedDiff.name}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-slate-500"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .diff
                </a>
              )}
            </div>
          </div>

          {parsedDiff && (
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-slate-300">
              {parsedDiff.blurb && (
                <span className="rounded bg-slate-950 px-2.5 py-1 text-sky-300">
                  {parsedDiff.blurb}
                </span>
              )}
              {parsedDiff.ocrc && (
                <span className="rounded bg-slate-950 px-2.5 py-1 text-amber-300">
                  OCRC: {parsedDiff.ocrc}
                </span>
              )}
              <span className="rounded bg-slate-950 px-2.5 py-1 text-slate-400">
                {parsedDiff.patches.length} patches • {parsedDiff.totalByteChanges} byte edits
              </span>
            </div>
          )}
        </div>
      </section>

      {diffError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200">
          {diffError}
        </div>
      )}

      {loadingDiff ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-12 text-center text-sm text-slate-400">
          Parsing diff patch table...
        </div>
      ) : (
        parsedDiff && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveCategory('ALL')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        activeCategory === 'ALL'
                          ? 'bg-sky-500 text-slate-950'
                          : 'bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      All ({parsedDiff.patches.length})
                    </button>
                    {categories.map(([cat, count]) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          activeCategory === cat
                            ? 'bg-sky-500 text-slate-950'
                            : 'bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        [{cat}] ({count})
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={patchSearch}
                      onChange={(e) => setPatchSearch(e.target.value)}
                      placeholder="Filter patches (e.g. Zoom, Aura, Multiple GRFs, Slots)..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={selectRecommended}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Select Recommended
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600"
                  >
                    Clear ({selectedPatchIds.size})
                  </button>
                </div>
              </div>

              <div className="max-h-[540px] divide-y divide-slate-800/80 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/50">
                {visiblePatches.map((patch) => {
                  const checked = selectedPatchIds.has(patch.id);
                  const isInspected = inspectedPatch?.id === patch.id;
                  return (
                    <div
                      key={patch.id}
                      onClick={() => setInspectedPatch(patch)}
                      className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition ${
                        isInspected ? 'bg-slate-800/80' : 'hover:bg-slate-900'
                      }`}
                    >
                      <label
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type={patch.groupId ? 'radio' : 'checkbox'}
                          name={patch.groupId || undefined}
                          checked={checked}
                          onChange={() => togglePatch(patch)}
                          className="h-4 w-4 accent-sky-500"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                              {patch.category}
                            </span>
                            {patch.groupId && (
                              <span className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                                Group {patch.groupId.split(':')[1]}
                              </span>
                            )}
                            <span className="text-sm font-medium text-slate-100">
                              {patch.label}
                            </span>
                          </div>
                        </div>
                      </label>

                      <span className="shrink-0 font-mono text-xs text-slate-500">
                        {patch.bytes.length} byte{patch.bytes.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4 lg:col-span-5">
              <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Cpu className="h-4 w-4 text-sky-400" />
                  <span>Browser Binary Patcher (.exe)</span>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">
                  Extract an un-diffed <code className="text-slate-300">Sakexe.exe</code> locally,
                  upload it here, select your patches on the left, and download the patched
                  executable directly in your browser.
                </p>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500">
                    <Upload className="h-3.5 w-3.5 text-sky-400" />
                    {exeFileName ? `Loaded: ${exeFileName}` : 'Choose Un-Diffed .exe'}
                    <input
                      type="file"
                      accept=".exe,.bin"
                      onChange={handleUploadExe}
                      className="hidden"
                    />
                  </label>
                  {exeBuffer && (
                    <span className="font-mono text-xs text-slate-400">
                      {formatBytes(exeBuffer.byteLength)}
                    </span>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={forceApply}
                    onChange={(e) => setForceApply(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  Force apply patches even if original byte check differs
                </label>

                <button
                  type="button"
                  disabled={!exeBuffer || selectedPatchIds.size === 0}
                  onClick={handleApplyAndDownload}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                >
                  <Download className="h-4 w-4" />
                  Apply {selectedPatchIds.size} Patch{selectedPatchIds.size === 1 ? '' : 'es'} &amp;
                  Download .exe
                </button>

                {patchResultMsg && (
                  <div
                    className={`space-y-2 rounded-lg border p-3 text-xs ${
                      patchResultMsg.type === 'success'
                        ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                        : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {patchResultMsg.type === 'success' ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      )}
                      <span>{patchResultMsg.text}</span>
                    </div>
                    {patchResultMsg.mismatches && patchResultMsg.mismatches.length > 0 && (
                      <div className="max-h-28 overflow-y-auto rounded bg-slate-950/70 p-2 font-mono text-[11px] text-amber-300">
                        {patchResultMsg.mismatches.map((m, idx) => (
                          <div key={idx}>
                            {m.offsetHex}: expected 0x{toHexByte(m.expected)}, found{' '}
                            {m.actual === null ? 'EOF' : `0x${toHexByte(m.actual)}`} ({m.patchLabel})
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <FileCode2 className="h-4 w-4 text-emerald-400" />
                    <span>Hex Byte Inspector</span>
                  </div>
                  {inspectedPatch && (
                    <span className="font-mono text-xs text-slate-400">
                      {inspectedPatch.bytes.length} offsets
                    </span>
                  )}
                </div>

                {inspectedPatch ? (
                  <div className="space-y-3">
                    <div className="rounded-lg bg-slate-950 p-2.5">
                      <div className="text-xs font-medium text-slate-200">
                        {inspectedPatch.label}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {inspectedPatch.rawName}
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">
                      <table className="w-full text-left font-mono text-xs">
                        <thead className="sticky top-0 bg-slate-900 text-slate-400">
                          <tr>
                            <th className="px-3 py-2">Offset</th>
                            <th className="px-3 py-2">Original</th>
                            <th className="px-3 py-2">Patched</th>
                            {exeBuffer && <th className="px-3 py-2">Loaded EXE</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {inspectedPatch.bytes.slice(0, 120).map((b, idx) => {
                            const loadedByte =
                              exeBuffer && b.offsetDec < exeBuffer.length
                                ? exeBuffer[b.offsetDec]
                                : null;
                            const matches = loadedByte !== null && loadedByte === b.oldByte;
                            return (
                              <tr key={`${b.offsetHex}-${idx}`} className="text-slate-300">
                                <td className="px-3 py-1.5 text-sky-300">{b.offsetHex}</td>
                                <td className="px-3 py-1.5 text-slate-400">
                                  0x{toHexByte(b.oldByte)} ({b.oldByte})
                                </td>
                                <td className="px-3 py-1.5 text-emerald-300">
                                  0x{toHexByte(b.newByte)} ({b.newByte})
                                </td>
                                {exeBuffer && (
                                  <td
                                    className={`px-3 py-1.5 ${
                                      matches ? 'text-emerald-400' : 'text-amber-400'
                                    }`}
                                  >
                                    {loadedByte === null
                                      ? 'EOF'
                                      : `0x${toHexByte(loadedByte)}`}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {inspectedPatch.bytes.length > 120 && (
                        <div className="border-t border-slate-800 p-2 text-center font-mono text-[11px] text-slate-500">
                          Showing first 120 of {inspectedPatch.bytes.length} byte edits
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Click any patch on the left to inspect its byte offsets.
                  </p>
                )}
              </div>
            </div>
          </div>
        )
      )}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  Archive,
  Calendar,
  Download,
  FileCode2,
  Filter,
  Package,
  Search,
  Wrench,
} from 'lucide-react';
import type { ClientArchiveItem, ClientCategory } from '../types';
import { formatBytes } from '../utils/diffPatcher';

interface ArchiveBrowserProps {
  items: ClientArchiveItem[];
  loading: boolean;
  onInspectDiff: (relativePath: string) => void;
}

const CATEGORIES: Array<{ id: 'ALL' | ClientCategory; label: string }> = [
  { id: 'ALL', label: 'All Clients' },
  { id: 'Ragexe', label: 'Ragexe' },
  { id: 'RagexeRE', label: 'RagexeRE' },
  { id: 'Sakexe/Hexed', label: 'Sakexe (Hexed)' },
  { id: 'Sakexe/Un-Hexed', label: 'Sakexe (Un-Hexed)' },
  { id: 'XRay', label: 'XRay' },
  { id: 'Patcher', label: 'NEMO-TH' },
];

export const ArchiveBrowser: React.FC<ArchiveBrowserProps> = ({
  items,
  loading,
  onInspectDiff,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | ClientCategory>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'name'>('newest');

  const nemoTool = useMemo(
    () => items.find((i) => i.relativePath === 'NEMO-TH.rar') ?? null,
    [items]
  );

  const years = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) continue;
      if (item.year && item.year !== 'Tool') set.add(item.year);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [items, selectedCategory]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: items.length };
    for (const item of items) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) return false;
      if (selectedYear !== 'ALL' && item.year !== selectedYear) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.packetVer && item.packetVer.toLowerCase().includes(q)) ||
        (item.notes && item.notes.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (sortOrder === 'name') return a.name.localeCompare(b.name);
      const da = a.date || a.year;
      const db = b.date || b.year;
      if (sortOrder === 'newest') return db.localeCompare(da) || b.name.localeCompare(a.name);
      return da.localeCompare(db) || a.name.localeCompare(b.name);
    });
  }, [items, selectedCategory, selectedYear, searchQuery, sortOrder]);

  const handleCategoryChange = (cat: 'ALL' | ClientCategory) => {
    setSelectedCategory(cat);
    setSelectedYear('ALL');
  };

  return (
    <div className="space-y-6">
      {nemoTool && (
        <section className="rounded-xl border border-amber-500/30 bg-gradient-to-r from-amber-950/40 via-slate-900 to-slate-900 p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-400">
                <Wrench className="h-4 w-4" />
                <span>Featured Patcher • Thai Translation</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-100">
                N.E.M.O. Diff Patcher (TH Translation) — {nemoTool.name}
              </h2>
              <p className="max-w-2xl text-sm text-slate-300">
                Official NEMO client patcher by NEO with Thai translation for key patch options,
                bundled for patching un-diffed Ragexe, RagexeRE, and Sakexe binaries.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-mono text-xs text-slate-400">
                {formatBytes(nemoTool.sizeBytes)}
              </span>
              <a
                href={`/api/download?path=${encodeURIComponent(nemoTool.relativePath)}`}
                download={nemoTool.name}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400"
              >
                <Download className="h-4 w-4" />
                Download NEMO-TH.rar
              </a>
            </div>
          </div>
        </section>
      )}

      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id;
            const count = categoryCounts[cat.id] || 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleCategoryChange(cat.id)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span>{cat.label}</span>
                <span className="font-mono text-xs opacity-75">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by client filename, date (2012-04-10), PACKETVER, slots..."
              className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-3">
            <Calendar className="h-4 w-4 shrink-0 text-slate-500" />
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              aria-label="Filter by year"
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="ALL">All Years ({years.length})</option>
              {years.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 md:col-span-3">
            <Filter className="h-4 w-4 shrink-0 text-slate-500" />
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'name')}
              aria-label="Sort order"
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="newest">Date: Newest First</option>
              <option value="oldest">Date: Oldest First</option>
              <option value="name">Filename (A–Z)</option>
            </select>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-3 text-xs text-slate-400">
          <span>
            Showing <strong className="text-slate-200">{filteredItems.length}</strong> of{' '}
            {items.length} files
          </span>
          <span className="hidden sm:inline">Direct download from repository archives</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-sm text-slate-400">
            Scanning client archive repository...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-400">
            No client archives matched your filters.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 px-4 py-3 transition hover:bg-slate-900/90 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.ext === '.diff' ? (
                      <FileCode2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : item.category === 'Patcher' ? (
                      <Wrench className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Archive className="h-4 w-4 shrink-0 text-sky-400" />
                    )}
                    <span className="truncate font-mono text-sm font-medium text-slate-100">
                      {item.name}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300">
                      {item.category}
                    </span>
                    {item.loginBg && (
                      <span className="rounded bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-indigo-300">
                        {item.loginBg} BG
                      </span>
                    )}
                    {item.slots && (
                      <span className="rounded bg-purple-500/15 px-2 py-0.5 text-xs font-medium text-purple-300">
                        {item.slots}
                      </span>
                    )}
                    {item.packetVer && (
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-xs text-emerald-300">
                        {item.packetVer}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span className="truncate font-mono text-slate-500">{item.relativePath}</span>
                    {item.notes && <span className="text-slate-300">• {item.notes}</span>}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-400">
                    <Package className="h-3.5 w-3.5 text-slate-500" />
                    {formatBytes(item.sizeBytes)}
                  </span>

                  {item.ext === '.diff' && (
                    <button
                      type="button"
                      onClick={() => onInspectDiff(item.relativePath)}
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                    >
                      Open in Diff Patcher
                    </button>
                  )}

                  <a
                    href={`/api/download?path=${encodeURIComponent(item.relativePath)}`}
                    download={item.name}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:border-sky-500 hover:bg-sky-500/20 hover:text-sky-200"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

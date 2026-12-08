import React, { useState } from 'react';
import { BookOpen, Info } from 'lucide-react';
import type { GuideDoc } from '../types';

interface GuidesViewProps {
  guides: GuideDoc[];
}

export const GuidesView: React.FC<GuidesViewProps> = ({ guides }) => {
  const [activeId, setActiveId] = useState<string>(guides[0]?.id || 'main');
  const activeGuide = guides.find((g) => g.id === activeId) || guides[0];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-sky-400">
            Login Background Codes
          </div>
          <ul className="mt-2 space-y-1 text-sm text-slate-300">
            <li>
              <code className="font-mono text-amber-300">O</code> — Use OLD Login Background
            </li>
            <li>
              <code className="font-mono text-amber-300">N</code> — Use NEW Login Background
            </li>
            <li>
              <code className="font-mono text-amber-300">B</code> — Use BLACK Login Background
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            PACKETVER Reference
          </div>
          <ul className="mt-2 space-y-1 text-sm text-slate-300">
            <li>
              <code className="font-mono text-emerald-300">2007 Sakexe</code> — PACKETVER 7
            </li>
            <li>
              <code className="font-mono text-emerald-300">2008–2009 Sakexe / RE</code> — PACKETVER 9
            </li>
            <li>
              <code className="font-mono text-emerald-300">2008-09-10+</code> — eA Trunk 13293+ /
              Stable 14287+
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-purple-400">
            RE XRay Quick Setup
          </div>
          <ul className="mt-2 space-y-1 text-sm text-slate-300">
            <li>Rename <code className="font-mono text-slate-200">sclientinfo.xml</code> → <code className="font-mono text-slate-200">clientinfo.xml</code></li>
            <li>Add <code className="font-mono text-slate-200">rdata.grf</code> in <code className="font-mono text-slate-200">DATA.INI</code></li>
            <li>Check <code className="font-mono text-slate-200">packet_db_ver</code> in <code className="font-mono text-slate-200">packet_db.txt</code></li>
          </ul>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900 px-4 py-3">
          <BookOpen className="mr-1 h-4 w-4 text-sky-400" />
          {guides.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setActiveId(g.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeGuide?.id === g.id
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-slate-950 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {g.title}
            </button>
          ))}
        </div>

        {activeGuide ? (
          <div className="p-5">
            <div className="mb-3 flex items-center gap-2 text-xs text-slate-400">
              <Info className="h-3.5 w-3.5 text-slate-500" />
              <span className="font-mono">{activeGuide.path}</span>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-950 p-4 font-sans text-sm leading-relaxed text-slate-200">
              {activeGuide.content}
            </pre>
          </div>
        ) : (
          <div className="p-8 text-center text-sm text-slate-400">No documentation found.</div>
        )}
      </div>
    </div>
  );
};

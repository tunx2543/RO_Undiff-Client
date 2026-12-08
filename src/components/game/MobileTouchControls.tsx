import React, { useRef, useState } from 'react';
import { Hand, Heart, Sparkles, Swords } from 'lucide-react';
import type { SkillDef } from '../../ro/types';

interface MobileTouchControlsProps {
  touchVectorRef: React.MutableRefObject<{ x: number; y: number }>;
  skills: SkillDef[];
  potionCount: number;
  onAttack: () => void;
  onCastSkill: (skillId: string) => void;
  onUsePotion: () => void;
  onInteractOrPickup: () => void;
}

export const MobileTouchControls: React.FC<MobileTouchControlsProps> = ({
  touchVectorRef,
  skills,
  potionCount,
  onAttack,
  onCastSkill,
  onUsePotion,
  onInteractOrPickup,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const activePointerId = useRef<number | null>(null);

  const updateStick = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxRadius = rect.width * 0.36;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 4 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 4 ? Math.sin(angle) * clamped : 0;
    setKnobOffset({ x: kx, y: ky });

    if (dist > 8) {
      touchVectorRef.current = { x: dx / dist, y: dy / dist };
    } else {
      touchVectorRef.current = { x: 0, y: 0 };
    }
  };

  const resetStick = () => {
    activePointerId.current = null;
    setKnobOffset({ x: 0, y: 0 });
    touchVectorRef.current = { x: 0, y: 0 };
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-30 flex items-end justify-between px-3 sm:px-6">
      {/* Left-hand virtual 8-way D-Pad */}
      <div
        ref={padRef}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          activePointerId.current = e.pointerId;
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (activePointerId.current !== e.pointerId) return;
          updateStick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (activePointerId.current === e.pointerId) resetStick();
        }}
        onPointerCancel={resetStick}
        className="pointer-events-auto relative flex h-28 w-28 touch-none select-none items-center justify-center rounded-full border border-slate-600/70 bg-slate-950/65 shadow-xl backdrop-blur-sm"
      >
        <div className="h-16 w-16 rounded-full border border-slate-700/60" />
        <div
          className="absolute h-11 w-11 rounded-full border border-amber-400/80 bg-amber-500/85 shadow-lg"
          style={{
            transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)`,
          }}
        />
      </div>

      {/* Right-hand thumb action buttons */}
      <div className="pointer-events-auto flex flex-col items-end gap-2 select-none">
        <div className="flex items-center gap-2">
          {skills.slice(0, 2).map((sk) => (
            <button
              key={sk.id}
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onCastSkill(sk.id);
              }}
              className="flex min-h-[46px] min-w-[46px] items-center justify-center gap-1 rounded-full border border-sky-400/60 bg-slate-950/80 px-3 text-[11px] font-bold text-sky-200 shadow-lg backdrop-blur active:scale-95"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-400" />
              <span>{sk.name.split(' ')[0]}</span>
            </button>
          ))}
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onUsePotion();
            }}
            className="flex min-h-[46px] min-w-[46px] items-center justify-center gap-1 rounded-full border border-emerald-400/60 bg-slate-950/80 px-3 text-[11px] font-bold text-emerald-200 shadow-lg backdrop-blur active:scale-95 tabular-nums"
          >
            <Heart className="h-3.5 w-3.5 text-emerald-400" />
            <span>{potionCount}</span>
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onInteractOrPickup();
            }}
            className="flex min-h-[48px] min-w-[48px] items-center justify-center gap-1 rounded-full border border-slate-600 bg-slate-900/85 px-3 text-xs font-bold text-slate-100 shadow-lg backdrop-blur active:scale-95"
          >
            <Hand className="h-4 w-4 text-amber-300" />
            <span>Act</span>
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onAttack();
            }}
            className="flex min-h-[56px] min-w-[56px] items-center justify-center rounded-full border-2 border-amber-300 bg-amber-500 text-slate-950 shadow-xl active:scale-95"
            aria-label="Attack"
          >
            <Swords className="h-6 w-6" />
          </button>
        </div>
      </div>
    </div>
  );
};

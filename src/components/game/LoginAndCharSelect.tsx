import React, { useState } from 'react';
import {
  Archive,
  FileText,
  FolderOpen,
  KeyRound,
  LogOut,
  Plus,
  Server,
  Shield,
  Trash2,
  User,
  UserPlus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  AccountProfile,
  CharacterData,
  ServerConfigSnapshot,
  ServerMode,
} from '../../ro/types';

interface LoginAndCharSelectProps {
  account: AccountProfile | null;
  characters: CharacterData[];
  offlineMode: boolean;
  onToggleOffline: (offline: boolean) => void;
  initialUsername: string;
  serverConfig: ServerConfigSnapshot;
  onSwitchServerMode: (mode: ServerMode) => Promise<void>;
  onLogin: (username: string, password: string, isRegister: boolean) => Promise<void>;
  onLogout: () => void;
  onCreateCharacter: (slot: number, name: string, hairColor: string) => Promise<void>;
  onSelectCharacter: (char: CharacterData) => void;
  onDeleteCharacter: (charId: string) => Promise<void>;
  onOpenAssetImporter: () => void;
  onOpenArchiveTool: () => void;
  onOpenCompatReport: () => void;
}

const HAIR_COLORS = [
  { id: 'chestnut', label: 'Chestnut', swatch: '#8b4513' },
  { id: 'crimson', label: 'Crimson', swatch: '#b91c1c' },
  { id: 'cobalt', label: 'Cobalt', swatch: '#1d4ed8' },
  { id: 'gold', label: 'Blonde', swatch: '#d97706' },
];

export const LoginAndCharSelect: React.FC<LoginAndCharSelectProps> = ({
  account,
  characters,
  offlineMode,
  onToggleOffline,
  initialUsername,
  serverConfig,
  onSwitchServerMode,
  onLogin,
  onLogout,
  onCreateCharacter,
  onSelectCharacter,
  onDeleteCharacter,
  onOpenAssetImporter,
  onOpenArchiveTool,
  onOpenCompatReport,
}) => {
  const [username, setUsername] = useState(initialUsername || '');
  const [password, setPassword] = useState('');
  const [isRegister, setIsRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [creatingSlot, setCreatingSlot] = useState<number | null>(null);
  const [newCharName, setNewCharName] = useState('');
  const [hairColor, setHairColor] = useState('chestnut');

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      setErrMsg('Please enter an adventurer account username.');
      return;
    }
    if (!offlineMode && password.length < 6) {
      setErrMsg('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    setErrMsg(null);
    try {
      await onLogin(username.trim(), password, isRegister);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingSlot === null) return;
    if (newCharName.trim().length < 2) {
      setErrMsg('Character name must be at least 2 characters.');
      return;
    }
    setBusy(true);
    setErrMsg(null);
    try {
      await onCreateCharacter(creatingSlot, newCharName.trim(), hairColor);
      setCreatingSlot(null);
      setNewCharName('');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not create character');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="relative flex min-h-screen flex-col justify-between bg-slate-950 text-slate-100"
      style={{
        backgroundImage:
          'linear-gradient(to bottom, rgba(15, 23, 42, 0.72), rgba(15, 23, 42, 0.94)), url(/api/assets/maps/prontera.png)',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <header className="border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 shrink-0 text-amber-400" />
            <span className="font-display text-base font-bold tracking-wide text-slate-100 whitespace-nowrap sm:text-lg">
              Ragnarok Online · Browser Edition
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenCompatReport}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:border-emerald-400 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              Compatibility Report
            </button>
            <button
              type="button"
              onClick={onOpenAssetImporter}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400 whitespace-nowrap"
            >
              <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
              GRF &amp; Asset Loader
            </button>
            <button
              type="button"
              onClick={onOpenArchiveTool}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-sky-400 whitespace-nowrap"
            >
              <Archive className="h-3.5 w-3.5 text-sky-400" />
              Client Archives
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-4 py-8 sm:px-6">
        {!account ? (
          <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900/95 p-6 shadow-2xl backdrop-blur-md sm:p-8">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-display text-2xl font-bold text-slate-100">
                Enter Rune-Midgard
              </h1>
              <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                {serverConfig.mode === 'pre-renewal' ? 'Pre-Renewal' : 'Renewal'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-400">
              {serverConfig.label} · {serverConfig.packetVerLabel}
            </p>

            {!offlineMode && (
              <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegister(false);
                    setErrMsg(null);
                  }}
                  className={`rounded-md py-1.5 text-xs font-bold transition ${
                    !isRegister
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRegister(true);
                    setErrMsg(null);
                  }}
                  className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-bold transition ${
                    isRegister
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Create Account
                </button>
              </div>
            )}

            {errMsg && (
              <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                {errMsg}
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  Account Username
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username (min 2 chars)"
                    maxLength={24}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              {!offlineMode && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    Password
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      maxLength={64}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  {offlineMode ? (
                    <WifiOff className="h-4 w-4 text-amber-400" />
                  ) : (
                    <Wifi className="h-4 w-4 text-emerald-400" />
                  )}
                  <span>
                    {offlineMode
                      ? 'Offline Single-Player (IndexedDB)'
                      : 'Authoritative Node Server (Live Map)'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onToggleOffline(!offlineMode);
                    setErrMsg(null);
                  }}
                  className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  Switch
                </button>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                {busy
                  ? 'Connecting...'
                  : offlineMode
                    ? 'Play Offline'
                    : isRegister
                      ? 'Register & Connect'
                      : 'Connect to Server'}
              </button>
            </form>
          </div>
        ) : (
          <div className="w-full space-y-5 rounded-xl border border-slate-800 bg-slate-900/95 p-6 shadow-2xl backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-100">
                  Character Selection
                </h1>
                <p className="text-xs text-slate-400">
                  Account: <span className="font-semibold text-slate-200">{account.username}</span>{' '}
                  · {offlineMode ? 'Offline IndexedDB' : `Authoritative Server (${serverConfig.mode})`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!offlineMode && (
                  <button
                    type="button"
                    onClick={() =>
                      onSwitchServerMode(
                        serverConfig.mode === 'pre-renewal' ? 'renewal' : 'pre-renewal'
                      )
                    }
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                  >
                    <Server className="h-3.5 w-3.5" />
                    Rules: {serverConfig.mode === 'pre-renewal' ? 'Pre-Renewal' : 'Renewal'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-slate-500"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Switch Account
                </button>
              </div>
            </div>

            {errMsg && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                {errMsg}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[0, 1, 2].map((slot) => {
                const char = characters.find((c) => c.slot === slot);
                if (!char) {
                  return (
                    <div
                      key={slot}
                      className="flex min-h-[250px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-5 text-center"
                    >
                      <p className="text-xs font-medium text-slate-400">Slot {slot + 1} · Empty</p>
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingSlot(slot);
                          setErrMsg(null);
                        }}
                        className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/25"
                      >
                        <Plus className="h-4 w-4" />
                        Create Character
                      </button>
                    </div>
                  );
                }

                const spriteUrl = `/api/assets/sprites/jobs/${char.job.toLowerCase()}_idle.png`;
                const MAP_LABELS: Record<string, string> = {
                  prt_fild08: 'Prontera South Field',
                  prontera: 'Prontera South Gate',
                  prt_sewb1: 'Prontera Culvert F1',
                  pay_dun00: 'Payon Cave F1',
                };
                const mapName = MAP_LABELS[char.mapId] || char.mapId;

                return (
                  <div
                    key={char.id}
                    className="flex min-h-[250px] flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/80 p-5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-bold text-slate-100">{char.name}</h2>
                        <p className="text-xs text-slate-400">
                          {char.job} · Base Lv.{char.baseLevel} · Job Lv.{char.jobLevel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteCharacter(char.id)}
                        title="Delete character"
                        className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-950/60 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="my-3 flex items-center justify-center">
                      <img
                        src={spriteUrl}
                        alt={char.name}
                        className="h-24 w-24 object-contain"
                      />
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between font-mono text-xs text-slate-300">
                        <span>{mapName}</span>
                        <span className="text-amber-400">{char.zeny.toLocaleString()} Z</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectCharacter(char)}
                        className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-amber-400"
                      >
                        Enter World
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {creatingSlot !== null && (
              <form
                onSubmit={handleCreateSubmit}
                className="space-y-4 rounded-xl border border-amber-500/40 bg-slate-950 p-5"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-100">
                    New Novice Character (Slot {creatingSlot + 1})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setCreatingSlot(null)}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Character Name
                    </label>
                    <input
                      type="text"
                      value={newCharName}
                      onChange={(e) => setNewCharName(e.target.value)}
                      placeholder="e.g. KafraHero"
                      maxLength={20}
                      autoFocus
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Hair Style Accent
                    </label>
                    <div className="flex items-center gap-2 pt-1">
                      {HAIR_COLORS.map((hc) => (
                        <button
                          key={hc.id}
                          type="button"
                          onClick={() => setHairColor(hc.id)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                            hairColor === hc.id
                              ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                              : 'border-slate-700 bg-slate-900 text-slate-400'
                          }`}
                        >
                          {hc.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[44px] rounded-lg bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400"
                  >
                    {busy ? 'Creating...' : 'Create Novice'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

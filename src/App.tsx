import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Backpack,
  BookOpen,
  FileCode2,
  FileText,
  FolderOpen,
  Gamepad2,
  Grid,
  Heart,
  LogOut,
  MessageSquare,
  Music,
  Save,
  ScrollText,
  Send,
  Shield,
  Sparkles,
  Swords,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ArchiveBrowser } from './components/ArchiveBrowser';
import { DiffPatcher } from './components/DiffPatcher';
import { GuidesView } from './components/GuidesView';
import { LoginAndCharSelect } from './components/game/LoginAndCharSelect';
import {
  PixiWorldCanvas,
  type ServerWorldVisualEvent,
  type WorldActionBridge,
} from './components/game/PixiWorldCanvas';
import { AssetImporterModal } from './components/game/AssetImporterModal';
import {
  CompatibilityReportModal,
  InventoryWindow,
  NpcDialogWindow,
  QuestsAndPartyModal,
  StatsSkillsWindow,
} from './components/game/RpgWindows';
import { MobileTouchControls } from './components/game/MobileTouchControls';
import {
  type ActiveBuff,
  addItemToInventory,
  applyDeathPenalty,
  attemptRefineEquipment,
  awardExperience,
  compoundCardIntoSlot,
  computeDerivedStats,
  getBaseExpRequired,
  getJobExpRequired,
  getStatUpgradeCost,
  promoteCharacterJob,
  removeItemFromInventory,
  updateQuestProgressOnKill,
} from './ro/engine/gameLogic';
import { getServerConfig, toPublicServerConfig } from './ro/serverConfig';
import {
  clearCustomAssets,
  createCharacterOfflineOrApi,
  deleteCharacterProgress,
  getAllCustomAssetOverrides,
  getAllCustomGatOverrides,
  getLastUsername,
  loadKafraStorage,
  loginOrRegisterAccount,
  saveCharacterOffline,
  saveCustomAssetOverride,
  saveCustomGatOverride,
  saveKafraStorageOffline,
} from './ro/storage';
import { soundFx } from './ro/audio';
import type {
  AccountProfile,
  CharacterData,
  CharacterStats,
  ChatMessage,
  CompatibilityReport,
  CustomGatOverride,
  CustomSpriteOverride,
  EquipmentLoadout,
  GameConfigPayload,
  GameScreen,
  GroundDrop,
  InventorySlot,
  ItemDef,
  JobClass,
  JobDef,
  MapDef,
  MapId,
  MapNpc,
  MapPortal,
  MobNetworkState,
  MonsterDef,
  PartyState,
  RemotePlayerState,
  ServerConfigSnapshot,
  ServerMode,
  SkillDef,
} from './ro/types';
import type { ClientArchiveItem, GuideDoc } from './types';

type ArchiveTabId = 'archive' | 'patcher' | 'guides';
type ActiveModal = 'inventory' | 'stats' | 'npc' | 'assets' | 'quests' | 'compat' | null;

const DEFAULT_SERVER_CONFIG = toPublicServerConfig(getServerConfig('pre-renewal'));

export function App() {
  const [screen, setScreen] = useState<GameScreen>('LOGIN');
  const [gameConfig, setGameConfig] = useState<GameConfigPayload | null>(null);
  const [serverConfig, setServerConfig] = useState<ServerConfigSnapshot>(DEFAULT_SERVER_CONFIG);
  const [compatReport, setCompatReport] = useState<CompatibilityReport | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  // Account & Character state (authToken kept in React state ONLY — never localStorage)
  const [offlineMode, setOfflineMode] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [initialUsername, setInitialUsername] = useState('');
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [characters, setCharacters] = useState<CharacterData[]>([]);
  const [activeChar, setActiveChar] = useState<CharacterData | null>(null);
  const [kafraStorage, setKafraStorage] = useState<InventorySlot[]>([]);
  const [activeBuffs, setActiveBuffs] = useState<ActiveBuff[]>([]);
  const [party, setParty] = useState<PartyState | null>(null);

  // Custom GRF / SPR / GAT overrides loaded from IndexedDB
  const [customAssets, setCustomAssets] = useState<Map<string, CustomSpriteOverride>>(new Map());
  const [customGats, setCustomGats] = useState<Map<string, CustomGatOverride>>(new Map());

  // World & UI state
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [activeNpc, setActiveNpc] = useState<MapNpc | null>(null);
  const [npcNotice, setNpcNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [serverMobs, setServerMobs] = useState<MobNetworkState[]>([]);
  const [groundDrops, setGroundDrops] = useState<GroundDrop[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<{
    name: string;
    hp: number;
    maxHp: number;
    level: number;
    element?: string;
  } | null>(null);
  const [eventLog, setEventLog] = useState<string[]>([
    'Welcome to Rune-Midgard. Click terrain or use WASD / D-Pad to explore.',
  ]);
  const [showGatOverlay, setShowGatOverlay] = useState(false);
  const [muted, setMuted] = useState(false);
  const [bgmEnabled, setBgmEnabled] = useState(true);
  const [touchPadEnabled, setTouchPadEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 900;
  });
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Real-Time Multiplayer & Chat state
  const [remotePlayers, setRemotePlayers] = useState<RemotePlayerState[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatScope, setChatScope] = useState<'map' | 'global'>('map');
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);

  // Preserved Archive Tool state
  const [archiveTab, setArchiveTab] = useState<ArchiveTabId>('archive');
  const [archiveItems, setArchiveItems] = useState<ClientArchiveItem[]>([]);
  const [archiveGuides, setArchiveGuides] = useState<GuideDoc[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [inspectedDiffPath, setInspectedDiffPath] = useState<string | null>(null);

  // Refs for PixiJS bridge & touch D-pad
  const touchVectorRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const worldBridgeRef = useRef<WorldActionBridge | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeCharRef = useRef<CharacterData | null>(null);
  activeCharRef.current = activeChar;
  const activeBuffsRef = useRef<ActiveBuff[]>([]);
  activeBuffsRef.current = activeBuffs;
  const serverConfigRef = useRef<ServerConfigSnapshot>(serverConfig);
  serverConfigRef.current = serverConfig;

  const authoritativeOnline = !offlineMode && Boolean(authToken);

  const logEvent = useCallback((msg: string) => {
    setEventLog((prev) => [msg, ...prev.slice(0, 14)]);
  }, []);

  // Load initial game databases, compatibility report, IndexedDB overrides, and saved username
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch('/api/game/config').then((r) => {
        if (!r.ok) throw new Error('Failed to load game configuration');
        return r.json() as Promise<GameConfigPayload>;
      }),
      fetch('/api/compatibility-report')
        .then((r) => (r.ok ? (r.json() as Promise<CompatibilityReport>) : null))
        .catch(() => null),
      getAllCustomAssetOverrides(),
      getAllCustomGatOverrides(),
      getLastUsername(),
    ])
      .then(([cfg, report, assetsList, gatsList, lastUser]) => {
        if (cancelled) return;
        setGameConfig(cfg);
        if (cfg.serverConfig) setServerConfig(cfg.serverConfig);
        if (report) setCompatReport(report);
        const assetMap = new Map<string, CustomSpriteOverride>();
        for (const a of assetsList) assetMap.set(a.key, a);
        setCustomAssets(assetMap);

        const gatMap = new Map<string, CustomGatOverride>();
        for (const g of gatsList) gatMap.set(g.mapId, g);
        setCustomGats(gatMap);

        if (lastUser) setInitialUsername(lastUser);
      })
      .catch((err) => {
        if (cancelled) return;
        setConfigError(err instanceof Error ? err.message : 'Unable to initialize game assets');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Lazy-load original Client Archive & Diff catalog when user visits ARCHIVE_TOOL
  useEffect(() => {
    if (screen !== 'ARCHIVE_TOOL' || archiveItems.length > 0) return;
    let cancelled = false;
    setArchiveLoading(true);
    Promise.all([
      fetch('/api/catalog').then((r) => r.json() as Promise<{ items: ClientArchiveItem[] }>),
      fetch('/api/guides').then((r) => r.json() as Promise<{ guides: GuideDoc[] }>),
    ])
      .then(([cat, guides]) => {
        if (cancelled) return;
        setArchiveItems(cat.items || []);
        setArchiveGuides(guides.guides || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setArchiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [screen, archiveItems.length]);

  // Indexed lookups
  const itemsById = useMemo(() => {
    const map = new Map<number, ItemDef>();
    for (const it of gameConfig?.items || []) map.set(it.id, it);
    return map;
  }, [gameConfig]);

  const monstersById = useMemo(() => {
    const map = new Map<number, MonsterDef>();
    for (const m of gameConfig?.monsters || []) map.set(m.id, m);
    return map;
  }, [gameConfig]);

  const jobsById = useMemo(() => {
    const map = new Map<JobClass, JobDef>();
    for (const j of gameConfig?.jobs || []) map.set(j.id, j);
    return map;
  }, [gameConfig]);

  const skillsById = useMemo(() => {
    const map = new Map<string, SkillDef>();
    for (const s of gameConfig?.skills || []) map.set(s.id, s);
    return map;
  }, [gameConfig]);

  const mapsById = useMemo(() => {
    const map = new Map<string, MapDef>();
    for (const m of gameConfig?.maps || []) map.set(m.id, m);
    return map;
  }, [gameConfig]);

  const currentMap: MapDef | null = useMemo(() => {
    if (!gameConfig || !activeChar) return null;
    return mapsById.get(activeChar.mapId) || gameConfig.maps[0] || null;
  }, [gameConfig, activeChar, mapsById]);

  const activeSkills: SkillDef[] = useMemo(() => {
    if (!activeChar) return [];
    const jobDef = jobsById.get(activeChar.job);
    const ids = Array.from(
      new Set([...(jobDef?.skills || []), ...Object.keys(activeChar.learnedSkills), 'NV_FIRSTAID'])
    );
    const all = ids
      .map((id) => skillsById.get(id))
      .filter((sk): sk is SkillDef => Boolean(sk));
    if (activeChar.job === 'Novice') return all;
    const classSkills = all.filter((s) => s.id !== 'NV_FIRSTAID');
    return classSkills.length > 0 ? classSkills : all;
  }, [activeChar, jobsById, skillsById]);

  // Dynamic Web Audio BGM by map theme
  useEffect(() => {
    soundFx.bgmEnabled = bgmEnabled;
    if (screen === 'PLAYING' && currentMap && bgmEnabled && !muted) {
      soundFx.startBgm(currentMap.bgmTheme);
    } else {
      soundFx.stopBgm();
    }
    return () => {
      soundFx.stopBgm();
    };
  }, [screen, currentMap?.id, currentMap?.bgmTheme, bgmEnabled, muted]);

  const sendWs = useCallback((payload: unknown): boolean => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  // Authoritative Real-Time Map Server WebSocket (/ws)
  useEffect(() => {
    if (screen !== 'PLAYING' || !activeChar?.id || !authoritativeOnline || !authToken) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setRemotePlayers([]);
      setServerMobs([]);
      setWsConnected(false);
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectWs = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        setWsConnected(true);
        const cur = activeCharRef.current;
        if (cur && authToken) {
          ws.send(
            JSON.stringify({
              type: 'player:join',
              token: authToken,
              charId: cur.id,
            })
          );
        }
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const pkt = JSON.parse(String(event.data)) as {
            type?: string;
            error?: string;
            mapId?: MapId;
            players?: RemotePlayerState[];
            player?: RemotePlayerState;
            mobs?: MobNetworkState[];
            drops?: GroundDrop[];
            drop?: GroundDrop;
            dropUid?: string;
            character?: CharacterData;
            buffs?: ActiveBuff[];
            eventMessage?: string;
            items?: InventorySlot[];
            noticeType?: 'success' | 'error';
            text?: string;
            level?: string;
            party?: PartyState | null;
            serverConfig?: ServerConfigSnapshot;
            socketId?: string;
            x?: number;
            y?: number;
            direction?: number;
            facingLeft?: boolean;
            hp?: number;
            maxHp?: number;
            ts?: number;
            message?: ChatMessage;
          } & Record<string, unknown>;

          if (pkt.type === 'auth:error') {
            logEvent(`Server auth error: ${pkt.error || 'Session expired'}`);
            return;
          }

          if (pkt.type === 'room:snapshot') {
            setRemotePlayers(Array.isArray(pkt.players) ? pkt.players : []);
            setServerMobs(Array.isArray(pkt.mobs) ? pkt.mobs : []);
            setGroundDrops(Array.isArray(pkt.drops) ? pkt.drops : []);
            if (pkt.serverConfig) setServerConfig(pkt.serverConfig);
            if ('party' in pkt) setParty(pkt.party || null);
          } else if (pkt.type === 'mob:sync' && Array.isArray(pkt.mobs)) {
            if (!pkt.mapId || pkt.mapId === activeCharRef.current?.mapId) {
              setServerMobs(pkt.mobs);
            }
          } else if (pkt.type === 'drop:spawned' && pkt.drop) {
            const spawned = pkt.drop;
            setGroundDrops((prev) =>
              prev.some((d) => d.uid === spawned.uid) ? prev : [...prev, spawned]
            );
          } else if (pkt.type === 'drop:removed' && pkt.dropUid) {
            setGroundDrops((prev) => prev.filter((d) => d.uid !== pkt.dropUid));
          } else if (
            pkt.type === 'combat:hit' ||
            pkt.type === 'combat:popup' ||
            pkt.type === 'combat:casting'
          ) {
            worldBridgeRef.current?.pushServerEvent(pkt as unknown as ServerWorldVisualEvent);
          } else if (pkt.type === 'char:sync' && pkt.character) {
            const synced = pkt.character;
            const prevChar = activeCharRef.current;
            if (
              prevChar &&
              prevChar.mapId === synced.mapId &&
              Math.hypot(synced.x - prevChar.x, synced.y - prevChar.y) > 2.5
            ) {
              worldBridgeRef.current?.syncPlayerCoords(synced.x, synced.y);
              soundFx.playWarp();
            }
            setActiveChar(synced);
            setCharacters((prev) => prev.map((c) => (c.id === synced.id ? synced : c)));
            if (Array.isArray(pkt.buffs)) {
              setActiveBuffs(pkt.buffs);
            }
            if (pkt.eventMessage) {
              if (pkt.eventMessage.includes('Level Up!')) {
                soundFx.playLevelUp();
                worldBridgeRef.current?.pushServerEvent({
                  type: 'combat:levelup',
                  x: synced.x,
                  y: synced.y,
                });
              }
              logEvent(pkt.eventMessage);
            }
          } else if (pkt.type === 'map:warped' && pkt.character) {
            const nextChar = pkt.character;
            setActiveChar(nextChar);
            setCharacters((prev) => prev.map((c) => (c.id === nextChar.id ? nextChar : c)));
            setRemotePlayers(Array.isArray(pkt.players) ? pkt.players : []);
            setServerMobs(Array.isArray(pkt.mobs) ? pkt.mobs : []);
            setGroundDrops(Array.isArray(pkt.drops) ? pkt.drops : []);
            setSelectedTarget(null);
            worldBridgeRef.current?.syncPlayerCoords(nextChar.x, nextChar.y);
            soundFx.playWarp();
            if (pkt.eventMessage) logEvent(pkt.eventMessage);
          } else if (pkt.type === 'storage:sync' && Array.isArray(pkt.items)) {
            setKafraStorage(pkt.items);
          } else if (pkt.type === 'npc:notice' && pkt.text) {
            setNpcNotice({ type: pkt.noticeType || 'success', text: pkt.text });
            if (pkt.text.includes('CLANG!') || pkt.text.includes('Compounded')) {
              soundFx.playRefineSuccess();
            } else if (pkt.text.includes('CRACK!')) {
              soundFx.playRefineFail();
            } else {
              soundFx.playPickup();
            }
            logEvent(pkt.text);
          } else if (pkt.type === 'party:state') {
            setParty(pkt.party || null);
          } else if (pkt.type === 'server:config' && pkt.serverConfig) {
            setServerConfig(pkt.serverConfig);
            logEvent(`Server switched to ${pkt.serverConfig.label} rules.`);
          } else if (pkt.type === 'server:notice' && pkt.text) {
            logEvent(pkt.text);
          } else if (pkt.type === 'player:joined' && pkt.player) {
            const joined = pkt.player;
            setRemotePlayers((prev) => [
              ...prev.filter((p) => p.socketId !== joined.socketId),
              joined,
            ]);
          } else if (pkt.type === 'player:moved' && pkt.socketId) {
            setRemotePlayers((prev) =>
              prev.map((p) =>
                p.socketId === pkt.socketId
                  ? {
                      ...p,
                      x: pkt.x ?? p.x,
                      y: pkt.y ?? p.y,
                      direction: pkt.direction ?? p.direction,
                      facingLeft: pkt.facingLeft ?? p.facingLeft,
                      hp: pkt.hp ?? p.hp,
                      maxHp: pkt.maxHp ?? p.maxHp,
                    }
                  : p
              )
            );
          } else if (pkt.type === 'player:action' && pkt.socketId) {
            setRemotePlayers((prev) =>
              prev.map((p) =>
                p.socketId === pkt.socketId
                  ? { ...p, lastActionAt: pkt.ts || Date.now() }
                  : p
              )
            );
          } else if (pkt.type === 'player:left' && pkt.socketId) {
            setRemotePlayers((prev) => prev.filter((p) => p.socketId !== pkt.socketId));
          } else if (pkt.type === 'chat:message' && pkt.message) {
            const chatMsg = pkt.message;
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === chatMsg.id)) return prev;
              return [...prev.slice(-45), chatMsg];
            });
          }
        } catch {
          // Ignore malformed WS packet
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        setWsConnected(false);
        if (!disposed) {
          reconnectTimer = setTimeout(connectWs, 1500);
        }
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setRemotePlayers([]);
      setServerMobs([]);
      setWsConnected(false);
    };
  }, [screen, activeChar?.id, authoritativeOnline, authToken, logEvent]);

  // Save helper (IndexedDB for offline mode, server auto-save sync notice for online mode)
  const persistCurrentChar = useCallback(
    async (charToSave?: CharacterData, announce = false) => {
      const target = charToSave || activeCharRef.current;
      if (!target) return;
      if (authoritativeOnline) {
        if (announce) {
          setSaveNotice('Server Auto-Synced');
          setTimeout(() => setSaveNotice(null), 2000);
        }
        return;
      }
      const res = await saveCharacterOffline(target);
      setCharacters((prev) =>
        prev.map((c) => (c.id === target.id ? { ...target, updatedAt: res.savedAt } : c))
      );
      if (announce) {
        setSaveNotice('Saved (Offline IndexedDB)');
        setTimeout(() => setSaveNotice(null), 2200);
      }
    },
    [authoritativeOnline]
  );

  // Offline Single-Player passive regen & IndexedDB auto-save (online mode uses server tick)
  useEffect(() => {
    if (screen !== 'PLAYING' || authoritativeOnline) return;

    const regenTimer = setInterval(() => {
      const now = Date.now();
      setActiveBuffs((prev) => {
        const filtered = prev.filter((b) => b.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
      setActiveChar((prev) => {
        if (!prev || prev.hp <= 0) return prev;
        if (prev.hp >= prev.maxHp && prev.sp >= prev.maxSp) return prev;
        const hpTick = Math.max(2, Math.floor(prev.maxHp * 0.02));
        const spTick = Math.max(1, Math.floor(prev.maxSp * 0.03));
        return {
          ...prev,
          hp: Math.min(prev.maxHp, prev.hp + hpTick),
          sp: Math.min(prev.maxSp, prev.sp + spTick),
        };
      });
    }, 3000);

    const saveTimer = setInterval(() => {
      if (activeCharRef.current) {
        persistCurrentChar(activeCharRef.current, false).catch(() => {});
      }
    }, 15000);

    return () => {
      clearInterval(regenTimer);
      clearInterval(saveTimer);
    };
  }, [screen, authoritativeOnline, persistCurrentChar]);

  // Account & Char Select handlers
  const handleLogin = async (username: string, password: string, isRegister: boolean) => {
    const res = await loginOrRegisterAccount({
      username,
      password,
      isRegister,
      offlineMode,
    });
    setAccount(res.account);
    setCharacters(res.characters);
    setAuthToken(res.token);
    const storageItems = await loadKafraStorage(res.account.id, offlineMode, res.token);
    setKafraStorage(storageItems);
    setScreen('CHAR_SELECT');
  };

  const handleLogout = () => {
    if (authToken && !offlineMode) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    soundFx.stopBgm();
    setAuthToken(null);
    setAccount(null);
    setCharacters([]);
    setActiveChar(null);
    setKafraStorage([]);
    setActiveBuffs([]);
    setParty(null);
    setServerMobs([]);
    setScreen('LOGIN');
  };

  const handleSwitchServerMode = async (mode: ServerMode) => {
    if (!offlineMode && authToken) {
      const res = await fetch('/api/server/mode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ mode }),
      });
      if (res.ok) {
        const data = (await res.json()) as { serverConfig: ServerConfigSnapshot };
        setServerConfig(data.serverConfig);
        return;
      }
    }
    setServerConfig(toPublicServerConfig(getServerConfig(mode)));
  };

  const handleCreateCharacter = async (slot: number, name: string, hairColor: string) => {
    if (!account) return;
    const created = await createCharacterOfflineOrApi(
      account,
      slot,
      name,
      hairColor,
      offlineMode,
      authToken
    );
    setCharacters((prev) =>
      [...prev.filter((c) => c.slot !== slot), created].sort((a, b) => a.slot - b.slot)
    );
  };

  const handleDeleteCharacter = async (charId: string) => {
    await deleteCharacterProgress(charId, offlineMode, authToken);
    setCharacters((prev) => prev.filter((c) => c.id !== charId));
  };

  const handleSelectCharacter = async (char: CharacterData) => {
    const derived = computeDerivedStats(char, itemsById, jobsById, [], serverConfig);
    const hydrated: CharacterData = {
      ...char,
      equipmentRefine: char.equipmentRefine || { weapon: 0, armor: 0, headgear: 0, accessory: 0 },
      equipmentCards: char.equipmentCards || { weapon: [], armor: [], headgear: [], accessory: [] },
      quests: char.quests || {},
      maxHp: derived.maxHp,
      maxSp: derived.maxSp,
      hp: Math.min(derived.maxHp, Math.max(1, char.hp)),
      sp: Math.min(derived.maxSp, char.sp),
    };
    setActiveChar(hydrated);
    setActiveBuffs([]);
    setGroundDrops([]);
    setServerMobs([]);
    setSelectedTarget(null);
    setActiveModal(null);
    setNpcNotice(null);
    if (account) {
      loadKafraStorage(account.id, offlineMode, authToken)
        .then(setKafraStorage)
        .catch(() => {});
    }
    setScreen('PLAYING');
    logEvent(`Entered ${mapsById.get(hydrated.mapId)?.name || hydrated.mapId} as ${hydrated.name}.`);
  };

  // Combat & World callbacks
  const handlePlayerPosition = useCallback((x: number, y: number, direction: number) => {
    setActiveChar((prev) => (prev ? { ...prev, x, y, direction } : prev));
  }, []);

  const handleBroadcastMove = useCallback(
    (x: number, y: number, direction: number, facingLeft: boolean) => {
      sendWs({
        type: 'player:move',
        x,
        y,
        direction,
        facingLeft,
      });
    },
    [sendWs]
  );

  const handleBroadcastAction = useCallback(() => {
    sendWs({ type: 'player:action' });
  }, [sendWs]);

  const handleServerAttackMob = useCallback(
    (mobUid: string) => {
      sendWs({ type: 'combat:attack', mobUid });
    },
    [sendWs]
  );

  const handleServerUseSkill = useCallback(
    (skillId: string, targetMobUid?: string | null) => {
      sendWs({ type: 'combat:skill', skillId, targetMobUid: targetMobUid || null });
    },
    [sendWs]
  );

  // Offline-mode-only handlers
  const handlePlayerDamaged = useCallback(
    (damage: number) => {
      setActiveChar((prev) => {
        if (!prev) return prev;
        const nextHp = Math.max(0, prev.hp - damage);
        if (nextHp === 0 && prev.hp > 0) {
          const penalty = applyDeathPenalty(prev, serverConfigRef.current);
          logEvent(
            penalty.lostBaseExp > 0
              ? `You have fallen in battle (-${penalty.lostBaseExp} Base EXP). Return to your Kafra save point.`
              : 'You have fallen in battle! Return to your Kafra save point.'
          );
          return { ...penalty.updated, hp: 0 };
        }
        return { ...prev, hp: nextHp };
      });
    },
    [logEvent]
  );

  const handleSpendSp = useCallback((cost: number): boolean => {
    const cur = activeCharRef.current;
    if (!cur || cur.sp < cost) return false;
    setActiveChar((prev) => (prev ? { ...prev, sp: Math.max(0, prev.sp - cost) } : prev));
    return true;
  }, []);

  const handleSpendZeny = useCallback((cost: number): boolean => {
    const cur = activeCharRef.current;
    if (!cur || cur.zeny < cost) return false;
    setActiveChar((prev) => (prev ? { ...prev, zeny: Math.max(0, prev.zeny - cost) } : prev));
    return true;
  }, []);

  const handleHealPlayer = useCallback((amount: number) => {
    setActiveChar((prev) =>
      prev ? { ...prev, hp: Math.min(prev.maxHp, prev.hp + amount) } : prev
    );
  }, []);

  const handleApplyBuff = useCallback(
    (skill: SkillDef) => {
      const durationMs = skill.buffStats?.durationMs || 20000;
      const buff: ActiveBuff = {
        id: skill.id,
        name: skill.name,
        expiresAt: Date.now() + durationMs,
        str: skill.buffStats?.str,
        agi: skill.buffStats?.agi,
        vit: skill.buffStats?.vit,
        int: skill.buffStats?.int,
        dex: skill.buffStats?.dex,
        luk: skill.buffStats?.luk,
        atk: skill.buffStats?.atk,
        def: skill.buffStats?.def,
        flee: skill.buffStats?.flee,
        crit: skill.buffStats?.crit,
      };
      setActiveBuffs((prev) => [...prev.filter((b) => b.id !== skill.id), buff]);
      logEvent(`Buff active: ${skill.name} (${Math.round(durationMs / 1000)}s).`);
    },
    [logEvent]
  );

  const handleStealItem = useCallback(
    (itemId: number, qty: number, monsterName: string) => {
      const item = itemsById.get(itemId);
      setActiveChar((prev) =>
        prev ? { ...prev, inventory: addItemToInventory(prev.inventory, itemId, qty) } : prev
      );
      logEvent(`Stole ${item?.name || 'Item'} ×${qty} from ${monsterName}!`);
    },
    [itemsById, logEvent]
  );

  const handleMonsterKilled = useCallback(
    (monster: MonsterDef, x: number, y: number) => {
      const zenyDrop =
        monster.zenyMin +
        Math.floor(Math.random() * Math.max(1, monster.zenyMax - monster.zenyMin + 1));

      const spawnedDrops: GroundDrop[] = [];
      for (const d of monster.drops) {
        if (Math.random() <= d.rate) {
          spawnedDrops.push({
            uid: `drop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            itemId: d.itemId,
            qty: 1,
            x: x + (Math.random() - 0.5) * 1.1,
            y: y + (Math.random() - 0.5) * 0.9,
            createdAt: Date.now(),
          });
        }
      }
      if (spawnedDrops.length > 0) {
        setGroundDrops((prev) => [...prev, ...spawnedDrops]);
      }

      setActiveChar((prev) => {
        if (!prev) return prev;
        const { updated, leveledUpBase, leveledUpJob } = awardExperience(
          { ...prev, zeny: prev.zeny + zenyDrop },
          monster.baseExp,
          monster.jobExp,
          itemsById,
          jobsById,
          serverConfigRef.current
        );
        let nextChar = updated;
        if (gameConfig?.quests) {
          const qRes = updateQuestProgressOnKill(nextChar, monster.id, gameConfig.quests);
          nextChar.quests = qRes.quests;
          for (const cq of qRes.newlyCompleted) {
            const rq = awardExperience(
              { ...nextChar, zeny: nextChar.zeny + cq.rewardZeny },
              cq.rewardBaseExp,
              cq.rewardJobExp,
              itemsById,
              jobsById,
              serverConfigRef.current
            );
            nextChar = rq.updated;
            if (cq.rewardItemId) {
              nextChar.inventory = addItemToInventory(
                nextChar.inventory,
                cq.rewardItemId,
                cq.rewardItemQty || 1
              );
            }
            nextChar.quests = {
              ...(nextChar.quests || {}),
              [cq.id]: {
                questId: cq.id,
                progress: cq.targetCount,
                target: cq.targetCount,
                completed: true,
                claimed: true,
              },
            };
            logEvent(`Quest Complete [${cq.title}]! +${cq.rewardZeny}Z`);
          }
        }

        const derived = computeDerivedStats(
          nextChar,
          itemsById,
          jobsById,
          activeBuffsRef.current,
          serverConfigRef.current
        );
        nextChar.maxHp = derived.maxHp;
        nextChar.maxSp = derived.maxSp;
        if (leveledUpBase || leveledUpJob) {
          nextChar.hp = derived.maxHp;
          nextChar.sp = derived.maxSp;
          soundFx.playLevelUp();
          worldBridgeRef.current?.pushServerEvent({
            type: 'combat:levelup',
            x: nextChar.x,
            y: nextChar.y,
          });
          logEvent(
            `Level Up! Base Lv.${nextChar.baseLevel} · Job Lv.${nextChar.jobLevel} (HP/SP restored)`
          );
          persistCurrentChar(nextChar, false).catch(() => {});
        } else {
          logEvent(
            `Defeated ${monster.name}: +${monster.baseExp} Base EXP, +${monster.jobExp} Job EXP, +${zenyDrop} Z.`
          );
        }
        return nextChar;
      });
    },
    [gameConfig?.quests, itemsById, jobsById, logEvent, persistCurrentChar]
  );

  const handlePickupDrop = useCallback(
    (drop: GroundDrop) => {
      if (authoritativeOnline) {
        sendWs({ type: 'drop:pickup', dropUid: drop.uid });
        return;
      }
      setGroundDrops((prev) => prev.filter((d) => d.uid !== drop.uid));
      const item = itemsById.get(drop.itemId);
      setActiveChar((prev) =>
        prev
          ? { ...prev, inventory: addItemToInventory(prev.inventory, drop.itemId, drop.qty) }
          : prev
      );
      logEvent(`Picked up ${item?.name || 'Item'} ×${drop.qty}.`);
    },
    [authoritativeOnline, itemsById, logEvent, sendWs]
  );

  const handleEnterPortal = useCallback(
    (portal: MapPortal) => {
      if (authoritativeOnline) {
        sendWs({ type: 'player:warp', portalId: portal.id });
        return;
      }
      setGroundDrops([]);
      setSelectedTarget(null);
      setActiveChar((prev) => {
        if (!prev) return prev;
        const next: CharacterData = {
          ...prev,
          mapId: portal.targetMap,
          x: portal.targetX,
          y: portal.targetY,
        };
        persistCurrentChar(next, false).catch(() => {});
        return next;
      });
      logEvent(`Warped to ${mapsById.get(portal.targetMap)?.name || portal.targetMap}.`);
    },
    [authoritativeOnline, mapsById, logEvent, persistCurrentChar, sendWs]
  );

  // Inventory & Equipment actions
  const handleUseItem = useCallback(
    (itemId: number) => {
      const item = itemsById.get(itemId);
      if (!item || item.type !== 'consumable') return;
      if (authoritativeOnline) {
        if (item.consumableAction === 'teleport_random' || item.consumableAction === 'teleport_save') {
          soundFx.playWarp();
        } else {
          soundFx.playHeal();
        }
        sendWs({ type: 'item:action', action: 'use', itemId });
        return;
      }

      if (item.consumableAction === 'teleport_random') {
        const cur = activeCharRef.current;
        const mapDef = cur ? mapsById.get(cur.mapId) : null;
        if (!cur || !mapDef) return;
        let rx = cur.x;
        let ry = cur.y;
        for (let attempt = 0; attempt < 50; attempt++) {
          const tx = 2 + Math.floor(Math.random() * Math.max(1, mapDef.width - 4));
          const ty = 2 + Math.floor(Math.random() * Math.max(1, mapDef.height - 4));
          if (mapDef.gatCells[ty * mapDef.width + tx] === 0) {
            rx = tx + 0.5;
            ry = ty + 0.5;
            break;
          }
        }
        setActiveChar((prev) =>
          prev
            ? {
                ...prev,
                x: Number(rx.toFixed(2)),
                y: Number(ry.toFixed(2)),
                inventory: removeItemFromInventory(prev.inventory, itemId, 1),
              }
            : prev
        );
        worldBridgeRef.current?.syncPlayerCoords(rx, ry);
        soundFx.playWarp();
        logEvent(`Used ${item.name}! Teleported randomly.`);
        return;
      }

      if (item.consumableAction === 'teleport_save') {
        const cur = activeCharRef.current;
        if (!cur) return;
        const targetMap = cur.saveMapId || 'prontera';
        const destDef = mapsById.get(targetMap);
        const destX = cur.saveX || destDef?.spawnPoint.x || 23;
        const destY = cur.saveY || destDef?.spawnPoint.y || 14;
        if (cur.mapId !== targetMap) {
          setGroundDrops([]);
          setSelectedTarget(null);
        }
        setActiveChar((prev) =>
          prev
            ? {
                ...prev,
                mapId: targetMap,
                x: destX,
                y: destY,
                inventory: removeItemFromInventory(prev.inventory, itemId, 1),
              }
            : prev
        );
        worldBridgeRef.current?.syncPlayerCoords(destX, destY);
        soundFx.playWarp();
        logEvent(`Used ${item.name}! Returned to ${destDef?.name || targetMap}.`);
        return;
      }

      if (item.consumableAction === 'buff' && item.buffStats) {
        const durationMs = item.buffStats.durationMs || 60000;
        const buff: ActiveBuff = {
          id: `item_${item.id}`,
          name: item.name,
          expiresAt: Date.now() + durationMs,
          str: item.buffStats.str,
          agi: item.buffStats.agi,
          vit: item.buffStats.vit,
          int: item.buffStats.int,
          dex: item.buffStats.dex,
          luk: item.buffStats.luk,
          atk: item.buffStats.atk,
          def: item.buffStats.def,
          flee: item.buffStats.flee,
          crit: item.buffStats.crit,
          aspdBonus: item.buffStats.aspdBonus,
        };
        setActiveBuffs((prev) => [...prev.filter((b) => b.id !== buff.id), buff]);
        setActiveChar((prev) =>
          prev ? { ...prev, inventory: removeItemFromInventory(prev.inventory, itemId, 1) } : prev
        );
        soundFx.playHeal();
        const cur = activeCharRef.current;
        if (cur) {
          worldBridgeRef.current?.pushServerEvent({
            type: 'combat:popup',
            x: cur.x,
            y: cur.y - 1.2,
            text: item.name.toUpperCase(),
            color: '#fbbf24',
            fxKind: 'buff',
          });
        }
        logEvent(`Used ${item.name} (${Math.round(durationMs / 1000)}s)!`);
        return;
      }

      const hpGain = item.healHp ?? (item.healSp ? 0 : 30);
      const spGain = item.healSp ?? 0;
      setActiveChar((prev) => {
        if (!prev) return prev;
        const slot = prev.inventory.find((s) => s.itemId === itemId);
        if (!slot) return prev;
        soundFx.playHeal();
        worldBridgeRef.current?.pushServerEvent({
          type: 'combat:popup',
          x: prev.x,
          y: prev.y - 1.1,
          text: hpGain > 0 ? `+${hpGain} HP` : `+${spGain} SP`,
          color: hpGain > 0 ? '#34d399' : '#60a5fa',
          fxKind: 'heal',
        });
        return {
          ...prev,
          hp: Math.min(prev.maxHp, prev.hp + hpGain),
          sp: Math.min(prev.maxSp, prev.sp + spGain),
          inventory: removeItemFromInventory(prev.inventory, itemId, 1),
        };
      });
      logEvent(
        `Used ${item.name} (${[hpGain ? `+${hpGain} HP` : '', spGain ? `+${spGain} SP` : ''].filter(Boolean).join(', ')}).`
      );
    },
    [authoritativeOnline, itemsById, mapsById, logEvent, sendWs]
  );

  const handleUseBestPotion = useCallback(() => {
    const cur = activeCharRef.current;
    if (!cur || cur.hp <= 0) return;
    for (const pid of [504, 503, 502, 501, 518, 522, 578, 506, 512, 507]) {
      if (cur.inventory.some((s) => s.itemId === pid && s.qty > 0)) {
        handleUseItem(pid);
        return;
      }
    }
    logEvent('No healing potions or food left in inventory.');
  }, [handleUseItem, logEvent]);

  const handleEquipItem = (itemId: number) => {
    if (authoritativeOnline) {
      sendWs({ type: 'item:action', action: 'equip', itemId });
      return;
    }
    const item = itemsById.get(itemId);
    if (!item || !item.slot) return;
    const slotKey = item.slot;
    setActiveChar((prev) => {
      if (!prev) return prev;
      if (item.jobs && !item.jobs.includes(prev.job)) return prev;
      let nextInv = removeItemFromInventory(prev.inventory, itemId, 1);
      const prevEquipped = prev.equipment[slotKey];
      if (prevEquipped) {
        nextInv = addItemToInventory(nextInv, prevEquipped, 1);
      }
      const nextChar: CharacterData = {
        ...prev,
        inventory: nextInv,
        equipment: { ...prev.equipment, [slotKey]: itemId },
        equipmentRefine: {
          weapon: 0,
          armor: 0,
          headgear: 0,
          accessory: 0,
          ...(prev.equipmentRefine || {}),
          [slotKey]: 0,
        },
        equipmentCards: {
          weapon: [],
          armor: [],
          headgear: [],
          accessory: [],
          ...(prev.equipmentCards || {}),
          [slotKey]: [],
        },
      };
      const derived = computeDerivedStats(nextChar, itemsById, jobsById, activeBuffs, serverConfig);
      nextChar.maxHp = derived.maxHp;
      nextChar.maxSp = derived.maxSp;
      nextChar.hp = Math.min(derived.maxHp, nextChar.hp);
      nextChar.sp = Math.min(derived.maxSp, nextChar.sp);
      return nextChar;
    });
    logEvent(`Equipped ${item.name}.`);
  };

  const handleUnequipSlot = (slotKey: keyof EquipmentLoadout) => {
    if (authoritativeOnline) {
      sendWs({ type: 'item:action', action: 'unequip', slotKey });
      return;
    }
    setActiveChar((prev) => {
      if (!prev) return prev;
      const eqId = prev.equipment[slotKey];
      if (!eqId) return prev;
      const nextChar: CharacterData = {
        ...prev,
        inventory: addItemToInventory(prev.inventory, eqId, 1),
        equipment: { ...prev.equipment, [slotKey]: null },
        equipmentRefine: {
          weapon: 0,
          armor: 0,
          headgear: 0,
          accessory: 0,
          ...(prev.equipmentRefine || {}),
          [slotKey]: 0,
        },
        equipmentCards: {
          weapon: [],
          armor: [],
          headgear: [],
          accessory: [],
          ...(prev.equipmentCards || {}),
          [slotKey]: [],
        },
      };
      const derived = computeDerivedStats(nextChar, itemsById, jobsById, activeBuffs, serverConfig);
      nextChar.maxHp = derived.maxHp;
      nextChar.maxSp = derived.maxSp;
      nextChar.hp = Math.min(derived.maxHp, nextChar.hp);
      nextChar.sp = Math.min(derived.maxSp, nextChar.sp);
      return nextChar;
    });
  };

  const handleDiscardItem = (itemId: number) => {
    if (authoritativeOnline) {
      sendWs({ type: 'item:action', action: 'discard', itemId });
      return;
    }
    setActiveChar((prev) =>
      prev ? { ...prev, inventory: removeItemFromInventory(prev.inventory, itemId, 1) } : prev
    );
  };

  const handleSpendStat = (statKey: keyof CharacterStats) => {
    if (authoritativeOnline) {
      sendWs({ type: 'stat:allocate', statKey });
      return;
    }
    setActiveChar((prev) => {
      if (!prev) return prev;
      const cost = getStatUpgradeCost(prev.stats[statKey]);
      if (prev.statPoints < cost) return prev;
      const nextChar: CharacterData = {
        ...prev,
        statPoints: prev.statPoints - cost,
        stats: { ...prev.stats, [statKey]: prev.stats[statKey] + 1 },
      };
      const derived = computeDerivedStats(nextChar, itemsById, jobsById, activeBuffs, serverConfig);
      nextChar.maxHp = derived.maxHp;
      nextChar.maxSp = derived.maxSp;
      return nextChar;
    });
  };

  // NPC handlers (Kafra, Storage, Shop, Blacksmith Refine/Cards, Job Changer)
  const handleKafraHealAndSave = async () => {
    if (!activeChar) return;
    if (authoritativeOnline) {
      soundFx.playHeal();
      sendWs({ type: 'npc:action', action: 'kafra_heal' });
      return;
    }
    const updated: CharacterData = {
      ...activeChar,
      hp: activeChar.maxHp,
      sp: activeChar.maxSp,
      saveMapId: activeChar.mapId,
      saveX: Math.round(activeChar.x),
      saveY: Math.round(activeChar.y),
    };
    setActiveChar(updated);
    soundFx.playHeal();
    await persistCurrentChar(updated, true);
    setNpcNotice({ type: 'success', text: 'HP/SP restored and Kafra Save Point updated!' });
    logEvent('Kafra Service restored HP/SP and updated your Save Point.');
  };

  const handleDepositToStorage = async (itemId: number) => {
    if (!activeChar || !account) return;
    if (authoritativeOnline) {
      sendWs({ type: 'npc:action', action: 'storage_deposit', itemId });
      return;
    }
    const has = activeChar.inventory.some((s) => s.itemId === itemId && s.qty > 0);
    if (!has) return;
    const nextChar: CharacterData = {
      ...activeChar,
      inventory: removeItemFromInventory(activeChar.inventory, itemId, 1),
    };
    const nextStorage = addItemToInventory(kafraStorage, itemId, 1);
    setActiveChar(nextChar);
    setKafraStorage(nextStorage);
    soundFx.playPickup();
    await Promise.all([
      persistCurrentChar(nextChar, false),
      saveKafraStorageOffline(account.id, nextStorage),
    ]);
    const item = itemsById.get(itemId);
    setNpcNotice({ type: 'success', text: `Stored 1× ${item?.name || 'Item'} into Kafra Vault.` });
  };

  const handleWithdrawFromStorage = async (itemId: number) => {
    if (!activeChar || !account) return;
    if (authoritativeOnline) {
      sendWs({ type: 'npc:action', action: 'storage_withdraw', itemId });
      return;
    }
    const has = kafraStorage.some((s) => s.itemId === itemId && s.qty > 0);
    if (!has) return;
    const nextStorage = removeItemFromInventory(kafraStorage, itemId, 1);
    const nextChar: CharacterData = {
      ...activeChar,
      inventory: addItemToInventory(activeChar.inventory, itemId, 1),
    };
    setKafraStorage(nextStorage);
    setActiveChar(nextChar);
    soundFx.playPickup();
    await Promise.all([
      persistCurrentChar(nextChar, false),
      saveKafraStorageOffline(account.id, nextStorage),
    ]);
    const item = itemsById.get(itemId);
    setNpcNotice({
      type: 'success',
      text: `Withdrew 1× ${item?.name || 'Item'} from Kafra Vault.`,
    });
  };

  const handleBuyItem = (itemId: number) => {
    if (authoritativeOnline) {
      sendWs({ type: 'npc:action', action: 'buy', itemId });
      return;
    }
    const item = itemsById.get(itemId);
    if (!item) return;
    setActiveChar((prev) => {
      if (!prev || prev.zeny < item.priceBuy) return prev;
      soundFx.playPickup();
      return {
        ...prev,
        zeny: prev.zeny - item.priceBuy,
        inventory: addItemToInventory(prev.inventory, itemId, 1),
      };
    });
    logEvent(`Bought ${item.name} for ${item.priceBuy} Z.`);
  };

  const handleSellItem = (itemId: number) => {
    if (authoritativeOnline) {
      sendWs({ type: 'npc:action', action: 'sell', itemId });
      return;
    }
    const item = itemsById.get(itemId);
    if (!item) return;
    setActiveChar((prev) => {
      if (!prev) return prev;
      const slot = prev.inventory.find((s) => s.itemId === itemId);
      if (!slot) return prev;
      return {
        ...prev,
        zeny: prev.zeny + item.priceSell,
        inventory: removeItemFromInventory(prev.inventory, itemId, 1),
      };
    });
    logEvent(`Sold ${item.name} for ${item.priceSell} Z.`);
  };

  const handleRefineSlot = async (slotKey: keyof EquipmentLoadout) => {
    if (!activeChar) return;
    if (authoritativeOnline) {
      sendWs({ type: 'npc:action', action: 'refine', slotKey });
      return;
    }
    const res = attemptRefineEquipment(activeChar, slotKey, itemsById, jobsById, serverConfig);
    if (res.outcome === 'error') {
      setNpcNotice({ type: 'error', text: res.message });
      return;
    }
    setActiveChar(res.updated);
    if (res.outcome === 'success') {
      soundFx.playRefineSuccess();
      setNpcNotice({ type: 'success', text: res.message });
    } else {
      soundFx.playRefineFail();
      setNpcNotice({ type: 'error', text: res.message });
    }
    logEvent(res.message);
    await persistCurrentChar(res.updated, false);
  };

  const handleCompoundCard = async (slotKey: keyof EquipmentLoadout, cardItemId: number) => {
    if (!activeChar) return;
    if (authoritativeOnline) {
      sendWs({ type: 'npc:action', action: 'compound', slotKey, cardItemId });
      return;
    }
    const res = compoundCardIntoSlot(
      activeChar,
      slotKey,
      cardItemId,
      itemsById,
      jobsById,
      serverConfig
    );
    if (!res.ok) {
      setNpcNotice({ type: 'error', text: res.message });
      return;
    }
    setActiveChar(res.updated);
    soundFx.playRefineSuccess();
    setNpcNotice({ type: 'success', text: res.message });
    logEvent(res.message);
    await persistCurrentChar(res.updated, false);
  };

  const handlePromoteJob = async (targetJob: Exclude<JobClass, 'Novice'>) => {
    if (!activeChar) return;
    if (authoritativeOnline) {
      soundFx.playLevelUp();
      sendWs({ type: 'npc:action', action: 'job_change', targetJob });
      setActiveModal(null);
      setNpcNotice(null);
      return;
    }
    const promoted = promoteCharacterJob(
      activeChar,
      targetJob,
      itemsById,
      jobsById,
      serverConfig
    );
    setActiveChar(promoted);
    soundFx.playLevelUp();
    await persistCurrentChar(promoted, true);
    logEvent(`Congratulations! Promoted to ${targetJob}!`);
    setActiveModal(null);
    setNpcNotice(null);
  };

  const handleRespawnAtSave = () => {
    if (!activeChar) return;
    if (authoritativeOnline) {
      soundFx.playWarp();
      sendWs({ type: 'player:respawn' });
      return;
    }
    const respawned: CharacterData = {
      ...activeChar,
      mapId: activeChar.saveMapId,
      x: activeChar.saveX,
      y: activeChar.saveY,
      hp: activeChar.maxHp,
      sp: Math.max(10, Math.floor(activeChar.maxSp * 0.7)),
    };
    setGroundDrops([]);
    setSelectedTarget(null);
    setActiveChar(respawned);
    worldBridgeRef.current?.syncPlayerCoords(respawned.x, respawned.y);
    soundFx.playWarp();
    logEvent('Returned to Kafra Save Point.');
  };

  const handlePartyAction = (action: 'create' | 'join' | 'leave', partyNameOrId?: string) => {
    sendWs({ type: 'party:action', action, partyNameOrId });
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    if (sendWs({ type: 'chat:send', text, scope: chatScope })) {
      setChatInput('');
    } else {
      logEvent(
        authoritativeOnline
          ? 'WebSocket chat is reconnecting...'
          : 'Chat requires Authoritative Server mode.'
      );
    }
  };

  // Custom GRF / SPR / GAT bindings
  const handleBindCustomSprite = async (override: CustomSpriteOverride) => {
    await saveCustomAssetOverride(override);
    setCustomAssets((prev) => {
      const next = new Map(prev);
      next.set(override.key, override);
      return next;
    });
  };

  const handleBindCustomGat = async (override: CustomGatOverride) => {
    await saveCustomGatOverride(override);
    setCustomGats((prev) => {
      const next = new Map(prev);
      next.set(override.mapId, override);
      return next;
    });
  };

  const handleResetCustomAssets = async () => {
    await clearCustomAssets();
    setCustomAssets(new Map());
    setCustomGats(new Map());
  };

  // Global hotbar shortcuts while playing
  useEffect(() => {
    if (screen !== 'PLAYING') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === 'escape') {
        setActiveModal(null);
      } else if (k === 'b') {
        setActiveModal((m) => (m === 'inventory' ? null : 'inventory'));
      } else if (k === 'c') {
        setActiveModal((m) => (m === 'stats' ? null : 'stats'));
      } else if (k === 'q') {
        setActiveModal((m) => (m === 'quests' ? null : 'quests'));
      } else if (k === 'g') {
        setShowGatOverlay((v) => !v);
      } else if (k === '1') {
        handleUseBestPotion();
      } else if (k === '2' && activeSkills[0]) {
        worldBridgeRef.current?.triggerSkill(activeSkills[0].id);
      } else if (k === '3' && activeSkills[1]) {
        worldBridgeRef.current?.triggerSkill(activeSkills[1].id);
      } else if (k === '4' && activeSkills[2]) {
        worldBridgeRef.current?.triggerSkill(activeSkills[2].id);
      } else if (k === '5') {
        worldBridgeRef.current?.pickupNearestDrop();
        worldBridgeRef.current?.interactNearestNpc();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, activeSkills, handleUseBestPotion]);

  const totalPotions = useMemo(() => {
    if (!activeChar) return 0;
    const healingIds = new Set([501, 502, 503, 504, 506, 507, 512, 518, 522, 578]);
    return activeChar.inventory
      .filter((s) => healingIds.has(s.itemId))
      .reduce((acc, s) => acc + s.qty, 0);
  }, [activeChar]);

  const toggleMute = () => {
    const next = !muted;
    soundFx.setMuted(next);
    setMuted(next);
  };

  // Preserved Archive & Diff Patcher Utility View
  if (screen === 'ARCHIVE_TOOL') {
    const availableDiffs = archiveItems.filter((item) => item.ext === '.diff');
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
                <Shield className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-slate-100">
                  RO Un-Diff Client Archive &amp; Patcher
                </h1>
                <p className="text-xs text-slate-400">
                  Preserved repository archive ({archiveItems.length} original files)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setScreen(activeChar ? 'PLAYING' : 'LOGIN')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                <Gamepad2 className="h-4 w-4" />
                Back to Game
              </button>
              <button
                type="button"
                onClick={() => setArchiveTab('archive')}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                  archiveTab === 'archive'
                    ? 'bg-sky-500 text-slate-950'
                    : 'border border-slate-800 bg-slate-950 text-slate-300'
                }`}
              >
                <Archive className="h-3.5 w-3.5" />
                Archives ({archiveItems.length})
              </button>
              <button
                type="button"
                onClick={() => setArchiveTab('patcher')}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                  archiveTab === 'patcher'
                    ? 'bg-sky-500 text-slate-950'
                    : 'border border-slate-800 bg-slate-950 text-slate-300'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                Diff Patcher ({availableDiffs.length})
              </button>
              <button
                type="button"
                onClick={() => setArchiveTab('guides')}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                  archiveTab === 'guides'
                    ? 'bg-sky-500 text-slate-950'
                    : 'border border-slate-800 bg-slate-950 text-slate-300'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Guides
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          {archiveTab === 'archive' && (
            <ArchiveBrowser
              items={archiveItems}
              loading={archiveLoading}
              onInspectDiff={(rel) => {
                setInspectedDiffPath(rel);
                setArchiveTab('patcher');
              }}
            />
          )}
          {archiveTab === 'patcher' && (
            <DiffPatcher availableDiffs={availableDiffs} initialDiffPath={inspectedDiffPath} />
          )}
          {archiveTab === 'guides' && <GuidesView guides={archiveGuides} />}
        </main>
      </div>
    );
  }

  if (configError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
        <div className="max-w-md rounded-xl border border-rose-500/40 bg-slate-900 p-6 text-center">
          <h1 className="text-lg font-bold text-rose-300">Unable to Load Game Data</h1>
          <p className="mt-2 text-sm text-slate-300">{configError}</p>
        </div>
      </div>
    );
  }

  if (!gameConfig) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-200">
        <div className="text-center">
          <Shield className="mx-auto h-8 w-8 animate-pulse text-amber-400" />
          <p className="mt-3 font-display text-sm tracking-wider text-slate-300">
            Loading Rune-Midgard Assets...
          </p>
        </div>
      </div>
    );
  }

  const nowMs = Date.now();
  const visibleBuffs = activeBuffs.filter((b) => b.expiresAt > nowMs);

  return (
    <>
      {(screen === 'LOGIN' || screen === 'CHAR_SELECT') && (
        <LoginAndCharSelect
          account={screen === 'CHAR_SELECT' ? account : null}
          characters={characters}
          offlineMode={offlineMode}
          onToggleOffline={setOfflineMode}
          initialUsername={initialUsername}
          serverConfig={serverConfig}
          onSwitchServerMode={handleSwitchServerMode}
          onLogin={handleLogin}
          onLogout={handleLogout}
          onCreateCharacter={handleCreateCharacter}
          onSelectCharacter={handleSelectCharacter}
          onDeleteCharacter={handleDeleteCharacter}
          onOpenAssetImporter={() => setActiveModal('assets')}
          onOpenArchiveTool={() => setScreen('ARCHIVE_TOOL')}
          onOpenCompatReport={() => setActiveModal('compat')}
        />
      )}

      {screen === 'PLAYING' && activeChar && currentMap && (
        <div className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950 text-slate-100">
          {/* Full-Viewport Isometric PixiJS Canvas */}
          <PixiWorldCanvas
            authoritativeOnline={authoritativeOnline}
            serverConfig={serverConfig}
            character={activeChar}
            mapDef={currentMap}
            itemsById={itemsById}
            monstersById={monstersById}
            jobsById={jobsById}
            skillsById={skillsById}
            activeBuffs={activeBuffs}
            remotePlayers={remotePlayers}
            serverMobs={serverMobs}
            customAssets={customAssets}
            customGats={customGats}
            showGatOverlay={showGatOverlay}
            touchVectorRef={touchVectorRef}
            bridgeRef={worldBridgeRef}
            onPlayerPosition={handlePlayerPosition}
            onBroadcastMove={handleBroadcastMove}
            onBroadcastAction={handleBroadcastAction}
            onServerAttackMob={handleServerAttackMob}
            onServerUseSkill={handleServerUseSkill}
            onPlayerDamaged={handlePlayerDamaged}
            onMonsterKilled={handleMonsterKilled}
            onSpendSp={handleSpendSp}
            onSpendZeny={handleSpendZeny}
            onHealPlayer={handleHealPlayer}
            onApplyBuff={handleApplyBuff}
            onStealItem={handleStealItem}
            onInteractNpc={(npc) => {
              setActiveNpc(npc);
              setNpcNotice(null);
              setActiveModal('npc');
            }}
            onEnterPortal={handleEnterPortal}
            groundDrops={groundDrops}
            onPickupDrop={handlePickupDrop}
            onSelectTarget={setSelectedTarget}
            onLogEvent={logEvent}
          />

          {/* Compact Top HUD */}
          <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-2 sm:p-3">
            {/* Left: Character Vitals Card */}
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-slate-700/80 bg-slate-950/85 px-3 py-2 shadow-xl backdrop-blur-md">
              <img
                src={
                  customAssets.get(activeChar.job.toLowerCase())?.frames?.[0] ||
                  `/api/assets/sprites/jobs/${activeChar.job.toLowerCase()}_idle.png`
                }
                alt={activeChar.name}
                className="hidden h-10 w-10 shrink-0 rounded-lg border border-slate-800 bg-slate-900 object-contain sm:block"
              />
              <div className="min-w-[165px] space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-bold text-slate-100">
                    {activeChar.name}{' '}
                    <span className="font-normal text-amber-300">· {activeChar.job}</span>
                  </span>
                  <span className="whitespace-nowrap font-mono text-[11px] text-slate-300 tabular-nums">
                    Lv.{activeChar.baseLevel}/{activeChar.jobLevel}
                  </span>
                </div>

                {/* HP Bar */}
                <div className="flex items-center gap-1.5">
                  <span className="w-5 font-mono text-[10px] font-bold text-emerald-400">HP</span>
                  <div className="relative h-2.5 flex-1 overflow-hidden rounded bg-slate-800">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((activeChar.hp / Math.max(1, activeChar.maxHp)) * 100))}%`,
                      }}
                    />
                  </div>
                  <span className="w-16 text-right font-mono text-[10px] text-slate-200 tabular-nums">
                    {activeChar.hp}/{activeChar.maxHp}
                  </span>
                </div>

                {/* SP Bar */}
                <div className="flex items-center gap-1.5">
                  <span className="w-5 font-mono text-[10px] font-bold text-sky-400">SP</span>
                  <div className="relative h-2 flex-1 overflow-hidden rounded bg-slate-800">
                    <div
                      className="h-full bg-sky-500 transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((activeChar.sp / Math.max(1, activeChar.maxSp)) * 100))}%`,
                      }}
                    />
                  </div>
                  <span className="w-16 text-right font-mono text-[10px] text-slate-300 tabular-nums">
                    {activeChar.sp}/{activeChar.maxSp}
                  </span>
                </div>

                {/* EXP + Zeny */}
                <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
                  <span>
                    EXP {Math.round((activeChar.baseExp / getBaseExpRequired(activeChar.baseLevel)) * 100)}%
                    {' · '}JEXP{' '}
                    {Math.round((activeChar.jobExp / getJobExpRequired(activeChar.jobLevel)) * 100)}%
                  </span>
                  <span className="font-semibold text-amber-400">
                    {activeChar.zeny.toLocaleString()} Z
                  </span>
                </div>
              </div>
            </div>

            {/* Center: Map Name, Server Mode & Selected Target */}
            <div className="pointer-events-none flex flex-col items-center gap-1">
              <div className="rounded-lg border border-slate-800/80 bg-slate-950/80 px-3 py-1 text-center backdrop-blur-md">
                <div className="font-display text-xs font-bold text-slate-100">
                  {currentMap.name}
                </div>
                <div className="flex items-center justify-center gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
                  <span>
                    {currentMap.id} ({Math.floor(activeChar.x)}, {Math.floor(activeChar.y)})
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <Users className="h-3 w-3" />
                    {authoritativeOnline
                      ? wsConnected
                        ? `${remotePlayers.length + 1} online`
                        : 'Reconnecting'
                      : 'Offline'}
                  </span>
                  <span className="text-amber-300">
                    {serverConfig.mode === 'pre-renewal' ? 'Pre-RE' : 'Renewal'}
                  </span>
                </div>
              </div>

              {visibleBuffs.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-slate-950/85 px-2.5 py-0.5 font-mono text-[10px] text-amber-300 tabular-nums">
                  {visibleBuffs.map((b) => b.name).join(' · ')}
                </div>
              )}

              {selectedTarget && (
                <div className="w-52 rounded-lg border border-rose-500/40 bg-slate-950/90 px-2.5 py-1.5 shadow-lg">
                  <div className="flex items-center justify-between text-[11px] font-bold text-rose-200">
                    <span className="truncate">{selectedTarget.name}</span>
                    <span className="font-mono text-[10px] tabular-nums">
                      Lv.{selectedTarget.level}
                      {selectedTarget.element ? ` · ${selectedTarget.element}` : ''}
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded bg-slate-800">
                    <div
                      className="h-full bg-rose-500 transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((selectedTarget.hp / Math.max(1, selectedTarget.maxHp)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Right: Menu & Utility Actions */}
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
              {saveNotice && (
                <span className="rounded-lg border border-emerald-500/40 bg-emerald-950/90 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200">
                  {saveNotice}
                </span>
              )}
              <button
                type="button"
                onClick={() => setActiveModal((m) => (m === 'inventory' ? null : 'inventory'))}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-slate-100 backdrop-blur hover:border-amber-400"
                title="Inventory (B)"
              >
                <Backpack className="h-4 w-4 text-amber-400" />
                <span className="hidden sm:inline">Bag</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveModal((m) => (m === 'stats' ? null : 'stats'))}
                className="relative flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-slate-100 backdrop-blur hover:border-amber-400"
                title="Stats & Skills (C)"
              >
                <Swords className="h-4 w-4 text-sky-400" />
                <span className="hidden sm:inline">Stats</span>
                {activeChar.statPoints > 0 && (
                  <span className="font-mono text-[10px] font-bold text-amber-400 tabular-nums">
                    +{activeChar.statPoints}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveModal((m) => (m === 'quests' ? null : 'quests'))}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-slate-100 backdrop-blur hover:border-amber-400"
                title="Quests & Party (Q)"
              >
                <ScrollText className="h-4 w-4 text-emerald-400" />
                <span className="hidden sm:inline">Quests</span>
              </button>
              <button
                type="button"
                onClick={() => persistCurrentChar(activeChar, true)}
                className="flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-slate-200 backdrop-blur hover:border-emerald-400"
                title="Save Progress"
              >
                <Save className="h-4 w-4 text-emerald-400" />
              </button>
              <button
                type="button"
                onClick={() => setChatDrawerOpen((v) => !v)}
                className={`flex min-h-[40px] items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold backdrop-blur md:hidden ${
                  chatDrawerOpen
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-700/90 bg-slate-950/85 text-slate-300'
                }`}
                title="World Chat"
              >
                <MessageSquare className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setActiveModal('compat')}
                className="flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 backdrop-blur hover:border-emerald-400"
                title="Compatibility & Provenance Report"
              >
                <FileText className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setActiveModal('assets')}
                className="flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-slate-200 backdrop-blur hover:border-amber-400"
                title="Load GRF / SPR / GAT"
              >
                <FolderOpen className="h-4 w-4 text-amber-400" />
              </button>
              <button
                type="button"
                onClick={() => setShowGatOverlay((v) => !v)}
                className={`flex min-h-[40px] items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold backdrop-blur ${
                  showGatOverlay
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-slate-700/90 bg-slate-950/85 text-slate-300'
                }`}
                title="Toggle GAT Walkability Grid (G)"
              >
                <Grid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setTouchPadEnabled((v) => !v)}
                className={`flex min-h-[40px] items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold backdrop-blur ${
                  touchPadEnabled
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700/90 bg-slate-950/85 text-slate-300'
                }`}
                title="Toggle Touch Controls"
              >
                <Gamepad2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setBgmEnabled((v) => !v)}
                className={`flex min-h-[40px] items-center justify-center rounded-lg border px-2.5 py-1.5 backdrop-blur ${
                  bgmEnabled && !muted
                    ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700/90 bg-slate-950/85 text-slate-400'
                }`}
                title={bgmEnabled ? 'Disable Music' : 'Enable Music'}
              >
                <Music className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleMute}
                className="flex min-h-[40px] items-center justify-center rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-slate-300 backdrop-blur hover:text-slate-100"
                title={muted ? 'Unmute All Audio' : 'Mute All Audio'}
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await persistCurrentChar(activeChar, false);
                  soundFx.stopBgm();
                  setScreen('CHAR_SELECT');
                }}
                className="flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-slate-300 backdrop-blur hover:border-rose-400"
                title="Return to Character Select"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* Desktop World Chat + Event Log (bottom-left) */}
          <div
            className={`pointer-events-auto fixed bottom-3 left-3 z-20 w-80 rounded-xl border border-slate-800/85 bg-slate-950/85 p-2.5 shadow-xl backdrop-blur-md ${
              chatDrawerOpen ? 'bottom-36 block' : 'hidden md:block'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between border-b border-slate-800 pb-1 text-[10px]">
              <span className="font-bold uppercase tracking-wider text-slate-400">
                World Chat &amp; Log
              </span>
              <button
                type="button"
                onClick={() => setChatScope((s) => (s === 'map' ? 'global' : 'map'))}
                className="font-mono font-semibold text-amber-300 hover:underline"
              >
                Scope: {chatScope === 'map' ? 'Map Room' : 'Global'}
              </button>
            </div>

            <div className="max-h-28 space-y-0.5 overflow-y-auto text-[11px] leading-snug">
              {chatMessages.slice(-4).map((cm) => (
                <div key={cm.id} className="text-emerald-200">
                  <span className="font-semibold text-amber-300">
                    [{cm.mapId === 'global' ? 'Global' : cm.mapId}] {cm.sender}:
                  </span>{' '}
                  {cm.text}
                </div>
              ))}
              {eventLog.slice(0, 3).map((line, i) => (
                <div key={`ev_${i}`} className={i === 0 ? 'text-slate-200' : 'text-slate-400'}>
                  {line}
                </div>
              ))}
            </div>

            <form onSubmit={handleSendChat} className="mt-2 flex items-center gap-1.5">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={
                  authoritativeOnline
                    ? wsConnected
                      ? 'Say something...'
                      : 'Connecting chat...'
                    : 'Offline log only'
                }
                disabled={!authoritativeOnline}
                maxLength={140}
                className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!wsConnected || !chatInput.trim()}
                className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded bg-amber-500 px-2 text-slate-950 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500"
                title="Send Chat"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>

          {/* Desktop Skill & Potion Hotbar */}
          <div className="pointer-events-auto fixed bottom-3 right-3 z-20 hidden items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/85 p-2 shadow-xl backdrop-blur-md md:flex">
            <button
              type="button"
              onClick={handleUseBestPotion}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 tabular-nums"
            >
              <span className="font-mono text-[10px] text-emerald-400">[1]</span>
              <Heart className="h-3.5 w-3.5" />
              <span>Pot ({totalPotions})</span>
            </button>

            {activeSkills.slice(0, 3).map((sk, idx) => (
              <button
                key={sk.id}
                type="button"
                onClick={() => worldBridgeRef.current?.triggerSkill(sk.id)}
                className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                <span className="font-mono text-[10px] text-sky-400">[{idx + 2}]</span>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{sk.name}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                worldBridgeRef.current?.pickupNearestDrop();
                worldBridgeRef.current?.interactNearestNpc();
              }}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-amber-400"
            >
              <span className="font-mono text-[10px] text-amber-400">[5]</span>
              <span>Loot / Talk</span>
            </button>

            <button
              type="button"
              onClick={() => worldBridgeRef.current?.triggerBasicAttack()}
              className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <Swords className="h-3.5 w-3.5" />
              <span>Atk</span>
            </button>
          </div>

          {/* Mobile Virtual Touch Controls */}
          {touchPadEnabled && (
            <MobileTouchControls
              touchVectorRef={touchVectorRef}
              skills={activeSkills}
              potionCount={totalPotions}
              onAttack={() => worldBridgeRef.current?.triggerBasicAttack()}
              onCastSkill={(skillId) => worldBridgeRef.current?.triggerSkill(skillId)}
              onUsePotion={handleUseBestPotion}
              onInteractOrPickup={() => {
                worldBridgeRef.current?.pickupNearestDrop();
                worldBridgeRef.current?.interactNearestNpc();
              }}
            />
          )}

          {/* Modals: Inventory, Stats/Skills, Quests/Party, NPC Dialog */}
          {activeModal === 'inventory' && (
            <InventoryWindow
              character={activeChar}
              itemsById={itemsById}
              jobsById={jobsById}
              serverConfig={serverConfig}
              onClose={() => setActiveModal(null)}
              onUseItem={handleUseItem}
              onEquipItem={handleEquipItem}
              onUnequipSlot={handleUnequipSlot}
              onDiscardItem={handleDiscardItem}
            />
          )}

          {activeModal === 'stats' && (
            <StatsSkillsWindow
              character={activeChar}
              itemsById={itemsById}
              jobsById={jobsById}
              skillsById={skillsById}
              activeBuffs={activeBuffs}
              serverConfig={serverConfig}
              onClose={() => setActiveModal(null)}
              onSpendStat={handleSpendStat}
              onCastSkill={(skillId) => worldBridgeRef.current?.triggerSkill(skillId)}
            />
          )}

          {activeModal === 'quests' && (
            <QuestsAndPartyModal
              character={activeChar}
              quests={gameConfig.quests || []}
              itemsById={itemsById}
              party={party}
              authoritativeOnline={authoritativeOnline}
              onClose={() => setActiveModal(null)}
              onPartyAction={handlePartyAction}
            />
          )}

          {activeModal === 'npc' && activeNpc && (
            <NpcDialogWindow
              npc={activeNpc}
              character={activeChar}
              items={gameConfig.items}
              itemsById={itemsById}
              kafraStorage={kafraStorage}
              npcNotice={npcNotice}
              onClose={() => {
                setActiveModal(null);
                setNpcNotice(null);
              }}
              onKafraHealAndSave={handleKafraHealAndSave}
              onDepositToStorage={handleDepositToStorage}
              onWithdrawFromStorage={handleWithdrawFromStorage}
              onBuyItem={handleBuyItem}
              onSellItem={handleSellItem}
              onPromoteJob={handlePromoteJob}
              onRefineSlot={handleRefineSlot}
              onCompoundCard={handleCompoundCard}
            />
          )}

          {/* Fallen in Battle Respawn Modal */}
          {activeChar.hp <= 0 && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
              <div className="w-full max-w-sm rounded-xl border border-rose-500/50 bg-slate-900 p-6 text-center shadow-2xl">
                <h2 className="font-display text-xl font-bold text-rose-300">
                  You Have Fallen
                </h2>
                <p className="mt-2 text-sm text-slate-300">
                  Return to your Kafra save point in{' '}
                  <span className="font-semibold text-amber-300">
                    {mapsById.get(activeChar.saveMapId)?.name || activeChar.saveMapId}
                  </span>{' '}
                  with restored HP &amp; SP.
                </p>
                <button
                  type="button"
                  onClick={handleRespawnAtSave}
                  className="mt-5 min-h-[44px] w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
                >
                  Return to Save Point
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Compatibility & Asset Provenance Report Modal (accessible across screens) */}
      {activeModal === 'compat' && (
        <CompatibilityReportModal
          report={compatReport}
          serverConfig={serverConfig}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* GRF / Binary Asset Importer Modal */}
      {activeModal === 'assets' && (
        <AssetImporterModal
          onClose={() => setActiveModal(null)}
          customAssets={customAssets}
          customGats={customGats}
          unsupportedFormats={gameConfig.manifest.unsupportedFormats}
          onBindCustomSprite={handleBindCustomSprite}
          onBindCustomGat={handleBindCustomGat}
          onResetAssets={handleResetCustomAssets}
        />
      )}
    </>
  );
}

export default App;

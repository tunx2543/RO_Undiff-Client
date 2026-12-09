import React, { useEffect, useRef } from 'react';
import { Application, Assets, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type {
  CharacterData,
  CustomGatOverride,
  CustomSpriteOverride,
  FloatingPopup,
  GroundDrop,
  ItemDef,
  JobClass,
  JobDef,
  LiveMonster,
  MapDef,
  MapNpc,
  MapPortal,
  MobNetworkState,
  MonsterDef,
  MonsterSpriteKey,
  RemotePlayerState,
  ServerConfigSnapshot,
  SkillDef,
} from '../../ro/types';
import {
  type ActiveBuff,
  calculateMonsterAttack,
  calculatePlayerAttack,
  computeDerivedStats,
  getMonsterRespawnDelayMs,
  pickSpacedSpawnPoint,
} from '../../ro/engine/gameLogic';
import { soundFx } from '../../ro/audio';

const TILE_W = 40;
const TILE_H = 34;

export type ServerWorldVisualEvent =
  | {
      type: 'combat:hit';
      attackerCharId: string;
      attackerX?: number;
      attackerY?: number;
      attackerJob?: JobClass;
      mobUid: string;
      x: number;
      y: number;
      damage: number;
      isCrit: boolean;
      isDouble: boolean;
      isMiss: boolean;
      elemMultiplier: number;
      skillId?: string;
      skillName?: string;
      skillElement?: string;
      mobHp: number;
      mobMaxHp: number;
      alive: boolean;
    }
  | {
      type: 'combat:popup';
      x: number;
      y: number;
      text: string;
      color: string;
      fxKind?: 'heal' | 'buff' | 'aoe';
      skillId?: string;
      element?: string;
    }
  | {
      type: 'combat:casting';
      charId: string;
      skillId?: string;
      skillName: string;
      element?: string;
      castMs: number;
      x: number;
      y: number;
    }
  | {
      type: 'combat:levelup';
      x: number;
      y: number;
    };

export interface WorldActionBridge {
  triggerBasicAttack: () => void;
  triggerSkill: (skillId: string) => void;
  pickupNearestDrop: () => void;
  interactNearestNpc: () => void;
  pushServerEvent: (ev: ServerWorldVisualEvent) => void;
  syncPlayerCoords: (x: number, y: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}

type SpriteNaturalFacing = 'left' | 'right' | 'front' | 'back';
type JobPoseKey = 'idle' | 'walk' | 'back' | 'attack';

// Exact natural orientation of each generated sprite pose so directional flips & back poses match movement.
const JOB_SPRITE_FACING: Record<JobClass, Record<JobPoseKey, SpriteNaturalFacing>> = {
  Novice: { idle: 'front', walk: 'front', back: 'back', attack: 'left' },
  Swordsman: { idle: 'front', walk: 'right', back: 'back', attack: 'right' },
  Mage: { idle: 'front', walk: 'left', back: 'back', attack: 'right' },
  Acolyte: { idle: 'front', walk: 'right', back: 'back', attack: 'left' },
  Archer: { idle: 'front', walk: 'left', back: 'back', attack: 'right' },
  Thief: { idle: 'front', walk: 'left', back: 'back', attack: 'right' },
  Merchant: { idle: 'front', walk: 'left', back: 'back', attack: 'right' },
};

function applyOrientedJobSprite(
  sprite: Sprite,
  job: JobClass,
  pose: JobPoseKey,
  tex: Texture,
  facingLeft: boolean,
  targetSizePx: number
) {
  if (sprite.texture !== tex) {
    sprite.texture = tex;
  }
  const natural = JOB_SPRITE_FACING[job]?.[pose] || 'front';
  const maxDim = Math.max(1, tex.width, tex.height);
  const baseScale = targetSizePx / maxDim;
  const flipX =
    natural === 'left'
      ? facingLeft
        ? 1
        : -1
      : natural === 'right'
        ? facingLeft
          ? -1
          : 1
        : 1;
  sprite.scale.set(flipX * baseScale, baseScale);
}

interface PixiWorldCanvasProps {
  authoritativeOnline: boolean;
  serverConfig: ServerConfigSnapshot;
  character: CharacterData;
  mapDef: MapDef;
  itemsById: Map<number, ItemDef>;
  monstersById: Map<number, MonsterDef>;
  jobsById: Map<JobClass, JobDef>;
  skillsById: Map<string, SkillDef>;
  activeBuffs: ActiveBuff[];
  remotePlayers: RemotePlayerState[];
  serverMobs: MobNetworkState[];
  customAssets: Map<string, CustomSpriteOverride>;
  customGats: Map<string, CustomGatOverride>;
  showGatOverlay: boolean;
  touchVectorRef: React.MutableRefObject<{ x: number; y: number }>;
  bridgeRef: React.MutableRefObject<WorldActionBridge | null>;
  onPlayerPosition: (x: number, y: number, dir: number) => void;
  onBroadcastMove: (x: number, y: number, dir: number, facingLeft: boolean) => void;
  onBroadcastAction: () => void;
  onServerAttackMob: (mobUid: string) => void;
  onServerUseSkill: (skillId: string, targetMobUid?: string | null) => void;
  onPlayerDamaged: (damage: number) => void;
  onMonsterKilled: (monster: MonsterDef, x: number, y: number) => void;
  onSpendSp: (cost: number) => boolean;
  onSpendZeny: (cost: number) => boolean;
  onHealPlayer: (amount: number) => void;
  onApplyBuff: (skill: SkillDef) => void;
  onStealItem: (itemId: number, qty: number, monsterName: string) => void;
  onInteractNpc: (npc: MapNpc) => void;
  onEnterPortal: (portal: MapPortal) => void;
  groundDrops: GroundDrop[];
  onPickupDrop: (drop: GroundDrop) => void;
  onSelectTarget: (
    target: { name: string; hp: number; maxHp: number; level: number; element?: string } | null
  ) => void;
  onLogEvent: (msg: string) => void;
  onZoomChange?: (zoom: number) => void;
}

const HOPPING_MOBS = new Set<MonsterSpriteKey>([
  'poring',
  'drops',
  'poporing',
  'mastering',
  'marin',
  'lunatic',
  'eclipse',
  'yoyo',
]);

const FLOATING_MOBS = new Set<MonsterSpriteKey>([
  'creamy',
  'hornet',
  'chonchon',
  'steelchonchon',
  'whisper',
  'ghostring',
  'familiar',
  'drainliar',
  'sohee',
]);

function getElementHexColor(element?: string): number {
  switch (element) {
    case 'Fire':
      return 0xfb923c;
    case 'Water':
      return 0x38bdf8;
    case 'Wind':
      return 0xfde047;
    case 'Earth':
      return 0x4ade80;
    case 'Poison':
      return 0xc084fc;
    case 'Holy':
      return 0xfef08a;
    case 'Shadow':
    case 'Undead':
      return 0xa78bfa;
    default:
      return 0x67e8f9;
  }
}

function spawnOfflineMonsters(
  mapDef: MapDef,
  monstersById: Map<number, MonsterDef>,
  isWalkable: (tx: number, ty: number) => boolean
): LiveMonster[] {
  const list: LiveMonster[] = [];
  let seq = 0;
  const now = performance.now();
  const avoidPoints: Array<{ x: number; y: number }> = [
    mapDef.spawnPoint,
    ...mapDef.portals.map((p) => ({ x: p.x, y: p.y })),
  ];

  for (const sp of mapDef.spawns) {
    const def = monstersById.get(sp.monsterId);
    if (!def) continue;
    const isBoss = def.name.includes('[MVP]') || def.name.includes('[Mini-Boss]');
    for (let i = 0; i < sp.count; i++) {
      const occupied = list.filter((m) => m.alive).map((m) => ({ x: m.x, y: m.y }));
      const pt = pickSpacedSpawnPoint({
        area: sp.area,
        mapWidth: mapDef.width,
        mapHeight: mapDef.height,
        isWalkable,
        occupied,
        avoid: avoidPoints,
        minMobSpacing: 4.3,
        minAvoidSpacing: 4.5,
      });
      const startAlive = isBoss ? Math.random() < 0.6 : Math.random() < 0.72;

      list.push({
        uid: `${mapDef.id}_mob_${seq++}`,
        def,
        x: pt.x,
        y: pt.y,
        homeX: pt.x,
        homeY: pt.y,
        spawnArea: { ...sp.area },
        hp: def.hp,
        maxHp: def.hp,
        alive: startAlive,
        respawnAt: startAlive ? 0 : now + 2000 + Math.random() * 14000,
        aggro: false,
        state: 'idle',
        animTimer: Math.random() * 1000,
        nextMoveAt: now + 900 + Math.random() * 2800,
        nextAttackAt: 0,
        targetX: pt.x,
        targetY: pt.y,
        facingLeft: Math.random() > 0.5,
      });
    }
  }

  return list;
}

export const PixiWorldCanvas: React.FC<PixiWorldCanvasProps> = ({
  authoritativeOnline,
  serverConfig,
  character,
  mapDef,
  itemsById,
  monstersById,
  jobsById,
  skillsById,
  activeBuffs,
  remotePlayers,
  serverMobs,
  customAssets,
  customGats,
  showGatOverlay,
  touchVectorRef,
  bridgeRef,
  onPlayerPosition,
  onBroadcastMove,
  onBroadcastAction,
  onServerAttackMob,
  onServerUseSkill,
  onPlayerDamaged,
  onMonsterKilled,
  onSpendSp,
  onSpendZeny,
  onHealPlayer,
  onApplyBuff,
  onStealItem,
  onInteractNpc,
  onEnterPortal,
  groundDrops,
  onPickupDrop,
  onSelectTarget,
  onLogEvent,
  onZoomChange,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapJumpRef = useRef<((wx: number, wy: number) => void) | null>(null);
  const [minimapOpen, setMinimapOpen] = React.useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );

  const authRef = useRef(authoritativeOnline);
  authRef.current = authoritativeOnline;
  const serverConfigRef = useRef(serverConfig);
  serverConfigRef.current = serverConfig;
  const charRef = useRef(character);
  charRef.current = character;
  const buffsRef = useRef(activeBuffs);
  buffsRef.current = activeBuffs;
  const remotePlayersRef = useRef(remotePlayers);
  remotePlayersRef.current = remotePlayers;
  const serverMobsRef = useRef(serverMobs);
  serverMobsRef.current = serverMobs;
  const dropsRef = useRef(groundDrops);
  dropsRef.current = groundDrops;
  const showGatRef = useRef(showGatOverlay);
  showGatRef.current = showGatOverlay;

  const callbacksRef = useRef({
    onPlayerPosition,
    onBroadcastMove,
    onBroadcastAction,
    onServerAttackMob,
    onServerUseSkill,
    onPlayerDamaged,
    onMonsterKilled,
    onSpendSp,
    onSpendZeny,
    onHealPlayer,
    onApplyBuff,
    onStealItem,
    onInteractNpc,
    onEnterPortal,
    onPickupDrop,
    onSelectTarget,
    onLogEvent,
    onZoomChange,
  });
  callbacksRef.current = {
    onPlayerPosition,
    onBroadcastMove,
    onBroadcastAction,
    onServerAttackMob,
    onServerUseSkill,
    onPlayerDamaged,
    onMonsterKilled,
    onSpendSp,
    onSpendZeny,
    onHealPlayer,
    onApplyBuff,
    onStealItem,
    onInteractNpc,
    onEnterPortal,
    onPickupDrop,
    onSelectTarget,
    onLogEvent,
    onZoomChange,
  };

  useEffect(() => {
    const containerEl = hostRef.current;
    if (!containerEl) return;

    let destroyed = false;
    let app: Application | null = null;

    const gatOverride = customGats.get(mapDef.id);
    const mapWidth = gatOverride?.width || mapDef.width;
    const mapHeight = gatOverride?.height || mapDef.height;
    const gatCells = gatOverride?.walkableCells || mapDef.gatCells;

    const isWalkable = (tx: number, ty: number): boolean => {
      const ix = Math.floor(tx);
      const iy = Math.floor(ty);
      if (ix < 0 || iy < 0 || ix >= mapWidth || iy >= mapHeight) return false;
      const val = gatCells[iy * mapWidth + ix];
      return val === 0;
    };

    const keysDown = new Set<string>();
    const playerPos = {
      x: charRef.current.x,
      y: charRef.current.y,
      dir: charRef.current.direction,
      facingLeft: false,
      movingNorth: false,
      walking: false,
      attackUntil: 0,
      nextAttackAt: 0,
      walkAnimTime: 0,
      movePath: [] as Array<{ x: number; y: number }>,
      targetMobUid: null as string | null,
      nextMobRepathAt: 0,
      pendingNpc: null as MapNpc | null,
      pendingDropUid: null as string | null,
      portalCooldownUntil: performance.now() + 900,
      castingUntil: 0,
      castDuration: 0,
      castLabel: '',
    };

    const MIN_ZOOM = 0.45;
    const MAX_ZOOM = 1.45;
    const DEFAULT_ZOOM = window.innerWidth < 768 ? 0.56 : 0.74;
    let targetZoom = DEFAULT_ZOOM;
    let currentZoom = DEFAULT_ZOOM;
    callbacksRef.current.onZoomChange?.(DEFAULT_ZOOM);

    const setCameraZoom = (next: number) => {
      const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(next.toFixed(2))));
      targetZoom = clamped;
      callbacksRef.current.onZoomChange?.(clamped);
    };

    const findNearestWalkableTile = (tx: number, ty: number): { x: number; y: number } | null => {
      const cx = Math.max(0, Math.min(mapWidth - 1, tx));
      const cy = Math.max(0, Math.min(mapHeight - 1, ty));
      if (isWalkable(cx, cy)) return { x: cx, y: cy };
      for (let r = 1; r <= 5; r++) {
        let best: { x: number; y: number; dist: number } | null = null;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (isWalkable(nx, ny)) {
              const d = dx * dx + dy * dy;
              if (!best || d < best.dist) {
                best = { x: nx, y: ny, dist: d };
              }
            }
          }
        }
        if (best) return { x: best.x, y: best.y };
      }
      return null;
    };

    // 8-direction A* grid pathfinding on GAT cells (no corner-cutting)
    const findPath = (startX: number, startY: number, goalX: number, goalY: number): Array<{ x: number; y: number }> => {
      const startTile = findNearestWalkableTile(Math.floor(startX), Math.floor(startY));
      const goalTile = findNearestWalkableTile(Math.floor(goalX), Math.floor(goalY));
      if (!startTile || !goalTile) return [];
      if (startTile.x === goalTile.x && startTile.y === goalTile.y) {
        return isWalkable(goalX, goalY) ? [{ x: goalX, y: goalY }] : [{ x: goalTile.x + 0.5, y: goalTile.y + 0.5 }];
      }

      const total = mapWidth * mapHeight;
      const startIdx = startTile.y * mapWidth + startTile.x;
      const goalIdx = goalTile.y * mapWidth + goalTile.x;

      const gScore = new Float32Array(total).fill(Infinity);
      const cameFrom = new Int32Array(total).fill(-1);
      const closed = new Uint8Array(total);
      gScore[startIdx] = 0;

      const heuristic = (idx: number) => {
        const ix = idx % mapWidth;
        const iy = Math.floor(idx / mapWidth);
        const dx = Math.abs(ix - goalTile.x);
        const dy = Math.abs(iy - goalTile.y);
        return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
      };

      const open: Array<{ idx: number; f: number }> = [{ idx: startIdx, f: heuristic(startIdx) }];
      const dirs: Array<[number, number, number]> = [
        [1, 0, 1],
        [-1, 0, 1],
        [0, 1, 1],
        [0, -1, 1],
        [1, 1, Math.SQRT2],
        [-1, 1, Math.SQRT2],
        [1, -1, Math.SQRT2],
        [-1, -1, Math.SQRT2],
      ];

      let found = false;
      let iter = 0;
      while (open.length > 0 && iter < 1800) {
        iter++;
        let bestPos = 0;
        for (let i = 1; i < open.length; i++) {
          if (open[i].f < open[bestPos].f) bestPos = i;
        }
        const current = open[bestPos];
        open[bestPos] = open[open.length - 1];
        open.pop();

        if (current.idx === goalIdx) {
          found = true;
          break;
        }
        if (closed[current.idx]) continue;
        closed[current.idx] = 1;

        const cx = current.idx % mapWidth;
        const cy = Math.floor(current.idx / mapWidth);

        for (const [dx, dy, cost] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (!isWalkable(nx, ny)) continue;
          if (dx !== 0 && dy !== 0 && (!isWalkable(cx + dx, cy) || !isWalkable(cx, cy + dy))) {
            continue;
          }
          const nIdx = ny * mapWidth + nx;
          if (closed[nIdx]) continue;
          const tentativeG = gScore[current.idx] + cost;
          if (tentativeG < gScore[nIdx]) {
            cameFrom[nIdx] = current.idx;
            gScore[nIdx] = tentativeG;
            open.push({ idx: nIdx, f: tentativeG + heuristic(nIdx) });
          }
        }
      }

      if (!found) {
        return isWalkable(goalX, goalY) ? [{ x: goalX, y: goalY }] : [];
      }

      const rawPath: Array<{ x: number; y: number }> = [];
      let cur = goalIdx;
      while (cur !== -1 && cur !== startIdx) {
        rawPath.push({
          x: (cur % mapWidth) + 0.5,
          y: Math.floor(cur / mapWidth) + 0.5,
        });
        cur = cameFrom[cur];
      }
      rawPath.reverse();
      if (rawPath.length > 0 && isWalkable(goalX, goalY) && Math.floor(goalX) === goalTile.x && Math.floor(goalY) === goalTile.y) {
        rawPath[rawPath.length - 1] = { x: goalX, y: goalY };
      }
      return rawPath;
    };

    const setWalkDestination = (gx: number, gy: number) => {
      const clampedX = Math.max(0.5, Math.min(mapWidth - 0.5, gx));
      const clampedY = Math.max(0.5, Math.min(mapHeight - 0.5, gy));
      const path = findPath(playerPos.x, playerPos.y, clampedX, clampedY);
      playerPos.movePath = path;
    };

    minimapJumpRef.current = (wx: number, wy: number) => {
      if (charRef.current.hp <= 0) return;
      playerPos.targetMobUid = null;
      playerPos.pendingNpc = null;
      playerPos.pendingDropUid = null;
      callbacksRef.current.onSelectTarget(null);
      setWalkDestination(wx, wy);
    };

    // Offline single-player mob simulation state (unused when authoritativeOnline === true)
    const offlineMonsters = spawnOfflineMonsters(mapDef, monstersById, isWalkable);
    // Unified view backing state for rendering & targeting
    const syncedServerMobs = new Map<string, LiveMonster>();
    const popups: Array<FloatingPopup & { offsetX: number; isBig?: boolean }> = [];
    const skillCooldowns = new Map<string, number>();

    interface ActiveVfx {
      gfx: Graphics;
      createdAt: number;
      durationMs: number;
      onTop: boolean;
      update: (t: number, ageMs: number) => void;
    }
    const activeVfxList: ActiveVfx[] = [];
    let pendingEffectsAttached = false;
    let attachVfxHelpers: {
      spawnHitReaction: (mobUid: string) => void;
      spawnAttackVisual: (opts: {
        fromX: number;
        fromY: number;
        toX: number;
        toY: number;
        job?: JobClass;
        skillId?: string;
        element?: string;
        isCrit?: boolean;
        isDouble?: boolean;
        isMiss?: boolean;
      }) => void;
      spawnRingEffect: (x: number, y: number, color: number, maxRadius: number, durationMs?: number) => void;
      spawnHealEffect: (x: number, y: number) => void;
      spawnBuffEffect: (x: number, y: number) => void;
      spawnLevelUpEffect: (x: number, y: number) => void;
      spawnAoeEffect: (x: number, y: number, skillId?: string, element?: string) => void;
      spawnDeathEffect: (x: number, y: number, isBoss?: boolean) => void;
      spawnCastCircle: (charId: string, x: number, y: number, castMs: number, element?: string) => void;
      triggerLunge: (toX: number, toY: number) => void;
    } | null = null;
    void pendingEffectsAttached;

    const getVisibleMonsters = (): LiveMonster[] => {
      if (authRef.current) {
        return Array.from(syncedServerMobs.values());
      }
      return offlineMonsters;
    };

    const addPopup = (x: number, y: number, text: string, color: string, isBig = false) => {
      popups.push({
        id: `${Date.now()}_${Math.random()}`,
        x,
        y,
        text,
        color,
        createdAt: performance.now(),
        offsetX: (Math.random() - 0.5) * 18,
        isBig,
      });
    };

    const handleOfflineMonsterDefeat = (mob: LiveMonster, now: number) => {
      mob.alive = false;
      mob.aggro = false;
      mob.respawnAt = now + getMonsterRespawnDelayMs(mob.def);
      const isBoss = mob.def.name.includes('[MVP]') || mob.def.name.includes('[Mini-Boss]');
      attachVfxHelpers?.spawnDeathEffect(mob.x, mob.y, isBoss);
      if (playerPos.targetMobUid === mob.uid) {
        playerPos.targetMobUid = null;
        callbacksRef.current.onSelectTarget(null);
      }
      addPopup(mob.x, mob.y - 1.7, `+${mob.def.baseExp} EXP`, '#34d399');
      callbacksRef.current.onMonsterKilled(mob.def, mob.x, mob.y);
    };

    const performOfflineAttackOnMonster = (mob: LiveMonster, skill?: SkillDef) => {
      const now = performance.now();
      const c = charRef.current;
      const derived = computeDerivedStats(
        c,
        itemsById,
        jobsById,
        buffsRef.current,
        serverConfigRef.current
      );
      const res = calculatePlayerAttack(
        derived,
        mob.def,
        skill,
        c.job,
        serverConfigRef.current
      );

      playerPos.facingLeft = mob.x < playerPos.x;
      playerPos.attackUntil = now + 260;
      attachVfxHelpers?.triggerLunge(mob.x, mob.y);
      callbacksRef.current.onBroadcastAction();

      attachVfxHelpers?.spawnAttackVisual({
        fromX: playerPos.x,
        fromY: playerPos.y,
        toX: mob.x,
        toY: mob.y,
        job: c.job,
        skillId: skill?.id,
        element: skill?.element,
        isCrit: res.isCrit,
        isDouble: res.isDouble,
        isMiss: res.isMiss,
      });

      if (res.isMiss) {
        addPopup(mob.x, mob.y - 1.1, 'MISS', '#cbd5e1');
        callbacksRef.current.onLogEvent(`Missed ${mob.def.name}.`);
      } else {
        mob.hp = Math.max(0, mob.hp - res.damage);
        mob.aggro = true;
        mob.state = 'hurt';
        mob.animTimer = 250;
        attachVfxHelpers?.spawnHitReaction(mob.uid);

        if (skill?.type === 'magic') {
          soundFx.playMagic();
        } else if (res.isCrit || res.isDouble) {
          soundFx.playCrit();
        } else {
          soundFx.playHit();
        }

        const elemTag =
          res.elemMultiplier >= 1.25
            ? ' WEAK!'
            : res.elemMultiplier <= 0.5
              ? ' RESIST'
              : '';
        const label = res.isDouble
          ? `DOUBLE ${res.damage}!`
          : res.isCrit
            ? `CRIT ${res.damage}!`
            : skill
              ? `${skill.name} ${res.damage}${elemTag}`
              : `${res.damage}${elemTag}`;
        const color = res.isDouble
          ? '#f472b6'
          : res.isCrit
            ? '#fbbf24'
            : skill?.type === 'magic'
              ? '#38bdf8'
              : res.elemMultiplier >= 1.25
                ? '#fde047'
                : '#ffffff';
        addPopup(mob.x, mob.y - 1.1, label, color, Boolean(res.isCrit || res.isDouble || skill));

        if (mob.hp <= 0) {
          handleOfflineMonsterDefeat(mob, now);
        } else {
          callbacksRef.current.onSelectTarget({
            name: mob.def.name,
            hp: mob.hp,
            maxHp: mob.maxHp,
            level: mob.def.level,
            element: mob.def.element,
          });
        }
      }
    };

    const findNearestLivingMonster = (maxDist: number): LiveMonster | null => {
      let best: LiveMonster | null = null;
      let bestDist = maxDist;
      for (const m of getVisibleMonsters()) {
        if (!m.alive) continue;
        const d = Math.hypot(m.x - playerPos.x, m.y - playerPos.y);
        if (d <= bestDist) {
          bestDist = d;
          best = m;
        }
      }
      return best;
    };

    const triggerBasicAttack = () => {
      const now = performance.now();
      const c = charRef.current;
      if (c.hp <= 0) return;

      const list = getVisibleMonsters();
      let target = playerPos.targetMobUid
        ? list.find((m) => m.uid === playerPos.targetMobUid && m.alive) || null
        : null;
      if (!target) {
        target = findNearestLivingMonster(6.8);
        if (target) {
          playerPos.targetMobUid = target.uid;
          callbacksRef.current.onSelectTarget({
            name: target.def.name,
            hp: target.hp,
            maxHp: target.maxHp,
            level: target.def.level,
            element: target.def.element,
          });
        }
      }
      if (!target) {
        playerPos.attackUntil = now + 200;
        if (!authRef.current) {
          callbacksRef.current.onBroadcastAction();
        }
        soundFx.playHit();
        return;
      }

      const dist = Math.hypot(target.x - playerPos.x, target.y - playerPos.y);
      const attackRange = c.job === 'Archer' ? 6.2 : c.job === 'Mage' ? 5.5 : 2.3;
      if (dist > attackRange) {
        setWalkDestination(target.x, target.y);
        return;
      }

      if (now >= playerPos.nextAttackAt) {
        const derived = computeDerivedStats(
          c,
          itemsById,
          jobsById,
          buffsRef.current,
          serverConfigRef.current
        );
        playerPos.nextAttackAt = now + derived.attackDelayMs;
        if (authRef.current) {
          playerPos.facingLeft = target.x < playerPos.x;
          playerPos.movingNorth = false;
          playerPos.attackUntil = now + 260;
          callbacksRef.current.onBroadcastMove(
            Number(playerPos.x.toFixed(2)),
            Number(playerPos.y.toFixed(2)),
            playerPos.dir,
            playerPos.facingLeft
          );
          callbacksRef.current.onServerAttackMob(target.uid);
        } else {
          performOfflineAttackOnMonster(target);
        }
      }
    };

    const triggerSkill = (skillId: string) => {
      const now = performance.now();
      const c = charRef.current;
      if (c.hp <= 0) return;
      const skill = skillsById.get(skillId);
      if (!skill) return;

      if (authRef.current) {
        // Server handles cooldown, SP, cast time, damage, buffs, heals, AoE, steal cleanly.
        const list = getVisibleMonsters();
        let targetUid = playerPos.targetMobUid;
        if (skill.type === 'melee' || skill.type === 'magic' || skill.type === 'steal') {
          let target = targetUid
            ? list.find((m) => m.uid === targetUid && m.alive) || null
            : null;
          if (!target) {
            target = findNearestLivingMonster(skill.range);
            if (target) {
              targetUid = target.uid;
              playerPos.targetMobUid = target.uid;
            }
          }
          if (target && Math.hypot(target.x - playerPos.x, target.y - playerPos.y) > skill.range) {
            setWalkDestination(target.x, target.y);
            callbacksRef.current.onLogEvent(`Moving into range for ${skill.name}...`);
            return;
          }
        }
        callbacksRef.current.onBroadcastMove(
          Number(playerPos.x.toFixed(2)),
          Number(playerPos.y.toFixed(2)),
          playerPos.dir,
          playerPos.facingLeft
        );
        callbacksRef.current.onServerUseSkill(skillId, targetUid);
        return;
      }

      // Offline Single-Player Skill Execution
      const readyAt = skillCooldowns.get(skillId) || 0;
      if (now < readyAt) {
        callbacksRef.current.onLogEvent(`${skill.name} is cooling down.`);
        return;
      }

      if (skill.type === 'buff') {
        if (!callbacksRef.current.onSpendSp(skill.spCost)) {
          addPopup(playerPos.x, playerPos.y - 1.2, 'LOW SP', '#60a5fa');
          return;
        }
        skillCooldowns.set(skillId, now + skill.cooldownMs);
        callbacksRef.current.onApplyBuff(skill);
        soundFx.playHeal();
        attachVfxHelpers?.spawnBuffEffect(playerPos.x, playerPos.y);
        addPopup(playerPos.x, playerPos.y - 1.3, skill.name.toUpperCase(), '#fbbf24', true);
        return;
      }

      if (skill.type === 'heal') {
        const targetedMob = playerPos.targetMobUid
          ? offlineMonsters.find((m) => m.uid === playerPos.targetMobUid && m.alive) || null
          : null;
        if (
          skill.id === 'AL_HEAL' &&
          targetedMob &&
          targetedMob.def.element === 'Undead' &&
          Math.hypot(targetedMob.x - playerPos.x, targetedMob.y - playerPos.y) <=
            (skill.range || 6.5)
        ) {
          if (!callbacksRef.current.onSpendSp(skill.spCost)) {
            addPopup(playerPos.x, playerPos.y - 1.2, 'LOW SP', '#60a5fa');
            return;
          }
          skillCooldowns.set(skillId, now + skill.cooldownMs);
          playerPos.facingLeft = targetedMob.x < playerPos.x;
          playerPos.attackUntil = now + 260;
          attachVfxHelpers?.triggerLunge(targetedMob.x, targetedMob.y);
          attachVfxHelpers?.spawnAttackVisual({
            fromX: playerPos.x,
            fromY: playerPos.y,
            toX: targetedMob.x,
            toY: targetedMob.y,
            job: c.job,
            skillId: 'AL_HOLYLIGHT',
            element: 'Holy',
          });

          const holyDmg = Math.round(
            ((skill.power || 105) + c.baseLevel * 5 + c.stats.int * 4) * 1.5
          );
          targetedMob.hp = Math.max(0, targetedMob.hp - holyDmg);
          targetedMob.aggro = true;
          targetedMob.state = 'hurt';
          targetedMob.animTimer = 250;
          attachVfxHelpers?.spawnHitReaction(targetedMob.uid);
          soundFx.playMagic();
          addPopup(targetedMob.x, targetedMob.y - 1.1, `HOLY ${holyDmg}!`, '#fde047', true);

          if (targetedMob.hp <= 0) {
            handleOfflineMonsterDefeat(targetedMob, now);
          } else {
            callbacksRef.current.onSelectTarget({
              name: targetedMob.def.name,
              hp: targetedMob.hp,
              maxHp: targetedMob.maxHp,
              level: targetedMob.def.level,
              element: targetedMob.def.element,
            });
          }
          return;
        }

        if (!callbacksRef.current.onSpendSp(skill.spCost)) {
          addPopup(playerPos.x, playerPos.y - 1.2, 'LOW SP', '#60a5fa');
          return;
        }
        skillCooldowns.set(skillId, now + skill.cooldownMs);
        const healAmt = (skill.power || 30) + c.baseLevel * 4 + c.stats.int * 3;
        callbacksRef.current.onHealPlayer(healAmt);
        soundFx.playHeal();
        attachVfxHelpers?.spawnHealEffect(playerPos.x, playerPos.y);
        addPopup(playerPos.x, playerPos.y - 1.2, `+${healAmt} HP`, '#34d399', true);
        callbacksRef.current.onLogEvent(`Cast ${skill.name}, restored ${healAmt} HP.`);
        return;
      }

      if (skill.type === 'aoe') {
        const nearby = offlineMonsters.filter(
          (m) => m.alive && Math.hypot(m.x - playerPos.x, m.y - playerPos.y) <= skill.range
        );
        if (nearby.length === 0) {
          callbacksRef.current.onLogEvent(`No monsters within ${skill.name} range.`);
          return;
        }
        if (!callbacksRef.current.onSpendSp(skill.spCost)) {
          addPopup(playerPos.x, playerPos.y - 1.2, 'LOW SP', '#60a5fa');
          return;
        }
        skillCooldowns.set(skillId, now + skill.cooldownMs);
        attachVfxHelpers?.spawnAoeEffect(playerPos.x, playerPos.y, skill.id, skill.element);
        for (const mob of nearby) {
          performOfflineAttackOnMonster(mob, skill);
        }
        return;
      }

      let target = playerPos.targetMobUid
        ? offlineMonsters.find((m) => m.uid === playerPos.targetMobUid && m.alive) || null
        : null;
      if (!target) {
        target = findNearestLivingMonster(skill.range);
        if (target) playerPos.targetMobUid = target.uid;
      }
      if (!target) {
        callbacksRef.current.onLogEvent(`Select or approach a monster to use ${skill.name}.`);
        return;
      }
      const dist = Math.hypot(target.x - playerPos.x, target.y - playerPos.y);
      if (dist > skill.range) {
        setWalkDestination(target.x, target.y);
        callbacksRef.current.onLogEvent(`Moving into range for ${skill.name}...`);
        return;
      }

      if (skill.zenyCost && c.zeny < skill.zenyCost) {
        addPopup(playerPos.x, playerPos.y - 1.2, `NEED ${skill.zenyCost}Z`, '#fbbf24');
        callbacksRef.current.onLogEvent(`${skill.name} requires ${skill.zenyCost} Zeny.`);
        return;
      }
      if (!callbacksRef.current.onSpendSp(skill.spCost)) {
        addPopup(playerPos.x, playerPos.y - 1.2, 'LOW SP', '#60a5fa');
        return;
      }
      if (skill.zenyCost && !callbacksRef.current.onSpendZeny(skill.zenyCost)) {
        return;
      }

      skillCooldowns.set(skillId, now + skill.cooldownMs);

      if (skill.type === 'steal') {
        playerPos.facingLeft = target.x < playerPos.x;
        playerPos.attackUntil = now + 220;
        const stealChance = Math.min(0.85, 0.4 + c.stats.dex * 0.015);
        if (target.def.drops.length > 0 && Math.random() <= stealChance) {
          const picked =
            target.def.drops[Math.floor(Math.random() * target.def.drops.length)];
          const stolenItem = itemsById.get(picked.itemId);
          soundFx.playPickup();
          callbacksRef.current.onStealItem(picked.itemId, 1, target.def.name);
          addPopup(
            target.x,
            target.y - 1.2,
            `STOLE ${stolenItem?.name || 'Item'}!`,
            '#fde047'
          );
        } else {
          soundFx.playHit();
          addPopup(target.x, target.y - 1.2, 'STEAL FAIL', '#94a3b8');
          callbacksRef.current.onLogEvent(`Steal attempt on ${target.def.name} failed.`);
        }
        return;
      }

      if (skill.type === 'magic') {
        attachVfxHelpers?.spawnCastCircle(
          c.id,
          playerPos.x,
          playerPos.y,
          Math.max(320, skill.castTimeMs || 450),
          skill.element
        );
      }
      performOfflineAttackOnMonster(target, skill);
    };

    const pickupNearestDrop = () => {
      let best: GroundDrop | null = null;
      let bestDist = 3.2;
      for (const drop of dropsRef.current) {
        const d = Math.hypot(drop.x - playerPos.x, drop.y - playerPos.y);
        if (d <= bestDist) {
          bestDist = d;
          best = drop;
        }
      }
      if (best) {
        soundFx.playPickup();
        callbacksRef.current.onPickupDrop(best);
      }
    };

    const interactNearestNpc = () => {
      let best: MapNpc | null = null;
      let bestDist = 3.6;
      for (const npc of mapDef.npcs) {
        const d = Math.hypot(npc.x - playerPos.x, npc.y - playerPos.y);
        if (d <= bestDist) {
          bestDist = d;
          best = npc;
        }
      }
      if (best) {
        callbacksRef.current.onInteractNpc(best);
      }
    };

    const pushServerEvent = (ev: ServerWorldVisualEvent) => {
      const now = performance.now();
      if (ev.type === 'combat:hit') {
        if (ev.attackerCharId === charRef.current.id) {
          playerPos.attackUntil = now + 260;
          attachVfxHelpers?.triggerLunge(ev.x, ev.y);
        }
        const fromX = ev.attackerX ?? (ev.attackerCharId === charRef.current.id ? playerPos.x : ev.x);
        const fromY = ev.attackerY ?? (ev.attackerCharId === charRef.current.id ? playerPos.y : ev.y);
        attachVfxHelpers?.spawnAttackVisual({
          fromX,
          fromY,
          toX: ev.x,
          toY: ev.y,
          job: ev.attackerJob || (ev.attackerCharId === charRef.current.id ? charRef.current.job : undefined),
          skillId: ev.skillId,
          element: ev.skillElement,
          isCrit: ev.isCrit,
          isDouble: ev.isDouble,
          isMiss: ev.isMiss,
        });

        if (ev.isMiss) {
          addPopup(ev.x, ev.y - 1.1, 'MISS', '#cbd5e1');
        } else {
          attachVfxHelpers?.spawnHitReaction(ev.mobUid);
          if (ev.isCrit || ev.isDouble) {
            soundFx.playCrit();
          } else if (ev.skillName) {
            soundFx.playMagic();
          } else {
            soundFx.playHit();
          }
          const elemTag =
            ev.elemMultiplier >= 1.25
              ? ' WEAK!'
              : ev.elemMultiplier <= 0.5
                ? ' RESIST'
                : '';
          const label = ev.isDouble
            ? `DOUBLE ${ev.damage}!`
            : ev.isCrit
              ? `CRIT ${ev.damage}!`
              : ev.skillName
                ? `${ev.skillName} ${ev.damage}${elemTag}`
                : `${ev.damage}${elemTag}`;
          const color = ev.isDouble
            ? '#f472b6'
            : ev.isCrit
              ? '#fbbf24'
              : ev.elemMultiplier >= 1.25
                ? '#fde047'
                : ev.skillName
                  ? '#38bdf8'
                  : '#ffffff';
          addPopup(ev.x, ev.y - 1.1, label, color, Boolean(ev.isCrit || ev.isDouble || ev.skillName));
        }

        const mob = syncedServerMobs.get(ev.mobUid);
        if (mob) {
          const wasAlive = mob.alive;
          mob.hp = ev.mobHp;
          mob.alive = ev.alive;
          if (!ev.alive) {
            if (wasAlive) {
              const isBoss =
                mob.def.name.includes('[MVP]') || mob.def.name.includes('[Mini-Boss]');
              attachVfxHelpers?.spawnDeathEffect(ev.x, ev.y, isBoss);
            }
            addPopup(ev.x, ev.y - 1.7, 'DEFEATED!', '#34d399', true);
            if (playerPos.targetMobUid === ev.mobUid) {
              playerPos.targetMobUid = null;
              callbacksRef.current.onSelectTarget(null);
            }
          } else if (playerPos.targetMobUid === ev.mobUid) {
            callbacksRef.current.onSelectTarget({
              name: mob.def.name,
              hp: ev.mobHp,
              maxHp: ev.mobMaxHp,
              level: mob.def.level,
              element: mob.def.element,
            });
          }
        }
      } else if (ev.type === 'combat:popup') {
        addPopup(ev.x, ev.y, ev.text, ev.color, Boolean(ev.fxKind));
        if (ev.fxKind === 'heal') {
          soundFx.playHeal();
          attachVfxHelpers?.spawnHealEffect(ev.x, ev.y + 1.0);
        } else if (ev.fxKind === 'buff') {
          soundFx.playHeal();
          attachVfxHelpers?.spawnBuffEffect(ev.x, ev.y + 1.1);
        } else if (ev.fxKind === 'aoe') {
          attachVfxHelpers?.spawnAoeEffect(ev.x, ev.y, ev.skillId, ev.element);
        } else if (ev.text.startsWith('+')) {
          soundFx.playHeal();
        } else if (ev.text.startsWith('-')) {
          soundFx.playHit();
        }
      } else if (ev.type === 'combat:casting') {
        if (ev.charId === charRef.current.id) {
          playerPos.castingUntil = now + ev.castMs;
          playerPos.castDuration = Math.max(100, ev.castMs);
          playerPos.castLabel = ev.skillName;
        }
        attachVfxHelpers?.spawnCastCircle(ev.charId, ev.x, ev.y, ev.castMs, ev.element);
      } else if (ev.type === 'combat:levelup') {
        attachVfxHelpers?.spawnLevelUpEffect(ev.x, ev.y);
        addPopup(ev.x, ev.y - 1.8, 'LEVEL UP!', '#fde047', true);
      }
    };

    const syncPlayerCoords = (x: number, y: number) => {
      playerPos.x = x;
      playerPos.y = y;
      playerPos.movePath = [];
      playerPos.movingNorth = false;
      playerPos.targetMobUid = null;
      playerPos.pendingNpc = null;
      playerPos.pendingDropUid = null;
    };

    bridgeRef.current = {
      triggerBasicAttack,
      triggerSkill,
      pickupNearestDrop,
      interactNearestNpc,
      pushServerEvent,
      syncPlayerCoords,
      zoomIn: () => setCameraZoom(targetZoom + 0.1),
      zoomOut: () => setCameraZoom(targetZoom - 0.1),
      resetZoom: () => setCameraZoom(DEFAULT_ZOOM),
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      keysDown.add(k);
      if (k === ' ' || k === 'control') {
        e.preventDefault();
        triggerBasicAttack();
      } else if (k === 'f' || k === 'z') {
        pickupNearestDrop();
      } else if (k === 'e') {
        interactNearestNpc();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysDown.delete(e.key.toLowerCase());
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    let cleanupCanvasListeners: (() => void) | null = null;

    (async () => {
      const pixiApp = new Application();
      await pixiApp.init({
        resizeTo: containerEl,
        backgroundColor: 0x0f172a,
        antialias: false,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      });

      if (destroyed) {
        pixiApp.destroy(true, { children: true });
        return;
      }

      app = pixiApp;
      containerEl.innerHTML = '';
      containerEl.appendChild(pixiApp.canvas);
      pixiApp.canvas.style.display = 'block';
      pixiApp.canvas.style.width = '100%';
      pixiApp.canvas.style.height = '100%';
      pixiApp.canvas.style.touchAction = 'none';

      const texCache = new Map<string, Texture>();
      const loadTex = async (key: string, fallbackUrl: string): Promise<Texture> => {
        if (texCache.has(key)) return texCache.get(key)!;
        const custom = customAssets.get(key);
        const url = custom?.frames?.[0] || fallbackUrl;
        const tex = await Assets.load<Texture>(url);
        texCache.set(key, tex);
        return tex;
      };

      const jobKeys: JobClass[] = [
        'Novice',
        'Swordsman',
        'Mage',
        'Acolyte',
        'Archer',
        'Thief',
        'Merchant',
      ];
      const jobTextures = new Map<
        JobClass,
        { idle: Texture; walk: Texture; back: Texture; attack: Texture }
      >();

      const mapUrl =
        customAssets.get(`map:${mapDef.id}`)?.frames?.[0] || mapDef.background;
      const bgTex = await Assets.load<Texture>(mapUrl);

      for (const j of jobKeys) {
        const low = j.toLowerCase();
        const customJob = customAssets.get(low);
        if (customJob && customJob.frames.length > 0) {
          const t0 = await Assets.load<Texture>(customJob.frames[0]);
          const t1 = customJob.frames[1]
            ? await Assets.load<Texture>(customJob.frames[1])
            : t0;
          const t2 = customJob.frames[2]
            ? await Assets.load<Texture>(customJob.frames[2])
            : t0;
          const t3 = customJob.frames[3]
            ? await Assets.load<Texture>(customJob.frames[3])
            : t1;
          jobTextures.set(j, { idle: t0, walk: t1, back: t2, attack: t3 });
        } else {
          jobTextures.set(j, {
            idle: await loadTex(`${low}_idle`, `/api/assets/sprites/jobs/${low}_idle.png`),
            walk: await loadTex(`${low}_walk`, `/api/assets/sprites/jobs/${low}_walk.png`),
            back: await loadTex(`${low}_back`, `/api/assets/sprites/jobs/${low}_back.png`),
            attack: await loadTex(`${low}_attack`, `/api/assets/sprites/jobs/${low}_attack.png`),
          });
        }
      }

      const dynamicMobKeys = Array.from(
        new Set(Array.from(monstersById.values()).map((m) => m.spriteKey))
      );
      const mobKeys: MonsterSpriteKey[] =
        dynamicMobKeys.length > 0 ? dynamicMobKeys : ['poring', 'lunatic', 'fabre'];
      const mobTextures = new Map<string, Texture[]>();
      for (const mk of mobKeys) {
        const customMob = customAssets.get(mk);
        if (customMob && customMob.frames.length > 0) {
          const loaded = await Promise.all(
            customMob.frames.slice(0, 4).map((f) => Assets.load<Texture>(f))
          );
          while (loaded.length < 4) loaded.push(loaded[0]);
          mobTextures.set(mk, loaded);
        } else {
          mobTextures.set(
            mk,
            await Promise.all([
              loadTex(`${mk}_0`, `/api/assets/sprites/monsters/${mk}_0.png`),
              loadTex(`${mk}_1`, `/api/assets/sprites/monsters/${mk}_1.png`),
              loadTex(`${mk}_2`, `/api/assets/sprites/monsters/${mk}_2.png`),
              loadTex(`${mk}_3`, `/api/assets/sprites/monsters/${mk}_3.png`),
            ])
          );
        }
      }

      const npcTextures = new Map<string, Texture>();
      for (const nk of [
        'npc_kafra',
        'npc_dealer',
        'npc_jobmaster',
        'npc_blacksmith',
        'warp_portal',
      ]) {
        npcTextures.set(nk, await loadTex(nk, `/api/assets/sprites/npcs/${nk}.png`));
      }

      if (destroyed) return;

      const worldPxW = mapWidth * TILE_W;
      const worldPxH = mapHeight * TILE_H;

      const worldLayer = new Container();
      pixiApp.stage.addChild(worldLayer);

      const bgSprite = new Sprite(bgTex);
      bgSprite.width = worldPxW;
      bgSprite.height = worldPxH;
      worldLayer.addChild(bgSprite);

      const gatGraphics = new Graphics();
      for (let ty = 0; ty < mapHeight; ty++) {
        for (let tx = 0; tx < mapWidth; tx++) {
          const blocked = gatCells[ty * mapWidth + tx] !== 0;
          if (blocked) {
            gatGraphics.rect(tx * TILE_W, ty * TILE_H, TILE_W, TILE_H);
            gatGraphics.fill({ color: 0xef4444, alpha: 0.25 });
          } else {
            gatGraphics.rect(tx * TILE_W, ty * TILE_H, TILE_W, TILE_H);
            gatGraphics.stroke({ color: 0x38bdf8, width: 1, alpha: 0.14 });
          }
        }
      }
      gatGraphics.visible = showGatRef.current;
      worldLayer.addChild(gatGraphics);

      const groundVfxLayer = new Container();
      worldLayer.addChild(groundVfxLayer);

      const pathTrailGraphics = new Graphics();
      groundVfxLayer.addChild(pathTrailGraphics);

      const buffAuraGraphics = new Graphics();
      groundVfxLayer.addChild(buffAuraGraphics);

      const moveMarker = new Graphics();
      // Classic RO isometric diamond target cursor
      moveMarker.moveTo(0, -10);
      moveMarker.lineTo(18, 0);
      moveMarker.lineTo(0, 10);
      moveMarker.lineTo(-18, 0);
      moveMarker.closePath();
      moveMarker.fill({ color: 0x34d399, alpha: 0.22 });
      moveMarker.stroke({ color: 0x22d3ee, width: 2 });
      moveMarker.moveTo(0, -5);
      moveMarker.lineTo(9, 0);
      moveMarker.lineTo(0, 5);
      moveMarker.lineTo(-9, 0);
      moveMarker.closePath();
      moveMarker.stroke({ color: 0xfef08a, width: 1.5 });
      moveMarker.visible = false;
      groundVfxLayer.addChild(moveMarker);

      const entityLayer = new Container();
      entityLayer.sortableChildren = true;
      worldLayer.addChild(entityLayer);

      const vfxLayer = new Container();
      worldLayer.addChild(vfxLayer);

      const popupLayer = new Container();
      worldLayer.addChild(popupLayer);

      const addVfx = (
        durationMs: number,
        onTop: boolean,
        update: (g: Graphics, t: number, ageMs: number) => void
      ) => {
        if (activeVfxList.length > 140) {
          const oldest = activeVfxList.shift();
          if (oldest) {
            oldest.gfx.parent?.removeChild(oldest.gfx);
            oldest.gfx.destroy();
          }
        }
        const gfx = new Graphics();
        (onTop ? vfxLayer : groundVfxLayer).addChild(gfx);
        activeVfxList.push({
          gfx,
          createdAt: performance.now(),
          durationMs,
          onTop,
          update: (t, age) => update(gfx, t, age),
        });
      };

      const spawnParticle = (opts: {
        x: number;
        y: number;
        vx: number;
        vy: number;
        color: number;
        size: number;
        durationMs: number;
        gravity?: number;
        onTop?: boolean;
        alpha?: number;
      }) => {
        const startX = opts.x;
        const startY = opts.y;
        const baseAlpha = opts.alpha ?? 0.9;
        addVfx(opts.durationMs, opts.onTop ?? true, (g, t, age) => {
          const sec = age / 1000;
          const px = startX + opts.vx * sec;
          const py = startY + opts.vy * sec + 0.5 * (opts.gravity ?? 0) * sec * sec;
          const r = Math.max(0.8, opts.size * (1 - t * 0.55));
          g.clear();
          g.circle(px, py, r);
          g.fill({ color: opts.color, alpha: baseAlpha * (1 - t) });
        });
      };

      const spawnRingEffect = (
        tx: number,
        ty: number,
        color: number,
        maxRadius: number,
        durationMs = 500
      ) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H;
        addVfx(durationMs, false, (g, t) => {
          const ease = 1 - Math.pow(1 - t, 3);
          const rx = 6 + (maxRadius - 6) * ease;
          const ry = rx * 0.48;
          g.clear();
          g.ellipse(cx, cy, rx, ry);
          g.stroke({ color, width: Math.max(1, 3 * (1 - t)), alpha: (1 - t) * 0.9 });
          g.ellipse(cx, cy, rx * 0.65, ry * 0.65);
          g.fill({ color, alpha: (1 - t) * 0.16 });
        });
      };

      const spawnCastCircle = (
        _charId: string,
        tx: number,
        ty: number,
        castMs: number,
        element?: string
      ) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H;
        const color = getElementHexColor(element);
        addVfx(Math.max(250, castMs), false, (g, t, age) => {
          const spin = age * 0.0045;
          const fadeIn = Math.min(1, t * 4);
          const fadeOut = t > 0.85 ? (1 - t) / 0.15 : 1;
          const alpha = fadeIn * fadeOut * 0.92;
          const rx = 24 + Math.sin(t * Math.PI) * 5;
          const ry = rx * 0.5;
          g.clear();
          g.ellipse(cx, cy, rx, ry);
          g.stroke({ color, width: 2.2, alpha });
          g.ellipse(cx, cy, rx * 0.72, ry * 0.72);
          g.stroke({ color: 0xffffff, width: 1.2, alpha: alpha * 0.65 });
          for (let i = 0; i < 4; i++) {
            const a1 = spin + (i * Math.PI) / 2;
            const a2 = spin + ((i + 1) * Math.PI) / 2;
            g.moveTo(cx + Math.cos(a1) * rx * 0.92, cy + Math.sin(a1) * ry * 0.92);
            g.lineTo(cx + Math.cos(a2) * rx * 0.92, cy + Math.sin(a2) * ry * 0.92);
          }
          g.stroke({ color, width: 1.4, alpha: alpha * 0.85 });
        });
      };

      const spawnHealEffect = (tx: number, ty: number) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H;
        spawnRingEffect(tx, ty, 0x34d399, 32, 650);
        for (let i = 0; i < 10; i++) {
          const angle = (i / 10) * Math.PI * 2;
          spawnParticle({
            x: cx + Math.cos(angle) * 14,
            y: cy + Math.sin(angle) * 6 - 4,
            vx: Math.cos(angle) * 10,
            vy: -38 - Math.random() * 24,
            color: i % 2 === 0 ? 0x34d399 : 0xa7f3d0,
            size: 3.4,
            durationMs: 650 + Math.random() * 200,
          });
        }
      };

      const spawnBuffEffect = (tx: number, ty: number) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H;
        spawnRingEffect(tx, ty, 0xfbbf24, 34, 700);
        addVfx(700, true, (g, t) => {
          g.clear();
          for (let i = 0; i < 3; i++) {
            const a = t * Math.PI * 4 + (i * Math.PI * 2) / 3;
            const px = cx + Math.cos(a) * 18 * (1 - t * 0.35);
            const py = cy - t * 48 + Math.sin(a) * 6;
            g.circle(px, py, 3.6 * (1 - t * 0.5));
            g.fill({ color: i === 0 ? 0xfde047 : 0xfbbf24, alpha: 1 - t });
          }
        });
      };

      const spawnLevelUpEffect = (tx: number, ty: number) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H;
        spawnRingEffect(tx, ty, 0xfde047, 56, 1100);
        addVfx(1150, true, (g, t) => {
          const beamW = 30 * (1 - t * 0.5);
          const alpha = Math.sin(Math.min(1, t * 1.15) * Math.PI) * 0.72;
          g.clear();
          g.rect(cx - beamW / 2, cy - 170, beamW, 170);
          g.fill({ color: 0xfef08a, alpha: alpha * 0.36 });
          g.rect(cx - beamW * 0.25, cy - 180, beamW * 0.5, 180);
          g.fill({ color: 0xffffff, alpha: alpha * 0.6 });
        });
        for (let i = 0; i < 18; i++) {
          const angle = (i / 18) * Math.PI * 2;
          spawnParticle({
            x: cx + Math.cos(angle) * 18,
            y: cy - 6,
            vx: Math.cos(angle) * (18 + Math.random() * 20),
            vy: -75 - Math.random() * 55,
            color: i % 2 === 0 ? 0xfde047 : 0xffffff,
            size: 4.2,
            durationMs: 900 + Math.random() * 300,
          });
        }
      };

      const spawnAoeEffect = (tx: number, ty: number, skillId?: string, element?: string) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H;
        const color =
          skillId === 'SM_PROVOKE'
            ? 0xf97316
            : skillId === 'MC_CARTREVOLUTION'
              ? 0xfbbf24
              : getElementHexColor(element);
        spawnRingEffect(tx, ty, color, 88, 520);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          spawnParticle({
            x: cx,
            y: cy - 8,
            vx: Math.cos(a) * (70 + Math.random() * 45),
            vy: Math.sin(a) * (34 + Math.random() * 22) - 12,
            color: i % 2 === 0 ? color : 0xfef08a,
            size: 4,
            durationMs: 420 + Math.random() * 160,
          });
        }
      };

      const spawnDeathEffect = (tx: number, ty: number, isBoss = false) => {
        const cx = tx * TILE_W;
        const cy = ty * TILE_H - 10;
        spawnRingEffect(tx, ty, isBoss ? 0xfbbf24 : 0x94a3b8, isBoss ? 48 : 30, 560);
        const count = isBoss ? 18 : 10;
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          spawnParticle({
            x: cx + (Math.random() - 0.5) * 12,
            y: cy + (Math.random() - 0.5) * 8,
            vx: Math.cos(a) * (16 + Math.random() * 24),
            vy: -36 - Math.random() * 34,
            color: isBoss ? (i % 2 === 0 ? 0xfde047 : 0xf472b6) : i % 2 === 0 ? 0xe2e8f0 : 0x94a3b8,
            size: isBoss ? 4.4 : 3.2,
            durationMs: 550 + Math.random() * 260,
          });
        }
      };

      const spawnAttackVisual = (opts: {
        fromX: number;
        fromY: number;
        toX: number;
        toY: number;
        job?: JobClass;
        skillId?: string;
        element?: string;
        isCrit?: boolean;
        isDouble?: boolean;
        isMiss?: boolean;
      }) => {
        const fx = opts.fromX * TILE_W;
        const fy = opts.fromY * TILE_H - 18;
        const tx = opts.toX * TILE_W;
        const ty = opts.toY * TILE_H - 18;
        const color = opts.isDouble
          ? 0xf472b6
          : opts.isCrit
            ? 0xfde047
            : opts.skillId
              ? getElementHexColor(opts.element)
              : 0xf8fafc;

        // Sky-drop magic / arrow rain skills
        if (opts.skillId === 'MG_FIREBOLT' || opts.skillId === 'MG_FROSTDIVER') {
          const isFire = opts.skillId === 'MG_FIREBOLT';
          const boltCol = isFire ? 0xfb923c : 0x38bdf8;
          const coreCol = isFire ? 0xfef08a : 0xe0f2fe;
          for (let k = 0; k < 3; k++) {
            const ox = (k - 1) * 11;
            addVfx(360 + k * 70, true, (g, t) => {
              const dropY = ty - 115 * (1 - t);
              g.clear();
              g.moveTo(tx + ox + 16 * (1 - t), dropY - 26);
              g.lineTo(tx + ox, dropY);
              g.stroke({ color: boltCol, width: 5 * (1 - t * 0.3), alpha: 1 - t * 0.2 });
              g.circle(tx + ox, dropY, 4.5);
              g.fill({ color: coreCol, alpha: 1 - t * 0.25 });
            });
          }
          spawnRingEffect(opts.toX, opts.toY, boltCol, 32, 420);
        } else if (opts.skillId === 'MG_LIGHTNINGBOLT') {
          addVfx(360, true, (g, t) => {
            g.clear();
            const pts: Array<[number, number]> = [
              [tx - 10, ty - 140],
              [tx + 9, ty - 102],
              [tx - 11, ty - 66],
              [tx + 8, ty - 34],
              [tx, ty],
            ];
            g.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
            g.stroke({ color: 0xfde047, width: 5.5 * (1 - t), alpha: 1 - t });
            g.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
            g.stroke({ color: 0xffffff, width: 2.2 * (1 - t), alpha: 1 - t });
          });
          spawnRingEffect(opts.toX, opts.toY, 0xfde047, 36, 420);
        } else if (opts.skillId === 'AL_HOLYLIGHT') {
          addVfx(460, true, (g, t) => {
            const alpha = Math.sin(t * Math.PI);
            g.clear();
            g.rect(tx - 8, ty - 115, 16, 125);
            g.fill({ color: 0xfef08a, alpha: alpha * 0.65 });
            g.rect(tx - 24, ty - 38, 48, 10);
            g.fill({ color: 0xffffff, alpha: alpha * 0.85 });
          });
          spawnRingEffect(opts.toX, opts.toY, 0xfef08a, 34, 480);
        } else if (opts.skillId === 'AC_SHOWER') {
          for (let k = 0; k < 5; k++) {
            const ox = (k - 2) * 10;
            addVfx(340 + k * 45, true, (g, t) => {
              const py = ty - 95 * (1 - t);
              const px = tx + ox + 22 * (1 - t);
              g.clear();
              g.moveTo(px + 9, py - 18);
              g.lineTo(px, py);
              g.stroke({ color: 0xe2e8f0, width: 2.4, alpha: 1 - t * 0.3 });
            });
          }
        } else if (
          opts.job === 'Archer' ||
          opts.job === 'Mage' ||
          opts.skillId === 'AC_DOUBLE'
        ) {
          // Projectile streak from caster/archer to target
          const isArrow = opts.job === 'Archer' || opts.skillId === 'AC_DOUBLE';
          addVfx(210, true, (g, t) => {
            const px = fx + (tx - fx) * t;
            const py = fy + (ty - fy) * t - Math.sin(t * Math.PI) * 10;
            const ang = Math.atan2(ty - fy, tx - fx);
            g.clear();
            if (isArrow) {
              g.moveTo(px - Math.cos(ang) * 14, py - Math.sin(ang) * 14);
              g.lineTo(px + Math.cos(ang) * 6, py + Math.sin(ang) * 6);
              g.stroke({ color: 0xfef08a, width: 2.6, alpha: 1 - t * 0.25 });
            } else {
              g.circle(px, py, 5.5);
              g.fill({ color, alpha: 0.9 });
              g.circle(px, py, 2.5);
              g.fill({ color: 0xffffff, alpha: 1 });
            }
          });
        } else {
          // Crisp melee slash arc across target
          const dirSign = tx >= fx ? 1 : -1;
          addVfx(230, true, (g, t) => {
            const startAng = dirSign > 0 ? -1.1 : Math.PI - 1.1;
            const endAng = startAng + 2.1 * t;
            g.clear();
            g.arc(tx, ty, 22, startAng, endAng);
            g.stroke({
              color: opts.skillId === 'TF_ENVENOM' ? 0xc084fc : color,
              width: Math.max(1.5, 4.5 * (1 - t * 0.6)),
              alpha: 1 - t * 0.35,
            });
          });
        }

        // Impact sparks
        if (!opts.isMiss) {
          const sparkCount = opts.isCrit || opts.isDouble ? 9 : 5;
          for (let i = 0; i < sparkCount; i++) {
            const a = Math.random() * Math.PI * 2;
            const spd = 45 + Math.random() * 65;
            spawnParticle({
              x: tx,
              y: ty,
              vx: Math.cos(a) * spd,
              vy: Math.sin(a) * spd - 20,
              color,
              size: opts.isCrit ? 3.8 : 2.8,
              durationMs: 260 + Math.random() * 140,
              gravity: 160,
            });
          }
        }
      };

      // Portals
      const portalSprites: Array<{
        portal: MapPortal;
        sprite: Sprite;
        halo: Graphics;
        container: Container;
      }> = [];
      for (const portal of mapDef.portals) {
        const c = new Container();
        c.x = portal.x * TILE_W;
        c.y = portal.y * TILE_H;
        c.zIndex = c.y;

        const halo = new Graphics();
        halo.ellipse(0, 0, 26, 13);
        halo.fill({ color: 0x22d3ee, alpha: 0.16 });
        halo.stroke({ color: 0x67e8f9, width: 1.8, alpha: 0.8 });
        c.addChild(halo);

        const sp = new Sprite(npcTextures.get('warp_portal')!);
        sp.anchor.set(0.5, 0.5);
        sp.width = 54;
        sp.height = 54;
        c.addChild(sp);

        const lbl = new Text({
          text: portal.label,
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 12,
            fontWeight: '600',
            fill: '#67e8f9',
            stroke: { color: '#0f172a', width: 3 },
          },
        });
        lbl.anchor.set(0.5, 0);
        lbl.y = 28;
        c.addChild(lbl);

        entityLayer.addChild(c);
        portalSprites.push({ portal, sprite: sp, halo, container: c });
      }

      // NPCs
      for (const npc of mapDef.npcs) {
        const c = new Container();
        c.x = npc.x * TILE_W;
        c.y = npc.y * TILE_H;
        c.zIndex = c.y;

        const shadow = new Graphics();
        shadow.ellipse(0, 0, 15, 7);
        shadow.fill({ color: 0x000000, alpha: 0.35 });
        c.addChild(shadow);

        const sp = new Sprite(npcTextures.get(npc.spriteKey) || npcTextures.get('npc_kafra')!);
        sp.anchor.set(0.5, 0.92);
        const npcMax = Math.max(1, sp.texture.width, sp.texture.height);
        sp.scale.set(54 / npcMax);
        c.addChild(sp);

        const lbl = new Text({
          text: npc.name,
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 12,
            fontWeight: '600',
            fill: '#fde68a',
            stroke: { color: '#0f172a', width: 3 },
          },
        });
        lbl.anchor.set(0.5, 0);
        lbl.y = 4;
        c.addChild(lbl);

        entityLayer.addChild(c);
      }

      // Dynamic Monster Sprite Pool (serves both offline mobs & serverMobs)
      const mobViews = new Map<
        string,
        {
          container: Container;
          sprite: Sprite;
          shadow: Graphics;
          baseShadowW: number;
          targetSize: number;
          hpBarY: number;
          hpBg: Graphics;
          hpBar: Graphics;
          ring: Graphics;
          label: Text;
          aggroBadge: Text;
          phaseOffset: number;
          prevAlive: boolean;
          prevAggro: boolean;
          hurtUntil: number;
          spawnAnimUntil: number;
          aggroUntil: number;
        }
      >();

      const ensureMobView = (mob: LiveMonster, triggerSpawnIfNew = false) => {
        let view = mobViews.get(mob.uid);
        if (view) return view;

        const isBoss =
          mob.def.name.includes('[MVP]') || mob.def.name.includes('[Mini-Boss]');
        const targetSize =
          (mob.def.size === 'Small' ? 44 : mob.def.size === 'Large' ? 68 : 54) +
          (isBoss ? 10 : 0);
        const hpBarY = -(targetSize + 8);

        const c = new Container();
        c.zIndex = mob.y * TILE_H;

        const ring = new Graphics();
        const ringRx = mob.def.size === 'Large' ? 28 : mob.def.size === 'Small' ? 18 : 22;
        ring.ellipse(0, 0, ringRx, Math.round(ringRx * 0.45));
        ring.stroke({ color: isBoss ? 0xfbbf24 : 0xf43f5e, width: 2 });
        ring.visible = false;
        c.addChild(ring);

        const shadow = new Graphics();
        const baseShadowW = Math.round(ringRx * 0.8);
        shadow.ellipse(0, 0, baseShadowW, Math.round(ringRx * 0.34));
        shadow.fill({ color: 0x000000, alpha: 0.32 });
        c.addChild(shadow);

        const textures = mobTextures.get(mob.def.spriteKey) || mobTextures.get('poring')!;
        const sp = new Sprite(textures[0]);
        sp.anchor.set(0.5, 0.88);
        const mScale = targetSize / Math.max(1, textures[0].width, textures[0].height);
        sp.scale.set(mScale);
        c.addChild(sp);

        const hpBg = new Graphics();
        hpBg.rect(-20, hpBarY, 40, 5);
        hpBg.fill({ color: 0x0f172a, alpha: 0.85 });
        hpBg.visible = false;
        c.addChild(hpBg);

        const hpBar = new Graphics();
        hpBar.visible = false;
        c.addChild(hpBar);

        const lbl = new Text({
          text: `${mob.def.name} Lv.${mob.def.level}`,
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 11,
            fontWeight: isBoss ? '700' : '600',
            fill: isBoss ? '#fde047' : mob.def.aggressive ? '#fca5a5' : '#f8fafc',
            stroke: { color: '#0f172a', width: 3 },
          },
        });
        lbl.anchor.set(0.5, 0);
        lbl.y = 4;
        c.addChild(lbl);

        const aggroBadge = new Text({
          text: '!',
          style: {
            fontFamily: 'JetBrains Mono',
            fontSize: 18,
            fontWeight: '800',
            fill: '#fbbf24',
            stroke: { color: '#b91c1c', width: 4 },
          },
        });
        aggroBadge.anchor.set(0.5, 1);
        aggroBadge.y = hpBarY - 6;
        aggroBadge.visible = false;
        c.addChild(aggroBadge);

        entityLayer.addChild(c);
        const now = performance.now();
        view = {
          container: c,
          sprite: sp,
          shadow,
          baseShadowW,
          targetSize,
          hpBarY,
          hpBg,
          hpBar,
          ring,
          label: lbl,
          aggroBadge,
          phaseOffset: Math.random() * Math.PI * 2,
          prevAlive: mob.alive,
          prevAggro: mob.aggro,
          hurtUntil: 0,
          spawnAnimUntil: triggerSpawnIfNew && mob.alive ? now + 680 : 0,
          aggroUntil: 0,
        };
        if (triggerSpawnIfNew && mob.alive) {
          spawnRingEffect(mob.x, mob.y, 0x34d399, isBoss ? 44 : 28, 650);
        }
        mobViews.set(mob.uid, view);
        return view;
      };

      // Remote multiplayer players pool
      const remoteViews = new Map<
        string,
        {
          container: Container;
          sprite: Sprite;
          shadow: Graphics;
          nameLabel: Text;
          hpBar: Graphics;
          curX: number;
          curY: number;
          walkPhase: number;
        }
      >();

      // Ground drop sprite pool
      const dropViews = new Map<string, Container>();

      // Local Player container + Cast Bar
      const PLAYER_SPRITE_SIZE = 54;
      const REMOTE_SPRITE_SIZE = 52;
      const playerContainer = new Container();
      const playerShadow = new Graphics();
      playerShadow.ellipse(0, 0, 15, 7);
      playerShadow.fill({ color: 0x000000, alpha: 0.38 });
      playerContainer.addChild(playerShadow);

      const initialJobTex = (jobTextures.get(charRef.current.job) || jobTextures.get('Novice')!).idle;
      const playerSprite = new Sprite(initialJobTex);
      playerSprite.anchor.set(0.5, 0.92);
      applyOrientedJobSprite(playerSprite, charRef.current.job, 'idle', initialJobTex, false, PLAYER_SPRITE_SIZE);
      playerContainer.addChild(playerSprite);

      const castBg = new Graphics();
      castBg.rect(-24, -76, 48, 6);
      castBg.fill({ color: 0x0f172a, alpha: 0.9 });
      castBg.visible = false;
      playerContainer.addChild(castBg);

      const castFill = new Graphics();
      castFill.visible = false;
      playerContainer.addChild(castFill);

      const playerNameLabel = new Text({
        text: charRef.current.name,
        style: {
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 12,
          fontWeight: '700',
          fill: '#e0f2fe',
          stroke: { color: '#0f172a', width: 3 },
        },
      });
      playerNameLabel.anchor.set(0.5, 0);
      playerNameLabel.y = 5;
      playerContainer.addChild(playerNameLabel);
      entityLayer.addChild(playerContainer);

      let lungeX = 0;
      let lungeY = 0;
      let lungeUntil = 0;

      attachVfxHelpers = {
        spawnHitReaction: (mobUid: string) => {
          const mv = mobViews.get(mobUid);
          if (mv) mv.hurtUntil = performance.now() + 200;
        },
        spawnAttackVisual,
        spawnRingEffect,
        spawnHealEffect,
        spawnBuffEffect,
        spawnLevelUpEffect,
        spawnAoeEffect,
        spawnDeathEffect,
        spawnCastCircle,
        triggerLunge: (toX: number, toY: number) => {
          const dx = toX - playerPos.x;
          const dy = toY - playerPos.y;
          const len = Math.max(0.01, Math.hypot(dx, dy));
          lungeX = (dx / len) * 7;
          lungeY = (dy / len) * 5;
          lungeUntil = performance.now() + 180;
        },
      };

      // Pointer click-to-move / click-to-target
      pixiApp.stage.eventMode = 'static';
      pixiApp.stage.hitArea = pixiApp.screen;

      const handlePointerDown = (clientX: number, clientY: number) => {
        if (charRef.current.hp <= 0) return;
        const rect = pixiApp.canvas.getBoundingClientRect();
        const sx = clientX - rect.left;
        const sy = clientY - rect.top;
        const wx = (sx - worldLayer.x) / (TILE_W * currentZoom);
        const wy = (sy - worldLayer.y) / (TILE_H * currentZoom);

        playerPos.pendingNpc = null;
        playerPos.pendingDropUid = null;

        // 1. Check monsters
        for (const mob of getVisibleMonsters()) {
          if (!mob.alive) continue;
          if (Math.hypot(mob.x - wx, mob.y - wy) < 1.35) {
            playerPos.targetMobUid = mob.uid;
            callbacksRef.current.onSelectTarget({
              name: mob.def.name,
              hp: mob.hp,
              maxHp: mob.maxHp,
              level: mob.def.level,
              element: mob.def.element,
            });
            triggerBasicAttack();
            return;
          }
        }

        // 2. Check NPCs
        for (const npc of mapDef.npcs) {
          if (Math.hypot(npc.x - wx, npc.y - wy) < 1.35) {
            playerPos.targetMobUid = null;
            callbacksRef.current.onSelectTarget(null);
            if (Math.hypot(npc.x - playerPos.x, npc.y - playerPos.y) <= 3.2) {
              callbacksRef.current.onInteractNpc(npc);
            } else {
              playerPos.pendingNpc = npc;
              setWalkDestination(npc.x, npc.y);
            }
            return;
          }
        }

        // 3. Check Ground Drops
        for (const drop of dropsRef.current) {
          if (Math.hypot(drop.x - wx, drop.y - wy) < 1.15) {
            playerPos.targetMobUid = null;
            if (Math.hypot(drop.x - playerPos.x, drop.y - playerPos.y) <= 2.4) {
              soundFx.playPickup();
              callbacksRef.current.onPickupDrop(drop);
            } else {
              playerPos.pendingDropUid = drop.uid;
              setWalkDestination(drop.x, drop.y);
            }
            return;
          }
        }

        // 4. Walk to terrain cell using A* pathfinding + click ripple
        playerPos.targetMobUid = null;
        callbacksRef.current.onSelectTarget(null);
        setWalkDestination(wx, wy);
        spawnRingEffect(wx, wy, 0x22d3ee, 22, 340);
      };

      const canvasClickHandler = (ev: PointerEvent) => {
        handlePointerDown(ev.clientX, ev.clientY);
      };
      const canvasWheelHandler = (ev: WheelEvent) => {
        ev.preventDefault();
        const delta = ev.deltaY > 0 ? -0.08 : 0.08;
        setCameraZoom(targetZoom + delta);
      };
      pixiApp.canvas.addEventListener('pointerdown', canvasClickHandler);
      pixiApp.canvas.addEventListener('wheel', canvasWheelHandler, { passive: false });
      cleanupCanvasListeners = () => {
        pixiApp.canvas.removeEventListener('pointerdown', canvasClickHandler);
        pixiApp.canvas.removeEventListener('wheel', canvasWheelHandler);
      };

      const popupViews = new Map<string, Text>();
      let lastSyncAt = 0;
      let lastWsMoveAt = 0;
      let lastStepDustAt = 0;
      let lastAmbientAt = 0;
      let lastPortalWispAt = 0;
      let wasWalkingLastTick = false;
      let serverSnapshotHydrated = false;

      pixiApp.ticker.add((ticker) => {
        const dt = Math.min(0.05, ticker.deltaMS / 1000);
        const now = performance.now();
        const wallNow = Date.now();
        const c = charRef.current;
        const derived = computeDerivedStats(
          c,
          itemsById,
          jobsById,
          buffsRef.current,
          serverConfigRef.current
        );

        gatGraphics.visible = showGatRef.current;

        // Reconcile server authoritative monsters if in Online Mode
        if (authRef.current) {
          const incomingIds = new Set<string>();
          for (const sm of serverMobsRef.current) {
            incomingIds.add(sm.uid);
            const def = monstersById.get(sm.monsterId);
            if (!def) continue;
            let local = syncedServerMobs.get(sm.uid);
            if (!local) {
              local = {
                uid: sm.uid,
                def,
                x: sm.x,
                y: sm.y,
                homeX: sm.x,
                homeY: sm.y,
                hp: sm.hp,
                maxHp: sm.maxHp,
                alive: sm.alive,
                respawnAt: 0,
                aggro: sm.aggro,
                state: sm.state,
                animTimer: 0,
                nextMoveAt: 0,
                nextAttackAt: 0,
                targetX: sm.x,
                targetY: sm.y,
                facingLeft: sm.facingLeft,
              };
              syncedServerMobs.set(sm.uid, local);
              if (serverSnapshotHydrated && sm.alive) {
                ensureMobView(local, true);
              }
            } else {
              const wasAlive = local.alive;
              if (!wasAlive && sm.alive) {
                // Respawned at new position: snap immediately rather than sliding from old corpse!
                local.x = sm.x;
                local.y = sm.y;
                const mv = mobViews.get(sm.uid);
                if (mv) {
                  mv.spawnAnimUntil = now + 680;
                  const isBoss =
                    def.name.includes('[MVP]') || def.name.includes('[Mini-Boss]');
                  spawnRingEffect(sm.x, sm.y, 0x34d399, isBoss ? 44 : 28, 650);
                }
              } else {
                local.x += (sm.x - local.x) * Math.min(1, dt * 14);
                local.y += (sm.y - local.y) * Math.min(1, dt * 14);
              }
              local.targetX = sm.x;
              local.targetY = sm.y;
              local.hp = sm.hp;
              local.maxHp = sm.maxHp;
              local.alive = sm.alive;
              local.aggro = sm.aggro;
              local.state = sm.state;
              local.facingLeft = sm.facingLeft;
            }
          }
          if (serverMobsRef.current.length > 0) {
            serverSnapshotHydrated = true;
          }
          for (const uid of syncedServerMobs.keys()) {
            if (!incomingIds.has(uid)) {
              syncedServerMobs.delete(uid);
              const v = mobViews.get(uid);
              if (v) {
                entityLayer.removeChild(v.container);
                v.container.destroy({ children: true });
                mobViews.delete(uid);
              }
            }
          }
        }

        const activeMonsters = getVisibleMonsters();

        // Movement input: keyboard + mobile virtual D-pad
        let vx = touchVectorRef.current.x;
        let vy = touchVectorRef.current.y;
        if (keysDown.has('w') || keysDown.has('arrowup')) vy -= 1;
        if (keysDown.has('s') || keysDown.has('arrowdown')) vy += 1;
        if (keysDown.has('a') || keysDown.has('arrowleft')) vx -= 1;
        if (keysDown.has('d') || keysDown.has('arrowright')) vx += 1;

        const manualMoving = Math.abs(vx) > 0.05 || Math.abs(vy) > 0.05;
        if (manualMoving) {
          playerPos.movePath = [];
          playerPos.pendingNpc = null;
          playerPos.pendingDropUid = null;
        }

        if (c.hp > 0) {
          let moveDirX = 0;
          let moveDirY = 0;

          if (manualMoving) {
            const len = Math.hypot(vx, vy);
            moveDirX = vx / len;
            moveDirY = vy / len;
          } else if (playerPos.targetMobUid) {
            const targetMob = activeMonsters.find(
              (m) => m.uid === playerPos.targetMobUid && m.alive
            );
            if (targetMob) {
              const dist = Math.hypot(targetMob.x - playerPos.x, targetMob.y - playerPos.y);
              const range = c.job === 'Archer' ? 6.0 : c.job === 'Mage' ? 5.3 : 2.1;
              if (dist > range) {
                if (playerPos.movePath.length === 0 || now >= playerPos.nextMobRepathAt) {
                  playerPos.nextMobRepathAt = now + 350;
                  setWalkDestination(targetMob.x, targetMob.y);
                }
                if (playerPos.movePath.length > 0) {
                  const wp = playerPos.movePath[0];
                  const wdx = wp.x - playerPos.x;
                  const wdy = wp.y - playerPos.y;
                  const wDist = Math.hypot(wdx, wdy);
                  if (wDist < 0.28) {
                    playerPos.movePath.shift();
                  } else {
                    moveDirX = wdx / wDist;
                    moveDirY = wdy / wDist;
                  }
                }
              } else {
                playerPos.movePath = [];
                if (now >= playerPos.nextAttackAt) {
                  playerPos.nextAttackAt = now + derived.attackDelayMs;
                  if (authRef.current) {
                    playerPos.facingLeft = targetMob.x < playerPos.x;
                    playerPos.movingNorth = false;
                    playerPos.attackUntil = now + 260;
                    callbacksRef.current.onBroadcastMove(
                      Number(playerPos.x.toFixed(2)),
                      Number(playerPos.y.toFixed(2)),
                      playerPos.dir,
                      playerPos.facingLeft
                    );
                    callbacksRef.current.onServerAttackMob(targetMob.uid);
                  } else {
                    performOfflineAttackOnMonster(targetMob);
                  }
                }
              }
            } else if (authRef.current && playerPos.targetMobUid) {
              playerPos.targetMobUid = null;
              playerPos.movePath = [];
              callbacksRef.current.onSelectTarget(null);
            }
          } else if (playerPos.movePath.length > 0) {
            const wp = playerPos.movePath[0];
            const dx = wp.x - playerPos.x;
            const dy = wp.y - playerPos.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.26) {
              playerPos.movePath.shift();
              if (playerPos.movePath.length > 0) {
                const nextWp = playerPos.movePath[0];
                const ndx = nextWp.x - playerPos.x;
                const ndy = nextWp.y - playerPos.y;
                const nd = Math.hypot(ndx, ndy);
                if (nd > 0.01) {
                  moveDirX = ndx / nd;
                  moveDirY = ndy / nd;
                }
              }
            } else {
              moveDirX = dx / dist;
              moveDirY = dy / dist;
            }
          }

          if (Math.abs(moveDirX) > 0.01 || Math.abs(moveDirY) > 0.01) {
            playerPos.walking = true;
            playerPos.walkAnimTime += dt * 11;
            if (Math.abs(moveDirX) > 0.2) {
              playerPos.facingLeft = moveDirX < 0;
            }
            playerPos.movingNorth =
              moveDirY < -0.25 && Math.abs(moveDirY) >= Math.abs(moveDirX) * 0.85;
            const angle = Math.atan2(moveDirY, moveDirX);
            playerPos.dir = Math.round(((angle + Math.PI) / (Math.PI * 2)) * 8) % 8;

            const step = derived.speed * dt;
            const nx = playerPos.x + moveDirX * step;
            const ny = playerPos.y + moveDirY * step;

            if (isWalkable(nx, playerPos.y)) {
              playerPos.x = nx;
            }
            if (isWalkable(playerPos.x, ny)) {
              playerPos.y = ny;
            }
          } else {
            playerPos.walking = false;
            playerPos.movingNorth = false;
          }

          if (
            playerPos.pendingNpc &&
            Math.hypot(playerPos.pendingNpc.x - playerPos.x, playerPos.pendingNpc.y - playerPos.y) <=
              2.8
          ) {
            const npc = playerPos.pendingNpc;
            playerPos.pendingNpc = null;
            playerPos.movePath = [];
            callbacksRef.current.onInteractNpc(npc);
          }

          if (playerPos.pendingDropUid) {
            const drop = dropsRef.current.find((d) => d.uid === playerPos.pendingDropUid);
            if (drop && Math.hypot(drop.x - playerPos.x, drop.y - playerPos.y) <= 2.2) {
              playerPos.pendingDropUid = null;
              playerPos.movePath = [];
              soundFx.playPickup();
              callbacksRef.current.onPickupDrop(drop);
            }
          }

          if (now >= playerPos.portalCooldownUntil) {
            for (const portal of mapDef.portals) {
              if (Math.hypot(portal.x - playerPos.x, portal.y - playerPos.y) <= 1.25) {
                playerPos.portalCooldownUntil = now + 2000;
                soundFx.playWarp();
                callbacksRef.current.onEnterPortal(portal);
                break;
              }
            }
          }
        }

        // Broadcast WebSocket move at ~8 Hz while walking or once on stop
        if (
          (playerPos.walking && now - lastWsMoveAt > 120) ||
          (!playerPos.walking && wasWalkingLastTick)
        ) {
          lastWsMoveAt = now;
          callbacksRef.current.onBroadcastMove(
            Number(playerPos.x.toFixed(2)),
            Number(playerPos.y.toFixed(2)),
            playerPos.dir,
            playerPos.facingLeft
          );
        }
        wasWalkingLastTick = playerPos.walking;

        // Update local player sprite, 4-way orientation, breathing, stride bob, lunge & cast bar
        const jTex = jobTextures.get(c.job) || jobTextures.get('Novice')!;
        let activePose: JobPoseKey = 'idle';
        let playerScaleMultX = 1;
        let playerScaleMultY = 1;
        const isCasting = now < playerPos.castingUntil && playerPos.castDuration > 0;

        if (now < playerPos.attackUntil) {
          activePose = 'attack';
          playerSprite.y = -2;
          playerSprite.rotation = (playerPos.facingLeft ? -1 : 1) * 0.06;
          playerShadow.scale.set(1, 1);
          playerSprite.tint = 0xffffff;
        } else if (playerPos.walking) {
          activePose = playerPos.movingNorth ? 'back' : 'walk';
          const stride = Math.abs(Math.sin(playerPos.walkAnimTime * 1.05));
          playerSprite.y = -stride * 4.8;
          playerSprite.rotation = Math.sin(playerPos.walkAnimTime * 1.05) * 0.04;
          playerScaleMultX = 1 + (1 - stride) * 0.035;
          playerScaleMultY = 1 - (1 - stride) * 0.03;
          playerShadow.scale.set(1 - stride * 0.16, 1 - stride * 0.12);
          playerSprite.tint = 0xffffff;
          if (now - lastStepDustAt > 240 && stride < 0.25) {
            lastStepDustAt = now;
            spawnParticle({
              x: playerPos.x * TILE_W + (Math.random() - 0.5) * 8,
              y: playerPos.y * TILE_H,
              vx: (Math.random() - 0.5) * 14,
              vy: -10 - Math.random() * 8,
              color: 0xcbd5e1,
              size: 2.3,
              durationMs: 320,
              onTop: false,
              alpha: 0.45,
            });
          }
        } else {
          activePose = 'idle';
          const breath = Math.sin(now * 0.0042);
          playerSprite.y = isCasting ? -2.5 - Math.sin(now * 0.015) * 1.8 : 0;
          playerSprite.rotation = 0;
          playerScaleMultY = 1 + breath * 0.022;
          playerScaleMultX = 1 - breath * 0.014;
          playerShadow.scale.set(1, 1);
          playerSprite.tint = isCasting ? 0xcffafe : 0xffffff;
        }
        applyOrientedJobSprite(
          playerSprite,
          c.job,
          activePose,
          jTex[activePose],
          playerPos.facingLeft,
          PLAYER_SPRITE_SIZE
        );
        playerSprite.scale.x *= playerScaleMultX;
        playerSprite.scale.y *= playerScaleMultY;

        if (isCasting) {
          const progress =
            1 - (playerPos.castingUntil - now) / Math.max(1, playerPos.castDuration);
          castBg.visible = true;
          castFill.visible = true;
          castFill.clear();
          castFill.rect(-23, -75, Math.max(2, 46 * Math.min(1, progress)), 4);
          castFill.fill({ color: 0x38bdf8 });
        } else {
          castBg.visible = false;
          castFill.visible = false;
        }

        let curLungeX = 0;
        let curLungeY = 0;
        if (now < lungeUntil) {
          const lt = (lungeUntil - now) / 180;
          const arc = Math.sin(lt * Math.PI);
          curLungeX = lungeX * arc;
          curLungeY = lungeY * arc;
        }

        playerContainer.x = playerPos.x * TILE_W + curLungeX;
        playerContainer.y = playerPos.y * TILE_H + curLungeY;
        playerContainer.zIndex = playerContainer.y;
        playerNameLabel.text = `${c.name}`;

        // Active Buff Aura Ring at player feet
        buffAuraGraphics.clear();
        if (buffsRef.current.length > 0 && c.hp > 0) {
          const pulseR = 20 + Math.sin(now * 0.006) * 2.5;
          buffAuraGraphics.ellipse(playerContainer.x, playerContainer.y, pulseR, pulseR * 0.45);
          buffAuraGraphics.stroke({ color: 0xfbbf24, width: 1.6, alpha: 0.55 });
        }

        // Click-to-move diamond + path breadcrumb dots
        pathTrailGraphics.clear();
        if (playerPos.movePath.length > 0) {
          const stepSkip = Math.max(1, Math.floor(playerPos.movePath.length / 8));
          for (let pi = 0; pi < playerPos.movePath.length - 1; pi += stepSkip) {
            const wp = playerPos.movePath[pi];
            pathTrailGraphics.circle(wp.x * TILE_W, wp.y * TILE_H, 2.2);
            pathTrailGraphics.fill({ color: 0x67e8f9, alpha: 0.42 });
          }
          const dest = playerPos.movePath[playerPos.movePath.length - 1];
          const pulse = 0.88 + 0.16 * Math.sin(now * 0.01);
          moveMarker.visible = true;
          moveMarker.x = dest.x * TILE_W;
          moveMarker.y = dest.y * TILE_H;
          moveMarker.scale.set(pulse, pulse);
          moveMarker.alpha = 0.65 + 0.35 * Math.sin(now * 0.01);
        } else {
          moveMarker.visible = false;
        }

        // Animated Warp Portals & Mana Wisps
        const emitWisp = now - lastPortalWispAt > 280;
        if (emitWisp) lastPortalWispAt = now;
        for (const ps of portalSprites) {
          ps.sprite.rotation += dt * 1.9;
          const haloPulse = 0.92 + Math.sin(now * 0.005 + ps.portal.x) * 0.12;
          ps.halo.scale.set(haloPulse, haloPulse);
          if (emitWisp) {
            spawnParticle({
              x: ps.container.x + (Math.random() - 0.5) * 26,
              y: ps.container.y + (Math.random() - 0.5) * 10,
              vx: (Math.random() - 0.5) * 8,
              vy: -22 - Math.random() * 16,
              color: 0x67e8f9,
              size: 2.2,
              durationMs: 750,
              alpha: 0.7,
            });
          }
        }

        // Ambient Map Particles (field petals / fireflies or dungeon mist / spores)
        if (now - lastAmbientAt > 360) {
          lastAmbientAt = now;
          const isDungeon = mapDef.bgmTheme === 'dungeon';
          const ax = (playerPos.x + (Math.random() - 0.5) * 26) * TILE_W;
          const ay = (playerPos.y + (Math.random() - 0.5) * 16) * TILE_H;
          spawnParticle({
            x: ax,
            y: ay,
            vx: isDungeon ? (Math.random() - 0.5) * 10 : 12 + Math.random() * 14,
            vy: isDungeon ? -10 - Math.random() * 12 : 6 + Math.random() * 10,
            color: isDungeon
              ? Math.random() > 0.5
                ? 0xc084fc
                : 0x67e8f9
              : Math.random() > 0.45
                ? 0xfef08a
                : 0xfbcfe8,
            size: isDungeon ? 2.4 : 2.6,
            durationMs: 2200 + Math.random() * 1000,
            alpha: 0.55,
          });
        }

        // Sync Remote Players
        const activeRemoteIds = new Set(remotePlayersRef.current.map((rp) => rp.socketId));
        for (const [sid, rview] of remoteViews.entries()) {
          if (!activeRemoteIds.has(sid)) {
            entityLayer.removeChild(rview.container);
            rview.container.destroy({ children: true });
            remoteViews.delete(sid);
          }
        }
        for (const rp of remotePlayersRef.current) {
          let rview = remoteViews.get(rp.socketId);
          const rTex = jobTextures.get(rp.job) || jobTextures.get('Novice')!;
          if (!rview) {
            const rc = new Container();
            const rShadow = new Graphics();
            rShadow.ellipse(0, 0, 15, 7);
            rShadow.fill({ color: 0x000000, alpha: 0.34 });
            rc.addChild(rShadow);

            const rSprite = new Sprite(rTex.idle);
            rSprite.anchor.set(0.5, 0.92);
            applyOrientedJobSprite(rSprite, rp.job, 'idle', rTex.idle, false, REMOTE_SPRITE_SIZE);
            rc.addChild(rSprite);

            const hpBg = new Graphics();
            hpBg.rect(-20, -60, 40, 4);
            hpBg.fill({ color: 0x0f172a, alpha: 0.85 });
            rc.addChild(hpBg);

            const hpBar = new Graphics();
            rc.addChild(hpBar);

            const rName = new Text({
              text: `${rp.name} (${rp.job})`,
              style: {
                fontFamily: 'Plus Jakarta Sans',
                fontSize: 11,
                fontWeight: '600',
                fill: '#a7f3d0',
                stroke: { color: '#0f172a', width: 3 },
              },
            });
            rName.anchor.set(0.5, 0);
            rName.y = 5;
            rc.addChild(rName);

            entityLayer.addChild(rc);
            rview = {
              container: rc,
              sprite: rSprite,
              shadow: rShadow,
              nameLabel: rName,
              hpBar,
              curX: rp.x,
              curY: rp.y,
              walkPhase: 0,
            };
            remoteViews.set(rp.socketId, rview);
          }

          const dx = rp.x - rview.curX;
          const dy = rp.y - rview.curY;
          const dist = Math.hypot(dx, dy);
          rview.curX += dx * Math.min(1, dt * 10);
          rview.curY += dy * Math.min(1, dt * 10);

          const isActing = Boolean(rp.lastActionAt && wallNow - rp.lastActionAt < 320);
          let rPose: JobPoseKey = 'idle';
          let rScaleY = 1;
          if (isActing) {
            rPose = 'attack';
            rview.sprite.y = -2;
            rview.sprite.rotation = (rp.facingLeft ? -1 : 1) * 0.05;
            rview.shadow.scale.set(1, 1);
          } else if (dist > 0.04) {
            rview.walkPhase += dt * 11;
            const movingNorth = dy < -0.02 && Math.abs(dy) >= Math.abs(dx) * 0.85;
            rPose = movingNorth ? 'back' : 'walk';
            const stride = Math.abs(Math.sin(rview.walkPhase * 1.05));
            rview.sprite.y = -stride * 4.4;
            rview.sprite.rotation = Math.sin(rview.walkPhase * 1.05) * 0.038;
            rview.shadow.scale.set(1 - stride * 0.15, 1 - stride * 0.1);
          } else {
            rPose = 'idle';
            rScaleY = 1 + Math.sin(now * 0.004 + rview.curX) * 0.022;
            rview.sprite.y = 0;
            rview.sprite.rotation = 0;
            rview.shadow.scale.set(1, 1);
          }

          applyOrientedJobSprite(
            rview.sprite,
            rp.job,
            rPose,
            rTex[rPose],
            rp.facingLeft,
            REMOTE_SPRITE_SIZE
          );
          rview.sprite.scale.y *= rScaleY;
          rview.container.x = rview.curX * TILE_W;
          rview.container.y = rview.curY * TILE_H;
          rview.container.zIndex = rview.container.y;
          rview.nameLabel.text = `${rp.name} (${rp.job})`;

          rview.hpBar.clear();
          const hpRatio = Math.max(0, Math.min(1, rp.hp / Math.max(1, rp.maxHp)));
          rview.hpBar.rect(-20, -60, 40 * hpRatio, 4);
          rview.hpBar.fill({ color: 0x34d399 });
        }

        // Update Monsters (Offline AI OR Server Authoritative Render)
        for (const mob of activeMonsters) {
          const view = ensureMobView(mob);
          if (!mob.alive) {
            view.prevAlive = false;
            view.prevAggro = false;
            view.container.visible = false;
            if (!authRef.current && now >= mob.respawnAt) {
              const area = mob.spawnArea || {
                minX: 4,
                maxX: mapWidth - 5,
                minY: 4,
                maxY: mapHeight - 5,
              };
              const occupied = activeMonsters
                .filter((other) => other.uid !== mob.uid && other.alive)
                .map((other) => ({ x: other.x, y: other.y }));
              const pt = pickSpacedSpawnPoint({
                area,
                mapWidth,
                mapHeight,
                isWalkable,
                occupied,
                avoid: [
                  { x: playerPos.x, y: playerPos.y },
                  ...mapDef.portals.map((p) => ({ x: p.x, y: p.y })),
                ],
                minMobSpacing: 4.3,
                minAvoidSpacing: 4.2,
              });
              mob.alive = true;
              mob.hp = mob.maxHp;
              mob.x = pt.x;
              mob.y = pt.y;
              mob.homeX = pt.x;
              mob.homeY = pt.y;
              mob.targetX = pt.x;
              mob.targetY = pt.y;
              mob.aggro = false;
              mob.state = 'idle';
              mob.nextMoveAt = now + 1400 + Math.random() * 2600;
              view.spawnAnimUntil = now + 680;
              const isBoss =
                mob.def.name.includes('[MVP]') || mob.def.name.includes('[Mini-Boss]');
              spawnRingEffect(pt.x, pt.y, 0x34d399, isBoss ? 44 : 28, 650);
            }
            continue;
          }

          if (!view.prevAlive) {
            view.prevAlive = true;
            if (view.spawnAnimUntil <= now) {
              view.spawnAnimUntil = now + 680;
              const isBoss =
                mob.def.name.includes('[MVP]') || mob.def.name.includes('[Mini-Boss]');
              spawnRingEffect(mob.x, mob.y, 0x34d399, isBoss ? 44 : 28, 650);
            }
          }

          view.container.visible = true;
          mob.animTimer += dt * 1000;
          const textures = mobTextures.get(mob.def.spriteKey) || mobTextures.get('poring')!;

          if (!authRef.current) {
            if (c.hp <= 0) {
              mob.aggro = false;
            } else if (!mob.aggro && mob.def.aggressive) {
              const distToPlayer = Math.hypot(playerPos.x - mob.x, playerPos.y - mob.y);
              if (distToPlayer <= 4.8) {
                mob.aggro = true;
              }
            }

            if (mob.aggro) {
              const dist = Math.hypot(playerPos.x - mob.x, playerPos.y - mob.y);
              if (dist > 14) {
                mob.aggro = false;
              } else if (dist > 1.75) {
                const step = mob.def.speed * 1.15 * dt;
                const nx = mob.x + ((playerPos.x - mob.x) / dist) * step;
                const ny = mob.y + ((playerPos.y - mob.y) / dist) * step;
                mob.facingLeft = playerPos.x < mob.x;
                if (isWalkable(nx, mob.y)) mob.x = nx;
                if (isWalkable(mob.x, ny)) mob.y = ny;
                mob.state = 'walk';
              } else if (now >= mob.nextAttackAt) {
                mob.nextAttackAt = now + 1350;
                mob.state = 'attack';
                const mHit = calculateMonsterAttack(
                  mob.def,
                  derived,
                  serverConfigRef.current
                );
                if (mHit.isDodged) {
                  addPopup(
                    playerPos.x,
                    playerPos.y - 1.2,
                    mHit.isPerfectDodge ? 'LUCKY!' : 'DODGE',
                    '#a5f3fc'
                  );
                } else {
                  soundFx.playHit();
                  addPopup(playerPos.x, playerPos.y - 1.2, `-${mHit.damage}`, '#f87171');
                  callbacksRef.current.onPlayerDamaged(mHit.damage);
                }
              }
            } else {
              if (now >= mob.nextMoveAt) {
                mob.nextMoveAt = now + 2600 + Math.random() * 3400;
                for (let attempt = 0; attempt < 6; attempt++) {
                  const angle = Math.random() * Math.PI * 2;
                  const dist = 2.0 + Math.random() * 4.2;
                  const tx = mob.homeX + Math.cos(angle) * dist;
                  const ty = mob.homeY + Math.sin(angle) * dist;
                  if (!isWalkable(tx, ty)) continue;
                  let tooClose = false;
                  for (const other of activeMonsters) {
                    if (
                      other.uid !== mob.uid &&
                      other.alive &&
                      Math.hypot(other.x - tx, other.y - ty) < 2.9
                    ) {
                      tooClose = true;
                      break;
                    }
                  }
                  if (!tooClose) {
                    mob.targetX = tx;
                    mob.targetY = ty;
                    break;
                  }
                }
              }
              const dx = mob.targetX - mob.x;
              const dy = mob.targetY - mob.y;
              const d = Math.hypot(dx, dy);
              if (d > 0.2) {
                const step = mob.def.speed * 0.65 * dt;
                mob.facingLeft = dx < 0;
                const nx = mob.x + (dx / d) * step;
                const ny = mob.y + (dy / d) * step;
                if (isWalkable(nx, mob.y)) mob.x = nx;
                if (isWalkable(mob.x, ny)) mob.y = ny;
                mob.state = 'walk';
              } else {
                mob.state = 'idle';
              }
            }
          }

          if (mob.aggro && !view.prevAggro) {
            view.aggroUntil = now + 900;
          }
          view.prevAggro = mob.aggro;

          const mobNextTex =
            mob.state === 'hurt'
              ? textures[3]
              : mob.state === 'attack'
                ? textures[2]
                : mob.state === 'walk'
                  ? Math.floor((now + view.phaseOffset * 180) / 210) % 2 === 0
                    ? textures[1]
                    : textures[0]
                  : Math.floor((now + view.phaseOffset * 250) / 420) % 2 === 0
                    ? textures[0]
                    : textures[1];
          if (view.sprite.texture !== mobNextTex) {
            view.sprite.texture = mobNextTex;
          }

          const mScale = view.targetSize / Math.max(1, mobNextTex.width, mobNextTex.height);
          const phase = now * 0.0045 + view.phaseOffset;
          const isHopper = HOPPING_MOBS.has(mob.def.spriteKey);
          const isFloater = FLOATING_MOBS.has(mob.def.spriteKey);

          let mxScale = 1;
          let myScale = 1;
          let myOffset = 0;
          let mRot = 0;
          let shadowScale = 1;

          if (mob.state === 'walk') {
            if (isHopper) {
              const hop = Math.abs(Math.sin(phase * 2.2));
              myOffset = -hop * 9.5;
              mxScale = 1 + (1 - hop) * 0.09;
              myScale = 1 - (1 - hop) * 0.08 + hop * 0.05;
              shadowScale = 1 - hop * 0.25;
            } else if (isFloater) {
              const hover = Math.sin(phase * 1.4);
              myOffset = -5 + hover * 4.5;
              mRot = (mob.facingLeft ? -1 : 1) * 0.06;
              shadowScale = 0.85 - hover * 0.08;
            } else {
              const stride = Math.abs(Math.sin(phase * 2.1));
              myOffset = -stride * 4.0;
              mRot = Math.sin(phase * 2.1) * 0.045;
              shadowScale = 1 - stride * 0.14;
            }
          } else if (mob.state === 'attack') {
            myOffset = -3;
            mxScale = 1.07;
            myScale = 0.95;
          } else {
            if (isHopper) {
              const squish = Math.sin(phase * 1.1);
              mxScale = 1 + squish * 0.055;
              myScale = 1 - squish * 0.055;
            } else if (isFloater) {
              const hover = Math.sin(phase * 1.1);
              myOffset = -4 + hover * 4.2;
              shadowScale = 0.86 - hover * 0.08;
            } else {
              const breath = Math.sin(phase * 0.9);
              myScale = 1 + breath * 0.028;
              mxScale = 1 - breath * 0.016;
            }
          }

          let hurtShakeX = 0;
          if (now < view.hurtUntil) {
            view.sprite.tint = 0xff9494;
            hurtShakeX = Math.sin(now * 0.09) * 3.5;
            mxScale *= 1.12;
            myScale *= 0.88;
          } else {
            view.sprite.tint = 0xffffff;
          }

          let spawnScale = 1;
          let spawnAlpha = 1;
          if (now < view.spawnAnimUntil) {
            const st = 1 - (view.spawnAnimUntil - now) / 680;
            // Elastic pop-in
            spawnScale = st < 0.7 ? (st / 0.7) * 1.12 : 1.12 - ((st - 0.7) / 0.3) * 0.12;
            spawnAlpha = Math.min(1, st * 2.2);
          }

          view.sprite.scale.set(
            (mob.facingLeft ? -1 : 1) * mScale * mxScale * spawnScale,
            mScale * myScale * spawnScale
          );
          view.sprite.y = myOffset;
          view.sprite.x = hurtShakeX;
          view.sprite.rotation = mRot;
          view.shadow.scale.set(shadowScale * spawnScale, shadowScale * spawnScale);
          view.container.alpha = spawnAlpha;

          view.container.x = mob.x * TILE_W;
          view.container.y = mob.y * TILE_H;
          view.container.zIndex = view.container.y;

          if (now < view.aggroUntil) {
            const bt = 1 - (view.aggroUntil - now) / 900;
            view.aggroBadge.visible = true;
            view.aggroBadge.y = view.hpBarY - 6 - Math.sin(Math.min(1, bt * 3) * Math.PI) * 6;
            view.aggroBadge.alpha = bt > 0.75 ? (1 - bt) / 0.25 : 1;
          } else {
            view.aggroBadge.visible = false;
          }

          const isTargeted = playerPos.targetMobUid === mob.uid;
          view.ring.visible = isTargeted;
          const showHp = isTargeted || mob.hp < mob.maxHp;
          view.hpBg.visible = showHp;
          view.hpBar.visible = showHp;
          if (showHp) {
            view.hpBar.clear();
            const ratio = Math.max(0, mob.hp / Math.max(1, mob.maxHp));
            view.hpBar.rect(-20, view.hpBarY, 40 * ratio, 5);
            view.hpBar.fill({ color: mob.aggro ? 0xef4444 : 0x10b981 });
          }
        }

        // Sync Ground Drops
        const activeDropIds = new Set(dropsRef.current.map((d) => d.uid));
        for (const [uid, cont] of dropViews.entries()) {
          if (!activeDropIds.has(uid)) {
            entityLayer.removeChild(cont);
            cont.destroy({ children: true });
            dropViews.delete(uid);
          }
        }
        for (const drop of dropsRef.current) {
          let cont = dropViews.get(drop.uid);
          if (!cont) {
            cont = new Container();
            const item = itemsById.get(drop.itemId);
            if (item && (item.type === 'card' || item.type === 'weapon' || item.type === 'armor')) {
              const glow = new Graphics();
              glow.rect(-2, -46, 4, 46);
              glow.fill({ color: item.type === 'card' ? 0xf472b6 : 0xfde047, alpha: 0.26 });
              cont.addChild(glow);
            }
            const sp = new Sprite(Texture.EMPTY);
            sp.anchor.set(0.5, 0.85);
            sp.width = 24;
            sp.height = 24;
            if (item) {
              Assets.load<Texture>(item.icon)
                .then((t) => {
                  if (!destroyed) sp.texture = t;
                })
                .catch(() => {});
            }
            cont.addChild(sp);

            const lbl = new Text({
              text: item ? item.name : 'Item',
              style: {
                fontFamily: 'Plus Jakarta Sans',
                fontSize: 10,
                fontWeight: '600',
                fill: item?.type === 'card' ? '#f472b6' : '#fde047',
                stroke: { color: '#0f172a', width: 3 },
              },
            });
            lbl.anchor.set(0.5, 0);
            lbl.y = 2;
            cont.addChild(lbl);
            entityLayer.addChild(cont);
            dropViews.set(drop.uid, cont);
          }
          cont.x = drop.x * TILE_W;
          cont.y = drop.y * TILE_H + Math.sin(now * 0.006 + drop.x) * 3;
          cont.zIndex = drop.y * TILE_H;
        }

        // Update Active VFX Particles & Spell Animations
        for (let i = activeVfxList.length - 1; i >= 0; i--) {
          const fx = activeVfxList[i];
          const age = now - fx.createdAt;
          if (age >= fx.durationMs) {
            fx.gfx.parent?.removeChild(fx.gfx);
            fx.gfx.destroy();
            activeVfxList.splice(i, 1);
            continue;
          }
          fx.update(age / fx.durationMs, age);
        }

        // Update Floating Popups with bouncy RO scale-in
        for (let i = popups.length - 1; i >= 0; i--) {
          const p = popups[i];
          const age = now - p.createdAt;
          if (age > 980) {
            const tv = popupViews.get(p.id);
            if (tv) {
              popupLayer.removeChild(tv);
              tv.destroy();
              popupViews.delete(p.id);
            }
            popups.splice(i, 1);
            continue;
          }
          let tv = popupViews.get(p.id);
          if (!tv) {
            tv = new Text({
              text: p.text,
              style: {
                fontFamily: 'JetBrains Mono',
                fontSize: p.isBig ? 17 : 15,
                fontWeight: '800',
                fill: p.color,
                stroke: { color: '#0f172a', width: 4 },
              },
            });
            tv.anchor.set(0.5, 1);
            popupLayer.addChild(tv);
            popupViews.set(p.id, tv);
          }
          const popScale = age < 140 ? 1.48 - (age / 140) * 0.48 : 1.0;
          tv.scale.set(popScale, popScale);
          tv.x = p.x * TILE_W + p.offsetX * Math.min(1, age / 240);
          tv.y = p.y * TILE_H - Math.pow(age / 980, 0.75) * 40;
          tv.alpha = age > 680 ? 1 - (age - 680) / 300 : 1;
        }

        // Smooth RO Camera Zoom & Clamped Follow
        currentZoom += (targetZoom - currentZoom) * Math.min(1, dt * 12);
        worldLayer.scale.set(currentZoom);

        const screenW = pixiApp.screen.width;
        const screenH = pixiApp.screen.height;
        const scaledWorldW = worldPxW * currentZoom;
        const scaledWorldH = worldPxH * currentZoom;
        const targetCamX =
          scaledWorldW <= screenW
            ? (screenW - scaledWorldW) / 2
            : Math.min(
                0,
                Math.max(screenW - scaledWorldW, screenW / 2 - playerContainer.x * currentZoom)
              );
        const targetCamY =
          scaledWorldH <= screenH
            ? (screenH - scaledWorldH) / 2
            : Math.min(
                0,
                Math.max(screenH - scaledWorldH, screenH / 2 - playerContainer.y * currentZoom)
              );

        worldLayer.x += (targetCamX - worldLayer.x) * Math.min(1, dt * 10);
        worldLayer.y += (targetCamY - worldLayer.y) * Math.min(1, dt * 10);

        // Render classic RO Mini-Map
        const mmCanvas = minimapCanvasRef.current;
        if (mmCanvas) {
          const ctx = mmCanvas.getContext('2d');
          if (ctx) {
            const mw = mmCanvas.width;
            const mh = mmCanvas.height;
            const cw = mw / mapWidth;
            const ch = mh / mapHeight;
            ctx.fillStyle = '#090d16';
            ctx.fillRect(0, 0, mw, mh);

            for (let ty = 0; ty < mapHeight; ty++) {
              for (let tx = 0; tx < mapWidth; tx++) {
                ctx.fillStyle = gatCells[ty * mapWidth + tx] === 0 ? '#1e293b' : '#0b1120';
                ctx.fillRect(tx * cw, ty * ch, Math.ceil(cw), Math.ceil(ch));
              }
            }

            // Portals (Cyan)
            ctx.fillStyle = '#22d3ee';
            for (const p of mapDef.portals) {
              ctx.beginPath();
              ctx.arc(p.x * cw, p.y * ch, 3, 0, Math.PI * 2);
              ctx.fill();
            }

            // NPCs (Amber)
            ctx.fillStyle = '#fbbf24';
            for (const n of mapDef.npcs) {
              ctx.fillRect(n.x * cw - 2, n.y * ch - 2, 4, 4);
            }

            // Monsters (Crimson / Gold for Boss)
            for (const m of activeMonsters) {
              if (!m.alive) continue;
              const isBoss =
                m.def.name.includes('[MVP]') || m.def.name.includes('[Mini-Boss]');
              ctx.fillStyle = isBoss ? '#fde047' : '#f43f5e';
              const r = isBoss ? 2.6 : 1.7;
              ctx.beginPath();
              ctx.arc(m.x * cw, m.y * ch, r, 0, Math.PI * 2);
              ctx.fill();
            }

            // Remote players (Sky Blue)
            ctx.fillStyle = '#38bdf8';
            for (const rp of remotePlayersRef.current) {
              ctx.beginPath();
              ctx.arc(rp.x * cw, rp.y * ch, 2.4, 0, Math.PI * 2);
              ctx.fill();
            }

            // Destination marker
            if (playerPos.movePath.length > 0) {
              const dest = playerPos.movePath[playerPos.movePath.length - 1];
              ctx.strokeStyle = '#67e8f9';
              ctx.lineWidth = 1.2;
              ctx.strokeRect(dest.x * cw - 2.5, dest.y * ch - 2.5, 5, 5);
            }

            // Local Player (Bright Green cross/dot)
            ctx.fillStyle = '#4ade80';
            ctx.beginPath();
            ctx.arc(playerPos.x * cw, playerPos.y * ch, 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        if (now - lastSyncAt > 250) {
          lastSyncAt = now;
          callbacksRef.current.onPlayerPosition(
            Number(playerPos.x.toFixed(2)),
            Number(playerPos.y.toFixed(2)),
            playerPos.dir
          );
        }
      });
    })();

    return () => {
      destroyed = true;
      bridgeRef.current = null;
      minimapJumpRef.current = null;
      activeVfxList.length = 0;
      cleanupCanvasListeners?.();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (app) {
        app.destroy(true, { children: true });
      }
    };
  }, [mapDef.id, customAssets, customGats]);

  return (
    <div className="relative h-full w-full touch-none select-none overflow-hidden bg-slate-950">
      <div ref={hostRef} className="h-full w-full" />

      {/* Classic RO Corner Mini-Map & Zoom Overlay */}
      <div className="pointer-events-auto fixed right-3 top-[68px] z-20 flex flex-col items-end gap-1.5">
        {minimapOpen ? (
          <div className="rounded-xl border border-slate-700/90 bg-slate-950/90 p-1.5 shadow-xl backdrop-blur-md">
            <div className="mb-1 flex items-center justify-between gap-2 px-1">
              <span className="font-mono text-[10px] font-bold text-amber-300">
                {mapDef.id}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => bridgeRef.current?.zoomOut()}
                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-200 hover:border-amber-400"
                  title="Zoom Out"
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => bridgeRef.current?.zoomIn()}
                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-200 hover:border-amber-400"
                  title="Zoom In"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => setMinimapOpen(false)}
                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:text-slate-100"
                  title="Hide Mini-Map"
                >
                  ×
                </button>
              </div>
            </div>
            <canvas
              ref={minimapCanvasRef}
              width={144}
              height={96}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const wx = ((e.clientX - rect.left) / rect.width) * mapDef.width;
                const wy = ((e.clientY - rect.top) / rect.height) * mapDef.height;
                minimapJumpRef.current?.(wx, wy);
              }}
              className="cursor-crosshair rounded border border-slate-800 block"
              title="Click on mini-map to walk there"
            />
          </div>
        ) : (
          <div className="flex items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950/85 p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => bridgeRef.current?.zoomOut()}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs font-bold text-slate-200 hover:border-amber-400"
              title="Zoom Out"
            >
              -
            </button>
            <button
              type="button"
              onClick={() => bridgeRef.current?.zoomIn()}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs font-bold text-slate-200 hover:border-amber-400"
              title="Zoom In"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => setMinimapOpen(true)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-amber-300 hover:border-amber-400"
              title="Show Mini-Map"
            >
              Map
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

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
} from '../../ro/engine/gameLogic';
import { soundFx } from '../../ro/audio';

const TILE_W = 40;
const TILE_H = 34;

export type ServerWorldVisualEvent =
  | {
      type: 'combat:hit';
      attackerCharId: string;
      mobUid: string;
      x: number;
      y: number;
      damage: number;
      isCrit: boolean;
      isDouble: boolean;
      isMiss: boolean;
      elemMultiplier: number;
      skillName?: string;
      mobHp: number;
      mobMaxHp: number;
      alive: boolean;
    }
  | { type: 'combat:popup'; x: number; y: number; text: string; color: string }
  | {
      type: 'combat:casting';
      charId: string;
      skillName: string;
      castMs: number;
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
}

function spawnOfflineMonsters(
  mapDef: MapDef,
  monstersById: Map<number, MonsterDef>,
  isWalkable: (tx: number, ty: number) => boolean
): LiveMonster[] {
  const list: LiveMonster[] = [];
  let seq = 0;

  for (const sp of mapDef.spawns) {
    const def = monstersById.get(sp.monsterId);
    if (!def) continue;
    for (let i = 0; i < sp.count; i++) {
      let sx = Math.floor((sp.area.minX + sp.area.maxX) / 2);
      let sy = Math.floor((sp.area.minY + sp.area.maxY) / 2);
      for (let attempt = 0; attempt < 30; attempt++) {
        const rx =
          sp.area.minX + Math.floor(Math.random() * (sp.area.maxX - sp.area.minX + 1));
        const ry =
          sp.area.minY + Math.floor(Math.random() * (sp.area.maxY - sp.area.minY + 1));
        if (isWalkable(rx, ry)) {
          sx = rx;
          sy = ry;
          break;
        }
      }

      list.push({
        uid: `${mapDef.id}_mob_${seq++}`,
        def,
        x: sx + 0.5,
        y: sy + 0.5,
        homeX: sx + 0.5,
        homeY: sy + 0.5,
        hp: def.hp,
        maxHp: def.hp,
        alive: true,
        respawnAt: 0,
        aggro: false,
        state: 'idle',
        animTimer: Math.random() * 1000,
        nextMoveAt: performance.now() + 800 + Math.random() * 2000,
        nextAttackAt: 0,
        targetX: sx + 0.5,
        targetY: sy + 0.5,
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
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);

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
      walking: false,
      attackUntil: 0,
      nextAttackAt: 0,
      walkAnimTime: 0,
      moveTarget: null as { x: number; y: number } | null,
      targetMobUid: null as string | null,
      pendingNpc: null as MapNpc | null,
      pendingDropUid: null as string | null,
      portalCooldownUntil: performance.now() + 900,
      castingUntil: 0,
      castDuration: 0,
      castLabel: '',
    };

    // Offline single-player mob simulation state (unused when authoritativeOnline === true)
    const offlineMonsters = spawnOfflineMonsters(mapDef, monstersById, isWalkable);
    // Unified view backing state for rendering & targeting
    const syncedServerMobs = new Map<string, LiveMonster>();
    const popups: FloatingPopup[] = [];
    const skillCooldowns = new Map<string, number>();

    const getVisibleMonsters = (): LiveMonster[] => {
      if (authRef.current) {
        return Array.from(syncedServerMobs.values());
      }
      return offlineMonsters;
    };

    const addPopup = (x: number, y: number, text: string, color: string) => {
      popups.push({
        id: `${Date.now()}_${Math.random()}`,
        x,
        y,
        text,
        color,
        createdAt: performance.now(),
      });
    };

    const handleOfflineMonsterDefeat = (mob: LiveMonster, now: number) => {
      mob.alive = false;
      mob.aggro = false;
      mob.respawnAt = now + 7000;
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
      callbacksRef.current.onBroadcastAction();

      if (res.isMiss) {
        addPopup(mob.x, mob.y - 1.1, 'MISS', '#cbd5e1');
        callbacksRef.current.onLogEvent(`Missed ${mob.def.name}.`);
      } else {
        mob.hp = Math.max(0, mob.hp - res.damage);
        mob.aggro = true;
        mob.state = 'hurt';
        mob.animTimer = 250;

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
        addPopup(mob.x, mob.y - 1.1, label, color);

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
        playerPos.moveTarget = { x: target.x, y: target.y };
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
            playerPos.moveTarget = { x: target.x, y: target.y };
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
        addPopup(playerPos.x, playerPos.y - 1.3, skill.name.toUpperCase(), '#fbbf24');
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

          const holyDmg = Math.round(
            ((skill.power || 105) + c.baseLevel * 5 + c.stats.int * 4) * 1.5
          );
          targetedMob.hp = Math.max(0, targetedMob.hp - holyDmg);
          targetedMob.aggro = true;
          targetedMob.state = 'hurt';
          targetedMob.animTimer = 250;
          soundFx.playMagic();
          addPopup(targetedMob.x, targetedMob.y - 1.1, `HOLY ${holyDmg}!`, '#fde047');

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
        addPopup(playerPos.x, playerPos.y - 1.2, `+${healAmt} HP`, '#34d399');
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
        playerPos.moveTarget = { x: target.x, y: target.y };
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
        }
        if (ev.isMiss) {
          addPopup(ev.x, ev.y - 1.1, 'MISS', '#cbd5e1');
        } else {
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
          addPopup(ev.x, ev.y - 1.1, label, color);
        }

        const mob = syncedServerMobs.get(ev.mobUid);
        if (mob) {
          mob.hp = ev.mobHp;
          mob.alive = ev.alive;
          if (!ev.alive) {
            addPopup(ev.x, ev.y - 1.7, 'DEFEATED!', '#34d399');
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
        addPopup(ev.x, ev.y, ev.text, ev.color);
        if (ev.text.startsWith('+')) soundFx.playHeal();
        else if (ev.text.startsWith('-')) soundFx.playHit();
      } else if (ev.type === 'combat:casting') {
        if (ev.charId === charRef.current.id) {
          playerPos.castingUntil = now + ev.castMs;
          playerPos.castDuration = Math.max(100, ev.castMs);
          playerPos.castLabel = ev.skillName;
        }
      }
    };

    const syncPlayerCoords = (x: number, y: number) => {
      playerPos.x = x;
      playerPos.y = y;
      playerPos.moveTarget = null;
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

      const mobKeys: MonsterSpriteKey[] = [
        'poring',
        'lunatic',
        'fabre',
        'drops',
        'rocker',
        'thiefbug',
        'spore',
        'poporing',
        'skeleton',
      ];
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

      const moveMarker = new Graphics();
      moveMarker.circle(0, 0, 10);
      moveMarker.stroke({ color: 0xfbbf24, width: 2 });
      moveMarker.visible = false;
      worldLayer.addChild(moveMarker);

      const entityLayer = new Container();
      entityLayer.sortableChildren = true;
      worldLayer.addChild(entityLayer);

      const popupLayer = new Container();
      worldLayer.addChild(popupLayer);

      // Portals
      const portalSprites: Array<{ portal: MapPortal; sprite: Sprite; container: Container }> = [];
      for (const portal of mapDef.portals) {
        const c = new Container();
        c.x = portal.x * TILE_W;
        c.y = portal.y * TILE_H;
        c.zIndex = c.y;

        const sp = new Sprite(npcTextures.get('warp_portal')!);
        sp.anchor.set(0.5, 0.5);
        sp.width = 64;
        sp.height = 64;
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
        lbl.y = 32;
        c.addChild(lbl);

        entityLayer.addChild(c);
        portalSprites.push({ portal, sprite: sp, container: c });
      }

      // NPCs
      for (const npc of mapDef.npcs) {
        const c = new Container();
        c.x = npc.x * TILE_W;
        c.y = npc.y * TILE_H;
        c.zIndex = c.y;

        const shadow = new Graphics();
        shadow.ellipse(0, 0, 18, 8);
        shadow.fill({ color: 0x000000, alpha: 0.35 });
        c.addChild(shadow);

        const sp = new Sprite(npcTextures.get(npc.spriteKey) || npcTextures.get('npc_kafra')!);
        sp.anchor.set(0.5, 0.92);
        sp.width = 64;
        sp.height = 64;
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
          hpBg: Graphics;
          hpBar: Graphics;
          ring: Graphics;
          label: Text;
        }
      >();

      const ensureMobView = (mob: LiveMonster) => {
        let view = mobViews.get(mob.uid);
        if (view) return view;

        const c = new Container();
        c.zIndex = mob.y * TILE_H;

        const ring = new Graphics();
        ring.ellipse(0, 0, 22, 10);
        ring.stroke({ color: 0xf43f5e, width: 2 });
        ring.visible = false;
        c.addChild(ring);

        const shadow = new Graphics();
        shadow.ellipse(0, 0, 18, 7);
        shadow.fill({ color: 0x000000, alpha: 0.32 });
        c.addChild(shadow);

        const textures = mobTextures.get(mob.def.spriteKey) || mobTextures.get('poring')!;
        const sp = new Sprite(textures[0]);
        sp.anchor.set(0.5, 0.88);
        sp.width = 56;
        sp.height = 56;
        c.addChild(sp);

        const hpBg = new Graphics();
        hpBg.rect(-20, -64, 40, 5);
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
            fontWeight: '600',
            fill: mob.def.aggressive ? '#fca5a5' : '#f8fafc',
            stroke: { color: '#0f172a', width: 3 },
          },
        });
        lbl.anchor.set(0.5, 0);
        lbl.y = 4;
        c.addChild(lbl);

        entityLayer.addChild(c);
        view = { container: c, sprite: sp, hpBg, hpBar, ring, label: lbl };
        mobViews.set(mob.uid, view);
        return view;
      };

      // Remote multiplayer players pool
      const remoteViews = new Map<
        string,
        {
          container: Container;
          sprite: Sprite;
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
      const playerContainer = new Container();
      const playerShadow = new Graphics();
      playerShadow.ellipse(0, 0, 18, 8);
      playerShadow.fill({ color: 0x000000, alpha: 0.38 });
      playerContainer.addChild(playerShadow);

      const playerSprite = new Sprite(
        (jobTextures.get(charRef.current.job) || jobTextures.get('Novice')!).idle
      );
      playerSprite.anchor.set(0.5, 0.92);
      playerSprite.width = 68;
      playerSprite.height = 68;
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

      // Pointer click-to-move / click-to-target
      pixiApp.stage.eventMode = 'static';
      pixiApp.stage.hitArea = pixiApp.screen;

      const handlePointerDown = (clientX: number, clientY: number) => {
        if (charRef.current.hp <= 0) return;
        const rect = pixiApp.canvas.getBoundingClientRect();
        const sx = clientX - rect.left;
        const sy = clientY - rect.top;
        const wx = (sx - worldLayer.x) / TILE_W;
        const wy = (sy - worldLayer.y) / TILE_H;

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
              playerPos.moveTarget = { x: npc.x, y: npc.y };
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
              playerPos.moveTarget = { x: drop.x, y: drop.y };
            }
            return;
          }
        }

        // 4. Walk to terrain cell
        playerPos.targetMobUid = null;
        callbacksRef.current.onSelectTarget(null);
        const clampedX = Math.max(0.5, Math.min(mapWidth - 0.5, wx));
        const clampedY = Math.max(0.5, Math.min(mapHeight - 0.5, wy));
        playerPos.moveTarget = { x: clampedX, y: clampedY };
      };

      const canvasClickHandler = (ev: PointerEvent) => {
        handlePointerDown(ev.clientX, ev.clientY);
      };
      pixiApp.canvas.addEventListener('pointerdown', canvasClickHandler);

      const popupViews = new Map<string, Text>();
      let lastSyncAt = 0;
      let lastWsMoveAt = 0;
      let wasWalkingLastTick = false;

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
            } else {
              local.targetX = sm.x;
              local.targetY = sm.y;
              local.x += (sm.x - local.x) * Math.min(1, dt * 14);
              local.y += (sm.y - local.y) * Math.min(1, dt * 14);
              local.hp = sm.hp;
              local.maxHp = sm.maxHp;
              local.alive = sm.alive;
              local.aggro = sm.aggro;
              local.state = sm.state;
              local.facingLeft = sm.facingLeft;
            }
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
          playerPos.moveTarget = null;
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
                moveDirX = (targetMob.x - playerPos.x) / dist;
                moveDirY = (targetMob.y - playerPos.y) / dist;
              } else if (now >= playerPos.nextAttackAt) {
                playerPos.nextAttackAt = now + derived.attackDelayMs;
                if (authRef.current) {
                  playerPos.facingLeft = targetMob.x < playerPos.x;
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
            } else if (authRef.current && playerPos.targetMobUid) {
              playerPos.targetMobUid = null;
              callbacksRef.current.onSelectTarget(null);
            }
          } else if (playerPos.moveTarget) {
            const dx = playerPos.moveTarget.x - playerPos.x;
            const dy = playerPos.moveTarget.y - playerPos.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.25) {
              playerPos.moveTarget = null;
            } else {
              moveDirX = dx / dist;
              moveDirY = dy / dist;
            }
          }

          if (Math.abs(moveDirX) > 0.01 || Math.abs(moveDirY) > 0.01) {
            playerPos.walking = true;
            playerPos.walkAnimTime += dt * 10;
            if (Math.abs(moveDirX) > 0.1) {
              playerPos.facingLeft = moveDirX < 0;
            }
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
          }

          if (
            playerPos.pendingNpc &&
            Math.hypot(playerPos.pendingNpc.x - playerPos.x, playerPos.pendingNpc.y - playerPos.y) <=
              2.8
          ) {
            const npc = playerPos.pendingNpc;
            playerPos.pendingNpc = null;
            playerPos.moveTarget = null;
            callbacksRef.current.onInteractNpc(npc);
          }

          if (playerPos.pendingDropUid) {
            const drop = dropsRef.current.find((d) => d.uid === playerPos.pendingDropUid);
            if (drop && Math.hypot(drop.x - playerPos.x, drop.y - playerPos.y) <= 2.2) {
              playerPos.pendingDropUid = null;
              playerPos.moveTarget = null;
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

        // Update local player sprite & cast bar
        const jTex = jobTextures.get(c.job) || jobTextures.get('Novice')!;
        if (now < playerPos.attackUntil) {
          playerSprite.texture = jTex.attack;
        } else if (playerPos.walking) {
          playerSprite.texture =
            Math.floor(playerPos.walkAnimTime) % 2 === 0 ? jTex.walk : jTex.idle;
        } else {
          playerSprite.texture = jTex.idle;
        }

        if (now < playerPos.castingUntil && playerPos.castDuration > 0) {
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

        playerSprite.scale.x =
          (playerPos.facingLeft ? -1 : 1) * Math.abs(playerSprite.scale.x);
        playerContainer.x = playerPos.x * TILE_W;
        playerContainer.y = playerPos.y * TILE_H;
        playerContainer.zIndex = playerContainer.y;
        playerNameLabel.text = `${c.name}`;

        if (playerPos.moveTarget) {
          moveMarker.visible = true;
          moveMarker.x = playerPos.moveTarget.x * TILE_W;
          moveMarker.y = playerPos.moveTarget.y * TILE_H;
          moveMarker.alpha = 0.65 + 0.35 * Math.sin(now * 0.008);
        } else {
          moveMarker.visible = false;
        }

        for (const ps of portalSprites) {
          ps.sprite.rotation += dt * 1.8;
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
            rShadow.ellipse(0, 0, 18, 8);
            rShadow.fill({ color: 0x000000, alpha: 0.34 });
            rc.addChild(rShadow);

            const rSprite = new Sprite(rTex.idle);
            rSprite.anchor.set(0.5, 0.92);
            rSprite.width = 66;
            rSprite.height = 66;
            rc.addChild(rSprite);

            const hpBg = new Graphics();
            hpBg.rect(-20, -68, 40, 4);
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
          if (isActing) {
            rview.sprite.texture = rTex.attack;
          } else if (dist > 0.06) {
            rview.walkPhase += dt * 10;
            rview.sprite.texture =
              Math.floor(rview.walkPhase) % 2 === 0 ? rTex.walk : rTex.idle;
          } else {
            rview.sprite.texture = rTex.idle;
          }

          rview.sprite.scale.x =
            (rp.facingLeft ? -1 : 1) * Math.abs(rview.sprite.scale.x);
          rview.container.x = rview.curX * TILE_W;
          rview.container.y = rview.curY * TILE_H;
          rview.container.zIndex = rview.container.y;
          rview.nameLabel.text = `${rp.name} (${rp.job})`;

          rview.hpBar.clear();
          const hpRatio = Math.max(0, Math.min(1, rp.hp / Math.max(1, rp.maxHp)));
          rview.hpBar.rect(-20, -68, 40 * hpRatio, 4);
          rview.hpBar.fill({ color: 0x34d399 });
        }

        // Update Monsters (Offline AI OR Server Authoritative Render)
        for (const mob of activeMonsters) {
          const view = ensureMobView(mob);
          if (!mob.alive) {
            view.container.visible = false;
            if (!authRef.current && now >= mob.respawnAt) {
              mob.alive = true;
              mob.hp = mob.maxHp;
              mob.x = mob.homeX;
              mob.y = mob.homeY;
              mob.aggro = false;
              mob.state = 'idle';
            }
            continue;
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
                mob.nextMoveAt = now + 2200 + Math.random() * 2800;
                const angle = Math.random() * Math.PI * 2;
                const dist = 1.5 + Math.random() * 2.5;
                const tx = mob.homeX + Math.cos(angle) * dist;
                const ty = mob.homeY + Math.sin(angle) * dist;
                if (isWalkable(tx, ty)) {
                  mob.targetX = tx;
                  mob.targetY = ty;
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

          if (mob.state === 'hurt') {
            view.sprite.texture = textures[3];
          } else if (mob.state === 'attack') {
            view.sprite.texture = textures[2];
          } else if (mob.state === 'walk') {
            view.sprite.texture = Math.floor(now / 220) % 2 === 0 ? textures[1] : textures[0];
          } else {
            view.sprite.texture = Math.floor(now / 420) % 2 === 0 ? textures[0] : textures[1];
          }

          view.sprite.scale.x = (mob.facingLeft ? -1 : 1) * Math.abs(view.sprite.scale.x);
          view.container.x = mob.x * TILE_W;
          view.container.y = mob.y * TILE_H;
          view.container.zIndex = view.container.y;

          const isTargeted = playerPos.targetMobUid === mob.uid;
          view.ring.visible = isTargeted;
          const showHp = isTargeted || mob.hp < mob.maxHp;
          view.hpBg.visible = showHp;
          view.hpBar.visible = showHp;
          if (showHp) {
            view.hpBar.clear();
            const ratio = Math.max(0, mob.hp / Math.max(1, mob.maxHp));
            view.hpBar.rect(-20, -64, 40 * ratio, 5);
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
            const sp = new Sprite(Texture.EMPTY);
            sp.anchor.set(0.5, 0.85);
            sp.width = 30;
            sp.height = 30;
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

        // Update Floating Popups
        for (let i = popups.length - 1; i >= 0; i--) {
          const p = popups[i];
          const age = now - p.createdAt;
          if (age > 950) {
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
                fontSize: 15,
                fontWeight: '700',
                fill: p.color,
                stroke: { color: '#0f172a', width: 4 },
              },
            });
            tv.anchor.set(0.5, 1);
            popupLayer.addChild(tv);
            popupViews.set(p.id, tv);
          }
          tv.x = p.x * TILE_W;
          tv.y = p.y * TILE_H - (age / 950) * 36;
          tv.alpha = age > 650 ? 1 - (age - 650) / 300 : 1;
        }

        const screenW = pixiApp.screen.width;
        const screenH = pixiApp.screen.height;
        const targetCamX =
          worldPxW <= screenW
            ? (screenW - worldPxW) / 2
            : Math.min(0, Math.max(screenW - worldPxW, screenW / 2 - playerContainer.x));
        const targetCamY =
          worldPxH <= screenH
            ? (screenH - worldPxH) / 2
            : Math.min(0, Math.max(screenH - worldPxH, screenH / 2 - playerContainer.y));

        worldLayer.x += (targetCamX - worldLayer.x) * Math.min(1, dt * 10);
        worldLayer.y += (targetCamY - worldLayer.y) * Math.min(1, dt * 10);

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
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (app) {
        app.destroy(true, { children: true });
      }
    };
  }, [mapDef.id, customAssets, customGats]);

  return <div ref={hostRef} className="h-full w-full touch-none select-none overflow-hidden bg-slate-950" />;
};

import {
  addItemToInventory,
  applyDeathPenalty,
  attemptRefineEquipment,
  awardExperience,
  calculateMonsterAttack,
  calculatePlayerAttack,
  calculateSkillCastTimeMs,
  compoundCardIntoSlot,
  computeDerivedStats,
  computeInventoryWeight,
  getStatUpgradeCost,
  promoteCharacterJob,
  removeItemFromInventory,
  updateQuestProgressOnKill,
} from './engine/gameLogic.ts';
import { getServerConfig, toPublicServerConfig, type FullServerConfig } from './serverConfig.ts';
import type {
  ActiveBuffSnapshot,
  CharacterData,
  CharacterStats,
  EquipmentLoadout,
  GroundDrop,
  InventorySlot,
  ItemDef,
  JobClass,
  JobDef,
  LiveMonster,
  MapDef,
  MapId,
  MobNetworkState,
  MonsterDef,
  PartyState,
  QuestDef,
  ServerConfigSnapshot,
  ServerMode,
  SkillDef,
} from './types.ts';

export interface OnlinePlayerRuntime {
  socketId: string;
  accountId: string;
  charId: string;
  mapId: MapId;
  facingLeft: boolean;
  lastActionAt: number;
}

export interface MapRuntime {
  mapDef: MapDef;
  monsters: Map<string, LiveMonster>;
  drops: Map<string, GroundDrop>;
}

export interface ServerEventsSink {
  sendToSocket: (socketId: string, payload: unknown) => void;
  broadcastToMap: (mapId: MapId, payload: unknown, excludeSocketId?: string) => void;
  persistCharacter: (char: CharacterData) => void;
  getStorage: (accountId: string) => InventorySlot[];
  saveStorage: (accountId: string, items: InventorySlot[]) => void;
}

export class ServerWorldManager {
  private config: FullServerConfig;
  private itemsById = new Map<number, ItemDef>();
  private monstersById = new Map<number, MonsterDef>();
  private skillsById = new Map<string, SkillDef>();
  private jobsById = new Map<JobClass, JobDef>();
  private mapsById = new Map<MapId, MapDef>();
  private quests: QuestDef[] = [];

  private mapRuntimes = new Map<MapId, MapRuntime>();
  private playersBySocket = new Map<string, OnlinePlayerRuntime>();
  private socketByCharId = new Map<string, string>();
  private activeChars = new Map<string, CharacterData>();
  private buffsByChar = new Map<string, ActiveBuffSnapshot[]>();
  private nextAttackAtByChar = new Map<string, number>();
  private skillCooldownsByChar = new Map<string, Map<string, number>>();
  private pendingCastByChar = new Map<string, ReturnType<typeof setTimeout>>();
  private parties = new Map<string, PartyState>();
  private dropSeq = 1;
  private sink: ServerEventsSink;

  constructor(
    data: {
      items: ItemDef[];
      monsters: MonsterDef[];
      skills: SkillDef[];
      jobs: JobDef[];
      maps: MapDef[];
      quests: QuestDef[];
    },
    sink: ServerEventsSink,
    initialMode: ServerMode = 'pre-renewal'
  ) {
    this.sink = sink;
    this.config = getServerConfig(initialMode);
    for (const it of data.items) this.itemsById.set(it.id, it);
    for (const m of data.monsters) this.monstersById.set(m.id, m);
    for (const sk of data.skills) this.skillsById.set(sk.id, sk);
    for (const jb of data.jobs) this.jobsById.set(jb.id, jb);
    for (const mp of data.maps) this.mapsById.set(mp.id, mp);
    this.quests = data.quests;

    for (const mapDef of data.maps) {
      this.mapRuntimes.set(mapDef.id, this.createMapRuntime(mapDef));
    }
  }

  getServerConfigSnapshot(): ServerConfigSnapshot {
    return toPublicServerConfig(this.config);
  }

  setServerMode(mode: ServerMode): ServerConfigSnapshot {
    this.config = getServerConfig(mode);
    const snap = this.getServerConfigSnapshot();
    for (const mapId of this.mapRuntimes.keys()) {
      this.sink.broadcastToMap(mapId, {
        type: 'server:config',
        serverConfig: snap,
      });
    }
    return snap;
  }

  private isWalkable(mapId: MapId, x: number, y: number): boolean {
    const mapDef = this.mapsById.get(mapId);
    if (!mapDef) return false;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= mapDef.width || iy >= mapDef.height) return false;
    return mapDef.gatCells[iy * mapDef.width + ix] === 0;
  }

  private createMapRuntime(mapDef: MapDef): MapRuntime {
    const monsters = new Map<string, LiveMonster>();
    let seq = 0;

    for (const sp of mapDef.spawns) {
      const def = this.monstersById.get(sp.monsterId);
      if (!def) continue;
      for (let i = 0; i < sp.count; i++) {
        let sx = Math.floor((sp.area.minX + sp.area.maxX) / 2);
        let sy = Math.floor((sp.area.minY + sp.area.maxY) / 2);
        for (let attempt = 0; attempt < 35; attempt++) {
          const rx = sp.area.minX + Math.floor(Math.random() * (sp.area.maxX - sp.area.minX + 1));
          const ry = sp.area.minY + Math.floor(Math.random() * (sp.area.maxY - sp.area.minY + 1));
          if (this.isWalkable(mapDef.id, rx, ry)) {
            sx = rx;
            sy = ry;
            break;
          }
        }
        const uid = `${mapDef.id}_mob_${seq++}`;
        monsters.set(uid, {
          uid,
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
          targetCharId: null,
          state: 'idle',
          animTimer: 0,
          nextMoveAt: Date.now() + 800 + Math.random() * 2000,
          nextAttackAt: 0,
          targetX: sx + 0.5,
          targetY: sy + 0.5,
          facingLeft: Math.random() > 0.5,
        });
      }
    }

    return {
      mapDef,
      monsters,
      drops: new Map<string, GroundDrop>(),
    };
  }

  private serializeMobs(rt: MapRuntime): MobNetworkState[] {
    return Array.from(rt.monsters.values()).map((m) => ({
      uid: m.uid,
      monsterId: m.def.id,
      x: Number(m.x.toFixed(2)),
      y: Number(m.y.toFixed(2)),
      hp: m.hp,
      maxHp: m.maxHp,
      alive: m.alive,
      aggro: m.aggro,
      state: m.state,
      facingLeft: m.facingLeft,
    }));
  }

  private getCharDerived(char: CharacterData) {
    const buffs = this.getLiveBuffs(char.id);
    return computeDerivedStats(char, this.itemsById, this.jobsById, buffs, this.config);
  }

  private getLiveBuffs(charId: string): ActiveBuffSnapshot[] {
    const now = Date.now();
    const list = (this.buffsByChar.get(charId) || []).filter((b) => b.expiresAt > now);
    this.buffsByChar.set(charId, list);
    return list;
  }

  private syncCharToOwner(socketId: string, char: CharacterData, eventMessage?: string) {
    const derived = this.getCharDerived(char);
    char.maxHp = derived.maxHp;
    char.maxSp = derived.maxSp;
    char.hp = Math.min(char.hp, derived.maxHp);
    char.sp = Math.min(char.sp, derived.maxSp);

    this.sink.sendToSocket(socketId, {
      type: 'char:sync',
      character: char,
      buffs: this.getLiveBuffs(char.id),
      weight: derived.weight,
      maxWeight: derived.maxWeight,
      eventMessage,
    });
  }

  joinPlayer(socketId: string, accountId: string, char: CharacterData) {
    // Hydrate character stats server-side
    const hydrated: CharacterData = {
      ...char,
      equipmentRefine: char.equipmentRefine || { weapon: 0, armor: 0, headgear: 0, accessory: 0 },
      equipmentCards: char.equipmentCards || { weapon: [], armor: [], headgear: [], accessory: [] },
      quests: char.quests || {},
    };
    const derived = this.getCharDerived(hydrated);
    hydrated.maxHp = derived.maxHp;
    hydrated.maxSp = derived.maxSp;
    hydrated.hp = Math.max(1, Math.min(derived.maxHp, hydrated.hp || derived.maxHp));
    hydrated.sp = Math.min(derived.maxSp, hydrated.sp ?? derived.maxSp);

    // Ensure walkable start position
    if (!this.isWalkable(hydrated.mapId, hydrated.x, hydrated.y)) {
      const mDef = this.mapsById.get(hydrated.mapId);
      if (mDef) {
        hydrated.x = mDef.spawnPoint.x;
        hydrated.y = mDef.spawnPoint.y;
      }
    }

    const oldSocket = this.socketByCharId.get(hydrated.id);
    if (oldSocket && oldSocket !== socketId) {
      this.leavePlayer(oldSocket);
    }

    this.activeChars.set(hydrated.id, hydrated);
    this.socketByCharId.set(hydrated.id, socketId);
    this.playersBySocket.set(socketId, {
      socketId,
      accountId,
      charId: hydrated.id,
      mapId: hydrated.mapId,
      facingLeft: false,
      lastActionAt: Date.now(),
    });

    const rt = this.mapRuntimes.get(hydrated.mapId);
    const peers = this.getRoomPlayers(hydrated.mapId, socketId);

    this.sink.sendToSocket(socketId, {
      type: 'room:snapshot',
      mapId: hydrated.mapId,
      players: peers,
      mobs: rt ? this.serializeMobs(rt) : [],
      drops: rt ? Array.from(rt.drops.values()) : [],
      serverConfig: this.getServerConfigSnapshot(),
      party: hydrated.partyId ? this.parties.get(hydrated.partyId) || null : null,
    });

    this.syncCharToOwner(socketId, hydrated);

    this.sink.broadcastToMap(
      hydrated.mapId,
      {
        type: 'player:joined',
        player: this.toRemotePlayer(socketId, hydrated, false),
      },
      socketId
    );
  }

  leavePlayer(socketId: string) {
    const rtPlayer = this.playersBySocket.get(socketId);
    if (!rtPlayer) return;

    const pendingCast = this.pendingCastByChar.get(rtPlayer.charId);
    if (pendingCast) {
      clearTimeout(pendingCast);
      this.pendingCastByChar.delete(rtPlayer.charId);
    }

    const char = this.activeChars.get(rtPlayer.charId);
    if (char) {
      char.updatedAt = new Date().toISOString();
      this.sink.persistCharacter(char);
    }

    this.playersBySocket.delete(socketId);
    if (this.socketByCharId.get(rtPlayer.charId) === socketId) {
      this.socketByCharId.delete(rtPlayer.charId);
      this.activeChars.delete(rtPlayer.charId);
    }

    this.sink.broadcastToMap(
      rtPlayer.mapId,
      {
        type: 'player:left',
        socketId,
        charId: rtPlayer.charId,
      },
      socketId
    );
  }

  getActivePlayer(socketId: string): { runtime: OnlinePlayerRuntime; char: CharacterData } | null {
    const runtime = this.playersBySocket.get(socketId);
    if (!runtime) return null;
    const char = this.activeChars.get(runtime.charId);
    if (!char) return null;
    return { runtime, char };
  }

  private getRoomPlayers(mapId: MapId, excludeSocketId?: string) {
    const list = [];
    for (const [sid, rt] of this.playersBySocket.entries()) {
      if (sid === excludeSocketId || rt.mapId !== mapId) continue;
      const c = this.activeChars.get(rt.charId);
      if (c) list.push(this.toRemotePlayer(sid, c, rt.facingLeft));
    }
    return list;
  }

  private toRemotePlayer(socketId: string, char: CharacterData, facingLeft: boolean) {
    return {
      socketId,
      charId: char.id,
      name: char.name,
      job: char.job,
      mapId: char.mapId,
      x: Number(char.x.toFixed(2)),
      y: Number(char.y.toFixed(2)),
      direction: char.direction,
      facingLeft,
      hp: char.hp,
      maxHp: char.maxHp,
    };
  }

  handleMove(
    socketId: string,
    targetX: number,
    targetY: number,
    direction: number,
    facingLeft: boolean
  ) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { runtime, char } = active;
    if (char.hp <= 0) return;

    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return;

    const mapDef = this.mapsById.get(char.mapId);
    if (!mapDef) return;

    const clampedX = Math.max(0.5, Math.min(mapDef.width - 0.5, targetX));
    const clampedY = Math.max(0.5, Math.min(mapDef.height - 0.5, targetY));

    // Reject impossible teleportation (> 6 tiles per packet)
    const dist = Math.hypot(clampedX - char.x, clampedY - char.y);
    if (dist > 6.5) {
      this.syncCharToOwner(socketId, char);
      return;
    }

    if (!this.isWalkable(char.mapId, clampedX, clampedY)) {
      return;
    }

    char.x = Number(clampedX.toFixed(2));
    char.y = Number(clampedY.toFixed(2));
    char.direction = Math.max(0, Math.min(7, Math.round(direction || 0)));
    runtime.facingLeft = Boolean(facingLeft);

    this.sink.broadcastToMap(
      char.mapId,
      {
        type: 'player:moved',
        socketId,
        charId: char.id,
        x: char.x,
        y: char.y,
        direction: char.direction,
        facingLeft: runtime.facingLeft,
        hp: char.hp,
        maxHp: char.maxHp,
      },
      socketId
    );
  }

  handlePortalWarp(socketId: string, portalId: string) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { runtime, char } = active;
    const mapDef = this.mapsById.get(char.mapId);
    if (!mapDef) return;

    const portal = mapDef.portals.find((p) => p.id === portalId);
    if (!portal) return;

    // Validate player is near the portal (allow minor latency margin)
    const dist = Math.hypot(portal.x - char.x, portal.y - char.y);
    if (dist > 3.5) {
      this.sink.sendToSocket(socketId, {
        type: 'server:notice',
        level: 'error',
        text: 'Move closer to the warp portal.',
      });
      return;
    }

    const prevMap = char.mapId;
    this.sink.broadcastToMap(
      prevMap,
      { type: 'player:left', socketId, charId: char.id },
      socketId
    );

    char.mapId = portal.targetMap;
    char.x = portal.targetX;
    char.y = portal.targetY;
    runtime.mapId = portal.targetMap;
    this.sink.persistCharacter(char);

    const newRt = this.mapRuntimes.get(portal.targetMap);
    const destMapDef = this.mapsById.get(portal.targetMap);
    this.sink.sendToSocket(socketId, {
      type: 'map:warped',
      mapId: portal.targetMap,
      character: char,
      players: this.getRoomPlayers(portal.targetMap, socketId),
      mobs: newRt ? this.serializeMobs(newRt) : [],
      drops: newRt ? Array.from(newRt.drops.values()) : [],
      eventMessage: `Warped to ${destMapDef?.name || portal.targetMap}.`,
    });

    this.sink.broadcastToMap(
      portal.targetMap,
      {
        type: 'player:joined',
        player: this.toRemotePlayer(socketId, char, runtime.facingLeft),
      },
      socketId
    );
  }

  private applyAttackResolution(
    socketId: string,
    char: CharacterData,
    mob: LiveMonster,
    skill?: SkillDef
  ) {
    const rt = this.mapRuntimes.get(char.mapId);
    if (!rt || !mob.alive) return;

    const derived = this.getCharDerived(char);
    const res = calculatePlayerAttack(derived, mob.def, skill, char.job, this.config);

    if (res.isMiss) {
      this.sink.broadcastToMap(char.mapId, {
        type: 'combat:hit',
        attackerCharId: char.id,
        attackerSocketId: socketId,
        mobUid: mob.uid,
        x: mob.x,
        y: mob.y,
        damage: 0,
        isCrit: false,
        isDouble: false,
        isMiss: true,
        elemMultiplier: 1,
        skillName: skill?.name,
        mobHp: mob.hp,
        mobMaxHp: mob.maxHp,
        alive: mob.alive,
      });
      return;
    }

    mob.hp = Math.max(0, mob.hp - res.damage);
    mob.aggro = true;
    mob.targetCharId = char.id;
    mob.state = 'hurt';
    mob.animTimer = 260;

    if (mob.hp <= 0) {
      mob.alive = false;
      mob.aggro = false;
      mob.targetCharId = null;
      mob.respawnAt = Date.now() + 7000;

      // Server-computed EXP (with party bonus) & Zeny
      const partyBonus = this.getPartyExpMultiplier(char);
      const baseGain = Math.round(mob.def.baseExp * this.config.rates.baseExp * partyBonus);
      const jobGain = Math.round(mob.def.jobExp * this.config.rates.jobExp * partyBonus);
      const zenyDrop = Math.round(
        (mob.def.zenyMin +
          Math.floor(Math.random() * Math.max(1, mob.def.zenyMax - mob.def.zenyMin + 1))) *
          this.config.rates.zenyDrop
      );

      // Roll server-side item drops
      const spawnedDrops: GroundDrop[] = [];
      for (const d of mob.def.drops) {
        if (Math.random() <= d.rate * this.config.rates.itemDrop) {
          const drop: GroundDrop = {
            uid: `drop_${Date.now()}_${this.dropSeq++}`,
            itemId: d.itemId,
            qty: 1,
            x: Number((mob.x + (Math.random() - 0.5) * 1.1).toFixed(2)),
            y: Number((mob.y + (Math.random() - 0.5) * 0.9).toFixed(2)),
            createdAt: Date.now(),
          };
          rt.drops.set(drop.uid, drop);
          spawnedDrops.push(drop);
        }
      }

      // Apply EXP & Quest progress
      const withZeny = { ...char, zeny: char.zeny + zenyDrop };
      const expRes = awardExperience(
        withZeny,
        baseGain,
        jobGain,
        this.itemsById,
        this.jobsById,
        this.config
      );
      let updatedChar = expRes.updated;
      const questRes = updateQuestProgressOnKill(updatedChar, mob.def.id, this.quests);
      updatedChar.quests = questRes.quests;

      const questLogs: string[] = [];
      for (const completedQ of questRes.newlyCompleted) {
        const qRewardExp = awardExperience(
          { ...updatedChar, zeny: updatedChar.zeny + completedQ.rewardZeny },
          completedQ.rewardBaseExp,
          completedQ.rewardJobExp,
          this.itemsById,
          this.jobsById,
          this.config
        );
        updatedChar = qRewardExp.updated;
        if (completedQ.rewardItemId) {
          updatedChar.inventory = addItemToInventory(
            updatedChar.inventory,
            completedQ.rewardItemId,
            completedQ.rewardItemQty || 1
          );
        }
        updatedChar.quests = {
          ...(updatedChar.quests || {}),
          [completedQ.id]: {
            questId: completedQ.id,
            progress: completedQ.targetCount,
            target: completedQ.targetCount,
            completed: true,
            claimed: true,
          },
        };
        questLogs.push(
          `Quest Complete [${completedQ.title}]! +${completedQ.rewardZeny}Z, +${completedQ.rewardBaseExp} Base EXP.`
        );
      }

      Object.assign(char, updatedChar);
      this.sink.persistCharacter(char);

      this.sink.broadcastToMap(char.mapId, {
        type: 'combat:hit',
        attackerCharId: char.id,
        attackerSocketId: socketId,
        mobUid: mob.uid,
        x: mob.x,
        y: mob.y,
        damage: res.damage,
        isCrit: res.isCrit,
        isDouble: res.isDouble,
        isMiss: false,
        elemMultiplier: res.elemMultiplier,
        skillName: skill?.name,
        mobHp: 0,
        mobMaxHp: mob.maxHp,
        alive: false,
        expGained: baseGain,
        jobExpGained: jobGain,
        zenyGained: zenyDrop,
        leveledUp: expRes.leveledUpBase || expRes.leveledUpJob,
      });

      for (const drop of spawnedDrops) {
        this.sink.broadcastToMap(char.mapId, { type: 'drop:spawned', drop });
      }

      const msgParts = [
        expRes.leveledUpBase || expRes.leveledUpJob
          ? `Level Up! Base Lv.${char.baseLevel} · Job Lv.${char.jobLevel} (HP/SP restored)`
          : `Defeated ${mob.def.name}: +${baseGain} Base EXP, +${jobGain} Job EXP, +${zenyDrop} Z.`,
        ...questLogs,
      ];
      this.syncCharToOwner(socketId, char, msgParts.join(' '));
    } else {
      this.sink.broadcastToMap(char.mapId, {
        type: 'combat:hit',
        attackerCharId: char.id,
        attackerSocketId: socketId,
        mobUid: mob.uid,
        x: mob.x,
        y: mob.y,
        damage: res.damage,
        isCrit: res.isCrit,
        isDouble: res.isDouble,
        isMiss: false,
        elemMultiplier: res.elemMultiplier,
        skillName: skill?.name,
        mobHp: mob.hp,
        mobMaxHp: mob.maxHp,
        alive: true,
      });
    }
  }

  handleBasicAttack(socketId: string, mobUid: string) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { runtime, char } = active;
    if (char.hp <= 0) return;

    const rt = this.mapRuntimes.get(char.mapId);
    const mob = rt?.monsters.get(mobUid);
    if (!rt || !mob || !mob.alive) return;

    const now = Date.now();
    const derived = this.getCharDerived(char);
    const nextAllowed = this.nextAttackAtByChar.get(char.id) || 0;
    if (now < nextAllowed) return;

    const maxRange = char.job === 'Archer' ? 7.2 : char.job === 'Mage' ? 6.5 : 3.2;
    if (Math.hypot(mob.x - char.x, mob.y - char.y) > maxRange) return;

    this.nextAttackAtByChar.set(char.id, now + derived.attackDelayMs);
    runtime.facingLeft = mob.x < char.x;
    runtime.lastActionAt = now;

    this.sink.broadcastToMap(
      char.mapId,
      { type: 'player:action', socketId, facingLeft: runtime.facingLeft, ts: now },
      socketId
    );
    this.applyAttackResolution(socketId, char, mob);
  }

  handleSkill(socketId: string, skillId: string, targetMobUid?: string | null) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { runtime, char } = active;
    if (char.hp <= 0) return;

    const skill = this.skillsById.get(skillId);
    if (!skill) return;

    const jobDef = this.jobsById.get(char.job);
    const permitted =
      skill.id === 'NV_FIRSTAID' ||
      Boolean(jobDef?.skills.includes(skill.id)) ||
      Boolean(char.learnedSkills[skill.id]);
    if (!permitted) return;

    const now = Date.now();
    let cdMap = this.skillCooldownsByChar.get(char.id);
    if (!cdMap) {
      cdMap = new Map();
      this.skillCooldownsByChar.set(char.id, cdMap);
    }
    if (now < (cdMap.get(skill.id) || 0)) {
      this.sink.sendToSocket(socketId, {
        type: 'server:notice',
        level: 'info',
        text: `${skill.name} is cooling down.`,
      });
      return;
    }

    if (char.sp < skill.spCost) {
      this.sink.sendToSocket(socketId, {
        type: 'combat:popup',
        x: char.x,
        y: char.y - 1.2,
        text: 'LOW SP',
        color: '#60a5fa',
      });
      return;
    }
    if (skill.zenyCost && char.zeny < skill.zenyCost) {
      this.sink.sendToSocket(socketId, {
        type: 'combat:popup',
        x: char.x,
        y: char.y - 1.2,
        text: `NEED ${skill.zenyCost}Z`,
        color: '#fbbf24',
      });
      return;
    }

    const castMs = calculateSkillCastTimeMs(skill, char.stats, this.config);
    if (castMs > 0) {
      const existing = this.pendingCastByChar.get(char.id);
      if (existing) clearTimeout(existing);
      this.sink.broadcastToMap(char.mapId, {
        type: 'combat:casting',
        charId: char.id,
        skillName: skill.name,
        castMs,
        x: char.x,
        y: char.y,
      });
      const timer = setTimeout(() => {
        this.pendingCastByChar.delete(char.id);
        this.executeValidatedSkill(socketId, char.id, skill, targetMobUid);
      }, castMs);
      this.pendingCastByChar.set(char.id, timer);
      return;
    }

    this.executeValidatedSkill(socketId, char.id, skill, targetMobUid);
  }

  private executeValidatedSkill(
    socketId: string,
    charId: string,
    skill: SkillDef,
    targetMobUid?: string | null
  ) {
    const char = this.activeChars.get(charId);
    const runtime = this.playersBySocket.get(socketId);
    const rt = char ? this.mapRuntimes.get(char.mapId) : null;
    if (!char || !runtime || !rt || char.hp <= 0) return;

    if (char.sp < skill.spCost || (skill.zenyCost && char.zeny < skill.zenyCost)) return;

    const now = Date.now();
    let cdMap = this.skillCooldownsByChar.get(char.id);
    if (!cdMap) {
      cdMap = new Map();
      this.skillCooldownsByChar.set(char.id, cdMap);
    }

    // Buff
    if (skill.type === 'buff') {
      char.sp -= skill.spCost;
      cdMap.set(skill.id, now + skill.cooldownMs);
      const durationMs = skill.buffStats?.durationMs || 22000;
      const buff: ActiveBuffSnapshot = {
        id: skill.id,
        name: skill.name,
        expiresAt: now + durationMs,
        str: skill.buffStats?.str,
        agi: skill.buffStats?.agi,
        vit: skill.buffStats?.vit,
        int: skill.buffStats?.int,
        dex: skill.buffStats?.dex,
        luk: skill.buffStats?.luk,
        atk: skill.buffStats?.atk,
        def: skill.buffStats?.def,
        mdef: skill.buffStats?.mdef,
        flee: skill.buffStats?.flee,
        crit: skill.buffStats?.crit,
      };
      const prev = this.getLiveBuffs(char.id).filter((b) => b.id !== skill.id);
      this.buffsByChar.set(char.id, [...prev, buff]);
      this.sink.broadcastToMap(char.mapId, {
        type: 'combat:popup',
        x: char.x,
        y: char.y - 1.3,
        text: skill.name.toUpperCase(),
        color: '#fbbf24',
      });
      this.syncCharToOwner(socketId, char, `Buff active: ${skill.name}.`);
      return;
    }

    // Heal / Holy vs Undead
    if (skill.type === 'heal') {
      const targetMob = targetMobUid ? rt.monsters.get(targetMobUid) : undefined;
      if (
        skill.id === 'AL_HEAL' &&
        targetMob &&
        targetMob.alive &&
        targetMob.def.element === 'Undead' &&
        Math.hypot(targetMob.x - char.x, targetMob.y - char.y) <= (skill.range || 6.8) + 1.0
      ) {
        char.sp -= skill.spCost;
        cdMap.set(skill.id, now + skill.cooldownMs);
        const holySkill: SkillDef = { ...skill, type: 'magic', multiplier: 2.6, element: 'Holy' };
        this.applyAttackResolution(socketId, char, targetMob, holySkill);
        this.syncCharToOwner(socketId, char);
        return;
      }

      char.sp -= skill.spCost;
      cdMap.set(skill.id, now + skill.cooldownMs);
      const derived = this.getCharDerived(char);
      const healAmt = (skill.power || 32) + char.baseLevel * 4 + (char.stats.int + derived.bonuses.int) * 3;
      char.hp = Math.min(derived.maxHp, char.hp + healAmt);
      this.sink.broadcastToMap(char.mapId, {
        type: 'combat:popup',
        x: char.x,
        y: char.y - 1.2,
        text: `+${healAmt} HP`,
        color: '#34d399',
      });
      this.syncCharToOwner(socketId, char, `Cast ${skill.name}, restored ${healAmt} HP.`);
      return;
    }

    // AoE
    if (skill.type === 'aoe') {
      const nearby = Array.from(rt.monsters.values()).filter(
        (m) => m.alive && Math.hypot(m.x - char.x, m.y - char.y) <= skill.range + 1.0
      );
      if (nearby.length === 0) {
        this.sink.sendToSocket(socketId, {
          type: 'server:notice',
          level: 'info',
          text: `No monsters within ${skill.name} range.`,
        });
        return;
      }
      char.sp -= skill.spCost;
      cdMap.set(skill.id, now + skill.cooldownMs);
      for (const m of nearby) {
        this.applyAttackResolution(socketId, char, m, skill);
      }
      this.syncCharToOwner(socketId, char);
      return;
    }

    // Targeted skill (melee / magic / steal)
    let mob = targetMobUid ? rt.monsters.get(targetMobUid) : undefined;
    if (!mob || !mob.alive) {
      let bestDist = skill.range + 1.0;
      for (const cand of rt.monsters.values()) {
        if (!cand.alive) continue;
        const d = Math.hypot(cand.x - char.x, cand.y - char.y);
        if (d <= bestDist) {
          bestDist = d;
          mob = cand;
        }
      }
    }
    if (!mob || !mob.alive || Math.hypot(mob.x - char.x, mob.y - char.y) > skill.range + 1.2) {
      this.sink.sendToSocket(socketId, {
        type: 'server:notice',
        level: 'info',
        text: `Move closer to target a monster for ${skill.name}.`,
      });
      return;
    }

    char.sp -= skill.spCost;
    if (skill.zenyCost) char.zeny -= skill.zenyCost;
    cdMap.set(skill.id, now + skill.cooldownMs);
    runtime.facingLeft = mob.x < char.x;
    runtime.lastActionAt = now;

    if (skill.type === 'steal') {
      const stealChance = Math.min(0.85, 0.4 + char.stats.dex * 0.015);
      if (mob.def.drops.length > 0 && Math.random() <= stealChance) {
        const picked = mob.def.drops[Math.floor(Math.random() * mob.def.drops.length)];
        const stolen = this.itemsById.get(picked.itemId);
        char.inventory = addItemToInventory(char.inventory, picked.itemId, 1);
        this.sink.persistCharacter(char);
        this.sink.broadcastToMap(char.mapId, {
          type: 'combat:popup',
          x: mob.x,
          y: mob.y - 1.2,
          text: `STOLE ${stolen?.name || 'Item'}!`,
          color: '#fde047',
        });
        this.syncCharToOwner(socketId, char, `Stole ${stolen?.name || 'Item'} from ${mob.def.name}!`);
      } else {
        this.sink.broadcastToMap(char.mapId, {
          type: 'combat:popup',
          x: mob.x,
          y: mob.y - 1.2,
          text: 'STEAL FAIL',
          color: '#94a3b8',
        });
        this.syncCharToOwner(socketId, char, `Steal attempt on ${mob.def.name} failed.`);
      }
      return;
    }

    this.applyAttackResolution(socketId, char, mob, skill);
    this.syncCharToOwner(socketId, char);
  }

  handlePickupDrop(socketId: string, dropUid: string) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { char } = active;
    if (char.hp <= 0) return;

    const rt = this.mapRuntimes.get(char.mapId);
    const drop = rt?.drops.get(dropUid);
    if (!rt || !drop) return;

    if (Math.hypot(drop.x - char.x, drop.y - char.y) > 4.0) return;

    const item = this.itemsById.get(drop.itemId);
    const derived = this.getCharDerived(char);
    const addWeight = (item?.weight ?? 5) * drop.qty;
    if (derived.weight + addWeight > derived.maxWeight) {
      this.sink.sendToSocket(socketId, {
        type: 'server:notice',
        level: 'error',
        text: 'Overweight! Store items with Kafra before picking up more.',
      });
      return;
    }

    rt.drops.delete(dropUid);
    char.inventory = addItemToInventory(char.inventory, drop.itemId, drop.qty);
    this.sink.persistCharacter(char);
    this.sink.broadcastToMap(char.mapId, { type: 'drop:removed', dropUid });
    this.syncCharToOwner(socketId, char, `Picked up ${item?.name || 'Item'} ×${drop.qty}.`);
  }

  handleInventoryAction(
    socketId: string,
    action: 'use' | 'equip' | 'unequip' | 'discard',
    payload: { itemId?: number; slotKey?: keyof EquipmentLoadout }
  ) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { char } = active;

    if (action === 'use' && payload.itemId) {
      const item = this.itemsById.get(payload.itemId);
      if (!item || item.type !== 'consumable' || char.hp <= 0) return;
      const slot = char.inventory.find((s) => s.itemId === payload.itemId);
      if (!slot || slot.qty < 1) return;
      const derived = this.getCharDerived(char);
      char.hp = Math.min(derived.maxHp, char.hp + (item.healHp || 30));
      char.sp = Math.min(derived.maxSp, char.sp + (item.healSp || 0));
      char.inventory = removeItemFromInventory(char.inventory, payload.itemId, 1);
      this.sink.persistCharacter(char);
      this.syncCharToOwner(
        socketId,
        char,
        `Used ${item.name} (+${item.healHp || 30} HP${item.healSp ? `, +${item.healSp} SP` : ''}).`
      );
    } else if (action === 'equip' && payload.itemId) {
      const item = this.itemsById.get(payload.itemId);
      if (!item || !item.slot) return;
      if (item.jobs && !item.jobs.includes(char.job)) return;
      const invSlot = char.inventory.find((s) => s.itemId === payload.itemId);
      if (!invSlot || invSlot.qty < 1) return;

      const slotKey = item.slot;
      let nextInv = removeItemFromInventory(char.inventory, payload.itemId, 1);
      const prevEq = char.equipment[slotKey];
      if (prevEq) {
        nextInv = addItemToInventory(nextInv, prevEq, 1);
      }
      char.inventory = nextInv;
      char.equipment = { ...char.equipment, [slotKey]: payload.itemId };
      char.equipmentRefine = {
        weapon: 0,
        armor: 0,
        headgear: 0,
        accessory: 0,
        ...(char.equipmentRefine || {}),
        [slotKey]: 0,
      };
      char.equipmentCards = {
        weapon: [],
        armor: [],
        headgear: [],
        accessory: [],
        ...(char.equipmentCards || {}),
        [slotKey]: [],
      };
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char, `Equipped ${item.name}.`);
    } else if (action === 'unequip' && payload.slotKey) {
      const slotKey = payload.slotKey;
      const eqId = char.equipment[slotKey];
      if (!eqId) return;
      char.inventory = addItemToInventory(char.inventory, eqId, 1);
      char.equipment = { ...char.equipment, [slotKey]: null };
      if (char.equipmentRefine) char.equipmentRefine[slotKey] = 0;
      if (char.equipmentCards) char.equipmentCards[slotKey] = [];
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char);
    } else if (action === 'discard' && payload.itemId) {
      const exists = char.inventory.some((s) => s.itemId === payload.itemId && s.qty > 0);
      if (!exists) return;
      char.inventory = removeItemFromInventory(char.inventory, payload.itemId, 1);
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char);
    }
  }

  handleAllocateStat(socketId: string, statKey: keyof CharacterStats) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { char } = active;
    if (!(statKey in char.stats)) return;
    const cost = getStatUpgradeCost(char.stats[statKey]);
    if (char.statPoints < cost) return;
    char.statPoints -= cost;
    char.stats[statKey] += 1;
    this.sink.persistCharacter(char);
    this.syncCharToOwner(socketId, char);
  }

  handleRespawn(socketId: string) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { runtime, char } = active;
    if (char.hp > 0) return;

    const prevMap = char.mapId;
    const derived = this.getCharDerived(char);
    char.mapId = char.saveMapId;
    char.x = char.saveX;
    char.y = char.saveY;
    char.hp = derived.maxHp;
    char.sp = Math.max(10, Math.floor(derived.maxSp * 0.7));
    this.sink.persistCharacter(char);

    if (prevMap !== char.mapId) {
      this.sink.broadcastToMap(
        prevMap,
        { type: 'player:left', socketId, charId: char.id },
        socketId
      );
      runtime.mapId = char.mapId;
      const newRt = this.mapRuntimes.get(char.mapId);
      this.sink.sendToSocket(socketId, {
        type: 'map:warped',
        mapId: char.mapId,
        character: char,
        players: this.getRoomPlayers(char.mapId, socketId),
        mobs: newRt ? this.serializeMobs(newRt) : [],
        drops: newRt ? Array.from(newRt.drops.values()) : [],
        eventMessage: 'Returned to Kafra Save Point.',
      });
      this.sink.broadcastToMap(
        char.mapId,
        {
          type: 'player:joined',
          player: this.toRemotePlayer(socketId, char, runtime.facingLeft),
        },
        socketId
      );
    } else {
      this.syncCharToOwner(socketId, char, 'Returned to Kafra Save Point.');
    }
  }

  private hasNpcNearby(char: CharacterData, role: MapDef['npcs'][number]['role']): boolean {
    const mapDef = this.mapsById.get(char.mapId);
    if (!mapDef) return false;
    return mapDef.npcs.some(
      (n) => n.role === role && Math.hypot(n.x - char.x, n.y - char.y) <= 5.5
    );
  }

  handleNpcAction(
    socketId: string,
    action: string,
    payload: {
      itemId?: number;
      slotKey?: keyof EquipmentLoadout;
      cardItemId?: number;
      targetJob?: Exclude<JobClass, 'Novice'>;
    }
  ) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { runtime, char } = active;

    if (action === 'kafra_heal') {
      if (!this.hasNpcNearby(char, 'kafra')) return;
      const derived = this.getCharDerived(char);
      char.hp = derived.maxHp;
      char.sp = derived.maxSp;
      char.saveMapId = char.mapId;
      char.saveX = Math.round(char.x);
      char.saveY = Math.round(char.y);
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char, 'Kafra Service restored HP/SP and updated your Save Point.');
      this.sink.sendToSocket(socketId, {
        type: 'npc:notice',
        noticeType: 'success',
        text: 'HP/SP restored and Kafra Save Point updated!',
      });
    } else if (action === 'storage_deposit' && payload.itemId) {
      if (!this.hasNpcNearby(char, 'kafra')) return;
      const has = char.inventory.some((s) => s.itemId === payload.itemId && s.qty > 0);
      if (!has) return;
      char.inventory = removeItemFromInventory(char.inventory, payload.itemId, 1);
      const nextStorage = addItemToInventory(this.sink.getStorage(runtime.accountId), payload.itemId, 1);
      this.sink.saveStorage(runtime.accountId, nextStorage);
      this.sink.persistCharacter(char);
      this.sink.sendToSocket(socketId, { type: 'storage:sync', items: nextStorage });
      this.syncCharToOwner(socketId, char);
      const item = this.itemsById.get(payload.itemId);
      this.sink.sendToSocket(socketId, {
        type: 'npc:notice',
        noticeType: 'success',
        text: `Stored 1× ${item?.name || 'Item'} into Kafra Vault.`,
      });
    } else if (action === 'storage_withdraw' && payload.itemId) {
      if (!this.hasNpcNearby(char, 'kafra')) return;
      const curStorage = this.sink.getStorage(runtime.accountId);
      const has = curStorage.some((s) => s.itemId === payload.itemId && s.qty > 0);
      if (!has) return;
      const nextStorage = removeItemFromInventory(curStorage, payload.itemId, 1);
      char.inventory = addItemToInventory(char.inventory, payload.itemId, 1);
      this.sink.saveStorage(runtime.accountId, nextStorage);
      this.sink.persistCharacter(char);
      this.sink.sendToSocket(socketId, { type: 'storage:sync', items: nextStorage });
      this.syncCharToOwner(socketId, char);
      const item = this.itemsById.get(payload.itemId);
      this.sink.sendToSocket(socketId, {
        type: 'npc:notice',
        noticeType: 'success',
        text: `Withdrew 1× ${item?.name || 'Item'} from Kafra Vault.`,
      });
    } else if (action === 'buy' && payload.itemId) {
      if (!this.hasNpcNearby(char, 'shop')) return;
      const item = this.itemsById.get(payload.itemId);
      if (!item || char.zeny < item.priceBuy) return;
      const derived = this.getCharDerived(char);
      if (derived.weight + (item.weight ?? 5) > derived.maxWeight) {
        this.sink.sendToSocket(socketId, {
          type: 'npc:notice',
          noticeType: 'error',
          text: 'Too heavy to carry more items!',
        });
        return;
      }
      char.zeny -= item.priceBuy;
      char.inventory = addItemToInventory(char.inventory, item.id, 1);
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char, `Bought ${item.name} for ${item.priceBuy} Z.`);
    } else if (action === 'sell' && payload.itemId) {
      if (!this.hasNpcNearby(char, 'shop')) return;
      const item = this.itemsById.get(payload.itemId);
      const slot = char.inventory.find((s) => s.itemId === payload.itemId);
      if (!item || !slot || slot.qty < 1) return;
      char.zeny += item.priceSell;
      char.inventory = removeItemFromInventory(char.inventory, item.id, 1);
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char, `Sold ${item.name} for ${item.priceSell} Z.`);
    } else if (action === 'refine' && payload.slotKey) {
      if (!this.hasNpcNearby(char, 'blacksmith')) return;
      const res = attemptRefineEquipment(
        char,
        payload.slotKey,
        this.itemsById,
        this.jobsById,
        this.config
      );
      if (res.outcome === 'error') {
        this.sink.sendToSocket(socketId, {
          type: 'npc:notice',
          noticeType: 'error',
          text: res.message,
        });
        return;
      }
      Object.assign(char, res.updated);
      this.sink.persistCharacter(char);
      this.sink.sendToSocket(socketId, {
        type: 'npc:notice',
        noticeType: res.outcome === 'success' ? 'success' : 'error',
        text: res.message,
      });
      this.syncCharToOwner(socketId, char, res.message);
    } else if (action === 'compound' && payload.slotKey && payload.cardItemId) {
      if (!this.hasNpcNearby(char, 'blacksmith')) return;
      const res = compoundCardIntoSlot(
        char,
        payload.slotKey,
        payload.cardItemId,
        this.itemsById,
        this.jobsById,
        this.config
      );
      if (!res.ok) {
        this.sink.sendToSocket(socketId, {
          type: 'npc:notice',
          noticeType: 'error',
          text: res.message,
        });
        return;
      }
      Object.assign(char, res.updated);
      this.sink.persistCharacter(char);
      this.sink.sendToSocket(socketId, {
        type: 'npc:notice',
        noticeType: 'success',
        text: res.message,
      });
      this.syncCharToOwner(socketId, char, res.message);
    } else if (action === 'job_change' && payload.targetJob) {
      if (!this.hasNpcNearby(char, 'job_changer')) return;
      if (char.job !== 'Novice' || char.jobLevel < 10) {
        this.sink.sendToSocket(socketId, {
          type: 'npc:notice',
          noticeType: 'error',
          text: 'Requires Novice Job Lv.10.',
        });
        return;
      }
      const validJobs: Array<Exclude<JobClass, 'Novice'>> = [
        'Swordsman',
        'Mage',
        'Acolyte',
        'Archer',
        'Thief',
        'Merchant',
      ];
      if (!validJobs.includes(payload.targetJob)) return;
      const promoted = promoteCharacterJob(
        char,
        payload.targetJob,
        this.itemsById,
        this.jobsById,
        this.config
      );
      Object.assign(char, promoted);
      this.sink.persistCharacter(char);
      this.syncCharToOwner(socketId, char, `Congratulations! Promoted to ${payload.targetJob}!`);
      this.sink.broadcastToMap(
        char.mapId,
        {
          type: 'player:joined',
          player: this.toRemotePlayer(socketId, char, runtime.facingLeft),
        },
        socketId
      );
    }
  }

  handlePartyAction(socketId: string, action: 'create' | 'join' | 'leave', partyNameOrId?: string) {
    const active = this.getActivePlayer(socketId);
    if (!active) return;
    const { char } = active;

    if (action === 'create') {
      const cleanName = (partyNameOrId || `${char.name}'s Party`).trim().slice(0, 24);
      if (!cleanName) return;
      if (char.partyId) {
        this.leavePartyInternal(char);
      }
      const partyId = `pty_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const party: PartyState = {
        id: partyId,
        name: cleanName,
        leaderCharId: char.id,
        members: [
          {
            charId: char.id,
            name: char.name,
            job: char.job,
            baseLevel: char.baseLevel,
            mapId: char.mapId,
            hp: char.hp,
            maxHp: char.maxHp,
            online: true,
          },
        ],
      };
      this.parties.set(partyId, party);
      char.partyId = partyId;
      this.sink.persistCharacter(char);
      this.broadcastParty(party);
      this.syncCharToOwner(socketId, char, `Created party "${cleanName}".`);
    } else if (action === 'join' && partyNameOrId) {
      const targetParty = Array.from(this.parties.values()).find(
        (p) => p.id === partyNameOrId || p.name.toLowerCase() === partyNameOrId.toLowerCase()
      );
      if (!targetParty || targetParty.members.length >= 12) return;
      if (char.partyId) this.leavePartyInternal(char);
      char.partyId = targetParty.id;
      if (!targetParty.members.some((m) => m.charId === char.id)) {
        targetParty.members.push({
          charId: char.id,
          name: char.name,
          job: char.job,
          baseLevel: char.baseLevel,
          mapId: char.mapId,
          hp: char.hp,
          maxHp: char.maxHp,
          online: true,
        });
      }
      this.sink.persistCharacter(char);
      this.broadcastParty(targetParty);
      this.syncCharToOwner(socketId, char, `Joined party "${targetParty.name}".`);
    } else if (action === 'leave' && char.partyId) {
      const oldId = char.partyId;
      this.leavePartyInternal(char);
      this.sink.persistCharacter(char);
      this.sink.sendToSocket(socketId, { type: 'party:state', party: null });
      this.syncCharToOwner(socketId, char, 'Left party.');
      const remaining = this.parties.get(oldId);
      if (remaining) this.broadcastParty(remaining);
    }
  }

  private leavePartyInternal(char: CharacterData) {
    if (!char.partyId) return;
    const p = this.parties.get(char.partyId);
    char.partyId = null;
    if (!p) return;
    p.members = p.members.filter((m) => m.charId !== char.id);
    if (p.members.length === 0) {
      this.parties.delete(p.id);
    } else if (p.leaderCharId === char.id) {
      p.leaderCharId = p.members[0].charId;
    }
  }

  private broadcastParty(party: PartyState) {
    for (const m of party.members) {
      const sid = this.socketByCharId.get(m.charId);
      const activeChar = this.activeChars.get(m.charId);
      if (activeChar) {
        m.job = activeChar.job;
        m.baseLevel = activeChar.baseLevel;
        m.mapId = activeChar.mapId;
        m.hp = activeChar.hp;
        m.maxHp = activeChar.maxHp;
        m.online = Boolean(sid);
      } else {
        m.online = false;
      }
    }
    for (const m of party.members) {
      const sid = this.socketByCharId.get(m.charId);
      if (sid) {
        this.sink.sendToSocket(sid, { type: 'party:state', party });
      }
    }
  }

  private getPartyExpMultiplier(char: CharacterData): number {
    if (!char.partyId) return 1.0;
    const p = this.parties.get(char.partyId);
    if (!p) return 1.0;
    let sameMapCount = 0;
    for (const m of p.members) {
      const c = this.activeChars.get(m.charId);
      if (c && c.mapId === char.mapId) sameMapCount += 1;
    }
    return 1 + Math.max(0, sameMapCount - 1) * 0.1;
  }

  // Server-authoritative 140ms simulation tick across active maps
  stepWorldTick() {
    const now = Date.now();
    const dt = this.config.mobTickMs / 1000;

    for (const [mapId, rt] of this.mapRuntimes.entries()) {
      const activePlayersOnMap: Array<{ socketId: string; char: CharacterData }> = [];
      for (const [sid, p] of this.playersBySocket.entries()) {
        if (p.mapId === mapId) {
          const c = this.activeChars.get(p.charId);
          if (c) activePlayersOnMap.push({ socketId: sid, char: c });
        }
      }
      if (activePlayersOnMap.length === 0) continue;

      // Expire ground drops
      for (const [dropUid, drop] of rt.drops.entries()) {
        if (now - drop.createdAt > this.config.dropExpireMs) {
          rt.drops.delete(dropUid);
          this.sink.broadcastToMap(mapId, { type: 'drop:removed', dropUid });
        }
      }

      // Passive HP/SP regen
      for (const { socketId, char } of activePlayersOnMap) {
        if (char.hp > 0 && (char.hp < char.maxHp || char.sp < char.maxSp) && Math.random() < 0.08) {
          char.hp = Math.min(char.maxHp, char.hp + Math.max(1, Math.floor(char.maxHp * 0.02)));
          char.sp = Math.min(char.maxSp, char.sp + Math.max(1, Math.floor(char.maxSp * 0.03)));
          this.syncCharToOwner(socketId, char);
        }
      }

      // Update Monsters AI & attacks
      for (const mob of rt.monsters.values()) {
        if (!mob.alive) {
          if (now >= mob.respawnAt) {
            mob.alive = true;
            mob.hp = mob.maxHp;
            mob.x = mob.homeX;
            mob.y = mob.homeY;
            mob.aggro = false;
            mob.targetCharId = null;
            mob.state = 'idle';
          }
          continue;
        }

        let targetEntry = mob.targetCharId
          ? activePlayersOnMap.find((e) => e.char.id === mob.targetCharId && e.char.hp > 0)
          : undefined;

        if (!targetEntry && mob.def.aggressive) {
          let bestDist = 4.8;
          for (const candidate of activePlayersOnMap) {
            if (candidate.char.hp <= 0) continue;
            const d = Math.hypot(candidate.char.x - mob.x, candidate.char.y - mob.y);
            if (d <= bestDist) {
              bestDist = d;
              targetEntry = candidate;
            }
          }
          if (targetEntry) {
            mob.aggro = true;
            mob.targetCharId = targetEntry.char.id;
          }
        }

        if (!targetEntry) {
          mob.aggro = false;
          mob.targetCharId = null;
        }

        if (mob.aggro && targetEntry) {
          const dist = Math.hypot(targetEntry.char.x - mob.x, targetEntry.char.y - mob.y);
          if (dist > 14) {
            mob.aggro = false;
            mob.targetCharId = null;
          } else if (dist > 1.75) {
            const step = mob.def.speed * 1.1 * dt;
            const nx = mob.x + ((targetEntry.char.x - mob.x) / dist) * step;
            const ny = mob.y + ((targetEntry.char.y - mob.y) / dist) * step;
            mob.facingLeft = targetEntry.char.x < mob.x;
            if (this.isWalkable(mapId, nx, mob.y)) mob.x = nx;
            if (this.isWalkable(mapId, mob.x, ny)) mob.y = ny;
            mob.state = 'walk';
          } else if (now >= mob.nextAttackAt) {
            mob.nextAttackAt = now + 1350;
            mob.state = 'attack';
            const derived = this.getCharDerived(targetEntry.char);
            const hit = calculateMonsterAttack(mob.def, derived, this.config);
            if (hit.isDodged) {
              this.sink.broadcastToMap(mapId, {
                type: 'combat:popup',
                x: targetEntry.char.x,
                y: targetEntry.char.y - 1.2,
                text: hit.isPerfectDodge ? 'LUCKY!' : 'DODGE',
                color: '#a5f3fc',
              });
            } else {
              targetEntry.char.hp = Math.max(0, targetEntry.char.hp - hit.damage);
              this.sink.broadcastToMap(mapId, {
                type: 'combat:popup',
                x: targetEntry.char.x,
                y: targetEntry.char.y - 1.2,
                text: `-${hit.damage}`,
                color: '#f87171',
              });
              let eventMsg: string | undefined;
              if (targetEntry.char.hp === 0) {
                const penalty = applyDeathPenalty(targetEntry.char, this.config);
                Object.assign(targetEntry.char, penalty.updated);
                this.sink.persistCharacter(targetEntry.char);
                eventMsg =
                  penalty.lostBaseExp > 0
                    ? `You have fallen in battle (-${penalty.lostBaseExp} Base EXP). Return to your Kafra save point.`
                    : 'You have fallen in battle! Return to your Kafra save point.';
              }
              this.syncCharToOwner(targetEntry.socketId, targetEntry.char, eventMsg);
            }
          }
        } else {
          if (now >= mob.nextMoveAt) {
            mob.nextMoveAt = now + 2200 + Math.random() * 2800;
            const angle = Math.random() * Math.PI * 2;
            const dist = 1.5 + Math.random() * 2.5;
            const tx = mob.homeX + Math.cos(angle) * dist;
            const ty = mob.homeY + Math.sin(angle) * dist;
            if (this.isWalkable(mapId, tx, ty)) {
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
            if (this.isWalkable(mapId, nx, mob.y)) mob.x = nx;
            if (this.isWalkable(mapId, mob.x, ny)) mob.y = ny;
            mob.state = 'walk';
          } else {
            mob.state = 'idle';
          }
        }
      }

      this.sink.broadcastToMap(mapId, {
        type: 'mob:sync',
        mapId,
        mobs: this.serializeMobs(rt),
      });
    }
  }
}

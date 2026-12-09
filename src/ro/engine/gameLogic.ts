import { getServerConfig } from '../serverConfig.ts';
import type {
  CharacterData,
  CharacterStats,
  EquipmentLoadout,
  ItemDef,
  JobClass,
  JobDef,
  MonsterDef,
  MonsterSize,
  QuestDef,
  QuestProgressState,
  RoElement,
  ServerConfigSnapshot,
  ServerMode,
  SkillDef,
  WeaponType,
} from '../types.ts';

export interface ActiveBuff {
  id: string;
  name: string;
  expiresAt: number;
  str?: number;
  agi?: number;
  vit?: number;
  int?: number;
  dex?: number;
  luk?: number;
  atk?: number;
  def?: number;
  mdef?: number;
  flee?: number;
  crit?: number;
  aspdBonus?: number;
}

export interface DerivedCharacterStats {
  maxHp: number;
  maxSp: number;
  atk: number;
  statusAtk: number;
  weaponAtk: number;
  matk: number;
  def: number;
  softDef: number;
  mdef: number;
  softMdef: number;
  hit: number;
  flee: number;
  perfectDodge: number;
  crit: number;
  aspd: number;
  attackDelayMs: number;
  speed: number;
  weight: number;
  maxWeight: number;
  weaponType: WeaponType;
  weaponElement: RoElement;
  bonuses: CharacterStats;
}

// Authentic rAthena Size Fix modifier table (WeaponType -> Small / Medium / Large)
const SIZE_FIX_TABLE: Record<WeaponType, Record<MonsterSize, number>> = {
  Fist: { Small: 1.0, Medium: 1.0, Large: 1.0 },
  Dagger: { Small: 1.0, Medium: 0.75, Large: 0.5 },
  '1hSword': { Small: 0.75, Medium: 1.0, Large: 0.75 },
  Staff: { Small: 1.0, Medium: 1.0, Large: 1.0 },
  Bow: { Small: 1.0, Medium: 1.0, Large: 0.75 },
  Axe: { Small: 0.5, Medium: 0.75, Large: 1.0 },
  Spear: { Small: 0.75, Medium: 0.75, Large: 1.0 },
  Mace: { Small: 0.75, Medium: 1.0, Large: 1.0 },
  Katar: { Small: 0.75, Medium: 1.0, Large: 0.75 },
};

export function getSizeFixMultiplier(
  weaponType: WeaponType,
  monsterSize: MonsterSize = 'Medium'
): number {
  return SIZE_FIX_TABLE[weaponType]?.[monsterSize] ?? 1.0;
}

// Base rAthena Defending Element Lv.1 Table (Defending -> Attacking -> Lv1 ratio)
const ELEMENT_TABLE_LV1: Record<RoElement, Record<RoElement, number>> = {
  Neutral: { Neutral: 1.0, Water: 1.0, Earth: 1.0, Fire: 1.0, Wind: 1.0, Poison: 1.0, Holy: 1.0, Shadow: 1.0, Undead: 1.0 },
  Water: { Neutral: 1.0, Water: 0.25, Earth: 1.0, Fire: 0.5, Wind: 1.75, Poison: 1.0, Holy: 1.0, Shadow: 1.0, Undead: 1.0 },
  Earth: { Neutral: 1.0, Water: 1.0, Earth: 0.25, Fire: 1.5, Wind: 0.5, Poison: 1.25, Holy: 1.0, Shadow: 1.0, Undead: 1.0 },
  Fire: { Neutral: 1.0, Water: 1.5, Earth: 0.5, Fire: 0.25, Wind: 1.0, Poison: 1.25, Holy: 1.0, Shadow: 1.0, Undead: 1.0 },
  Wind: { Neutral: 1.0, Water: 0.5, Earth: 1.5, Fire: 1.0, Wind: 0.25, Poison: 1.25, Holy: 1.0, Shadow: 1.0, Undead: 1.0 },
  Poison: { Neutral: 1.0, Water: 1.0, Earth: 1.0, Fire: 1.0, Wind: 1.0, Poison: 0.0, Holy: 1.0, Shadow: 0.5, Undead: 0.5 },
  Holy: { Neutral: 1.0, Water: 0.75, Earth: 0.75, Fire: 0.75, Wind: 0.75, Poison: 0.75, Holy: 0.0, Shadow: 1.25, Undead: 1.0 },
  Shadow: { Neutral: 1.0, Water: 1.0, Earth: 1.0, Fire: 1.0, Wind: 1.0, Poison: 0.5, Holy: 1.25, Shadow: 0.0, Undead: 0.0 },
  Undead: { Neutral: 1.0, Water: 1.0, Earth: 1.0, Fire: 1.25, Wind: 1.0, Poison: 0.25, Holy: 1.5, Shadow: 0.25, Undead: 0.0 },
};

// Scales Lv.1 elemental affinities across rAthena Element Levels 1..4
export function getElementMultiplier(
  atkElem: RoElement,
  defElem: RoElement,
  defLevel: 1 | 2 | 3 | 4 = 1
): number {
  const lv1 = ELEMENT_TABLE_LV1[defElem]?.[atkElem] ?? 1.0;
  if (defLevel <= 1 || lv1 === 1.0) return lv1;
  if (lv1 > 1.0) {
    return Math.min(2.0, Number((1.0 + (lv1 - 1.0) * (1 + (defLevel - 1) * 0.25)).toFixed(2)));
  }
  if (lv1 === 0.0) return 0.0;
  return Math.max(0.0, Number((lv1 - (defLevel - 1) * 0.1).toFixed(2)));
}

export function getBaseExpRequired(level: number): number {
  return Math.floor(45 * Math.pow(level, 1.55) + level * 15);
}

export function getJobExpRequired(level: number): number {
  return Math.floor(32 * Math.pow(level, 1.45) + level * 12);
}

export function getStatUpgradeCost(currentValue: number): number {
  return Math.max(1, Math.floor((currentValue - 1) / 10) + 1);
}

export function getSafeRefineLimit(item: ItemDef): number {
  if (item.slot !== 'weapon') return 4;
  switch (item.weaponLevel || 1) {
    case 1:
      return 7;
    case 2:
      return 6;
    case 3:
      return 5;
    case 4:
      return 4;
  }
}

export function getRefineOreId(item: ItemDef): number {
  if (item.slot !== 'weapon') return 985; // Elunium
  const lv = item.weaponLevel || 1;
  if (lv <= 2) return 1010; // Phracon
  return 984; // Oridecon
}

export function getRefineZenyCost(item: ItemDef, currentRefine: number): number {
  if (item.slot !== 'weapon') return 500 + currentRefine * 250;
  return (item.weaponLevel || 1) * 200 + currentRefine * 150;
}

export function computeInventoryWeight(
  char: CharacterData,
  itemsById: Map<number, ItemDef>
): number {
  let weight = 0;
  for (const slot of char.inventory) {
    const it = itemsById.get(slot.itemId);
    weight += (it?.weight ?? 5) * slot.qty;
  }
  const slotKeys: Array<keyof EquipmentLoadout> = ['weapon', 'armor', 'headgear', 'accessory'];
  for (const sk of slotKeys) {
    const eqId = char.equipment[sk];
    if (eqId) {
      const it = itemsById.get(eqId);
      weight += it?.weight ?? 30;
    }
  }
  return weight;
}

export function computeDerivedStats(
  char: CharacterData,
  itemsById: Map<number, ItemDef>,
  jobsById: Map<JobClass, JobDef>,
  activeBuffs: ActiveBuff[] = [],
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): DerivedCharacterStats {
  const cfg =
    typeof modeOrConfig === 'string' ? getServerConfig(modeOrConfig) : modeOrConfig;

  const jobDef = jobsById.get(char.job) || {
    id: char.job,
    hpPerLv: 15,
    spPerLv: 5,
    baseAtk: 8,
    speed: 4.5,
    maxJobLv: 50,
    skills: ['NV_FIRSTAID'],
  };

  let equipAtk = 0;
  let equipMatk = 0;
  let equipDef = 0;
  let equipMdef = 0;
  let equipHp = 0;
  let equipSp = 0;
  let equipCrit = 0;
  let equipFlee = 0;
  let weaponElement: RoElement = 'Neutral';
  let weaponType: WeaponType = 'Fist';

  const bonuses: CharacterStats = { str: 0, agi: 0, vit: 0, int: 0, dex: 0, luk: 0 };
  const refines = char.equipmentRefine || { weapon: 0, armor: 0, headgear: 0, accessory: 0 };
  const cardsMap = char.equipmentCards || { weapon: [], armor: [], headgear: [], accessory: [] };

  const slotKeys: Array<keyof EquipmentLoadout> = ['weapon', 'armor', 'headgear', 'accessory'];
  for (const slotKey of slotKeys) {
    const itemId = char.equipment[slotKey];
    if (!itemId) continue;
    const item = itemsById.get(itemId);
    if (!item) continue;

    const refineLv = refines[slotKey] || 0;
    if (slotKey === 'weapon') {
      const perRefineAtk =
        item.weaponLevel === 4 ? 7 : item.weaponLevel === 3 ? 5 : item.weaponLevel === 2 ? 3 : 2;
      equipAtk += refineLv * perRefineAtk;
      if (item.element) weaponElement = item.element;
      if (item.weaponType) weaponType = item.weaponType;
    } else {
      equipDef += refineLv;
    }

    const applyStats = (src: ItemDef) => {
      equipAtk += src.atk || 0;
      equipMatk += src.matk || 0;
      equipDef += src.def || 0;
      equipMdef += src.mdef || 0;
      equipHp += src.hpBonus || 0;
      equipSp += src.spBonus || 0;
      equipCrit += src.critBonus || 0;
      equipFlee += src.fleeBonus || 0;
      bonuses.str += src.strBonus || 0;
      bonuses.agi += src.agiBonus || 0;
      bonuses.vit += src.vitBonus || 0;
      bonuses.int += src.intBonus || 0;
      bonuses.dex += src.dexBonus || 0;
      bonuses.luk += src.lukBonus || 0;
    };

    applyStats(item);
    for (const cardId of cardsMap[slotKey] || []) {
      const card = itemsById.get(cardId);
      if (card) applyStats(card);
    }
  }

  let buffAtk = 0;
  let buffDef = 0;
  let buffMdef = 0;
  let buffFlee = 0;
  let buffCrit = 0;
  let buffAspd = 0;
  const now = Date.now();
  for (const b of activeBuffs) {
    if (b.expiresAt <= now) continue;
    bonuses.str += b.str || 0;
    bonuses.agi += b.agi || 0;
    bonuses.vit += b.vit || 0;
    bonuses.int += b.int || 0;
    bonuses.dex += b.dex || 0;
    bonuses.luk += b.luk || 0;
    buffAtk += b.atk || 0;
    buffDef += b.def || 0;
    buffMdef += b.mdef || 0;
    buffFlee += b.flee || 0;
    buffCrit += b.crit || 0;
    buffAspd += b.aspdBonus || 0;
  }

  const totalStr = char.stats.str + bonuses.str;
  const totalAgi = char.stats.agi + bonuses.agi;
  const totalVit = char.stats.vit + bonuses.vit;
  const totalInt = char.stats.int + bonuses.int;
  const totalDex = char.stats.dex + bonuses.dex;
  const totalLuk = char.stats.luk + bonuses.luk;

  const maxHp = 70 + char.baseLevel * jobDef.hpPerLv + totalVit * 10 + equipHp;
  const maxSp = 20 + char.baseLevel * jobDef.spPerLv + totalInt * 5 + equipSp;

  const isRanged = weaponType === 'Bow' || char.job === 'Archer';

  // Strictly separate Pre-Renewal vs Renewal StatusATK & MATK
  let statusAtk: number;
  let matk: number;
  if (cfg.mode === 'renewal') {
    statusAtk = isRanged
      ? Math.floor(char.baseLevel / 4 + totalDex + totalStr / 5 + totalLuk / 3)
      : Math.floor(char.baseLevel / 4 + totalStr + totalDex / 5 + totalLuk / 3);
    matk =
      Math.floor(char.baseLevel / 4 + totalInt * 1.5 + totalDex / 5 + totalLuk / 3) + equipMatk;
  } else {
    statusAtk = isRanged
      ? totalDex + Math.floor(totalDex / 10) ** 2 + Math.floor(totalStr / 5) + Math.floor(totalLuk / 5)
      : totalStr + Math.floor(totalStr / 10) ** 2 + Math.floor(totalDex / 5) + Math.floor(totalLuk / 5);
    matk = 10 + totalInt + Math.floor(totalInt / 5) ** 2 + equipMatk;
  }

  const atk = jobDef.baseAtk + statusAtk + equipAtk + buffAtk;
  const softDef = Math.floor(totalVit * 0.8) + (cfg.mode === 'renewal' ? Math.floor(char.baseLevel / 2) : 0);
  const def = equipDef + buffDef;
  const softMdef = totalInt + (cfg.mode === 'renewal' ? Math.floor(char.baseLevel / 4 + totalVit / 5) : 0);
  const mdef = equipMdef + buffMdef;

  const hit = 175 + char.baseLevel + totalDex + (cfg.mode === 'renewal' ? Math.floor(totalLuk / 3) : 0);
  const flee = 100 + char.baseLevel + totalAgi + equipFlee + buffFlee + (cfg.mode === 'renewal' ? Math.floor(totalLuk / 5) : 0);
  const perfectDodge = 1 + Math.floor(totalLuk / 10);
  const crit = Math.min(80, 1 + Math.floor(totalLuk * 0.35) + equipCrit + buffCrit);
  const aspd = Math.min(193, Math.round(150 + totalAgi * 0.45 + totalDex * 0.15 + buffAspd));
  const attackDelayMs = Math.max(320, Math.round((200 - aspd) * 16));

  const maxWeight = 2000 + char.stats.str * 30;
  const weight = computeInventoryWeight(char, itemsById);

  return {
    maxHp,
    maxSp,
    atk,
    statusAtk,
    weaponAtk: equipAtk + buffAtk,
    matk,
    def,
    softDef,
    mdef,
    softMdef,
    hit,
    flee,
    perfectDodge,
    crit,
    aspd,
    attackDelayMs,
    speed: jobDef.speed + totalAgi * 0.035,
    weight,
    maxWeight,
    weaponType,
    weaponElement,
    bonuses,
  };
}

export function calculateSkillCastTimeMs(
  skill: SkillDef,
  stats: CharacterStats,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): number {
  const baseCast = skill.castTimeMs || 0;
  if (baseCast <= 0) return 0;
  const cfg =
    typeof modeOrConfig === 'string' ? getServerConfig(modeOrConfig) : modeOrConfig;

  if (cfg.combatRules.castModel === 'renewal-vct-fct') {
    const fixedCast = baseCast * 0.2;
    const varCast = baseCast * 0.8;
    const reduction = Math.min(1, Math.sqrt((stats.dex * 2 + stats.int) / 530));
    return Math.max(120, Math.round(fixedCast + varCast * (1 - reduction)));
  }

  // Pre-Renewal: CastTime * (1 - DEX / 150)
  const reduction = Math.min(1, stats.dex / 150);
  return Math.max(0, Math.round(baseCast * (1 - reduction)));
}

export function calculatePlayerAttack(
  derived: DerivedCharacterStats,
  monster: MonsterDef,
  skill?: SkillDef,
  job?: JobClass,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): {
  damage: number;
  isCrit: boolean;
  isMiss: boolean;
  isDouble: boolean;
  elemMultiplier: number;
  sizeMultiplier: number;
} {
  const cfg =
    typeof modeOrConfig === 'string' ? getServerConfig(modeOrConfig) : modeOrConfig;

  const isCrit = !skill && Math.random() * 100 < derived.crit;
  if (!skill && !isCrit) {
    // Classic rAthena Hit formula: 80 + PlayerHit - MobFlee (MobFlee ~ 100 + lv + agi; normalized for our DB flee values)
    const mobEffectiveFlee = 155 + monster.flee;
    const hitChance = Math.min(
      0.98,
      Math.max(0.45, (80 + (derived.hit - mobEffectiveFlee)) / 100)
    );
    if (Math.random() > hitChance) {
      return {
        damage: 0,
        isCrit: false,
        isMiss: true,
        isDouble: false,
        elemMultiplier: 1,
        sizeMultiplier: 1,
      };
    }
  }

  const isDouble = !skill && !isCrit && job === 'Thief' && Math.random() < 0.35;
  const variance = 0.9 + Math.random() * 0.2;

  const isMagic = skill?.type === 'magic';
  const sizeMultiplier = isMagic
    ? 1.0
    : getSizeFixMultiplier(derived.weaponType, monster.size || 'Medium');

  const atkElement = skill?.element || derived.weaponElement;
  const elemMultiplier = getElementMultiplier(
    atkElement,
    monster.element || 'Neutral',
    monster.elementLevel || 1
  );

  let mitigated: number;

  if (isMagic) {
    const rawMagic = derived.matk * (skill?.multiplier || 2.0) * variance;
    if (cfg.combatRules.mdefModel === 'renewal-diminishing') {
      const mdefRatio = (1000 + monster.mdef) / (1000 + monster.mdef * 10);
      mitigated = Math.max(1, rawMagic * mdefRatio - monster.mdef * 0.5);
    } else {
      mitigated = Math.max(1, rawMagic * Math.max(0.1, (100 - monster.mdef) / 100) - monster.mdef * 0.6);
    }
  } else {
    const skillMult = skill?.multiplier || 1.0;
    const weaponPart = derived.weaponAtk * sizeMultiplier * variance;
    const statusPart = derived.statusAtk + (derived.atk - derived.weaponAtk - derived.statusAtk);
    let rawPhys = (statusPart + weaponPart) * skillMult;

    if (isCrit) rawPhys *= 1.4;
    if (isDouble) rawPhys *= 1.9;

    if (isCrit && cfg.mode === 'pre-renewal') {
      // Pre-Renewal critical hits bypass DEF
      mitigated = Math.max(1, rawPhys);
    } else if (cfg.combatRules.defModel === 'renewal-diminishing') {
      const defRatio = (4000 + monster.def * 4) / (4000 + monster.def * 25);
      mitigated = Math.max(1, rawPhys * defRatio - monster.def * 0.4);
    } else {
      const hardDefPct = Math.max(0.15, (100 - Math.min(80, monster.def)) / 100);
      mitigated = Math.max(1, rawPhys * hardDefPct - monster.def * 0.5);
    }
  }

  const damage = Math.max(1, Math.round(mitigated * elemMultiplier));
  return { damage, isCrit, isMiss: false, isDouble, elemMultiplier, sizeMultiplier };
}

export function calculateMonsterAttack(
  monster: MonsterDef,
  derived: DerivedCharacterStats,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): { damage: number; isDodged: boolean; isPerfectDodge: boolean } {
  const cfg =
    typeof modeOrConfig === 'string' ? getServerConfig(modeOrConfig) : modeOrConfig;

  if (Math.random() * 100 < derived.perfectDodge) {
    return { damage: 0, isDodged: true, isPerfectDodge: true };
  }

  const mobHit = 175 + monster.level + (monster.hit ?? monster.level * 2);
  const dodgeChance = Math.min(0.9, Math.max(0.05, (derived.flee - mobHit + 80) / 100 < 0.95 ? 1 - Math.max(0.1, (mobHit - derived.flee + 80) / 100) : 0.05));
  if (Math.random() < dodgeChance) {
    return { damage: 0, isDodged: true, isPerfectDodge: false };
  }

  const base = monster.atkMin + Math.random() * (monster.atkMax - monster.atkMin);
  let mitigated: number;
  if (cfg.combatRules.defModel === 'renewal-diminishing') {
    const ratio = (4000 + derived.def * 8) / (4000 + derived.def * 40);
    mitigated = base * ratio - derived.softDef;
  } else {
    const pct = Math.max(0.15, (100 - Math.min(80, derived.def)) / 100);
    mitigated = base * pct - derived.softDef * 0.6;
  }

  const damage = Math.max(1, Math.round(mitigated));
  return { damage, isDodged: false, isPerfectDodge: false };
}

export function awardExperience(
  char: CharacterData,
  baseGain: number,
  jobGain: number,
  itemsById: Map<number, ItemDef>,
  jobsById: Map<JobClass, JobDef>,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): { updated: CharacterData; leveledUpBase: boolean; leveledUpJob: boolean } {
  const next = { ...char };
  next.baseExp += Math.max(0, Math.round(baseGain));
  next.jobExp += Math.max(0, Math.round(jobGain));

  let leveledUpBase = false;
  let leveledUpJob = false;

  while (next.baseExp >= getBaseExpRequired(next.baseLevel)) {
    next.baseExp -= getBaseExpRequired(next.baseLevel);
    next.baseLevel += 1;
    next.statPoints += 5;
    leveledUpBase = true;
  }

  const jobDef = jobsById.get(next.job);
  const maxJobLv = jobDef?.maxJobLv || 50;
  while (next.jobLevel < maxJobLv && next.jobExp >= getJobExpRequired(next.jobLevel)) {
    next.jobExp -= getJobExpRequired(next.jobLevel);
    next.jobLevel += 1;
    next.skillPoints += 1;
    leveledUpJob = true;
  }
  if (next.jobLevel >= maxJobLv) {
    next.jobExp = 0;
  }

  const derived = computeDerivedStats(next, itemsById, jobsById, [], modeOrConfig);
  next.maxHp = derived.maxHp;
  next.maxSp = derived.maxSp;
  if (leveledUpBase || leveledUpJob) {
    next.hp = derived.maxHp;
    next.sp = derived.maxSp;
  }

  return { updated: next, leveledUpBase, leveledUpJob };
}

export function applyDeathPenalty(
  char: CharacterData,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): { updated: CharacterData; lostBaseExp: number; lostJobExp: number } {
  const cfg =
    typeof modeOrConfig === 'string' ? getServerConfig(modeOrConfig) : modeOrConfig;
  const pct = cfg.deathPenalty.expLossPct / 100;
  if (char.job === 'Novice' || pct <= 0) {
    // Novice has no death EXP penalty in classic RO
    return { updated: char, lostBaseExp: 0, lostJobExp: 0 };
  }
  const baseReq = getBaseExpRequired(char.baseLevel);
  const jobReq = getJobExpRequired(char.jobLevel);
  const lostBaseExp = Math.min(char.baseExp, Math.floor(baseReq * pct));
  const lostJobExp = Math.min(char.jobExp, Math.floor(jobReq * pct));
  return {
    updated: {
      ...char,
      baseExp: Math.max(0, char.baseExp - lostBaseExp),
      jobExp: Math.max(0, char.jobExp - lostJobExp),
    },
    lostBaseExp,
    lostJobExp,
  };
}

export function updateQuestProgressOnKill(
  char: CharacterData,
  monsterId: number,
  quests: QuestDef[]
): { quests: Record<string, QuestProgressState>; newlyCompleted: QuestDef[] } {
  const current = { ...(char.quests || {}) };
  const newlyCompleted: QuestDef[] = [];

  for (const q of quests) {
    if (q.targetMonsterId !== monsterId) continue;
    const prev = current[q.id] || {
      questId: q.id,
      progress: 0,
      target: q.targetCount,
      completed: false,
      claimed: false,
    };
    if (prev.completed || prev.claimed) continue;
    const nextProgress = Math.min(q.targetCount, prev.progress + 1);
    const completed = nextProgress >= q.targetCount;
    current[q.id] = {
      questId: q.id,
      progress: nextProgress,
      target: q.targetCount,
      completed,
      claimed: false,
    };
    if (completed) newlyCompleted.push(q);
  }

  return { quests: current, newlyCompleted };
}

export function addItemToInventory(
  inventory: CharacterData['inventory'],
  itemId: number,
  qty: number
): CharacterData['inventory'] {
  const next = inventory.map((slot) => ({ ...slot }));
  const found = next.find((slot) => slot.itemId === itemId);
  if (found) {
    found.qty += qty;
  } else {
    next.push({ itemId, qty });
  }
  return next;
}

export function removeItemFromInventory(
  inventory: CharacterData['inventory'],
  itemId: number,
  qty: number
): CharacterData['inventory'] {
  const next: CharacterData['inventory'] = [];
  for (const slot of inventory) {
    if (slot.itemId === itemId) {
      const rem = slot.qty - qty;
      if (rem > 0) next.push({ itemId: slot.itemId, qty: rem });
    } else {
      next.push({ ...slot });
    }
  }
  return next;
}

export function promoteCharacterJob(
  char: CharacterData,
  targetJob: Exclude<JobClass, 'Novice'>,
  itemsById: Map<number, ItemDef>,
  jobsById: Map<JobClass, JobDef>,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): CharacterData {
  const jobDef = jobsById.get(targetJob);
  const learnedSkills = { ...char.learnedSkills };
  if (jobDef) {
    for (const sk of jobDef.skills) {
      if (!learnedSkills[sk]) learnedSkills[sk] = 1;
    }
  }

  let inventory = [...char.inventory];
  if (jobDef?.starterWeaponId) {
    inventory = addItemToInventory(inventory, jobDef.starterWeaponId, 1);
  }

  const promoted: CharacterData = {
    ...char,
    job: targetJob,
    jobLevel: 1,
    jobExp: 0,
    inventory,
    learnedSkills,
  };

  const derived = computeDerivedStats(promoted, itemsById, jobsById, [], modeOrConfig);
  promoted.maxHp = derived.maxHp;
  promoted.maxSp = derived.maxSp;
  promoted.hp = derived.maxHp;
  promoted.sp = derived.maxSp;
  return promoted;
}

export function attemptRefineEquipment(
  char: CharacterData,
  slotKey: keyof EquipmentLoadout,
  itemsById: Map<number, ItemDef>,
  jobsById: Map<JobClass, JobDef>,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): { updated: CharacterData; outcome: 'success' | 'broken' | 'error'; message: string } {
  const eqId = char.equipment[slotKey];
  if (!eqId) {
    return { updated: char, outcome: 'error', message: 'Nothing equipped in that slot.' };
  }
  const item = itemsById.get(eqId);
  if (!item) {
    return { updated: char, outcome: 'error', message: 'Unknown equipment.' };
  }

  const refines = {
    weapon: 0,
    armor: 0,
    headgear: 0,
    accessory: 0,
    ...(char.equipmentRefine || {}),
  };
  const currentLv = refines[slotKey];
  if (currentLv >= 10) {
    return { updated: char, outcome: 'error', message: `${item.name} is already +10 MAX.` };
  }

  const oreId = getRefineOreId(item);
  const oreItem = itemsById.get(oreId);
  const oreCount = char.inventory.find((s) => s.itemId === oreId)?.qty || 0;
  const cost = getRefineZenyCost(item, currentLv);

  if (oreCount < 1) {
    return {
      updated: char,
      outcome: 'error',
      message: `Requires 1× ${oreItem?.name || 'Refine Ore'}.`,
    };
  }
  if (char.zeny < cost) {
    return {
      updated: char,
      outcome: 'error',
      message: `Requires ${cost.toLocaleString()} Zeny.`,
    };
  }

  const safeLimit = getSafeRefineLimit(item);
  const successRate =
    currentLv < safeLimit
      ? 1.0
      : currentLv === safeLimit
        ? 0.65
        : currentLv === safeLimit + 1
          ? 0.45
          : 0.3;

  const nextInv = removeItemFromInventory(char.inventory, oreId, 1);
  if (Math.random() <= successRate) {
    const nextRefines = { ...refines, [slotKey]: currentLv + 1 };
    const updated: CharacterData = {
      ...char,
      zeny: char.zeny - cost,
      inventory: nextInv,
      equipmentRefine: nextRefines,
    };
    const derived = computeDerivedStats(updated, itemsById, jobsById, [], modeOrConfig);
    updated.maxHp = derived.maxHp;
    updated.maxSp = derived.maxSp;
    return {
      updated,
      outcome: 'success',
      message: `CLANG! +${currentLv + 1} ${item.name} upgrade succeeded!`,
    };
  } else {
    const cardsMap = {
      weapon: [],
      armor: [],
      headgear: [],
      accessory: [],
      ...(char.equipmentCards || {}),
    };
    const updated: CharacterData = {
      ...char,
      zeny: char.zeny - cost,
      inventory: nextInv,
      equipment: { ...char.equipment, [slotKey]: null },
      equipmentRefine: { ...refines, [slotKey]: 0 },
      equipmentCards: { ...cardsMap, [slotKey]: [] },
    };
    const derived = computeDerivedStats(updated, itemsById, jobsById, [], modeOrConfig);
    updated.maxHp = derived.maxHp;
    updated.maxSp = derived.maxSp;
    updated.hp = Math.min(updated.hp, derived.maxHp);
    updated.sp = Math.min(updated.sp, derived.maxSp);
    return {
      updated,
      outcome: 'broken',
      message: `CRACK! ${item.name} shattered during unsafe +${currentLv + 1} refining.`,
    };
  }
}

export function compoundCardIntoSlot(
  char: CharacterData,
  slotKey: keyof EquipmentLoadout,
  cardItemId: number,
  itemsById: Map<number, ItemDef>,
  jobsById: Map<JobClass, JobDef>,
  modeOrConfig: ServerMode | ServerConfigSnapshot = 'pre-renewal'
): { updated: CharacterData; ok: boolean; message: string } {
  const eqId = char.equipment[slotKey];
  if (!eqId) return { updated: char, ok: false, message: 'Equip an item in that slot first.' };
  const eqItem = itemsById.get(eqId);
  const cardItem = itemsById.get(cardItemId);
  if (!eqItem || !cardItem || cardItem.type !== 'card') {
    return { updated: char, ok: false, message: 'Invalid card or equipment.' };
  }
  if (cardItem.cardTargetSlot && cardItem.cardTargetSlot !== slotKey) {
    return {
      updated: char,
      ok: false,
      message: `${cardItem.name} only compounds into ${cardItem.cardTargetSlot} gear.`,
    };
  }

  const cardsMap = {
    weapon: [...(char.equipmentCards?.weapon || [])],
    armor: [...(char.equipmentCards?.armor || [])],
    headgear: [...(char.equipmentCards?.headgear || [])],
    accessory: [...(char.equipmentCards?.accessory || [])],
  };

  const maxSlots = eqItem.slots || 0;
  if (cardsMap[slotKey].length >= maxSlots) {
    return { updated: char, ok: false, message: `${eqItem.name} has no free card slots left.` };
  }

  cardsMap[slotKey].push(cardItemId);
  const updated: CharacterData = {
    ...char,
    inventory: removeItemFromInventory(char.inventory, cardItemId, 1),
    equipmentCards: cardsMap,
  };
  const derived = computeDerivedStats(updated, itemsById, jobsById, [], modeOrConfig);
  updated.maxHp = derived.maxHp;
  updated.maxSp = derived.maxSp;
  return {
    updated,
    ok: true,
    message: `Compounded ${cardItem.name} into ${eqItem.name}!`,
  };
}

export function getMonsterRespawnDelayMs(monster: MonsterDef): number {
  if (monster.name.includes('[MVP]')) {
    return 24000 + Math.round(Math.random() * 18000);
  }
  if (monster.name.includes('[Mini-Boss]')) {
    return 15000 + Math.round(Math.random() * 13000);
  }
  return 6500 + Math.round(Math.random() * 11500);
}

export function pickSpacedSpawnPoint(opts: {
  area: { minX: number; maxX: number; minY: number; maxY: number };
  mapWidth: number;
  mapHeight: number;
  isWalkable: (tx: number, ty: number) => boolean;
  occupied: Array<{ x: number; y: number }>;
  avoid?: Array<{ x: number; y: number }>;
  minMobSpacing?: number;
  minAvoidSpacing?: number;
}): { x: number; y: number } {
  const minMobSq = (opts.minMobSpacing ?? 4.2) ** 2;
  const minAvoidSq = (opts.minAvoidSpacing ?? 4.5) ** 2;
  const avoid = opts.avoid || [];

  const minX = Math.max(1, Math.min(opts.mapWidth - 2, opts.area.minX));
  const maxX = Math.max(minX, Math.min(opts.mapWidth - 2, opts.area.maxX));
  const minY = Math.max(1, Math.min(opts.mapHeight - 2, opts.area.minY));
  const maxY = Math.max(minY, Math.min(opts.mapHeight - 2, opts.area.maxY));

  let best: { x: number; y: number; score: number } | null = null;

  const evaluateCandidate = (rx: number, ry: number): { x: number; y: number } | null => {
    if (!opts.isWalkable(rx, ry)) return null;
    const cx = rx + 0.5;
    const cy = ry + 0.5;
    let nearestMobSq = Infinity;
    for (const o of opts.occupied) {
      const dSq = (cx - o.x) ** 2 + (cy - o.y) ** 2;
      if (dSq < nearestMobSq) nearestMobSq = dSq;
    }
    let nearestAvoidSq = Infinity;
    for (const a of avoid) {
      const dSq = (cx - a.x) ** 2 + (cy - a.y) ** 2;
      if (dSq < nearestAvoidSq) nearestAvoidSq = dSq;
    }

    if (nearestMobSq >= minMobSq && nearestAvoidSq >= minAvoidSq) {
      return { x: cx, y: cy };
    }

    const score = Math.min(nearestMobSq, minMobSq) + Math.min(nearestAvoidSq, minAvoidSq) * 0.7;
    if (!best || score > best.score) {
      best = { x: cx, y: cy, score };
    }
    return null;
  };

  for (let attempt = 0; attempt < 48; attempt++) {
    const rx = minX + Math.floor(Math.random() * (maxX - minX + 1));
    const ry = minY + Math.floor(Math.random() * (maxY - minY + 1));
    const picked = evaluateCandidate(rx, ry);
    if (picked) return picked;
  }

  for (let attempt = 0; attempt < 24; attempt++) {
    const rx = 2 + Math.floor(Math.random() * Math.max(1, opts.mapWidth - 4));
    const ry = 2 + Math.floor(Math.random() * Math.max(1, opts.mapHeight - 4));
    const picked = evaluateCandidate(rx, ry);
    if (picked) return picked;
  }

  const fallback = best as { x: number; y: number; score: number } | null;
  if (fallback) return { x: fallback.x, y: fallback.y };
  return {
    x: Math.floor((minX + maxX) / 2) + 0.5,
    y: Math.floor((minY + maxY) / 2) + 0.5,
  };
}

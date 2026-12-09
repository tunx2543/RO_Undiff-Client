export type JobClass =
  | 'Novice'
  | 'Swordsman'
  | 'Mage'
  | 'Acolyte'
  | 'Archer'
  | 'Thief'
  | 'Merchant';

export type MapId = 'prt_fild08' | 'prontera' | 'prt_sewb1' | 'pay_fild01' | 'pay_dun00';
export type GameScreen = 'LOGIN' | 'CHAR_SELECT' | 'PLAYING' | 'ARCHIVE_TOOL';
export type ServerMode = 'pre-renewal' | 'renewal';

export type RoElement =
  | 'Neutral'
  | 'Water'
  | 'Earth'
  | 'Fire'
  | 'Wind'
  | 'Poison'
  | 'Holy'
  | 'Shadow'
  | 'Undead';

export type MonsterSize = 'Small' | 'Medium' | 'Large';
export type MonsterRace =
  | 'Formless'
  | 'Undead'
  | 'Brute'
  | 'Plant'
  | 'Insect'
  | 'Fish'
  | 'Demon'
  | 'DemiHuman'
  | 'Angel'
  | 'Dragon';

export type WeaponType =
  | 'Fist'
  | 'Dagger'
  | '1hSword'
  | 'Staff'
  | 'Bow'
  | 'Axe'
  | 'Spear'
  | 'Mace'
  | 'Katar';

export interface AccountProfile {
  id: string;
  username: string;
  createdAt: string;
  offlineOnly?: boolean;
  needsPasswordSetup?: boolean;
}

export interface CharacterStats {
  str: number;
  agi: number;
  vit: number;
  int: number;
  dex: number;
  luk: number;
}

export interface InventorySlot {
  itemId: number;
  qty: number;
}

export interface EquipmentLoadout {
  weapon: number | null;
  armor: number | null;
  headgear: number | null;
  accessory: number | null;
}

export interface EquipmentRefineMap {
  weapon: number;
  armor: number;
  headgear: number;
  accessory: number;
}

export interface EquipmentCardMap {
  weapon: number[];
  armor: number[];
  headgear: number[];
  accessory: number[];
}

export interface ActiveBuffSnapshot {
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

export interface QuestProgressState {
  questId: string;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
}

export interface CharacterData {
  id: string;
  accountId: string;
  slot: number;
  name: string;
  job: JobClass;
  hairColor: string;
  baseLevel: number;
  baseExp: number;
  jobLevel: number;
  jobExp: number;
  statPoints: number;
  skillPoints: number;
  stats: CharacterStats;
  hp: number;
  maxHp: number;
  sp: number;
  maxSp: number;
  zeny: number;
  mapId: MapId;
  saveMapId: MapId;
  saveX: number;
  saveY: number;
  x: number;
  y: number;
  direction: number;
  inventory: InventorySlot[];
  equipment: EquipmentLoadout;
  equipmentRefine?: EquipmentRefineMap;
  equipmentCards?: EquipmentCardMap;
  learnedSkills: Record<string, number>;
  quests?: Record<string, QuestProgressState>;
  partyId?: string | null;
  updatedAt: string;
}

export interface ItemDef {
  id: number;
  aegisName?: string;
  name: string;
  type: 'consumable' | 'etc' | 'weapon' | 'armor' | 'headgear' | 'accessory' | 'card' | 'ore';
  slot?: keyof EquipmentLoadout;
  weaponType?: WeaponType;
  weaponLevel?: 1 | 2 | 3 | 4;
  slots?: number;
  cardTargetSlot?: keyof EquipmentLoadout;
  weight?: number;
  priceBuy: number;
  priceSell: number;
  healHp?: number;
  healSp?: number;
  consumableAction?: 'teleport_random' | 'teleport_save' | 'buff';
  buffStats?: Partial<CharacterStats> & {
    atk?: number;
    def?: number;
    mdef?: number;
    flee?: number;
    crit?: number;
    aspdBonus?: number;
    durationMs?: number;
  };
  atk?: number;
  matk?: number;
  def?: number;
  mdef?: number;
  hpBonus?: number;
  spBonus?: number;
  strBonus?: number;
  agiBonus?: number;
  vitBonus?: number;
  intBonus?: number;
  dexBonus?: number;
  lukBonus?: number;
  critBonus?: number;
  fleeBonus?: number;
  element?: RoElement;
  jobs?: JobClass[];
  description: string;
  icon: string;
  collectionArt?: string;
  cardArt?: string;
}

export interface MonsterDropDef {
  itemId: number;
  rate: number;
}

export type MonsterSpriteKey =
  | 'poring'
  | 'lunatic'
  | 'fabre'
  | 'drops'
  | 'rocker'
  | 'thiefbug'
  | 'spore'
  | 'poporing'
  | 'skeleton'
  | 'willow'
  | 'pupa'
  | 'creamy'
  | 'condor'
  | 'pecopeco'
  | 'savagebabe'
  | 'hornet'
  | 'steelchonchon'
  | 'smokie'
  | 'yoyo'
  | 'ambernite'
  | 'mandragora'
  | 'eclipse'
  | 'vocal'
  | 'mastering'
  | 'ghostring'
  | 'familiar'
  | 'zombie'
  | 'munak'
  | 'bongun'
  | 'soldierskel'
  | 'archerskel'
  | 'ninetail'
  | 'sohee'
  | 'goldenthiefbug'
  | 'drainliar'
  | 'whisper'
  | 'orcwarrior'
  | 'baphometjr'
  | 'isis'
  | 'moonlight'
  | 'baphomet'
  | 'marin'
  | 'chonchon'
  | 'poisonspore'
  | 'elderwillow';

export interface MonsterDef {
  id: number;
  aegisName?: string;
  spriteKey: MonsterSpriteKey;
  name: string;
  level: number;
  size: MonsterSize;
  race: MonsterRace;
  element: RoElement;
  elementLevel: 1 | 2 | 3 | 4;
  hp: number;
  atkMin: number;
  atkMax: number;
  def: number;
  mdef: number;
  flee: number;
  hit?: number;
  baseExp: number;
  jobExp: number;
  zenyMin: number;
  zenyMax: number;
  speed: number;
  aggressive: boolean;
  drops: MonsterDropDef[];
}

export interface SkillDef {
  id: string;
  name: string;
  job: JobClass;
  spCost: number;
  zenyCost?: number;
  castTimeMs?: number;
  cooldownMs: number;
  type: 'heal' | 'melee' | 'magic' | 'aoe' | 'buff' | 'steal';
  element?: RoElement;
  power?: number;
  multiplier?: number;
  range: number;
  buffStats?: Partial<CharacterStats> & {
    def?: number;
    mdef?: number;
    atk?: number;
    flee?: number;
    crit?: number;
    durationMs?: number;
  };
  description: string;
  skillIdNum?: number;
  icon?: string;
}

export interface JobDef {
  id: JobClass;
  jobIdNum?: number;
  icon?: string;
  hpPerLv: number;
  spPerLv: number;
  baseAtk: number;
  speed: number;
  maxJobLv: number;
  skills: string[];
  starterWeaponId?: number;
}

export interface QuestDef {
  id: string;
  title: string;
  giverNpc: string;
  targetMonsterId: number;
  targetMonsterName: string;
  targetCount: number;
  rewardZeny: number;
  rewardBaseExp: number;
  rewardJobExp: number;
  rewardItemId?: number;
  rewardItemQty?: number;
  description: string;
}

export interface MapPortal {
  id: string;
  label: string;
  x: number;
  y: number;
  targetMap: MapId;
  targetX: number;
  targetY: number;
}

export interface MapNpc {
  id: string;
  name: string;
  spriteKey: 'npc_kafra' | 'npc_dealer' | 'npc_jobmaster' | 'npc_blacksmith';
  role: 'kafra' | 'shop' | 'job_changer' | 'blacksmith';
  x: number;
  y: number;
  greeting: string;
}

export interface MapSpawnDef {
  monsterId: number;
  count: number;
  area: { minX: number; maxX: number; minY: number; maxY: number };
}

export interface MapDef {
  id: MapId;
  name: string;
  bgmLabel: string;
  bgmTrack?: string;
  bgmTheme: 'town' | 'field' | 'dungeon';
  width: number;
  height: number;
  background: string;
  minimap?: string;
  gatCells: number[];
  spawnPoint: { x: number; y: number };
  portals: MapPortal[];
  npcs: MapNpc[];
  spawns: MapSpawnDef[];
}

export interface ServerConfigSnapshot {
  mode: ServerMode;
  label: string;
  packetVer: number;
  packetVerLabel: string;
  clientLine: string;
  rationale: string;
  rates: {
    baseExp: number;
    jobExp: number;
    itemDrop: number;
    zenyDrop: number;
  };
  deathPenalty: {
    expLossPct: number;
  };
  combatRules: {
    defModel: 'pre-renewal-percentage' | 'renewal-diminishing';
    mdefModel: 'pre-renewal-percentage' | 'renewal-diminishing';
    castModel: 'pre-renewal-dex150' | 'renewal-vct-fct';
    useSizeFixTable: boolean;
    useElementLevelTable: boolean;
  };
}

export interface CompatibilityReport {
  generatedAt: string;
  repository: string;
  recommendedMode: ServerMode;
  preservedMode: ServerMode;
  summary: {
    totalOriginalFiles: number;
    rarArchives: number;
    zipArchivesValid: number;
    misnamedRarWithZipExt: string[];
    diffScripts: number;
    readmeDocs: number;
    extractedPacketTables: string[];
    originalGrfCount: number;
    originalSprActCount: number;
    originalGatGndRswCount: number;
    originalServerSourceCount: number;
  };
  clientEvidence: Array<{
    source: string;
    finding: string;
    modeImplication: string;
  }>;
  provenance: {
    originalRepoAssets: string;
    rathenaMechanicsAndDb: string;
    browserVisualFallbacks: string;
    userUploadOverrides: string;
  };
  formatMatrix: Array<{
    format: string;
    status: 'Supported' | 'Preserved Archive Only' | 'Unsupported in 2D Web Engine';
    notes: string;
  }>;
}

export interface GameConfigPayload {
  items: ItemDef[];
  monsters: MonsterDef[];
  skills: SkillDef[];
  jobs: JobDef[];
  maps: MapDef[];
  quests: QuestDef[];
  serverConfig: ServerConfigSnapshot;
  manifest: {
    generatedAt: string;
    assetSource: string;
    supportedFormats: string[];
    unsupportedFormats: Array<{ format: string; reason: string }>;
  };
}

export interface LiveMonster {
  uid: string;
  def: MonsterDef;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  spawnArea?: { minX: number; maxX: number; minY: number; maxY: number };
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnAt: number;
  aggro: boolean;
  targetCharId?: string | null;
  state: 'idle' | 'walk' | 'attack' | 'hurt';
  animTimer: number;
  nextMoveAt: number;
  nextAttackAt: number;
  targetX: number;
  targetY: number;
  facingLeft: boolean;
}

export interface MobNetworkState {
  uid: string;
  monsterId: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  aggro: boolean;
  state: 'idle' | 'walk' | 'attack' | 'hurt';
  facingLeft: boolean;
}

export interface GroundDrop {
  uid: string;
  itemId: number;
  qty: number;
  x: number;
  y: number;
  createdAt: number;
}

export interface FloatingPopup {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  createdAt: number;
}

export interface CustomSpriteOverride {
  key: string;
  frames: string[];
  sourceName: string;
  intervalsMs?: number[];
}

export interface CustomGatOverride {
  mapId: MapId;
  width: number;
  height: number;
  walkableCells: number[];
  sourceName: string;
}

export interface RemotePlayerState {
  socketId: string;
  charId: string;
  name: string;
  job: JobClass;
  mapId: MapId;
  x: number;
  y: number;
  direction: number;
  facingLeft: boolean;
  hp: number;
  maxHp: number;
  lastActionAt?: number;
}

export interface PartyMemberSummary {
  charId: string;
  name: string;
  job: JobClass;
  baseLevel: number;
  mapId: MapId;
  hp: number;
  maxHp: number;
  online: boolean;
}

export interface PartyState {
  id: string;
  name: string;
  leaderCharId: string;
  members: PartyMemberSummary[];
}

export interface ChatMessage {
  id: string;
  sender: string;
  job: JobClass | 'System';
  mapId: MapId | 'global';
  text: string;
  ts: string;
}

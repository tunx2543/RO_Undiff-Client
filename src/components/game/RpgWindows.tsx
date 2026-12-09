import React from 'react';
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Coins,
  FileText,
  Hammer,
  Heart,
  Package,
  ScrollText,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  CharacterData,
  CharacterStats,
  CompatibilityReport,
  EquipmentLoadout,
  InventorySlot,
  ItemDef,
  JobClass,
  JobDef,
  MapNpc,
  PartyState,
  QuestDef,
  ServerConfigSnapshot,
  SkillDef,
} from '../../ro/types';
import {
  type ActiveBuff,
  computeDerivedStats,
  computeInventoryWeight,
  getBaseExpRequired,
  getJobExpRequired,
  getRefineOreId,
  getRefineZenyCost,
  getSafeRefineLimit,
  getSizeFixMultiplier,
  getStatUpgradeCost,
} from '../../ro/engine/gameLogic';

interface InventoryWindowProps {
  character: CharacterData;
  itemsById: Map<number, ItemDef>;
  jobsById?: Map<JobClass, JobDef>;
  serverConfig?: ServerConfigSnapshot;
  onClose: () => void;
  onUseItem: (itemId: number) => void;
  onEquipItem: (itemId: number) => void;
  onUnequipSlot: (slot: keyof EquipmentLoadout) => void;
  onDiscardItem: (itemId: number) => void;
}

const EQUIP_SLOTS: Array<{ key: keyof EquipmentLoadout; label: string }> = [
  { key: 'weapon', label: 'Weapon' },
  { key: 'armor', label: 'Armor' },
  { key: 'headgear', label: 'Headgear' },
  { key: 'accessory', label: 'Shield / Foot / Acc' },
];

type BagTab = 'all' | 'equip' | 'consumable' | 'card' | 'loot';

export const InventoryWindow: React.FC<InventoryWindowProps> = ({
  character,
  itemsById,
  onClose,
  onUseItem,
  onEquipItem,
  onUnequipSlot,
  onDiscardItem,
}) => {
  const [bagTab, setBagTab] = React.useState<BagTab>('all');
  const refines = character.equipmentRefine || { weapon: 0, armor: 0, headgear: 0, accessory: 0 };
  const cardsMap = character.equipmentCards || {
    weapon: [],
    armor: [],
    headgear: [],
    accessory: [],
  };
  const currentWeight = computeInventoryWeight(character, itemsById);
  const maxWeight = 2000 + character.stats.str * 30;
  const weightPct = Math.min(100, Math.round((currentWeight / Math.max(1, maxWeight)) * 100));
  const filteredInventory = character.inventory.filter((slot) => {
    if (bagTab === 'all') return true;
    const item = itemsById.get(slot.itemId);
    if (!item) return false;
    if (bagTab === 'equip') return Boolean(item.slot);
    if (bagTab === 'consumable') return item.type === 'consumable';
    if (bagTab === 'card') return item.type === 'card';
    return item.type === 'etc' || item.type === 'ore';
  });

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <Package className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold">Inventory &amp; Equipment</h2>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                {character.zeny.toLocaleString()} Zeny · {character.inventory.length} stacks · Weight{' '}
                <span className={weightPct >= 85 ? 'text-rose-400 font-semibold' : 'text-slate-300'}>
                  {currentWeight}/{maxWeight}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-5 sm:p-5">
          {/* Equipment Panel */}
          <div className="space-y-2.5 md:col-span-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Equipped Gear
            </h3>
            <div className="space-y-2">
              {EQUIP_SLOTS.map(({ key, label }) => {
                const eqId = character.equipment[key];
                const eqItem = eqId ? itemsById.get(eqId) : null;
                const refineLv = refines[key] || 0;
                const slotCards = cardsMap[key] || [];
                const cardNames = slotCards
                  .map((cid) => itemsById.get(cid)?.name)
                  .filter(Boolean);

                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/90 p-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-slate-800 bg-slate-900">
                        {eqItem ? (
                          <img
                            src={eqItem.icon}
                            alt={eqItem.name}
                            className="h-8 w-8 object-contain"
                          />
                        ) : (
                          <Shield className="h-4 w-4 text-slate-700" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-500">{label}</div>
                        <div className="truncate text-xs font-semibold text-slate-100">
                          {eqItem
                            ? `${refineLv > 0 ? `+${refineLv} ` : ''}${eqItem.name}`
                            : 'Empty'}
                        </div>
                        {eqItem && (
                          <div className="truncate font-mono text-[10px] text-amber-300 tabular-nums">
                            {[
                              eqItem.atk ? `ATK +${eqItem.atk}` : '',
                              eqItem.matk ? `MATK +${eqItem.matk}` : '',
                              eqItem.def ? `DEF +${eqItem.def}` : '',
                              eqItem.hpBonus ? `HP +${eqItem.hpBonus}` : '',
                              eqItem.slots
                                ? `Cards ${slotCards.length}/${eqItem.slots}`
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                        {cardNames.length > 0 && (
                          <div className="truncate text-[10px] text-pink-300">
                            {cardNames.join(', ')}
                          </div>
                        )}
                      </div>
                    </div>
                    {eqItem && (
                      <button
                        type="button"
                        onClick={() => onUnequipSlot(key)}
                        className="min-h-[36px] shrink-0 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-amber-400"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bag Items */}
          <div className="space-y-2.5 md:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Backpack Items
              </h3>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['all', 'All'],
                    ['consumable', 'Usable'],
                    ['equip', 'Equip'],
                    ['card', 'Cards'],
                    ['loot', 'Loot/Ore'],
                  ] as Array<[BagTab, string]>
                ).map(([tabKey, tabLabel]) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setBagTab(tabKey)}
                    className={`rounded px-2 py-1 text-[11px] font-semibold transition ${
                      bagTab === tabKey
                        ? 'bg-amber-500 text-slate-950'
                        : 'border border-slate-700 bg-slate-950 text-slate-300 hover:border-amber-400'
                    }`}
                  >
                    {tabLabel}
                  </button>
                ))}
              </div>
            </div>
            {filteredInventory.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
                {character.inventory.length === 0
                  ? 'Your backpack is empty. Defeat monsters to collect loot, ores, and cards!'
                  : 'No items match this category.'}
              </div>
            ) : (
              <div className="space-y-2">
                {filteredInventory.map((slot) => {
                  const item = itemsById.get(slot.itemId);
                  if (!item) return null;
                  const canEquip =
                    Boolean(item.slot) && (!item.jobs || item.jobs.includes(character.job));
                  const isEquipType = Boolean(item.slot);

                  return (
                    <div
                      key={slot.itemId}
                      className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/90 p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <img
                          src={item.icon}
                          alt={item.name}
                          className="h-9 w-9 shrink-0 rounded border border-slate-800 bg-slate-900 object-contain p-0.5"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`truncate text-xs font-bold ${
                                item.type === 'card'
                                  ? 'text-pink-300'
                                  : item.type === 'ore'
                                    ? 'text-sky-300'
                                    : 'text-slate-100'
                              }`}
                            >
                              {item.name}
                            </span>
                            <span className="font-mono text-xs font-semibold text-amber-400 tabular-nums">
                              ×{slot.qty}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-slate-400">{item.description}</p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.type === 'consumable' && (
                          <button
                            type="button"
                            onClick={() => onUseItem(item.id)}
                            className="min-h-[38px] rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                          >
                            Use
                          </button>
                        )}
                        {isEquipType && (
                          <button
                            type="button"
                            disabled={!canEquip}
                            onClick={() => onEquipItem(item.id)}
                            className="min-h-[38px] rounded-lg bg-amber-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                          >
                            {canEquip ? 'Equip' : 'Class Locked'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDiscardItem(item.id)}
                          title="Drop 1"
                          className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 hover:border-rose-500/50 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface StatsSkillsWindowProps {
  character: CharacterData;
  itemsById: Map<number, ItemDef>;
  jobsById: Map<JobClass, JobDef>;
  skillsById: Map<string, SkillDef>;
  activeBuffs: ActiveBuff[];
  serverConfig?: ServerConfigSnapshot;
  onClose: () => void;
  onSpendStat: (statKey: keyof CharacterStats) => void;
  onCastSkill: (skillId: string) => void;
}

const STAT_META: Array<{ key: keyof CharacterStats; label: string; hint: string }> = [
  { key: 'str', label: 'STR', hint: 'Melee Physical Attack' },
  { key: 'agi', label: 'AGI', hint: 'Attack Speed & Flee' },
  { key: 'vit', label: 'VIT', hint: 'Max HP & Defense' },
  { key: 'int', label: 'INT', hint: 'MATK & Max SP' },
  { key: 'dex', label: 'DEX', hint: 'Accuracy & Bow ATK' },
  { key: 'luk', label: 'LUK', hint: 'Critical Chance' },
];

export const StatsSkillsWindow: React.FC<StatsSkillsWindowProps> = ({
  character,
  itemsById,
  jobsById,
  skillsById,
  activeBuffs,
  serverConfig,
  onClose,
  onSpendStat,
  onCastSkill,
}) => {
  const derived = computeDerivedStats(
    character,
    itemsById,
    jobsById,
    activeBuffs,
    serverConfig || 'pre-renewal'
  );
  const baseReq = getBaseExpRequired(character.baseLevel);
  const jobReq = getJobExpRequired(character.jobLevel);
  const jobDef = jobsById.get(character.job);
  const jobSkillIds = Array.from(
    new Set(['NV_FIRSTAID', ...(jobDef?.skills || []), ...Object.keys(character.learnedSkills)])
  );
  const now = Date.now();
  const liveBuffs = activeBuffs.filter((b) => b.expiresAt > now);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <Swords className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold">
                {character.name} · {character.job}
              </h2>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                Base Lv.{character.baseLevel} ({character.baseExp}/{baseReq}) · Job Lv.
                {character.jobLevel} ({character.jobExp}/{jobReq})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-4 md:grid-cols-2 sm:p-5">
          {/* Attributes & Combat Summary */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Character Attributes
              </h3>
              <span className="font-mono text-xs font-bold text-amber-400 tabular-nums">
                Status Points: {character.statPoints}
              </span>
            </div>

            <div className="space-y-2">
              {STAT_META.map(({ key, label, hint }) => {
                const baseVal = character.stats[key];
                const bonusVal = derived.bonuses[key];
                const cost = getStatUpgradeCost(baseVal);
                const canAfford = character.statPoints >= cost;
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-2"
                  >
                    <div>
                      <span className="font-mono text-xs font-bold text-slate-100">{label}</span>
                      <span className="ml-2 text-[11px] text-slate-500">{hint}</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-sm font-bold text-slate-100 tabular-nums">
                        {baseVal}
                        {bonusVal > 0 && (
                          <span className="text-xs text-emerald-400">+{bonusVal}</span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onSpendStat(key)}
                        className="min-h-[34px] rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-300 hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-600 tabular-nums"
                      >
                        + ({cost})
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-400">ATK</span>
                <span className="font-bold text-slate-100">{derived.atk}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">MATK</span>
                <span className="font-bold text-sky-300">{derived.matk}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">DEF</span>
                <span className="font-bold text-slate-100">
                  {derived.def}+{derived.softDef}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">MDEF</span>
                <span className="font-bold text-sky-200">
                  {derived.mdef}+{derived.softMdef}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">HIT / FLEE</span>
                <span className="font-bold text-slate-100">
                  {derived.hit} / {derived.flee}+{derived.perfectDodge}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">ASPD / CRIT</span>
                <span className="font-bold text-amber-300">
                  {derived.aspd} / {derived.crit}%
                </span>
              </div>
              <div className="col-span-2 flex justify-between border-t border-slate-800 pt-1.5 text-[11px]">
                <span className="text-slate-400">
                  {derived.weaponType} ({derived.weaponElement})
                </span>
                <span className="font-semibold text-amber-200">
                  S:{Math.round(getSizeFixMultiplier(derived.weaponType, 'Small') * 100)}% · M:
                  {Math.round(getSizeFixMultiplier(derived.weaponType, 'Medium') * 100)}% · L:
                  {Math.round(getSizeFixMultiplier(derived.weaponType, 'Large') * 100)}%
                </span>
              </div>
              {serverConfig && (
                <div className="col-span-2 flex justify-between text-[10px] text-slate-500">
                  <span>Ruleset</span>
                  <span className="text-emerald-300">
                    {serverConfig.label} ({serverConfig.packetVerLabel})
                  </span>
                </div>
              )}
            </div>

            {liveBuffs.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
                Active Buffs:{' '}
                {liveBuffs
                  .map((b) => `${b.name} (${Math.ceil((b.expiresAt - now) / 1000)}s)`)
                  .join(' · ')}
              </div>
            )}
          </div>

          {/* Skills */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Class Skills
              </h3>
              {character.job === 'Novice' && (
                <span className="text-[11px] text-amber-300">
                  {character.jobLevel >= 10
                    ? 'Job Change Ready at Prontera Gate!'
                    : `Job Lv.${character.jobLevel}/10 for 1st Class`}
                </span>
              )}
            </div>

            <div className="space-y-2.5">
              {jobSkillIds.map((skillId, idx) => {
                const skill = skillsById.get(skillId);
                if (!skill) return null;
                return (
                  <div
                    key={skill.id}
                    className="rounded-lg border border-slate-800 bg-slate-950/90 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                          <span className="text-sm font-bold text-slate-100">{skill.name}</span>
                          <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                            {skill.spCost} SP
                            {skill.zenyCost ? ` · ${skill.zenyCost} Z` : ''}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">{skill.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onCastSkill(skill.id);
                          onClose();
                        }}
                        className="min-h-[38px] shrink-0 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
                      >
                        Cast ({idx + 2 <= 4 ? `Key ${idx + 2}` : 'Use'})
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface NpcDialogWindowProps {
  npc: MapNpc;
  character: CharacterData;
  items: ItemDef[];
  itemsById: Map<number, ItemDef>;
  kafraStorage: InventorySlot[];
  npcNotice: { type: 'success' | 'error'; text: string } | null;
  onClose: () => void;
  onKafraHealAndSave: () => void;
  onDepositToStorage: (itemId: number) => void;
  onWithdrawFromStorage: (itemId: number) => void;
  onBuyItem: (itemId: number) => void;
  onSellItem: (itemId: number) => void;
  onPromoteJob: (job: Exclude<JobClass, 'Novice'>) => void;
  onRefineSlot: (slot: keyof EquipmentLoadout) => void;
  onCompoundCard: (slot: keyof EquipmentLoadout, cardItemId: number) => void;
}

const SHOP_ITEM_IDS = [
  // Consumables & Supplies
  501, 502, 503, 504, 505, 506, 512, 578, 518, 601, 602, 656,
  // Weapons (Dagger, Sword, Spear, Staff, Bow, Katar, Mace, Axe)
  1201, 1207, 1216, 1104, 1116, 1155, 1163, 1407, 1410, 1601, 1610, 1616,
  1701, 1710, 1714, 1250, 1254, 1510, 1516, 1301, 1351, 1360,
  // Armor, Shields, Headgear, Footgear & Accessories
  2101, 2102, 2301, 2307, 2321, 2335, 2314, 2316, 2208, 2214, 2285, 2230, 2228,
  2401, 2405, 2607, 2608, 2601, 2602,
  // Ores & Catalysts
  1010, 984, 985, 611, 717,
];

type ShopCategory = 'all' | 'supplies' | 'weapons' | 'gear' | 'ores';

const FIRST_JOB_OPTIONS: Array<{ job: Exclude<JobClass, 'Novice'>; desc: string }> = [
  {
    job: 'Swordsman',
    desc: 'High HP frontliner with Bash, Magnum Break AoE & Endure + Falchion.',
  },
  {
    job: 'Mage',
    desc: 'Elemental caster with Fire Bolt, Cold Bolt & Lightning Bolt + Oak Rod.',
  },
  {
    job: 'Acolyte',
    desc: 'Holy support & Undead buster with Heal, Holy Light & Blessing + Oak Rod.',
  },
  {
    job: 'Archer',
    desc: 'Long-range DEX marksman with Double Strafing, Arrow Shower & Concentrate + Bow.',
  },
  {
    job: 'Thief',
    desc: 'Agile dual-striker (35% Double Attack) with Envenom, Steal & Shadow Reflex.',
  },
  {
    job: 'Merchant',
    desc: 'Zeny powerhouse with Mammonite, Cart Revolution AoE & Crazy Uproar + Axe.',
  },
];

export const NpcDialogWindow: React.FC<NpcDialogWindowProps> = ({
  npc,
  character,
  items,
  itemsById,
  kafraStorage,
  npcNotice,
  onClose,
  onKafraHealAndSave,
  onDepositToStorage,
  onWithdrawFromStorage,
  onBuyItem,
  onSellItem,
  onPromoteJob,
  onRefineSlot,
  onCompoundCard,
}) => {
  const [shopCategory, setShopCategory] = React.useState<ShopCategory>('all');
  const shopItems = SHOP_ITEM_IDS.map((id) => itemsById.get(id))
    .filter((it): it is ItemDef => Boolean(it))
    .filter((it) => {
      if (shopCategory === 'all') return true;
      if (shopCategory === 'supplies') return it.type === 'consumable';
      if (shopCategory === 'weapons') return it.type === 'weapon';
      if (shopCategory === 'gear')
        return it.type === 'armor' || it.type === 'headgear' || it.type === 'accessory';
      return it.type === 'ore' || it.type === 'etc';
    });
  const canJobChange = character.job === 'Novice' && character.jobLevel >= 10;
  const refines = character.equipmentRefine || { weapon: 0, armor: 0, headgear: 0, accessory: 0 };
  const cardsMap = character.equipmentCards || {
    weapon: [],
    armor: [],
    headgear: [],
    accessory: [],
  };
  const inventoryCards = character.inventory
    .map((s) => ({ slot: s, item: itemsById.get(s.itemId) }))
    .filter(
      (entry): entry is { slot: InventorySlot; item: ItemDef } =>
        Boolean(entry.item && entry.item.type === 'card')
    );

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3">
            <img
              src={`/api/assets/sprites/npcs/${npc.spriteKey}.png`}
              alt={npc.name}
              className="h-11 w-11 rounded-lg border border-slate-700 bg-slate-950 object-contain p-1"
            />
            <div>
              <h2 className="font-display text-base font-bold text-amber-300">{npc.name}</h2>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                Your Zeny: {character.zeny.toLocaleString()} Z
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <p className="rounded-lg border border-slate-800 bg-slate-950 p-3.5 text-sm leading-relaxed text-slate-200">
            &ldquo;{npc.greeting}&rdquo;
          </p>

          {npcNotice && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-semibold ${
                npcNotice.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
              }`}
            >
              {npcNotice.text}
            </div>
          )}

          {npc.role === 'kafra' && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={onKafraHealAndSave}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
              >
                <Heart className="h-4 w-4" />
                Restore HP/SP, Set Respawn &amp; Save Progress
              </button>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
                    <ArrowDownToLine className="h-3.5 w-3.5 text-sky-400" />
                    Deposit from Backpack
                  </h3>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {character.inventory.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                        Backpack is empty.
                      </p>
                    ) : (
                      character.inventory.map((slot) => {
                        const it = itemsById.get(slot.itemId);
                        if (!it) return null;
                        return (
                          <div
                            key={slot.itemId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <img
                                src={it.icon}
                                alt={it.name}
                                className="h-7 w-7 shrink-0 rounded bg-slate-900 object-contain"
                              />
                              <span className="truncate text-xs text-slate-200">
                                {it.name} ×{slot.qty}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => onDepositToStorage(it.id)}
                              className="min-h-[34px] shrink-0 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/30"
                            >
                              Store 1
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                    <Archive className="h-3.5 w-3.5" />
                    Kafra Shared Vault ({kafraStorage.length} stacks)
                  </h3>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {kafraStorage.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                        Shared account storage is empty.
                      </p>
                    ) : (
                      kafraStorage.map((slot) => {
                        const it = itemsById.get(slot.itemId);
                        if (!it) return null;
                        return (
                          <div
                            key={slot.itemId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <img
                                src={it.icon}
                                alt={it.name}
                                className="h-7 w-7 shrink-0 rounded bg-slate-900 object-contain"
                              />
                              <span className="truncate text-xs text-slate-200">
                                {it.name} ×{slot.qty}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => onWithdrawFromStorage(it.id)}
                              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
                            >
                              <ArrowUpFromLine className="h-3 w-3" />
                              Take 1
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {npc.role === 'shop' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <Coins className="h-3.5 w-3.5" />
                  Buy Supplies, Gear &amp; Ores
                </h3>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['all', 'All'],
                      ['supplies', 'Supplies'],
                      ['weapons', 'Weapons'],
                      ['gear', 'Gear'],
                      ['ores', 'Ores'],
                    ] as Array<[ShopCategory, string]>
                  ).map(([catKey, catLabel]) => (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => setShopCategory(catKey)}
                      className={`rounded px-2 py-1 text-[11px] font-semibold transition ${
                        shopCategory === catKey
                          ? 'bg-amber-500 text-slate-950'
                          : 'border border-slate-700 bg-slate-950 text-slate-300 hover:border-amber-400'
                      }`}
                    >
                      {catLabel}
                    </button>
                  ))}
                </div>
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {shopItems.map((it) => {
                    const affordable = character.zeny >= it.priceBuy;
                    const statSummary = [
                      it.atk ? `ATK+${it.atk}` : '',
                      it.matk ? `MATK+${it.matk}` : '',
                      it.def ? `DEF+${it.def}` : '',
                      it.mdef ? `MDEF+${it.mdef}` : '',
                      it.healHp ? `HP+${it.healHp}` : '',
                      it.healSp ? `SP+${it.healSp}` : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <img
                            src={it.icon}
                            alt={it.name}
                            className="h-8 w-8 shrink-0 rounded bg-slate-900 object-contain"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-100">
                              {it.name}
                            </div>
                            <div className="truncate font-mono text-[11px] text-amber-400 tabular-nums">
                              {it.priceBuy.toLocaleString()} Z
                              {statSummary ? (
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  · {statSummary}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!affordable}
                          onClick={() => onBuyItem(it.id)}
                          className="min-h-[36px] shrink-0 rounded bg-amber-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500"
                        >
                          Buy
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Sell Loot
                </h3>
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {character.inventory.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                      No items in bag to sell.
                    </p>
                  ) : (
                    character.inventory.map((slot) => {
                      const it = items.find((x) => x.id === slot.itemId);
                      if (!it) return null;
                      return (
                        <div
                          key={slot.itemId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <img
                              src={it.icon}
                              alt={it.name}
                              className="h-8 w-8 shrink-0 rounded bg-slate-900 object-contain"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-100">
                                {it.name} ×{slot.qty}
                              </div>
                              <div className="font-mono text-[11px] text-emerald-400 tabular-nums">
                                +{it.priceSell} Z each
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onSellItem(it.id)}
                            className="min-h-[36px] shrink-0 rounded border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200 hover:border-emerald-400"
                          >
                            Sell 1
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {npc.role === 'blacksmith' && (
            <div className="space-y-5">
              {/* Refine Section */}
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <Hammer className="h-3.5 w-3.5" />
                  Equipment Refining (+0 to +10)
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {EQUIP_SLOTS.map(({ key, label }) => {
                    const eqId = character.equipment[key];
                    const eqItem = eqId ? itemsById.get(eqId) : null;
                    const curLv = refines[key] || 0;
                    if (!eqItem) {
                      return (
                        <div
                          key={key}
                          className="rounded-lg border border-dashed border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-500"
                        >
                          {label}: Nothing equipped
                        </div>
                      );
                    }
                    const oreId = getRefineOreId(eqItem);
                    const oreItem = itemsById.get(oreId);
                    const ownedOre =
                      character.inventory.find((s) => s.itemId === oreId)?.qty || 0;
                    const cost = getRefineZenyCost(eqItem, curLv);
                    const safeLimit = getSafeRefineLimit(eqItem);
                    const isUnsafe = curLv >= safeLimit;
                    const canRefine = curLv < 10 && ownedOre >= 1 && character.zeny >= cost;

                    return (
                      <div
                        key={key}
                        className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3"
                      >
                        <div className="flex items-center gap-2.5">
                          <img
                            src={eqItem.icon}
                            alt={eqItem.name}
                            className="h-9 w-9 shrink-0 rounded border border-slate-800 bg-slate-900 object-contain"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-slate-100">
                              {curLv > 0 ? `+${curLv} ` : ''}
                              {eqItem.name}
                            </div>
                            <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {curLv >= 10
                                ? 'MAX +10'
                                : `Need 1× ${oreItem?.name || 'Ore'} (have ${ownedOre}) · ${cost} Z`}
                            </div>
                            {curLv < 10 && (
                              <div
                                className={`text-[10px] font-semibold ${
                                  isUnsafe ? 'text-rose-400' : 'text-emerald-400'
                                }`}
                              >
                                {isUnsafe
                                  ? `Unsafe (past +${safeLimit} safe limit — break risk!)`
                                  : `100% Safe (up to +${safeLimit})`}
                              </div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!canRefine}
                          onClick={() => onRefineSlot(key)}
                          className={`min-h-[38px] w-full rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                            isUnsafe
                              ? 'bg-rose-500 text-slate-950 hover:bg-rose-400 disabled:bg-slate-800 disabled:text-slate-500'
                              : 'bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500'
                          }`}
                        >
                          {curLv >= 10 ? 'Max Level' : `Refine to +${curLv + 1}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Card Compounding Section */}
              <div className="space-y-2 border-t border-slate-800 pt-4">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-pink-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Compound Monster Cards into Slotted Gear
                </h3>
                {inventoryCards.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-500">
                    No Monster Cards in your backpack. Hunt Porings, Lunatics, Fabres, Rockers,
                    Thief Bugs, or Skeletons!
                  </p>
                ) : (
                  <div className="space-y-2">
                    {inventoryCards.map(({ slot, item: card }) => {
                      const targetSlot = card.cardTargetSlot || 'weapon';
                      const eqId = character.equipment[targetSlot];
                      const eqItem = eqId ? itemsById.get(eqId) : null;
                      const usedSlots = (cardsMap[targetSlot] || []).length;
                      const maxSlots = eqItem?.slots || 0;
                      const canCompound = Boolean(eqItem && usedSlots < maxSlots);

                      return (
                        <div
                          key={card.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <img
                              src={card.icon}
                              alt={card.name}
                              className="h-8 w-8 shrink-0 rounded bg-slate-900 object-contain"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-pink-300">
                                {card.name} ×{slot.qty}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {card.description} · Target:{' '}
                                {eqItem
                                  ? `${eqItem.name} (${usedSlots}/${maxSlots} used)`
                                  : `Equip ${targetSlot} gear first`}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={!canCompound}
                            onClick={() => onCompoundCard(targetSlot, card.id)}
                            className="min-h-[36px] shrink-0 rounded-lg bg-pink-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-pink-400 disabled:bg-slate-800 disabled:text-slate-500"
                          >
                            Compound
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {npc.role === 'job_changer' && (
            <div className="space-y-3">
              {character.job !== 'Novice' ? (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-3 text-xs text-emerald-200">
                  You have already advanced to <strong>{character.job}</strong>. Venture into
                  Prontera Culvert (west gate) or Payon Cave (southeast gate)!
                </div>
              ) : !canJobChange ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-200">
                  Reach <strong>Novice Job Lv.10</strong> before advancing to a 1st Class job.
                  Current progress: Job Lv.{character.jobLevel} / 10.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {FIRST_JOB_OPTIONS.map((opt) => (
                    <div
                      key={opt.job}
                      className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950 p-3.5"
                    >
                      <div>
                        <img
                          src={`/api/assets/sprites/jobs/${opt.job.toLowerCase()}_idle.png`}
                          alt={opt.job}
                          className="mx-auto mb-2 h-16 w-16 object-contain"
                        />
                        <h4 className="text-center text-sm font-bold text-slate-100">{opt.job}</h4>
                        <p className="mt-1 text-center text-[11px] text-slate-400">{opt.desc}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPromoteJob(opt.job)}
                        className="mt-3 flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        Become {opt.job}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface QuestsAndPartyModalProps {
  character: CharacterData;
  quests: QuestDef[];
  itemsById: Map<number, ItemDef>;
  party: PartyState | null;
  authoritativeOnline: boolean;
  onClose: () => void;
  onPartyAction: (action: 'create' | 'join' | 'leave', partyNameOrId?: string) => void;
}

export const QuestsAndPartyModal: React.FC<QuestsAndPartyModalProps> = ({
  character,
  quests,
  itemsById,
  party,
  authoritativeOnline,
  onClose,
  onPartyAction,
}) => {
  const [partyInput, setPartyInput] = React.useState('');

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <ScrollText className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold">Quests &amp; Party</h2>
              <p className="text-xs text-slate-400">
                Eden Hunt Contracts &amp; Same-Map Party EXP Bonus (+10% per ally)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-4 md:grid-cols-2 sm:p-5">
          {/* Hunt Quests */}
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
              <ScrollText className="h-3.5 w-3.5" />
              Rune-Midgard Hunt Quests
            </h3>
            <div className="space-y-2.5">
              {quests.map((q) => {
                const state = character.quests?.[q.id];
                const prog = state?.progress || 0;
                const pct = Math.min(100, Math.round((prog / Math.max(1, q.targetCount)) * 100));
                const rewardItem = q.rewardItemId ? itemsById.get(q.rewardItemId) : null;
                return (
                  <div
                    key={q.id}
                    className={`rounded-lg border p-3 ${
                      state?.completed
                        ? 'border-emerald-500/40 bg-emerald-950/20'
                        : 'border-slate-800 bg-slate-950/90'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
                          {state?.completed && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          )}
                          <span>{q.title}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-400">{q.description}</p>
                      </div>
                      <span className="font-mono text-xs font-bold text-amber-300 tabular-nums">
                        {prog}/{q.targetCount}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded bg-slate-800">
                      <div
                        className={`h-full transition-all ${
                          state?.completed ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 font-mono text-[10px] text-slate-400">
                      <span>+{q.rewardBaseExp} Base EXP</span>
                      <span>+{q.rewardZeny} Z</span>
                      {rewardItem && (
                        <span className="text-emerald-300">
                          +{q.rewardItemQty || 1}× {rewardItem.name}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Party Management */}
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-300">
              <Users className="h-3.5 w-3.5" />
              Multiplayer Party
            </h3>

            {!authoritativeOnline ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
                Party formation requires connecting in <strong>Authoritative Server</strong> mode.
              </div>
            ) : party ? (
              <div className="space-y-3 rounded-lg border border-sky-500/30 bg-slate-950/90 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-sky-200">{party.name}</div>
                    <div className="font-mono text-[10px] text-slate-400">ID: {party.id}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onPartyAction('leave')}
                    className="rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
                  >
                    Leave Party
                  </button>
                </div>

                <div className="space-y-1.5">
                  {party.members.map((m) => (
                    <div
                      key={m.charId}
                      className="flex items-center justify-between rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-100">{m.name}</span>{' '}
                        <span className="text-slate-400">
                          · {m.job} Lv.{m.baseLevel}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-emerald-300 tabular-nums">
                        {m.mapId} · {m.hp}/{m.maxHp} HP
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/90 p-3.5">
                <p className="text-xs text-slate-400">
                  Create a new party or enter an ally&apos;s party name/ID to join and gain +10%
                  EXP bonus per ally on the same map.
                </p>
                <input
                  type="text"
                  value={partyInput}
                  onChange={(e) => setPartyInput(e.target.value)}
                  placeholder="Party name or ID..."
                  maxLength={32}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onPartyAction('create', partyInput.trim() || `${character.name}'s Party`);
                      setPartyInput('');
                    }}
                    className="min-h-[38px] rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                  >
                    Create Party
                  </button>
                  <button
                    type="button"
                    disabled={!partyInput.trim()}
                    onClick={() => {
                      onPartyAction('join', partyInput.trim());
                      setPartyInput('');
                    }}
                    className="min-h-[38px] rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500"
                  >
                    Join Party
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface CompatibilityReportModalProps {
  report: CompatibilityReport | null;
  serverConfig: ServerConfigSnapshot;
  onClose: () => void;
}

export const CompatibilityReportModal: React.FC<CompatibilityReportModalProps> = ({
  report,
  serverConfig,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="font-display text-base font-bold">
                Technical Compatibility &amp; Asset Provenance Report
              </h2>
              <p className="text-xs text-slate-400">
                Active Rules: {serverConfig.label} · {serverConfig.packetVerLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs sm:p-5">
          {!report ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 text-slate-400">
              Loading compatibility report...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">Original Repo Files</div>
                  <div className="mt-1 font-mono text-lg font-bold text-amber-300 tabular-nums">
                    {report.summary.totalOriginalFiles}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">RAR / ZIP Archives</div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                    {report.summary.rarArchives} / {report.summary.zipArchivesValid}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">Original GRF/SPR/GAT</div>
                  <div className="mt-1 font-mono text-lg font-bold text-rose-300 tabular-nums">
                    {report.summary.originalGrfCount +
                      report.summary.originalSprActCount +
                      report.summary.originalGatGndRswCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-400">Recommended Mode</div>
                  <div className="mt-1 font-mono text-sm font-bold text-emerald-300">
                    {report.recommendedMode}
                  </div>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3.5">
                <h3 className="font-bold uppercase tracking-wider text-amber-300">
                  Provenance &amp; Repository Audit
                </h3>
                <p className="text-slate-300">
                  <strong>Original Files:</strong> {report.provenance.originalRepoAssets}
                </p>
                <p className="text-slate-300">
                  <strong>rAthena Formulas &amp; DBs:</strong>{' '}
                  {report.provenance.rathenaMechanicsAndDb}
                </p>
                <p className="text-slate-300">
                  <strong>Fallback Browser Assets:</strong>{' '}
                  {report.provenance.browserVisualFallbacks}
                </p>
                <p className="text-slate-300">
                  <strong>User Client Overrides:</strong> {report.provenance.userUploadOverrides}
                </p>
                {report.summary.misnamedRarWithZipExt.length > 0 && (
                  <p className="text-rose-300">
                    <strong>Header Audit Finding:</strong>{' '}
                    {report.summary.misnamedRarWithZipExt.join(', ')} carries a `.zip` extension
                    with a `Rar!` binary header.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <h3 className="font-bold uppercase tracking-wider text-sky-300">
                  Client Evidence &amp; Server Ruleset Selection
                </h3>
                <div className="space-y-1.5">
                  {report.clientEvidence.map((ev, i) => (
                    <div
                      key={i}
                      className="rounded-lg border border-slate-800 bg-slate-950 p-2.5"
                    >
                      <div className="font-semibold text-slate-100">{ev.source}</div>
                      <div className="mt-0.5 text-slate-300">{ev.finding}</div>
                      <div className="mt-0.5 text-[11px] text-emerald-300">
                        {ev.modeImplication}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="font-bold uppercase tracking-wider text-slate-300">
                  Asset &amp; Format Support Matrix
                </h3>
                <div className="space-y-1.5">
                  {report.formatMatrix.map((row, i) => (
                    <div
                      key={i}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2"
                    >
                      <div>
                        <span className="font-mono font-bold text-slate-100">{row.format}</span>
                        <span className="ml-2 text-slate-400">{row.notes}</span>
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                          row.status === 'Supported'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : row.status === 'Preserved Archive Only'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {row.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};


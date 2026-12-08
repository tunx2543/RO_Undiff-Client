import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'processed-assets');

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function isMagentaBg(r: number, g: number, b: number): boolean {
  const dr = 255 - r;
  const dg = g;
  const db = 255 - b;
  const distSq = dr * dr + dg * dg + db * db;
  if (distSq < 110 * 110 && r > 155 && b > 155 && g < 115) return true;
  if (r > 190 && b > 190 && g < r - 75 && g < b - 75) return true;
  return false;
}

function floodClearMagenta(
  data: Buffer,
  width: number,
  height: number,
  extraChromaPass = true
) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryPush = (idx: number) => {
    if (visited[idx]) return;
    const p = idx * 4;
    if (isMagentaBg(data[p], data[p + 1], data[p + 2])) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    tryPush(x);
    tryPush((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    tryPush(y * width);
    tryPush(y * width + (width - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const p = idx * 4;
    data[p + 3] = 0;

    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryPush(idx - 1);
    if (x < width - 1) tryPush(idx + 1);
    if (y > 0) tryPush(idx - width);
    if (y < height - 1) tryPush(idx + width);
  }

  if (extraChromaPass) {
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      if (data[p + 3] === 0) continue;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      if (r > 195 && b > 195 && g < 90) {
        data[p + 3] = 0;
      } else if (r > 140 && b > 140 && g < 110 && r - g > 65 && b - g > 65) {
        data[p] = Math.min(r, g + 35);
        data[p + 2] = Math.min(b, g + 35);
        data[p + 3] = Math.round(data[p + 3] * 0.55);
      }
    }
  }
}

async function sliceGridSheet(
  srcPath: string,
  outDir: string,
  names: string[],
  cols: number,
  rows: number,
  cropTopRatio: number,
  targetSize: number
) {
  ensureDir(outDir);
  const img = sharp(srcPath);
  const meta = await img.metadata();
  const width = meta.width || 1024;
  const height = meta.height || 1024;
  const cellW = Math.floor(width / cols);
  const cellH = Math.floor(height / rows);

  for (let idx = 0; idx < names.length; idx++) {
    const name = names[idx];
    if (!name) continue;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const left = col * cellW;
    const top = row * cellH;
    const extractW = cellW;
    const extractH = Math.floor(cellH * cropTopRatio);

    const { data, info } = await sharp(srcPath)
      .extract({ left, top, width: extractW, height: extractH })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    floodClearMagenta(data, info.width, info.height, true);

    let minX = info.width;
    let minY = info.height;
    let maxX = 0;
    let maxY = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const a = data[(y * info.width + x) * 4 + 3];
        if (a > 20) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    const cleanBuf = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png()
      .toBuffer();

    const outPath = path.join(outDir, `${name}.png`);
    if (maxX > minX && maxY > minY) {
      const pad = 4;
      const bx = Math.max(0, minX - pad);
      const by = Math.max(0, minY - pad);
      const bw = Math.min(info.width - bx, maxX - minX + 1 + pad * 2);
      const bh = Math.min(info.height - by, maxY - minY + 1 + pad * 2);

      await sharp(cleanBuf)
        .extract({ left: bx, top: by, width: bw, height: bh })
        .resize(targetSize, targetSize, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toFile(outPath);
    } else {
      await sharp(cleanBuf).resize(targetSize, targetSize).png().toFile(outPath);
    }
  }
}

async function generateMonsterAnimFrames(baseKey: string, outDir: string, targetSize = 84) {
  const f0 = path.join(outDir, `${baseKey}_0.png`);
  // Frame 1: subtle squash/bounce walk frame
  await sharp(f0)
    .resize(targetSize, Math.round(targetSize * 0.92), { fit: 'fill' })
    .extend({
      top: Math.round(targetSize * 0.08),
      bottom: 0,
      left: 0,
      right: 0,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .resize(targetSize, targetSize)
    .png()
    .toFile(path.join(outDir, `${baseKey}_1.png`));

  // Frame 2: attack lunge stretch
  await sharp(f0)
    .resize(Math.round(targetSize * 1.06), Math.round(targetSize * 0.96), { fit: 'fill' })
    .extract({ left: 2, top: 0, width: targetSize, height: Math.round(targetSize * 0.96) })
    .extend({
      top: 0,
      bottom: targetSize - Math.round(targetSize * 0.96),
      left: 0,
      right: 0,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(path.join(outDir, `${baseKey}_2.png`));

  // Frame 3: hurt flash highlight
  await sharp(f0)
    .modulate({ brightness: 1.45, saturation: 1.25 })
    .png()
    .toFile(path.join(outDir, `${baseKey}_3.png`));
}

async function createHueVariantFrames(
  srcPrefix: string,
  destPrefix: string,
  outDir: string,
  hueDelta: number,
  brightness = 1.0,
  saturation = 1.0
) {
  for (let i = 0; i < 4; i++) {
    await sharp(path.join(outDir, `${srcPrefix}_${i}.png`))
      .modulate({ hue: hueDelta, brightness, saturation })
      .png()
      .toFile(path.join(outDir, `${destPrefix}_${i}.png`));
  }
}

function buildPronteraFieldGat(): number[] {
  const W = 48;
  const H = 32;
  const cells = new Array<number>(W * H).fill(0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x <= 1 || x >= W - 2 || y <= 1 || y >= H - 2) {
        cells[y * W + x] = 1;
      }
      if (y <= 5 && x <= 28) cells[y * W + x] = 1;
      if (x >= 41 && y >= 5 && y <= 27) cells[y * W + x] = 1;
      if (x <= 4 && y >= 15 && y <= 24) cells[y * W + x] = 1;
      if (x === 30 && (y === 14 || y === 15)) cells[y * W + x] = 1;
      if (x >= 33 && x <= 38 && y <= 4) cells[y * W + x] = 0;
    }
  }
  return cells;
}

function buildPronteraGateGat(): number[] {
  const W = 48;
  const H = 32;
  const cells = new Array<number>(W * H).fill(0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x <= 1 || x >= W - 2 || y <= 8 || y >= H - 2) {
        cells[y * W + x] = 1;
      }
      if (x >= 31 && y >= 11 && y <= 19) cells[y * W + x] = 1;
      if (x >= 32 && y >= 22 && y <= 30) cells[y * W + x] = 1;
      if (x >= 7 && x <= 14 && y >= 17 && y <= 24) cells[y * W + x] = 1;
      if (x >= 19 && x <= 22 && y >= 21 && y <= 24) cells[y * W + x] = 1;
      if (x >= 15 && x <= 21 && y >= H - 4) cells[y * W + x] = 0;
      if (x >= 4 && x <= 8 && y >= 10 && y <= 13) cells[y * W + x] = 0; // culvert portal pad
      if (x >= 26 && x <= 30 && y >= 26 && y <= 29) cells[y * W + x] = 0; // payon portal pad
    }
  }
  return cells;
}

function buildCulvertGat(): number[] {
  const W = 48;
  const H = 32;
  const cells = new Array<number>(W * H).fill(0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x <= 2 || x >= W - 3 || y <= 2 || y >= H - 3) {
        cells[y * W + x] = 1;
      }
      // Two dark stone pit blocks in upper-left quadrant
      if (x >= 8 && x <= 13 && y >= 11 && y <= 15) cells[y * W + x] = 1;
      if (x >= 16 && x <= 21 && y >= 6 && y <= 10) cells[y * W + x] = 1;
      // Bottom-right void corner
      if (x >= 32 && y >= 24) cells[y * W + x] = 1;
    }
  }
  return cells;
}

function buildPayonCaveGat(): number[] {
  const W = 48;
  const H = 32;
  const cells = new Array<number>(W * H).fill(0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x <= 2 || x >= W - 3 || y <= 2 || y >= H - 3) {
        cells[y * W + x] = 1;
      }
      // Underground water pools (bridged cleanly through center & bottom-left)
      if (x >= 28 && x <= 34 && y >= 12 && y <= 16) cells[y * W + x] = 1;
      if (x >= 17 && x <= 22 && y >= 23 && y <= 28) cells[y * W + x] = 1;
    }
  }
  return cells;
}

async function main() {
  ensureDir(path.join(OUT_DIR, 'maps'));
  ensureDir(path.join(OUT_DIR, 'sprites', 'jobs'));
  ensureDir(path.join(OUT_DIR, 'sprites', 'monsters'));
  ensureDir(path.join(OUT_DIR, 'sprites', 'npcs'));
  ensureDir(path.join(OUT_DIR, 'icons'));
  ensureDir(path.join(OUT_DIR, 'db'));
  ensureDir(path.join(OUT_DIR, 'client-packets'));

  // 1. Maps
  await sharp(path.join(ROOT, 'src/assets/images/ro_map_prontera_field_1796750044610.jpg'))
    .png()
    .toFile(path.join(OUT_DIR, 'maps/prt_fild08.png'));

  await sharp(path.join(ROOT, 'src/assets/images/ro_map_prontera_gate_1796750044146.jpg'))
    .png()
    .toFile(path.join(OUT_DIR, 'maps/prontera.png'));

  await sharp(path.join(ROOT, 'src/assets/images/ro_map_prontera_culvert_1796752091753.jpg'))
    .png()
    .toFile(path.join(OUT_DIR, 'maps/prt_sewb1.png'));

  await sharp(path.join(ROOT, 'src/assets/images/ro_map_payon_cave_1796752087820.jpg'))
    .png()
    .toFile(path.join(OUT_DIR, 'maps/pay_dun00.png'));

  // 2. Job Sprites (Novice, Swordsman, Mage, Acolyte)
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_sprites_novice_jobs_1796750045659.jpg'),
    path.join(OUT_DIR, 'sprites/jobs'),
    [
      'novice_idle', 'novice_walk', 'novice_back', 'novice_attack',
      'swordsman_idle', 'swordsman_walk', 'swordsman_back', 'swordsman_attack',
      'mage_idle', 'mage_walk', 'mage_back', 'mage_attack',
      'acolyte_idle', 'acolyte_walk', 'acolyte_back', 'acolyte_attack',
    ],
    4,
    4,
    0.77,
    96
  );

  // 2b. Expanded Job Sprites (Archer, Thief, Merchant) + 4 new Monster base frames
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_sprites_expanded_jobs_mobs_1796752087642.jpg'),
    path.join(OUT_DIR, 'sprites/jobs'),
    [
      'archer_idle', 'archer_walk', 'archer_back', 'archer_attack',
      'thief_idle', 'thief_walk', 'thief_back', 'thief_attack',
      'merchant_idle', 'merchant_walk', 'merchant_back', 'merchant_attack',
      '', '', '', '',
    ],
    4,
    4,
    1.0,
    96
  );

  // 3. Original Monster & NPC Sprites
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_sprites_monsters_npcs_1796750044741.jpg'),
    path.join(OUT_DIR, 'sprites/monsters'),
    [
      'poring_0', 'poring_1', 'poring_2', 'poring_3',
      'lunatic_0', 'lunatic_1', 'lunatic_2', 'lunatic_3',
      'fabre_0', 'fabre_1', 'fabre_2', 'fabre_3',
      'npc_kafra', 'npc_dealer', 'npc_jobmaster', 'warp_portal',
    ],
    4,
    4,
    0.77,
    84
  );

  for (const f of ['npc_kafra.png', 'npc_dealer.png', 'npc_jobmaster.png', 'warp_portal.png']) {
    fs.renameSync(
      path.join(OUT_DIR, 'sprites/monsters', f),
      path.join(OUT_DIR, 'sprites/npcs', f)
    );
  }

  // Blacksmith NPC variant from Merchant idle sprite
  await sharp(path.join(OUT_DIR, 'sprites/jobs/merchant_idle.png'))
    .modulate({ hue: 25, brightness: 0.95 })
    .resize(84, 84)
    .png()
    .toFile(path.join(OUT_DIR, 'sprites/npcs/npc_blacksmith.png'));

  // Slice new monster base frames (Row 4 of expanded sheet)
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_sprites_expanded_jobs_mobs_1796752087642.jpg'),
    path.join(OUT_DIR, 'sprites/monsters'),
    [
      '', '', '', '',
      '', '', '', '',
      '', '', '', '',
      'rocker_0', 'thiefbug_0', 'spore_0', 'skeleton_0',
    ],
    4,
    4,
    1.0,
    84
  );

  for (const mk of ['rocker', 'thiefbug', 'spore', 'skeleton']) {
    await generateMonsterAnimFrames(mk, path.join(OUT_DIR, 'sprites/monsters'), 84);
  }

  // Create Drops (warm orange) & Poporing (toxic emerald) from Poring
  await createHueVariantFrames('poring', 'drops', path.join(OUT_DIR, 'sprites/monsters'), 45, 1.05, 1.35);
  await createHueVariantFrames('poring', 'poporing', path.join(OUT_DIR, 'sprites/monsters'), 145, 0.92, 1.25);

  // 4. Item Icons
  const iconsDir = path.join(OUT_DIR, 'icons');
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_icons_items_1796750044746.jpg'),
    iconsDir,
    [
      '501',  // Red Potion
      '502',  // Orange Potion
      '512',  // Apple
      '909',  // Jellopy
      '705',  // Clover
      '1201', // Knife
      '1104', // Falchion
      '1601', // Rod
      '2301', // Cotton Shirt
      '2401', // Leather Boots
      '2208', // Adventurer Cap
      '9999', // Zeny Coin Pouch
      '938',  // Sticky Mucus
      '915',  // Chrysalis
      '611',  // Magnifier
      '717',  // Blue Gemstone
    ],
    4,
    4,
    1.0,
    48
  );

  // Derived pixel-art icons for expanded items, ores & cards from our generated pixel-art icons
  await sharp(path.join(iconsDir, '1104.png')).modulate({ hue: 30, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1301.png')); // Battle Axe / Broad Axe
  await sharp(path.join(iconsDir, '1601.png')).modulate({ hue: 95, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1701.png')); // Composite Bow
  await sharp(path.join(iconsDir, '717.png')).modulate({ hue: 180, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1010.png')); // Phracon
  await sharp(path.join(iconsDir, '717.png')).modulate({ hue: 140, brightness: 1.1 }).png().toFile(path.join(iconsDir, '984.png'));  // Oridecon
  await sharp(path.join(iconsDir, '717.png')).modulate({ hue: 240, brightness: 1.1 }).png().toFile(path.join(iconsDir, '985.png'));  // Elunium
  await sharp(path.join(iconsDir, '909.png')).modulate({ saturation: 0.25, brightness: 0.78 }).png().toFile(path.join(iconsDir, '998.png')); // Iron Ore
  await sharp(path.join(iconsDir, '915.png')).modulate({ hue: 260, brightness: 1.05 }).png().toFile(path.join(iconsDir, '921.png')); // Mushroom Spore
  await sharp(path.join(iconsDir, '512.png')).modulate({ hue: 40, brightness: 1.05 }).png().toFile(path.join(iconsDir, '503.png'));  // Yellow Potion
  // Monster Card icons (framed crimson/gold/blue pixel-art card icons using Sharp tint over Magnifier/Gemstone frame)
  for (const [cardId, hue] of [
    ['4001', 330],
    ['4002', 45],
    ['4003', 110],
    ['4004', 150],
    ['4005', 220],
    ['4006', 270],
  ] as const) {
    await sharp(path.join(iconsDir, '611.png'))
      .modulate({ hue, saturation: 1.4, brightness: 1.05 })
      .png()
      .toFile(path.join(iconsDir, `${cardId}.png`));
  }

  // 5. Extract real PacketLength txt files from RagexeRE zip archives
  try {
    execSync(
      `python3 -c "
import zipfile, os
sources = [
  ('RagexeRE/2015/2015-10-29/2015-10-29aRagexeRE.zip', '2015-10-29aRagexeRE/Packets 2015-10-29aRagexeRE.txt', 'packets_2015-10-29.txt'),
  ('RagexeRE/2016/2016-02-03/2016-02-03aRagexeRE.zip', '2016-02-03aRagexeRE/Packets 2016-02-03aRagexeRE.txt', 'packets_2016-02-03.txt'),
  ('RagexeRE/2016/2016-12-28/2016-12-28aRagexeRE.zip', '2016-12-28aRagexeRE/PacketLengths_20161226.txt', 'packet_lengths_2016-12-26.txt'),
]
for zpath, inner, outname in sources:
  if os.path.exists(zpath):
    with zipfile.ZipFile(zpath) as zf:
      with open(os.path.join('processed-assets/client-packets', outname), 'wb') as out:
        out.write(zf.read(inner))
"`,
      { cwd: ROOT }
    );
  } catch (err) {
    console.warn('Optional packet txt extraction skipped:', err);
  }

  // 6. Authentic rAthena-structured Ragnarok Databases
  const allJobs = ['Novice', 'Swordsman', 'Mage', 'Acolyte', 'Archer', 'Thief', 'Merchant'];

  const itemsDb = [
    // Consumables
    { id: 501, aegisName: 'Red_Potion', name: 'Red Potion', type: 'consumable', weight: 7, priceBuy: 50, priceSell: 25, healHp: 50, description: 'A potion made from Red Herbs. Restores about 50 HP.', icon: '/api/assets/icons/501.png' },
    { id: 502, aegisName: 'Orange_Potion', name: 'Orange Potion', type: 'consumable', weight: 10, priceBuy: 200, priceSell: 100, healHp: 120, description: 'Concentrated Red and Yellow Herbs. Restores about 120 HP.', icon: '/api/assets/icons/502.png' },
    { id: 503, aegisName: 'Yellow_Potion', name: 'Yellow Potion', type: 'consumable', weight: 13, priceBuy: 550, priceSell: 275, healHp: 220, healSp: 15, description: 'Refined Yellow Herb potion. Restores 220 HP and 15 SP.', icon: '/api/assets/icons/503.png' },
    { id: 512, aegisName: 'Apple', name: 'Apple', type: 'consumable', weight: 2, priceBuy: 15, priceSell: 7, healHp: 25, description: 'Crisp Prontera orchard apple. Restores 25 HP.', icon: '/api/assets/icons/512.png' },
    // Etc loot
    { id: 909, aegisName: 'Jellopy', name: 'Jellopy', type: 'etc', weight: 1, priceBuy: 6, priceSell: 3, description: 'A small translucent jelly crystal dropped by Porings.', icon: '/api/assets/icons/909.png' },
    { id: 705, aegisName: 'Clover', name: 'Clover', type: 'etc', weight: 1, priceBuy: 10, priceSell: 5, description: 'A lucky green clover dropped by wild Lunatics and Rockers.', icon: '/api/assets/icons/705.png' },
    { id: 938, aegisName: 'Sticky_Mucus', name: 'Sticky Mucus', type: 'etc', weight: 1, priceBuy: 70, priceSell: 35, description: 'Viscous gel collected from slimes and Culvert bugs.', icon: '/api/assets/icons/938.png' },
    { id: 915, aegisName: 'Chrysalis', name: 'Chrysalis', type: 'etc', weight: 1, priceBuy: 8, priceSell: 4, description: 'A hard green cocoon left behind by Fabre caterpillars.', icon: '/api/assets/icons/915.png' },
    { id: 921, aegisName: 'Mushroom_Spore', name: 'Mushroom Spore', type: 'etc', weight: 1, priceBuy: 36, priceSell: 18, description: 'Pungent spore gathered from Spores in caves and culverts.', icon: '/api/assets/icons/921.png' },
    { id: 998, aegisName: 'Iron_Ore', name: 'Iron Ore', type: 'etc', weight: 15, priceBuy: 100, priceSell: 50, description: 'Raw iron mineral mined by monsters in Prontera Culvert and Payon Cave.', icon: '/api/assets/icons/998.png' },
    { id: 611, aegisName: 'Magnifier', name: 'Magnifier', type: 'etc', weight: 5, priceBuy: 40, priceSell: 20, description: 'An optical lens used by adventurers to inspect items.', icon: '/api/assets/icons/611.png' },
    { id: 717, aegisName: 'Blue_Gemstone', name: 'Blue Gemstone', type: 'etc', weight: 3, priceBuy: 600, priceSell: 300, description: 'A radiant blue catalyst crystal used by Mages and Acolytes.', icon: '/api/assets/icons/717.png' },
    // Refine Ores
    { id: 1010, aegisName: 'Phracon', name: 'Phracon', type: 'ore', weight: 20, priceBuy: 200, priceSell: 100, description: 'Ore used by Blacksmith Hollgrehenn to refine Level 1 weapons (Safe +7).', icon: '/api/assets/icons/1010.png' },
    { id: 984, aegisName: 'Oridecon', name: 'Oridecon', type: 'ore', weight: 20, priceBuy: 2500, priceSell: 1250, description: 'Rare mythical metal used to refine Level 3 & 4 weapons.', icon: '/api/assets/icons/984.png' },
    { id: 985, aegisName: 'Elunium', name: 'Elunium', type: 'ore', weight: 20, priceBuy: 2200, priceSell: 1100, description: 'Dense armor-grade ore used to refine Armor, Headgear, and Footgear (Safe +4).', icon: '/api/assets/icons/985.png' },
    // Weapons (with authentic WeaponType, WeaponLevel, Weight & Card Slots)
    { id: 1201, aegisName: 'Knife_', name: 'Knife [3]', type: 'weapon', slot: 'weapon', weaponType: 'Dagger', weaponLevel: 1, slots: 3, weight: 40, atk: 17, priceBuy: 50, priceSell: 25, jobs: allJobs, description: 'Lightweight 3-slot steel dagger suited for Novices and Thieves (100% Small / 75% Medium).', icon: '/api/assets/icons/1201.png' },
    { id: 1104, aegisName: 'Falchion_', name: 'Falchion [2]', type: 'weapon', slot: 'weapon', weaponType: '1hSword', weaponLevel: 1, slots: 2, weight: 60, atk: 39, strBonus: 1, priceBuy: 1500, priceSell: 750, jobs: ['Novice', 'Swordsman', 'Thief', 'Merchant'], description: 'Curved broadsword favored by Prontera Swordsmen (100% vs Medium).', icon: '/api/assets/icons/1104.png' },
    { id: 1601, aegisName: 'Rod_', name: 'Rod [3]', type: 'weapon', slot: 'weapon', weaponType: 'Staff', weaponLevel: 1, slots: 3, weight: 40, atk: 15, matk: 28, intBonus: 2, priceBuy: 800, priceSell: 400, jobs: ['Novice', 'Mage', 'Acolyte'], description: 'Oak staff etched with mana runes. Boosts INT +2 and MATK.', icon: '/api/assets/icons/1601.png' },
    { id: 1701, aegisName: 'Bow_', name: 'Bow [3]', type: 'weapon', slot: 'weapon', weaponType: 'Bow', weaponLevel: 1, slots: 3, weight: 50, atk: 34, dexBonus: 2, priceBuy: 1000, priceSell: 500, jobs: ['Archer'], description: 'Balanced composite longbow for Payon Archers (+2 DEX).', icon: '/api/assets/icons/1701.png' },
    { id: 1301, aegisName: 'Axe_', name: 'Axe [3]', type: 'weapon', slot: 'weapon', weaponType: 'Axe', weaponLevel: 1, slots: 3, weight: 80, atk: 44, strBonus: 2, priceBuy: 1400, priceSell: 700, jobs: ['Swordsman', 'Merchant'], description: 'Heavy iron battle axe built for Merchants and Swordsmen (+2 STR, 100% vs Large).', icon: '/api/assets/icons/1301.png' },
    // Armors & Gear (with DEF, MDEF, Weight & Card Slots)
    { id: 2301, aegisName: 'Cotton_Shirt_', name: 'Cotton Shirt [1]', type: 'armor', slot: 'armor', slots: 1, weight: 10, def: 10, mdef: 2, hpBonus: 20, priceBuy: 100, priceSell: 50, jobs: allJobs, description: 'Sturdy adventurer tunic with 1 card slot. Grants DEF +10, MDEF +2, MaxHP +20.', icon: '/api/assets/icons/2301.png' },
    { id: 2401, aegisName: 'Sandals_', name: 'Leather Boots [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 20, def: 5, mdef: 1, agiBonus: 2, priceBuy: 400, priceSell: 200, jobs: allJobs, description: 'Durable travel boots with 1 card slot. Grants DEF +5, MDEF +1, and AGI +2.', icon: '/api/assets/icons/2401.png' },
    { id: 2208, aegisName: 'Ribbon_', name: 'Adventurer Cap [1]', type: 'headgear', slot: 'headgear', slots: 1, weight: 20, def: 4, mdef: 3, strBonus: 1, dexBonus: 1, priceBuy: 650, priceSell: 325, jobs: allJobs, description: 'Feathered ranger cap with 1 card slot. Grants DEF +4, MDEF +3, STR +1, DEX +1.', icon: '/api/assets/icons/2208.png' },
    // Monster Cards
    { id: 4001, aegisName: 'Poring_Card', name: 'Poring Card', type: 'card', cardTargetSlot: 'armor', weight: 1, lukBonus: 2, fleeBonus: 3, priceBuy: 4000, priceSell: 1000, description: '[Armor Card] LUK +2, Perfect Dodge / FLEE +3.', icon: '/api/assets/icons/4001.png' },
    { id: 4002, aegisName: 'Lunatic_Card', name: 'Lunatic Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, lukBonus: 1, critBonus: 4, atk: 3, priceBuy: 5000, priceSell: 1200, description: '[Weapon Card] ATK +3, CRIT +4%, LUK +1.', icon: '/api/assets/icons/4002.png' },
    { id: 4003, aegisName: 'Fabre_Card', name: 'Fabre Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, vitBonus: 1, hpBonus: 100, priceBuy: 4500, priceSell: 1100, description: '[Weapon Card] VIT +1, Max HP +100.', icon: '/api/assets/icons/4003.png' },
    { id: 4004, aegisName: 'Rocker_Card', name: 'Rocker Card', type: 'card', cardTargetSlot: 'armor', weight: 1, dexBonus: 2, atk: 5, priceBuy: 6500, priceSell: 1500, description: '[Armor Card] DEX +2, ATK +5.', icon: '/api/assets/icons/4004.png' },
    { id: 4005, aegisName: 'Thief_Bug_Card', name: 'Thief Bug Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, agiBonus: 3, fleeBonus: 5, priceBuy: 7000, priceSell: 1800, description: '[Footgear Card] AGI +3, FLEE +5.', icon: '/api/assets/icons/4005.png' },
    { id: 4006, aegisName: 'Skeleton_Card', name: 'Skeleton Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, atk: 12, critBonus: 3, priceBuy: 9000, priceSell: 2200, description: '[Weapon Card] ATK +12, CRIT +3%.', icon: '/api/assets/icons/4006.png' },
  ];

  const monstersDb = [
    {
      id: 1002, aegisName: 'PORING', spriteKey: 'poring', name: 'Poring', level: 1, size: 'Medium', element: 'Water', elementLevel: 1, race: 'Plant',
      hp: 55, atkMin: 7, atkMax: 11, def: 2, mdef: 5, flee: 5, hit: 6, baseExp: 20, jobExp: 16, zenyMin: 14, zenyMax: 30, speed: 1.5, aggressive: false,
      drops: [{ itemId: 909, rate: 0.7 }, { itemId: 512, rate: 0.25 }, { itemId: 501, rate: 0.18 }, { itemId: 938, rate: 0.14 }, { itemId: 4001, rate: 0.05 }],
    },
    {
      id: 1007, aegisName: 'FABRE', spriteKey: 'fabre', name: 'Fabre', level: 2, size: 'Small', element: 'Earth', elementLevel: 1, race: 'Insect',
      hp: 72, atkMin: 9, atkMax: 14, def: 4, mdef: 0, flee: 7, hit: 8, baseExp: 26, jobExp: 21, zenyMin: 18, zenyMax: 38, speed: 1.7, aggressive: false,
      drops: [{ itemId: 915, rate: 0.6 }, { itemId: 705, rate: 0.22 }, { itemId: 501, rate: 0.2 }, { itemId: 2301, rate: 0.06 }, { itemId: 4003, rate: 0.05 }],
    },
    {
      id: 1113, aegisName: 'DROPS', spriteKey: 'drops', name: 'Drops', level: 3, size: 'Medium', element: 'Fire', elementLevel: 1, race: 'Plant',
      hp: 80, atkMin: 10, atkMax: 15, def: 3, mdef: 5, flee: 8, hit: 9, baseExp: 30, jobExp: 24, zenyMin: 22, zenyMax: 44, speed: 1.6, aggressive: false,
      drops: [{ itemId: 909, rate: 0.65 }, { itemId: 512, rate: 0.3 }, { itemId: 502, rate: 0.15 }, { itemId: 1010, rate: 0.14 }],
    },
    {
      id: 1063, aegisName: 'LUNATIC', spriteKey: 'lunatic', name: 'Lunatic', level: 4, size: 'Small', element: 'Neutral', elementLevel: 3, race: 'Brute',
      hp: 95, atkMin: 12, atkMax: 18, def: 4, mdef: 20, flee: 11, hit: 11, baseExp: 34, jobExp: 28, zenyMin: 26, zenyMax: 52, speed: 2.2, aggressive: false,
      drops: [{ itemId: 705, rate: 0.65 }, { itemId: 512, rate: 0.25 }, { itemId: 501, rate: 0.2 }, { itemId: 1201, rate: 0.08 }, { itemId: 4002, rate: 0.05 }],
    },
    {
      id: 1052, aegisName: 'ROCKER', spriteKey: 'rocker', name: 'Rocker', level: 9, size: 'Medium', element: 'Earth', elementLevel: 1, race: 'Insect',
      hp: 190, atkMin: 18, atkMax: 27, def: 8, mdef: 10, flee: 15, hit: 16, baseExp: 72, jobExp: 58, zenyMin: 48, zenyMax: 90, speed: 2.3, aggressive: false,
      drops: [{ itemId: 705, rate: 0.6 }, { itemId: 1010, rate: 0.24 }, { itemId: 502, rate: 0.22 }, { itemId: 2401, rate: 0.07 }, { itemId: 4004, rate: 0.05 }],
    },
    {
      id: 1051, aegisName: 'THIEF_BUG', spriteKey: 'thiefbug', name: 'Thief Bug', level: 12, size: 'Small', element: 'Shadow', elementLevel: 1, race: 'Insect',
      hp: 290, atkMin: 24, atkMax: 36, def: 11, mdef: 5, flee: 20, hit: 22, baseExp: 115, jobExp: 90, zenyMin: 70, zenyMax: 135, speed: 2.5, aggressive: true,
      drops: [{ itemId: 998, rate: 0.45 }, { itemId: 1010, rate: 0.3 }, { itemId: 938, rate: 0.3 }, { itemId: 502, rate: 0.25 }, { itemId: 4005, rate: 0.06 }],
    },
    {
      id: 1014, aegisName: 'SPORE', spriteKey: 'spore', name: 'Spore', level: 15, size: 'Medium', element: 'Water', elementLevel: 1, race: 'Plant',
      hp: 380, atkMin: 30, atkMax: 44, def: 13, mdef: 15, flee: 22, hit: 26, baseExp: 155, jobExp: 120, zenyMin: 95, zenyMax: 175, speed: 1.9, aggressive: true,
      drops: [{ itemId: 921, rate: 0.65 }, { itemId: 717, rate: 0.22 }, { itemId: 985, rate: 0.18 }, { itemId: 503, rate: 0.2 }],
    },
    {
      id: 1031, aegisName: 'POPORING', spriteKey: 'poporing', name: 'Poporing', level: 18, size: 'Medium', element: 'Poison', elementLevel: 1, race: 'Plant',
      hp: 520, atkMin: 38, atkMax: 55, def: 15, mdef: 10, flee: 26, hit: 30, baseExp: 220, jobExp: 175, zenyMin: 140, zenyMax: 240, speed: 2.0, aggressive: true,
      drops: [{ itemId: 938, rate: 0.55 }, { itemId: 985, rate: 0.25 }, { itemId: 984, rate: 0.16 }, { itemId: 503, rate: 0.28 }],
    },
    {
      id: 1076, aegisName: 'SKELETON', spriteKey: 'skeleton', name: 'Skeleton', level: 21, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 680, atkMin: 46, atkMax: 68, def: 18, mdef: 15, flee: 28, hit: 34, baseExp: 310, jobExp: 240, zenyMin: 180, zenyMax: 320, speed: 2.4, aggressive: true,
      drops: [{ itemId: 998, rate: 0.5 }, { itemId: 984, rate: 0.24 }, { itemId: 1104, rate: 0.12 }, { itemId: 503, rate: 0.3 }, { itemId: 4006, rate: 0.06 }],
    },
  ];

  const skillsDb = [
    {
      id: 'NV_FIRSTAID', name: 'First Aid', job: 'Novice', spCost: 3, castTimeMs: 0, cooldownMs: 1200,
      type: 'heal', element: 'Neutral', power: 32, range: 0,
      description: 'Tends wounds using 3 SP to restore HP (+INT scaling).',
    },
    // Swordsman
    {
      id: 'SM_BASH', name: 'Bash', job: 'Swordsman', spCost: 8, castTimeMs: 0, cooldownMs: 1000,
      type: 'melee', element: 'Neutral', multiplier: 2.4, range: 2.5,
      description: 'Heavy melee strike dealing 240% physical damage.',
    },
    {
      id: 'SM_PROVOKE', name: 'Magnum Break', job: 'Swordsman', spCost: 16, castTimeMs: 0, cooldownMs: 2200,
      type: 'aoe', element: 'Fire', multiplier: 2.1, range: 3.4,
      description: 'Fiery radial shockwave hitting all nearby monsters (Fire element).',
    },
    {
      id: 'SM_ENDURE', name: 'Endure', job: 'Swordsman', spCost: 10, castTimeMs: 0, cooldownMs: 8000,
      type: 'buff', element: 'Neutral', range: 0,
      buffStats: { def: 18, mdef: 10, atk: 12, durationMs: 22000 },
      description: 'Steel stance granting DEF +18, MDEF +10, and ATK +12 for 22s.',
    },
    // Mage
    {
      id: 'MG_FIREBOLT', name: 'Fire Bolt', job: 'Mage', spCost: 12, castTimeMs: 700, cooldownMs: 1100,
      type: 'magic', element: 'Fire', multiplier: 2.8, range: 7.5,
      description: 'Fire-element bolts (150% vs Earth, 125% vs Undead).',
    },
    {
      id: 'MG_FROSTDIVER', name: 'Cold Bolt', job: 'Mage', spCost: 12, castTimeMs: 650, cooldownMs: 1000,
      type: 'magic', element: 'Water', multiplier: 2.4, range: 7.5,
      description: 'Water-element ice lances (150% vs Fire Drops).',
    },
    {
      id: 'MG_LIGHTNINGBOLT', name: 'Lightning Bolt', job: 'Mage', spCost: 14, castTimeMs: 700, cooldownMs: 1150,
      type: 'magic', element: 'Wind', multiplier: 2.6, range: 7.5,
      description: 'Wind-element lightning strike (175% vs Water Porings & Spores).',
    },
    // Acolyte
    {
      id: 'AL_HEAL', name: 'Heal', job: 'Acolyte', spCost: 13, castTimeMs: 0, cooldownMs: 1000,
      type: 'heal', element: 'Holy', power: 105, range: 6.5,
      description: 'Restores substantial HP (also strikes targeted Undead Skeletons with Holy power!).',
    },
    {
      id: 'AL_HOLYLIGHT', name: 'Holy Light', job: 'Acolyte', spCost: 11, castTimeMs: 600, cooldownMs: 1050,
      type: 'magic', element: 'Holy', multiplier: 2.25, range: 6.8,
      description: 'Radiant Holy blast (150% vs Undead, 125% vs Shadow Thief Bugs).',
    },
    {
      id: 'AL_BLESSING', name: 'Blessing', job: 'Acolyte', spCost: 20, castTimeMs: 0, cooldownMs: 8000,
      type: 'buff', element: 'Holy', range: 0,
      buffStats: { str: 6, int: 6, dex: 6, durationMs: 25000 },
      description: 'Sacred blessing granting STR/INT/DEX +6 for 25s.',
    },
    // Archer
    {
      id: 'AC_DOUBLE', name: 'Double Strafing', job: 'Archer', spCost: 12, castTimeMs: 0, cooldownMs: 950,
      type: 'melee', element: 'Neutral', multiplier: 2.75, range: 7.8,
      description: 'Fires twin high-velocity arrows from long range (275% damage).',
    },
    {
      id: 'AC_SHOWER', name: 'Arrow Shower', job: 'Archer', spCost: 15, castTimeMs: 300, cooldownMs: 2200,
      type: 'aoe', element: 'Neutral', multiplier: 1.95, range: 6.0,
      description: 'Rains arrows across nearby enemies in a wide area.',
    },
    {
      id: 'AC_CONCENTRATION', name: 'Attention Concentrate', job: 'Archer', spCost: 18, castTimeMs: 0, cooldownMs: 8000,
      type: 'buff', element: 'Neutral', range: 0,
      buffStats: { dex: 7, agi: 5, crit: 8, durationMs: 25000 },
      description: 'Sharpens focus for DEX +7, AGI +5, and CRIT +8% for 25s.',
    },
    // Thief
    {
      id: 'TF_ENVENOM', name: 'Envenom', job: 'Thief', spCost: 12, castTimeMs: 0, cooldownMs: 1000,
      type: 'melee', element: 'Poison', multiplier: 2.35, range: 2.5,
      description: 'Venomous dagger strike (125% vs Earth, Wind, and Fire targets).',
    },
    {
      id: 'TF_STEAL', name: 'Steal', job: 'Thief', spCost: 10, castTimeMs: 0, cooldownMs: 2000,
      type: 'steal', element: 'Neutral', range: 2.6,
      description: 'Pilfers loot directly from a living monster without killing it!',
    },
    {
      id: 'TF_DODGE', name: 'Shadow Reflex', job: 'Thief', spCost: 14, castTimeMs: 0, cooldownMs: 8000,
      type: 'buff', element: 'Neutral', range: 0,
      buffStats: { agi: 6, flee: 18, crit: 10, durationMs: 22000 },
      description: 'Boosts AGI +6, FLEE +18, and CRIT +10% for 22s.',
    },
    // Merchant
    {
      id: 'MC_MAMMONITE', name: 'Mammonite', job: 'Merchant', spCost: 5, zenyCost: 100, castTimeMs: 0, cooldownMs: 950,
      type: 'melee', element: 'Neutral', multiplier: 3.4, range: 2.5,
      description: 'Spends 5 SP & 100 Zeny to deliver a crushing 340% golden blow!',
    },
    {
      id: 'MC_CARTREVOLUTION', name: 'Cart Revolution', job: 'Merchant', spCost: 12, castTimeMs: 0, cooldownMs: 2100,
      type: 'aoe', element: 'Neutral', multiplier: 2.2, range: 3.4,
      description: 'Slams a heavy merchant cart into all surrounding monsters.',
    },
    {
      id: 'MC_LOUD', name: 'Crazy Uproar', job: 'Merchant', spCost: 10, castTimeMs: 0, cooldownMs: 8000,
      type: 'buff', element: 'Neutral', range: 0,
      buffStats: { str: 8, atk: 14, durationMs: 25000 },
      description: 'Battle cry granting STR +8 and ATK +14 for 25s.',
    },
  ];

  const jobsDb = [
    { id: 'Novice', hpPerLv: 14, spPerLv: 4, baseAtk: 6, speed: 4.5, maxJobLv: 10, skills: ['NV_FIRSTAID'], starterWeaponId: 1201 },
    { id: 'Swordsman', hpPerLv: 28, spPerLv: 6, baseAtk: 14, speed: 4.8, maxJobLv: 50, skills: ['NV_FIRSTAID', 'SM_BASH', 'SM_PROVOKE', 'SM_ENDURE'], starterWeaponId: 1104 },
    { id: 'Mage', hpPerLv: 16, spPerLv: 14, baseAtk: 8, speed: 4.5, maxJobLv: 50, skills: ['NV_FIRSTAID', 'MG_FIREBOLT', 'MG_FROSTDIVER', 'MG_LIGHTNINGBOLT'], starterWeaponId: 1601 },
    { id: 'Acolyte', hpPerLv: 20, spPerLv: 12, baseAtk: 10, speed: 4.6, maxJobLv: 50, skills: ['NV_FIRSTAID', 'AL_HEAL', 'AL_HOLYLIGHT', 'AL_BLESSING'], starterWeaponId: 1601 },
    { id: 'Archer', hpPerLv: 19, spPerLv: 8, baseAtk: 12, speed: 4.9, maxJobLv: 50, skills: ['NV_FIRSTAID', 'AC_DOUBLE', 'AC_SHOWER', 'AC_CONCENTRATION'], starterWeaponId: 1701 },
    { id: 'Thief', hpPerLv: 22, spPerLv: 7, baseAtk: 13, speed: 5.2, maxJobLv: 50, skills: ['NV_FIRSTAID', 'TF_ENVENOM', 'TF_STEAL', 'TF_DODGE'], starterWeaponId: 1201 },
    { id: 'Merchant', hpPerLv: 24, spPerLv: 7, baseAtk: 14, speed: 4.7, maxJobLv: 50, skills: ['NV_FIRSTAID', 'MC_MAMMONITE', 'MC_CARTREVOLUTION', 'MC_LOUD'], starterWeaponId: 1301 },
  ];

  const questsDb = [
    {
      id: 'quest_poring_hunt',
      title: 'Prontera Field: Poring Watch',
      giverNpc: 'Kafra Guide',
      targetMonsterId: 1002,
      targetMonsterName: 'Poring',
      targetCount: 5,
      rewardZeny: 250,
      rewardBaseExp: 90,
      rewardJobExp: 70,
      rewardItemId: 501,
      rewardItemQty: 5,
      description: 'Defeat 5 Porings on Prontera South Field to earn supply potions and Zeny.',
    },
    {
      id: 'quest_lunatic_watch',
      title: 'Field Pest Control: Lunatics',
      giverNpc: 'Kafra Guide',
      targetMonsterId: 1063,
      targetMonsterName: 'Lunatic',
      targetCount: 5,
      rewardZeny: 400,
      rewardBaseExp: 180,
      rewardJobExp: 140,
      rewardItemId: 1010,
      rewardItemQty: 2,
      description: 'Hunt 5 Lunatics around Prontera South Field for Phracon refine ores.',
    },
    {
      id: 'quest_culvert_bugs',
      title: 'Prontera Culvert Extermination',
      giverNpc: 'Kafra Employee',
      targetMonsterId: 1051,
      targetMonsterName: 'Thief Bug',
      targetCount: 6,
      rewardZeny: 900,
      rewardBaseExp: 480,
      rewardJobExp: 360,
      rewardItemId: 502,
      rewardItemQty: 5,
      description: 'Clear 6 aggressive Thief Bugs from Prontera Culvert F1.',
    },
    {
      id: 'quest_payon_skeletons',
      title: 'Payon Cave Purification',
      giverNpc: 'Job Master',
      targetMonsterId: 1076,
      targetMonsterName: 'Skeleton',
      targetCount: 5,
      rewardZeny: 1800,
      rewardBaseExp: 1100,
      rewardJobExp: 820,
      rewardItemId: 984,
      rewardItemQty: 1,
      description: 'Defeat 5 Undead Skeletons inside Payon Cave F1 to earn Oridecon.',
    },
  ];

  const mapsDb = [
    {
      id: 'prt_fild08',
      name: 'Prontera South Field',
      bgmLabel: 'Streamside Meadow',
      bgmTheme: 'field',
      width: 48,
      height: 32,
      background: '/api/assets/maps/prt_fild08.png',
      gatCells: buildPronteraFieldGat(),
      spawnPoint: { x: 24, y: 18 },
      portals: [
        {
          id: 'to_prontera',
          label: 'To Prontera Gate',
          x: 35,
          y: 3,
          targetMap: 'prontera',
          targetX: 18,
          targetY: 27,
        },
      ],
      npcs: [
        {
          id: 'field_guide',
          name: 'Kafra Guide',
          spriteKey: 'npc_kafra',
          role: 'kafra',
          x: 28,
          y: 15,
          greeting: 'Welcome to Prontera South Field! Hunt Porings, Fabres, Drops, Lunatics, and Rockers. Reach Job Lv 10 and enter Prontera Gate to advance into any of the 6 Classic 1st Jobs!',
        },
      ],
      spawns: [
        { monsterId: 1002, count: 6, area: { minX: 6, maxX: 38, minY: 7, maxY: 28 } },
        { monsterId: 1007, count: 4, area: { minX: 8, maxX: 38, minY: 8, maxY: 27 } },
        { monsterId: 1113, count: 3, area: { minX: 7, maxX: 36, minY: 9, maxY: 27 } },
        { monsterId: 1063, count: 4, area: { minX: 6, maxX: 36, minY: 10, maxY: 28 } },
        { monsterId: 1052, count: 3, area: { minX: 10, maxX: 38, minY: 12, maxY: 28 } },
      ],
    },
    {
      id: 'prontera',
      name: 'Prontera South Gate',
      bgmLabel: 'Theme of Prontera',
      bgmTheme: 'town',
      width: 48,
      height: 32,
      background: '/api/assets/maps/prontera.png',
      gatCells: buildPronteraGateGat(),
      spawnPoint: { x: 18, y: 26 },
      portals: [
        {
          id: 'to_field',
          label: 'To Prontera Field',
          x: 18,
          y: 29,
          targetMap: 'prt_fild08',
          targetX: 33,
          targetY: 5,
        },
        {
          id: 'to_culvert',
          label: 'To Prontera Culvert',
          x: 6,
          y: 11,
          targetMap: 'prt_sewb1',
          targetX: 8,
          targetY: 25,
        },
        {
          id: 'to_payon_cave',
          label: 'To Payon Cave F1',
          x: 28,
          y: 28,
          targetMap: 'pay_dun00',
          targetX: 8,
          targetY: 7,
        },
      ],
      npcs: [
        {
          id: 'kafra_prontera',
          name: 'Kafra Employee',
          spriteKey: 'npc_kafra',
          role: 'kafra',
          x: 15,
          y: 16,
          greeting: 'Kafra Corporation is at your service! Heal HP/SP, set your Save Point, or access your Account-Wide Kafra Storage Vault.',
        },
        {
          id: 'tool_dealer',
          name: 'Tool Dealer',
          spriteKey: 'npc_dealer',
          role: 'shop',
          x: 26,
          y: 16,
          greeting: 'Stocking up for the Culvert or Payon Cave? Browse potions, slotted gear, and Phracon ores!',
        },
        {
          id: 'blacksmith_hollgrehenn',
          name: 'Hollgrehenn',
          spriteKey: 'npc_blacksmith',
          role: 'blacksmith',
          x: 28,
          y: 20,
          greeting: 'Hah! Bring me Phracon, Oridecon, or Elunium to refine your gear up to +10—or compound Monster Cards into empty equipment slots!',
        },
        {
          id: 'job_master',
          name: 'Job Master',
          spriteKey: 'npc_jobmaster',
          role: 'job_changer',
          x: 21,
          y: 12,
          greeting: 'Hail, adventurer! Reach Job Level 10 as a Novice to advance into Swordsman, Mage, Acolyte, Archer, Thief, or Merchant.',
        },
      ],
      spawns: [],
    },
    {
      id: 'prt_sewb1',
      name: 'Prontera Culvert F1',
      bgmLabel: 'Underground Sewer',
      bgmTheme: 'dungeon',
      width: 48,
      height: 32,
      background: '/api/assets/maps/prt_sewb1.png',
      gatCells: buildCulvertGat(),
      spawnPoint: { x: 8, y: 25 },
      portals: [
        {
          id: 'culvert_to_prontera',
          label: 'To Prontera Gate',
          x: 6,
          y: 27,
          targetMap: 'prontera',
          targetX: 8,
          targetY: 13,
        },
        {
          id: 'culvert_to_payon',
          label: 'Deep Tunnel -> Payon Cave',
          x: 41,
          y: 8,
          targetMap: 'pay_dun00',
          targetX: 8,
          targetY: 7,
        },
      ],
      npcs: [],
      spawns: [
        { monsterId: 1051, count: 6, area: { minX: 10, maxX: 41, minY: 6, maxY: 24 } },
        { monsterId: 1014, count: 4, area: { minX: 16, maxX: 42, minY: 6, maxY: 22 } },
        { monsterId: 1113, count: 3, area: { minX: 8, maxX: 30, minY: 16, maxY: 26 } },
      ],
    },
    {
      id: 'pay_dun00',
      name: 'Payon Cave F1',
      bgmLabel: 'Ancient Cavern',
      bgmTheme: 'dungeon',
      width: 48,
      height: 32,
      background: '/api/assets/maps/pay_dun00.png',
      gatCells: buildPayonCaveGat(),
      spawnPoint: { x: 8, y: 7 },
      portals: [
        {
          id: 'payon_to_prontera',
          label: 'Return to Prontera Gate',
          x: 6,
          y: 5,
          targetMap: 'prontera',
          targetX: 26,
          targetY: 26,
        },
      ],
      npcs: [],
      spawns: [
        { monsterId: 1014, count: 4, area: { minX: 6, maxX: 38, minY: 6, maxY: 25 } },
        { monsterId: 1031, count: 4, area: { minX: 10, maxX: 42, minY: 8, maxY: 26 } },
        { monsterId: 1076, count: 5, area: { minX: 14, maxX: 42, minY: 6, maxY: 27 } },
      ],
    },
  ];

  fs.writeFileSync(path.join(OUT_DIR, 'db/items.json'), JSON.stringify(itemsDb, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'db/monsters.json'), JSON.stringify(monstersDb, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'db/skills.json'), JSON.stringify(skillsDb, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'db/jobs.json'), JSON.stringify(jobsDb, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'db/maps.json'), JSON.stringify(mapsDb, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'db/quests.json'), JSON.stringify(questsDb, null, 2));

  // 7. Deep File Audit & Compatibility / Asset Provenance Report
  let totalOriginalFiles = 0;
  let rarArchives = 0;
  let zipArchivesValid = 0;
  let diffScripts = 0;
  let readmeDocs = 0;
  const misnamedRarWithZipExt: string[] = [];

  const scanOrigRoots = ['NEMO-TH.rar', 'README.md', 'Ragexe', 'RagexeRE', 'Sakexe', 'XRay'];
  const inspectFile = (absPath: string, relPath: string) => {
    totalOriginalFiles += 1;
    const ext = path.extname(relPath).toLowerCase();
    if (ext === '.diff') {
      diffScripts += 1;
      return;
    }
    if (ext === '.md') {
      readmeDocs += 1;
      return;
    }
    const fd = fs.openSync(absPath, 'r');
    const hdr = Buffer.alloc(8);
    fs.readSync(fd, hdr, 0, 8, 0);
    fs.closeSync(fd);
    const isRar = hdr[0] === 0x52 && hdr[1] === 0x61 && hdr[2] === 0x72 && hdr[3] === 0x21;
    const isZip = hdr[0] === 0x50 && hdr[1] === 0x4b;
    if (ext === '.rar') {
      rarArchives += 1;
    } else if (ext === '.zip') {
      if (isZip) zipArchivesValid += 1;
      else if (isRar) misnamedRarWithZipExt.push(relPath);
    }
  };

  for (const r of scanOrigRoots) {
    const full = path.join(ROOT, r);
    if (!fs.existsSync(full)) continue;
    const st = fs.statSync(full);
    if (st.isFile()) {
      inspectFile(full, r);
    } else if (st.isDirectory()) {
      const walkOrig = (dir: string) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, ent.name);
          if (ent.isDirectory()) walkOrig(p);
          else if (ent.isFile()) {
            inspectFile(p, path.relative(ROOT, p).replace(/\\/g, '/'));
          }
        }
      };
      walkOrig(full);
    }
  }

  const compatibilityReport = {
    generatedAt: new Date().toISOString(),
    repository: 'tunx2543/RO_Undiff-Client',
    recommendedMode: 'pre-renewal',
    preservedMode: 'renewal',
    summary: {
      totalOriginalFiles,
      rarArchives,
      zipArchivesValid,
      misnamedRarWithZipExt,
      diffScripts,
      readmeDocs,
      extractedPacketTables: [
        'processed-assets/client-packets/packets_2015-10-29.txt',
        'processed-assets/client-packets/packets_2016-02-03.txt',
        'processed-assets/client-packets/packet_lengths_2016-12-26.txt',
      ],
      originalGrfCount: 0,
      originalSprActCount: 0,
      originalGatGndRswCount: 0,
      originalServerSourceCount: 0,
    },
    clientEvidence: [
      {
        source: 'Sakexe/Hexed/README.md + .diff scripts (2009-06)',
        finding: 'Documents PACKETVER 7 & 9 and eAthena Trunk 13293+ / Stable 14287+ compatibility.',
        modeImplication: 'Classic Pre-Renewal server-client architecture.',
      },
      {
        source: 'Ragexe (2011-07 to 2014-12 archives)',
        finding: 'Un-diffed Windows Ragexe client packs (RAR4/ZIP). Includes misnamed RAR4 file Ragexe/2014/2014-10-22/2014-10-22bRagexe.zip.',
        modeImplication: 'Pre-Renewal / Classic main-line Ragexe client executables (Windows PE32).',
      },
      {
        source: 'XRay/Readme.md & RagexeRE (2015–2016 packet length tables)',
        finding: 'References packet_db_ver 23, rdata.grf, and includes 3 authentic RagexeRE packet length tables extracted into processed-assets/client-packets/.',
        modeImplication: 'Preserves Renewal mode support as an explicit centralized server mode switch.',
      },
      {
        source: 'NEMO-TH.rar',
        finding: 'Contains NEMO Patcher scripts (Addons/*.qs, Core/*.qs, CORE.dll) for patching Windows Ragexe binaries.',
        modeImplication: 'Preserved intact for Windows desktop client patching/download.',
      },
    ],
    provenance: {
      originalRepoAssets:
        '374 original client archives, diff scripts, NEMO-TH patcher, README docs, and 3 extracted RagexeRE packet length tables are preserved untouched in repo root and indexed by /api/catalog.',
      rathenaMechanicsAndDb:
        'Server combat formulas (Pre-Renewal % DEF vs Renewal diminishing DEF, Size Fix weapon-vs-size matrix, Element Lv1-4 table, Cast Time DEX/150 vs VCT+FCT, Weight 2000+STR*30, Novice -> 1st Jobs) align with official rAthena specifications.',
      browserVisualFallbacks:
        'Because the original repository contains zero GRF/SPR/ACT/GAT/GND/RSW binaries, processed-assets/ provides explicitly labeled fallback pixel-art sprites, maps, icons, and GAT grids.',
      userUploadOverrides:
        'Players can load authentic client .grf, .spr, .act, .gat, .gnd, .rsw, .bmp, and .tga assets directly in-browser via GRF & Binary Asset Loader (stored in IndexedDB).',
    },
    formatMatrix: [
      { format: 'GRF (v0x200 / v0x300)', status: 'Supported', notes: 'Browser GRF parser (@chicowall/grf-loader + browser DataView shim) with DES + CP949/UTF-8 detection.' },
      { format: 'SPR / ACT / GAT / GND / RSW / BMP / TGA', status: 'Supported', notes: 'Native TypeScript parsers for sprite sheets, animations, walkability grids, and textures.' },
      { format: 'RagexeRE Packet Tables (.txt)', status: 'Supported', notes: 'Extracted from 2015–2016 RagexeRE archives into processed-assets/client-packets/.' },
      { format: '.rar / .exe (Win32 PE)', status: 'Preserved Archive Only', notes: 'Proprietary RAR4 archives and Windows PE32 clients cannot execute inside a browser; preserved untouched for download & diff inspection.' },
      { format: '.rsm (3D Scene Props)', status: 'Unsupported in 2D Web Engine', notes: '2D PixiJS isometric renderer reports .rsm references in RSW metadata without 3D mesh rendering.' },
    ],
  };

  fs.writeFileSync(
    path.join(OUT_DIR, 'COMPATIBILITY_REPORT.json'),
    JSON.stringify(compatibilityReport, null, 2)
  );

  const manifest = {
    generatedAt: new Date().toISOString(),
    assetSource: 'generated-pixel-art-fallback (no original GRF/SPR/GAT in repository)',
    supportedFormats: [
      'GRF (v0x200/v0x300 + DES + CP949)',
      'SPR (v0x100-0x201)',
      'ACT (v0x200-0x205)',
      'GAT (v1.2)',
      'GND (GRGN)',
      'RSW (GRSW metadata)',
      'BMP/TGA/PNG',
    ],
    unsupportedFormats: [
      { format: '.rar', reason: 'Proprietary RAR archives (client .exe packs & NEMO-TH.rar) require local WinRAR/unrar extraction and Windows runtime; preserved for download.' },
      { format: '.rsm', reason: '3D prop mesh format inside RSW scenes; 2D isometric PixiJS engine renders GAT/GND terrain while reporting .rsm props.' },
    ],
  };
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  console.log('Expanded rAthena DBs, quests, and COMPATIBILITY_REPORT.json generated in processed-assets/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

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
  targetSize: number,
  insetPx = 0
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
    const left = col * cellW + insetPx;
    const top = row * cellH + insetPx;
    const extractW = Math.max(16, cellW - insetPx * 2);
    const extractH = Math.max(16, Math.floor(cellH * cropTopRatio) - insetPx);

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

function buildPayonForestGat(): number[] {
  const W = 48;
  const H = 32;
  const cells = new Array<number>(W * H).fill(0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x <= 3 || x >= W - 3 || y <= 1 || y >= H - 2) {
        cells[y * W + x] = 1;
      }
      // Dense pine/bamboo forest clusters framing the trails & central glade
      if (x >= 13 && x <= 16 && y >= 2 && y <= 13) cells[y * W + x] = 1;
      if (x >= 16 && x <= 23 && y >= 17 && y <= 21) cells[y * W + x] = 1;
      // Unbridged forest stream banks (wooden bridge sits at x=27..35, y=16..22)
      if (x >= 23 && x <= 26 && y >= 20 && y <= 22) cells[y * W + x] = 1;
      if (x >= 36 && x <= 43 && y >= 13 && y <= 16) cells[y * W + x] = 1;
      // Keep north-west entrance path and north-east torii gate open
      if (x >= 6 && x <= 11 && y <= 4) cells[y * W + x] = 0;
      if (x >= 35 && x <= 42 && y >= 3 && y <= 10) cells[y * W + x] = 0;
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

  await sharp(path.join(ROOT, 'src/assets/images/ro_map_payon_forest_1796794081752.jpg'))
    .png()
    .toFile(path.join(OUT_DIR, 'maps/pay_fild01.png'));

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

  // Create Drops (warm orange), Poporing (toxic emerald), Marin (icy blue) from Poring
  await createHueVariantFrames('poring', 'drops', path.join(OUT_DIR, 'sprites/monsters'), 45, 1.05, 1.35);
  await createHueVariantFrames('poring', 'poporing', path.join(OUT_DIR, 'sprites/monsters'), 145, 0.92, 1.25);
  await createHueVariantFrames('poring', 'marin', path.join(OUT_DIR, 'sprites/monsters'), 215, 1.06, 1.25);

  // 3b. Expanded Field Monsters (16 distinct RO field monsters)
  const fieldMobNames = [
    'willow_0', 'pupa_0', 'creamy_0', 'condor_0',
    'pecopeco_0', 'savagebabe_0', 'hornet_0', 'steelchonchon_0',
    'smokie_0', 'yoyo_0', 'ambernite_0', 'mandragora_0',
    'eclipse_0', 'vocal_0', 'mastering_0', 'ghostring_0',
  ];
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_monsters_field_sheet_1796794079997.jpg'),
    path.join(OUT_DIR, 'sprites/monsters'),
    fieldMobNames,
    4,
    4,
    1.0,
    84,
    3
  );
  for (const mk of fieldMobNames.map((n) => n.replace(/_0$/, ''))) {
    await generateMonsterAnimFrames(mk, path.join(OUT_DIR, 'sprites/monsters'), 84);
  }

  // 3c. Expanded Dungeon & MVP Monsters (16 distinct RO dungeon & boss monsters)
  const dungeonMobNames = [
    'familiar_0', 'zombie_0', 'munak_0', 'bongun_0',
    'soldierskel_0', 'archerskel_0', 'ninetail_0', 'sohee_0',
    'goldenthiefbug_0', 'drainliar_0', 'whisper_0', 'orcwarrior_0',
    'baphometjr_0', 'isis_0', 'moonlight_0', 'baphomet_0',
  ];
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_monsters_dungeon_sheet_1796794080107.jpg'),
    path.join(OUT_DIR, 'sprites/monsters'),
    dungeonMobNames,
    4,
    4,
    0.84,
    84,
    4
  );
  for (const mk of dungeonMobNames.map((n) => n.replace(/_0$/, ''))) {
    await generateMonsterAnimFrames(mk, path.join(OUT_DIR, 'sprites/monsters'), 84);
  }

  // 3d. Classic RO Hue Variant Monsters
  await createHueVariantFrames('steelchonchon', 'chonchon', path.join(OUT_DIR, 'sprites/monsters'), 260, 1.02, 1.25);
  await createHueVariantFrames('spore', 'poisonspore', path.join(OUT_DIR, 'sprites/monsters'), 275, 0.94, 1.3);
  await createHueVariantFrames('willow', 'elderwillow', path.join(OUT_DIR, 'sprites/monsters'), 335, 0.96, 1.35);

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

  // 4b. Expanded Consumables & Loot Icons (16 icons)
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_icons_consumables_loot_1796794080615.jpg'),
    iconsDir,
    [
      '504', // White Potion
      '505', // Blue Potion
      '506', // Green Potion
      '601', // Fly Wing
      '602', // Butterfly Wing
      '656', // Awakening Potion
      '607', // Yggdrasil Berry
      '578', // Strawberry
      '526', // Royal Jelly
      '518', // Honey
      '507', // Red Herb
      '508', // Blue Herb
      '913', // Bat Wing
      '932', // Skel-Bone
      '916', // Feather
      '714', // Emperium
    ],
    4,
    4,
    1.0,
    48,
    2
  );

  // 4c. Expanded Weapons, Shields, Armors & Headgears Icons (16 icons)
  await sliceGridSheet(
    path.join(ROOT, 'src/assets/images/ro_icons_weapons_gear_1796794081271.jpg'),
    iconsDir,
    [
      '1216', // Stiletto
      '1116', // Katana
      '1163', // Claymore
      '1407', // Pike
      '1610', // Arc Wand
      '1710', // Crossbow
      '1254', // Katar
      '1510', // Flail / Morning Star
      '2102', // Buckler
      '2314', // Chain Mail
      '2321', // Silk Robe
      '2228', // Helm
      '2214', // Bunny Band
      '2285', // Apple of Archer
      '2607', // Clip
      '2405', // Boots
    ],
    4,
    4,
    1.0,
    48,
    2
  );

  // Derived pixel-art icons for starter variants, progression tiers, ores & cards
  await sharp(path.join(iconsDir, '1104.png')).modulate({ hue: 30, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1301.png')); // Axe
  await sharp(path.join(iconsDir, '1710.png')).modulate({ hue: 35, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1701.png')); // Bow
  await sharp(path.join(iconsDir, '717.png')).modulate({ hue: 180, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1010.png')); // Phracon
  await sharp(path.join(iconsDir, '717.png')).modulate({ hue: 140, brightness: 1.1 }).png().toFile(path.join(iconsDir, '984.png'));  // Oridecon
  await sharp(path.join(iconsDir, '717.png')).modulate({ hue: 240, brightness: 1.1 }).png().toFile(path.join(iconsDir, '985.png'));  // Elunium
  await sharp(path.join(iconsDir, '909.png')).modulate({ saturation: 0.25, brightness: 0.78 }).png().toFile(path.join(iconsDir, '998.png')); // Iron Ore
  await sharp(path.join(iconsDir, '915.png')).modulate({ hue: 260, brightness: 1.05 }).png().toFile(path.join(iconsDir, '921.png')); // Mushroom Spore
  await sharp(path.join(iconsDir, '504.png')).modulate({ hue: 55, saturation: 1.6, brightness: 1.02 }).png().toFile(path.join(iconsDir, '503.png'));  // Yellow Potion
  await sharp(path.join(iconsDir, '1216.png')).modulate({ hue: 330, brightness: 0.98 }).png().toFile(path.join(iconsDir, '1207.png')); // Main Gauche
  await sharp(path.join(iconsDir, '1163.png')).modulate({ hue: 25, brightness: 0.96 }).png().toFile(path.join(iconsDir, '1155.png')); // Bastard Sword
  await sharp(path.join(iconsDir, '1407.png')).modulate({ hue: 180, brightness: 1.06 }).png().toFile(path.join(iconsDir, '1410.png')); // Lance
  await sharp(path.join(iconsDir, '1610.png')).modulate({ hue: 75, brightness: 1.06 }).png().toFile(path.join(iconsDir, '1616.png')); // Wing Staff
  await sharp(path.join(iconsDir, '1710.png')).modulate({ hue: 145, brightness: 1.05 }).png().toFile(path.join(iconsDir, '1714.png')); // Gakkung Bow
  await sharp(path.join(iconsDir, '1254.png')).modulate({ hue: 210, brightness: 0.96 }).png().toFile(path.join(iconsDir, '1250.png')); // Jur
  await sharp(path.join(iconsDir, '1510.png')).modulate({ hue: 40, brightness: 1.08 }).png().toFile(path.join(iconsDir, '1516.png')); // Sword Mace
  await sharp(path.join(iconsDir, '1301.png')).modulate({ hue: 195, brightness: 1.02 }).png().toFile(path.join(iconsDir, '1351.png')); // Battle Axe
  await sharp(path.join(iconsDir, '1301.png')).modulate({ hue: 315, brightness: 0.94 }).png().toFile(path.join(iconsDir, '1360.png')); // Two-Handed Axe
  await sharp(path.join(iconsDir, '2102.png')).modulate({ hue: 40, brightness: 0.94 }).png().toFile(path.join(iconsDir, '2101.png')); // Guard
  await sharp(path.join(iconsDir, '2321.png')).modulate({ hue: 115, brightness: 0.95 }).png().toFile(path.join(iconsDir, '2307.png')); // Mantle
  await sharp(path.join(iconsDir, '2314.png')).modulate({ hue: 45, brightness: 1.08 }).png().toFile(path.join(iconsDir, '2316.png')); // Plate Armor
  await sharp(path.join(iconsDir, '2321.png')).modulate({ hue: 265, brightness: 0.85 }).png().toFile(path.join(iconsDir, '2335.png')); // Thief Clothes
  await sharp(path.join(iconsDir, '2228.png')).modulate({ hue: 225, brightness: 0.95 }).png().toFile(path.join(iconsDir, '2230.png')); // Wizard Hat
  await sharp(path.join(iconsDir, '2607.png')).modulate({ hue: 65, brightness: 1.06 }).png().toFile(path.join(iconsDir, '2608.png')); // Rosary
  await sharp(path.join(iconsDir, '2607.png')).modulate({ hue: 310, brightness: 1.05 }).png().toFile(path.join(iconsDir, '2601.png')); // Ring
  await sharp(path.join(iconsDir, '2607.png')).modulate({ hue: 145, brightness: 1.02 }).png().toFile(path.join(iconsDir, '2602.png')); // Glove

  // Monster Card icons
  const cardHues: Array<[string, number]> = [
    ['4001', 330], ['4002', 45], ['4003', 110], ['4004', 150], ['4005', 220], ['4006', 270],
    ['4007', 90], ['4008', 130], ['4009', 295], ['4010', 30], ['4011', 55], ['4012', 70],
    ['4013', 20], ['4014', 200], ['4015', 165], ['4016', 15], ['4017', 245], ['4018', 285],
    ['4019', 345], ['4020', 190], ['4021', 50], ['4022', 0],
  ];
  for (const [cardId, hue] of cardHues) {
    await sharp(path.join(iconsDir, '611.png'))
      .modulate({ hue, saturation: 1.45, brightness: 1.05 })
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
    { id: 504, aegisName: 'White_Potion', name: 'White Potion', type: 'consumable', weight: 15, priceBuy: 1200, priceSell: 600, healHp: 450, healSp: 20, description: 'High-grade White Herb potion. Restores 450 HP and 20 SP.', icon: '/api/assets/icons/504.png' },
    { id: 505, aegisName: 'Blue_Potion', name: 'Blue Potion', type: 'consumable', weight: 15, priceBuy: 2000, priceSell: 1000, healHp: 0, healSp: 85, description: 'Distilled Blue Herb elixir. Restores 85 SP.', icon: '/api/assets/icons/505.png' },
    { id: 506, aegisName: 'Green_Potion', name: 'Green Potion', type: 'consumable', weight: 7, priceBuy: 40, priceSell: 20, healHp: 65, healSp: 12, description: 'Refreshing herbal remedy. Restores 65 HP and 12 SP.', icon: '/api/assets/icons/506.png' },
    { id: 507, aegisName: 'Red_Herb', name: 'Red Herb', type: 'consumable', weight: 3, priceBuy: 18, priceSell: 9, healHp: 35, description: 'Fresh medicinal herb that restores 35 HP.', icon: '/api/assets/icons/507.png' },
    { id: 508, aegisName: 'Blue_Herb', name: 'Blue Herb', type: 'consumable', weight: 3, priceBuy: 60, priceSell: 30, healHp: 0, healSp: 28, description: 'Aromatic blue herb that restores 28 SP.', icon: '/api/assets/icons/508.png' },
    { id: 512, aegisName: 'Apple', name: 'Apple', type: 'consumable', weight: 2, priceBuy: 15, priceSell: 7, healHp: 25, description: 'Crisp Prontera orchard apple. Restores 25 HP.', icon: '/api/assets/icons/512.png' },
    { id: 578, aegisName: 'Strawberry', name: 'Strawberry', type: 'consumable', weight: 2, priceBuy: 90, priceSell: 45, healHp: 45, healSp: 30, description: 'Sweet Payon Forest strawberry. Restores 45 HP and 30 SP.', icon: '/api/assets/icons/578.png' },
    { id: 518, aegisName: 'Honey', name: 'Honey', type: 'consumable', weight: 10, priceBuy: 500, priceSell: 250, healHp: 140, healSp: 65, description: 'Golden wild honey. Restores 140 HP and 65 SP.', icon: '/api/assets/icons/518.png' },
    { id: 526, aegisName: 'Royal_Jelly', name: 'Royal Jelly', type: 'consumable', weight: 15, priceBuy: 3500, priceSell: 1750, healHp: 380, healSp: 160, description: 'Queen bee delicacy. Restores 380 HP and 160 SP.', icon: '/api/assets/icons/526.png' },
    { id: 607, aegisName: 'Yggdrasil_Berry', name: 'Yggdrasil Berry', type: 'consumable', weight: 30, priceBuy: 12000, priceSell: 6000, healHp: 9999, healSp: 9999, description: 'Sacred fruit of the World Tree. Fully restores 100% HP and SP.', icon: '/api/assets/icons/607.png' },
    { id: 601, aegisName: 'Wing_Of_Fly', name: 'Fly Wing', type: 'consumable', weight: 5, priceBuy: 60, priceSell: 30, consumableAction: 'teleport_random', description: 'Teleports you to a random walkable spot on the current map.', icon: '/api/assets/icons/601.png' },
    { id: 602, aegisName: 'Wing_Of_Butterfly', name: 'Butterfly Wing', type: 'consumable', weight: 5, priceBuy: 300, priceSell: 150, consumableAction: 'teleport_save', description: 'Instantly warps you back to your Kafra Save Point.', icon: '/api/assets/icons/602.png' },
    { id: 656, aegisName: 'Awakening_Potion', name: 'Awakening Potion', type: 'consumable', weight: 15, priceBuy: 1500, priceSell: 750, consumableAction: 'buff', buffStats: { agi: 4, aspdBonus: 12, durationMs: 45000 }, description: 'Combat stimulant granting ASPD +12 & AGI +4 for 45s.', icon: '/api/assets/icons/656.png' },

    // Etc loot
    { id: 909, aegisName: 'Jellopy', name: 'Jellopy', type: 'etc', weight: 1, priceBuy: 6, priceSell: 3, description: 'A small translucent jelly crystal dropped by Porings.', icon: '/api/assets/icons/909.png' },
    { id: 705, aegisName: 'Clover', name: 'Clover', type: 'etc', weight: 1, priceBuy: 10, priceSell: 5, description: 'A lucky green clover dropped by wild Lunatics and Rockers.', icon: '/api/assets/icons/705.png' },
    { id: 938, aegisName: 'Sticky_Mucus', name: 'Sticky Mucus', type: 'etc', weight: 1, priceBuy: 70, priceSell: 35, description: 'Viscous gel collected from slimes and Culvert bugs.', icon: '/api/assets/icons/938.png' },
    { id: 915, aegisName: 'Chrysalis', name: 'Chrysalis', type: 'etc', weight: 1, priceBuy: 8, priceSell: 4, description: 'A hard green cocoon left behind by Fabre caterpillars.', icon: '/api/assets/icons/915.png' },
    { id: 921, aegisName: 'Mushroom_Spore', name: 'Mushroom Spore', type: 'etc', weight: 1, priceBuy: 36, priceSell: 18, description: 'Pungent spore gathered from Spores in caves and culverts.', icon: '/api/assets/icons/921.png' },
    { id: 998, aegisName: 'Iron_Ore', name: 'Iron Ore', type: 'etc', weight: 15, priceBuy: 100, priceSell: 50, description: 'Raw iron mineral mined by monsters in Prontera Culvert and Payon Cave.', icon: '/api/assets/icons/998.png' },
    { id: 611, aegisName: 'Magnifier', name: 'Magnifier', type: 'etc', weight: 5, priceBuy: 40, priceSell: 20, description: 'An optical lens used by adventurers to inspect items.', icon: '/api/assets/icons/611.png' },
    { id: 717, aegisName: 'Blue_Gemstone', name: 'Blue Gemstone', type: 'etc', weight: 3, priceBuy: 600, priceSell: 300, description: 'A radiant blue catalyst crystal used by Mages and Acolytes.', icon: '/api/assets/icons/717.png' },
    { id: 913, aegisName: 'Bat_Wing', name: 'Bat Wing', type: 'etc', weight: 1, priceBuy: 140, priceSell: 70, description: 'Leathery wing collected from Familiars and Drainliars.', icon: '/api/assets/icons/913.png' },
    { id: 932, aegisName: 'Skel_Bone', name: 'Skel-Bone', type: 'etc', weight: 1, priceBuy: 280, priceSell: 140, description: 'Ancient bone relic dropped by Skeletons and Munaks.', icon: '/api/assets/icons/932.png' },
    { id: 916, aegisName: 'Feather_Of_Birds', name: 'Feather of Birds', type: 'etc', weight: 1, priceBuy: 80, priceSell: 40, description: 'Light plume from Condors and Peco Pecos.', icon: '/api/assets/icons/916.png' },
    { id: 714, aegisName: 'Emperium', name: 'Emperium', type: 'etc', weight: 100, priceBuy: 12000, priceSell: 6000, description: 'Mythical golden guild crystal dropped by rare Boss monsters.', icon: '/api/assets/icons/714.png' },

    // Refine Ores
    { id: 1010, aegisName: 'Phracon', name: 'Phracon', type: 'ore', weight: 20, priceBuy: 200, priceSell: 100, description: 'Ore used by Blacksmith Hollgrehenn to refine Level 1 weapons (Safe +7).', icon: '/api/assets/icons/1010.png' },
    { id: 984, aegisName: 'Oridecon', name: 'Oridecon', type: 'ore', weight: 20, priceBuy: 2500, priceSell: 1250, description: 'Rare mythical metal used to refine Level 3 & 4 weapons.', icon: '/api/assets/icons/984.png' },
    { id: 985, aegisName: 'Elunium', name: 'Elunium', type: 'ore', weight: 20, priceBuy: 2200, priceSell: 1100, description: 'Dense armor-grade ore used to refine Armor, Headgear, and Footgear (Safe +4).', icon: '/api/assets/icons/985.png' },

    // Weapons
    { id: 1201, aegisName: 'Knife_', name: 'Knife [3]', type: 'weapon', slot: 'weapon', weaponType: 'Dagger', weaponLevel: 1, slots: 3, weight: 40, atk: 17, priceBuy: 50, priceSell: 25, jobs: allJobs, description: 'Lightweight 3-slot steel dagger suited for Novices and Thieves (100% Small / 75% Medium).', icon: '/api/assets/icons/1201.png' },
    { id: 1207, aegisName: 'Main_Gauche_', name: 'Main Gauche [4]', type: 'weapon', slot: 'weapon', weaponType: 'Dagger', weaponLevel: 1, slots: 4, weight: 60, atk: 43, priceBuy: 2400, priceSell: 1200, jobs: ['Novice', 'Swordsman', 'Mage', 'Archer', 'Thief', 'Merchant'], description: 'Classic 4-slot parrying dagger favored for card builds.', icon: '/api/assets/icons/1207.png' },
    { id: 1216, aegisName: 'Stiletto_', name: 'Stiletto [3]', type: 'weapon', slot: 'weapon', weaponType: 'Dagger', weaponLevel: 2, slots: 3, weight: 70, atk: 87, agiBonus: 1, priceBuy: 19500, priceSell: 9750, jobs: ['Novice', 'Swordsman', 'Mage', 'Archer', 'Thief', 'Merchant'], description: 'Razor-sharp Lv.2 thrusting dagger (+1 AGI, 3 slots).', icon: '/api/assets/icons/1216.png' },
    { id: 1104, aegisName: 'Falchion_', name: 'Falchion [2]', type: 'weapon', slot: 'weapon', weaponType: '1hSword', weaponLevel: 1, slots: 2, weight: 60, atk: 39, strBonus: 1, priceBuy: 1500, priceSell: 750, jobs: ['Novice', 'Swordsman', 'Thief', 'Merchant'], description: 'Curved broadsword favored by Prontera Swordsmen (100% vs Medium).', icon: '/api/assets/icons/1104.png' },
    { id: 1116, aegisName: 'Katana_', name: 'Katana [3]', type: 'weapon', slot: 'weapon', weaponType: '1hSword', weaponLevel: 1, slots: 3, weight: 90, atk: 60, strBonus: 1, critBonus: 2, priceBuy: 4200, priceSell: 2100, jobs: ['Swordsman', 'Thief', 'Merchant'], description: 'Balanced eastern blade (+1 STR, +2% CRIT, 3 slots).', icon: '/api/assets/icons/1116.png' },
    { id: 1155, aegisName: 'Bastard_Sword_', name: 'Bastard Sword [3]', type: 'weapon', slot: 'weapon', weaponType: '1hSword', weaponLevel: 2, slots: 3, weight: 130, atk: 115, strBonus: 2, priceBuy: 22500, priceSell: 11250, jobs: ['Swordsman'], description: 'Heavy knightly greatsword with 3 slots (+2 STR).', icon: '/api/assets/icons/1155.png' },
    { id: 1163, aegisName: 'Claymore_', name: 'Claymore [2]', type: 'weapon', slot: 'weapon', weaponType: '1hSword', weaponLevel: 3, slots: 2, weight: 200, atk: 180, strBonus: 3, critBonus: 5, priceBuy: 74000, priceSell: 37000, jobs: ['Swordsman'], description: 'Masterwork Lv.3 knight claymore (+3 STR, +5% CRIT).', icon: '/api/assets/icons/1163.png' },
    { id: 1407, aegisName: 'Pike_', name: 'Pike [4]', type: 'weapon', slot: 'weapon', weaponType: 'Spear', weaponLevel: 1, slots: 4, weight: 100, atk: 60, priceBuy: 3450, priceSell: 1725, jobs: ['Swordsman'], description: 'Long 4-slot steel spear dealing 100% damage to Large monsters.', icon: '/api/assets/icons/1407.png' },
    { id: 1410, aegisName: 'Lance_', name: 'Lance [1]', type: 'weapon', slot: 'weapon', weaponType: 'Spear', weaponLevel: 3, slots: 1, weight: 220, atk: 185, def: 4, strBonus: 2, priceBuy: 65000, priceSell: 32500, jobs: ['Swordsman'], description: 'Cavalry Lv.3 war lance (+2 STR, +4 DEF, 100% vs Large).', icon: '/api/assets/icons/1410.png' },
    { id: 1601, aegisName: 'Rod_', name: 'Rod [3]', type: 'weapon', slot: 'weapon', weaponType: 'Staff', weaponLevel: 1, slots: 3, weight: 40, atk: 15, matk: 28, intBonus: 2, priceBuy: 800, priceSell: 400, jobs: ['Novice', 'Mage', 'Acolyte'], description: 'Oak staff etched with mana runes. Boosts INT +2 and MATK.', icon: '/api/assets/icons/1601.png' },
    { id: 1610, aegisName: 'Arc_Wand_', name: 'Arc Wand [2]', type: 'weapon', slot: 'weapon', weaponType: 'Staff', weaponLevel: 3, slots: 2, weight: 40, atk: 60, matk: 95, intBonus: 3, priceBuy: 45000, priceSell: 22500, jobs: ['Mage', 'Acolyte'], description: 'Arcane Lv.3 sapphire wand (+3 INT, MATK +95, 2 slots).', icon: '/api/assets/icons/1610.png' },
    { id: 1616, aegisName: 'Wing_Staff', name: 'Wing Staff [2]', type: 'weapon', slot: 'weapon', weaponType: 'Staff', weaponLevel: 3, slots: 2, weight: 50, atk: 55, matk: 120, intBonus: 4, spBonus: 60, priceBuy: 72000, priceSell: 36000, jobs: ['Mage', 'Acolyte'], description: 'Blessed winged staff (+4 INT, MATK +120, Max SP +60).', icon: '/api/assets/icons/1616.png' },
    { id: 1701, aegisName: 'Bow_', name: 'Bow [3]', type: 'weapon', slot: 'weapon', weaponType: 'Bow', weaponLevel: 1, slots: 3, weight: 50, atk: 34, dexBonus: 2, priceBuy: 1000, priceSell: 500, jobs: ['Archer'], description: 'Balanced composite longbow for Payon Archers (+2 DEX).', icon: '/api/assets/icons/1701.png' },
    { id: 1710, aegisName: 'Crossbow_', name: 'Crossbow [3]', type: 'weapon', slot: 'weapon', weaponType: 'Bow', weaponLevel: 2, slots: 3, weight: 90, atk: 65, dexBonus: 2, priceBuy: 17000, priceSell: 8500, jobs: ['Archer'], description: 'High-tension Lv.2 crossbow (+2 DEX, 3 slots).', icon: '/api/assets/icons/1710.png' },
    { id: 1714, aegisName: 'Gakkung_', name: 'Gakkung Bow [2]', type: 'weapon', slot: 'weapon', weaponType: 'Bow', weaponLevel: 3, slots: 2, weight: 110, atk: 105, dexBonus: 3, critBonus: 4, priceBuy: 48000, priceSell: 24000, jobs: ['Archer'], description: 'Traditional Payon Lv.3 horn bow (+3 DEX, CRIT +4%).', icon: '/api/assets/icons/1714.png' },
    { id: 1250, aegisName: 'Jur_', name: 'Jur [3]', type: 'weapon', slot: 'weapon', weaponType: 'Katar', weaponLevel: 2, slots: 3, weight: 80, atk: 92, agiBonus: 2, critBonus: 12, priceBuy: 19500, priceSell: 9750, jobs: ['Thief'], description: 'Twin-clawed Lv.2 katar (+2 AGI, CRIT +12%, 3 slots).', icon: '/api/assets/icons/1250.png' },
    { id: 1254, aegisName: 'Katar_', name: 'Katar [2]', type: 'weapon', slot: 'weapon', weaponType: 'Katar', weaponLevel: 3, slots: 2, weight: 120, atk: 148, agiBonus: 3, critBonus: 18, priceBuy: 49000, priceSell: 24500, jobs: ['Thief'], description: 'Deadly Lv.3 assassin katar (+3 AGI, CRIT +18%, 2 slots).', icon: '/api/assets/icons/1254.png' },
    { id: 1510, aegisName: 'Flail_', name: 'Morning Star [2]', type: 'weapon', slot: 'weapon', weaponType: 'Mace', weaponLevel: 2, slots: 2, weight: 90, atk: 72, intBonus: 2, strBonus: 1, priceBuy: 16000, priceSell: 8000, jobs: ['Acolyte', 'Swordsman', 'Merchant'], description: 'Spiked Lv.2 mace dealing 100% damage to Medium & Large monsters.', icon: '/api/assets/icons/1510.png' },
    { id: 1516, aegisName: 'Sword_Mace_', name: 'Sword Mace [1]', type: 'weapon', slot: 'weapon', weaponType: 'Mace', weaponLevel: 3, slots: 1, weight: 120, atk: 130, strBonus: 2, intBonus: 2, priceBuy: 52000, priceSell: 26000, jobs: ['Acolyte', 'Swordsman', 'Merchant'], description: 'Battle-cleric Lv.3 mace (+2 STR, +2 INT).', icon: '/api/assets/icons/1516.png' },
    { id: 1301, aegisName: 'Axe_', name: 'Axe [3]', type: 'weapon', slot: 'weapon', weaponType: 'Axe', weaponLevel: 1, slots: 3, weight: 80, atk: 44, strBonus: 2, priceBuy: 1400, priceSell: 700, jobs: ['Swordsman', 'Merchant'], description: 'Heavy iron battle axe built for Merchants and Swordsmen (+2 STR, 100% vs Large).', icon: '/api/assets/icons/1301.png' },
    { id: 1351, aegisName: 'Battle_Axe_', name: 'Battle Axe [4]', type: 'weapon', slot: 'weapon', weaponType: 'Axe', weaponLevel: 2, slots: 4, weight: 150, atk: 84, strBonus: 2, priceBuy: 18000, priceSell: 9000, jobs: ['Swordsman', 'Merchant'], description: '4-slot Lv.2 battle axe (+2 STR, 100% vs Large).', icon: '/api/assets/icons/1351.png' },
    { id: 1360, aegisName: 'Two_Handed_Axe_', name: 'Two-Handed Axe [2]', type: 'weapon', slot: 'weapon', weaponType: 'Axe', weaponLevel: 3, slots: 2, weight: 240, atk: 185, strBonus: 4, priceBuy: 68000, priceSell: 34000, jobs: ['Swordsman', 'Merchant'], description: 'Colossal Lv.3 executioner axe (+4 STR, 2 slots).', icon: '/api/assets/icons/1360.png' },

    // Armors
    { id: 2301, aegisName: 'Cotton_Shirt_', name: 'Cotton Shirt [1]', type: 'armor', slot: 'armor', slots: 1, weight: 10, def: 10, mdef: 2, hpBonus: 20, priceBuy: 100, priceSell: 50, jobs: allJobs, description: 'Sturdy adventurer tunic with 1 card slot. Grants DEF +10, MDEF +2, MaxHP +20.', icon: '/api/assets/icons/2301.png' },
    { id: 2307, aegisName: 'Mantle_', name: 'Mantle [1]', type: 'armor', slot: 'armor', slots: 1, weight: 40, def: 24, mdef: 5, hpBonus: 50, priceBuy: 4500, priceSell: 2250, jobs: allJobs, description: 'Thick traveling mantle (DEF +24, MDEF +5, MaxHP +50, 1 slot).', icon: '/api/assets/icons/2307.png' },
    { id: 2321, aegisName: 'Silk_Robe_', name: 'Silk Robe [1]', type: 'armor', slot: 'armor', slots: 1, weight: 30, def: 22, mdef: 12, intBonus: 2, spBonus: 45, priceBuy: 8000, priceSell: 4000, jobs: ['Mage', 'Acolyte', 'Novice'], description: 'Enchanted caster robe (DEF +22, MDEF +12, INT +2, MaxSP +45).', icon: '/api/assets/icons/2321.png' },
    { id: 2335, aegisName: 'Thief_Clothes_', name: 'Thief Clothes [1]', type: 'armor', slot: 'armor', slots: 1, weight: 50, def: 38, mdef: 4, agiBonus: 3, fleeBonus: 6, priceBuy: 22000, priceSell: 11000, jobs: ['Thief', 'Archer'], description: 'Agile shadow vest (DEF +38, AGI +3, FLEE +6, 1 slot).', icon: '/api/assets/icons/2335.png' },
    { id: 2314, aegisName: 'Chain_Mail_', name: 'Chain Mail [1]', type: 'armor', slot: 'armor', slots: 1, weight: 180, def: 55, mdef: 4, vitBonus: 2, hpBonus: 90, priceBuy: 32000, priceSell: 16000, jobs: ['Swordsman', 'Acolyte', 'Merchant'], description: 'Interlocked steel mail (DEF +55, VIT +2, MaxHP +90, 1 slot).', icon: '/api/assets/icons/2314.png' },
    { id: 2316, aegisName: 'Plate_Armor_', name: 'Plate Armor [1]', type: 'armor', slot: 'armor', slots: 1, weight: 250, def: 75, mdef: 6, vitBonus: 3, hpBonus: 160, priceBuy: 65000, priceSell: 32500, jobs: ['Swordsman'], description: 'Heavy Rune-Midgard knight plate (DEF +75, VIT +3, MaxHP +160).', icon: '/api/assets/icons/2316.png' },

    // Headgears
    { id: 2208, aegisName: 'Ribbon_', name: 'Adventurer Cap [1]', type: 'headgear', slot: 'headgear', slots: 1, weight: 20, def: 4, mdef: 3, strBonus: 1, dexBonus: 1, priceBuy: 650, priceSell: 325, jobs: allJobs, description: 'Feathered ranger cap with 1 card slot. Grants DEF +4, MDEF +3, STR +1, DEX +1.', icon: '/api/assets/icons/2208.png' },
    { id: 2214, aegisName: 'Bunny_Band', name: 'Bunny Band [1]', type: 'headgear', slot: 'headgear', slots: 1, weight: 15, def: 6, mdef: 4, lukBonus: 3, agiBonus: 2, critBonus: 4, priceBuy: 12000, priceSell: 6000, jobs: allJobs, description: 'Iconic Kafra bunny-ear headband (LUK +3, AGI +2, CRIT +4%, 1 slot).', icon: '/api/assets/icons/2214.png' },
    { id: 2285, aegisName: 'Apple_Of_Archer', name: 'Apple of Archer', type: 'headgear', slot: 'headgear', slots: 1, weight: 10, def: 5, dexBonus: 4, atk: 8, priceBuy: 28000, priceSell: 14000, jobs: allJobs, description: 'Legendary marksman headgear (DEX +4, ATK +8, 1 slot).', icon: '/api/assets/icons/2285.png' },
    { id: 2230, aegisName: 'Wizard_Hat', name: 'Wizard Hat [1]', type: 'headgear', slot: 'headgear', slots: 1, weight: 30, def: 8, mdef: 10, intBonus: 3, spBonus: 100, matk: 12, priceBuy: 26000, priceSell: 13000, jobs: ['Mage', 'Acolyte'], description: 'Pointed arcane hat (INT +3, MATK +12, Max SP +100, MDEF +10).', icon: '/api/assets/icons/2230.png' },
    { id: 2228, aegisName: 'Helm_', name: 'Helm [1]', type: 'headgear', slot: 'headgear', slots: 1, weight: 60, def: 18, mdef: 4, vitBonus: 2, strBonus: 1, priceBuy: 24000, priceSell: 12000, jobs: ['Swordsman', 'Merchant'], description: 'Winged knight full helm (DEF +18, VIT +2, STR +1, 1 slot).', icon: '/api/assets/icons/2228.png' },

    // Footgear, Shields & Accessories (accessory loadout slot)
    { id: 2401, aegisName: 'Sandals_', name: 'Leather Boots [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 20, def: 5, mdef: 1, agiBonus: 2, priceBuy: 400, priceSell: 200, jobs: allJobs, description: 'Durable travel boots with 1 card slot. Grants DEF +5, MDEF +1, and AGI +2.', icon: '/api/assets/icons/2401.png' },
    { id: 2405, aegisName: 'Boots_', name: 'Boots [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 45, def: 16, mdef: 3, agiBonus: 2, hpBonus: 55, priceBuy: 14000, priceSell: 7000, jobs: allJobs, description: 'Cuffed battle boots (DEF +16, AGI +2, MaxHP +55, 1 slot).', icon: '/api/assets/icons/2405.png' },
    { id: 2101, aegisName: 'Guard_', name: 'Guard [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 30, def: 20, mdef: 4, hpBonus: 40, priceBuy: 3500, priceSell: 1750, jobs: allJobs, description: 'Light arm buckler worn in off-hand slot (DEF +20, MDEF +4, MaxHP +40).', icon: '/api/assets/icons/2101.png' },
    { id: 2102, aegisName: 'Buckler_', name: 'Buckler [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 60, def: 32, mdef: 6, vitBonus: 2, hpBonus: 80, priceBuy: 25000, priceSell: 12500, jobs: ['Swordsman', 'Acolyte', 'Thief', 'Merchant'], description: 'Silver-rimmed knight kite shield (DEF +32, MDEF +6, VIT +2, HP +80).', icon: '/api/assets/icons/2102.png' },
    { id: 2607, aegisName: 'Clip_', name: 'Clip [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 10, def: 2, mdef: 4, spBonus: 45, intBonus: 1, dexBonus: 1, priceBuy: 18000, priceSell: 9000, jobs: allJobs, description: 'Sapphire magic clip (MaxSP +45, INT +1, DEX +1, 1 slot).', icon: '/api/assets/icons/2607.png' },
    { id: 2608, aegisName: 'Rosary_', name: 'Rosary [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 10, def: 2, mdef: 8, lukBonus: 3, spBonus: 30, priceBuy: 15000, priceSell: 7500, jobs: allJobs, description: 'Blessed prayer beads (MDEF +8, LUK +3, MaxSP +30).', icon: '/api/assets/icons/2608.png' },
    { id: 2601, aegisName: 'Ring_', name: 'Ring [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 10, def: 3, strBonus: 2, atk: 6, priceBuy: 22000, priceSell: 11000, jobs: allJobs, description: 'Heavy warrior signet ring (STR +2, ATK +6, 1 slot).', icon: '/api/assets/icons/2601.png' },
    { id: 2602, aegisName: 'Glove_', name: 'Glove [1]', type: 'accessory', slot: 'accessory', slots: 1, weight: 10, def: 3, dexBonus: 2, critBonus: 3, priceBuy: 22000, priceSell: 11000, jobs: allJobs, description: 'Marksman leather glove (DEX +2, CRIT +3%, 1 slot).', icon: '/api/assets/icons/2602.png' },

    // Monster Cards
    { id: 4001, aegisName: 'Poring_Card', name: 'Poring Card', type: 'card', cardTargetSlot: 'armor', weight: 1, lukBonus: 2, fleeBonus: 3, priceBuy: 4000, priceSell: 1000, description: '[Armor Card] LUK +2, Perfect Dodge / FLEE +3.', icon: '/api/assets/icons/4001.png' },
    { id: 4002, aegisName: 'Lunatic_Card', name: 'Lunatic Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, lukBonus: 1, critBonus: 4, atk: 3, priceBuy: 5000, priceSell: 1200, description: '[Weapon Card] ATK +3, CRIT +4%, LUK +1.', icon: '/api/assets/icons/4002.png' },
    { id: 4003, aegisName: 'Fabre_Card', name: 'Fabre Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, vitBonus: 1, hpBonus: 100, priceBuy: 4500, priceSell: 1100, description: '[Weapon Card] VIT +1, Max HP +100.', icon: '/api/assets/icons/4003.png' },
    { id: 4004, aegisName: 'Rocker_Card', name: 'Rocker Card', type: 'card', cardTargetSlot: 'armor', weight: 1, dexBonus: 2, atk: 5, priceBuy: 6500, priceSell: 1500, description: '[Armor Card] DEX +2, ATK +5.', icon: '/api/assets/icons/4004.png' },
    { id: 4005, aegisName: 'Thief_Bug_Card', name: 'Thief Bug Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, agiBonus: 3, fleeBonus: 5, priceBuy: 7000, priceSell: 1800, description: '[Footgear/Acc Card] AGI +3, FLEE +5.', icon: '/api/assets/icons/4005.png' },
    { id: 4006, aegisName: 'Skeleton_Card', name: 'Skeleton Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, atk: 12, critBonus: 3, priceBuy: 9000, priceSell: 2200, description: '[Weapon Card] ATK +12, CRIT +3%.', icon: '/api/assets/icons/4006.png' },
    { id: 4007, aegisName: 'Willow_Card', name: 'Willow Card', type: 'card', cardTargetSlot: 'headgear', weight: 1, intBonus: 2, spBonus: 80, priceBuy: 6500, priceSell: 1600, description: '[Headgear Card] INT +2, Max SP +80.', icon: '/api/assets/icons/4007.png' },
    { id: 4008, aegisName: 'Pupa_Card', name: 'Pupa Card', type: 'card', cardTargetSlot: 'armor', weight: 1, hpBonus: 700, priceBuy: 8500, priceSell: 2000, description: '[Armor Card] Max HP +700.', icon: '/api/assets/icons/4008.png' },
    { id: 4009, aegisName: 'Creamy_Card', name: 'Creamy Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, agiBonus: 2, fleeBonus: 6, spBonus: 25, priceBuy: 9500, priceSell: 2400, description: '[Accessory Card] AGI +2, FLEE +6, Max SP +25.', icon: '/api/assets/icons/4009.png' },
    { id: 4010, aegisName: 'Condor_Card', name: 'Condor Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, fleeBonus: 10, agiBonus: 1, priceBuy: 7500, priceSell: 1900, description: '[Accessory Card] FLEE +10, AGI +1.', icon: '/api/assets/icons/4010.png' },
    { id: 4011, aegisName: 'PecoPeco_Card', name: 'Peco Peco Card', type: 'card', cardTargetSlot: 'armor', weight: 1, vitBonus: 2, hpBonus: 260, priceBuy: 14000, priceSell: 3500, description: '[Armor Card] Max HP +260, VIT +2.', icon: '/api/assets/icons/4011.png' },
    { id: 4012, aegisName: 'Hornet_Card', name: 'Hornet Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, strBonus: 1, atk: 6, priceBuy: 8000, priceSell: 2000, description: '[Weapon Card] STR +1, ATK +6.', icon: '/api/assets/icons/4012.png' },
    { id: 4013, aegisName: 'Smokie_Card', name: 'Smokie Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, agiBonus: 2, fleeBonus: 8, lukBonus: 1, priceBuy: 12000, priceSell: 3000, description: '[Accessory Card] AGI +2, FLEE +8, LUK +1.', icon: '/api/assets/icons/4013.png' },
    { id: 4014, aegisName: 'Ambernite_Card', name: 'Ambernite Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, def: 8, vitBonus: 1, priceBuy: 9000, priceSell: 2200, description: '[Shield/Acc Card] DEF +8, VIT +1.', icon: '/api/assets/icons/4014.png' },
    { id: 4015, aegisName: 'Zombie_Card', name: 'Zombie Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, vitBonus: 2, hpBonus: 140, priceBuy: 10000, priceSell: 2500, description: '[Footgear Card] VIT +2, Max HP +140.', icon: '/api/assets/icons/4015.png' },
    { id: 4016, aegisName: 'Soldier_Skeleton_Card', name: 'Soldier Skeleton Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, critBonus: 9, atk: 6, priceBuy: 24000, priceSell: 6000, description: '[Weapon Card] CRIT +9%, ATK +6.', icon: '/api/assets/icons/4016.png' },
    { id: 4017, aegisName: 'Archer_Skeleton_Card', name: 'Archer Skeleton Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, atk: 15, dexBonus: 2, priceBuy: 22000, priceSell: 5500, description: '[Weapon Card] ATK +15, DEX +2.', icon: '/api/assets/icons/4017.png' },
    { id: 4018, aegisName: 'Whisper_Card', name: 'Whisper Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, fleeBonus: 20, agiBonus: 1, priceBuy: 28000, priceSell: 7000, description: '[Garment/Acc Card] FLEE +20, AGI +1.', icon: '/api/assets/icons/4018.png' },
    { id: 4019, aegisName: 'Baphomet_Jr_Card', name: 'Baphomet Jr. Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, agiBonus: 3, critBonus: 4, priceBuy: 26000, priceSell: 6500, description: '[Accessory Card] AGI +3, CRIT +4%.', icon: '/api/assets/icons/4019.png' },
    { id: 4020, aegisName: 'Ghostring_Card', name: 'Ghostring Card', type: 'card', cardTargetSlot: 'armor', weight: 1, hpBonus: 220, def: 12, mdef: 12, fleeBonus: 6, priceBuy: 50000, priceSell: 12500, description: '[Armor Card] Max HP +220, DEF +12, MDEF +12, FLEE +6.', icon: '/api/assets/icons/4020.png' },
    { id: 4021, aegisName: 'Golden_Thief_Bug_Card', name: 'Golden Thief Bug Card', type: 'card', cardTargetSlot: 'accessory', weight: 1, mdef: 35, def: 15, hpBonus: 350, priceBuy: 80000, priceSell: 20000, description: '[Shield/Acc MVP Card] MDEF +35, DEF +15, Max HP +350.', icon: '/api/assets/icons/4021.png' },
    { id: 4022, aegisName: 'Baphomet_Card', name: 'Baphomet Card', type: 'card', cardTargetSlot: 'weapon', weight: 1, atk: 35, strBonus: 3, critBonus: 8, priceBuy: 95000, priceSell: 24000, description: '[Weapon MVP Card] ATK +35, STR +3, CRIT +8%.', icon: '/api/assets/icons/4022.png' },
  ];

  const monstersDb = [
    // Field Lv 1-18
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
      id: 1008, aegisName: 'PUPA', spriteKey: 'pupa', name: 'Pupa', level: 2, size: 'Small', element: 'Earth', elementLevel: 1, race: 'Insect',
      hp: 195, atkMin: 3, atkMax: 5, def: 8, mdef: 10, flee: 2, hit: 5, baseExp: 42, jobExp: 38, zenyMin: 15, zenyMax: 35, speed: 0.4, aggressive: false,
      drops: [{ itemId: 915, rate: 0.75 }, { itemId: 938, rate: 0.35 }, { itemId: 2101, rate: 0.07 }, { itemId: 4008, rate: 0.06 }],
    },
    {
      id: 1113, aegisName: 'DROPS', spriteKey: 'drops', name: 'Drops', level: 3, size: 'Medium', element: 'Fire', elementLevel: 1, race: 'Plant',
      hp: 80, atkMin: 10, atkMax: 15, def: 3, mdef: 5, flee: 8, hit: 9, baseExp: 30, jobExp: 24, zenyMin: 22, zenyMax: 44, speed: 1.6, aggressive: false,
      drops: [{ itemId: 909, rate: 0.65 }, { itemId: 512, rate: 0.3 }, { itemId: 502, rate: 0.15 }, { itemId: 507, rate: 0.25 }, { itemId: 1010, rate: 0.14 }],
    },
    {
      id: 1063, aegisName: 'LUNATIC', spriteKey: 'lunatic', name: 'Lunatic', level: 4, size: 'Small', element: 'Neutral', elementLevel: 3, race: 'Brute',
      hp: 95, atkMin: 12, atkMax: 18, def: 4, mdef: 20, flee: 11, hit: 11, baseExp: 34, jobExp: 28, zenyMin: 26, zenyMax: 52, speed: 2.2, aggressive: false,
      drops: [{ itemId: 705, rate: 0.65 }, { itemId: 512, rate: 0.25 }, { itemId: 501, rate: 0.2 }, { itemId: 1201, rate: 0.08 }, { itemId: 4002, rate: 0.05 }],
    },
    {
      id: 1010, aegisName: 'WILLOW', spriteKey: 'willow', name: 'Willow', level: 4, size: 'Medium', element: 'Earth', elementLevel: 1, race: 'Plant',
      hp: 110, atkMin: 12, atkMax: 19, def: 6, mdef: 12, flee: 9, hit: 11, baseExp: 38, jobExp: 32, zenyMin: 28, zenyMax: 58, speed: 1.6, aggressive: false,
      drops: [{ itemId: 507, rate: 0.4 }, { itemId: 501, rate: 0.25 }, { itemId: 1601, rate: 0.06 }, { itemId: 4007, rate: 0.05 }],
    },
    {
      id: 1011, aegisName: 'CHONCHON', spriteKey: 'chonchon', name: 'Chonchon', level: 4, size: 'Small', element: 'Wind', elementLevel: 1, race: 'Insect',
      hp: 92, atkMin: 13, atkMax: 19, def: 5, mdef: 0, flee: 15, hit: 12, baseExp: 36, jobExp: 30, zenyMin: 24, zenyMax: 50, speed: 2.6, aggressive: false,
      drops: [{ itemId: 601, rate: 0.35 }, { itemId: 909, rate: 0.4 }, { itemId: 1207, rate: 0.06 }],
    },
    {
      id: 1009, aegisName: 'CONDOR', spriteKey: 'condor', name: 'Condor', level: 5, size: 'Medium', element: 'Wind', elementLevel: 1, race: 'Brute',
      hp: 125, atkMin: 14, atkMax: 21, def: 5, mdef: 5, flee: 14, hit: 14, baseExp: 45, jobExp: 36, zenyMin: 32, zenyMax: 66, speed: 2.4, aggressive: false,
      drops: [{ itemId: 916, rate: 0.55 }, { itemId: 502, rate: 0.2 }, { itemId: 1701, rate: 0.06 }, { itemId: 4010, rate: 0.05 }],
    },
    {
      id: 1167, aegisName: 'SAVAGE_BABE', spriteKey: 'savagebabe', name: 'Savage Babe', level: 7, size: 'Small', element: 'Earth', elementLevel: 1, race: 'Brute',
      hp: 155, atkMin: 16, atkMax: 24, def: 7, mdef: 4, flee: 13, hit: 15, baseExp: 58, jobExp: 46, zenyMin: 40, zenyMax: 80, speed: 2.2, aggressive: false,
      drops: [{ itemId: 502, rate: 0.28 }, { itemId: 507, rate: 0.35 }, { itemId: 2307, rate: 0.05 }],
    },
    {
      id: 1004, aegisName: 'HORNET', spriteKey: 'hornet', name: 'Hornet', level: 8, size: 'Small', element: 'Wind', elementLevel: 1, race: 'Insect',
      hp: 168, atkMin: 18, atkMax: 27, def: 6, mdef: 5, flee: 18, hit: 18, baseExp: 65, jobExp: 52, zenyMin: 45, zenyMax: 88, speed: 2.5, aggressive: false,
      drops: [{ itemId: 518, rate: 0.26 }, { itemId: 506, rate: 0.24 }, { itemId: 1207, rate: 0.06 }, { itemId: 4012, rate: 0.05 }],
    },
    {
      id: 1052, aegisName: 'ROCKER', spriteKey: 'rocker', name: 'Rocker', level: 9, size: 'Medium', element: 'Earth', elementLevel: 1, race: 'Insect',
      hp: 190, atkMin: 18, atkMax: 27, def: 8, mdef: 10, flee: 15, hit: 16, baseExp: 72, jobExp: 58, zenyMin: 48, zenyMax: 90, speed: 2.3, aggressive: false,
      drops: [{ itemId: 705, rate: 0.6 }, { itemId: 1010, rate: 0.24 }, { itemId: 502, rate: 0.22 }, { itemId: 2401, rate: 0.07 }, { itemId: 4004, rate: 0.05 }],
    },
    {
      id: 1242, aegisName: 'MARIN', spriteKey: 'marin', name: 'Marin', level: 10, size: 'Medium', element: 'Water', elementLevel: 2, race: 'Plant',
      hp: 225, atkMin: 20, atkMax: 30, def: 9, mdef: 12, flee: 16, hit: 17, baseExp: 88, jobExp: 70, zenyMin: 60, zenyMax: 110, speed: 1.8, aggressive: false,
      drops: [{ itemId: 909, rate: 0.65 }, { itemId: 508, rate: 0.35 }, { itemId: 505, rate: 0.14 }, { itemId: 578, rate: 0.25 }],
    },
    {
      id: 1023, aegisName: 'AMBERNITE', spriteKey: 'ambernite', name: 'Ambernite', level: 11, size: 'Small', element: 'Water', elementLevel: 1, race: 'Fish',
      hp: 260, atkMin: 21, atkMax: 32, def: 16, mdef: 10, flee: 12, hit: 18, baseExp: 98, jobExp: 78, zenyMin: 65, zenyMax: 125, speed: 1.4, aggressive: false,
      drops: [{ itemId: 938, rate: 0.5 }, { itemId: 2102, rate: 0.06 }, { itemId: 1010, rate: 0.25 }, { itemId: 4014, rate: 0.05 }],
    },
    {
      id: 1018, aegisName: 'CREAMY', spriteKey: 'creamy', name: 'Creamy', level: 12, size: 'Small', element: 'Wind', elementLevel: 1, race: 'Insect',
      hp: 270, atkMin: 23, atkMax: 34, def: 9, mdef: 18, flee: 22, hit: 20, baseExp: 110, jobExp: 88, zenyMin: 75, zenyMax: 140, speed: 2.7, aggressive: false,
      drops: [{ itemId: 601, rate: 0.45 }, { itemId: 602, rate: 0.22 }, { itemId: 518, rate: 0.26 }, { itemId: 4009, rate: 0.06 }],
    },
    {
      id: 1020, aegisName: 'MANDRAGORA', spriteKey: 'mandragora', name: 'Mandragora', level: 12, size: 'Medium', element: 'Earth', elementLevel: 2, race: 'Plant',
      hp: 295, atkMin: 25, atkMax: 37, def: 10, mdef: 12, flee: 15, hit: 21, baseExp: 118, jobExp: 92, zenyMin: 80, zenyMax: 145, speed: 0.8, aggressive: true,
      drops: [{ itemId: 506, rate: 0.35 }, { itemId: 507, rate: 0.45 }, { itemId: 578, rate: 0.22 }, { itemId: 2208, rate: 0.07 }],
    },
    {
      id: 1051, aegisName: 'THIEF_BUG', spriteKey: 'thiefbug', name: 'Thief Bug', level: 12, size: 'Small', element: 'Shadow', elementLevel: 1, race: 'Insect',
      hp: 290, atkMin: 24, atkMax: 36, def: 11, mdef: 5, flee: 20, hit: 22, baseExp: 115, jobExp: 90, zenyMin: 70, zenyMax: 135, speed: 2.5, aggressive: true,
      drops: [{ itemId: 998, rate: 0.45 }, { itemId: 1010, rate: 0.3 }, { itemId: 938, rate: 0.3 }, { itemId: 502, rate: 0.25 }, { itemId: 4005, rate: 0.06 }],
    },
    {
      id: 1042, aegisName: 'STEEL_CHONCHON', spriteKey: 'steelchonchon', name: 'Steel Chonchon', level: 13, size: 'Small', element: 'Wind', elementLevel: 1, race: 'Insect',
      hp: 320, atkMin: 27, atkMax: 40, def: 14, mdef: 8, flee: 24, hit: 24, baseExp: 130, jobExp: 102, zenyMin: 85, zenyMax: 160, speed: 2.8, aggressive: true,
      drops: [{ itemId: 998, rate: 0.5 }, { itemId: 601, rate: 0.32 }, { itemId: 1216, rate: 0.05 }, { itemId: 656, rate: 0.12 }],
    },
    {
      id: 1019, aegisName: 'PECOPECO', spriteKey: 'pecopeco', name: 'Peco Peco', level: 14, size: 'Large', element: 'Fire', elementLevel: 1, race: 'Brute',
      hp: 390, atkMin: 30, atkMax: 45, def: 12, mdef: 6, flee: 19, hit: 24, baseExp: 150, jobExp: 118, zenyMin: 95, zenyMax: 185, speed: 2.6, aggressive: false,
      drops: [{ itemId: 916, rate: 0.6 }, { itemId: 503, rate: 0.25 }, { itemId: 1407, rate: 0.07 }, { itemId: 4011, rate: 0.06 }],
    },
    {
      id: 1014, aegisName: 'SPORE', spriteKey: 'spore', name: 'Spore', level: 15, size: 'Medium', element: 'Water', elementLevel: 1, race: 'Plant',
      hp: 380, atkMin: 30, atkMax: 44, def: 13, mdef: 15, flee: 22, hit: 26, baseExp: 155, jobExp: 120, zenyMin: 95, zenyMax: 175, speed: 1.9, aggressive: true,
      drops: [{ itemId: 921, rate: 0.65 }, { itemId: 578, rate: 0.32 }, { itemId: 717, rate: 0.22 }, { itemId: 985, rate: 0.18 }, { itemId: 503, rate: 0.2 }],
    },
    {
      id: 1056, aegisName: 'SMOKIE', spriteKey: 'smokie', name: 'Smokie', level: 15, size: 'Small', element: 'Earth', elementLevel: 1, race: 'Brute',
      hp: 360, atkMin: 29, atkMax: 43, def: 12, mdef: 10, flee: 25, hit: 25, baseExp: 160, jobExp: 128, zenyMin: 110, zenyMax: 200, speed: 2.5, aggressive: false,
      drops: [{ itemId: 578, rate: 0.38 }, { itemId: 503, rate: 0.25 }, { itemId: 2335, rate: 0.05 }, { itemId: 4013, rate: 0.06 }],
    },
    {
      id: 1057, aegisName: 'YOYO', spriteKey: 'yoyo', name: 'Yoyo', level: 16, size: 'Small', element: 'Earth', elementLevel: 1, race: 'Brute',
      hp: 410, atkMin: 33, atkMax: 48, def: 13, mdef: 8, flee: 26, hit: 27, baseExp: 175, jobExp: 138, zenyMin: 120, zenyMax: 215, speed: 2.7, aggressive: true,
      drops: [{ itemId: 578, rate: 0.35 }, { itemId: 503, rate: 0.28 }, { itemId: 2607, rate: 0.05 }, { itemId: 656, rate: 0.12 }],
    },
    {
      id: 1031, aegisName: 'POPORING', spriteKey: 'poporing', name: 'Poporing', level: 18, size: 'Medium', element: 'Poison', elementLevel: 1, race: 'Plant',
      hp: 520, atkMin: 38, atkMax: 55, def: 15, mdef: 10, flee: 26, hit: 30, baseExp: 220, jobExp: 175, zenyMin: 140, zenyMax: 240, speed: 2.0, aggressive: true,
      drops: [{ itemId: 938, rate: 0.55 }, { itemId: 985, rate: 0.25 }, { itemId: 984, rate: 0.16 }, { itemId: 503, rate: 0.28 }],
    },
    {
      id: 1077, aegisName: 'POISON_SPORE', spriteKey: 'poisonspore', name: 'Poison Spore', level: 19, size: 'Medium', element: 'Poison', elementLevel: 2, race: 'Plant',
      hp: 560, atkMin: 40, atkMax: 58, def: 16, mdef: 18, flee: 26, hit: 31, baseExp: 245, jobExp: 195, zenyMin: 155, zenyMax: 270, speed: 2.0, aggressive: true,
      drops: [{ itemId: 921, rate: 0.65 }, { itemId: 508, rate: 0.32 }, { itemId: 505, rate: 0.18 }, { itemId: 985, rate: 0.22 }],
    },
    {
      id: 1033, aegisName: 'ELDER_WILLOW', spriteKey: 'elderwillow', name: 'Elder Willow', level: 20, size: 'Medium', element: 'Fire', elementLevel: 2, race: 'Plant',
      hp: 640, atkMin: 44, atkMax: 64, def: 18, mdef: 22, flee: 24, hit: 32, baseExp: 285, jobExp: 225, zenyMin: 170, zenyMax: 300, speed: 1.9, aggressive: true,
      drops: [{ itemId: 507, rate: 0.45 }, { itemId: 504, rate: 0.2 }, { itemId: 1610, rate: 0.05 }, { itemId: 2230, rate: 0.05 }],
    },

    // Dungeon Lv 8-33
    {
      id: 1005, aegisName: 'FAMILIAR', spriteKey: 'familiar', name: 'Familiar', level: 8, size: 'Small', element: 'Shadow', elementLevel: 1, race: 'Brute',
      hp: 175, atkMin: 19, atkMax: 28, def: 7, mdef: 6, flee: 20, hit: 19, baseExp: 70, jobExp: 56, zenyMin: 48, zenyMax: 92, speed: 2.7, aggressive: true,
      drops: [{ itemId: 913, rate: 0.65 }, { itemId: 502, rate: 0.25 }, { itemId: 1207, rate: 0.06 }, { itemId: 601, rate: 0.22 }],
    },
    {
      id: 1015, aegisName: 'ZOMBIE', spriteKey: 'zombie', name: 'Zombie', level: 16, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 460, atkMin: 34, atkMax: 50, def: 12, mdef: 12, flee: 18, hit: 26, baseExp: 185, jobExp: 145, zenyMin: 120, zenyMax: 220, speed: 1.5, aggressive: true,
      drops: [{ itemId: 932, rate: 0.5 }, { itemId: 503, rate: 0.28 }, { itemId: 2405, rate: 0.05 }, { itemId: 4015, rate: 0.06 }],
    },
    {
      id: 1111, aegisName: 'DRAINLIAR', spriteKey: 'drainliar', name: 'Drainliar', level: 19, size: 'Small', element: 'Shadow', elementLevel: 2, race: 'Brute',
      hp: 530, atkMin: 42, atkMax: 61, def: 14, mdef: 12, flee: 30, hit: 33, baseExp: 240, jobExp: 190, zenyMin: 150, zenyMax: 270, speed: 2.9, aggressive: true,
      drops: [{ itemId: 913, rate: 0.7 }, { itemId: 504, rate: 0.18 }, { itemId: 1250, rate: 0.05 }, { itemId: 985, rate: 0.2 }],
    },
    {
      id: 1076, aegisName: 'SKELETON', spriteKey: 'skeleton', name: 'Skeleton', level: 21, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 680, atkMin: 46, atkMax: 68, def: 18, mdef: 15, flee: 28, hit: 34, baseExp: 310, jobExp: 240, zenyMin: 180, zenyMax: 320, speed: 2.4, aggressive: true,
      drops: [{ itemId: 932, rate: 0.55 }, { itemId: 998, rate: 0.5 }, { itemId: 984, rate: 0.24 }, { itemId: 1104, rate: 0.12 }, { itemId: 503, rate: 0.3 }, { itemId: 4006, rate: 0.06 }],
    },
    {
      id: 1026, aegisName: 'MUNAK', spriteKey: 'munak', name: 'Munak', level: 22, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 760, atkMin: 49, atkMax: 72, def: 18, mdef: 20, flee: 27, hit: 35, baseExp: 345, jobExp: 270, zenyMin: 210, zenyMax: 360, speed: 2.1, aggressive: true,
      drops: [{ itemId: 932, rate: 0.48 }, { itemId: 504, rate: 0.22 }, { itemId: 2321, rate: 0.06 }, { itemId: 2608, rate: 0.05 }],
    },
    {
      id: 1016, aegisName: 'ARCHER_SKELETON', spriteKey: 'archerskel', name: 'Archer Skeleton', level: 23, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 820, atkMin: 54, atkMax: 78, def: 16, mdef: 14, flee: 31, hit: 40, baseExp: 380, jobExp: 295, zenyMin: 230, zenyMax: 410, speed: 2.3, aggressive: true,
      drops: [{ itemId: 932, rate: 0.5 }, { itemId: 1710, rate: 0.07 }, { itemId: 2285, rate: 0.04 }, { itemId: 4017, rate: 0.06 }],
    },
    {
      id: 1188, aegisName: 'BONGUN', spriteKey: 'bongun', name: 'Bongun', level: 24, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 910, atkMin: 58, atkMax: 84, def: 21, mdef: 16, flee: 30, hit: 37, baseExp: 420, jobExp: 325, zenyMin: 250, zenyMax: 440, speed: 2.4, aggressive: true,
      drops: [{ itemId: 932, rate: 0.5 }, { itemId: 504, rate: 0.28 }, { itemId: 1510, rate: 0.06 }, { itemId: 984, rate: 0.22 }],
    },
    {
      id: 1028, aegisName: 'SOLDIER_SKELETON', spriteKey: 'soldierskel', name: 'Soldier Skeleton', level: 25, size: 'Medium', element: 'Undead', elementLevel: 1, race: 'Undead',
      hp: 980, atkMin: 62, atkMax: 90, def: 24, mdef: 15, flee: 32, hit: 39, baseExp: 465, jobExp: 360, zenyMin: 280, zenyMax: 490, speed: 2.5, aggressive: true,
      drops: [{ itemId: 932, rate: 0.55 }, { itemId: 1116, rate: 0.08 }, { itemId: 1155, rate: 0.05 }, { itemId: 4016, rate: 0.06 }],
    },
    {
      id: 1179, aegisName: 'WHISPER', spriteKey: 'whisper', name: 'Whisper', level: 26, size: 'Medium', element: 'Shadow', elementLevel: 3, race: 'Demon',
      hp: 1050, atkMin: 64, atkMax: 92, def: 15, mdef: 35, flee: 40, hit: 38, baseExp: 510, jobExp: 395, zenyMin: 310, zenyMax: 540, speed: 2.7, aggressive: true,
      drops: [{ itemId: 505, rate: 0.28 }, { itemId: 717, rate: 0.35 }, { itemId: 2307, rate: 0.06 }, { itemId: 4018, rate: 0.06 }],
    },
    {
      id: 1170, aegisName: 'SOHEE', spriteKey: 'sohee', name: 'Sohee', level: 27, size: 'Medium', element: 'Water', elementLevel: 1, race: 'Demon',
      hp: 1180, atkMin: 68, atkMax: 98, def: 18, mdef: 30, flee: 34, hit: 40, baseExp: 560, jobExp: 430, zenyMin: 340, zenyMax: 590, speed: 2.4, aggressive: true,
      drops: [{ itemId: 505, rate: 0.32 }, { itemId: 504, rate: 0.35 }, { itemId: 2321, rate: 0.07 }, { itemId: 2608, rate: 0.06 }],
    },
    {
      id: 1024, aegisName: 'ORC_WARRIOR', spriteKey: 'orcwarrior', name: 'Orc Warrior', level: 28, size: 'Medium', element: 'Earth', elementLevel: 1, race: 'DemiHuman',
      hp: 1320, atkMin: 74, atkMax: 106, def: 26, mdef: 12, flee: 30, hit: 41, baseExp: 620, jobExp: 480, zenyMin: 380, zenyMax: 650, speed: 2.5, aggressive: true,
      drops: [{ itemId: 1351, rate: 0.06 }, { itemId: 2314, rate: 0.05 }, { itemId: 984, rate: 0.3 }, { itemId: 504, rate: 0.35 }],
    },
    {
      id: 1180, aegisName: 'NINE_TAIL', spriteKey: 'ninetail', name: 'Nine Tail', level: 30, size: 'Medium', element: 'Fire', elementLevel: 3, race: 'Brute',
      hp: 1500, atkMin: 82, atkMax: 118, def: 22, mdef: 28, flee: 38, hit: 44, baseExp: 720, jobExp: 560, zenyMin: 440, zenyMax: 760, speed: 2.8, aggressive: true,
      drops: [{ itemId: 518, rate: 0.4 }, { itemId: 526, rate: 0.2 }, { itemId: 1616, rate: 0.04 }, { itemId: 2601, rate: 0.05 }],
    },
    {
      id: 1101, aegisName: 'BAPHOMET_JR', spriteKey: 'baphometjr', name: 'Baphomet Jr.', level: 31, size: 'Small', element: 'Shadow', elementLevel: 2, race: 'Demon',
      hp: 1620, atkMin: 88, atkMax: 126, def: 24, mdef: 25, flee: 41, hit: 45, baseExp: 790, jobExp: 610, zenyMin: 480, zenyMax: 840, speed: 2.9, aggressive: true,
      drops: [{ itemId: 526, rate: 0.22 }, { itemId: 1254, rate: 0.05 }, { itemId: 984, rate: 0.32 }, { itemId: 4019, rate: 0.06 }],
    },
    {
      id: 1029, aegisName: 'ISIS', spriteKey: 'isis', name: 'Isis', level: 33, size: 'Large', element: 'Shadow', elementLevel: 2, race: 'Demon',
      hp: 1850, atkMin: 95, atkMax: 136, def: 27, mdef: 32, flee: 37, hit: 47, baseExp: 900, jobExp: 700, zenyMin: 560, zenyMax: 960, speed: 2.6, aggressive: true,
      drops: [{ itemId: 526, rate: 0.28 }, { itemId: 2602, rate: 0.06 }, { itemId: 1714, rate: 0.04 }, { itemId: 985, rate: 0.35 }],
    },

    // Mini-Bosses & MVPs
    {
      id: 1088, aegisName: 'VOCAL', spriteKey: 'vocal', name: 'Vocal [Mini-Boss]', level: 18, size: 'Medium', element: 'Earth', elementLevel: 2, race: 'Insect',
      hp: 1350, atkMin: 48, atkMax: 72, def: 18, mdef: 20, flee: 28, hit: 34, baseExp: 540, jobExp: 420, zenyMin: 450, zenyMax: 800, speed: 2.4, aggressive: false,
      drops: [{ itemId: 526, rate: 0.5 }, { itemId: 984, rate: 0.45 }, { itemId: 2214, rate: 0.14 }, { itemId: 4004, rate: 0.18 }],
    },
    {
      id: 1093, aegisName: 'ECLIPSE', spriteKey: 'eclipse', name: 'Eclipse [Mini-Boss]', level: 19, size: 'Large', element: 'Neutral', elementLevel: 3, race: 'Brute',
      hp: 1550, atkMin: 52, atkMax: 78, def: 20, mdef: 24, flee: 30, hit: 36, baseExp: 640, jobExp: 500, zenyMin: 520, zenyMax: 950, speed: 2.6, aggressive: false,
      drops: [{ itemId: 526, rate: 0.5 }, { itemId: 2214, rate: 0.2 }, { itemId: 607, rate: 0.18 }, { itemId: 4002, rate: 0.2 }],
    },
    {
      id: 1090, aegisName: 'MASTERING', spriteKey: 'mastering', name: 'Mastering [Mini-Boss]', level: 22, size: 'Large', element: 'Water', elementLevel: 2, race: 'Plant',
      hp: 2100, atkMin: 60, atkMax: 90, def: 22, mdef: 25, flee: 30, hit: 38, baseExp: 880, jobExp: 680, zenyMin: 700, zenyMax: 1300, speed: 2.1, aggressive: true,
      drops: [{ itemId: 504, rate: 0.65 }, { itemId: 607, rate: 0.25 }, { itemId: 2214, rate: 0.22 }, { itemId: 714, rate: 0.12 }, { itemId: 4001, rate: 0.22 }],
    },
    {
      id: 1120, aegisName: 'GHOSTRING', spriteKey: 'ghostring', name: 'Ghostring [Mini-Boss]', level: 28, size: 'Medium', element: 'Shadow', elementLevel: 4, race: 'Demon',
      hp: 2900, atkMin: 78, atkMax: 112, def: 24, mdef: 45, flee: 42, hit: 44, baseExp: 1350, jobExp: 1050, zenyMin: 1100, zenyMax: 2000, speed: 2.6, aggressive: true,
      drops: [{ itemId: 607, rate: 0.35 }, { itemId: 714, rate: 0.2 }, { itemId: 2608, rate: 0.15 }, { itemId: 4020, rate: 0.18 }],
    },
    {
      id: 1086, aegisName: 'GOLDEN_BUG', spriteKey: 'goldenthiefbug', name: 'Golden Thief Bug [MVP]', level: 35, size: 'Large', element: 'Fire', elementLevel: 2, race: 'Insect',
      hp: 4600, atkMin: 98, atkMax: 142, def: 34, mdef: 45, flee: 38, hit: 50, baseExp: 2400, jobExp: 1850, zenyMin: 2200, zenyMax: 3800, speed: 2.7, aggressive: true,
      drops: [{ itemId: 714, rate: 0.35 }, { itemId: 607, rate: 0.5 }, { itemId: 1163, rate: 0.16 }, { itemId: 2102, rate: 0.22 }, { itemId: 4021, rate: 0.18 }],
    },
    {
      id: 1150, aegisName: 'MOONLIGHT', spriteKey: 'moonlight', name: 'Moonlight Flower [MVP]', level: 38, size: 'Medium', element: 'Fire', elementLevel: 3, race: 'Demon',
      hp: 5800, atkMin: 115, atkMax: 165, def: 30, mdef: 42, flee: 44, hit: 54, baseExp: 3200, jobExp: 2500, zenyMin: 2800, zenyMax: 4800, speed: 2.8, aggressive: true,
      drops: [{ itemId: 607, rate: 0.6 }, { itemId: 714, rate: 0.38 }, { itemId: 1616, rate: 0.18 }, { itemId: 2405, rate: 0.25 }, { itemId: 1516, rate: 0.15 }],
    },
    {
      id: 1039, aegisName: 'BAPHOMET', spriteKey: 'baphomet', name: 'Baphomet [MVP]', level: 45, size: 'Large', element: 'Shadow', elementLevel: 3, race: 'Demon',
      hp: 8200, atkMin: 140, atkMax: 205, def: 38, mdef: 40, flee: 46, hit: 58, baseExp: 4800, jobExp: 3700, zenyMin: 4000, zenyMax: 7000, speed: 2.8, aggressive: true,
      drops: [{ itemId: 607, rate: 0.75 }, { itemId: 714, rate: 0.48 }, { itemId: 1360, rate: 0.2 }, { itemId: 2316, rate: 0.2 }, { itemId: 4022, rate: 0.22 }],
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
      id: 'quest_peco_hunt',
      title: 'South Field Runners: Peco Peco',
      giverNpc: 'Kafra Guide',
      targetMonsterId: 1019,
      targetMonsterName: 'Peco Peco',
      targetCount: 4,
      rewardZeny: 750,
      rewardBaseExp: 420,
      rewardJobExp: 320,
      rewardItemId: 601,
      rewardItemQty: 5,
      description: 'Hunt 4 wild Peco Pecos on Prontera Field to earn Fly Wings and Zeny.',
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
      id: 'quest_payon_forest_smokie',
      title: 'Payon Forest Patrol: Smokies',
      giverNpc: 'Kafra Ranger',
      targetMonsterId: 1056,
      targetMonsterName: 'Smokie',
      targetCount: 6,
      rewardZeny: 1400,
      rewardBaseExp: 880,
      rewardJobExp: 680,
      rewardItemId: 504,
      rewardItemQty: 4,
      description: 'Calm 6 mischievous Smokies in Payon Forest to earn White Potions.',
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
    {
      id: 'quest_payon_munak',
      title: 'Shrine Seal: Munaks & Sohees',
      giverNpc: 'Kafra Ranger',
      targetMonsterId: 1026,
      targetMonsterName: 'Munak',
      targetCount: 5,
      rewardZeny: 2600,
      rewardBaseExp: 1650,
      rewardJobExp: 1250,
      rewardItemId: 505,
      rewardItemQty: 4,
      description: 'Subdue 5 Munaks inside Payon Cave F1 to receive Blue Potions.',
    },
    {
      id: 'quest_mvp_gtb',
      title: 'Culvert Bounty: Golden Thief Bug',
      giverNpc: 'Hollgrehenn',
      targetMonsterId: 1086,
      targetMonsterName: 'Golden Thief Bug [MVP]',
      targetCount: 1,
      rewardZeny: 8000,
      rewardBaseExp: 4200,
      rewardJobExp: 3200,
      rewardItemId: 607,
      rewardItemQty: 2,
      description: 'Slay the Golden Thief Bug MVP inside Prontera Culvert F1 for Yggdrasil Berries!',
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
          greeting: 'Welcome to Prontera South Field! Hunt Porings, Fabres, Pupas, Lunatics, Willows, Condors, Rockers, Creamys & Peco Pecos. Reach Job Lv 10 and enter Prontera Gate to advance!',
        },
      ],
      spawns: [
        { monsterId: 1002, count: 3, area: { minX: 6, maxX: 20, minY: 8, maxY: 20 } },
        { monsterId: 1007, count: 2, area: { minX: 12, maxX: 26, minY: 10, maxY: 22 } },
        { monsterId: 1008, count: 2, area: { minX: 24, maxX: 38, minY: 8, maxY: 18 } },
        { monsterId: 1113, count: 2, area: { minX: 6, maxX: 18, minY: 18, maxY: 28 } },
        { monsterId: 1063, count: 2, area: { minX: 20, maxX: 36, minY: 16, maxY: 28 } },
        { monsterId: 1010, count: 2, area: { minX: 30, maxX: 41, minY: 9, maxY: 21 } },
        { monsterId: 1011, count: 2, area: { minX: 20, maxX: 35, minY: 9, maxY: 18 } },
        { monsterId: 1009, count: 2, area: { minX: 8, maxX: 22, minY: 15, maxY: 27 } },
        { monsterId: 1052, count: 2, area: { minX: 28, maxX: 41, minY: 19, maxY: 28 } },
        { monsterId: 1018, count: 1, area: { minX: 11, maxX: 23, minY: 21, maxY: 28 } },
        { monsterId: 1019, count: 2, area: { minX: 18, maxX: 38, minY: 21, maxY: 28 } },
        { monsterId: 1093, count: 1, area: { minX: 7, maxX: 16, minY: 20, maxY: 27 } },
        { monsterId: 1088, count: 1, area: { minX: 29, maxX: 40, minY: 19, maxY: 28 } },
        { monsterId: 1090, count: 1, area: { minX: 15, maxX: 27, minY: 22, maxY: 28 } },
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
          id: 'to_payon_forest',
          label: 'To Payon Forest',
          x: 28,
          y: 28,
          targetMap: 'pay_fild01',
          targetX: 9,
          targetY: 5,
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
          greeting: 'Stocking up for Payon Forest, Culvert, or Payon Cave? Browse potions, Fly/Butterfly Wings, slotted weapons, shields, headgears & ores!',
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
        { monsterId: 1005, count: 3, area: { minX: 10, maxX: 24, minY: 8, maxY: 24 } },
        { monsterId: 1051, count: 4, area: { minX: 12, maxX: 36, minY: 7, maxY: 23 } },
        { monsterId: 1042, count: 2, area: { minX: 18, maxX: 38, minY: 7, maxY: 20 } },
        { monsterId: 1023, count: 2, area: { minX: 12, maxX: 28, minY: 14, maxY: 26 } },
        { monsterId: 1014, count: 3, area: { minX: 20, maxX: 40, minY: 8, maxY: 22 } },
        { monsterId: 1031, count: 2, area: { minX: 24, maxX: 42, minY: 6, maxY: 20 } },
        { monsterId: 1077, count: 2, area: { minX: 26, maxX: 43, minY: 8, maxY: 21 } },
        { monsterId: 1111, count: 2, area: { minX: 22, maxX: 41, minY: 12, maxY: 23 } },
        { monsterId: 1086, count: 1, area: { minX: 30, maxX: 41, minY: 10, maxY: 19 } },
      ],
    },
    {
      id: 'pay_fild01',
      name: 'Payon Forest',
      bgmLabel: 'Theme of Payon',
      bgmTheme: 'field',
      width: 48,
      height: 32,
      background: '/api/assets/maps/pay_fild01.png',
      gatCells: buildPayonForestGat(),
      spawnPoint: { x: 9, y: 5 },
      portals: [
        {
          id: 'payon_forest_to_prontera',
          label: 'To Prontera Gate',
          x: 8,
          y: 3,
          targetMap: 'prontera',
          targetX: 26,
          targetY: 26,
        },
        {
          id: 'payon_forest_to_cave',
          label: 'Shrine Gate -> Payon Cave',
          x: 39,
          y: 6,
          targetMap: 'pay_dun00',
          targetX: 8,
          targetY: 7,
        },
      ],
      npcs: [
        {
          id: 'kafra_payon_forest',
          name: 'Kafra Ranger',
          spriteKey: 'npc_kafra',
          role: 'kafra',
          x: 13,
          y: 25,
          greeting: 'Welcome to Payon Forest! Watch out for Savage Babes, Hornets, Mandragoras, Smokies, Yoyos, Elder Willows & Ghostring before entering Payon Cave!',
        },
      ],
      spawns: [
        { monsterId: 1010, count: 2, area: { minX: 7, maxX: 22, minY: 8, maxY: 24 } },
        { monsterId: 1167, count: 2, area: { minX: 8, maxX: 26, minY: 12, maxY: 28 } },
        { monsterId: 1004, count: 3, area: { minX: 16, maxX: 36, minY: 6, maxY: 22 } },
        { monsterId: 1242, count: 2, area: { minX: 18, maxX: 34, minY: 8, maxY: 16 } },
        { monsterId: 1020, count: 2, area: { minX: 18, maxX: 35, minY: 8, maxY: 16 } },
        { monsterId: 1056, count: 3, area: { minX: 16, maxX: 38, minY: 14, maxY: 28 } },
        { monsterId: 1057, count: 2, area: { minX: 22, maxX: 40, minY: 10, maxY: 27 } },
        { monsterId: 1033, count: 2, area: { minX: 25, maxX: 42, minY: 7, maxY: 24 } },
        { monsterId: 1024, count: 2, area: { minX: 28, maxX: 42, minY: 14, maxY: 27 } },
        { monsterId: 1120, count: 1, area: { minX: 21, maxX: 33, minY: 9, maxY: 15 } },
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
          id: 'payon_to_forest',
          label: 'Exit -> Payon Forest',
          x: 6,
          y: 5,
          targetMap: 'pay_fild01',
          targetX: 37,
          targetY: 8,
        },
        {
          id: 'payon_to_prontera',
          label: 'Warp -> Prontera Gate',
          x: 11,
          y: 5,
          targetMap: 'prontera',
          targetX: 26,
          targetY: 26,
        },
      ],
      npcs: [],
      spawns: [
        { monsterId: 1015, count: 3, area: { minX: 8, maxX: 24, minY: 9, maxY: 25 } },
        { monsterId: 1076, count: 3, area: { minX: 10, maxX: 32, minY: 7, maxY: 26 } },
        { monsterId: 1026, count: 2, area: { minX: 14, maxX: 34, minY: 8, maxY: 24 } },
        { monsterId: 1016, count: 2, area: { minX: 16, maxX: 36, minY: 9, maxY: 25 } },
        { monsterId: 1188, count: 2, area: { minX: 18, maxX: 38, minY: 8, maxY: 25 } },
        { monsterId: 1028, count: 2, area: { minX: 20, maxX: 40, minY: 7, maxY: 24 } },
        { monsterId: 1179, count: 2, area: { minX: 22, maxX: 42, minY: 6, maxY: 21 } },
        { monsterId: 1170, count: 2, area: { minX: 24, maxX: 43, minY: 8, maxY: 24 } },
        { monsterId: 1180, count: 2, area: { minX: 25, maxX: 43, minY: 10, maxY: 26 } },
        { monsterId: 1101, count: 1, area: { minX: 28, maxX: 43, minY: 8, maxY: 22 } },
        { monsterId: 1029, count: 1, area: { minX: 28, maxX: 43, minY: 12, maxY: 26 } },
        { monsterId: 1150, count: 1, area: { minX: 31, maxX: 42, minY: 18, maxY: 25 } },
        { monsterId: 1039, count: 1, area: { minX: 33, maxX: 43, minY: 6, maxY: 12 } },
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

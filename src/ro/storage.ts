import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AccountProfile,
  CharacterData,
  CustomGatOverride,
  CustomSpriteOverride,
  InventorySlot,
} from './types';

interface RoGameDB extends DBSchema {
  accounts: {
    key: string;
    value: AccountProfile;
  };
  characters: {
    key: string;
    value: CharacterData;
    indexes: { 'by-account': string };
  };
  kafraStorage: {
    key: string; // accountId
    value: { accountId: string; items: InventorySlot[]; updatedAt: string };
  };
  customAssets: {
    key: string;
    value: CustomSpriteOverride;
  };
  customMaps: {
    key: string;
    value: CustomGatOverride;
  };
  settings: {
    key: string;
    value: { key: string; value: string };
  };
}

let dbPromise: Promise<IDBPDatabase<RoGameDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<RoGameDB>('ro-browser-playable-db', 2, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('accounts')) {
          db.createObjectStore('accounts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('characters')) {
          const store = db.createObjectStore('characters', { keyPath: 'id' });
          store.createIndex('by-account', 'accountId');
        }
        if (!db.objectStoreNames.contains('kafraStorage')) {
          db.createObjectStore('kafraStorage', { keyPath: 'accountId' });
        }
        if (!db.objectStoreNames.contains('customAssets')) {
          db.createObjectStore('customAssets', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('customMaps')) {
          db.createObjectStore('customMaps', { keyPath: 'mapId' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export async function loginOrRegisterAccount(params: {
  username: string;
  password: string;
  isRegister: boolean;
  offlineMode: boolean;
}): Promise<{
  account: AccountProfile;
  characters: CharacterData[];
  token: string | null;
  syncedWithServer: boolean;
}> {
  const db = await getDb();
  const cleanName = params.username.trim();

  if (!params.offlineMode) {
    const endpoint = params.isRegister ? '/api/auth/register' : '/api/auth/login';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cleanName, password: params.password }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      token?: string;
      account?: AccountProfile;
      characters?: CharacterData[];
    };
    if (!res.ok || !body.account || !body.token) {
      throw new Error(body.error || 'Authentication failed');
    }
    await db.put('settings', { key: 'lastUsername', value: body.account.username });
    return {
      account: body.account,
      characters: (body.characters || []).sort((a, b) => a.slot - b.slot),
      token: body.token,
      syncedWithServer: true,
    };
  }

  // Offline Single-Player Mode (IndexedDB only)
  const allAccs = await db.getAll('accounts');
  let account = allAccs.find((a) => a.username.toLowerCase() === cleanName.toLowerCase());
  if (!account) {
    account = {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      username: cleanName,
      createdAt: new Date().toISOString(),
      offlineOnly: true,
    };
    await db.put('accounts', account);
  }
  const characters = (await db.getAllFromIndex('characters', 'by-account', account.id)).sort(
    (a, b) => a.slot - b.slot
  );
  await db.put('settings', { key: 'lastUsername', value: account.username });
  return { account, characters, token: null, syncedWithServer: false };
}

export async function createCharacterOfflineOrApi(
  account: AccountProfile,
  slot: number,
  name: string,
  hairColor: string,
  offlineMode: boolean,
  authToken: string | null
): Promise<CharacterData> {
  const db = await getDb();

  if (!offlineMode && !account.offlineOnly) {
    if (!authToken) {
      throw new Error('Missing server session token.');
    }
    const res = await fetch(`/api/accounts/${encodeURIComponent(account.id)}/characters`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name, slot, hairColor }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      character?: CharacterData;
      error?: string;
    };
    if (!res.ok || !data.character) {
      throw new Error(data.error || 'Failed to create character');
    }
    return data.character;
  }

  const char: CharacterData = {
    id: `char_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    accountId: account.id,
    slot,
    name: name.trim().slice(0, 20),
    job: 'Novice',
    hairColor,
    baseLevel: 1,
    baseExp: 0,
    jobLevel: 1,
    jobExp: 0,
    statPoints: 6,
    skillPoints: 1,
    stats: { str: 5, agi: 5, vit: 5, int: 5, dex: 5, luk: 5 },
    hp: 100,
    maxHp: 100,
    sp: 30,
    maxSp: 30,
    zeny: 150,
    mapId: 'prt_fild08',
    saveMapId: 'prontera',
    saveX: 18,
    saveY: 22,
    x: 24,
    y: 18,
    direction: 0,
    inventory: [
      { itemId: 501, qty: 8 },
      { itemId: 512, qty: 5 },
    ],
    equipment: {
      weapon: 1201,
      armor: 2301,
      headgear: null,
      accessory: null,
    },
    equipmentRefine: { weapon: 0, armor: 0, headgear: 0, accessory: 0 },
    equipmentCards: { weapon: [], armor: [], headgear: [], accessory: [] },
    learnedSkills: { NV_FIRSTAID: 1 },
    quests: {},
    partyId: null,
    updatedAt: new Date().toISOString(),
  };

  await db.put('characters', char);
  return char;
}

export async function saveCharacterOffline(
  character: CharacterData
): Promise<{ savedAt: string }> {
  const db = await getDb();
  const updated: CharacterData = {
    ...character,
    updatedAt: new Date().toISOString(),
  };
  await db.put('characters', updated);
  return { savedAt: updated.updatedAt };
}

export async function deleteCharacterProgress(
  charId: string,
  offlineMode: boolean,
  authToken: string | null
): Promise<void> {
  const db = await getDb();
  if (offlineMode) {
    await db.delete('characters', charId);
    return;
  }
  if (!authToken) throw new Error('Missing server session token.');
  const res = await fetch(`/api/characters/${encodeURIComponent(charId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Could not delete character');
  }
}

export async function loadKafraStorage(
  accountId: string,
  offlineMode: boolean,
  authToken: string | null
): Promise<InventorySlot[]> {
  const db = await getDb();
  if (!offlineMode && authToken) {
    const res = await fetch(`/api/accounts/${encodeURIComponent(accountId)}/storage`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { items: InventorySlot[] };
      return data.items || [];
    }
    return [];
  }
  const local = await db.get('kafraStorage', accountId);
  return local?.items || [];
}

export async function saveKafraStorageOffline(
  accountId: string,
  items: InventorySlot[]
): Promise<void> {
  const db = await getDb();
  await db.put('kafraStorage', {
    accountId,
    items,
    updatedAt: new Date().toISOString(),
  });
}

export async function getLastUsername(): Promise<string> {
  const db = await getDb();
  const entry = await db.get('settings', 'lastUsername');
  return entry?.value || '';
}

export async function saveCustomAssetOverride(asset: CustomSpriteOverride): Promise<void> {
  const db = await getDb();
  await db.put('customAssets', asset);
}

export async function getAllCustomAssetOverrides(): Promise<CustomSpriteOverride[]> {
  const db = await getDb();
  return db.getAll('customAssets');
}

export async function saveCustomGatOverride(gat: CustomGatOverride): Promise<void> {
  const db = await getDb();
  await db.put('customMaps', gat);
}

export async function getAllCustomGatOverrides(): Promise<CustomGatOverride[]> {
  const db = await getDb();
  return db.getAll('customMaps');
}

export async function clearCustomAssets(): Promise<void> {
  const db = await getDb();
  await db.clear('customAssets');
  await db.clear('customMaps');
}

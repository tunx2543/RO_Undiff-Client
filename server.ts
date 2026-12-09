import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { ServerWorldManager } from './src/ro/serverEngine.ts';
import type {
  CharacterData,
  CharacterStats,
  EquipmentLoadout,
  InventorySlot,
  ItemDef,
  JobClass,
  JobDef,
  MapDef,
  MapId,
  MonsterDef,
  QuestDef,
  ServerMode,
  SkillDef,
} from './src/ro/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const PROCESSED_DIR = path.join(ROOT_DIR, 'processed-assets');
const SAVE_FILE = path.join(PROCESSED_DIR, 'local-accounts.json');

const ALLOWED_ROOT_DIRS = ['Ragexe', 'RagexeRE', 'Sakexe', 'XRay'] as const;
const ALLOWED_ROOT_FILES = ['NEMO-TH.rar'] as const;

export interface ClientArchiveItem {
  id: string;
  name: string;
  relativePath: string;
  category: 'Ragexe' | 'RagexeRE' | 'Sakexe/Hexed' | 'Sakexe/Un-Hexed' | 'XRay' | 'Patcher';
  year: string;
  date: string;
  ext: string;
  sizeBytes: number;
  status: 'Un-Diffed' | 'Hexed' | 'XRay' | 'Diff Script' | 'Patcher';
  loginBg?: 'OLD' | 'NEW' | 'BLACK';
  slots?: string;
  packetVer?: string;
  notes?: string;
}

export interface DiffByteChange {
  offsetHex: string;
  offsetDec: number;
  oldByte: number;
  newByte: number;
}

export interface DiffPatchEntry {
  id: string;
  label: string;
  rawName: string;
  category: string;
  groupId: string | null;
  recommended: boolean;
  bytes: DiffByteChange[];
}

export interface ParsedDiffFile {
  relativePath: string;
  name: string;
  ocrc: string;
  blurb: string;
  totalByteChanges: number;
  patches: DiffPatchEntry[];
}

interface StoredAccount {
  id: string;
  username: string;
  passwordHash?: string;
  createdAt: string;
}

interface LocalSaveStore {
  serverMode?: ServerMode;
  accounts: StoredAccount[];
  characters: CharacterData[];
  storageByAccount?: Record<string, { items: InventorySlot[]; updatedAt: string }>;
}

interface SessionRecord {
  token: string;
  accountId: string;
  username: string;
  expiresAt: number;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hex] = storedHash.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function sanitizeAccount(acc: StoredAccount) {
  return {
    id: acc.id,
    username: acc.username,
    createdAt: acc.createdAt,
  };
}

function loadSaveStore(): LocalSaveStore {
  try {
    if (fs.existsSync(SAVE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf-8')) as LocalSaveStore;
      if (Array.isArray(parsed.accounts) && Array.isArray(parsed.characters)) {
        return {
          serverMode: parsed.serverMode === 'renewal' ? 'renewal' : 'pre-renewal',
          accounts: parsed.accounts,
          characters: parsed.characters,
          storageByAccount: parsed.storageByAccount || {},
        };
      }
    }
  } catch (err) {
    console.warn('Could not read local-accounts.json, starting fresh store:', err);
  }
  return { serverMode: 'pre-renewal', accounts: [], characters: [], storageByAccount: {} };
}

function persistSaveStore(store: LocalSaveStore) {
  try {
    fs.mkdirSync(PROCESSED_DIR, { recursive: true });
    fs.writeFileSync(SAVE_FILE, JSON.stringify(store, null, 2));
  } catch (err) {
    console.warn('Could not write local-accounts.json:', err);
  }
}

function isPathAllowed(relPath: string): string | null {
  if (!relPath || relPath.includes('\0')) return null;
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_DIR, normalized);
  const relFromRoot = path.relative(ROOT_DIR, resolved).replace(/\\/g, '/');

  if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    return null;
  }

  const isAllowedFile = (ALLOWED_ROOT_FILES as readonly string[]).includes(relFromRoot);
  const isAllowedDir = (ALLOWED_ROOT_DIRS as readonly string[]).some(
    (dir) => relFromRoot === dir || relFromRoot.startsWith(`${dir}/`)
  );

  if (!isAllowedFile && !isAllowedDir) {
    return null;
  }
  return resolved;
}

function parseReadmeNotes(): Map<
  string,
  { packetVer?: string; loginBg?: 'OLD' | 'NEW' | 'BLACK'; notes?: string }
> {
  const metaMap = new Map<
    string,
    { packetVer?: string; loginBg?: 'OLD' | 'NEW' | 'BLACK'; notes?: string }
  >();
  const readmePaths = [
    path.join(ROOT_DIR, 'Sakexe', 'Hexed', 'README.md'),
    path.join(ROOT_DIR, 'XRay', 'Readme.md'),
  ];

  for (const readmePath of readmePaths) {
    if (!fs.existsSync(readmePath)) continue;
    const content = fs.readFileSync(readmePath, 'utf-8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('- ')) continue;
      const match = trimmed.match(/^-\s+([^\s]+)\s+-\s+(.+)$/);
      if (!match) continue;
      const key = match[1].trim();
      const desc = match[2].trim();

      let loginBg: 'OLD' | 'NEW' | 'BLACK' | undefined;
      if (desc.includes('OLD Login Background')) loginBg = 'OLD';
      else if (desc.includes('NEW Login Background')) loginBg = 'NEW';
      else if (desc.includes('BLACK Login Background')) loginBg = 'BLACK';

      const pvMatch = desc.match(/\[PACKETVER\s+(\d+)\]/i);
      const packetVer = pvMatch ? `PACKETVER ${pvMatch[1]}` : undefined;

      let notes: string | undefined;
      if (desc.includes('NOTE2') || desc.includes('NOTE3') || desc.includes('อ่าน NOTE')) {
        if (readmePath.includes('XRay') && key.includes('ragexeRE')) {
          notes = 'Renewal XRay (clientinfo.xml / rdata.grf)';
        } else if (
          desc.includes('NOTE2') ||
          key.includes('1015a') ||
          key.includes('1218a') ||
          key.includes('0401a')
        ) {
          notes = 'eA Trunk 13293+ / Stable 14287+';
        }
      }

      metaMap.set(key, { packetVer, loginBg, notes });
    }
  }
  return metaMap;
}

function buildItemMetadata(
  relPath: string,
  name: string,
  sizeBytes: number,
  readmeMeta: Map<
    string,
    { packetVer?: string; loginBg?: 'OLD' | 'NEW' | 'BLACK'; notes?: string }
  >
): ClientArchiveItem {
  const parts = relPath.split('/');
  const ext = path.extname(name).toLowerCase();
  const baseName = name.replace(/\.(rar|zip|diff)$/i, '');

  let category: ClientArchiveItem['category'] = 'Ragexe';
  let status: ClientArchiveItem['status'] = 'Un-Diffed';

  if (relPath === 'NEMO-TH.rar') {
    category = 'Patcher';
    status = 'Patcher';
  } else if (parts[0] === 'Ragexe') {
    category = 'Ragexe';
    status = 'Un-Diffed';
  } else if (parts[0] === 'RagexeRE') {
    category = 'RagexeRE';
    status = 'Un-Diffed';
  } else if (parts[0] === 'Sakexe' && parts[1] === 'Hexed') {
    category = 'Sakexe/Hexed';
    status = 'Hexed';
  } else if (parts[0] === 'Sakexe' && parts[1] === 'Un-Hexed') {
    category = 'Sakexe/Un-Hexed';
    status = ext === '.diff' ? 'Diff Script' : 'Un-Diffed';
  } else if (parts[0] === 'XRay') {
    category = 'XRay';
    status = 'XRay';
  }

  let year = 'Tool';
  const yearMatch = relPath.match(/\/(20\d{2})(?:\/|-)/);
  if (yearMatch) {
    year = yearMatch[1];
  } else if (category === 'Patcher') {
    year = 'Tool';
  }

  let date = '';
  const fullDateMatch = name.match(/(\d{4}-\d{2}-\d{2})/);
  if (fullDateMatch) {
    date = fullDateMatch[1];
  } else {
    const shortDateMatch = name.match(/kRO(?:sakexe|ragexeRE)(?:2006)?(\d{2})(\d{2})/);
    if (shortDateMatch && year !== 'Tool') {
      date = `${year}-${shortDateMatch[1]}-${shortDateMatch[2]}`;
    }
  }

  const slotsMatch = name.match(/\[(\d+\s*slots)\]/i);
  const slots = slotsMatch ? slotsMatch[1] : undefined;

  const docMeta = readmeMeta.get(baseName);
  let loginBg = docMeta?.loginBg;
  if (!loginBg && (category === 'Sakexe/Hexed' || category === 'XRay')) {
    if (/[ab](?:v2)?O(?:\[|$)/i.test(baseName)) loginBg = 'OLD';
    else if (/[ab](?:v2)?N(?:\[|$)/i.test(baseName)) loginBg = 'NEW';
    else if (/[ab](?:v2)?B(?:\[|$)/i.test(baseName)) loginBg = 'BLACK';
  }

  const extraNotes: string[] = [];
  if (docMeta?.notes) extraNotes.push(docMeta.notes);
  if (name.includes('unpacked')) extraNotes.push('Unpacked');
  if (name.includes('retry')) extraNotes.push('Retry build');
  if (name.includes('_J.')) extraNotes.push('Variant J');
  if (name.includes('_S.')) extraNotes.push('Variant S');
  if (category === 'Patcher') extraNotes.push('NEMO Diff Patcher (Thai Translation)');

  return {
    id: relPath,
    name,
    relativePath: relPath,
    category,
    year,
    date,
    ext,
    sizeBytes,
    status,
    loginBg,
    slots,
    packetVer: docMeta?.packetVer,
    notes: extraNotes.length > 0 ? extraNotes.join(' • ') : undefined,
  };
}

function scanCatalog(): ClientArchiveItem[] {
  const items: ClientArchiveItem[] = [];
  const readmeMeta = parseReadmeNotes();

  for (const file of ALLOWED_ROOT_FILES) {
    const full = path.join(ROOT_DIR, file);
    if (fs.existsSync(full)) {
      const stat = fs.statSync(full);
      if (stat.isFile()) {
        items.push(buildItemMetadata(file, file, stat.size, readmeMeta));
      }
    }
  }

  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (['.rar', '.zip', '.diff'].includes(ext)) {
          const relPath = path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
          const stat = fs.statSync(fullPath);
          items.push(buildItemMetadata(relPath, entry.name, stat.size, readmeMeta));
        }
      }
    }
  }

  for (const dir of ALLOWED_ROOT_DIRS) {
    walk(path.join(ROOT_DIR, dir));
  }

  return items.sort((a, b) => {
    if (a.category === 'Patcher' && b.category !== 'Patcher') return -1;
    if (b.category === 'Patcher' && a.category !== 'Patcher') return 1;
    return a.relativePath.localeCompare(b.relativePath);
  });
}

function parseDiffContent(relativePath: string, content: string): ParsedDiffFile {
  const lines = content.split(/\r?\n/);
  let ocrc = '';
  let blurb = '';
  const patchMap = new Map<string, DiffPatchEntry>();
  let totalByteChanges = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('OCRC:')) {
      ocrc = line.slice(5).trim();
      continue;
    }
    if (line.startsWith('BLURB:')) {
      blurb = line.slice(6).trim();
      continue;
    }

    const parts = line.split(':');
    if (parts.length < 4) continue;

    const rawName = parts[0];
    const offsetHex = parts[1];
    const oldByte = Number.parseInt(parts[2], 10);
    const newByte = Number.parseInt(parts[3], 10);
    const offsetDec = Number.parseInt(offsetHex, 16);

    if (Number.isNaN(offsetDec) || Number.isNaN(oldByte) || Number.isNaN(newByte)) continue;

    let entry = patchMap.get(rawName);
    if (!entry) {
      const stripped = rawName.replace(/^byte_/, '');
      const catMatch = stripped.match(/^\[([^\]]+)\]/);
      const category = catMatch ? catMatch[1] : 'General';
      let rest = catMatch ? stripped.slice(catMatch[0].length) : stripped;

      const groupMatch = rest.match(/^\(([^)]+)\)/);
      const groupId = groupMatch ? `${category}:${groupMatch[1]}` : null;
      if (groupMatch) {
        rest = rest.slice(groupMatch[0].length);
      }

      const recommended = /\(Recommended\)/i.test(rest);
      const label = rest.replace(/^_+/, '').replace(/_/g, ' ').trim();

      entry = {
        id: rawName,
        label,
        rawName,
        category,
        groupId,
        recommended,
        bytes: [],
      };
      patchMap.set(rawName, entry);
    }

    entry.bytes.push({
      offsetHex: `0x${offsetHex.toUpperCase()}`,
      offsetDec,
      oldByte,
      newByte,
    });
    totalByteChanges += 1;
  }

  return {
    relativePath,
    name: path.basename(relativePath),
    ocrc,
    blurb,
    totalByteChanges,
    patches: Array.from(patchMap.values()),
  };
}

function readProcessedJson<T>(relPath: string): T {
  const full = path.join(PROCESSED_DIR, relPath);
  return JSON.parse(fs.readFileSync(full, 'utf-8')) as T;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  const saveStore = loadSaveStore();
  const sessions = new Map<string, SessionRecord>();
  const authAttempts = new Map<string, { count: number; resetAt: number }>();

  const checkAuthRateLimit = (ipKey: string): boolean => {
    const now = Date.now();
    const rec = authAttempts.get(ipKey);
    if (!rec || now >= rec.resetAt) {
      authAttempts.set(ipKey, { count: 1, resetAt: now + 5 * 60 * 1000 });
      return true;
    }
    if (rec.count >= 40) return false;
    rec.count += 1;
    return true;
  };

  const createSession = (account: StoredAccount): SessionRecord => {
    const token = crypto.randomBytes(32).toString('hex');
    const rec: SessionRecord = {
      token,
      accountId: account.id,
      username: account.username,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };
    sessions.set(token, rec);
    return rec;
  };

  const getBearerSession = (authHeader?: string): SessionRecord | null => {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const rec = sessions.get(token);
    if (!rec) return null;
    if (Date.now() > rec.expiresAt) {
      sessions.delete(token);
      return null;
    }
    return rec;
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const session = getBearerSession(req.headers.authorization);
    if (!session) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    (req as Request & { session?: SessionRecord }).session = session;
    next();
  };

  let cachedCatalog: ClientArchiveItem[] | null = null;
  const getCatalog = () => {
    if (!cachedCatalog) {
      cachedCatalog = scanCatalog();
    }
    return cachedCatalog;
  };

  // Load authoritative rAthena DBs for Map Server Simulation
  const itemsDb = readProcessedJson<ItemDef[]>('db/items.json');
  const monstersDb = readProcessedJson<MonsterDef[]>('db/monsters.json');
  const skillsDb = readProcessedJson<SkillDef[]>('db/skills.json');
  const jobsDb = readProcessedJson<JobDef[]>('db/jobs.json');
  const mapsDb = readProcessedJson<MapDef[]>('db/maps.json');
  const questsDb = readProcessedJson<QuestDef[]>('db/quests.json');

  const socketsById = new Map<string, WebSocket>();
  const socketRoomMap = new Map<string, MapId>();
  const roomSockets = new Map<MapId, Set<string>>();

  const sendToSocket = (socketId: string, payload: unknown) => {
    const ws = socketsById.get(socketId);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  };

  const broadcastToMap = (mapId: MapId, payload: unknown, excludeSocketId?: string) => {
    const encoded = JSON.stringify(payload);
    for (const sid of roomSockets.get(mapId) || []) {
      if (sid === excludeSocketId) continue;
      const ws = socketsById.get(sid);
      if (ws && ws.readyState === 1) {
        ws.send(encoded);
      }
    }
  };

  const worldManager = new ServerWorldManager(
    {
      items: itemsDb,
      monsters: monstersDb,
      skills: skillsDb,
      jobs: jobsDb,
      maps: mapsDb,
      quests: questsDb,
    },
    {
      sendToSocket,
      broadcastToMap,
      persistCharacter: (updatedChar) => {
        const idx = saveStore.characters.findIndex((c) => c.id === updatedChar.id);
        const snap: CharacterData = {
          ...updatedChar,
          updatedAt: new Date().toISOString(),
        };
        if (idx >= 0) {
          saveStore.characters[idx] = snap;
        } else {
          saveStore.characters.push(snap);
        }
        persistSaveStore(saveStore);
      },
      getStorage: (accountId) => {
        return saveStore.storageByAccount?.[accountId]?.items || [];
      },
      saveStorage: (accountId, items) => {
        if (!saveStore.storageByAccount) saveStore.storageByAccount = {};
        saveStore.storageByAccount[accountId] = {
          items,
          updatedAt: new Date().toISOString(),
        };
        persistSaveStore(saveStore);
      },
    },
    saveStore.serverMode || 'pre-renewal'
  );

  // Authoritative 140ms Map Server Tick
  setInterval(() => {
    worldManager.stepWorldTick();
  }, 140);

  // Serve processed browser-ready Ragnarok assets (static fallback assets)
  app.use('/api/assets', express.static(PROCESSED_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: worldManager.getServerConfigSnapshot().mode,
      authoritativeServer: true,
      websocketReady: true,
    });
  });

  app.get('/api/compatibility-report', (_req, res) => {
    try {
      const report = readProcessedJson('COMPATIBILITY_REPORT.json');
      res.json(report);
    } catch {
      res.status(404).json({ error: 'Compatibility report not generated yet' });
    }
  });

  app.get('/api/server/config', (_req, res) => {
    res.json({ serverConfig: worldManager.getServerConfigSnapshot() });
  });

  app.post('/api/server/mode', requireAuth, (req, res) => {
    const requested = req.body?.mode;
    if (requested !== 'pre-renewal' && requested !== 'renewal') {
      res.status(400).json({ error: 'Invalid server mode. Use "pre-renewal" or "renewal".' });
      return;
    }
    saveStore.serverMode = requested;
    persistSaveStore(saveStore);
    const snap = worldManager.setServerMode(requested);
    res.json({ serverConfig: snap });
  });

  // Game databases & centralized configuration
  app.get('/api/game/config', (_req, res) => {
    try {
      const manifest = readProcessedJson('manifest.json');
      res.json({
        items: itemsDb,
        monsters: monstersDb,
        skills: skillsDb,
        jobs: jobsDb,
        maps: mapsDb,
        quests: questsDb,
        serverConfig: worldManager.getServerConfigSnapshot(),
        manifest,
      });
    } catch (err) {
      console.error('Failed to load game config:', err);
      res.status(500).json({ error: 'Processed game databases not found' });
    }
  });

  // Login Server: scrypt password authentication + Bearer sessions
  app.post('/api/auth/register', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Try again shortly.' });
      return;
    }
    const rawUser = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const username = rawUser.slice(0, 24);
    if (!username || username.length < 2) {
      res.status(400).json({ error: 'Username must be at least 2 characters.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const existing = saveStore.accounts.find(
      (a) => a.username.toLowerCase() === username.toLowerCase()
    );
    if (existing) {
      res.status(409).json({ error: 'Account username already exists. Sign in instead.' });
      return;
    }

    const account: StoredAccount = {
      id: `acc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      username,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    saveStore.accounts.push(account);
    persistSaveStore(saveStore);

    const session = createSession(account);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      account: sanitizeAccount(account),
      characters: [],
    });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Try again shortly.' });
      return;
    }
    const rawUser = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const username = rawUser.slice(0, 24);
    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const account = saveStore.accounts.find(
      (a) => a.username.toLowerCase() === username.toLowerCase()
    );
    if (!account) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (!account.passwordHash) {
      // Legacy migrated account without passwordHash: require >= 6 chars to initialize password once
      if (password.length < 6) {
        res.status(400).json({
          error: 'Legacy account requires setting a password (minimum 6 characters).',
        });
        return;
      }
      account.passwordHash = hashPassword(password);
      persistSaveStore(saveStore);
    } else if (!verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const session = createSession(account);
    const characters = saveStore.characters
      .filter((c) => c.accountId === account.id)
      .sort((a, b) => a.slot - b.slot);

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      account: sanitizeAccount(account),
      characters,
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const session = (req as Request & { session?: SessionRecord }).session;
    if (session) sessions.delete(session.token);
    res.json({ ok: true });
  });

  // Character Server APIs (protected by Bearer token + ownership check)
  app.get('/api/accounts/:accountId/characters', requireAuth, (req, res) => {
    const session = (req as Request & { session?: SessionRecord }).session!;
    if (session.accountId !== req.params.accountId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const characters = saveStore.characters
      .filter((c) => c.accountId === req.params.accountId)
      .sort((a, b) => a.slot - b.slot);
    res.json({ characters });
  });

  app.post('/api/accounts/:accountId/characters', requireAuth, (req, res) => {
    const session = (req as Request & { session?: SessionRecord }).session!;
    const { accountId } = req.params;
    if (session.accountId !== accountId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const name = rawName.slice(0, 20);
    const slot = Number(req.body?.slot ?? 0);
    const hairColor = typeof req.body?.hairColor === 'string' ? req.body.hairColor : 'chestnut';

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Character name must be at least 2 characters' });
      return;
    }
    if (slot < 0 || slot > 2) {
      res.status(400).json({ error: 'Slot must be 0, 1, or 2' });
      return;
    }

    const existing = saveStore.characters.find(
      (c) => c.accountId === accountId && c.slot === slot
    );
    if (existing) {
      res.status(409).json({ error: 'Character slot already occupied' });
      return;
    }

    const char: CharacterData = {
      id: `char_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      accountId,
      slot,
      name,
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

    saveStore.characters.push(char);
    persistSaveStore(saveStore);
    res.status(201).json({ character: char });
  });

  app.get('/api/accounts/:accountId/storage', requireAuth, (req, res) => {
    const session = (req as Request & { session?: SessionRecord }).session!;
    if (session.accountId !== req.params.accountId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const entry = saveStore.storageByAccount?.[req.params.accountId];
    res.json({
      items: entry?.items || [],
      updatedAt: entry?.updatedAt || null,
    });
  });

  app.delete('/api/characters/:charId', requireAuth, (req, res) => {
    const session = (req as Request & { session?: SessionRecord }).session!;
    const idx = saveStore.characters.findIndex(
      (c) => c.id === req.params.charId && c.accountId === session.accountId
    );
    if (idx < 0) {
      res.status(404).json({ error: 'Character not found' });
      return;
    }
    saveStore.characters.splice(idx, 1);
    persistSaveStore(saveStore);
    res.json({ deleted: true });
  });

  // Explicitly block arbitrary client-submitted EXP/Zeny/Inventory overwrites
  app.put('/api/characters/:charId', (_req, res) => {
    res.status(403).json({
      error:
        'Direct client state overwrite is disabled in authoritative server mode. All progression happens via server-validated WebSocket actions.',
    });
  });

  // Preserved Original Client Archive & Diff APIs
  app.get('/api/catalog', (_req, res) => {
    try {
      const items = getCatalog();
      res.json({ total: items.length, items });
    } catch (err) {
      console.error('Failed to scan catalog:', err);
      res.status(500).json({ error: 'Failed to scan client archive' });
    }
  });

  app.get('/api/download', (req, res) => {
    const reqPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = isPathAllowed(reqPath);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Archive file not found' });
      return;
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      res.status(400).json({ error: 'Requested path is not a file' });
      return;
    }
    res.download(resolved, path.basename(resolved));
  });

  app.get('/api/diffs', (_req, res) => {
    const items = getCatalog().filter((item) => item.ext === '.diff');
    res.json({ diffs: items });
  });

  app.get('/api/diff', (req, res) => {
    const reqPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = isPathAllowed(reqPath);
    if (!resolved || !resolved.toLowerCase().endsWith('.diff') || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Diff file not found' });
      return;
    }
    try {
      const content = fs.readFileSync(resolved, 'utf-8');
      const parsed = parseDiffContent(reqPath.replace(/\\/g, '/'), content);
      res.json(parsed);
    } catch (err) {
      console.error('Failed to parse diff file:', err);
      res.status(500).json({ error: 'Failed to parse diff file' });
    }
  });

  app.get('/api/guides', (_req, res) => {
    const files = [
      { id: 'main', title: 'Main Repository Overview', path: 'README.md' },
      { id: 'sakexe-hexed', title: 'Sakexe Hexed Clients (2005–2009)', path: 'Sakexe/Hexed/README.md' },
      { id: 'xray', title: 'XRay Clients & Renewal Setup', path: 'XRay/Readme.md' },
    ];
    const guides = files.map((f) => {
      const full = path.join(ROOT_DIR, f.path);
      const content = fs.existsSync(full) ? fs.readFileSync(full, 'utf-8') : '';
      return { ...f, content };
    });
    res.json({ guides });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);

  // Authoritative Real-Time Map Server WebSocket Gateway on port 3000 (/ws)
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  let socketSeq = 1;

  const setSocketMapRoom = (socketId: string, mapId: MapId) => {
    const prev = socketRoomMap.get(socketId);
    if (prev && prev !== mapId) {
      roomSockets.get(prev)?.delete(socketId);
    }
    socketRoomMap.set(socketId, mapId);
    if (!roomSockets.has(mapId)) roomSockets.set(mapId, new Set());
    roomSockets.get(mapId)?.add(socketId);
  };

  wss.on('connection', (socket) => {
    const socketId = `peer_${Date.now()}_${socketSeq++}`;
    socketsById.set(socketId, socket);
    let authedSession: SessionRecord | null = null;
    let msgWindowStart = Date.now();
    let msgCount = 0;

    socket.send(
      JSON.stringify({
        type: 'session:ready',
        socketId,
        mode: worldManager.getServerConfigSnapshot().mode,
        authoritative: true,
      })
    );

    socket.on('message', (raw) => {
      try {
        const now = Date.now();
        if (now - msgWindowStart > 1000) {
          msgWindowStart = now;
          msgCount = 0;
        }
        msgCount += 1;
        if (msgCount > 45) return; // Rate limit flood protection

        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          charId?: string;
          x?: number;
          y?: number;
          direction?: number;
          facingLeft?: boolean;
          mobUid?: string;
          skillId?: string;
          targetMobUid?: string | null;
          dropUid?: string;
          portalId?: string;
          action?: string;
          itemId?: number;
          slotKey?: keyof EquipmentLoadout;
          cardItemId?: number;
          targetJob?: Exclude<JobClass, 'Novice'>;
          statKey?: keyof CharacterStats;
          partyNameOrId?: string;
          text?: string;
          scope?: 'map' | 'global';
        };

        if (msg.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }

        if (msg.type === 'player:join') {
          const session = msg.token ? sessions.get(msg.token) : null;
          if (!session || Date.now() > session.expiresAt) {
            socket.send(JSON.stringify({ type: 'auth:error', error: 'Invalid or expired session token.' }));
            return;
          }
          const char = saveStore.characters.find(
            (c) => c.id === msg.charId && c.accountId === session.accountId
          );
          if (!char) {
            socket.send(JSON.stringify({ type: 'auth:error', error: 'Character not found on account.' }));
            return;
          }
          authedSession = session;
          setSocketMapRoom(socketId, char.mapId);
          worldManager.joinPlayer(socketId, session.accountId, char);
          return;
        }

        if (!authedSession) {
          return;
        }

        if (msg.type === 'player:move') {
          worldManager.handleMove(
            socketId,
            Number(msg.x),
            Number(msg.y),
            Number(msg.direction ?? 0),
            Boolean(msg.facingLeft)
          );
        } else if (msg.type === 'player:warp' && typeof msg.portalId === 'string') {
          worldManager.handlePortalWarp(socketId, msg.portalId);
          const updated = worldManager.getActivePlayer(socketId);
          if (updated) {
            setSocketMapRoom(socketId, updated.char.mapId);
          }
        } else if (msg.type === 'combat:attack' && typeof msg.mobUid === 'string') {
          worldManager.handleBasicAttack(socketId, msg.mobUid);
        } else if (msg.type === 'combat:skill' && typeof msg.skillId === 'string') {
          worldManager.handleSkill(socketId, msg.skillId, msg.targetMobUid);
        } else if (msg.type === 'drop:pickup' && typeof msg.dropUid === 'string') {
          worldManager.handlePickupDrop(socketId, msg.dropUid);
        } else if (
          msg.type === 'item:action' &&
          (msg.action === 'use' ||
            msg.action === 'equip' ||
            msg.action === 'unequip' ||
            msg.action === 'discard')
        ) {
          worldManager.handleInventoryAction(socketId, msg.action, {
            itemId: msg.itemId,
            slotKey: msg.slotKey,
          });
        } else if (msg.type === 'stat:allocate' && typeof msg.statKey === 'string') {
          worldManager.handleAllocateStat(socketId, msg.statKey);
        } else if (msg.type === 'player:respawn') {
          worldManager.handleRespawn(socketId);
          const updated = worldManager.getActivePlayer(socketId);
          if (updated) setSocketMapRoom(socketId, updated.char.mapId);
        } else if (msg.type === 'npc:action' && typeof msg.action === 'string') {
          worldManager.handleNpcAction(socketId, msg.action, {
            itemId: msg.itemId,
            slotKey: msg.slotKey,
            cardItemId: msg.cardItemId,
            targetJob: msg.targetJob,
          });
        } else if (
          msg.type === 'party:action' &&
          (msg.action === 'create' || msg.action === 'join' || msg.action === 'leave')
        ) {
          worldManager.handlePartyAction(socketId, msg.action, msg.partyNameOrId);
        } else if (msg.type === 'chat:send' && typeof msg.text === 'string') {
          const clean = msg.text.trim().slice(0, 160);
          if (!clean) return;
          const active = worldManager.getActivePlayer(socketId);
          if (!active) return;
          const chatPayload = {
            type: 'chat:message',
            message: {
              id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              sender: active.char.name,
              job: active.char.job,
              mapId: msg.scope === 'global' ? 'global' : active.char.mapId,
              text: clean,
              ts: new Date().toISOString(),
            },
          };
          if (msg.scope === 'global') {
            const encoded = JSON.stringify(chatPayload);
            for (const peer of wss.clients) {
              if (peer.readyState === 1) peer.send(encoded);
            }
          } else {
            broadcastToMap(active.char.mapId, chatPayload);
          }
        }
      } catch {
        // Ignore malformed packets
      }
    });

    socket.on('close', () => {
      worldManager.leavePlayer(socketId);
      const room = socketRoomMap.get(socketId);
      if (room) roomSockets.get(room)?.delete(socketId);
      socketRoomMap.delete(socketId);
      socketsById.delete(socketId);
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RO Browser Edition authoritative server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});

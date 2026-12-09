import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  fetchPublicTournamentStateFromFirestoreRest,
  lookupAccessCodeInFirestoreRest,
} from './server/firestoreRest.ts';
import { createInitialTournamentState } from './server/seed.ts';
import type {
  AdminAccountView,
  AppBrandingSettings,
  AuthSession,
  GroupLegMode,
  LiveObservationCaption,
  Match,
  MatchAIAnalysis,
  MatchEvent,
  Player,
  PublicTournamentState,
  Team,
  Ticket,
  TicketBgTemplate,
  TicketShape,
  TicketShapeStyle,
  TournamentFormat,
  UserRole,
  VideoAnalysisRecord,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'cfl_db.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredCredential {
  codeHash: string;
  codeSalt: string;
  updatedAt: string;
}

interface StoredAccessAccount {
  id: string;
  role: 'team' | 'ticketing' | 'stats';
  label: string;
  teamId?: string;
  codeHash: string;
  codeSalt: string;
  displayCode: string;
  updatedAt: string;
}

interface ServerDriveConnection {
  connected: boolean;
  accountType: 'admin' | 'linked';
  accountLabel: string;
  folderId: string | null;
  connectedAt: string;
}

interface FullDatabase {
  state: PublicTournamentState;
  adminAuth: StoredCredential | null;
  accessAccounts: StoredAccessAccount[];
  hasLocalMutations?: boolean;
  hasCloudPrivateTickets?: boolean;
  driveConnection?: ServerDriveConnection | null;
}

function hashCode(code: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(code, salt, 64).toString('hex');
  return { hash: derived, salt };
}

function verifyHashedCode(input: string, hashHex: string, saltHex: string): boolean {
  try {
    const derived = crypto.scryptSync(input, saltHex, 64);
    const stored = Buffer.from(hashHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function verifyPlainCodeConstantTime(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function signSessionToken(session: AuthSession): string {
  const payload = {
    ...session,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string | undefined): AuthSession | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!verifyPlainCodeConstantTime(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthSession & { exp: number };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return {
      role: parsed.role,
      label: parsed.label,
      teamId: parsed.teamId,
    };
  } catch {
    return null;
  }
}

const DEFAULT_APP_BRANDING: AppBrandingSettings = {
  appName: 'FutsalPro CFL',
  appShortTagline: 'Official Tournament Hub',
  headerTitle: 'FutsalPro CFL',
  headerLogoUrl: '',
  headerShowLogo: true,
  headerAccentColor: '#059669',
  heroImageUrl: '',
  footerTitle: 'Ciamis Futsal League (CFL) 2026 · GOR Gelanggang Galuh Taruna (GGT) Ciamis',
  footerDescription: 'FutsalPro Youth Analytics & Tournament Hub',
  footerCopyright: '© 2026 Panitia Resmi Ciamis Futsal League',
  footerLogoUrl: '',
  footerShowLogo: true,
  organizerName: 'Asosiasi Futsal Kabupaten Ciamis & Panitia CFL',
  footerContactPhone: '',
  footerContactEmail: '',
  socialInstagram: '',
};

function sanitizeBrandingImageRef(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 900_000) return '';
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(trimmed) ||
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('/src/assets/')
  ) {
    return trimmed;
  }
  return '';
}

function loadDatabase(): FullDatabase {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as FullDatabase;
      if (parsed && parsed.state && Array.isArray(parsed.state.teams)) {
        if (!parsed.state.settings.branding) {
          parsed.state.settings.branding = { ...DEFAULT_APP_BRANDING };
        } else {
          parsed.state.settings.branding = {
            ...DEFAULT_APP_BRANDING,
            ...parsed.state.settings.branding,
          };
        }
        const td = parsed.state.settings.ticketDesign;
        if (td) {
          if (!td.ticketShape) td.ticketShape = 'standard';
          if (!td.standardDesign) {
            td.standardDesign = {
              bgTemplate: td.bgTemplate || 'emerald_court',
              customBgDataUrl: td.customBgDataUrl || '',
              accentColor: td.accentColor || '#10b981',
              textColor: td.textColor || '#ffffff',
            };
          }
          if (!td.wristbandDesign) {
            td.wristbandDesign = {
              bgTemplate: 'slate_night',
              customBgDataUrl: '',
              accentColor: td.accentColor || '#34d399',
              textColor: td.textColor || '#ffffff',
            };
          }
        }
        if (!Array.isArray(parsed.state.videoAnalyses)) {
          parsed.state.videoAnalyses = [];
        }
        return parsed;
      }
    } catch (err) {
      console.error('Failed to parse existing DB, re-initializing:', err);
    }
  }
  const initial: FullDatabase = {
    state: {
      ...createInitialTournamentState(),
      videoAnalyses: [],
    },
    adminAuth: null,
    accessAccounts: [],
  };
  saveDatabase(initial);
  return initial;
}

function saveDatabase(database: FullDatabase): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(database, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

const db: FullDatabase = loadDatabase();
const sseClients = new Set<express.Response>();

function sanitizePublicState(
  includeSensitiveTickets: boolean,
  includeAllVideoAnalyses = includeSensitiveTickets
): PublicTournamentState {
  const allVideos = Array.isArray(db.state.videoAnalyses) ? db.state.videoAnalyses : [];
  const visibleVideos = includeAllVideoAnalyses
    ? allVideos
    : allVideos.filter((v) => v.isShared);
  if (includeSensitiveTickets) {
    return {
      ...db.state,
      videoAnalyses: visibleVideos,
    };
  }
  return {
    ...db.state,
    videoAnalyses: visibleVideos,
    tickets: db.state.tickets.map((t) => ({
      id: t.id,
      code: 'CFL26-••••',
      matchId: t.matchId,
      matchLabel: t.matchLabel,
      matchDate: t.matchDate,
      category: t.category,
      price: t.price,
      status: t.status,
    })),
  };
}

function broadcastState(opts?: {
  markLocalMutation?: boolean;
  preserveUpdatedAt?: string;
}): void {
  if (opts?.markLocalMutation !== false) {
    db.hasLocalMutations = true;
  }
  db.state.updatedAt = opts?.preserveUpdatedAt || new Date().toISOString();
  saveDatabase(db);
  const payload = JSON.stringify(sanitizePublicState(false, false));
  for (const res of sseClients) {
    try {
      res.write(`event: state\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

function applyCloudPublicState(cloudState: PublicTournamentState): void {
  const incomingTickets = Array.isArray(cloudState.tickets) ? cloudState.tickets : [];
  const hasUnmaskedIncoming = incomingTickets.some((t) => t.code && !t.code.includes('•'));
  const hasUnmaskedLocal = db.state.tickets.some((t) => t.code && !t.code.includes('•'));
  const keepLocalPrivateTickets =
    hasUnmaskedLocal && !hasUnmaskedIncoming && incomingTickets.length > 0;

  db.state = {
    settings: {
      ...db.state.settings,
      ...(cloudState.settings ?? {}),
      branding: {
        ...DEFAULT_APP_BRANDING,
        ...(cloudState.settings?.branding ?? {}),
      },
    },
    teams: Array.isArray(cloudState.teams) ? cloudState.teams : db.state.teams,
    players: Array.isArray(cloudState.players) ? cloudState.players : db.state.players,
    matches: Array.isArray(cloudState.matches) ? cloudState.matches : db.state.matches,
    gallery: Array.isArray(cloudState.gallery) ? cloudState.gallery : db.state.gallery,
    notifications: Array.isArray(cloudState.notifications)
      ? cloudState.notifications
      : db.state.notifications,
    videoAnalyses: Array.isArray(cloudState.videoAnalyses)
      ? cloudState.videoAnalyses
      : db.state.videoAnalyses ?? [],
    tickets: keepLocalPrivateTickets ? db.state.tickets : incomingTickets,
    updatedAt: cloudState.updatedAt || new Date().toISOString(),
  };
  db.hasLocalMutations = false;
  if (hasUnmaskedIncoming) {
    db.hasCloudPrivateTickets = true;
  }
  broadcastState({
    markLocalMutation: false,
    preserveUpdatedAt: db.state.updatedAt,
  });
}

async function hydrateFromPublicFirestoreOnBoot(): Promise<void> {
  try {
    const cloudState = await fetchPublicTournamentStateFromFirestoreRest();
    if (!cloudState) return;
    const cloudMs = Date.parse(cloudState.updatedAt) || 0;
    const localMs = Date.parse(db.state.updatedAt) || 0;
    if (!db.hasLocalMutations || cloudMs > localMs) {
      applyCloudPublicState(cloudState);
    }
  } catch (err) {
    console.error('Boot cloud hydration warning:', err);
  }
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

class GeminiRouteError extends Error {
  httpStatus: number;
  constructor(httpStatus: number, message: string) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

function parseGeminiErrorInfo(err: unknown): {
  httpStatus: number;
  message: string;
  retryable: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err || '');
  let parsedCode: number | undefined;
  let parsedStatus = '';
  let parsedMessage = raw;

  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      const obj = JSON.parse(trimmed) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (obj?.error) {
        parsedCode = obj.error.code;
        parsedStatus = String(obj.error.status || '');
        parsedMessage = String(obj.error.message || raw);
      }
    }
  } catch {
    // ignore JSON parse failure
  }

  const errStatus =
    typeof (err as { status?: number })?.status === 'number'
      ? (err as { status: number }).status
      : parsedCode;
  const upper = `${parsedStatus} ${parsedMessage} ${raw}`.toUpperCase();

  if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || errStatus === 403) {
    return {
      httpStatus: errStatus === 403 ? 403 : 400,
      message:
        'API Key Gemini belum valid atau tidak memiliki izin. Periksa kunci API Anda di Settings > Secrets.',
      retryable: false,
    };
  }
  if (
    errStatus === 429 ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('QUOTA') ||
    upper.includes('RATE_LIMIT')
  ) {
    return {
      httpStatus: 429,
      message:
        'Batas permintaan AI sementara tercapai (429). Tunggu beberapa detik lalu coba kembali, atau gunakan API key berbayar di Settings > Secrets.',
      retryable: true,
    };
  }
  if (
    errStatus === 503 ||
    errStatus === 502 ||
    errStatus === 500 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED') ||
    upper.includes('TRY AGAIN LATER') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('FETCH FAILED')
  ) {
    return {
      httpStatus: 503,
      message:
        'Server AI Gemini sedang mengalami lonjakan trafik sementara (503). Sistem sudah mencoba model cadangan; silakan coba kembali beberapa saat lagi.',
      retryable: true,
    };
  }
  if (errStatus === 404 || upper.includes('NOT_FOUND')) {
    return {
      httpStatus: 404,
      message: 'Model AI yang diminta tidak tersedia saat ini. Silakan coba kembali.',
      retryable: false,
    };
  }
  return {
    httpStatus: 500,
    message: parsedMessage || 'Gagal menghubungi layanan AI Gemini.',
    retryable: false,
  };
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateGeminiWithResilience(
  ai: GoogleGenAI,
  opts: {
    contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
    config: Record<string, unknown>;
    fastLive?: boolean;
  }
) {
  const modelsToTry: Array<{ model: string; retries: number; baseDelayMs: number; stripThinking: boolean }> =
    opts.fastLive
      ? [
          { model: 'gemini-4-hydrogen', retries: 1, baseDelayMs: 650, stripThinking: false },
          { model: 'gemini-3.1-flash-lite', retries: 1, baseDelayMs: 900, stripThinking: true },
        ]
      : [
          { model: 'gemini-4-hydrogen', retries: 2, baseDelayMs: 850, stripThinking: false },
          { model: 'gemini-3.1-flash-lite', retries: 2, baseDelayMs: 1100, stripThinking: true },
        ];

  let lastErrorInfo: { httpStatus: number; message: string; retryable: boolean } | null = null;

  for (const plan of modelsToTry) {
    const configToSend = { ...opts.config };
    if (plan.stripThinking && 'thinkingConfig' in configToSend) {
      delete configToSend.thinkingConfig;
    }

    for (let attempt = 0; attempt <= plan.retries; attempt++) {
      try {
        return await ai.models.generateContent({
          model: plan.model,
          contents: opts.contents,
          config: configToSend,
        });
      } catch (err) {
        const info = parseGeminiErrorInfo(err);
        lastErrorInfo = info;
        if (!info.retryable) {
          throw new GeminiRouteError(info.httpStatus, info.message);
        }
        if (attempt < plan.retries) {
          const jitter = Math.round(Math.random() * 250);
          await waitMs(plan.baseDelayMs * (attempt + 1) + jitter);
        }
      }
    }
  }

  throw new GeminiRouteError(
    lastErrorInfo?.httpStatus || 503,
    lastErrorInfo?.message ||
      'Server AI sedang mengalami lonjakan permintaan sementara (503). Silakan coba lagi sebentar.'
  );
}

function recalculatePlayerStatsFromMatches(): void {
  for (const player of db.state.players) {
    let goals = 0;
    let assists = 0;
    let yellowCards = 0;
    let redCards = 0;
    let saves = 0;
    let fouls = 0;

    for (const match of db.state.matches) {
      if (match.status === 'scheduled') continue;
      for (const ev of match.events) {
        if (ev.playerId !== player.id) continue;
        if (ev.type === 'goal') goals += 1;
        if (ev.type === 'assist') assists += 1;
        if (ev.type === 'yellow_card') yellowCards += 1;
        if (ev.type === 'red_card') redCards += 1;
        if (ev.type === 'save') saves += 1;
        if (ev.type === 'foul') fouls += 1;
      }
    }
    if (goals > 0 || assists > 0 || yellowCards > 0 || redCards > 0 || saves > 0) {
      player.stats.goals = Math.max(player.stats.goals, goals);
      player.stats.assists = Math.max(player.stats.assists, assists);
      player.stats.yellowCards = yellowCards;
      player.stats.redCards = redCards;
      if (saves > 0) player.stats.saves = Math.max(player.stats.saves, saves);
      if (fouls > 0) player.stats.fouls = Math.max(player.stats.fouls, fouls);
    }
  }
}

function extractBearerSession(req: express.Request): AuthSession | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return verifySessionToken(header.slice(7).trim());
}

function requireRole(roles: UserRole[]) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    const session = extractBearerSession(req);
    if (!session || !roles.includes(session.role)) {
      res.status(401).json({ error: 'Akses ditolak. Silakan masuk dengan kode akses yang sesuai.' });
      return;
    }
    (req as express.Request & { authSession?: AuthSession }).authSession = session;
    next();
  };
}

function getSession(req: express.Request): AuthSession | undefined {
  return (req as express.Request & { authSession?: AuthSession }).authSession;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // SSE real-time stream
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const session = extractBearerSession(req);
    const privileged = session?.role === 'admin' || session?.role === 'ticketing';
    const canSeeAllVideos = Boolean(
      session && ['admin', 'stats', 'team'].includes(session.role)
    );
    res.write(
      `event: state\ndata: ${JSON.stringify(sanitizePublicState(Boolean(privileged), canSeeAllVideos))}\n\n`
    );
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // Public state fetch & sync metadata
  app.get('/api/state', (req, res) => {
    const session = extractBearerSession(req);
    const privileged = session?.role === 'admin' || session?.role === 'ticketing';
    const canSeeAllVideos = Boolean(
      session && ['admin', 'stats', 'team'].includes(session.role)
    );
    res.json(sanitizePublicState(Boolean(privileged), canSeeAllVideos));
  });

  app.get('/api/state/sync-info', (_req, res) => {
    res.json({
      updatedAt: db.state.updatedAt,
      hasLocalMutations: Boolean(db.hasLocalMutations),
    });
  });

  let lastCloudPullAt = 0;
  app.post('/api/state/pull-cloud', async (req, res) => {
    try {
      const session = extractBearerSession(req);
      const privileged = session?.role === 'admin' || session?.role === 'ticketing';
      const canSeeAllVideos = Boolean(
        session && ['admin', 'stats', 'team'].includes(session.role)
      );
      const now = Date.now();
      if (now - lastCloudPullAt < 1500) {
        res.json({
          updated: false,
          state: sanitizePublicState(Boolean(privileged), canSeeAllVideos),
        });
        return;
      }
      lastCloudPullAt = now;

      const cloudState = await fetchPublicTournamentStateFromFirestoreRest();
      if (!cloudState) {
        res.json({
          updated: false,
          state: sanitizePublicState(Boolean(privileged), canSeeAllVideos),
        });
        return;
      }

      const cloudMs = Date.parse(cloudState.updatedAt) || 0;
      const localMs = Date.parse(db.state.updatedAt) || 0;
      if (!db.hasLocalMutations || cloudMs > localMs) {
        applyCloudPublicState(cloudState);
        res.json({
          updated: true,
          state: sanitizePublicState(Boolean(privileged), canSeeAllVideos),
        });
        return;
      }
      res.json({
        updated: false,
        state: sanitizePublicState(Boolean(privileged), canSeeAllVideos),
      });
    } catch {
      res.status(500).json({ error: 'Gagal menyinkronkan data dari cloud.' });
    }
  });

  // Auth status & claim / login
  app.get('/api/auth/status', (_req, res) => {
    const adminConfigured = Boolean(
      (process.env.ADMIN_ACCESS_CODE && process.env.ADMIN_ACCESS_CODE.trim().length > 0) ||
        db.adminAuth?.codeHash
    );
    res.json({
      adminConfigured,
      accountCount: db.accessAccounts.length,
    });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    const envCode = process.env.ADMIN_ACCESS_CODE?.trim();
    if (envCode || db.adminAuth?.codeHash) {
      res.status(409).json({ error: 'Kode admin sudah dikonfigurasi. Silakan gunakan form masuk.' });
      return;
    }
    const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (rawCode.length < 4 || rawCode.length > 64) {
      res.status(400).json({ error: 'Kode admin harus 4–64 karakter.' });
      return;
    }
    const { hash, salt } = hashCode(rawCode);
    db.adminAuth = {
      codeHash: hash,
      codeSalt: salt,
      updatedAt: new Date().toISOString(),
    };
    saveDatabase(db);

    const session: AuthSession = { role: 'admin', label: 'Admin Turnamen CFL' };
    const token = signSessionToken(session);
    res.json({ token, session });
  });

  const loginRateMap = new Map<string, { count: number; resetAt: number }>();

  app.post('/api/auth/login', async (req, res) => {
    try {
      const ipKey = req.ip || 'unknown';
      const now = Date.now();
      const bucket = loginRateMap.get(ipKey);
      if (bucket && now < bucket.resetAt) {
        if (bucket.count >= 15) {
          res.status(429).json({ error: 'Terlalu banyak percobaan login. Tunggu 1 menit lalu coba lagi.' });
          return;
        }
        bucket.count += 1;
      } else {
        loginRateMap.set(ipKey, { count: 1, resetAt: now + 60_000 });
      }

      const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (!rawCode) {
        res.status(400).json({ error: 'Masukkan kode akses.' });
        return;
      }

      // 1. Check Admin code (env overrides DB hash)
      const envAdmin = process.env.ADMIN_ACCESS_CODE?.trim();
      if (envAdmin && verifyPlainCodeConstantTime(rawCode, envAdmin)) {
        const session: AuthSession = { role: 'admin', label: 'Admin Turnamen CFL' };
        res.json({ token: signSessionToken(session), session });
        return;
      }
      if (!envAdmin && db.adminAuth && verifyHashedCode(rawCode, db.adminAuth.codeHash, db.adminAuth.codeSalt)) {
        const session: AuthSession = { role: 'admin', label: 'Admin Turnamen CFL' };
        res.json({ token: signSessionToken(session), session });
        return;
      }

      // 2. Check Cloud Firestore access_code_index (works across all devices/browsers without Google login)
      const cloudLookup = await lookupAccessCodeInFirestoreRest(rawCode);
      if (cloudLookup.found && cloudLookup.record) {
        if (!cloudLookup.record.active) {
          res.status(401).json({ error: 'Kode akses ini sudah dinonaktifkan oleh admin.' });
          return;
        }
        const { hash, salt } = hashCode(rawCode);
        const existingIdx = db.accessAccounts.findIndex((a) => a.id === cloudLookup.record!.id);
        const cachedRecord: StoredAccessAccount = {
          id: cloudLookup.record.id || `acc-${Date.now()}`,
          role: cloudLookup.record.role,
          label: cloudLookup.record.label,
          teamId: cloudLookup.record.teamId,
          codeHash: hash,
          codeSalt: salt,
          displayCode: rawCode,
          updatedAt: cloudLookup.record.updatedAt || new Date().toISOString(),
        };
        if (existingIdx >= 0) {
          db.accessAccounts[existingIdx] = cachedRecord;
        } else {
          db.accessAccounts.push(cachedRecord);
        }
        saveDatabase(db);

        const session: AuthSession = {
          role: cloudLookup.record.role,
          label: cloudLookup.record.label,
          teamId: cloudLookup.record.teamId,
        };
        res.json({ token: signSessionToken(session), session });
        return;
      }

      // 3. Fallback to local accessAccounts (for codes created offline/local without cloud sync)
      for (const acc of db.accessAccounts) {
        if (verifyHashedCode(rawCode, acc.codeHash, acc.codeSalt)) {
          const session: AuthSession = {
            role: acc.role,
            label: acc.label,
            teamId: acc.teamId,
          };
          res.json({ token: signSessionToken(session), session });
          return;
        }
      }

      res.status(401).json({ error: 'Kode akses tidak valid. Periksa kembali kode dari panitia/admin.' });
    } catch {
      res.status(500).json({ error: 'Gagal memverifikasi kode akses. Silakan coba lagi.' });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const session = extractBearerSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir.' });
      return;
    }
    res.json({ session });
  });

  app.post('/api/auth/firebase-login', async (req, res) => {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ error: 'Token Firebase tidak tersedia.' });
      return;
    }

    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (!fs.existsSync(cfgPath)) {
        res.status(503).json({ error: 'Konfigurasi Firebase belum tersedia di server.' });
        return;
      }
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
      if (!cfg.apiKey) {
        res.status(503).json({ error: 'API Key Firebase tidak ditemukan.' });
        return;
      }

      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );

      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Token Google/Firebase tidak valid atau kedaluwarsa.' });
        return;
      }

      const lookup = (await verifyRes.json()) as {
        users?: { localId?: string; email?: string; emailVerified?: boolean; displayName?: string }[];
      };
      const fbUser = lookup.users?.[0];
      const email = fbUser?.email?.toLowerCase().trim() ?? '';

      if (!fbUser || !fbUser.emailVerified || !email) {
        res.status(401).json({ error: 'Email Google belum terverifikasi.' });
        return;
      }

      const adminEmail = (process.env.FIREBASE_ADMIN_EMAIL || 'ciamisfutsalleague@gmail.com')
        .toLowerCase()
        .trim();
      if (email !== adminEmail) {
        res.status(403).json({
          error: `Akun Google ${email} bukan akun Admin terdaftar. Gunakan kode akses Tim/Petugas atau masuk dengan email admin.`,
        });
        return;
      }

      const session: AuthSession = {
        role: 'admin',
        label: `Admin Turnamen (${fbUser.displayName || email})`,
      };
      res.json({ token: signSessionToken(session), session });
    } catch {
      res.status(500).json({ error: 'Gagal memverifikasi sesi Google Firebase.' });
    }
  });

  app.post('/api/state/sync-from-cloud', requireRole(['admin']), (req, res) => {
    const cloudState = req.body?.cloudState as PublicTournamentState | undefined;
    const cloudAccounts = req.body?.accessAccounts as AdminAccountView[] | undefined;

    if (
      !cloudState ||
      !cloudState.settings ||
      !Array.isArray(cloudState.teams) ||
      !Array.isArray(cloudState.players) ||
      !Array.isArray(cloudState.matches)
    ) {
      res.status(400).json({ error: 'Struktur data cloud tidak valid.' });
      return;
    }

    const incomingTickets = Array.isArray(cloudState.tickets) ? cloudState.tickets : [];
    const hasUnmaskedTickets = incomingTickets.some((t) => t.code && !t.code.includes('•'));
    const hasUnmaskedLocal = db.state.tickets.some((t) => t.code && !t.code.includes('•'));
    const nextTickets = hasUnmaskedTickets
      ? incomingTickets
      : incomingTickets.length === 0
      ? []
      : hasUnmaskedLocal
      ? db.state.tickets
      : incomingTickets;

    db.state = {
      settings: {
        ...db.state.settings,
        ...cloudState.settings,
        branding: {
          ...DEFAULT_APP_BRANDING,
          ...(cloudState.settings.branding ?? {}),
        },
      },
      teams: cloudState.teams,
      players: cloudState.players,
      matches: cloudState.matches,
      gallery: Array.isArray(cloudState.gallery) ? cloudState.gallery : db.state.gallery,
      notifications: Array.isArray(cloudState.notifications)
        ? cloudState.notifications
        : db.state.notifications,
      videoAnalyses: Array.isArray(cloudState.videoAnalyses)
        ? cloudState.videoAnalyses
        : db.state.videoAnalyses ?? [],
      tickets: nextTickets,
      updatedAt: cloudState.updatedAt || new Date().toISOString(),
    };

    if (Array.isArray(cloudAccounts)) {
      db.accessAccounts = cloudAccounts
        .filter(
          (a) =>
            a &&
            ['team', 'ticketing', 'stats'].includes(a.role) &&
            typeof a.displayCode === 'string' &&
            a.displayCode.trim().length >= 4
        )
        .map((a) => {
          const cleanCode = a.displayCode.trim();
          const { hash, salt } = hashCode(cleanCode);
          return {
            id: a.id,
            role: a.role,
            label: a.label,
            teamId: a.teamId,
            codeHash: hash,
            codeSalt: salt,
            displayCode: cleanCode,
            updatedAt: a.updatedAt || new Date().toISOString(),
          };
        });
    }

    db.hasLocalMutations = false;
    db.hasCloudPrivateTickets = hasUnmaskedTickets;
    broadcastState({
      markLocalMutation: false,
      preserveUpdatedAt: db.state.updatedAt,
    });
    res.json({ ok: true, state: db.state });
  });

  // ==================== TEAM PORTAL ROUTES ====================
  app.put('/api/teams/:teamId/profile', requireRole(['admin', 'team']), (req, res) => {
    const session = getSession(req)!;
    const { teamId } = req.params;
    if (session.role === 'team' && session.teamId !== teamId) {
      res.status(403).json({ error: 'Anda hanya dapat mengelola tim Anda sendiri.' });
      return;
    }
    const team = db.state.teams.find((t) => t.id === teamId);
    if (!team) {
      res.status(404).json({ error: 'Tim tidak ditemukan.' });
      return;
    }
    const body = req.body ?? {};
    const {
      name,
      shortName,
      coachName,
      managerName,
      contactPhone,
      schoolAddress,
      foundedYear,
      logoUrl,
      motto,
      teamBio,
      formation,
      tacticalNotes,
      jerseys,
    } = body;

    if (name !== undefined) {
      const trimmed = String(name || '').trim();
      if (!trimmed) {
        res.status(400).json({ error: 'Nama tim tidak boleh kosong.' });
        return;
      }
      team.name = trimmed.slice(0, 80);
      for (const acc of db.accessAccounts) {
        if (acc.role === 'team' && acc.teamId === team.id) {
          acc.label = `Akun Tim ${team.name}`;
        }
      }
    }
    if (shortName !== undefined) {
      const trimmedShort = String(shortName || '').trim().toUpperCase();
      if (!trimmedShort) {
        res.status(400).json({ error: 'Singkatan tim tidak boleh kosong.' });
        return;
      }
      team.shortName = trimmedShort.slice(0, 10);
    }
    if (typeof coachName === 'string') {
      team.coachName = coachName.trim().slice(0, 80) || 'Pelatih Tim';
    }
    if (typeof managerName === 'string') {
      team.managerName = managerName.trim().slice(0, 80);
    }
    if (typeof contactPhone === 'string') {
      team.contactPhone = contactPhone.trim().slice(0, 30);
    }
    if (typeof schoolAddress === 'string') {
      team.schoolAddress = schoolAddress.trim().slice(0, 140) || 'Kabupaten Ciamis';
    }
    if (foundedYear !== undefined && Number.isFinite(Number(foundedYear))) {
      team.foundedYear = Math.min(2026, Math.max(1900, Math.round(Number(foundedYear))));
    }
    if (typeof motto === 'string') {
      team.motto = motto.trim().slice(0, 120);
    }
    if (typeof teamBio === 'string') {
      team.teamBio = teamBio.trim().slice(0, 600);
    }
    if (logoUrl !== undefined) {
      const rawLogo = String(logoUrl || '');
      if (rawLogo === '') {
        team.logoUrl = '';
      } else if (
        rawLogo.length <= 1_500_000 &&
        /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(rawLogo)
      ) {
        team.logoUrl = rawLogo;
      } else {
        res.status(400).json({ error: 'Format atau ukuran logo tim tidak valid (maks 1MB, JPG/PNG/WebP).' });
        return;
      }
    }
    if (formation && ['1-2-1', '2-2', '3-1', 'power_play'].includes(formation)) {
      team.formation = formation;
    }
    if (typeof tacticalNotes === 'string') {
      team.tacticalNotes = tacticalNotes.slice(0, 500);
    }
    if (jerseys && jerseys.home && jerseys.away) {
      team.jerseys = {
        home: {
          template: jerseys.home.template || team.jerseys.home.template,
          primaryColor: String(jerseys.home.primaryColor || team.jerseys.home.primaryColor).slice(0, 20),
          secondaryColor: String(jerseys.home.secondaryColor || team.jerseys.home.secondaryColor).slice(0, 20),
          accentColor: String(jerseys.home.accentColor || team.jerseys.home.accentColor).slice(0, 20),
        },
        away: {
          template: jerseys.away.template || team.jerseys.away.template,
          primaryColor: String(jerseys.away.primaryColor || team.jerseys.away.primaryColor).slice(0, 20),
          secondaryColor: String(jerseys.away.secondaryColor || team.jerseys.away.secondaryColor).slice(0, 20),
          accentColor: String(jerseys.away.accentColor || team.jerseys.away.accentColor).slice(0, 20),
        },
      };
    }
    broadcastState();
    res.json({ team });
  });

  app.post('/api/teams/:teamId/players', requireRole(['admin', 'team']), (req, res) => {
    const session = getSession(req)!;
    const { teamId } = req.params;
    if (session.role === 'team' && session.teamId !== teamId) {
      res.status(403).json({ error: 'Tidak memiliki izin untuk tim ini.' });
      return;
    }
    const team = db.state.teams.find((t) => t.id === teamId);
    if (!team) {
      res.status(404).json({ error: 'Tim tidak ditemukan.' });
      return;
    }
    const body = req.body ?? {};
    const fullName = String(body.fullName || '').trim();
    const birthDate = String(body.birthDate || '').trim();
    const nisn = String(body.nisn || '').trim();
    const classGrade = String(body.classGrade || '').trim();
    const position = body.position;
    const jerseyNumber = Number(body.jerseyNumber);

    if (!fullName || !birthDate || !nisn || !classGrade || !['GK', 'Anchor', 'Flank', 'Pivot'].includes(position) || !Number.isFinite(jerseyNumber)) {
      res.status(400).json({ error: 'Semua data wajib pemain (Nama Lengkap, Tanggal Lahir, NISN, Kelas, Posisi, Nomor Punggung) harus diisi.' });
      return;
    }

    const newPlayer: Player = {
      id: `p-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      teamId,
      fullName: fullName.slice(0, 80),
      birthDate: birthDate.slice(0, 20),
      nisn: nisn.slice(0, 20),
      classGrade: classGrade.slice(0, 30),
      position,
      jerseyNumber: Math.max(1, Math.min(99, jerseyNumber)),
      photoUrl: typeof body.photoUrl === 'string' && body.photoUrl.length < 2_500_000 ? body.photoUrl : '',
      fitnessStatus: ['Bugar', 'Pemulihan', 'Cedera', 'Akumulasi Kartu'].includes(body.fitnessStatus) ? body.fitnessStatus : 'Bugar',
      stats: {
        appearances: 0,
        goals: 0,
        assists: 0,
        shotsOnTarget: 0,
        shotsOffTarget: 0,
        keyPasses: 0,
        tacklesIntercepts: 0,
        saves: 0,
        fouls: 0,
        yellowCards: 0,
        redCards: 0,
        passAccuracy: 78,
      },
      fut: {
        ovr: 76,
        cardTier: 'gold',
        attributes: { pac: 76, sho: 74, pas: 76, dri: 77, def: 72, phy: 75 },
      },
    };
    db.state.players.push(newPlayer);
    broadcastState();
    res.status(201).json({ player: newPlayer });
  });

  app.put('/api/teams/:teamId/players/:playerId', requireRole(['admin', 'team']), (req, res) => {
    const session = getSession(req)!;
    const { teamId, playerId } = req.params;
    if (session.role === 'team' && session.teamId !== teamId) {
      res.status(403).json({ error: 'Tidak memiliki izin untuk tim ini.' });
      return;
    }
    const player = db.state.players.find((p) => p.id === playerId && p.teamId === teamId);
    if (!player) {
      res.status(404).json({ error: 'Pemain tidak ditemukan.' });
      return;
    }
    const body = req.body ?? {};
    if (typeof body.fullName === 'string' && body.fullName.trim()) player.fullName = body.fullName.trim().slice(0, 80);
    if (typeof body.birthDate === 'string' && body.birthDate.trim()) player.birthDate = body.birthDate.trim().slice(0, 20);
    if (typeof body.nisn === 'string' && body.nisn.trim()) player.nisn = body.nisn.trim().slice(0, 20);
    if (typeof body.classGrade === 'string' && body.classGrade.trim()) player.classGrade = body.classGrade.trim().slice(0, 30);
    if (['GK', 'Anchor', 'Flank', 'Pivot'].includes(body.position)) player.position = body.position;
    if (Number.isFinite(Number(body.jerseyNumber))) player.jerseyNumber = Math.max(1, Math.min(99, Number(body.jerseyNumber)));
    if (['Bugar', 'Pemulihan', 'Cedera', 'Akumulasi Kartu'].includes(body.fitnessStatus)) player.fitnessStatus = body.fitnessStatus;
    if (typeof body.photoUrl === 'string' && body.photoUrl.length < 2_500_000) player.photoUrl = body.photoUrl;

    broadcastState();
    res.json({ player });
  });

  app.delete('/api/teams/:teamId/players/:playerId', requireRole(['admin', 'team']), (req, res) => {
    const session = getSession(req)!;
    const { teamId, playerId } = req.params;
    if (session.role === 'team' && session.teamId !== teamId) {
      res.status(403).json({ error: 'Tidak memiliki izin untuk tim ini.' });
      return;
    }
    const idx = db.state.players.findIndex((p) => p.id === playerId && p.teamId === teamId);
    if (idx === -1) {
      res.status(404).json({ error: 'Pemain tidak ditemukan.' });
      return;
    }
    db.state.players.splice(idx, 1);
    broadcastState();
    res.json({ ok: true });
  });

  app.post('/api/teams/:teamId/players/import', requireRole(['admin', 'team']), (req, res) => {
    const session = getSession(req)!;
    const { teamId } = req.params;
    if (session.role === 'team' && session.teamId !== teamId) {
      res.status(403).json({ error: 'Tidak memiliki izin untuk tim ini.' });
      return;
    }
    const rows = Array.isArray(req.body?.players) ? req.body.players : [];
    if (rows.length === 0 || rows.length > 50) {
      res.status(400).json({ error: 'Daftar pemain impor harus berisi 1–50 baris.' });
      return;
    }
    const imported: Player[] = [];
    for (const row of rows) {
      const fullName = String(row.fullName || '').trim();
      const birthDate = String(row.birthDate || '').trim();
      const nisn = String(row.nisn || '').trim();
      const classGrade = String(row.classGrade || '').trim();
      const position = ['GK', 'Anchor', 'Flank', 'Pivot'].includes(row.position) ? row.position : 'Flank';
      const jerseyNumber = Math.max(1, Math.min(99, Number(row.jerseyNumber) || 10));
      if (!fullName || !birthDate || !nisn || !classGrade) continue;

      const p: Player = {
        id: `p-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        teamId,
        fullName: fullName.slice(0, 80),
        birthDate: birthDate.slice(0, 20),
        nisn: nisn.slice(0, 20),
        classGrade: classGrade.slice(0, 30),
        position,
        jerseyNumber,
        photoUrl: '',
        fitnessStatus: 'Bugar',
        stats: {
          appearances: 0, goals: 0, assists: 0, shotsOnTarget: 0, shotsOffTarget: 0,
          keyPasses: 0, tacklesIntercepts: 0, saves: 0, fouls: 0, yellowCards: 0, redCards: 0, passAccuracy: 78,
        },
        fut: {
          ovr: 75,
          cardTier: 'gold',
          attributes: { pac: 75, sho: 73, pas: 75, dri: 76, def: 72, phy: 74 },
        },
      };
      db.state.players.push(p);
      imported.push(p);
    }
    broadcastState();
    res.json({ importedCount: imported.length, players: imported });
  });

  app.put('/api/matches/:matchId/lineup', requireRole(['admin', 'team']), (req, res) => {
    const session = getSession(req)!;
    const match = db.state.matches.find((m) => m.id === req.params.matchId);
    if (!match) {
      res.status(404).json({ error: 'Pertandingan tidak ditemukan.' });
      return;
    }
    const targetTeamId = typeof req.body?.teamId === 'string' ? req.body.teamId : session.teamId;
    if (session.role === 'team' && session.teamId !== targetTeamId) {
      res.status(403).json({ error: 'Anda hanya dapat mengisi DSP tim sendiri.' });
      return;
    }
    const isHome = match.homeTeamId === targetTeamId;
    const isAway = match.awayTeamId === targetTeamId;
    if (!isHome && !isAway) {
      res.status(400).json({ error: 'Tim ini tidak terdaftar pada pertandingan tersebut.' });
      return;
    }

    const starters = Array.isArray(req.body?.starters) ? req.body.starters.slice(0, 5).map(String) : [];
    const subs = Array.isArray(req.body?.subs) ? req.body.subs.slice(0, 12).map(String) : [];
    const captainId = typeof req.body?.captainId === 'string' ? req.body.captainId : undefined;
    const coachOfficial = typeof req.body?.coachOfficial === 'string' ? req.body.coachOfficial.slice(0, 80) : undefined;
    const jerseyChoice = req.body?.jerseyChoice === 'away' ? 'away' : 'home';

    const lineupPayload = {
      starters,
      subs,
      captainId,
      coachOfficial,
      submittedAt: new Date().toISOString(),
    };
    if (isHome) {
      match.homeLineup = lineupPayload;
      match.homeJerseyChoice = jerseyChoice;
    } else {
      match.awayLineup = lineupPayload;
      match.awayJerseyChoice = jerseyChoice;
    }
    broadcastState();
    res.json({ match });
  });

  // ==================== STATS & AI ANALYSIS ROUTES ====================
  app.put('/api/matches/:matchId/stats', requireRole(['admin', 'stats']), (req, res) => {
    const match = db.state.matches.find((m) => m.id === req.params.matchId);
    if (!match) {
      res.status(404).json({ error: 'Pertandingan tidak ditemukan.' });
      return;
    }
    const { homeScore, awayScore, status, teamStats, newEvent, removeEventId } = req.body ?? {};
    if (typeof homeScore === 'number') match.homeScore = Math.max(0, homeScore);
    if (typeof awayScore === 'number') match.awayScore = Math.max(0, awayScore);
    if (['scheduled', 'live', 'finished'].includes(status)) match.status = status;

    if (teamStats?.home) {
      match.teamStats.home = { ...match.teamStats.home, ...teamStats.home };
    }
    if (teamStats?.away) {
      match.teamStats.away = { ...match.teamStats.away, ...teamStats.away };
    }
    if (newEvent && newEvent.playerId && newEvent.teamId && newEvent.type) {
      const ev: MatchEvent = {
        id: `ev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        minute: Math.max(1, Math.min(60, Number(newEvent.minute) || 1)),
        teamId: String(newEvent.teamId),
        playerId: String(newEvent.playerId),
        type: newEvent.type,
        note: typeof newEvent.note === 'string' ? newEvent.note.slice(0, 120) : undefined,
      };
      match.events.push(ev);
      if (ev.type === 'goal') {
        if (ev.teamId === match.homeTeamId) match.homeScore += 1;
        if (ev.teamId === match.awayTeamId) match.awayScore += 1;
      }
      recalculatePlayerStatsFromMatches();
    }
    if (typeof removeEventId === 'string') {
      match.events = match.events.filter((e) => e.id !== removeEventId);
      recalculatePlayerStatsFromMatches();
    }

    broadcastState();
    res.json({ match });
  });

  app.put('/api/players/:playerId/fut', requireRole(['admin', 'stats']), (req, res) => {
    const player = db.state.players.find((p) => p.id === req.params.playerId);
    if (!player) {
      res.status(404).json({ error: 'Pemain tidak ditemukan.' });
      return;
    }
    const { attributes, cardTier, stats } = req.body ?? {};
    if (attributes) {
      const clamp = (v: unknown, fb: number) => Math.max(40, Math.min(99, Math.round(Number(v) || fb)));
      const next = {
        pac: clamp(attributes.pac, player.fut.attributes.pac),
        sho: clamp(attributes.sho, player.fut.attributes.sho),
        pas: clamp(attributes.pas, player.fut.attributes.pas),
        dri: clamp(attributes.dri, player.fut.attributes.dri),
        def: clamp(attributes.def, player.fut.attributes.def),
        phy: clamp(attributes.phy, player.fut.attributes.phy),
      };
      player.fut.attributes = next;
      player.fut.ovr = Math.round((next.pac + next.sho + next.pas + next.dri + next.def + next.phy) / 6);
    }
    if (['gold', 'emerald', 'totw', 'icon'].includes(cardTier)) {
      player.fut.cardTier = cardTier;
    }
    if (stats) {
      player.stats = { ...player.stats, ...stats };
    }
    broadcastState();
    res.json({ player });
  });

  app.post('/api/ai/observe-live-frame', async (req, res) => {
    try {
      const {
        frameBase64,
        mimeType,
        matchId,
        customMatchLabel,
        focusTeamId,
        focusTeamName,
        tacticalPrompt,
        elapsedSec,
        recentCaptions,
      } = req.body ?? {};

      if (typeof frameBase64 !== 'string' || frameBase64.length < 100) {
        res.status(400).json({ error: 'Frame kamera tidak valid atau kosong.' });
        return;
      }
      if (frameBase64.length > 5_000_000) {
        res.status(400).json({ error: 'Ukuran frame kamera terlalu besar.' });
        return;
      }

      const match = db.state.matches.find((m) => m.id === matchId);
      const homeTeam = match ? db.state.teams.find((t) => t.id === match.homeTeamId) : undefined;
      const awayTeam = match ? db.state.teams.find((t) => t.id === match.awayTeamId) : undefined;
      const focusTeam = db.state.teams.find((t) => t.id === focusTeamId) || homeTeam;

      const resolvedMatchTitle =
        typeof customMatchLabel === 'string' && customMatchLabel.trim()
          ? customMatchLabel.trim().slice(0, 160)
          : match
          ? `${homeTeam?.name ?? 'Tim Kandang'} vs ${awayTeam?.name ?? 'Tim Tandang'} (${match.roundLabel})`
          : 'Pertandingan Custom / Pengamatan Live';
      const resolvedFocusTeam =
        typeof focusTeamName === 'string' && focusTeamName.trim()
          ? focusTeamName.trim().slice(0, 120)
          : focusTeam
          ? `${focusTeam.name} (Formasi ${focusTeam.formation})`
          : 'Umum (Formasi 1-2-1)';

      const sec = Math.max(0, Math.round(Number(elapsedSec) || 0));
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      const timestampLabel = `${mm}:${ss}`;

      const priorList = Array.isArray(recentCaptions)
        ? recentCaptions
            .slice(-4)
            .map((c: { timestampLabel?: string; headline?: string }) => `${c.timestampLabel ?? ''}: ${c.headline ?? ''}`)
            .join(' | ')
        : '';

      const ai = getAiClient();
      const prompt = `Anda adalah Analis Video Futsal Live untuk ${db.state.settings.name}.
Amati frame kamera langsung berikut pada detik ${timestampLabel} dan berikan detail keterangan langsung yang akurat dalam Bahasa Indonesia.

Konteks Pertandingan:
- Laga: ${resolvedMatchTitle}
- Tim Fokus: ${resolvedFocusTeam}
- Fokus Pengamatan Pelatih: ${String(tacticalPrompt || 'Posisi pemain, pressing, ruang kosong, dan transisi bola').slice(0, 300)}
${priorList ? `- Catatan Detik Sebelumnya: ${priorList}` : ''}

Jelaskan apa yang tampak pada frame kamera secara langsung, detail posisi/gerakan yang terlihat (atau situasi lapangan/area yang disorot kamera jika belum ada aksi laga), serta 1 catatan taktik singkat untuk pelatih.`;

      const response = await generateGeminiWithResilience(ai, {
        fastLive: true,
        contents: {
          parts: [
            {
              inlineData: {
                data: frameBase64,
                mimeType: typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
              },
            },
            { text: prompt },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              detailCaption: { type: Type.STRING },
              tacticalObservation: { type: Type.STRING },
              detectedEvent: {
                type: Type.STRING,
                enum: [
                  'Serangan',
                  'Pressing & Bertahan',
                  'Transisi Cepat',
                  'Peluang Tembakan',
                  'Bola Mati',
                  'Pemantauan Umum',
                ],
              },
              urgency: {
                type: Type.STRING,
                enum: ['info', 'highlight', 'warning'],
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        headline?: string;
        detailCaption?: string;
        tacticalObservation?: string;
        detectedEvent?: string;
        urgency?: 'info' | 'highlight' | 'warning';
      };

      const caption: LiveObservationCaption = {
        id: `cap-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        elapsedSec: sec,
        timestampLabel,
        headline: String(parsed.headline || 'Pengamatan Kamera Live').slice(0, 120),
        detailCaption: String(
          parsed.detailCaption || 'Kamera aktif memantau situasi lapangan pertandingan.'
        ).slice(0, 500),
        tacticalObservation: String(
          parsed.tacticalObservation || 'Pertahankan jarak antar lini dan komunikasi cepat.'
        ).slice(0, 320),
        detectedEvent: String(parsed.detectedEvent || 'Pemantauan Umum').slice(0, 60),
        urgency:
          parsed.urgency === 'highlight' || parsed.urgency === 'warning'
            ? parsed.urgency
            : 'info',
      };

      res.json({ caption });
    } catch (err) {
      if (err instanceof GeminiRouteError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      const info = parseGeminiErrorInfo(err);
      res.status(info.httpStatus).json({ error: info.message });
    }
  });

  app.post('/api/ai/analyze-match', async (req, res) => {
    try {
      const {
        matchId,
        customMatchLabel,
        focusTeamId,
        focusTeamName,
        tacticalPrompt,
        clipLabel,
        mediaBase64,
        mediaMimeType,
        liveCaptions,
      } = req.body ?? {};
      const match = db.state.matches.find((m) => m.id === matchId);
      const homeTeam = match ? db.state.teams.find((t) => t.id === match.homeTeamId) : undefined;
      const awayTeam = match ? db.state.teams.find((t) => t.id === match.awayTeamId) : undefined;
      const focusTeam = db.state.teams.find((t) => t.id === focusTeamId) || homeTeam;
      const focusPlayers = focusTeam ? db.state.players.filter((p) => p.teamId === focusTeam.id) : [];

      const resolvedCustomMatch =
        typeof customMatchLabel === 'string' && customMatchLabel.trim()
          ? customMatchLabel.trim().slice(0, 160)
          : '';
      const resolvedFocusTeam =
        typeof focusTeamName === 'string' && focusTeamName.trim()
          ? focusTeamName.trim().slice(0, 120)
          : focusTeam
          ? `${focusTeam.name} (Formasi: ${focusTeam.formation})`
          : 'Tim Fokus';

      const liveCaptionLog = Array.isArray(liveCaptions) && liveCaptions.length > 0
        ? liveCaptions
            .slice(-30)
            .map(
              (c: Partial<LiveObservationCaption>) =>
                `[${c.timestampLabel || '00:00'}] (${c.detectedEvent || 'Live'}) ${c.headline || ''}: ${c.detailCaption || ''} | Saran: ${c.tacticalObservation || ''}`
            )
            .join('\n')
        : '';

      const ai = getAiClient();
      const contextText = `
Anda adalah Analis Taktik Futsal Profesional & Pelatih Kepala Berlisensi AFC Futsal Level 2 untuk turnamen ${db.state.settings.name}.
Analisis pertandingan atau klip video berikut dalam Bahasa Indonesia yang tajam, taktis, dan dapat langsung dipraktikkan pelatih pelajar SMA/SMK.

Konteks Laga:
- Pertandingan: ${resolvedCustomMatch || `${homeTeam?.name ?? 'Tim A'} (${match?.homeScore ?? 0}) vs ${awayTeam?.name ?? 'Tim B'} (${match?.awayScore ?? 0})`}
- Babak: ${match?.roundLabel ?? (resolvedCustomMatch ? 'Pertandingan Custom / Uji Coba' : 'Analisis Umum')}
- Tim Fokus: ${resolvedFocusTeam}
${match ? `- Statistik Laga:
  Home -> Penguasaan ${match.teamStats.home.possession}%, Shot On Target ${match.teamStats.home.shotsOnTarget}, Akurasi Umpan ${match.teamStats.home.passAccuracy}%, Intercept ${match.teamStats.home.intercepts}, Save ${match.teamStats.home.saves}, Foul ${match.teamStats.home.fouls}
  Away -> Penguasaan ${match.teamStats.away.possession}%, Shot On Target ${match.teamStats.away.shotsOnTarget}, Akurasi Umpan ${match.teamStats.away.passAccuracy}%, Intercept ${match.teamStats.away.intercepts}, Save ${match.teamStats.away.saves}, Foul ${match.teamStats.away.fouls}` : '- Mode Laga Custom: Analisis berbasis pengamatan video / catatan taktik.'}
${focusPlayers.length > 0 ? `- Daftar Pemain Tim Fokus: ${focusPlayers.map((p) => `${p.fullName} (#${p.jerseyNumber}, ${p.position}, OVR ${p.fut.ovr})`).join('; ')}` : ''}
- Klip/Sumber Analisis: ${clipLabel || 'Rekaman Video Pertandingan'}
- Catatan Tambahan Pelatih/Analis: ${tacticalPrompt || 'Evaluasi transisi menyerang ke bertahan, efektivitas penyelesaian akhir, dan disiplin pressing.'}
${liveCaptionLog ? `\nLog Pengamatan Kamera Live:\n${liveCaptionLog}` : ''}

Hasilkan analisis video/laga, deteksi event kunci futsal, saran peningkatan atribut FUT pemain, serta program latihan terstruktur untuk sesi latihan berikutnya.
`;

      const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];
      if (typeof mediaBase64 === 'string' && mediaBase64.length > 0 && typeof mediaMimeType === 'string') {
        parts.push({
          inlineData: {
            data: mediaBase64,
            mimeType: mediaMimeType,
          },
        });
      }
      parts.push({ text: contextText });

      const response = await generateGeminiWithResilience(ai, {
        fastLive: false,
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              tacticalFindings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              keyEventsDetected: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestamp: { type: Type.STRING },
                    eventType: { type: Type.STRING },
                    detail: { type: Type.STRING },
                  },
                },
              },
              recommendedFocus: { type: Type.STRING },
              trainingProgram: {
                type: Type.OBJECT,
                properties: {
                  sessionTitle: { type: Type.STRING },
                  totalDurationMinutes: { type: Type.INTEGER },
                  intensityLevel: { type: Type.STRING, enum: ['Ringan', 'Sedang', 'Tinggi'] },
                  nextMatchTarget: { type: Type.STRING },
                  drills: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        durationMinutes: { type: Type.INTEGER },
                        focusArea: { type: Type.STRING },
                        description: { type: Type.STRING },
                        targetMetric: { type: Type.STRING },
                      },
                    },
                  },
                },
              },
              playerAttributeSuggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    playerName: { type: Type.STRING },
                    suggestedOvrDelta: { type: Type.INTEGER },
                    highlightNote: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Omit<MatchAIAnalysis, 'analyzedAt' | 'sourceLabel'>;
      const fullAnalysis: MatchAIAnalysis = {
        ...parsed,
        analyzedAt: new Date().toISOString(),
        sourceLabel: clipLabel || (mediaMimeType ? `Upload Media (${mediaMimeType})` : 'Analisis AI Laga'),
      };

      if (match) {
        match.aiAnalysis = fullAnalysis;
        broadcastState();
      }

      res.json({ analysis: fullAnalysis });
    } catch (err) {
      if (err instanceof GeminiRouteError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      const info = parseGeminiErrorInfo(err);
      res.status(info.httpStatus).json({ error: info.message });
    }
  });

  app.post('/api/video-analyses', requireRole(['admin', 'stats', 'team']), (req, res) => {
    const session = getSession(req)!;
    const body = req.body ?? {};
    const rawMatchId = String(body.matchId || '').trim() || 'custom';
    const isCustomMatch = rawMatchId === 'custom';
    if (!isCustomMatch && !db.state.matches.some((m) => m.id === rawMatchId)) {
      res.status(400).json({ error: 'Pertandingan tujuan arsip video tidak ditemukan.' });
      return;
    }

    const rawCaptions = Array.isArray(body.liveCaptions) ? body.liveCaptions.slice(0, 60) : [];
    const safeCaptions: LiveObservationCaption[] = rawCaptions.map(
      (c: Partial<LiveObservationCaption>, idx: number) => ({
        id: String(c.id || `cap-${Date.now()}-${idx}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
        elapsedSec: Math.max(0, Math.round(Number(c.elapsedSec) || 0)),
        timestampLabel: String(c.timestampLabel || '00:00').slice(0, 16),
        headline: String(c.headline || 'Pengamatan Live').slice(0, 120),
        detailCaption: String(c.detailCaption || '').slice(0, 500),
        tacticalObservation: String(c.tacticalObservation || '').slice(0, 320),
        detectedEvent: String(c.detectedEvent || 'Umum').slice(0, 60),
        urgency: c.urgency === 'highlight' || c.urgency === 'warning' ? c.urgency : 'info',
      })
    );

    const nowIso = new Date().toISOString();
    const record: VideoAnalysisRecord = {
      id: `va-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      matchId: rawMatchId,
      customMatchLabel:
        typeof body.customMatchLabel === 'string' && body.customMatchLabel.trim()
          ? body.customMatchLabel.trim().slice(0, 160)
          : undefined,
      focusTeamId: typeof body.focusTeamId === 'string' && body.focusTeamId ? body.focusTeamId : undefined,
      focusTeamName:
        typeof body.focusTeamName === 'string' && body.focusTeamName.trim()
          ? body.focusTeamName.trim().slice(0, 120)
          : undefined,
      title: String(body.title || 'Rekaman Analisis AI Laga').trim().slice(0, 160),
      sourceMode:
        body.sourceMode === 'live_camera' || body.sourceMode === 'upload'
          ? body.sourceMode
          : 'preset',
      recordedDurationSec: Number.isFinite(Number(body.recordedDurationSec))
        ? Math.max(0, Math.round(Number(body.recordedDurationSec)))
        : undefined,
      createdAt: nowIso,
      createdByRole: session.role,
      createdByLabel: String(session.label || session.role).slice(0, 100),
      summary: String(body.summary || 'Analisis video pertandingan CFL.').slice(0, 1500),
      tacticalFindings: Array.isArray(body.tacticalFindings)
        ? body.tacticalFindings.slice(0, 20).map((item: unknown) => String(item).slice(0, 300))
        : [],
      recommendedFocus: String(body.recommendedFocus || 'Evaluasi Taktik Futsal').slice(0, 200),
      sourceLabel:
        typeof body.sourceLabel === 'string' && body.sourceLabel.trim()
          ? body.sourceLabel.trim().slice(0, 160)
          : undefined,
      keyEventsDetected: Array.isArray(body.keyEventsDetected)
        ? body.keyEventsDetected.slice(0, 30).map((ev: Record<string, unknown>) => ({
            timestamp: String(ev?.timestamp || '00:00').slice(0, 32),
            eventType: String(ev?.eventType || 'Event').slice(0, 80),
            detail: String(ev?.detail || '').slice(0, 320),
          }))
        : undefined,
      trainingProgram:
        body.trainingProgram && typeof body.trainingProgram === 'object'
          ? {
              sessionTitle: String(body.trainingProgram.sessionTitle || 'Program Latihan').slice(0, 160),
              totalDurationMinutes: Math.max(
                0,
                Math.round(Number(body.trainingProgram.totalDurationMinutes) || 0)
              ),
              intensityLevel:
                body.trainingProgram.intensityLevel === 'Ringan' ||
                body.trainingProgram.intensityLevel === 'Tinggi'
                  ? body.trainingProgram.intensityLevel
                  : 'Sedang',
              nextMatchTarget: String(body.trainingProgram.nextMatchTarget || '').slice(0, 320),
              drills: Array.isArray(body.trainingProgram.drills)
                ? body.trainingProgram.drills.slice(0, 12).map((d: Record<string, unknown>) => ({
                    title: String(d?.title || 'Latihan').slice(0, 120),
                    durationMinutes: Math.max(0, Math.round(Number(d?.durationMinutes) || 0)),
                    focusArea: String(d?.focusArea || '').slice(0, 100),
                    description: String(d?.description || '').slice(0, 320),
                    targetMetric: String(d?.targetMetric || '').slice(0, 160),
                  }))
                : [],
            }
          : undefined,
      playerAttributeSuggestions: Array.isArray(body.playerAttributeSuggestions)
        ? body.playerAttributeSuggestions.slice(0, 30).map((s: Record<string, unknown>) => ({
            playerId: typeof s?.playerId === 'string' && s.playerId ? s.playerId.slice(0, 128) : undefined,
            playerName: String(s?.playerName || 'Pemain').slice(0, 120),
            suggestedOvrDelta: Math.max(-10, Math.min(10, Math.round(Number(s?.suggestedOvrDelta) || 0))),
            highlightNote: String(s?.highlightNote || '').slice(0, 260),
          }))
        : undefined,
      liveCaptions: safeCaptions,
      driveFileId: typeof body.driveFileId === 'string' ? body.driveFileId.slice(0, 160) : undefined,
      driveFileName: typeof body.driveFileName === 'string' ? body.driveFileName.slice(0, 200) : undefined,
      driveMimeType: typeof body.driveMimeType === 'string' ? body.driveMimeType.slice(0, 80) : undefined,
      driveSizeBytes: Number.isFinite(Number(body.driveSizeBytes))
        ? Math.max(0, Math.round(Number(body.driveSizeBytes)))
        : undefined,
      driveWebViewLink:
        typeof body.driveWebViewLink === 'string' && /^https:\/\//i.test(body.driveWebViewLink)
          ? body.driveWebViewLink.slice(0, 500)
          : undefined,
      driveWebContentLink:
        typeof body.driveWebContentLink === 'string' && /^https:\/\//i.test(body.driveWebContentLink)
          ? body.driveWebContentLink.slice(0, 500)
          : undefined,
      driveAccountType:
        body.driveAccountType === 'admin' || body.driveAccountType === 'linked'
          ? body.driveAccountType
          : undefined,
      driveAccountName:
        typeof body.driveAccountName === 'string'
          ? body.driveAccountName.replace(/@/g, ' ').slice(0, 100)
          : undefined,
      isShared: Boolean(body.isShared),
      isPublic: Boolean(body.isShared),
      updatedAt: nowIso,
    };

    if (!Array.isArray(db.state.videoAnalyses)) {
      db.state.videoAnalyses = [];
    }
    db.state.videoAnalyses.unshift(record);
    broadcastState();
    res.status(201).json({ record });
  });

  app.patch('/api/video-analyses/:id', requireRole(['admin']), (req, res) => {
    const list = db.state.videoAnalyses ?? [];
    const target = list.find((v) => v.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Arsip video analisis tidak ditemukan.' });
      return;
    }
    const body = req.body ?? {};
    if (typeof body.isShared === 'boolean') {
      target.isShared = body.isShared;
      target.isPublic = body.isShared;
    }
    if (typeof body.driveFileId === 'string') target.driveFileId = body.driveFileId.slice(0, 160);
    if (typeof body.driveFileName === 'string') target.driveFileName = body.driveFileName.slice(0, 200);
    if (typeof body.driveMimeType === 'string') target.driveMimeType = body.driveMimeType.slice(0, 80);
    if (Number.isFinite(Number(body.driveSizeBytes))) {
      target.driveSizeBytes = Math.max(0, Math.round(Number(body.driveSizeBytes)));
    }
    if (typeof body.driveWebViewLink === 'string' && /^https:\/\//i.test(body.driveWebViewLink)) {
      target.driveWebViewLink = body.driveWebViewLink.slice(0, 500);
    }
    if (typeof body.driveWebContentLink === 'string' && /^https:\/\//i.test(body.driveWebContentLink)) {
      target.driveWebContentLink = body.driveWebContentLink.slice(0, 500);
    }
    if (body.driveAccountType === 'admin' || body.driveAccountType === 'linked') {
      target.driveAccountType = body.driveAccountType;
    }
    if (typeof body.driveAccountName === 'string') {
      target.driveAccountName = body.driveAccountName.replace(/@/g, ' ').slice(0, 100);
    }
    target.updatedAt = new Date().toISOString();
    broadcastState();
    res.json({ record: target });
  });

  app.delete('/api/video-analyses/:id', requireRole(['admin']), (req, res) => {
    const list = db.state.videoAnalyses ?? [];
    const idx = list.findIndex((v) => v.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Arsip video analisis tidak ditemukan.' });
      return;
    }
    list.splice(idx, 1);
    db.state.videoAnalyses = list;
    broadcastState();
    res.json({ ok: true });
  });

  // ==================== GOOGLE DRIVE SERVER BRIDGE ROUTES ====================
  const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
  const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
  const DRIVE_FOLDER_NAME = 'FutsalPro CFL - Analisis Video AI';

  function extractDriveToken(req: express.Request): string | null {
    const headerVal = req.headers['x-google-drive-token'];
    if (typeof headerVal === 'string' && headerVal.trim().length > 10) {
      return headerVal.trim();
    }
    return null;
  }

  async function parseDriveUpstreamError(upstreamRes: Response): Promise<string> {
    if (upstreamRes.status === 401) {
      return 'Sesi akses Google Drive telah berakhir. Silakan hubungkan ulang akun Google Drive.';
    }
    try {
      const data = (await upstreamRes.json()) as { error?: { message?: string } };
      const rawMsg = data?.error?.message || '';
      if (
        rawMsg.includes('has not been used in project') ||
        rawMsg.includes('it is disabled') ||
        rawMsg.includes('accessNotConfigured')
      ) {
        return 'Google Drive API belum diaktifkan pada proyek Google Cloud (685794288647). Aktifkan Google Drive API, tunggu 1-2 menit, lalu coba sinkronkan ulang.';
      }
      if (rawMsg) return rawMsg;
    } catch {
      // ignore non-JSON body
    }
    return `Permintaan Google Drive gagal (HTTP ${upstreamRes.status}).`;
  }

  async function ensureServerDriveFolder(driveToken: string): Promise<string | null> {
    const q = `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const listRes = await fetch(
      `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${driveToken}` } }
    );
    if (!listRes.ok) {
      if (listRes.status === 401 || listRes.status === 403) {
        throw new Error(await parseDriveUpstreamError(listRes));
      }
      return null;
    }
    const listJson = (await listRes.json()) as { files?: { id: string; name: string }[] };
    if (listJson.files && listJson.files.length > 0) {
      return listJson.files[0].id;
    }

    const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${driveToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createRes.ok) {
      if (createRes.status === 401 || createRes.status === 403) {
        throw new Error(await parseDriveUpstreamError(createRes));
      }
      return null;
    }
    const created = (await createRes.json()) as { id?: string };
    return created.id ?? null;
  }

  async function updateServerDriveSharing(
    driveToken: string,
    fileId: string,
    enablePublicShare: boolean
  ): Promise<{ webViewLink: string; webContentLink: string; isShared: boolean }> {
    if (enablePublicShare) {
      const permRes = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${driveToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role: 'reader', type: 'anyone' }),
      });
      if (!permRes.ok) {
        throw new Error(await parseDriveUpstreamError(permRes));
      }
    } else {
      const listPermRes = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type,role)`,
        { headers: { Authorization: `Bearer ${driveToken}` } }
      );
      if (!listPermRes.ok) {
        throw new Error(await parseDriveUpstreamError(listPermRes));
      }
      const permJson = (await listPermRes.json()) as {
        permissions?: { id: string; type: string; role: string }[];
      };
      for (const p of permJson.permissions ?? []) {
        if (p.type === 'anyone') {
          const delRes = await fetch(
            `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(p.id)}`,
            {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${driveToken}` },
            }
          );
          if (!delRes.ok && delRes.status !== 404) {
            throw new Error(await parseDriveUpstreamError(delRes));
          }
        }
      }
    }

    const metaRes = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,webViewLink,webContentLink`,
      { headers: { Authorization: `Bearer ${driveToken}` } }
    );
    if (!metaRes.ok) {
      return {
        webViewLink: `https://drive.google.com/file/d/${fileId}/view`,
        webContentLink: `https://drive.google.com/uc?export=download&id=${fileId}`,
        isShared: enablePublicShare,
      };
    }
    const meta = (await metaRes.json()) as { webViewLink?: string; webContentLink?: string };
    return {
      webViewLink: meta.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
      webContentLink: meta.webContentLink || `https://drive.google.com/uc?export=download&id=${fileId}`,
      isShared: enablePublicShare,
    };
  }

  app.get('/api/drive/status', (_req, res) => {
    const conn = db.driveConnection ?? null;
    res.json({
      connected: Boolean(conn?.connected),
      accountType: conn?.accountType ?? null,
      accountName: conn?.accountLabel ?? null,
      folderId: conn?.folderId ?? null,
      connectedAt: conn?.connectedAt ?? null,
      archiveCount: Array.isArray(db.state.videoAnalyses) ? db.state.videoAnalyses.length : 0,
    });
  });

  app.post('/api/drive/connect', async (req, res) => {
    const driveToken = extractDriveToken(req);
    if (!driveToken) {
      res.status(401).json({ error: 'Token akses Google Drive tidak disertakan.' });
      return;
    }
    try {
      const adminEmail = (process.env.FIREBASE_ADMIN_EMAIL || 'ciamisfutsalleague@gmail.com')
        .toLowerCase()
        .trim();
      const aboutRes = await fetch(`${DRIVE_API_BASE}/about?fields=user(emailAddress,displayName)`, {
        headers: { Authorization: `Bearer ${driveToken}` },
      });

      let accountEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      let displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (aboutRes.ok) {
        const about = (await aboutRes.json()) as {
          user?: { emailAddress?: string; displayName?: string };
        };
        if (about.user?.emailAddress) accountEmail = about.user.emailAddress.trim();
        if (about.user?.displayName) displayName = about.user.displayName.trim();
      } else if (aboutRes.status === 401) {
        res.status(401).json({ error: await parseDriveUpstreamError(aboutRes) });
        return;
      }

      let folderId: string | null = null;
      try {
        folderId = await ensureServerDriveFolder(driveToken);
      } catch (folderErr) {
        // Connect status still succeeds even if Drive API enable check happens on upload
        console.warn('Drive folder verify notice:', folderErr);
      }

      const isAdminEmail = accountEmail.toLowerCase() === adminEmail;
      const accountType: 'admin' | 'linked' =
        req.body?.accountType === 'linked' && !isAdminEmail
          ? 'linked'
          : isAdminEmail
          ? 'admin'
          : 'linked';
      const safeName = (displayName || accountEmail.split('@')[0] || 'CFL')
        .replace(/@/g, ' ')
        .trim()
        .slice(0, 60);
      const accountLabel =
        accountType === 'admin'
          ? `Google Drive Admin (${safeName || 'CFL'})`
          : `Google Drive Tertaut (${safeName || 'Alternatif'})`;

      db.driveConnection = {
        connected: true,
        accountType,
        accountLabel,
        folderId,
        connectedAt: new Date().toISOString(),
      };
      saveDatabase(db);

      res.json({
        connected: true,
        accountType,
        accountName: accountLabel,
        folderId,
        archiveCount: Array.isArray(db.state.videoAnalyses) ? db.state.videoAnalyses.length : 0,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menghubungkan akun Google Drive dengan server.',
      });
    }
  });

  app.post('/api/drive/disconnect', (_req, res) => {
    db.driveConnection = null;
    saveDatabase(db);
    res.json({ ok: true, connected: false });
  });

  app.post(
    '/api/drive/upload',
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req, res) => {
      const driveToken = extractDriveToken(req);
      if (!driveToken) {
        res.status(401).json({ error: 'Token akses Google Drive tidak tersedia.' });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'File video/laporan yang dikirim kosong.' });
        return;
      }
      try {
        const decodeHeader = (val: unknown, fb: string) => {
          if (typeof val !== 'string' || !val) return fb;
          try {
            return decodeURIComponent(val);
          } catch {
            return val;
          }
        };

        const fileName = decodeHeader(req.headers['x-drive-file-name'], `CFL_AI_${Date.now()}.webm`).slice(
          0,
          180
        );
        const mimeType = decodeHeader(req.headers['x-drive-mime-type'], 'video/webm').slice(0, 100);
        const description = decodeHeader(req.headers['x-drive-description'], '').slice(0, 1200);
        const sharePublicly = req.headers['x-drive-share-public'] === 'true';

        const folderId = await ensureServerDriveFolder(driveToken);
        const metadata: Record<string, unknown> = {
          name: fileName,
          description,
          mimeType,
        };
        if (folderId) {
          metadata.parents = [folderId];
        }

        const boundary = `cfl_srv_boundary_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const preamble = Buffer.from(
          `--${boundary}\r\n` +
            'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
            `${JSON.stringify(metadata)}\r\n` +
            `--${boundary}\r\n` +
            `Content-Type: ${mimeType}\r\n\r\n`,
          'utf8'
        );
        const epilogue = Buffer.from(`\r\n--${boundary}--`, 'utf8');
        const multipartBody = Buffer.concat([preamble, req.body, epilogue]);

        const uploadRes = await fetch(
          `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,webContentLink`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${driveToken}`,
              'Content-Type': `multipart/related; boundary=${boundary}`,
              'Content-Length': String(multipartBody.length),
            },
            body: multipartBody,
          }
        );

        if (!uploadRes.ok) {
          res.status(uploadRes.status).json({ error: await parseDriveUpstreamError(uploadRes) });
          return;
        }

        const uploaded = (await uploadRes.json()) as {
          id: string;
          name?: string;
          mimeType?: string;
          size?: string;
          webViewLink?: string;
          webContentLink?: string;
        };

        let webViewLink = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
        let webContentLink =
          uploaded.webContentLink || `https://drive.google.com/uc?export=download&id=${uploaded.id}`;

        if (sharePublicly) {
          try {
            const shared = await updateServerDriveSharing(driveToken, uploaded.id, true);
            webViewLink = shared.webViewLink;
            webContentLink = shared.webContentLink;
          } catch {
            // keep uploaded file even if share permission needs retry
          }
        }

        const accountType = db.driveConnection?.accountType ?? 'admin';
        const accountName = db.driveConnection?.accountLabel ?? 'Google Drive Terhubung';

        res.json({
          fileId: uploaded.id,
          fileName: uploaded.name || fileName,
          mimeType: uploaded.mimeType || mimeType,
          sizeBytes: Number(uploaded.size) || req.body.length,
          webViewLink,
          webContentLink,
          accountType,
          accountName,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Gagal mengunggah file ke Google Drive melalui server.',
        });
      }
    }
  );

  app.patch('/api/drive/files/:fileId/share', requireRole(['admin']), async (req, res) => {
    const driveToken = extractDriveToken(req);
    if (!driveToken) {
      res.status(401).json({ error: 'Hubungkan akun Google Drive terlebih dahulu.' });
      return;
    }
    const { fileId } = req.params;
    const enablePublicShare = Boolean(req.body?.isShared);
    try {
      const shared = await updateServerDriveSharing(driveToken, fileId, enablePublicShare);
      const list = db.state.videoAnalyses ?? [];
      const matching = list.find((v) => v.driveFileId === fileId);
      if (matching) {
        matching.isShared = shared.isShared;
        matching.isPublic = shared.isShared;
        matching.driveWebViewLink = shared.webViewLink;
        matching.driveWebContentLink = shared.webContentLink;
        matching.updatedAt = new Date().toISOString();
        broadcastState();
      }
      res.json(shared);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memperbarui status bagikan di Google Drive.',
      });
    }
  });

  app.delete('/api/drive/files/:fileId', requireRole(['admin']), async (req, res) => {
    const driveToken = extractDriveToken(req);
    if (!driveToken) {
      res.status(401).json({ error: 'Hubungkan akun Google Drive terlebih dahulu.' });
      return;
    }
    const { fileId } = req.params;
    try {
      const delRes = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${driveToken}` },
      });
      if (!delRes.ok && delRes.status !== 404) {
        res.status(delRes.status).json({ error: await parseDriveUpstreamError(delRes) });
        return;
      }
      if (req.query.removeArchive === 'true' && Array.isArray(db.state.videoAnalyses)) {
        const nextList = db.state.videoAnalyses.filter((v) => v.driveFileId !== fileId);
        if (nextList.length !== db.state.videoAnalyses.length) {
          db.state.videoAnalyses = nextList;
          broadcastState();
        }
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menghapus file di Google Drive.',
      });
    }
  });

  // ==================== TICKETING ROUTES ====================
  const getNextTicketStartSeq = () => {
    let maxSeq = 0;
    const usedCodes = new Set<string>();
    for (const t of db.state.tickets) {
      usedCodes.add(t.code.toUpperCase());
      const m = /^CFL26-(\d+)/i.exec(t.code.trim());
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
    return { nextSeq: maxSeq + 1, usedCodes };
  };

  app.post('/api/tickets/generate', requireRole(['admin', 'ticketing']), (req, res) => {
    const { matchId, matchScope, category, customPrice, quantity } = req.body ?? {};
    const qty = Math.max(1, Math.min(200, Math.round(Number(quantity) || 20)));
    const resolvedScope: 'single' | 'all_pass' | 'per_match' =
      matchScope === 'all_pass' || matchId === 'ALL_PASS'
        ? 'all_pass'
        : matchScope === 'per_match' || matchId === 'PER_MATCH'
        ? 'per_match'
        : 'single';

    const cleanCat = String(category || 'Reguler').trim().slice(0, 40) || 'Reguler';
    const hasCustomPrice =
      customPrice !== undefined &&
      customPrice !== null &&
      String(customPrice).trim() !== '' &&
      Number.isFinite(Number(customPrice));
    const price = hasCustomPrice
      ? Math.round(Math.max(0, Math.min(10_000_000, Number(customPrice))))
      : cleanCat === 'VIP Tribun'
      ? db.state.settings.ticketPriceVIP
      : db.state.settings.ticketPriceRegular;

    const { nextSeq, usedCodes } = getNextTicketStartSeq();
    let seqCursor = nextSeq;
    const allocCode = () => {
      let code = '';
      let seqStr = '';
      do {
        seqStr = String(seqCursor).padStart(4, '0');
        code = `CFL26-${seqStr}`;
        seqCursor += 1;
      } while (usedCodes.has(code));
      usedCodes.add(code);
      return { code, seqStr };
    };

    const created: Ticket[] = [];

    if (resolvedScope === 'all_pass') {
      const seasonDate =
        db.state.settings.scheduleStartDate
          ? `${db.state.settings.scheduleStartDate} · All Match`
          : db.state.settings.season || 'Full Turnamen';
      for (let i = 0; i < qty; i++) {
        const { code, seqStr } = allocCode();
        const ticket: Ticket = {
          id: `tkt-${seqStr}-${crypto.randomBytes(2).toString('hex')}`,
          code,
          matchId: 'ALL_MATCHES',
          matchLabel: 'Semua Pertandingan (Tiket Terusan)',
          matchDate: seasonDate,
          category: cleanCat,
          price,
          status: 'available',
        };
        db.state.tickets.push(ticket);
        created.push(ticket);
      }
    } else if (resolvedScope === 'per_match') {
      if (db.state.matches.length === 0) {
        res.status(400).json({ error: 'Belum ada jadwal pertandingan untuk dibuatkan tiket.' });
        return;
      }
      if (qty * db.state.matches.length > 600) {
        res.status(400).json({
          error: `Total tiket per batch maksimal 600 lembar (${db.state.matches.length} laga × ${qty} = ${qty * db.state.matches.length}). Kurangi jumlah tiket per laga.`,
        });
        return;
      }
      for (const match of db.state.matches) {
        const home = db.state.teams.find((t) => t.id === match.homeTeamId);
        const away = db.state.teams.find((t) => t.id === match.awayTeamId);
        for (let i = 0; i < qty; i++) {
          const { code, seqStr } = allocCode();
          const ticket: Ticket = {
            id: `tkt-${seqStr}-${crypto.randomBytes(2).toString('hex')}`,
            code,
            matchId: match.id,
            matchLabel: `${match.roundLabel} · ${home?.shortName ?? 'HOME'} vs ${away?.shortName ?? 'AWAY'}`,
            matchDate: `${match.date} · ${match.time}`,
            category: cleanCat,
            price,
            status: 'available',
          };
          db.state.tickets.push(ticket);
          created.push(ticket);
        }
      }
    } else {
      const match = db.state.matches.find((m) => m.id === matchId);
      if (!match) {
        res.status(404).json({ error: 'Pertandingan tujuan tiket tidak ditemukan.' });
        return;
      }
      const home = db.state.teams.find((t) => t.id === match.homeTeamId);
      const away = db.state.teams.find((t) => t.id === match.awayTeamId);
      for (let i = 0; i < qty; i++) {
        const { code, seqStr } = allocCode();
        const ticket: Ticket = {
          id: `tkt-${seqStr}-${crypto.randomBytes(2).toString('hex')}`,
          code,
          matchId: match.id,
          matchLabel: `${match.roundLabel} · ${home?.shortName ?? 'HOME'} vs ${away?.shortName ?? 'AWAY'}`,
          matchDate: `${match.date} · ${match.time}`,
          category: cleanCat,
          price,
          status: 'available',
        };
        db.state.tickets.push(ticket);
        created.push(ticket);
      }
    }

    broadcastState();
    res.status(201).json({ createdCount: created.length, tickets: created });
  });

  app.post('/api/tickets/:ticketId/sell', requireRole(['admin', 'ticketing']), (req, res) => {
    const session = getSession(req)!;
    const ticket = db.state.tickets.find((t) => t.id === req.params.ticketId);
    if (!ticket) {
      res.status(404).json({ error: 'Tiket tidak ditemukan.' });
      return;
    }
    if (ticket.status !== 'available') {
      res.status(400).json({ error: 'Tiket ini sudah terjual atau sudah check-in.' });
      return;
    }
    const buyerName = String(req.body?.buyerName || '').trim();
    const buyerPhone = String(req.body?.buyerPhone || '').trim();
    if (!buyerName) {
      res.status(400).json({ error: 'Nama pembeli tiket wajib diisi.' });
      return;
    }
    ticket.status = 'sold';
    ticket.buyerName = buyerName.slice(0, 80);
    ticket.buyerPhone = buyerPhone.slice(0, 30);
    ticket.soldAt = new Date().toISOString();
    ticket.soldBy = session.label;
    broadcastState();
    res.json({ ticket });
  });

  app.post('/api/tickets/public-buy', (req, res) => {
    if (!db.state.settings.ticketingEnabled) {
      res.status(403).json({ error: 'Penjualan tiket online sedang ditutup oleh panitia.' });
      return;
    }

    const body = req.body ?? {};
    const matchId = String(body.matchId || '').trim();
    const category = String(body.category || '').trim();
    const hasPrice = body.price !== undefined && body.price !== null && Number.isFinite(Number(body.price));
    const targetPrice = hasPrice ? Number(body.price) : undefined;
    const qty = Math.max(1, Math.min(10, Math.round(Number(body.quantity) || 1)));
    const buyerName = String(body.buyerName || '').trim();
    const buyerPhone = String(body.buyerPhone || '').trim();

    if (!matchId || !category) {
      res.status(400).json({ error: 'Pilih pertandingan dan kategori tiket terlebih dahulu.' });
      return;
    }
    if (buyerName.length < 2) {
      res.status(400).json({ error: 'Nama lengkap pembeli wajib diisi (min. 2 karakter).' });
      return;
    }
    if (buyerPhone.replace(/\D/g, '').length < 8) {
      res.status(400).json({ error: 'Nomor WhatsApp / HP tidak valid (min. 8 digit).' });
      return;
    }

    const availableMatches = db.state.tickets.filter(
      (t) =>
        t.status === 'available' &&
        t.matchId === matchId &&
        t.category === category &&
        (targetPrice === undefined || t.price === targetPrice)
    );

    if (availableMatches.length === 0) {
      res.status(404).json({ error: 'Stok tiket untuk pilihan ini sudah habis.' });
      return;
    }
    if (availableMatches.length < qty) {
      res.status(409).json({
        error: `Stok tiket tersisa ${availableMatches.length} lembar. Kurangi jumlah pembelian.`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const cleanName = buyerName.slice(0, 80);
    const cleanPhone = buyerPhone.slice(0, 30);
    const purchased = availableMatches.slice(0, qty);

    for (const ticket of purchased) {
      ticket.status = 'sold';
      ticket.buyerName = cleanName;
      ticket.buyerPhone = cleanPhone;
      ticket.soldAt = nowIso;
      ticket.soldBy = 'Pembelian Online';
    }

    broadcastState();
    res.status(201).json({ ok: true, tickets: purchased });
  });

  app.post('/api/tickets/checkin', requireRole(['admin', 'ticketing']), (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'Kode QR tiket wajib diisi.' });
      return;
    }
    const ticket = db.state.tickets.find((t) => t.code.toUpperCase() === code);
    if (!ticket) {
      res.status(404).json({ error: `QR Code "${code}" tidak terdaftar dalam sistem CFL.` });
      return;
    }
    if (ticket.status === 'checked_in') {
      res.status(409).json({
        error: `Tiket ${ticket.code} sudah digunakan untuk check-in pada ${ticket.checkedInAt || 'sebelumnya'}.`,
        ticket,
      });
      return;
    }
    if (ticket.status === 'available') {
      ticket.buyerName = ticket.buyerName || 'Penonton On-The-Spot';
      ticket.soldAt = new Date().toISOString();
    }
    ticket.status = 'checked_in';
    ticket.checkedInAt = new Date().toISOString();
    broadcastState();
    res.json({ ok: true, ticket });
  });

  app.delete('/api/tickets/:ticketId', requireRole(['admin', 'ticketing']), (req, res) => {
    const idx = db.state.tickets.findIndex((t) => t.id === req.params.ticketId);
    if (idx === -1) {
      res.status(404).json({ error: 'Tiket tidak ditemukan.' });
      return;
    }
    const [removed] = db.state.tickets.splice(idx, 1);
    broadcastState();
    res.json({ ok: true, deletedId: removed.id, deletedCode: removed.code });
  });

  app.delete('/api/tickets', requireRole(['admin', 'ticketing']), (req, res) => {
    const scopeRaw = String(req.query?.scope || req.body?.scope || 'available');
    const scope: 'available' | 'all' = scopeRaw === 'all' ? 'all' : 'available';
    const matchFilter = String(req.query?.matchId || req.body?.matchId || '').trim();

    const beforeCount = db.state.tickets.length;
    db.state.tickets = db.state.tickets.filter((t) => {
      const matchesFilter = !matchFilter || matchFilter === 'ALL' || t.matchId === matchFilter;
      if (!matchesFilter) return true;
      if (scope === 'all') return false;
      return t.status !== 'available';
    });
    const deletedCount = beforeCount - db.state.tickets.length;
    broadcastState();
    res.json({ ok: true, deletedCount, remainingCount: db.state.tickets.length });
  });

  app.put('/api/tickets/design', requireRole(['admin', 'ticketing']), (req, res) => {
    const validTemplates: TicketBgTemplate[] = [
      'emerald_court',
      'slate_night',
      'amber_gold',
      'crimson_arena',
      'royal_indigo',
      'futsal_pattern',
      'custom',
    ];
    const sanitizeShapeStyle = (
      incoming: unknown,
      fallback: TicketShapeStyle
    ): TicketShapeStyle => {
      const obj = incoming && typeof incoming === 'object' ? (incoming as Record<string, unknown>) : {};
      const tpl =
        typeof obj.bgTemplate === 'string' && validTemplates.includes(obj.bgTemplate as TicketBgTemplate)
          ? (obj.bgTemplate as TicketBgTemplate)
          : fallback.bgTemplate;
      const customBg =
        obj.customBgDataUrl === undefined
          ? fallback.customBgDataUrl
          : sanitizeBrandingImageRef(obj.customBgDataUrl);
      const accent =
        typeof obj.accentColor === 'string' && obj.accentColor.trim()
          ? obj.accentColor.trim().slice(0, 20)
          : fallback.accentColor;
      const text =
        typeof obj.textColor === 'string' && obj.textColor.trim()
          ? obj.textColor.trim().slice(0, 20)
          : fallback.textColor;
      return {
        bgTemplate: tpl,
        customBgDataUrl: customBg,
        accentColor: accent,
        textColor: text,
      };
    };

    const {
      ticketShape,
      bgTemplate,
      customBgDataUrl,
      standardDesign,
      wristbandDesign,
      accentColor,
      textColor,
      organizerLabel,
      ticketPriceRegular,
      ticketPriceVIP,
      showPriceOnTicket,
    } = req.body ?? {};
    const td = db.state.settings.ticketDesign;
    if (ticketShape === 'standard' || ticketShape === 'wristband') {
      td.ticketShape = ticketShape as TicketShape;
    }
    if (typeof bgTemplate === 'string' && validTemplates.includes(bgTemplate as TicketBgTemplate)) {
      td.bgTemplate = bgTemplate as TicketBgTemplate;
    }
    if (customBgDataUrl !== undefined) {
      td.customBgDataUrl = sanitizeBrandingImageRef(customBgDataUrl);
    }
    if (typeof accentColor === 'string') td.accentColor = accentColor.slice(0, 20);
    if (typeof textColor === 'string') td.textColor = textColor.slice(0, 20);
    if (typeof organizerLabel === 'string') td.organizerLabel = organizerLabel.slice(0, 80);
    if (typeof showPriceOnTicket === 'boolean') td.showPriceOnTicket = showPriceOnTicket;

    const currentStd: TicketShapeStyle = td.standardDesign ?? {
      bgTemplate: td.bgTemplate,
      customBgDataUrl: td.customBgDataUrl || '',
      accentColor: td.accentColor,
      textColor: td.textColor,
    };
    const currentWrist: TicketShapeStyle = td.wristbandDesign ?? {
      bgTemplate: 'slate_night',
      customBgDataUrl: '',
      accentColor: td.accentColor,
      textColor: td.textColor,
    };
    if (standardDesign && typeof standardDesign === 'object') {
      td.standardDesign = sanitizeShapeStyle(standardDesign, currentStd);
    } else {
      td.standardDesign = currentStd;
    }
    if (wristbandDesign && typeof wristbandDesign === 'object') {
      td.wristbandDesign = sanitizeShapeStyle(wristbandDesign, currentWrist);
    } else {
      td.wristbandDesign = currentWrist;
    }

    if (Number.isFinite(Number(ticketPriceRegular))) db.state.settings.ticketPriceRegular = Math.max(0, Number(ticketPriceRegular));
    if (Number.isFinite(Number(ticketPriceVIP))) db.state.settings.ticketPriceVIP = Math.max(0, Number(ticketPriceVIP));
    broadcastState();
    res.json({ settings: db.state.settings });
  });

  app.put('/api/tickets/visibility', requireRole(['admin', 'ticketing']), (req, res) => {
    if (typeof req.body?.ticketingEnabled !== 'boolean') {
      res.status(400).json({ error: 'Parameter ticketingEnabled harus berupa boolean.' });
      return;
    }
    db.state.settings.ticketingEnabled = req.body.ticketingEnabled;
    broadcastState();
    res.json({ settings: db.state.settings });
  });

  // ==================== ADMIN FULL CONTROL ROUTES ====================
  app.put('/api/admin/settings', requireRole(['admin']), (req, res) => {
    const body = req.body ?? {};
    const s = db.state.settings;
    if (typeof body.name === 'string' && body.name.trim()) s.name = body.name.trim().slice(0, 100);
    if (typeof body.subtitle === 'string') s.subtitle = body.subtitle.trim().slice(0, 160);
    if (typeof body.season === 'string' && body.season.trim()) s.season = body.season.trim().slice(0, 30);
    if (typeof body.venue === 'string' && body.venue.trim()) s.venue = body.venue.trim().slice(0, 120);
    if (['league', 'group_only', 'group_knockout', 'round_robin', 'knockout', 'custom'].includes(body.format)) {
      s.format = body.format as TournamentFormat;
    }
    if (['single', 'home_away'].includes(body.groupLegMode)) {
      s.groupLegMode = body.groupLegMode as GroupLegMode;
    }
    if (body.halfDurationMinutes !== undefined && Number.isFinite(Number(body.halfDurationMinutes))) {
      s.halfDurationMinutes = Math.min(60, Math.max(5, Math.round(Number(body.halfDurationMinutes))));
    }
    if (body.halftimeMinutes !== undefined && Number.isFinite(Number(body.halftimeMinutes))) {
      s.halftimeMinutes = Math.min(30, Math.max(0, Math.round(Number(body.halftimeMinutes))));
    }
    if (body.matchBreakMinutes !== undefined && Number.isFinite(Number(body.matchBreakMinutes))) {
      s.matchBreakMinutes = Math.min(60, Math.max(0, Math.round(Number(body.matchBreakMinutes))));
    }
    if (typeof body.scheduleStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.scheduleStartDate.trim())) {
      s.scheduleStartDate = body.scheduleStartDate.trim();
    }
    if (typeof body.scheduleStartTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.scheduleStartTime.trim())) {
      s.scheduleStartTime = body.scheduleStartTime.trim().padStart(5, '0');
    }
    if (typeof body.scheduleDailyEndTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.scheduleDailyEndTime.trim())) {
      s.scheduleDailyEndTime = body.scheduleDailyEndTime.trim().padStart(5, '0');
    }
    if (typeof body.leg2StartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.leg2StartDate.trim())) {
      s.leg2StartDate = body.leg2StartDate.trim();
    }
    if (typeof body.leg2StartTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.leg2StartTime.trim())) {
      s.leg2StartTime = body.leg2StartTime.trim().padStart(5, '0');
    }
    if (body.leg2HalfDurationMinutes !== undefined && Number.isFinite(Number(body.leg2HalfDurationMinutes))) {
      s.leg2HalfDurationMinutes = Math.min(60, Math.max(5, Math.round(Number(body.leg2HalfDurationMinutes))));
    }
    if (typeof body.pointsWin === 'number') s.pointsWin = body.pointsWin;
    if (typeof body.pointsDraw === 'number') s.pointsDraw = body.pointsDraw;
    if (typeof body.pointsLoss === 'number') s.pointsLoss = body.pointsLoss;
    if (typeof body.ticketingEnabled === 'boolean') s.ticketingEnabled = body.ticketingEnabled;
    if (body.branding && typeof body.branding === 'object') {
      const b = body.branding as Record<string, unknown>;
      const prev = s.branding || DEFAULT_APP_BRANDING;
      const str = (val: unknown, fallback: string, maxLen: number) =>
        typeof val === 'string' ? val.trim().slice(0, maxLen) : fallback;
      const nonEmptyStr = (val: unknown, fallback: string, maxLen: number) =>
        typeof val === 'string' && val.trim() ? val.trim().slice(0, maxLen) : fallback;
      const accentRaw = typeof b.headerAccentColor === 'string' ? b.headerAccentColor.trim() : '';
      s.branding = {
        appName: nonEmptyStr(b.appName, prev.appName, 60),
        appShortTagline: str(b.appShortTagline, prev.appShortTagline, 80),
        headerTitle: nonEmptyStr(b.headerTitle, prev.headerTitle, 60),
        headerLogoUrl: b.headerLogoUrl === undefined ? prev.headerLogoUrl : sanitizeBrandingImageRef(b.headerLogoUrl),
        headerShowLogo: typeof b.headerShowLogo === 'boolean' ? b.headerShowLogo : prev.headerShowLogo,
        headerAccentColor: /^#[0-9a-fA-F]{6}$/.test(accentRaw) ? accentRaw : prev.headerAccentColor,
        heroImageUrl: b.heroImageUrl === undefined ? prev.heroImageUrl : sanitizeBrandingImageRef(b.heroImageUrl),
        footerTitle: str(b.footerTitle, prev.footerTitle, 140),
        footerDescription: str(b.footerDescription, prev.footerDescription, 140),
        footerCopyright: str(b.footerCopyright, prev.footerCopyright, 120),
        footerLogoUrl: b.footerLogoUrl === undefined ? prev.footerLogoUrl : sanitizeBrandingImageRef(b.footerLogoUrl),
        footerShowLogo: typeof b.footerShowLogo === 'boolean' ? b.footerShowLogo : prev.footerShowLogo,
        organizerName: str(b.organizerName, prev.organizerName, 120),
        footerContactPhone: str(b.footerContactPhone, prev.footerContactPhone ?? '', 40),
        footerContactEmail: str(b.footerContactEmail, prev.footerContactEmail ?? '', 80),
        socialInstagram: str(b.socialInstagram, prev.socialInstagram ?? '', 60),
      };
    }
    if (body.awards && typeof body.awards === 'object') {
      const validPlayerIds = new Set(db.state.players.map((p) => p.id));
      const validTeamIds = new Set(db.state.teams.map((t) => t.id));
      const pickPlayerId = (val: unknown, fallback: string): string => {
        if (val === undefined) return fallback;
        const str = typeof val === 'string' ? val.trim() : '';
        if (!str) return '';
        return validPlayerIds.has(str) ? str : fallback;
      };
      const pickTeamId = (val: unknown, fallback: string): string => {
        if (val === undefined) return fallback;
        const str = typeof val === 'string' ? val.trim() : '';
        if (!str) return '';
        return validTeamIds.has(str) ? str : fallback;
      };
      const b5 = body.awards.best5 && typeof body.awards.best5 === 'object' ? body.awards.best5 : {};
      s.awards = {
        mvpPlayerId: pickPlayerId(body.awards.mvpPlayerId, s.awards.mvpPlayerId),
        topScorerPlayerId: pickPlayerId(body.awards.topScorerPlayerId, s.awards.topScorerPlayerId),
        bestGkPlayerId: pickPlayerId(body.awards.bestGkPlayerId, s.awards.bestGkPlayerId),
        fairPlayTeamId: pickTeamId(body.awards.fairPlayTeamId, s.awards.fairPlayTeamId),
        best5: {
          gk: pickPlayerId(b5.gk, s.awards.best5.gk),
          anchor: pickPlayerId(b5.anchor, s.awards.best5.anchor),
          flank1: pickPlayerId(b5.flank1, s.awards.best5.flank1),
          flank2: pickPlayerId(b5.flank2, s.awards.best5.flank2),
          pivot: pickPlayerId(b5.pivot, s.awards.best5.pivot),
        },
      };
    }
    broadcastState();
    res.json({ settings: s });
  });

  app.post('/api/admin/teams', requireRole(['admin']), (req, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    const shortName = String(body.shortName || '').trim().toUpperCase();
    if (!name || !shortName) {
      res.status(400).json({ error: 'Nama tim dan singkatan wajib diisi.' });
      return;
    }
    const newTeam: Team = {
      id: `team-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      name: name.slice(0, 80),
      shortName: shortName.slice(0, 10),
      group: String(body.group || 'Grup A').slice(0, 20),
      coachName: String(body.coachName || 'Pelatih Tim').slice(0, 60),
      schoolAddress: String(body.schoolAddress || 'Kabupaten Ciamis').slice(0, 120),
      foundedYear: Number(body.foundedYear) || 2000,
      formation: '1-2-1',
      tacticalNotes: 'Tim peserta resmi Ciamis Futsal League 2026.',
      jerseys: {
        home: { template: 'solid', primaryColor: '#059669', secondaryColor: '#064e3b', accentColor: '#ffffff' },
        away: { template: 'sash', primaryColor: '#ffffff', secondaryColor: '#059669', accentColor: '#0f172a' },
      },
      fairPlayPoints: 95,
      performanceHistory: [
        { matchLabel: 'MD1', attackEff: 78, defenseSolid: 78, passAcc: 80, transition: 78, discipline: 90 },
      ],
    };
    db.state.teams.push(newTeam);
    broadcastState();
    res.status(201).json({ team: newTeam });
  });

  app.put('/api/admin/teams/:teamId', requireRole(['admin']), (req, res) => {
    const team = db.state.teams.find((t) => t.id === req.params.teamId);
    if (!team) {
      res.status(404).json({ error: 'Tim tidak ditemukan.' });
      return;
    }
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : team.name;
    const shortName = typeof body.shortName === 'string' ? body.shortName.trim().toUpperCase() : team.shortName;
    if (!name || !shortName) {
      res.status(400).json({ error: 'Nama tim dan singkatan tidak boleh kosong.' });
      return;
    }
    team.name = name.slice(0, 80);
    team.shortName = shortName.slice(0, 10);
    if (typeof body.group === 'string' && body.group.trim()) {
      team.group = body.group.trim().slice(0, 20);
    }
    if (typeof body.coachName === 'string') {
      team.coachName = body.coachName.trim().slice(0, 60) || 'Pelatih Tim';
    }
    if (typeof body.schoolAddress === 'string') {
      team.schoolAddress = body.schoolAddress.trim().slice(0, 120) || 'Kabupaten Ciamis';
    }
    if (body.foundedYear !== undefined && Number.isFinite(Number(body.foundedYear))) {
      team.foundedYear = Math.min(2026, Math.max(1900, Math.round(Number(body.foundedYear))));
    }
    if (body.fairPlayPoints !== undefined && Number.isFinite(Number(body.fairPlayPoints))) {
      team.fairPlayPoints = Math.min(100, Math.max(0, Math.round(Number(body.fairPlayPoints))));
    }
    for (const acc of db.accessAccounts) {
      if (acc.role === 'team' && acc.teamId === team.id) {
        acc.label = `Akun Tim ${team.name}`;
      }
    }
    broadcastState();
    res.json({ team });
  });

  app.delete('/api/admin/teams/:teamId', requireRole(['admin']), (req, res) => {
    const teamId = req.params.teamId;
    const idx = db.state.teams.findIndex((t) => t.id === teamId);
    if (idx === -1) {
      res.status(404).json({ error: 'Tim tidak ditemukan.' });
      return;
    }
    const [removedTeam] = db.state.teams.splice(idx, 1);
    const removedPlayerIds = new Set(
      db.state.players.filter((p) => p.teamId === teamId).map((p) => p.id)
    );
    db.state.players = db.state.players.filter((p) => p.teamId !== teamId);
    db.state.matches = db.state.matches.filter(
      (m) => m.homeTeamId !== teamId && m.awayTeamId !== teamId
    );
    db.state.notifications = db.state.notifications.filter((n) => n.teamId !== teamId);
    db.accessAccounts = db.accessAccounts.filter((a) => !(a.role === 'team' && a.teamId === teamId));

    const fallbackTeamId = db.state.teams[0]?.id ?? '';
    const fallbackPlayerId = db.state.players[0]?.id ?? '';
    const fallbackGkId = db.state.players.find((p) => p.position === 'GK')?.id ?? fallbackPlayerId;
    const awards = db.state.settings.awards;
    if (awards.fairPlayTeamId === teamId) awards.fairPlayTeamId = fallbackTeamId;
    if (removedPlayerIds.has(awards.mvpPlayerId)) awards.mvpPlayerId = fallbackPlayerId;
    if (removedPlayerIds.has(awards.topScorerPlayerId)) awards.topScorerPlayerId = fallbackPlayerId;
    if (removedPlayerIds.has(awards.bestGkPlayerId)) awards.bestGkPlayerId = fallbackGkId;
    if (removedPlayerIds.has(awards.best5.gk)) awards.best5.gk = fallbackGkId;
    if (removedPlayerIds.has(awards.best5.anchor)) awards.best5.anchor = fallbackPlayerId;
    if (removedPlayerIds.has(awards.best5.flank1)) awards.best5.flank1 = fallbackPlayerId;
    if (removedPlayerIds.has(awards.best5.flank2)) awards.best5.flank2 = fallbackPlayerId;
    if (removedPlayerIds.has(awards.best5.pivot)) awards.best5.pivot = fallbackPlayerId;

    broadcastState();
    res.json({ ok: true, deletedTeamName: removedTeam.name });
  });

  const parseTimeMinutes = (hhmm: string, fallbackMins: number): number => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!match) return fallbackMins;
    const h = Math.min(23, Math.max(0, Number(match[1])));
    const m = Math.min(59, Math.max(0, Number(match[2])));
    return h * 60 + m;
  };

  const formatMinutesHHMM = (mins: number): string => {
    const norm = ((Math.round(mins) % 1440) + 1440) % 1440;
    return `${String(Math.floor(norm / 60)).padStart(2, '0')}:${String(norm % 60).padStart(2, '0')}`;
  };

  const addIsoDays = (isoDate: string, daysToAdd: number): string => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
    if (!match) return '2026-12-10';
    const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + daysToAdd * 86_400_000;
    const d = new Date(utc);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };

  app.post('/api/admin/matches', requireRole(['admin']), (req, res) => {
    const body = req.body ?? {};
    if (!body.homeTeamId || !body.awayTeamId || body.homeTeamId === body.awayTeamId) {
      res.status(400).json({ error: 'Pilih dua tim yang berbeda untuk dijadwalkan.' });
      return;
    }
    const startTime = String(body.time || '15:00').slice(0, 10);
    const halfDur = db.state.settings.halfDurationMinutes ?? 20;
    const halftime = db.state.settings.halftimeMinutes ?? 5;
    const computedEnd = formatMinutesHHMM(parseTimeMinutes(startTime, 900) + halfDur * 2 + halftime);
    const endTime = typeof body.endTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.endTime.trim())
      ? body.endTime.trim().padStart(5, '0')
      : computedEnd;

    const newMatch: Match = {
      id: `m-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      roundLabel: String(body.roundLabel || 'Jadwal Tambahan').slice(0, 60),
      stage: ['group', 'quarterfinal', 'semifinal', 'final', 'round_robin', 'custom'].includes(body.stage) ? body.stage : 'group',
      group: body.group ? String(body.group).slice(0, 20) : undefined,
      date: String(body.date || '2026-12-08').slice(0, 20),
      time: startTime,
      endTime,
      venue: String(body.venue || db.state.settings.venue).slice(0, 100),
      homeTeamId: String(body.homeTeamId),
      awayTeamId: String(body.awayTeamId),
      status: 'scheduled',
      homeScore: 0,
      awayScore: 0,
      homeJerseyChoice: 'home',
      awayJerseyChoice: 'away',
      homeLineup: { starters: [], subs: [] },
      awayLineup: { starters: [], subs: [] },
      events: [],
      teamStats: {
        home: { possession: 50, shotsOnTarget: 0, shotsOffTarget: 0, passes: 0, passAccuracy: 0, intercepts: 0, saves: 0, fouls: 0 },
        away: { possession: 50, shotsOnTarget: 0, shotsOffTarget: 0, passes: 0, passAccuracy: 0, intercepts: 0, saves: 0, fouls: 0 },
      },
    };
    db.state.matches.push(newMatch);
    broadcastState();
    res.status(201).json({ match: newMatch });
  });

  app.post('/api/admin/matches/auto-generate', requireRole(['admin']), (req, res) => {
    const body = req.body ?? {};
    const format = (body.format || db.state.settings.format) as TournamentFormat;
    const legMode = (['single', 'home_away'].includes(body.groupLegMode)
      ? body.groupLegMode
      : db.state.settings.groupLegMode || 'single') as GroupLegMode;

    const halfDurationMinutes = Math.min(
      60,
      Math.max(5, Math.round(Number(body.halfDurationMinutes ?? db.state.settings.halfDurationMinutes ?? 20) || 20))
    );
    const halftimeMinutes = Math.min(
      30,
      Math.max(0, Math.round(Number(body.halftimeMinutes ?? db.state.settings.halftimeMinutes ?? 5) || 5))
    );
    const matchBreakMinutes = Math.min(
      60,
      Math.max(0, Math.round(Number(body.matchBreakMinutes ?? db.state.settings.matchBreakMinutes ?? 10) || 10))
    );
    const startDate =
      typeof body.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate.trim())
        ? body.startDate.trim()
        : db.state.settings.scheduleStartDate || '2026-12-10';
    const startTimeStr =
      typeof body.startTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.startTime.trim())
        ? body.startTime.trim().padStart(5, '0')
        : db.state.settings.scheduleStartTime || '08:00';
    const dailyEndTimeStr =
      typeof body.dailyEndTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.dailyEndTime.trim())
        ? body.dailyEndTime.trim().padStart(5, '0')
        : db.state.settings.scheduleDailyEndTime || '21:00';
    const leg2StartDate =
      typeof body.leg2StartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.leg2StartDate.trim())
        ? body.leg2StartDate.trim()
        : db.state.settings.leg2StartDate || addIsoDays(startDate, 7);
    const leg2StartTimeStr =
      typeof body.leg2StartTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.leg2StartTime.trim())
        ? body.leg2StartTime.trim().padStart(5, '0')
        : db.state.settings.leg2StartTime || startTimeStr;
    const leg2HalfDurationMinutes = Math.min(
      60,
      Math.max(
        5,
        Math.round(
          Number(
            body.leg2HalfDurationMinutes ??
              db.state.settings.leg2HalfDurationMinutes ??
              halfDurationMinutes
          ) || halfDurationMinutes
        )
      )
    );
    const replaceExisting = body.replaceExisting !== false;

    const teams = db.state.teams;
    if (teams.length < 2) {
      res.status(400).json({ error: 'Minimal 2 tim dibutuhkan untuk membuat jadwal otomatis.' });
      return;
    }

    interface PlannedFixture {
      homeTeamId: string;
      awayTeamId: string;
      roundNum: number;
      leg: number;
      stage: Match['stage'];
      group?: string;
      roundLabel: string;
    }

    const buildBergerFixtures = (
      teamIds: string[],
      stage: Match['stage'],
      group: string | undefined,
      labelPrefix: string
    ): PlannedFixture[] => {
      if (teamIds.length < 2) return [];
      const arr = [...teamIds];
      const BYE = '__BYE__';
      if (arr.length % 2 === 1) arr.push(BYE);
      const n = arr.length;
      const totalRounds = n - 1;
      const half = n / 2;
      const leg1: PlannedFixture[] = [];

      for (let r = 0; r < totalRounds; r++) {
        for (let i = 0; i < half; i++) {
          const tA = arr[i];
          const tB = arr[n - 1 - i];
          if (tA === BYE || tB === BYE) continue;
          const swap = (r + i) % 2 === 1;
          const homeTeamId = swap ? tB : tA;
          const awayTeamId = swap ? tA : tB;
          leg1.push({
            homeTeamId,
            awayTeamId,
            roundNum: r + 1,
            leg: 1,
            stage,
            group,
            roundLabel:
              legMode === 'home_away'
                ? `${labelPrefix} Pekan ${r + 1} · Leg 1`
                : `${labelPrefix} Pekan ${r + 1}`,
          });
        }
        const last = arr.pop()!;
        arr.splice(1, 0, last);
      }

      if (legMode !== 'home_away') return leg1;

      const leg2: PlannedFixture[] = leg1.map((fx) => ({
        homeTeamId: fx.awayTeamId,
        awayTeamId: fx.homeTeamId,
        roundNum: totalRounds + fx.roundNum,
        leg: 2,
        stage,
        group,
        roundLabel: `${labelPrefix} Pekan ${totalRounds + fx.roundNum} · Leg 2`,
      }));
      return [...leg1, ...leg2];
    };

    const scheduleWithoutBackToBack = (pool: PlannedFixture[]): PlannedFixture[] => {
      const remaining = [...pool];
      const ordered: PlannedFixture[] = [];
      const lastPlayedSlot = new Map<string, number>();

      for (let slot = 0; remaining.length > 0; slot++) {
        const minLeg = Math.min(...remaining.map((f) => f.leg));
        const legPool = remaining.filter((f) => f.leg === minLeg);
        const minRound = Math.min(...legPool.map((f) => f.roundNum));

        // Prefer matches where neither team played in the immediately preceding slot
        const noBackToBack = legPool.filter(
          (f) =>
            (lastPlayedSlot.get(f.homeTeamId) ?? -99) < slot - 1 &&
            (lastPlayedSlot.get(f.awayTeamId) ?? -99) < slot - 1
        );

        const candidates = noBackToBack.length > 0 ? noBackToBack : legPool;

        // Score candidates: keep round progression tidy while maximizing minimum rest gap
        candidates.sort((a, b) => {
          const roundBucketA = a.roundNum <= minRound + 1 ? 0 : a.roundNum - minRound;
          const roundBucketB = b.roundNum <= minRound + 1 ? 0 : b.roundNum - minRound;
          if (roundBucketA !== roundBucketB) return roundBucketA - roundBucketB;

          const restA = Math.min(
            slot - (lastPlayedSlot.get(a.homeTeamId) ?? -20),
            slot - (lastPlayedSlot.get(a.awayTeamId) ?? -20)
          );
          const restB = Math.min(
            slot - (lastPlayedSlot.get(b.homeTeamId) ?? -20),
            slot - (lastPlayedSlot.get(b.awayTeamId) ?? -20)
          );
          if (restB !== restA) return restB - restA;
          return a.roundNum - b.roundNum;
        });

        const chosen = candidates[0];
        const idx = remaining.indexOf(chosen);
        remaining.splice(idx, 1);
        ordered.push(chosen);
        lastPlayedSlot.set(chosen.homeTeamId, slot);
        lastPlayedSlot.set(chosen.awayTeamId, slot);
      }

      return ordered;
    };

    let rawPool: PlannedFixture[] = [];
    if (format === 'group_only' || format === 'group_knockout') {
      const groupNames = Array.from(new Set(teams.map((t) => t.group)));
      for (const grp of groupNames) {
        const grpTeamIds = teams.filter((t) => t.group === grp).map((t) => t.id);
        rawPool.push(...buildBergerFixtures(grpTeamIds, 'group', grp, grp));
      }
    } else if (format === 'league' || format === 'round_robin') {
      const prefix = format === 'league' ? 'Liga' : 'Ronde';
      rawPool = buildBergerFixtures(
        teams.map((t) => t.id),
        'round_robin',
        undefined,
        prefix
      );
    } else {
      for (let i = 0; i + 1 < teams.length; i += 2) {
        rawPool.push({
          homeTeamId: teams[i].id,
          awayTeamId: teams[i + 1].id,
          roundNum: 1,
          leg: 1,
          stage: format === 'knockout' ? 'quarterfinal' : 'group',
          group: format === 'knockout' ? undefined : teams[i].group,
          roundLabel: format === 'knockout' ? `Gugur Langsung · Laga ${i / 2 + 1}` : `Matchday · Laga ${i / 2 + 1}`,
        });
      }
    }

    const orderedFixtures = scheduleWithoutBackToBack(rawPool);

    const startMins = parseTimeMinutes(startTimeStr, 480);
    const leg2StartMins = parseTimeMinutes(leg2StartTimeStr, startMins);
    const rawDailyEndMins = parseTimeMinutes(dailyEndTimeStr, 1260);
    const matchDurationLeg1 = halfDurationMinutes * 2 + halftimeMinutes;
    const matchDurationLeg2 = leg2HalfDurationMinutes * 2 + halftimeMinutes;

    let activeLeg = 1;
    let baseDate = startDate;
    let legStartMins = startMins;
    let dayOffset = 0;
    let currentMins = startMins;
    let matchesOnCurrentDay = 0;
    const stamp = Date.now();

    const generated: Match[] = orderedFixtures.map((fx, idx) => {
      if (fx.leg === 2 && activeLeg !== 2) {
        activeLeg = 2;
        baseDate = leg2StartDate;
        legStartMins = leg2StartMins;
        dayOffset = 0;
        currentMins = leg2StartMins;
        matchesOnCurrentDay = 0;
      }

      const matchDuration = fx.leg === 2 ? matchDurationLeg2 : matchDurationLeg1;
      const dailyEndMins = Math.max(legStartMins + matchDuration, rawDailyEndMins);

      if (matchesOnCurrentDay > 0 && currentMins + matchDuration > dailyEndMins) {
        dayOffset += 1;
        currentMins = legStartMins;
        matchesOnCurrentDay = 0;
      }
      const matchDate = addIsoDays(baseDate, dayOffset);
      const matchStart = formatMinutesHHMM(currentMins);
      const matchEnd = formatMinutesHHMM(currentMins + matchDuration);
      currentMins += matchDuration + matchBreakMinutes;
      matchesOnCurrentDay += 1;

      return {
        id: `m-auto-${stamp}-${idx + 1}`,
        roundLabel: fx.roundLabel,
        stage: fx.stage,
        group: fx.group,
        date: matchDate,
        time: matchStart,
        endTime: matchEnd,
        venue: db.state.settings.venue,
        homeTeamId: fx.homeTeamId,
        awayTeamId: fx.awayTeamId,
        status: 'scheduled',
        homeScore: 0,
        awayScore: 0,
        homeJerseyChoice: 'home',
        awayJerseyChoice: 'away',
        homeLineup: { starters: [], subs: [] },
        awayLineup: { starters: [], subs: [] },
        events: [],
        teamStats: {
          home: { possession: 50, shotsOnTarget: 0, shotsOffTarget: 0, passes: 0, passAccuracy: 0, intercepts: 0, saves: 0, fouls: 0 },
          away: { possession: 50, shotsOnTarget: 0, shotsOffTarget: 0, passes: 0, passAccuracy: 0, intercepts: 0, saves: 0, fouls: 0 },
        },
      };
    });

    if (['league', 'group_only', 'group_knockout', 'round_robin', 'knockout', 'custom'].includes(format)) {
      db.state.settings.format = format;
    }
    db.state.settings.groupLegMode = legMode;
    db.state.settings.halfDurationMinutes = halfDurationMinutes;
    db.state.settings.halftimeMinutes = halftimeMinutes;
    db.state.settings.matchBreakMinutes = matchBreakMinutes;
    db.state.settings.scheduleStartDate = startDate;
    db.state.settings.scheduleStartTime = startTimeStr;
    db.state.settings.scheduleDailyEndTime = dailyEndTimeStr;
    db.state.settings.leg2StartDate = leg2StartDate;
    db.state.settings.leg2StartTime = leg2StartTimeStr;
    db.state.settings.leg2HalfDurationMinutes = leg2HalfDurationMinutes;

    if (replaceExisting) {
      db.state.matches = generated;
    } else {
      db.state.matches.push(...generated);
    }

    broadcastState();
    res.json({
      addedCount: generated.length,
      lastDate: generated[generated.length - 1]?.date ?? startDate,
      lastEndTime: generated[generated.length - 1]?.endTime ?? startTimeStr,
    });
  });

  app.post('/api/admin/matches/reset', requireRole(['admin']), (_req, res) => {
    for (const m of db.state.matches) {
      m.status = 'scheduled';
      m.homeScore = 0;
      m.awayScore = 0;
      m.events = [];
      m.teamStats = {
        home: { possession: 50, shotsOnTarget: 0, shotsOffTarget: 0, passes: 0, passAccuracy: 0, intercepts: 0, saves: 0, fouls: 0 },
        away: { possession: 50, shotsOnTarget: 0, shotsOffTarget: 0, passes: 0, passAccuracy: 0, intercepts: 0, saves: 0, fouls: 0 },
      };
    }
    for (const p of db.state.players) {
      p.stats.appearances = 0;
      p.stats.goals = 0;
      p.stats.assists = 0;
      p.stats.shotsOnTarget = 0;
      p.stats.shotsOffTarget = 0;
      p.stats.keyPasses = 0;
      p.stats.tacklesIntercepts = 0;
      p.stats.saves = 0;
      p.stats.fouls = 0;
      p.stats.yellowCards = 0;
      p.stats.redCards = 0;
    }
    broadcastState();
    res.json({ ok: true, resetCount: db.state.matches.length });
  });

  app.delete('/api/admin/matches', requireRole(['admin']), (_req, res) => {
    const deletedCount = db.state.matches.length;
    db.state.matches = [];
    for (const p of db.state.players) {
      p.stats.appearances = 0;
      p.stats.goals = 0;
      p.stats.assists = 0;
      p.stats.shotsOnTarget = 0;
      p.stats.shotsOffTarget = 0;
      p.stats.keyPasses = 0;
      p.stats.tacklesIntercepts = 0;
      p.stats.saves = 0;
      p.stats.fouls = 0;
      p.stats.yellowCards = 0;
      p.stats.redCards = 0;
    }
    broadcastState();
    res.json({ ok: true, deletedCount });
  });

  app.delete('/api/admin/matches/:matchId', requireRole(['admin']), (req, res) => {
    const idx = db.state.matches.findIndex((m) => m.id === req.params.matchId);
    if (idx === -1) {
      res.status(404).json({ error: 'Pertandingan tidak ditemukan.' });
      return;
    }
    db.state.matches.splice(idx, 1);
    broadcastState();
    res.json({ ok: true });
  });

  app.post('/api/admin/gallery', requireRole(['admin']), (req, res) => {
    const { title, dayLabel, matchId, imageUrl, caption, photographer } = req.body ?? {};
    if (!title || !imageUrl) {
      res.status(400).json({ error: 'Judul dan foto dokumentasi wajib diisi.' });
      return;
    }
    if (typeof imageUrl === 'string' && imageUrl.length > 2_500_000) {
      res.status(400).json({ error: 'Ukuran file foto terlalu besar (maks 2MB).' });
      return;
    }
    const item = {
      id: `gal-${Date.now()}`,
      title: String(title).slice(0, 100),
      dayLabel: String(dayLabel || 'Hari Pertandingan').slice(0, 40),
      matchId: matchId ? String(matchId) : undefined,
      imageUrl: String(imageUrl),
      caption: String(caption || '').slice(0, 240),
      photographer: String(photographer || 'Media CFL Official').slice(0, 60),
      createdAt: new Date().toISOString(),
    };
    db.state.gallery.unshift(item);
    broadcastState();
    res.status(201).json({ item });
  });

  app.delete('/api/admin/gallery/:id', requireRole(['admin']), (req, res) => {
    db.state.gallery = db.state.gallery.filter((g) => g.id !== req.params.id);
    broadcastState();
    res.json({ ok: true });
  });

  app.post('/api/admin/notifications', requireRole(['admin']), (req, res) => {
    const { teamId, title, message, type } = req.body ?? {};
    if (!title || !message) {
      res.status(400).json({ error: 'Judul dan pesan notifikasi wajib diisi.' });
      return;
    }
    const notif = {
      id: `notif-${Date.now()}`,
      teamId: String(teamId || 'ALL'),
      title: String(title).slice(0, 100),
      message: String(message).slice(0, 300),
      type: (['schedule', 'result', 'admin'].includes(type) ? type : 'admin') as 'schedule' | 'result' | 'admin',
      createdAt: new Date().toISOString(),
    };
    db.state.notifications.unshift(notif);
    broadcastState();
    res.status(201).json({ notification: notif });
  });

  // Account & Access Code Management (Admin only)
  app.get('/api/admin/accounts', requireRole(['admin']), (_req, res) => {
    const list = db.accessAccounts.map((a) => ({
      id: a.id,
      role: a.role,
      label: a.label,
      teamId: a.teamId,
      displayCode: a.displayCode,
      updatedAt: a.updatedAt,
    }));
    res.json({ accounts: list });
  });

  app.post('/api/admin/accounts', requireRole(['admin']), (req, res) => {
    const { role, label, teamId, accessCode } = req.body ?? {};
    if (!['team', 'ticketing', 'stats'].includes(role) || !label || !accessCode) {
      res.status(400).json({ error: 'Role, nama akun, dan kode akses wajib diisi.' });
      return;
    }
    const cleanCode = String(accessCode).trim();
    if (cleanCode.length < 4 || cleanCode.length > 40) {
      res.status(400).json({ error: 'Kode akses harus 4–40 karakter.' });
      return;
    }
    // Check collision
    const conflict = db.accessAccounts.find((a) => a.displayCode === cleanCode);
    if (conflict) {
      res.status(409).json({ error: `Kode "${cleanCode}" sudah dipakai akun lain (${conflict.label}).` });
      return;
    }
    const { hash, salt } = hashCode(cleanCode);
    const existingIdx = role === 'team' && teamId ? db.accessAccounts.findIndex((a) => a.role === 'team' && a.teamId === teamId) : -1;
    const record: StoredAccessAccount = {
      id: existingIdx >= 0 ? db.accessAccounts[existingIdx].id : `acc-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role,
      label: String(label).trim().slice(0, 80),
      teamId: role === 'team' ? String(teamId || '') : undefined,
      codeHash: hash,
      codeSalt: salt,
      displayCode: cleanCode,
      updatedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      db.accessAccounts[existingIdx] = record;
    } else {
      db.accessAccounts.push(record);
    }
    saveDatabase(db);
    res.status(201).json({
      account: {
        id: record.id,
        role: record.role,
        label: record.label,
        teamId: record.teamId,
        displayCode: record.displayCode,
        updatedAt: record.updatedAt,
      },
    });
  });

  app.post('/api/admin/accounts/auto-generate', requireRole(['admin']), (_req, res) => {
    const genSuffix = () => crypto.randomBytes(2).toString('hex').toUpperCase();
    for (const team of db.state.teams) {
      const existing = db.accessAccounts.find((a) => a.role === 'team' && a.teamId === team.id);
      if (!existing) {
        const code = `${team.shortName}-${genSuffix()}`;
        const { hash, salt } = hashCode(code);
        db.accessAccounts.push({
          id: `acc-${team.id}`,
          role: 'team',
          label: `Akun Tim ${team.name}`,
          teamId: team.id,
          codeHash: hash,
          codeSalt: salt,
          displayCode: code,
          updatedAt: new Date().toISOString(),
        });
      }
    }
    if (!db.accessAccounts.some((a) => a.role === 'ticketing')) {
      const code = `TIKET-${genSuffix()}`;
      const { hash, salt } = hashCode(code);
      db.accessAccounts.push({
        id: 'acc-ticketing-1',
        role: 'ticketing',
        label: 'Petugas Loket GGT Ciamis',
        codeHash: hash,
        codeSalt: salt,
        displayCode: code,
        updatedAt: new Date().toISOString(),
      });
    }
    if (!db.accessAccounts.some((a) => a.role === 'stats')) {
      const code = `STATS-${genSuffix()}`;
      const { hash, salt } = hashCode(code);
      db.accessAccounts.push({
        id: 'acc-stats-1',
        role: 'stats',
        label: 'Tim Statistik & Analis CFL',
        codeHash: hash,
        codeSalt: salt,
        displayCode: code,
        updatedAt: new Date().toISOString(),
      });
    }
    saveDatabase(db);
    res.json({
      accounts: db.accessAccounts.map((a) => ({
        id: a.id,
        role: a.role,
        label: a.label,
        teamId: a.teamId,
        displayCode: a.displayCode,
        updatedAt: a.updatedAt,
      })),
    });
  });

  app.delete('/api/admin/accounts/:id', requireRole(['admin']), (req, res) => {
    db.accessAccounts = db.accessAccounts.filter((a) => a.id !== req.params.id);
    saveDatabase(db);
    res.json({
      ok: true,
      accounts: db.accessAccounts.map((a) => ({
        id: a.id,
        role: a.role,
        label: a.label,
        teamId: a.teamId,
        displayCode: a.displayCode,
        updatedAt: a.updatedAt,
      })),
    });
  });

  // AI Promotional Social Media Banner & Flyer Generator
  app.post('/api/ai/generate-flyer', requireRole(['admin']), async (req, res) => {
    try {
      const { templateType, matchId, customNotes } = req.body ?? {};
      const match = db.state.matches.find((m) => m.id === matchId);
      const home = match ? db.state.teams.find((t) => t.id === match.homeTeamId) : undefined;
      const away = match ? db.state.teams.find((t) => t.id === match.awayTeamId) : undefined;
      const mvp = db.state.players.find((p) => p.id === db.state.settings.awards.mvpPlayerId);

      const ai = getAiClient();
      const prompt = `
Anda adalah Creative Director desain grafis olahraga futsal modern untuk ${db.state.settings.name}.
Buat konsep desain & copywriting flyer/banner media sosial profesional (Instagram/WhatsApp Story) dalam Bahasa Indonesia.

Tipe Konten: ${templateType || 'matchday'}
Konteks Turnamen: ${db.state.settings.name} di ${db.state.settings.venue}
${match ? `Laga Pilihan: ${home?.name} vs ${away?.name} (${match.roundLabel}, ${match.date} pukul ${match.time})` : ''}
${mvp ? `Pemain Sorotan MVP: ${mvp.fullName} (OVR ${mvp.fut.ovr})` : ''}
Catatan Tambahan Admin: ${customNotes || 'Tampilkan aura kompetitif pelajar Ciamis yang berkelas dan modern.'}

Kembalikan JSON dengan headline singkat yang kuat (maks 6 kata), subheadline, kicker, callToAction, captionSosmed lengkap dengan hashtag relevan, serta palet warna hex kontras tinggi (bgPrimary, bgSecondary, accentColor).
`;

      const response = await generateGeminiWithResilience(ai, {
        fastLive: false,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              kicker: { type: Type.STRING },
              headline: { type: Type.STRING },
              subheadline: { type: Type.STRING },
              highlightBadge: { type: Type.STRING },
              callToAction: { type: Type.STRING },
              captionSosmed: { type: Type.STRING },
              palette: {
                type: Type.OBJECT,
                properties: {
                  bgPrimary: { type: Type.STRING },
                  bgSecondary: { type: Type.STRING },
                  accentColor: { type: Type.STRING },
                },
              },
            },
          },
        },
      });

      const flyerSpec = JSON.parse((response.text ?? '{}').trim());
      res.json({ flyerSpec });
    } catch (err) {
      if (err instanceof GeminiRouteError) {
        res.status(err.httpStatus).json({ error: err.message });
        return;
      }
      const info = parseGeminiErrorInfo(err);
      res.status(info.httpStatus).json({ error: info.message });
    }
  });

  // Guarantee JSON responses for unmatched /api routes and Express middleware errors
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan pada server.';
      res.status(400).json({ error: msg });
      return;
    }
    next(err);
  });

  // Vite dev middleware or static dist serving
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FutsalPro CFL server listening on http://0.0.0.0:${PORT}`);
    void hydrateFromPublicFirestoreOnBoot();
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});

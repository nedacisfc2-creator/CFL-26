import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  GalleryItem,
  Match,
  Player,
  PublicTournamentState,
  Team,
  TeamNotification,
  Ticket,
  TournamentSettings,
  VideoAnalysisRecord,
} from '../src/types.ts';

interface FirebaseClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

const DEFAULT_FIRESTORE_DATABASE_ID =
  'ai-studio-futsalproyouthan-b9a4db78-4b16-4453-b203-07b64d5448f3';

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function loadFirebaseConfig(): FirebaseClientConfig | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseClientConfig;
    if (!parsed.projectId || !parsed.apiKey) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function hashAccessCodeLookupId(rawCode: string): string {
  return crypto
    .createHash('sha256')
    .update(`CFL2026_ACCESS_V1:${rawCode.trim()}`)
    .digest('hex');
}

function decodeFirestoreValue(val: FirestoreRestValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue ?? '';
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values ?? [];
    return arr.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDoc(doc: FirestoreRestDocument | undefined): Record<string, unknown> | null {
  if (!doc || !doc.fields) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function runPublicCollectionQuery(
  cfg: FirebaseClientConfig,
  collectionId: string,
  limitCount: number
): Promise<Record<string, unknown>[]> {
  const dbId = cfg.firestoreDatabaseId || DEFAULT_FIRESTORE_DATABASE_ID;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'isPublic' },
            op: 'EQUAL',
            value: { booleanValue: true },
          },
        },
        limit: limitCount,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Firestore REST runQuery failed (${res.status}) for ${collectionId}`);
  }

  const rows = (await res.json()) as { document?: FirestoreRestDocument }[];
  const docs: Record<string, unknown>[] = [];
  for (const row of rows) {
    const decoded = decodeFirestoreDoc(row.document);
    if (decoded) docs.push(decoded);
  }
  return docs;
}

function stripCloudMeta<T extends object>(docData: Record<string, unknown>): T {
  const { isPublic: _p, updatedAt: _u, ...rest } = docData;
  return rest as unknown as T;
}

function stripSettingsMeta(docData: Record<string, unknown>): TournamentSettings {
  const { isPublic: _p, updatedAt: _u, id: _id, ...rest } = docData;
  return rest as unknown as TournamentSettings;
}

interface TicketPackageSummary {
  id: string;
  matchId: string;
  matchLabel: string;
  matchDate?: string;
  category: string;
  price: number;
  availableCount: number;
  totalCount: number;
}

function expandPackagesToTickets(pkgs: TicketPackageSummary[]): Ticket[] {
  const out: Ticket[] = [];
  for (const pkg of pkgs) {
    const total = Math.min(500, Math.max(0, Number(pkg.totalCount) || 0));
    const avail = Math.min(total, Math.max(0, Number(pkg.availableCount) || 0));
    for (let i = 0; i < total; i++) {
      out.push({
        id: `${pkg.id}_${i}`,
        code: 'CFL26-••••',
        matchId: pkg.matchId,
        matchLabel: pkg.matchLabel,
        matchDate: pkg.matchDate ?? '',
        category: pkg.category,
        price: Number(pkg.price) || 0,
        status: i < avail ? 'available' : 'sold',
      });
    }
  }
  return out;
}

export async function fetchPublicTournamentStateFromFirestoreRest(): Promise<PublicTournamentState | null> {
  const cfg = loadFirebaseConfig();
  if (!cfg) return null;

  try {
    const settingsDocs = await runPublicCollectionQuery(cfg, 'tournament_settings', 1);
    if (settingsDocs.length === 0) return null;

    const rawSettings = settingsDocs[0];
    const updatedAt =
      typeof rawSettings.updatedAt === 'string' && rawSettings.updatedAt
        ? rawSettings.updatedAt
        : new Date().toISOString();
    const settings = stripSettingsMeta(rawSettings);

    const [teamDocs, playerDocs, matchDocs, galleryDocs, notifDocs, pkgDocs, videoDocs] = await Promise.all([
      runPublicCollectionQuery(cfg, 'teams', 100),
      runPublicCollectionQuery(cfg, 'players', 500),
      runPublicCollectionQuery(cfg, 'matches', 300),
      runPublicCollectionQuery(cfg, 'gallery', 200),
      runPublicCollectionQuery(cfg, 'notifications', 50),
      runPublicCollectionQuery(cfg, 'ticket_packages', 200),
      runPublicCollectionQuery(cfg, 'video_analyses', 100).catch(() => []),
    ]);

    const teams = teamDocs.map((d) => stripCloudMeta<Team>(d));
    const players = playerDocs.map((d) => stripCloudMeta<Player>(d));
    const matches = matchDocs.map((d) => stripCloudMeta<Match>(d));
    const gallery = galleryDocs.map((d) => stripCloudMeta<GalleryItem>(d));
    const notifications = notifDocs
      .map((d) => stripCloudMeta<TeamNotification>(d))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const tickets = expandPackagesToTickets(
      pkgDocs.map((d) => stripCloudMeta<TicketPackageSummary>(d))
    );
    const videoAnalyses = videoDocs
      .map((d) => d as unknown as VideoAnalysisRecord)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    return {
      updatedAt,
      settings,
      teams,
      players,
      matches,
      gallery,
      notifications,
      tickets,
      videoAnalyses,
    };
  } catch {
    return null;
  }
}

export interface AccessCodeLookupResult {
  found: boolean;
  networkError?: boolean;
  record?: {
    id: string;
    role: 'team' | 'ticketing' | 'stats';
    teamId?: string;
    label: string;
    active: boolean;
    updatedAt: string;
  };
}

export async function lookupAccessCodeInFirestoreRest(
  rawCode: string
): Promise<AccessCodeLookupResult> {
  const cfg = loadFirebaseConfig();
  if (!cfg) return { found: false };

  const codeHash = hashAccessCodeLookupId(rawCode);
  const dbId = cfg.firestoreDatabaseId || DEFAULT_FIRESTORE_DATABASE_ID;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(
    dbId
  )}/documents/access_code_index/${codeHash}?key=${encodeURIComponent(cfg.apiKey)}`;

  try {
    const res = await fetch(url, { method: 'GET' });
    if (res.status === 404) {
      return { found: false };
    }
    if (!res.ok) {
      return { found: false, networkError: true };
    }
    const doc = (await res.json()) as FirestoreRestDocument;
    const decoded = decodeFirestoreDoc(doc);
    if (!decoded) return { found: false };

    const role = decoded.role;
    if (role !== 'team' && role !== 'ticketing' && role !== 'stats') {
      return { found: false };
    }

    return {
      found: true,
      record: {
        id: String(decoded.id || ''),
        role,
        teamId: typeof decoded.teamId === 'string' && decoded.teamId ? decoded.teamId : undefined,
        label: String(decoded.label || 'Akun CFL'),
        active: Boolean(decoded.active),
        updatedAt: String(decoded.updatedAt || ''),
      },
    };
  } catch {
    return { found: false, networkError: true };
  }
}

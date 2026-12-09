import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type {
  AdminAccountView,
  GalleryItem,
  Match,
  Player,
  PublicTournamentState,
  Team,
  TeamNotification,
  Ticket,
  TournamentSettings,
  VideoAnalysisRecord,
} from '../types';

export interface TicketPackageSummary {
  id: string;
  matchId: string;
  matchLabel: string;
  matchDate?: string;
  category: string;
  price: number;
  availableCount: number;
  totalCount: number;
  isPublic: boolean;
  updatedAt: string;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function safeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `doc_${Date.now()}`;
}

function buildTicketPackages(tickets: Ticket[], updatedAt: string): TicketPackageSummary[] {
  const map = new Map<string, TicketPackageSummary>();
  for (const t of tickets) {
    const key = `${t.matchId}::${t.category}::${t.price}`;
    let pkg = map.get(key);
    if (!pkg) {
      const catSlug = t.category.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 32) || 'cat';
      const id = safeFirestoreId(`pkg_${t.matchId}_${catSlug}_${Math.round(t.price)}`);
      pkg = {
        id,
        matchId: clampString(t.matchId, 128, 'ALL_MATCHES'),
        matchLabel: clampString(t.matchLabel, 160, 'Pertandingan'),
        matchDate: clampString(t.matchDate ?? '', 32),
        category: clampString(t.category, 80, 'Reguler'),
        price: Math.max(0, Number(t.price) || 0),
        availableCount: 0,
        totalCount: 0,
        isPublic: true,
        updatedAt,
      };
      map.set(key, pkg);
    }
    pkg.totalCount += 1;
    if (t.status === 'available') {
      pkg.availableCount += 1;
    }
  }
  return Array.from(map.values());
}

function expandTicketPackagesToPublicTickets(packages: TicketPackageSummary[]): Ticket[] {
  const list: Ticket[] = [];
  for (const pkg of packages) {
    const total = Math.min(500, Math.max(0, pkg.totalCount));
    const avail = Math.min(total, Math.max(0, pkg.availableCount));
    for (let i = 0; i < total; i++) {
      list.push({
        id: `${pkg.id}_${i}`,
        code: 'CFL26-••••',
        matchId: pkg.matchId,
        matchLabel: pkg.matchLabel,
        matchDate: pkg.matchDate ?? '',
        category: pkg.category,
        price: pkg.price,
        status: i < avail ? 'available' : 'sold',
      });
    }
  }
  return list;
}

function toSettingsDoc(settings: TournamentSettings, updatedAt: string) {
  const safeSettings = stripUndefined(settings);
  if (safeSettings.ticketDesign) {
    if (
      typeof safeSettings.ticketDesign.customBgDataUrl === 'string' &&
      safeSettings.ticketDesign.customBgDataUrl.length > 420_000
    ) {
      safeSettings.ticketDesign.customBgDataUrl = '';
    }
    if (
      safeSettings.ticketDesign.standardDesign?.customBgDataUrl &&
      safeSettings.ticketDesign.standardDesign.customBgDataUrl.length > 420_000
    ) {
      safeSettings.ticketDesign.standardDesign.customBgDataUrl = '';
    }
    if (
      safeSettings.ticketDesign.wristbandDesign?.customBgDataUrl &&
      safeSettings.ticketDesign.wristbandDesign.customBgDataUrl.length > 420_000
    ) {
      safeSettings.ticketDesign.wristbandDesign.customBgDataUrl = '';
    }
  }
  return stripUndefined({
    ...safeSettings,
    id: 'main',
    name: clampString(safeSettings.name, 160, 'Ciamis Futsal League'),
    subtitle: clampString(safeSettings.subtitle, 240),
    season: clampString(safeSettings.season, 64),
    venue: clampString(safeSettings.venue, 160),
    isPublic: true,
    updatedAt: clampString(updatedAt, 64, new Date().toISOString()),
  });
}

function toTeamDoc(team: Team, updatedAt: string) {
  const { contactPhone: _omitPhone, ...rest } = team;
  const safeName = clampString(team.name, 120).trim();
  const safeShort = clampString(team.shortName, 20).trim();
  const safeGroup = clampString(team.group, 16).trim();
  return stripUndefined({
    ...rest,
    id: safeFirestoreId(team.id),
    name: safeName.length >= 2 ? safeName : 'Tim Futsal',
    shortName: safeShort.length >= 1 ? safeShort : 'TIM',
    group: safeGroup.length >= 1 ? safeGroup : 'A',
    coachName: clampString(team.coachName, 120),
    managerName: team.managerName !== undefined ? clampString(team.managerName, 120) : undefined,
    schoolAddress: clampString(team.schoolAddress, 240),
    logoUrl:
      team.logoUrl && team.logoUrl.length <= 450_000 ? team.logoUrl : '',
    motto: team.motto !== undefined ? clampString(team.motto, 200) : undefined,
    teamBio: team.teamBio !== undefined ? clampString(team.teamBio, 1000) : undefined,
    tacticalNotes: clampString(team.tacticalNotes, 1000),
    performanceHistory: Array.isArray(team.performanceHistory)
      ? team.performanceHistory.slice(-50)
      : [],
    isPublic: true,
    updatedAt,
  });
}

function toPlayerDoc(player: Player, updatedAt: string) {
  const safeFullName = clampString(player.fullName, 120).trim();
  return stripUndefined({
    ...player,
    id: safeFirestoreId(player.id),
    teamId: safeFirestoreId(player.teamId),
    fullName: safeFullName.length >= 2 ? safeFullName : 'Pemain',
    birthDate: clampString(player.birthDate, 32),
    nisn: clampString(player.nisn, 32),
    classGrade: clampString(player.classGrade, 32),
    photoUrl: player.photoUrl && player.photoUrl.length <= 450_000 ? player.photoUrl : '',
    isPublic: true,
    updatedAt,
  });
}

function toMatchDoc(match: Match, updatedAt: string) {
  return stripUndefined({
    ...match,
    id: safeFirestoreId(match.id),
    roundLabel: clampString(match.roundLabel, 120, 'Laga'),
    date: clampString(match.date, 32, '2026-12-10'),
    time: clampString(match.time, 16, '08:00'),
    venue: clampString(match.venue, 160),
    homeTeamId: safeFirestoreId(match.homeTeamId),
    awayTeamId: safeFirestoreId(match.awayTeamId),
    events: Array.isArray(match.events) ? match.events.slice(-200) : [],
    isPublic: true,
    updatedAt,
  });
}

function toGalleryDoc(item: GalleryItem, updatedAt: string) {
  return stripUndefined({
    id: safeFirestoreId(item.id),
    title: clampString(item.title, 160, 'Dokumentasi'),
    dayLabel: clampString(item.dayLabel ?? '', 80, 'Matchday'),
    matchId: item.matchId ? safeFirestoreId(item.matchId) : undefined,
    imageUrl: clampString(item.imageUrl, 450_000),
    caption: clampString(item.caption ?? '', 500),
    photographer: clampString(item.photographer ?? 'Panitia CFL', 120),
    createdAt: clampString(item.createdAt, 64, updatedAt),
    isPublic: true,
    updatedAt,
  });
}

function toNotificationDoc(n: TeamNotification) {
  return stripUndefined({
    id: safeFirestoreId(n.id),
    teamId: clampString(n.teamId || 'ALL', 128, 'ALL'),
    title: clampString(n.title, 160, 'Pengumuman'),
    message: clampString(n.message, 600, '-'),
    type: n.type || 'admin',
    createdAt: clampString(n.createdAt, 64, new Date().toISOString()),
    isPublic: true,
  });
}

function toTicketDoc(t: Ticket, updatedAt: string) {
  return stripUndefined({
    ...t,
    id: safeFirestoreId(t.id),
    code: clampString(t.code, 40, 'CFL26-0000'),
    matchId: clampString(t.matchId, 128, 'ALL_MATCHES'),
    matchLabel: clampString(t.matchLabel, 160, 'Tiket'),
    matchDate: clampString(t.matchDate ?? '', 32),
    category: clampString(t.category, 80, 'Reguler'),
    buyerName: t.buyerName ? clampString(t.buyerName, 120) : undefined,
    buyerPhone: t.buyerPhone ? clampString(t.buyerPhone, 40) : undefined,
    updatedAt,
  });
}

function toVideoAnalysisDoc(v: VideoAnalysisRecord, updatedAt: string) {
  const isShared = Boolean(v.isShared);
  return stripUndefined({
    id: safeFirestoreId(v.id),
    matchId: safeFirestoreId(v.matchId || 'custom'),
    customMatchLabel: v.customMatchLabel ? clampString(v.customMatchLabel, 160) : undefined,
    focusTeamId: v.focusTeamId ? safeFirestoreId(v.focusTeamId) : undefined,
    focusTeamName: v.focusTeamName ? clampString(v.focusTeamName, 120) : undefined,
    title: clampString(v.title, 160, 'Analisis Video AI'),
    sourceMode: v.sourceMode || 'live_camera',
    recordedDurationSec:
      v.recordedDurationSec !== undefined ? Math.max(0, Math.round(v.recordedDurationSec)) : undefined,
    createdAt: clampString(v.createdAt, 64, updatedAt),
    createdByRole: v.createdByRole || 'admin',
    createdByLabel: clampString(v.createdByLabel, 120, 'Admin CFL'),
    summary: clampString(v.summary, 1500, 'Analisis video laga futsal.'),
    tacticalFindings: Array.isArray(v.tacticalFindings)
      ? v.tacticalFindings.slice(0, 20).map((item) => clampString(item, 300))
      : [],
    recommendedFocus: v.recommendedFocus ? clampString(v.recommendedFocus, 200) : undefined,
    sourceLabel: v.sourceLabel ? clampString(v.sourceLabel, 160) : undefined,
    keyEventsDetected: Array.isArray(v.keyEventsDetected)
      ? v.keyEventsDetected.slice(0, 30).map((ev) => ({
          timestamp: clampString(ev?.timestamp, 32, '00:00'),
          eventType: clampString(ev?.eventType, 80, 'Event'),
          detail: clampString(ev?.detail, 320, ''),
        }))
      : undefined,
    trainingProgram:
      v.trainingProgram && typeof v.trainingProgram === 'object'
        ? {
            sessionTitle: clampString(v.trainingProgram.sessionTitle, 160, 'Program Latihan'),
            totalDurationMinutes: Math.max(
              0,
              Math.round(Number(v.trainingProgram.totalDurationMinutes) || 0)
            ),
            intensityLevel:
              v.trainingProgram.intensityLevel === 'Ringan' ||
              v.trainingProgram.intensityLevel === 'Tinggi'
                ? v.trainingProgram.intensityLevel
                : 'Sedang',
            nextMatchTarget: clampString(v.trainingProgram.nextMatchTarget, 320, ''),
            drills: Array.isArray(v.trainingProgram.drills)
              ? v.trainingProgram.drills.slice(0, 12).map((d) => ({
                  title: clampString(d?.title, 120, 'Latihan'),
                  durationMinutes: Math.max(0, Math.round(Number(d?.durationMinutes) || 0)),
                  focusArea: clampString(d?.focusArea, 100, ''),
                  description: clampString(d?.description, 320, ''),
                  targetMetric: clampString(d?.targetMetric, 160, ''),
                }))
              : [],
          }
        : undefined,
    playerAttributeSuggestions: Array.isArray(v.playerAttributeSuggestions)
      ? v.playerAttributeSuggestions.slice(0, 30).map((s) => ({
          playerId: s?.playerId ? safeFirestoreId(s.playerId) : undefined,
          playerName: clampString(s?.playerName, 120, 'Pemain'),
          suggestedOvrDelta: Math.max(-10, Math.min(10, Math.round(Number(s?.suggestedOvrDelta) || 0))),
          highlightNote: clampString(s?.highlightNote, 260, ''),
        }))
      : undefined,
    liveCaptions: Array.isArray(v.liveCaptions) ? v.liveCaptions.slice(0, 60) : [],
    driveFileId: v.driveFileId ? clampString(v.driveFileId, 160) : undefined,
    driveFileName: v.driveFileName ? clampString(v.driveFileName, 200) : undefined,
    driveMimeType: v.driveMimeType ? clampString(v.driveMimeType, 80) : undefined,
    driveSizeBytes: v.driveSizeBytes !== undefined ? Math.max(0, Math.round(v.driveSizeBytes)) : undefined,
    driveWebViewLink: v.driveWebViewLink ? clampString(v.driveWebViewLink, 500) : undefined,
    driveWebContentLink: v.driveWebContentLink ? clampString(v.driveWebContentLink, 500) : undefined,
    driveAccountType: v.driveAccountType,
    driveAccountName: v.driveAccountName
      ? clampString(v.driveAccountName.replace(/@/g, ' '), 100)
      : undefined,
    isShared,
    isPublic: isShared,
    updatedAt: clampString(v.updatedAt ?? updatedAt, 64, updatedAt),
  });
}

function stripCloudMeta<T extends object>(docData: T): T {
  const { isPublic: _p, updatedAt: _u, ...rest } = docData as Record<string, unknown>;
  return rest as T;
}

function stripSettingsMeta(docData: Record<string, unknown>): TournamentSettings {
  const { isPublic: _p, updatedAt: _u, id: _id, ...rest } = docData;
  return rest as unknown as TournamentSettings;
}

export async function loadTournamentStateFromFirestore(
  includePrivateTickets: boolean
): Promise<PublicTournamentState | null> {
  try {
    const settingsQuerySnap = await getDocs(
      query(collection(db, 'tournament_settings'), where('isPublic', '==', true), limit(1))
    );
    if (settingsQuerySnap.empty) {
      return null;
    }

    const settingsDocData = settingsQuerySnap.docs[0].data();
    const updatedAt =
      typeof settingsDocData.updatedAt === 'string' && settingsDocData.updatedAt
        ? settingsDocData.updatedAt
        : new Date().toISOString();
    const settings = stripSettingsMeta(settingsDocData);

    const [teamsSnap, playersSnap, matchesSnap, gallerySnap, notifSnap, pkgSnap, videoSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'teams'), where('isPublic', '==', true), limit(100))),
        getDocs(query(collection(db, 'players'), where('isPublic', '==', true), limit(500))),
        getDocs(query(collection(db, 'matches'), where('isPublic', '==', true), limit(300))),
        getDocs(query(collection(db, 'gallery'), where('isPublic', '==', true), limit(200))),
        getDocs(query(collection(db, 'notifications'), where('isPublic', '==', true), limit(50))),
        getDocs(query(collection(db, 'ticket_packages'), where('isPublic', '==', true), limit(200))),
        getDocs(
          includePrivateTickets && auth.currentUser?.emailVerified
            ? query(collection(db, 'video_analyses'), limit(200))
            : query(collection(db, 'video_analyses'), where('isPublic', '==', true), limit(100))
        ).catch(() => null),
      ]);

    const teams = teamsSnap.docs.map((d) => stripCloudMeta(d.data()) as unknown as Team);
    const players = playersSnap.docs.map((d) => stripCloudMeta(d.data()) as unknown as Player);
    const matches = matchesSnap.docs.map((d) => stripCloudMeta(d.data()) as unknown as Match);
    const gallery = gallerySnap.docs.map((d) => stripCloudMeta(d.data()) as unknown as GalleryItem);
    const notifications = notifSnap.docs
      .map((d) => stripCloudMeta(d.data()) as unknown as TeamNotification)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const videoAnalyses = (videoSnap?.docs ?? [])
      .map((d) => d.data() as unknown as VideoAnalysisRecord)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    let tickets: Ticket[] = [];
    if (includePrivateTickets && auth.currentUser?.emailVerified) {
      try {
        const ticketsSnap = await getDocs(query(collection(db, 'tickets'), limit(2000)));
        tickets = ticketsSnap.docs
          .map((d) => stripCloudMeta(d.data()) as unknown as Ticket)
          .sort((a, b) => a.code.localeCompare(b.code));
      } catch {
        const pkgs = pkgSnap.docs.map((d) => d.data() as TicketPackageSummary);
        tickets = expandTicketPackagesToPublicTickets(pkgs);
      }
    } else {
      const pkgs = pkgSnap.docs.map((d) => d.data() as TicketPackageSummary);
      tickets = expandTicketPackagesToPublicTickets(pkgs);
    }

    return {
      settings,
      teams,
      players,
      matches,
      gallery,
      notifications,
      tickets,
      videoAnalyses,
      updatedAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tournament_settings');
  }
}

export function subscribeTournamentFirestore(
  includePrivateTickets: boolean,
  onState: (next: PublicTournamentState) => void
): Unsubscribe {
  const current: Partial<PublicTournamentState> & {
    packages?: TicketPackageSummary[];
    privateTickets?: Ticket[];
    hasSettings?: boolean;
  } = {};

    const emitIfReady = () => {
    if (!current.hasSettings || !current.settings) return;
    onState({
      settings: current.settings,
      teams: current.teams ?? [],
      players: current.players ?? [],
      matches: current.matches ?? [],
      gallery: current.gallery ?? [],
      notifications: current.notifications ?? [],
      videoAnalyses: current.videoAnalyses ?? [],
      tickets:
        includePrivateTickets && current.privateTickets
          ? current.privateTickets
          : expandTicketPackagesToPublicTickets(current.packages ?? []),
      updatedAt: current.updatedAt || new Date().toISOString(),
    });
  };

  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      query(collection(db, 'tournament_settings'), where('isPublic', '==', true), limit(1)),
      (snap) => {
        if (snap.empty) {
          current.hasSettings = false;
          return;
        }
        const raw = snap.docs[0].data();
        current.hasSettings = true;
        current.updatedAt =
          typeof raw.updatedAt === 'string' && raw.updatedAt
            ? raw.updatedAt
            : new Date().toISOString();
        current.settings = stripSettingsMeta(raw);
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'tournament_settings')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'teams'), where('isPublic', '==', true), limit(100)),
      (snap) => {
        current.teams = snap.docs.map((d) => stripCloudMeta(d.data()) as unknown as Team);
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'teams')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'players'), where('isPublic', '==', true), limit(500)),
      (snap) => {
        current.players = snap.docs.map((d) => stripCloudMeta(d.data()) as unknown as Player);
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'players')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'matches'), where('isPublic', '==', true), limit(300)),
      (snap) => {
        current.matches = snap.docs.map((d) => stripCloudMeta(d.data()) as unknown as Match);
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'matches')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'gallery'), where('isPublic', '==', true), limit(200)),
      (snap) => {
        current.gallery = snap.docs.map((d) => stripCloudMeta(d.data()) as unknown as GalleryItem);
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'gallery')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'notifications'), where('isPublic', '==', true), limit(50)),
      (snap) => {
        current.notifications = snap.docs
          .map((d) => stripCloudMeta(d.data()) as unknown as TeamNotification)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'ticket_packages'), where('isPublic', '==', true), limit(200)),
      (snap) => {
        current.packages = snap.docs.map((d) => d.data() as TicketPackageSummary);
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'ticket_packages')
    )
  );

  unsubs.push(
    onSnapshot(
      includePrivateTickets
        ? query(collection(db, 'video_analyses'), limit(200))
        : query(collection(db, 'video_analyses'), where('isPublic', '==', true), limit(100)),
      (snap) => {
        current.videoAnalyses = snap.docs
          .map((d) => d.data() as unknown as VideoAnalysisRecord)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'video_analyses')
    )
  );

  if (includePrivateTickets) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'tickets'), limit(2000)),
        (snap) => {
          current.privateTickets = snap.docs
            .map((d) => stripCloudMeta(d.data()) as unknown as Ticket)
            .sort((a, b) => a.code.localeCompare(b.code));
          emitIfReady();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'tickets')
      )
    );
  }

  return () => {
    for (const u of unsubs) u();
  };
}

// Track last synced JSON fingerprints per doc key so incremental edits only write changed docs
const syncedFingerprints = new Map<string, string>();

export async function syncStateToFirestore(
  nextState: PublicTournamentState,
  options?: { forceAll?: boolean }
): Promise<number> {
  if (
    !auth.currentUser ||
    !auth.currentUser.emailVerified ||
    auth.currentUser.email?.toLowerCase().trim() !== ADMIN_BOOTSTRAP_EMAIL
  ) {
    return 0;
  }

  const forceAll = Boolean(options?.forceAll);
  const nowIso = nextState.updatedAt || new Date().toISOString();

  type BatchOp =
    | { kind: 'set'; col: string; id: string; data: Record<string, unknown> }
    | { kind: 'delete'; col: string; id: string };

  const desiredKeys = new Set<string>();
  const ops: BatchOp[] = [];

  const enqueueSet = (col: string, id: string, data: Record<string, unknown>) => {
    const mapKey = `${col}/${id}`;
    desiredKeys.add(mapKey);
    const json = JSON.stringify(data);
    if (forceAll || syncedFingerprints.get(mapKey) !== json) {
      ops.push({ kind: 'set', col, id, data });
    }
  };

  enqueueSet('tournament_settings', 'main', toSettingsDoc(nextState.settings, nowIso));

  for (const team of nextState.teams) {
    const payload = toTeamDoc(team, nowIso);
    enqueueSet('teams', payload.id, payload);
  }
  for (const player of nextState.players) {
    const payload = toPlayerDoc(player, nowIso);
    enqueueSet('players', payload.id, payload);
  }
  for (const match of nextState.matches) {
    const payload = toMatchDoc(match, nowIso);
    enqueueSet('matches', payload.id, payload);
  }
  for (const item of nextState.gallery) {
    const payload = toGalleryDoc(item, nowIso);
    enqueueSet('gallery', payload.id, payload);
  }
  for (const n of nextState.notifications) {
    const payload = toNotificationDoc(n);
    enqueueSet('notifications', payload.id, payload);
  }
  for (const v of nextState.videoAnalyses ?? []) {
    const payload = toVideoAnalysisDoc(v, nowIso);
    enqueueSet('video_analyses', payload.id, payload);
  }

  const unmaskedTickets = nextState.tickets.filter((t) => t.code && !t.code.includes('•'));
  const hasOnlyMaskedTickets = nextState.tickets.length > 0 && unmaskedTickets.length === 0;

  if (!hasOnlyMaskedTickets) {
    const pkgs = buildTicketPackages(nextState.tickets, nowIso);
    for (const pkg of pkgs) {
      enqueueSet('ticket_packages', pkg.id, pkg as unknown as Record<string, unknown>);
    }
    for (const t of unmaskedTickets) {
      const payload = toTicketDoc(t, nowIso);
      enqueueSet('tickets', payload.id, payload);
    }
  }

  // Detect deleted documents from previously tracked keys
  for (const existingKey of Array.from(syncedFingerprints.keys())) {
    if (
      hasOnlyMaskedTickets &&
      (existingKey.startsWith('tickets/') || existingKey.startsWith('ticket_packages/'))
    ) {
      continue;
    }
    if (!desiredKeys.has(existingKey)) {
      const [col, id] = existingKey.split('/');
      if (col && id) {
        ops.push({ kind: 'delete', col, id });
      }
    }
  }

  if (ops.length === 0) return 0;

  // Commit in chunks of 350 writes (below Firestore 500-op batch limit)
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.col, op.id);
      if (op.kind === 'set') {
        batch.set(ref, op.data);
      } else {
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      const sampleOp = chunk[0];
      handleFirestoreError(
        err,
        sampleOp?.kind === 'delete' ? OperationType.DELETE : OperationType.WRITE,
        sampleOp ? `${sampleOp.col}/${sampleOp.id}` : 'batch'
      );
    }
  }

  // Update fingerprint cache after successful commit
  for (const op of ops) {
    const mapKey = `${op.col}/${op.id}`;
    if (op.kind === 'set') {
      syncedFingerprints.set(mapKey, JSON.stringify(op.data));
    } else {
      syncedFingerprints.delete(mapKey);
    }
  }

  return ops.length;
}

export function seedFingerprintCache(state: PublicTournamentState): void {
  const nowIso = state.updatedAt || new Date().toISOString();
  syncedFingerprints.clear();
  syncedFingerprints.set(
    'tournament_settings/main',
    JSON.stringify(toSettingsDoc(state.settings, nowIso))
  );
  for (const team of state.teams) {
    const d = toTeamDoc(team, nowIso);
    syncedFingerprints.set(`teams/${d.id}`, JSON.stringify(d));
  }
  for (const player of state.players) {
    const d = toPlayerDoc(player, nowIso);
    syncedFingerprints.set(`players/${d.id}`, JSON.stringify(d));
  }
  for (const match of state.matches) {
    const d = toMatchDoc(match, nowIso);
    syncedFingerprints.set(`matches/${d.id}`, JSON.stringify(d));
  }
  for (const item of state.gallery) {
    const d = toGalleryDoc(item, nowIso);
    syncedFingerprints.set(`gallery/${d.id}`, JSON.stringify(d));
  }
  for (const n of state.notifications) {
    const d = toNotificationDoc(n);
    syncedFingerprints.set(`notifications/${d.id}`, JSON.stringify(d));
  }
  for (const v of state.videoAnalyses ?? []) {
    const d = toVideoAnalysisDoc(v, nowIso);
    syncedFingerprints.set(`video_analyses/${d.id}`, JSON.stringify(d));
  }
  for (const pkg of buildTicketPackages(state.tickets, nowIso)) {
    syncedFingerprints.set(`ticket_packages/${pkg.id}`, JSON.stringify(pkg));
  }
  for (const t of state.tickets) {
    if (t.code && !t.code.includes('•')) {
      const d = toTicketDoc(t, nowIso);
      syncedFingerprints.set(`tickets/${d.id}`, JSON.stringify(d));
    }
  }
}

export async function computeCodeLookupId(rawCode: string): Promise<string> {
  const normalized = `CFL2026_ACCESS_V1:${rawCode.trim()}`;
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function loadAdminAccessAccountsFromFirestore(): Promise<AdminAccountView[]> {
  if (
    !auth.currentUser ||
    !auth.currentUser.emailVerified ||
    auth.currentUser.email?.toLowerCase().trim() !== ADMIN_BOOTSTRAP_EMAIL
  ) {
    return [];
  }
  try {
    const snap = await getDocs(query(collection(db, 'admin_access_accounts'), limit(200)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        role: (data.role as AdminAccountView['role']) || 'team',
        label: String(data.label || 'Akun CFL'),
        teamId: typeof data.teamId === 'string' && data.teamId ? data.teamId : undefined,
        displayCode: String(data.displayCode || ''),
        updatedAt: String(data.updatedAt || new Date().toISOString()),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admin_access_accounts');
  }
}

export async function syncAccessAccountsToFirestore(
  accounts: AdminAccountView[]
): Promise<number> {
  if (
    !auth.currentUser ||
    !auth.currentUser.emailVerified ||
    auth.currentUser.email?.toLowerCase().trim() !== ADMIN_BOOTSTRAP_EMAIL
  ) {
    return 0;
  }

  let existingCloudDocs: {
    id: string;
    codeLookupId: string;
    role: AdminAccountView['role'];
    label: string;
    teamId?: string;
  }[] = [];

  try {
    const existingSnap = await getDocs(query(collection(db, 'admin_access_accounts'), limit(200)));
    existingCloudDocs = existingSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        codeLookupId: String(data.codeLookupId || ''),
        role: (data.role as AdminAccountView['role']) || 'team',
        label: String(data.label || 'Akun CFL'),
        teamId: typeof data.teamId === 'string' && data.teamId ? data.teamId : undefined,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admin_access_accounts');
  }

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const desiredIds = new Set<string>();
  const desiredHashes = new Set<string>();
  let opsCount = 0;

  for (const acc of accounts) {
    const cleanCode = acc.displayCode.trim();
    if (cleanCode.length < 4) continue;
    const accId = safeFirestoreId(acc.id);
    const codeLookupId = await computeCodeLookupId(cleanCode);
    const updatedAt = clampString(acc.updatedAt, 64, nowIso);
    const cleanLabel = clampString(acc.label, 120, 'Akun CFL');
    const cleanTeamId = acc.teamId ? safeFirestoreId(acc.teamId) : undefined;

    desiredIds.add(accId);
    desiredHashes.add(codeLookupId);

    batch.set(
      doc(db, 'admin_access_accounts', accId),
      stripUndefined({
        id: accId,
        role: acc.role,
        label: cleanLabel,
        teamId: cleanTeamId,
        displayCode: clampString(cleanCode, 40),
        codeLookupId,
        updatedAt,
      })
    );
    batch.set(
      doc(db, 'access_code_index', codeLookupId),
      stripUndefined({
        id: accId,
        role: acc.role,
        label: cleanLabel,
        teamId: cleanTeamId,
        active: true,
        updatedAt,
      })
    );
    opsCount += 2;
  }

  // Soft-revoke removed or replaced codes & delete removed admin_access_accounts docs
  for (const prev of existingCloudDocs) {
    if (!desiredIds.has(prev.id)) {
      batch.delete(doc(db, 'admin_access_accounts', prev.id));
      opsCount += 1;
    }
    if (prev.codeLookupId && !desiredHashes.has(prev.codeLookupId)) {
      batch.set(
        doc(db, 'access_code_index', prev.codeLookupId),
        stripUndefined({
          id: prev.id,
          role: prev.role,
          label: prev.label,
          teamId: prev.teamId,
          active: false,
          updatedAt: nowIso,
        })
      );
      opsCount += 1;
    }
  }

  if (opsCount === 0) return 0;

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'admin_access_accounts');
  }
  return opsCount;
}

export interface ClientAccessCodeLookupResult {
  found: boolean;
  record?: {
    id: string;
    role: 'team' | 'ticketing' | 'stats';
    teamId?: string;
    label: string;
    active: boolean;
    updatedAt: string;
  };
}

export async function lookupAccessCodeInFirestoreClient(
  rawCode: string
): Promise<ClientAccessCodeLookupResult> {
  const clean = rawCode.trim();
  if (!clean) return { found: false };

  const codeHash = await computeCodeLookupId(clean);
  try {
    const snap = await getDoc(doc(db, 'access_code_index', codeHash));
    if (!snap.exists()) {
      return { found: false };
    }
    const data = snap.data();
    const role = data.role;
    if (role !== 'team' && role !== 'ticketing' && role !== 'stats') {
      return { found: false };
    }
    return {
      found: true,
      record: {
        id: String(data.id || ''),
        role,
        teamId: typeof data.teamId === 'string' && data.teamId ? data.teamId : undefined,
        label: String(data.label || 'Akun CFL'),
        active: Boolean(data.active),
        updatedAt: String(data.updatedAt || ''),
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `access_code_index/${codeHash}`);
  }
}


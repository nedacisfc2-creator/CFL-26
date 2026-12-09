export type UserRole = 'public' | 'admin' | 'team' | 'ticketing' | 'stats';

export type TournamentFormat = 'league' | 'group_only' | 'group_knockout' | 'round_robin' | 'knockout' | 'custom';

export type GroupLegMode = 'single' | 'home_away';

export type PlayerPosition = 'GK' | 'Anchor' | 'Flank' | 'Pivot';

export type FitnessStatus = 'Bugar' | 'Pemulihan' | 'Cedera' | 'Akumulasi Kartu';

export type JerseyTemplate = 'solid' | 'stripes' | 'sash' | 'chevron' | 'hoops';

export interface JerseyConfig {
  template: JerseyTemplate;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
}

export interface PlayerStats {
  appearances: number;
  goals: number;
  assists: number;
  shotsOnTarget: number;
  shotsOffTarget: number;
  keyPasses: number;
  tacklesIntercepts: number;
  saves: number;
  fouls: number;
  yellowCards: number;
  redCards: number;
  passAccuracy: number;
}

export interface FutAttributes {
  pac: number; // GK: DIV
  sho: number; // GK: HAN
  pas: number; // GK: KIC
  dri: number; // GK: REF
  def: number; // GK: SPD
  phy: number; // GK: POS
}

export interface Player {
  id: string;
  teamId: string;
  fullName: string;
  birthDate: string;
  nisn: string;
  classGrade: string;
  position: PlayerPosition;
  jerseyNumber: number;
  photoUrl: string;
  fitnessStatus: FitnessStatus;
  stats: PlayerStats;
  fut: {
    ovr: number;
    cardTier: 'gold' | 'emerald' | 'totw' | 'icon';
    attributes: FutAttributes;
  };
}

export interface TeamPerformancePoint {
  matchLabel: string;
  attackEff: number;
  defenseSolid: number;
  passAcc: number;
  transition: number;
  discipline: number;
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  group: string;
  coachName: string;
  managerName?: string;
  contactPhone?: string;
  schoolAddress: string;
  foundedYear: number;
  logoUrl?: string;
  motto?: string;
  teamBio?: string;
  formation: '1-2-1' | '2-2' | '3-1' | 'power_play';
  tacticalNotes: string;
  jerseys: {
    home: JerseyConfig;
    away: JerseyConfig;
  };
  fairPlayPoints: number;
  performanceHistory: TeamPerformancePoint[];
}

export interface MatchTeamStat {
  possession: number;
  shotsOnTarget: number;
  shotsOffTarget: number;
  passes: number;
  passAccuracy: number;
  intercepts: number;
  saves: number;
  fouls: number;
}

export interface MatchEvent {
  id: string;
  minute: number;
  teamId: string;
  playerId: string;
  type: 'goal' | 'assist' | 'yellow_card' | 'red_card' | 'save' | 'foul';
  note?: string;
}

export interface MatchLineup {
  starters: string[];
  subs: string[];
  captainId?: string;
  coachOfficial?: string;
  submittedAt?: string;
}

export interface TrainingDrill {
  title: string;
  durationMinutes: number;
  focusArea: string;
  description: string;
  targetMetric: string;
}

export interface MatchAIAnalysis {
  analyzedAt: string;
  sourceLabel: string;
  summary: string;
  tacticalFindings: string[];
  keyEventsDetected: {
    timestamp: string;
    eventType: string;
    detail: string;
  }[];
  recommendedFocus: string;
  trainingProgram: {
    sessionTitle: string;
    totalDurationMinutes: number;
    intensityLevel: 'Ringan' | 'Sedang' | 'Tinggi';
    drills: TrainingDrill[];
    nextMatchTarget: string;
  };
  playerAttributeSuggestions: {
    playerId?: string;
    playerName: string;
    suggestedOvrDelta: number;
    highlightNote: string;
  }[];
}

export interface LiveObservationCaption {
  id: string;
  elapsedSec: number;
  timestampLabel: string;
  headline: string;
  detailCaption: string;
  tacticalObservation: string;
  detectedEvent: string;
  urgency: 'info' | 'highlight' | 'warning';
}

export interface VideoAnalysisRecord {
  id: string;
  matchId: string;
  customMatchLabel?: string;
  focusTeamId?: string;
  focusTeamName?: string;
  title: string;
  sourceMode: 'live_camera' | 'upload' | 'preset';
  recordedDurationSec?: number;
  createdAt: string;
  createdByRole: UserRole;
  createdByLabel: string;
  summary: string;
  tacticalFindings: string[];
  recommendedFocus: string;
  sourceLabel?: string;
  keyEventsDetected?: MatchAIAnalysis['keyEventsDetected'];
  trainingProgram?: MatchAIAnalysis['trainingProgram'];
  playerAttributeSuggestions?: MatchAIAnalysis['playerAttributeSuggestions'];
  liveCaptions: LiveObservationCaption[];
  driveFileId?: string;
  driveFileName?: string;
  driveMimeType?: string;
  driveSizeBytes?: number;
  driveWebViewLink?: string;
  driveWebContentLink?: string;
  driveAccountType?: 'admin' | 'linked';
  driveAccountName?: string;
  isShared: boolean;
  isPublic?: boolean;
  updatedAt?: string;
}

export interface Match {
  id: string;
  roundLabel: string;
  stage: 'group' | 'quarterfinal' | 'semifinal' | 'final' | 'round_robin' | 'custom';
  group?: string;
  date: string;
  time: string;
  endTime?: string;
  venue: string;
  homeTeamId: string;
  awayTeamId: string;
  status: 'scheduled' | 'live' | 'finished';
  homeScore: number;
  awayScore: number;
  homeJerseyChoice: 'home' | 'away';
  awayJerseyChoice: 'home' | 'away';
  homeLineup: MatchLineup;
  awayLineup: MatchLineup;
  events: MatchEvent[];
  teamStats: {
    home: MatchTeamStat;
    away: MatchTeamStat;
  };
  aiAnalysis?: MatchAIAnalysis;
}

export interface Ticket {
  id: string;
  code: string;
  matchId: string;
  matchLabel: string;
  matchDate: string;
  category: string;
  price: number;
  status: 'available' | 'sold' | 'checked_in';
  buyerName?: string;
  buyerPhone?: string;
  soldAt?: string;
  checkedInAt?: string;
  soldBy?: string;
}

export interface GalleryItem {
  id: string;
  title: string;
  dayLabel: string;
  matchId?: string;
  imageUrl: string;
  caption: string;
  photographer: string;
  createdAt: string;
}

export interface TeamNotification {
  id: string;
  teamId: string; // 'ALL' or specific teamId
  title: string;
  message: string;
  type: 'schedule' | 'result' | 'admin';
  createdAt: string;
}

export interface AppBrandingSettings {
  appName: string;
  appShortTagline: string;
  headerTitle: string;
  headerLogoUrl?: string;
  headerShowLogo: boolean;
  headerAccentColor: string;
  heroImageUrl?: string;
  footerTitle: string;
  footerDescription: string;
  footerCopyright: string;
  footerLogoUrl?: string;
  footerShowLogo: boolean;
  organizerName: string;
  footerContactPhone?: string;
  footerContactEmail?: string;
  socialInstagram?: string;
}

export type TicketShape = 'standard' | 'wristband';

export type TicketBgTemplate =
  | 'emerald_court'
  | 'slate_night'
  | 'amber_gold'
  | 'crimson_arena'
  | 'royal_indigo'
  | 'futsal_pattern'
  | 'custom';

export interface TicketShapeStyle {
  bgTemplate: TicketBgTemplate;
  customBgDataUrl?: string;
  accentColor: string;
  textColor: string;
}

export interface TournamentSettings {
  name: string;
  subtitle: string;
  season: string;
  venue: string;
  format: TournamentFormat;
  groupLegMode?: GroupLegMode;
  halfDurationMinutes?: number;
  halftimeMinutes?: number;
  matchBreakMinutes?: number;
  scheduleStartDate?: string;
  scheduleStartTime?: string;
  scheduleDailyEndTime?: string;
  leg2StartDate?: string;
  leg2StartTime?: string;
  leg2HalfDurationMinutes?: number;
  pointsWin: number;
  pointsDraw: number;
  pointsLoss: number;
  ticketingEnabled: boolean;
  ticketPriceRegular: number;
  ticketPriceVIP: number;
  ticketDesign: {
    ticketShape?: TicketShape;
    bgTemplate: TicketBgTemplate;
    customBgDataUrl?: string;
    standardDesign?: TicketShapeStyle;
    wristbandDesign?: TicketShapeStyle;
    accentColor: string;
    textColor: string;
    organizerLabel: string;
    showPriceOnTicket?: boolean;
  };
  branding?: AppBrandingSettings;
  awards: {
    mvpPlayerId: string;
    topScorerPlayerId: string;
    bestGkPlayerId: string;
    fairPlayTeamId: string;
    best5: {
      gk: string;
      anchor: string;
      flank1: string;
      flank2: string;
      pivot: string;
    };
  };
}

export interface PublicTournamentState {
  updatedAt: string;
  settings: TournamentSettings;
  teams: Team[];
  players: Player[];
  matches: Match[];
  tickets: Ticket[];
  gallery: GalleryItem[];
  notifications: TeamNotification[];
  videoAnalyses?: VideoAnalysisRecord[];
}

export interface AuthSession {
  role: UserRole;
  label: string;
  teamId?: string;
}

export interface AdminAccountView {
  id: string;
  role: 'team' | 'ticketing' | 'stats';
  label: string;
  teamId?: string;
  displayCode: string;
  updatedAt: string;
}

export interface StandingRow {
  teamId: string;
  teamName: string;
  shortName: string;
  group: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: ('W' | 'D' | 'L')[];
}

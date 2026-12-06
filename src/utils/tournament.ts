import type { Match, Player, PlayerPosition, StandingRow, Team, TournamentSettings } from '../types';

export function computeStandings(
  teams: Team[],
  matches: Match[],
  settings: TournamentSettings,
  groupFilter?: string
): StandingRow[] {
  const map = new Map<string, StandingRow>();

  for (const team of teams) {
    if (groupFilter && groupFilter !== 'ALL' && team.group !== groupFilter) continue;
    map.set(team.id, {
      teamId: team.id,
      teamName: team.name,
      shortName: team.shortName,
      group: team.group,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
      form: [],
    });
  }

  for (const m of matches) {
    if (m.status === 'scheduled') continue;
    // Count group or round_robin matches in standings (exclude knockout matches)
    if ((settings.format === 'group_knockout' || settings.format === 'group_only') && m.stage !== 'group') continue;
    if ((settings.format === 'league' || settings.format === 'round_robin') && m.stage !== 'round_robin' && m.stage !== 'group') {
      continue;
    }

    const home = map.get(m.homeTeamId);
    const away = map.get(m.awayTeamId);
    if (home && away) {
      home.played += 1;
      away.played += 1;
      home.goalsFor += m.homeScore;
      home.goalsAgainst += m.awayScore;
      away.goalsFor += m.awayScore;
      away.goalsAgainst += m.homeScore;

      if (m.homeScore > m.awayScore) {
        home.won += 1;
        home.points += settings.pointsWin;
        home.form.push('W');
        away.lost += 1;
        away.points += settings.pointsLoss;
        away.form.push('L');
      } else if (m.homeScore < m.awayScore) {
        away.won += 1;
        away.points += settings.pointsWin;
        away.form.push('W');
        home.lost += 1;
        home.points += settings.pointsLoss;
        home.form.push('L');
      } else {
        home.drawn += 1;
        home.points += settings.pointsDraw;
        home.form.push('D');
        away.drawn += 1;
        away.points += settings.pointsDraw;
        away.form.push('D');
      }
    }
  }

  const rows = Array.from(map.values()).map((r) => ({
    ...r,
    goalDifference: r.goalsFor - r.goalsAgainst,
    form: r.form.slice(-5),
  }));

  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
    if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
    return a.teamName.localeCompare(b.teamName);
  });

  return rows;
}

export function parseTimeToMinutes(hhmm: string, fallback = 480): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallback;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return h * 60 + min;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeMatchEndTime(
  startTime: string,
  halfDurationMinutes = 20,
  halftimeMinutes = 5
): string {
  const startMins = parseTimeToMinutes(startTime, 480);
  const half = Math.max(5, Math.min(60, Math.round(halfDurationMinutes)));
  const ht = Math.max(0, Math.min(30, Math.round(halftimeMinutes)));
  return formatMinutesToHHMM(startMins + half * 2 + ht);
}

export function addDaysToIsoDate(isoDate: string, daysToAdd: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate || '2026-12-10';
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + daysToAdd * 86_400_000;
  const d = new Date(utc);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function exportPlayersToCsv(team: Team, players: Player[]): void {
  const headers = ['Nama Lengkap', 'Tanggal Lahir', 'NISN', 'Kelas', 'Posisi', 'Nomor Punggung', 'Kebugaran', 'Gol', 'Assist', 'OVR'];
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    headers.join(','),
    ...players.map((p) =>
      [
        p.fullName,
        p.birthDate,
        p.nisn,
        p.classGrade,
        p.position,
        p.jerseyNumber,
        p.fitnessStatus,
        p.stats.goals,
        p.stats.assists,
        p.fut.ovr,
      ]
        .map(escapeCell)
        .join(',')
    ),
  ];
  const csvContent = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Skuad_${team.shortName}_CFL2026.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadCsvTemplate(): void {
  const sample = [
    'Nama Lengkap,Tanggal Lahir,NISN,Kelas,Posisi,Nomor Punggung',
    'Andi Pratama,2008-05-14,0085142233,XI IPA 1,Flank,17',
    'Raka Firmansyah,2008-09-02,0089021144,XI IPS 2,Pivot,20',
    'Dika Saputra,2009-01-20,0091208899,X-3,GK,99',
  ].join('\n');
  const blob = new Blob(['\uFEFF' + sample], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Template_Import_Pemain_CFL2026.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export interface ParsedCsvImportResult {
  validRows: {
    fullName: string;
    birthDate: string;
    nisn: string;
    classGrade: string;
    position: PlayerPosition;
    jerseyNumber: number;
  }[];
  errors: string[];
}

export function parsePlayersCsv(csvText: string): ParsedCsvImportResult {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { validRows: [], errors: ['File CSV kosong atau tidak memiliki baris data.'] };
  }

  const splitCsvLine = (line: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === ';') && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  const validPositions: PlayerPosition[] = ['GK', 'Anchor', 'Flank', 'Pivot'];
  const validRows: ParsedCsvImportResult['validRows'] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 6) {
      errors.push(`Baris ${i + 1}: kolom kurang (harus 6 kolom).`);
      continue;
    }
    const [fullName, birthDate, nisn, classGrade, rawPos, rawNum] = cols;
    const pos = validPositions.find((p) => p.toLowerCase() === rawPos.toLowerCase());
    const jerseyNumber = Number(rawNum);
    if (!fullName || !birthDate || !nisn || !classGrade) {
      errors.push(`Baris ${i + 1}: Nama, Tanggal Lahir, NISN, atau Kelas kosong.`);
      continue;
    }
    if (!pos) {
      errors.push(`Baris ${i + 1}: Posisi "${rawPos}" tidak valid (gunakan GK/Anchor/Flank/Pivot).`);
      continue;
    }
    if (!Number.isFinite(jerseyNumber) || jerseyNumber < 1 || jerseyNumber > 99) {
      errors.push(`Baris ${i + 1}: Nomor punggung "${rawNum}" tidak valid (1-99).`);
      continue;
    }
    validRows.push({
      fullName,
      birthDate,
      nisn,
      classGrade,
      position: pos,
      jerseyNumber: Math.round(jerseyNumber),
    });
  }

  return { validRows, errors };
}

export function resizeImageFileToDataUrl(file: File, maxDim = 480, preservePng = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const usePng = preservePng && (file.type === 'image/png' || file.type === 'image/webp');
        resolve(usePng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('File bukan gambar yang valid.'));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

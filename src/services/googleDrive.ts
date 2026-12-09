import firebaseConfig from '../../firebase-applet-config.json';
import {
  clearInMemoryDriveSession,
  getInMemoryDriveProfile,
  getInMemoryDriveToken,
  signInForDriveAccess as rawSignInForDriveAccess,
  subscribeDriveAuthChange,
  type DriveAuthProfile,
} from '../firebase';
import type { MatchAIAnalysis } from '../types';
import { isApiUnavailableError, isCloudDirectToken, safeReadJson } from '../utils/api';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const APP_FOLDER_NAME = 'FutsalPro CFL - Analisis Video AI';

const PROJECT_REF =
  (firebaseConfig as { messagingSenderId?: string; projectId?: string }).messagingSenderId ||
  firebaseConfig.projectId;

export const DRIVE_ENABLE_API_URL = `https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=${encodeURIComponent(
  PROJECT_REF
)}`;

export function isDriveApiDisabledMessage(msg: string | null | undefined): boolean {
  if (!msg) return false;
  const lower = msg.toLowerCase();
  return (
    lower.includes('drive.googleapis.com') ||
    lower.includes('has not been used in project') ||
    lower.includes('is disabled') ||
    lower.includes('belum diaktifkan')
  );
}

export interface DriveUploadResult {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  webViewLink: string;
  webContentLink: string;
  accountType: 'admin' | 'linked';
  accountName: string;
}

export interface ServerDriveStatus {
  connected: boolean;
  accountType: 'admin' | 'linked' | null;
  accountName: string | null;
  folderId: string | null;
  connectedAt?: string | null;
  archiveCount?: number;
  serverBridged: boolean;
}

let cachedServerDriveStatus: ServerDriveStatus | null = null;

export function getCachedServerDriveStatus(): ServerDriveStatus | null {
  return cachedServerDriveStatus;
}

export async function syncDriveConnectionWithServer(): Promise<ServerDriveStatus | null> {
  const token = getInMemoryDriveToken();
  const profile = getInMemoryDriveProfile();
  if (!token || !profile) return null;

  try {
    const res = await fetch('/api/drive/connect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Google-Drive-Token': token,
      },
      body: JSON.stringify({
        email: profile.email,
        displayName: profile.displayName,
        accountType: profile.accountType,
      }),
    });
    if (res.status === 404 || res.status >= 502) {
      cachedServerDriveStatus = {
        connected: true,
        accountType: profile.accountType,
        accountName: profile.displayName,
        folderId: null,
        serverBridged: false,
      };
      return cachedServerDriveStatus;
    }
    const data = await safeReadJson<{
      connected?: boolean;
      accountType?: 'admin' | 'linked';
      accountName?: string;
      folderId?: string | null;
      archiveCount?: number;
      error?: string;
    }>(res);
    if (!res.ok) {
      if (res.status === 401) {
        clearInMemoryDriveSession();
        cachedServerDriveStatus = null;
        throw new Error(data.error || 'Sesi Google Drive tidak valid.');
      }
      throw new Error(data.error || 'Gagal menghubungkan akun Google Drive dengan server.');
    }
    cachedServerDriveStatus = {
      connected: Boolean(data.connected ?? true),
      accountType: data.accountType ?? profile.accountType,
      accountName: data.accountName ?? profile.displayName,
      folderId: data.folderId ?? null,
      archiveCount: data.archiveCount,
      serverBridged: true,
    };
    return cachedServerDriveStatus;
  } catch (err) {
    if (isApiUnavailableError(err)) {
      cachedServerDriveStatus = {
        connected: true,
        accountType: profile.accountType,
        accountName: profile.displayName,
        folderId: null,
        serverBridged: false,
      };
      return cachedServerDriveStatus;
    }
    throw err;
  }
}

export async function getServerDriveStatus(): Promise<ServerDriveStatus | null> {
  try {
    const res = await fetch('/api/drive/status');
    if (res.status === 404 || res.status >= 502 || !res.ok) {
      return cachedServerDriveStatus;
    }
    const data = await safeReadJson<{
      connected?: boolean;
      accountType?: 'admin' | 'linked' | null;
      accountName?: string | null;
      folderId?: string | null;
      connectedAt?: string | null;
      archiveCount?: number;
    }>(res);
    cachedServerDriveStatus = {
      connected: Boolean(data.connected),
      accountType: data.accountType ?? null,
      accountName: data.accountName ?? null,
      folderId: data.folderId ?? null,
      connectedAt: data.connectedAt ?? null,
      archiveCount: data.archiveCount,
      serverBridged: true,
    };
    return cachedServerDriveStatus;
  } catch {
    return cachedServerDriveStatus;
  }
}

export async function disconnectDriveWithServer(): Promise<void> {
  clearInMemoryDriveSession();
  cachedServerDriveStatus = null;
  try {
    await fetch('/api/drive/disconnect', { method: 'POST' });
  } catch {
    // Ignore when static fallback host does not serve /api
  }
}

export async function signInForDriveAccess(options?: {
  linkAlternativeAccount?: boolean;
}): Promise<{ token: string; profile: DriveAuthProfile; serverBridged: boolean }> {
  const result = await rawSignInForDriveAccess(options);
  let serverBridged = false;
  try {
    const srv = await syncDriveConnectionWithServer();
    serverBridged = Boolean(srv?.serverBridged);
  } catch {
    // Keep client session even if server sync is optional/disabled
  }
  return { ...result, serverBridged };
}

export {
  clearInMemoryDriveSession,
  getInMemoryDriveProfile,
  getInMemoryDriveToken,
  subscribeDriveAuthChange,
  type DriveAuthProfile,
};

function requireDriveAccess(): { token: string; profile: DriveAuthProfile } {
  const token = getInMemoryDriveToken();
  const profile = getInMemoryDriveProfile();
  if (!token || !profile) {
    throw new Error('Google Drive belum terhubung. Silakan hubungkan akun Google Drive terlebih dahulu.');
  }
  return { token, profile };
}

async function parseDriveError(res: Response): Promise<string> {
  if (res.status === 401) {
    clearInMemoryDriveSession();
    return 'Sesi akses Google Drive telah berakhir. Silakan hubungkan ulang akun Google Drive.';
  }
  try {
    const data = (await res.json()) as { error?: { message?: string } };
    const rawMsg = data?.error?.message || '';
    if (rawMsg) {
      if (
        rawMsg.includes('has not been used in project') ||
        rawMsg.includes('it is disabled') ||
        rawMsg.includes('accessNotConfigured')
      ) {
        return `Google Drive API belum diaktifkan pada proyek Google Cloud (${PROJECT_REF}). Aktifkan Google Drive API melalui tombol di bawah, tunggu 1-2 menit, lalu coba sinkronkan ulang.`;
      }
      return rawMsg;
    }
  } catch {
    // ignore JSON error
  }
  return `Permintaan Google Drive gagal (HTTP ${res.status}).`;
}

export async function ensureAppDriveFolder(token: string): Promise<string | null> {
  const q = `name='${APP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const listRes = await fetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!listRes.ok) {
    if (listRes.status === 401 || listRes.status === 403) {
      throw new Error(await parseDriveError(listRes));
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
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: APP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    if (createRes.status === 401 || createRes.status === 403) {
      throw new Error(await parseDriveError(createRes));
    }
    return null;
  }
  const created = (await createRes.json()) as { id?: string };
  return created.id ?? null;
}

export async function uploadAnalysisVideoToDrive(params: {
  blob: Blob;
  fileName: string;
  description: string;
  sharePublicly?: boolean;
}): Promise<DriveUploadResult> {
  const { token, profile } = requireDriveAccess();
  const safeMime = params.blob.type || 'video/webm';

  // Prefer server-bridged upload (/api/drive/upload) when blob fits cleanly (< 22MB); fallback to direct Drive API on 404/unavailable
  if (params.blob.size <= 22 * 1024 * 1024) {
    try {
      const serverRes = await fetch('/api/drive/upload', {
        method: 'POST',
        headers: {
          'Content-Type': safeMime,
          'X-Google-Drive-Token': token,
          'X-Drive-File-Name': encodeURIComponent(params.fileName),
          'X-Drive-Mime-Type': encodeURIComponent(safeMime),
          'X-Drive-Description': encodeURIComponent(params.description.slice(0, 1200)),
          'X-Drive-Share-Public': params.sharePublicly ? 'true' : 'false',
        },
        body: params.blob,
      });

      if (serverRes.ok) {
        const uploaded = await safeReadJson<DriveUploadResult>(serverRes);
        if (uploaded.fileId) {
          return uploaded;
        }
      } else if (serverRes.status === 401) {
        const errData = await safeReadJson<{ error?: string }>(serverRes).catch(() => ({
          error: undefined,
        }));
        clearInMemoryDriveSession();
        throw new Error(
          errData.error || 'Sesi akses Google Drive telah berakhir. Silakan hubungkan ulang akun Google Drive.'
        );
      } else if (serverRes.status !== 404 && serverRes.status !== 413 && serverRes.status < 502) {
        const errData = await safeReadJson<{ error?: string }>(serverRes).catch(() => ({
          error: undefined,
        }));
        if (errData.error) {
          throw new Error(errData.error);
        }
      }
    } catch (srvErr) {
      if (!isApiUnavailableError(srvErr)) {
        throw srvErr;
      }
      // Fall back seamlessly to direct browser-to-Google-Drive upload when /api is unreachable or 404
    }
  }

  const folderId = await ensureAppDriveFolder(token);

  const metadata: Record<string, unknown> = {
    name: params.fileName,
    description: params.description.slice(0, 1200),
    mimeType: safeMime,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = `cfl_drive_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const delimiter = `--${boundary}\r\n`;
  const metadataPart =
    `${delimiter}` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `${delimiter}` +
    `Content-Type: ${safeMime}\r\n\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const multipartBody = new Blob([metadataPart, params.blob, closeDelimiter], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const uploadRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,webContentLink`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!uploadRes.ok) {
    throw new Error(await parseDriveError(uploadRes));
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

  if (params.sharePublicly) {
    try {
      const shared = await setDriveFilePublicSharing(uploaded.id, true);
      if (shared.webViewLink) webViewLink = shared.webViewLink;
      if (shared.webContentLink) webContentLink = shared.webContentLink;
    } catch {
      // Keep uploaded file even if permission update requires retry
    }
  }

  // Never expose raw email address in shared tournament records; use clean display label
  const safeName = profile.displayName.includes('@')
    ? profile.displayName.split('@')[0]
    : profile.displayName;

  return {
    fileId: uploaded.id,
    fileName: uploaded.name || params.fileName,
    mimeType: uploaded.mimeType || safeMime,
    sizeBytes: Number(uploaded.size) || params.blob.size,
    webViewLink,
    webContentLink,
    accountType: profile.accountType,
    accountName:
      profile.accountType === 'admin'
        ? `Google Drive Admin (${safeName || 'CFL'})`
        : `Google Drive Tertaut (${safeName || 'Alternatif'})`,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildScenarioReportBlob(params: {
  matchLabel: string;
  focusTeamName: string;
  scenarioLabel: string;
  tacticalPrompt: string;
  analysis: MatchAIAnalysis;
}): Blob {
  const { matchLabel, focusTeamName, scenarioLabel, tacticalPrompt, analysis } = params;
  const findingsHtml = (analysis.tacticalFindings ?? [])
    .map((f) => `<li>${escapeHtml(f)}</li>`)
    .join('');
  const eventsHtml = (analysis.keyEventsDetected ?? [])
    .map(
      (ev) =>
        `<li><strong>${escapeHtml(ev.timestamp)} — ${escapeHtml(ev.eventType)}:</strong> ${escapeHtml(
          ev.detail
        )}</li>`
    )
    .join('');
  const drillsHtml = (analysis.trainingProgram?.drills ?? [])
    .map(
      (d) =>
        `<div class="drill"><h4>${escapeHtml(d.title)} (${d.durationMinutes} mnt · ${escapeHtml(
          d.focusArea
        )})</h4><p>${escapeHtml(d.description)}</p><p><strong>Target:</strong> ${escapeHtml(
          d.targetMetric
        )}</p></div>`
    )
    .join('');

  const suggestionsHtml = (analysis.playerAttributeSuggestions ?? [])
    .map(
      (s) =>
        `<li><strong>${escapeHtml(s.playerName)}</strong> (${
          s.suggestedOvrDelta >= 0 ? `+${s.suggestedOvrDelta}` : s.suggestedOvrDelta
        } OVR): ${escapeHtml(s.highlightNote)}</li>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>Laporan Analisis AI — ${escapeHtml(matchLabel)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; max-width: 820px; margin: 32px auto; padding: 0 20px; line-height: 1.55; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; }
  h2 { font-size: 16px; margin-top: 22px; color: #1e293b; }
  .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; margin-top: 10px; }
  .drill { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; background: #fff; }
  .drill h4 { margin: 0 0 4px 0; font-size: 14px; }
  .drill p { margin: 4px 0; font-size: 13px; }
</style>
</head>
<body>
  <h1>Laporan Analisis Taktik AI & Program Latihan</h1>
  <div class="meta">
    <div><strong>Pertandingan:</strong> ${escapeHtml(matchLabel)}</div>
    <div><strong>Tim Fokus:</strong> ${escapeHtml(focusTeamName)}</div>
    <div><strong>Sumber Skenario:</strong> ${escapeHtml(scenarioLabel)}</div>
    <div><strong>Fokus Utama:</strong> ${escapeHtml(analysis.recommendedFocus)} · ${escapeHtml(
    new Date(analysis.analyzedAt || Date.now()).toLocaleString('id-ID')
  )}</div>
  </div>
  <div class="box">
    <h2>Ringkasan Taktik</h2>
    <p>${escapeHtml(analysis.summary)}</p>
    <p><strong>Catatan Pengamatan Pelatih:</strong> ${escapeHtml(tacticalPrompt)}</p>
  </div>
  <h2>Temuan Taktik</h2>
  <ul>${findingsHtml}</ul>
  <h2>Event Kunci Terdeteksi</h2>
  <ul>${eventsHtml}</ul>
  ${
    analysis.trainingProgram
      ? `<h2>Program Latihan Pelatih: ${escapeHtml(
          analysis.trainingProgram.sessionTitle
        )} (${analysis.trainingProgram.totalDurationMinutes} Menit · ${escapeHtml(
          analysis.trainingProgram.intensityLevel
        )})</h2>${drillsHtml}<div class="box"><strong>Target Evaluasi Laga Berikutnya:</strong> ${escapeHtml(
          analysis.trainingProgram.nextMatchTarget
        )}</div>`
      : ''
  }
  ${
    suggestionsHtml
      ? `<h2>Rekomendasi Penyesuaian Atribut FUT Pemain</h2><ul>${suggestionsHtml}</ul>`
      : ''
  }
</body>
</html>`;

  return new Blob([html], { type: 'text/html;charset=utf-8' });
}

export async function setDriveFilePublicSharing(
  fileId: string,
  enablePublicShare: boolean,
  appToken?: string | null
): Promise<{ webViewLink: string; webContentLink: string; isShared: boolean }> {
  const { token } = requireDriveAccess();

  if (appToken && !isCloudDirectToken(appToken)) {
    try {
      const srvRes = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}/share`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${appToken}`,
          'X-Google-Drive-Token': token,
        },
        body: JSON.stringify({ isShared: enablePublicShare }),
      });
      if (srvRes.ok) {
        return await safeReadJson<{ webViewLink: string; webContentLink: string; isShared: boolean }>(
          srvRes
        );
      }
      if (srvRes.status !== 404 && srvRes.status < 502) {
        const errData = await safeReadJson<{ error?: string }>(srvRes).catch(() => ({
          error: undefined,
        }));
        if (errData.error) throw new Error(errData.error);
      }
    } catch (srvErr) {
      if (!isApiUnavailableError(srvErr)) {
        throw srvErr;
      }
    }
  }

  if (enablePublicShare) {
    const permRes = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    });
    if (!permRes.ok) {
      throw new Error(await parseDriveError(permRes));
    }
  } else {
    const listPermRes = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type,role)`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!listPermRes.ok) {
      throw new Error(await parseDriveError(listPermRes));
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
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!delRes.ok && delRes.status !== 404) {
          throw new Error(await parseDriveError(delRes));
        }
      }
    }
  }

  const metaRes = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,webViewLink,webContentLink`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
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
    webContentLink:
      meta.webContentLink || `https://drive.google.com/uc?export=download&id=${fileId}`,
    isShared: enablePublicShare,
  };
}

export async function deleteDriveFile(
  fileId: string,
  appToken?: string | null
): Promise<void> {
  const { token } = requireDriveAccess();

  if (appToken && !isCloudDirectToken(appToken)) {
    try {
      const srvRes = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${appToken}`,
          'X-Google-Drive-Token': token,
        },
      });
      if (srvRes.ok) return;
      if (srvRes.status !== 404 && srvRes.status < 502) {
        const errData = await safeReadJson<{ error?: string }>(srvRes).catch(() => ({
          error: undefined,
        }));
        if (errData.error) throw new Error(errData.error);
      }
    } catch (srvErr) {
      if (!isApiUnavailableError(srvErr)) {
        throw srvErr;
      }
    }
  }

  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(await parseDriveError(res));
  }
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { BarChart2, Calendar, Home, Image as ImageIcon, LogIn, Ticket, Users } from 'lucide-react';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  auth,
  getInMemoryDriveToken,
  signInWithGooglePopup,
  signOutFirebase,
} from './firebase';
import {
  disconnectDriveWithServer,
  syncDriveConnectionWithServer,
} from './services/googleDrive';
import {
  loadAdminAccessAccountsFromFirestore,
  loadTournamentStateFromFirestore,
  seedFingerprintCache,
  subscribeTournamentFirestore,
  syncAccessAccountsToFirestore,
  syncStateToFirestore,
} from './services/firestoreSync';
import type { AdminAccountView, AuthSession, PublicTournamentState } from './types';
import { PublicHub } from './components/PublicHub';
import { ScheduleAndLineupView } from './components/ScheduleAndLineupView';
import { GalleryView } from './components/GalleryView';
import { AnalyticsAndAIView } from './components/AnalyticsAndAIView';
import { TeamPortalView } from './components/TeamPortalView';
import { TicketingView } from './components/TicketingView';
import { AdminPortalView } from './components/AdminPortalView';
import { AuthModal } from './components/AuthModal';
import {
  CLOUD_ADMIN_TOKEN,
  isApiUnavailableError,
  isCloudDirectToken,
  safeReadJson,
} from './utils/api';

type NavTab = 'home' | 'schedule' | 'gallery' | 'analytics' | 'tickets' | 'portal';

const AUTH_STORAGE_KEY = 'cfl_auth_session_v1';

function readStoredAuth(): { token: string; session: AuthSession } | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; session?: AuthSession };
    if (parsed?.token && parsed?.session?.role) {
      return { token: parsed.token, session: parsed.session };
    }
    return null;
  } catch {
    return null;
  }
}

export default function App() {
  const [state, setState] = useState<PublicTournamentState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [portalSubMode, setPortalSubMode] = useState<'admin' | 'team'>('admin');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const initialAuthRef = useRef(readStoredAuth());
  const [token, setToken] = useState<string | null>(() => initialAuthRef.current?.token ?? null);
  const [session, setSession] = useState<AuthSession | null>(() => initialAuthRef.current?.session ?? null);

  // Firebase Cloud Auth & Sync state
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const skipNextExpressUploadRef = useRef(false);
  const lastCloudUpdatedAtRef = useRef<string>('');
  const currentStateUpdatedAtRef = useRef<string>('');
  const hasLocalMutationsRef = useRef(false);
  const didInitialFetchRef = useRef(false);
  const hasStateRef = useRef(false);
  hasStateRef.current = Boolean(state);

  const isVerifiedAdmin = Boolean(
    authReady &&
      firebaseUser?.emailVerified &&
      firebaseUser.email?.toLowerCase().trim() === ADMIN_BOOTSTRAP_EMAIL
  );

  // Validate stored non-cloud token on mount so mobile reloads keep valid staff/team logins
  useEffect(() => {
    const stored = initialAuthRef.current;
    if (!stored || isCloudDirectToken(stored.token)) return;
    let cancelled = false;
    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${stored.token}` },
    })
      .then((res) => {
        if (cancelled) return;
        if (res.status === 401) {
          localStorage.removeItem(AUTH_STORAGE_KEY);
          setToken(null);
          setSession(null);
        }
      })
      .catch(() => {
        // Ignore transient network errors
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Auto-restore Admin session on reload when Google Admin is already signed in
  useEffect(() => {
    if (!authReady || !firebaseUser?.emailVerified) return;
    if (firebaseUser.email?.toLowerCase().trim() !== ADMIN_BOOTSTRAP_EMAIL) return;
    if (token && session?.role === 'admin') return;

    let cancelled = false;
    const restoreCloudDirectAdmin = () => {
      if (cancelled) return;
      setToken(CLOUD_ADMIN_TOKEN);
      setSession({
        role: 'admin',
        label: `Admin Turnamen (${firebaseUser.displayName || firebaseUser.email})`,
      });
    };

    (async () => {
      try {
        const idToken = await firebaseUser.getIdToken();
        const res = await fetch('/api/auth/firebase-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        if (cancelled) return;
        if (res.status === 404 || res.status >= 502) {
          restoreCloudDirectAdmin();
          return;
        }
        if (!res.ok) return;
        const data = await safeReadJson<{ token?: string; session?: AuthSession }>(res);
        if (!cancelled && data.token && data.session) {
          setToken(data.token);
          setSession(data.session);
        }
      } catch (err) {
        if (isApiUnavailableError(err)) {
          restoreCloudDirectAdmin();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, token, session?.role]);

  const syncExpressFromCloud = useCallback(
    async (
      cloudState: PublicTournamentState,
      authToken: string,
      accessAccounts?: AdminAccountView[]
    ) => {
      if (isCloudDirectToken(authToken)) return;
      try {
        skipNextExpressUploadRef.current = true;
        const res = await fetch('/api/state/sync-from-cloud', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ cloudState, accessAccounts }),
        });
        if (res.ok) {
          const data = await safeReadJson<{ state?: PublicTournamentState }>(res);
          if (data.state) {
            seedFingerprintCache(data.state);
            setState(data.state);
          }
        }
      } catch (err) {
        skipNextExpressUploadRef.current = false;
        if (!isApiUnavailableError(err)) {
          console.error('Failed to hydrate Express state from Cloud Firestore:', err);
        }
      }
    },
    []
  );

  const pullCloudToExpress = useCallback(async (authToken?: string) => {
    if (isCloudDirectToken(authToken)) return;
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/state/pull-cloud', {
        method: 'POST',
        headers,
      });
      if (res.ok) {
        const data = await safeReadJson<{ updated?: boolean; state?: PublicTournamentState }>(res);
        if (data.updated && data.state) {
          setState(data.state);
        }
      }
    } catch {
      // ignore transient pull errors
    }
  }, []);

  const fetchState = useCallback(async () => {
    const loadFromFirestoreFallback = async (prevErr?: unknown) => {
      try {
        const cloudState = await loadTournamentStateFromFirestore(isVerifiedAdmin);
        if (cloudState) {
          seedFingerprintCache(cloudState);
          lastCloudUpdatedAtRef.current = cloudState.updatedAt;
          currentStateUpdatedAtRef.current = cloudState.updatedAt;
          setState(cloudState);
          setLoadError(null);
          return;
        }
      } catch {
        // ignore and fall through to error check
      }
      if (!hasStateRef.current && prevErr) {
        setLoadError(prevErr instanceof Error ? prevErr.message : 'Koneksi server terganggu.');
      }
    };

    if (isCloudDirectToken(token)) {
      await loadFromFirestoreFallback();
      return;
    }

    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/state', { headers });
      if (res.status === 404 || res.status >= 502) {
        await loadFromFirestoreFallback();
        return;
      }
      if (!res.ok) {
        const errData = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        throw new Error(errData.error || 'Gagal memuat data turnamen.');
      }
      const data = await safeReadJson<PublicTournamentState>(res);
      currentStateUpdatedAtRef.current = data.updatedAt;
      setState(data);
      setLoadError(null);

      if (skipNextExpressUploadRef.current) {
        skipNextExpressUploadRef.current = false;
        didInitialFetchRef.current = true;
        return;
      }

      if (didInitialFetchRef.current) {
        hasLocalMutationsRef.current = true;
      } else {
        didInitialFetchRef.current = true;
      }

      if (isVerifiedAdmin && session?.role === 'admin') {
        const hasMaskedOnly =
          data.tickets.length > 0 && data.tickets.every((t) => !t.code || t.code.includes('•'));
        if (hasMaskedOnly && token && !isCloudDirectToken(token)) {
          // Express only holds masked placeholders; heal Express from real Firestore tickets if present
          void loadTournamentStateFromFirestore(true)
            .then((cloudFull) => {
              if (cloudFull && cloudFull.tickets.some((t) => t.code && !t.code.includes('•'))) {
                return syncExpressFromCloud(cloudFull, token);
              }
            })
            .catch(() => {});
        } else if (!hasMaskedOnly) {
          lastCloudUpdatedAtRef.current = data.updatedAt;
          void syncStateToFirestore(data).catch((err) => {
            console.error('Cloud Firestore auto-sync error:', err);
          });
        }
      }
    } catch (err) {
      if (isApiUnavailableError(err)) {
        await loadFromFirestoreFallback(err);
        return;
      }
      if (!hasStateRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Koneksi server terganggu.');
      }
    }
  }, [token, isVerifiedAdmin, session?.role, syncExpressFromCloud]);

  const fetchStateRef = useRef(fetchState);
  fetchStateRef.current = fetchState;

  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  // Load persisted Cloud Firestore state & subscribe for cross-device live sync
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const includePrivateTickets = Boolean(isVerifiedAdmin);
    const isAdminSession = isVerifiedAdmin && session?.role === 'admin' && Boolean(token);

    (async () => {
      try {
        const [syncInfoRes, cloudState, cloudAccounts] = await Promise.all([
          fetch('/api/state/sync-info')
            .then((r) =>
              r.ok
                ? safeReadJson<{ updatedAt?: string; hasLocalMutations?: boolean }>(r)
                : { updatedAt: '', hasLocalMutations: false }
            )
            .catch(() => ({ updatedAt: '', hasLocalMutations: false })),
          loadTournamentStateFromFirestore(includePrivateTickets),
          isAdminSession ? loadAdminAccessAccountsFromFirestore() : Promise.resolve([]),
        ]);
        if (!active) return;

        const syncInfo = syncInfoRes as { updatedAt: string; hasLocalMutations: boolean };
        hasLocalMutationsRef.current = Boolean(syncInfo.hasLocalMutations);
        const cloudMs = cloudState ? Date.parse(cloudState.updatedAt) || 0 : 0;
        const expressMs = Date.parse(syncInfo.updatedAt || '') || 0;
        const expressIsNewer = Boolean(cloudState && syncInfo.hasLocalMutations && expressMs > cloudMs);

        if (cloudState && !expressIsNewer) {
          seedFingerprintCache(cloudState);
          lastCloudUpdatedAtRef.current = cloudState.updatedAt;
          currentStateUpdatedAtRef.current = cloudState.updatedAt;
          hasLocalMutationsRef.current = false;
          setState(cloudState);
          setLoadError(null);

          if (isAdminSession && token && !isCloudDirectToken(token)) {
            let accountsToSync = cloudAccounts;
            if (accountsToSync.length === 0) {
              const accRes = await fetch('/api/admin/accounts', {
                headers: { Authorization: `Bearer ${token}` },
              }).catch(() => null);
              if (accRes?.ok) {
                const accJson = await safeReadJson<{ accounts?: AdminAccountView[] }>(accRes).catch(
                  () => ({ accounts: undefined })
                );
                if (accJson.accounts && accJson.accounts.length > 0) {
                  accountsToSync = accJson.accounts;
                  await syncAccessAccountsToFirestore(accountsToSync);
                }
              }
            }
            if (active) {
              await syncExpressFromCloud(
                cloudState,
                token,
                accountsToSync.length > 0 ? accountsToSync : undefined
              );
            }
          } else if (!isCloudDirectToken(token)) {
            await pullCloudToExpress(token ?? undefined);
          }
        } else if (isAdminSession && token && !isCloudDirectToken(token)) {
          // Either Cloud Firestore is empty OR local Express has newer Team/Staff mutations
          setCloudSyncing(true);
          try {
            const [stateRes, accRes] = await Promise.all([
              fetch('/api/state', { headers: { Authorization: `Bearer ${token}` } }),
              fetch('/api/admin/accounts', { headers: { Authorization: `Bearer ${token}` } }),
            ]);
            if (stateRes.ok && active) {
              const freshData = await safeReadJson<PublicTournamentState>(stateRes);
              lastCloudUpdatedAtRef.current = freshData.updatedAt;
              currentStateUpdatedAtRef.current = freshData.updatedAt;
              await syncStateToFirestore(freshData, { forceAll: !cloudState });
            }
            if (accRes.ok && active) {
              const accJson = await safeReadJson<{ accounts?: AdminAccountView[] }>(accRes).catch(
                () => ({ accounts: undefined })
              );
              const localAccounts = accJson.accounts || [];
              if (localAccounts.length > 0) {
                await syncAccessAccountsToFirestore(localAccounts);
              } else if (cloudAccounts.length > 0 && cloudState) {
                await syncExpressFromCloud(cloudState, token, cloudAccounts);
              }
            }
          } finally {
            if (active) setCloudSyncing(false);
          }
        } else if (cloudState && expressIsNewer) {
          lastCloudUpdatedAtRef.current = cloudState.updatedAt;
        }
      } catch (err) {
        console.error('Initial Cloud Firestore load error:', err);
      }
    })();

    const unsubscribe = subscribeTournamentFirestore(includePrivateTickets, (liveCloudState) => {
      if (!active) return;
      if (liveCloudState.updatedAt === lastCloudUpdatedAtRef.current) {
        return;
      }
      const liveMs = Date.parse(liveCloudState.updatedAt) || 0;
      const curMs = Date.parse(currentStateUpdatedAtRef.current || '') || 0;
      if (hasLocalMutationsRef.current && liveMs <= curMs) {
        return;
      }
      seedFingerprintCache(liveCloudState);
      lastCloudUpdatedAtRef.current = liveCloudState.updatedAt;
      currentStateUpdatedAtRef.current = liveCloudState.updatedAt;
      hasLocalMutationsRef.current = false;
      setState(liveCloudState);
      setLoadError(null);

      if (isAdminSession && token) {
        void syncExpressFromCloud(liveCloudState, token);
      } else {
        void pullCloudToExpress(token ?? undefined);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authReady, isVerifiedAdmin, token, session?.role, syncExpressFromCloud, pullCloudToExpress]);

  // Real-time SSE sync within same server instance
  useEffect(() => {
    if (isCloudDirectToken(token)) return;
    let isFirstEvent = true;
    const evtSource = new EventSource('/api/stream');
    evtSource.addEventListener('state', (event) => {
      const firstFrame = isFirstEvent;
      isFirstEvent = false;
      try {
        const nextState = JSON.parse((event as MessageEvent).data) as PublicTournamentState;
        if (nextState && Array.isArray(nextState.teams)) {
          if (firstFrame && token) {
            return;
          }
          if (
            hasStateRef.current &&
            nextState.updatedAt &&
            nextState.updatedAt === currentStateUpdatedAtRef.current
          ) {
            return;
          }
          currentStateUpdatedAtRef.current = nextState.updatedAt;
          setState(nextState);
          // If privileged session, re-fetch unmasked ticket view cleanly & sync Admin cloud
          if (token) {
            void fetchStateRef.current();
          }
        }
      } catch {
        // ignore malformed frame
      }
    });
    return () => {
      evtSource.close();
    };
  }, [token]);

  const handleManualSyncToCloud = useCallback(async () => {
    if (!token || !isVerifiedAdmin) {
      throw new Error('Masuk dengan akun Google Admin terlebih dahulu.');
    }
    setCloudSyncing(true);
    try {
      if (token === CLOUD_ADMIN_TOKEN) {
        if (state) {
          lastCloudUpdatedAtRef.current = state.updatedAt;
          await syncStateToFirestore(state, { forceAll: true });
        }
        return;
      }

      const [stateRes, accRes] = await Promise.all([
        fetch('/api/state', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/accounts', { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (stateRes.status === 404 || stateRes.status >= 502) {
        if (state) {
          lastCloudUpdatedAtRef.current = state.updatedAt;
          await syncStateToFirestore(state, { forceAll: true });
        }
        return;
      }
      if (!stateRes.ok) {
        const errData = await safeReadJson<{ error?: string }>(stateRes).catch(() => ({ error: undefined }));
        throw new Error(errData.error || 'Gagal mengambil data terbaru dari server.');
      }
      const freshData = await safeReadJson<PublicTournamentState>(stateRes);
      lastCloudUpdatedAtRef.current = freshData.updatedAt;
      await syncStateToFirestore(freshData, { forceAll: true });

      if (accRes.ok) {
        const accJson = await safeReadJson<{ accounts?: AdminAccountView[] }>(accRes).catch(
          () => ({ accounts: undefined })
        );
        await syncAccessAccountsToFirestore(accJson.accounts || []);
      }
    } catch (err) {
      if (isApiUnavailableError(err) && state) {
        lastCloudUpdatedAtRef.current = state.updatedAt;
        await syncStateToFirestore(state, { forceAll: true });
        return;
      }
      throw err;
    } finally {
      setCloudSyncing(false);
    }
  }, [token, isVerifiedAdmin, state]);

  const handleCloudAdminSaveState = useCallback(
    async (nextState: PublicTournamentState) => {
      if (!isVerifiedAdmin) {
        throw new Error('Masuk dengan akun Google Admin terlebih dahulu.');
      }
      const stamped: PublicTournamentState = {
        ...nextState,
        updatedAt: new Date().toISOString(),
      };
      lastCloudUpdatedAtRef.current = stamped.updatedAt;
      currentStateUpdatedAtRef.current = stamped.updatedAt;
      hasLocalMutationsRef.current = false;
      setState(stamped);
      await syncStateToFirestore(stamped);
    },
    [isVerifiedAdmin]
  );

  const handleSyncAccessAccounts = useCallback(
    async (accounts: AdminAccountView[]) => {
      if (!isVerifiedAdmin) return;
      await syncAccessAccountsToFirestore(accounts);
    },
    [isVerifiedAdmin]
  );

  const handleConnectGoogleCloud = useCallback(async () => {
    setCloudSyncing(true);
    try {
      const user = await signInWithGooglePopup();
      if (getInMemoryDriveToken()) {
        void syncDriveConnectionWithServer().catch(() => {});
      }
      const idToken = await user.getIdToken();

      const fallbackCloudAdmin = async () => {
        const email = user.email?.toLowerCase().trim() ?? '';
        if (user.emailVerified && email === ADMIN_BOOTSTRAP_EMAIL) {
          setToken(CLOUD_ADMIN_TOKEN);
          setSession({
            role: 'admin',
            label: `Admin Turnamen (${user.displayName || email})`,
          });
          return;
        }
        await signOutFirebase().catch(() => {});
        throw new Error('Akun Google tidak memiliki izin Admin turnamen.');
      };

      try {
        const res = await fetch('/api/auth/firebase-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        if (res.status === 404 || res.status >= 502) {
          await fallbackCloudAdmin();
          return;
        }
        const data = await safeReadJson<{ token?: string; session?: AuthSession; error?: string }>(res);
        if (!res.ok || !data.token || !data.session) {
          await signOutFirebase().catch(() => {});
          throw new Error(data.error || 'Akun Google tidak memiliki izin Admin turnamen.');
        }
        setToken(data.token);
        setSession(data.session);
      } catch (apiErr) {
        if (isApiUnavailableError(apiErr)) {
          await fallbackCloudAdmin();
          return;
        }
        throw apiErr;
      }
    } finally {
      setCloudSyncing(false);
    }
  }, []);

  const handleAuthSuccess = (newToken: string, newSession: AuthSession) => {
    setToken(newToken);
    setSession(newSession);
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: newToken, session: newSession }));
    } catch {
      // ignore storage restrictions
    }
    if (newSession.role === 'admin') {
      setActiveTab('portal');
      setPortalSubMode('admin');
    } else if (newSession.role === 'team') {
      setActiveTab('portal');
      setPortalSubMode('team');
    } else if (newSession.role === 'ticketing') {
      setActiveTab('tickets');
    } else if (newSession.role === 'stats') {
      setActiveTab('analytics');
    }
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore storage restrictions
    }
    setToken(null);
    setSession(null);
    setActiveTab('home');
    void disconnectDriveWithServer().catch(() => {});
    void signOutFirebase().catch(() => {});
  };

  const isTicketStaff = session?.role === 'admin' || session?.role === 'ticketing';
  const showTicketsNav = (state?.settings.ticketingEnabled ?? true) || isTicketStaff;
  const canAccessAnalytics =
    session?.role === 'team' || session?.role === 'stats' || session?.role === 'admin';
  const showPortalNav = session?.role === 'admin' || session?.role === 'team';

  const branding = state?.settings.branding;
  const appDisplayName = branding?.appName || 'FutsalPro CFL';
  const headerDisplayTitle = branding?.headerTitle || appDisplayName;

  useEffect(() => {
    if (!state) return;
    document.title = `${appDisplayName} — ${state.settings.name}`;
  }, [state, appDisplayName]);

  useEffect(() => {
    if (activeTab === 'tickets' && state && !showTicketsNav) {
      setActiveTab('home');
    } else if (activeTab === 'analytics' && !canAccessAnalytics) {
      setActiveTab('home');
    } else if (activeTab === 'portal' && !showPortalNav) {
      setActiveTab('home');
    }
  }, [activeTab, state, showTicketsNav, canAccessAnalytics, showPortalNav]);

  if (loadError && !state) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full text-center space-y-3">
          <h1 className="font-display text-xl font-bold text-slate-900">Koneksi Turnamen Terputus</h1>
          <p className="text-sm text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={fetchState}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
          >
            Muat Ulang Data
          </button>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="space-y-3 text-center">
          <div className="w-8 h-8 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Memuat data Ciamis Futsal League...</p>
        </div>
      </div>
    );
  }

  const navItems: { id: NavTab; label: string; mobileLabel: string }[] = [
    { id: 'home', label: 'Beranda', mobileLabel: 'Beranda' },
    { id: 'schedule', label: 'Jadwal & Bagan', mobileLabel: 'Jadwal' },
    { id: 'gallery', label: 'Galeri', mobileLabel: 'Galeri' },
    ...(canAccessAnalytics
      ? [{ id: 'analytics' as NavTab, label: 'Analisis AI', mobileLabel: 'Analisis' }]
      : []),
    ...(showTicketsNav ? [{ id: 'tickets' as NavTab, label: 'Tiket', mobileLabel: 'Tiket' }] : []),
    ...(showPortalNav
      ? [{ id: 'portal' as NavTab, label: session?.role === 'admin' ? 'Portal Admin' : 'Portal Tim', mobileLabel: 'Portal' }]
      : []),
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 pb-16 md:pb-0">
      {/* Desktop Top Bar (3-zone strict contract) */}
      <header className="hidden md:flex sticky top-0 z-30 bg-gradient-to-r from-emerald-800 via-emerald-700 to-teal-700 text-white border-b border-emerald-900/30 shadow-sm px-6 lg:px-10 h-16 items-center justify-between gap-8 no-print">
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer"
        >
          {(branding?.headerShowLogo ?? true) && (
            branding?.headerLogoUrl ? (
              <img
                src={branding.headerLogoUrl}
                alt={headerDisplayTitle}
                className="w-9 h-9 rounded-lg object-contain bg-white/95 ring-1 ring-white/30 p-0.5 shrink-0"
              />
            ) : (
              <span
                className="w-8 h-8 rounded-lg bg-white/15 border border-white/25 text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0 shadow-xs"
              >
                {headerDisplayTitle.slice(0, 2).toUpperCase()}
              </span>
            )
          )}
          <span className="leading-tight">
            <span className="block font-display text-base lg:text-lg font-extrabold tracking-tight text-white">
              {headerDisplayTitle}
            </span>
            {branding?.appShortTagline && (
              <span className="block text-[10px] font-medium text-emerald-100/90">
                {branding.appShortTagline}
              </span>
            )}
          </span>
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium text-emerald-100/90">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                activeTab === item.id
                  ? 'text-white font-semibold border-emerald-300'
                  : 'border-transparent text-emerald-100/85 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          {session ? (
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 rounded-lg bg-emerald-950/45 hover:bg-emerald-950/65 text-white border border-white/20 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Keluar · {session.role.toUpperCase()}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-4 py-2 rounded-lg bg-white hover:bg-emerald-50 text-emerald-900 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-xs inline-flex items-center gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              Log In
            </button>
          )}
        </div>
      </header>

      {/* Mobile Compact Top Bar */}
      <header className="md:hidden sticky top-0 z-30 bg-gradient-to-r from-emerald-800 via-emerald-700 to-teal-700 text-white border-b border-emerald-900/30 shadow-sm px-3.5 h-12 flex items-center justify-between gap-2.5 no-print">
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="flex items-center gap-2 whitespace-nowrap cursor-pointer min-w-0"
        >
          {(branding?.headerShowLogo ?? true) && (
            branding?.headerLogoUrl ? (
              <img
                src={branding.headerLogoUrl}
                alt={headerDisplayTitle}
                className="w-7 h-7 rounded-md object-contain bg-white/95 ring-1 ring-white/30 p-0.5 shrink-0"
              />
            ) : (
              <span
                className="w-7 h-7 rounded-md bg-white/15 border border-white/25 text-white font-display text-[11px] font-extrabold flex items-center justify-center shrink-0"
              >
                {headerDisplayTitle.slice(0, 2).toUpperCase()}
              </span>
            )
          )}
          <span className="font-display text-sm sm:text-base font-extrabold tracking-tight text-white truncate max-w-[175px]">
            {headerDisplayTitle}
          </span>
        </button>
        {session ? (
          <button
            type="button"
            onClick={handleLogout}
            className="px-3 py-1.5 rounded-lg bg-emerald-950/45 hover:bg-emerald-950/65 text-white border border-white/20 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Keluar ({session.role.toUpperCase()})
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-900 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer shadow-xs inline-flex items-center gap-1.5"
          >
            <LogIn className="w-3.5 h-3.5" />
            Log In
          </button>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-4 md:px-6 lg:px-8 pt-3.5 sm:pt-5 md:pt-6 print:p-0 print:max-w-none">
        {activeTab === 'home' && <PublicHub state={state} onNavigate={setActiveTab} />}
        {activeTab === 'schedule' && <ScheduleAndLineupView state={state} session={session} />}
        {activeTab === 'gallery' && <GalleryView state={state} />}
        {activeTab === 'analytics' && canAccessAnalytics && (
          <AnalyticsAndAIView
            state={state}
            session={session}
            token={token}
            cloudConnected={isVerifiedAdmin}
            onOpenLogin={() => setAuthModalOpen(true)}
            onRefreshState={fetchState}
            onCloudSaveState={handleCloudAdminSaveState}
          />
        )}
        {activeTab === 'tickets' && (
          <TicketingView
            state={state}
            session={session}
            token={token}
            onOpenLogin={() => setAuthModalOpen(true)}
            onRefreshState={fetchState}
            cloudConnected={isVerifiedAdmin}
            cloudSyncing={cloudSyncing}
            onSyncToCloud={handleManualSyncToCloud}
            onCloudSaveState={handleCloudAdminSaveState}
          />
        )}
        {activeTab === 'portal' && showPortalNav && (
          <div className="space-y-3.5 sm:space-y-4">
            {session?.role === 'admin' && (
              <div className="flex items-center gap-1.5 sm:gap-2 bg-white border border-slate-200 rounded-xl p-1.5 sm:p-2 w-full sm:w-fit no-print">
                <button
                  type="button"
                  onClick={() => setPortalSubMode('admin')}
                  className={`flex-1 sm:flex-initial px-3 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    portalSubMode === 'admin' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Panel Kontrol Admin
                </button>
                <button
                  type="button"
                  onClick={() => setPortalSubMode('team')}
                  className={`flex-1 sm:flex-initial px-3 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    portalSubMode === 'team' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Kelola Portal Tim
                </button>
              </div>
            )}

            {session?.role === 'admin' && portalSubMode === 'admin' && (
              <AdminPortalView
                state={state}
                session={session}
                token={token}
                onOpenLogin={() => setAuthModalOpen(true)}
                onRefreshState={fetchState}
                cloudConnected={isVerifiedAdmin}
                cloudSyncing={cloudSyncing}
                onSyncToCloud={handleManualSyncToCloud}
                onConnectGoogleCloud={handleConnectGoogleCloud}
                onSyncAccessAccounts={handleSyncAccessAccounts}
                onCloudSaveState={handleCloudAdminSaveState}
              />
            )}

            {(session?.role === 'team' || (session?.role === 'admin' && portalSubMode === 'team')) && (
              <TeamPortalView
                state={state}
                session={session}
                token={token}
                onOpenLogin={() => setAuthModalOpen(true)}
                onRefreshState={fetchState}
              />
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white mt-8 sm:mt-12 py-5 sm:py-6 px-3.5 sm:px-4 md:px-6 lg:px-10 no-print">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-3">
            {(branding?.footerShowLogo ?? true) && (branding?.footerLogoUrl || branding?.headerLogoUrl) && (
              <img
                src={branding?.footerLogoUrl || branding?.headerLogoUrl}
                alt={appDisplayName}
                className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0"
              />
            )}
            <div className="space-y-0.5">
              <p className="font-semibold text-slate-700">
                {branding?.footerTitle || `${state.settings.name} · ${state.settings.venue}`}
              </p>
              <p className="text-[11px] text-slate-500">
                {[branding?.organizerName, branding?.footerCopyright].filter(Boolean).join(' · ') ||
                  state.settings.name}
              </p>
            </div>
          </div>

          <div className="md:text-right space-y-0.5">
            <p className="font-medium text-slate-600">
              {branding?.footerDescription || 'FutsalPro Youth Analytics & Tournament Hub'}
            </p>
            {(branding?.footerContactPhone || branding?.footerContactEmail || branding?.socialInstagram) && (
              <p className="text-[11px] text-slate-500 flex flex-wrap md:justify-end gap-x-3 gap-y-0.5">
                {branding?.footerContactPhone && <span>Telp/WA: {branding.footerContactPhone}</span>}
                {branding?.footerContactEmail && <span>Email: {branding.footerContactEmail}</span>}
                {branding?.socialInstagram && <span>IG: {branding.socialInstagram}</span>}
              </p>
            )}
          </div>
        </div>
      </footer>

      {/* Mobile Native Bottom Navigation Bar */}
      {(() => {
        const mobileNavItems = [
          { id: 'home' as NavTab, label: 'Beranda', Icon: Home },
          { id: 'schedule' as NavTab, label: 'Jadwal', Icon: Calendar },
          { id: 'gallery' as NavTab, label: 'Galeri', Icon: ImageIcon },
          ...(canAccessAnalytics
            ? [{ id: 'analytics' as NavTab, label: 'Analisis', Icon: BarChart2 }]
            : []),
          ...(showTicketsNav
            ? [{ id: 'tickets' as NavTab, label: 'Tiket', Icon: Ticket }]
            : []),
          ...(showPortalNav
            ? [{ id: 'portal' as NavTab, label: 'Portal', Icon: Users }]
            : []),
        ];
        return (
          <nav
            aria-label="Navigasi Utama Mobile"
            className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid items-center h-14 pb-safe no-print"
            style={{ gridTemplateColumns: `repeat(${mobileNavItems.length}, minmax(0, 1fr))` }}
          >
            {mobileNavItems.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-[44px] w-full px-0.5 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                    active ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2.4 : 1.8} />
                  <span className="text-[10px] font-semibold tracking-tight leading-none truncate max-w-full">
                    {label}
                  </span>
                </button>
              );
            })}
          </nav>
        );
      })()}

      {/* Access Code Login Modal */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}

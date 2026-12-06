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
  signInWithGooglePopup,
  signOutFirebase,
} from './firebase';
import {
  loadTournamentStateFromFirestore,
  seedFingerprintCache,
  subscribeTournamentFirestore,
  syncStateToFirestore,
} from './services/firestoreSync';
import type { AuthSession, PublicTournamentState } from './types';
import { PublicHub } from './components/PublicHub';
import { ScheduleAndLineupView } from './components/ScheduleAndLineupView';
import { GalleryView } from './components/GalleryView';
import { AnalyticsAndAIView } from './components/AnalyticsAndAIView';
import { TeamPortalView } from './components/TeamPortalView';
import { TicketingView } from './components/TicketingView';
import { AdminPortalView } from './components/AdminPortalView';
import { AuthModal } from './components/AuthModal';

type NavTab = 'home' | 'schedule' | 'gallery' | 'analytics' | 'tickets' | 'portal';

export default function App() {
  const [state, setState] = useState<PublicTournamentState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [portalSubMode, setPortalSubMode] = useState<'admin' | 'team'>('admin');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Bearer token held strictly in React memory
  const [token, setToken] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);

  // Firebase Cloud Auth & Sync state
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const skipNextExpressUploadRef = useRef(false);
  const lastCloudUpdatedAtRef = useRef<string>('');

  const isVerifiedAdmin = Boolean(
    authReady &&
      firebaseUser?.emailVerified &&
      firebaseUser.email?.toLowerCase().trim() === ADMIN_BOOTSTRAP_EMAIL
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Auto-restore Express Admin session on reload when Google Admin is already signed in
  useEffect(() => {
    if (!authReady || !firebaseUser?.emailVerified) return;
    if (firebaseUser.email?.toLowerCase().trim() !== ADMIN_BOOTSTRAP_EMAIL) return;
    if (token && session?.role === 'admin') return;

    let cancelled = false;
    (async () => {
      try {
        const idToken = await firebaseUser.getIdToken();
        const res = await fetch('/api/auth/firebase-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data.token && data.session) {
          setToken(data.token);
          setSession(data.session);
        }
      } catch {
        // silent restore fallback
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, token, session?.role]);

  const syncExpressFromCloud = useCallback(
    async (cloudState: PublicTournamentState, authToken: string) => {
      try {
        skipNextExpressUploadRef.current = true;
        const res = await fetch('/api/state/sync-from-cloud', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ cloudState }),
        });
        if (res.ok) {
          const data = (await res.json()) as { state?: PublicTournamentState };
          if (data.state) {
            seedFingerprintCache(data.state);
            setState(data.state);
          }
        }
      } catch (err) {
        skipNextExpressUploadRef.current = false;
        console.error('Failed to hydrate Express state from Cloud Firestore:', err);
      }
    },
    []
  );

  const fetchState = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/state', { headers });
      if (!res.ok) throw new Error('Gagal memuat data turnamen.');
      const data = (await res.json()) as PublicTournamentState;
      setState(data);
      setLoadError(null);

      if (skipNextExpressUploadRef.current) {
        skipNextExpressUploadRef.current = false;
        return;
      }

      if (isVerifiedAdmin && session?.role === 'admin') {
        lastCloudUpdatedAtRef.current = data.updatedAt;
        void syncStateToFirestore(data).catch((err) => {
          console.error('Cloud Firestore auto-sync error:', err);
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Koneksi server terganggu.');
    }
  }, [token, isVerifiedAdmin, session?.role]);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  // Load persisted Cloud Firestore state & subscribe for cross-device live sync
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const isAdminSession = isVerifiedAdmin && session?.role === 'admin' && Boolean(token);

    (async () => {
      try {
        const cloudState = await loadTournamentStateFromFirestore(isAdminSession);
        if (!active) return;

        if (cloudState) {
          seedFingerprintCache(cloudState);
          lastCloudUpdatedAtRef.current = cloudState.updatedAt;
          setState(cloudState);
          setLoadError(null);

          if (isAdminSession && token) {
            await syncExpressFromCloud(cloudState, token);
          }
        } else if (isAdminSession && token) {
          // First-time Admin cloud initialization when Firestore has no records yet
          setCloudSyncing(true);
          try {
            const res = await fetch('/api/state', {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (res.ok && active) {
              const freshData = (await res.json()) as PublicTournamentState;
              lastCloudUpdatedAtRef.current = freshData.updatedAt;
              await syncStateToFirestore(freshData, { forceAll: true });
            }
          } finally {
            if (active) setCloudSyncing(false);
          }
        }
      } catch (err) {
        console.error('Initial Cloud Firestore load error:', err);
      }
    })();

    const unsubscribe = subscribeTournamentFirestore(isAdminSession, (liveCloudState) => {
      if (!active) return;
      seedFingerprintCache(liveCloudState);
      setState(liveCloudState);
      setLoadError(null);

      if (
        isAdminSession &&
        token &&
        liveCloudState.updatedAt !== lastCloudUpdatedAtRef.current
      ) {
        lastCloudUpdatedAtRef.current = liveCloudState.updatedAt;
        void syncExpressFromCloud(liveCloudState, token);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authReady, isVerifiedAdmin, token, session?.role, syncExpressFromCloud]);

  // Real-time SSE sync within same server instance
  useEffect(() => {
    const evtSource = new EventSource('/api/stream');
    evtSource.addEventListener('state', (event) => {
      try {
        const nextState = JSON.parse((event as MessageEvent).data) as PublicTournamentState;
        if (nextState && Array.isArray(nextState.teams)) {
          setState(nextState);
          // If privileged session, re-fetch unmasked ticket view cleanly
          if (token) {
            fetchState();
          }
        }
      } catch {
        // ignore malformed frame
      }
    });
    return () => {
      evtSource.close();
    };
  }, [token, fetchState]);

  const handleManualSyncToCloud = useCallback(async () => {
    if (!token || !isVerifiedAdmin) {
      throw new Error('Masuk dengan akun Google Admin terlebih dahulu.');
    }
    setCloudSyncing(true);
    try {
      const res = await fetch('/api/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Gagal mengambil data terbaru dari server.');
      const freshData = (await res.json()) as PublicTournamentState;
      lastCloudUpdatedAtRef.current = freshData.updatedAt;
      await syncStateToFirestore(freshData, { forceAll: true });
    } finally {
      setCloudSyncing(false);
    }
  }, [token, isVerifiedAdmin]);

  const handleConnectGoogleCloud = useCallback(async () => {
    setCloudSyncing(true);
    try {
      const user = await signInWithGooglePopup();
      const idToken = await user.getIdToken();
      const res = await fetch('/api/auth/firebase-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        await signOutFirebase().catch(() => {});
        throw new Error(data.error || 'Akun Google tidak memiliki izin Admin turnamen.');
      }
      setToken(data.token);
      setSession(data.session);
    } finally {
      setCloudSyncing(false);
    }
  }, []);

  const handleAuthSuccess = (newToken: string, newSession: AuthSession) => {
    setToken(newToken);
    setSession(newSession);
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
    setToken(null);
    setSession(null);
    setActiveTab('home');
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
  const headerAccent = branding?.headerAccentColor || '#059669';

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
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 pb-20 md:pb-0">
      {/* Desktop Top Bar (3-zone strict contract) */}
      <header className="hidden md:flex sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-6 lg:px-10 h-16 items-center justify-between gap-8 no-print">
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
                className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0"
              />
            ) : (
              <span
                className="w-8 h-8 rounded-lg text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0"
                style={{ backgroundColor: headerAccent }}
              >
                {headerDisplayTitle.slice(0, 2).toUpperCase()}
              </span>
            )
          )}
          <span className="leading-tight">
            <span className="block font-display text-base lg:text-lg font-extrabold tracking-tight text-slate-900">
              {headerDisplayTitle}
            </span>
            {branding?.appShortTagline && (
              <span className="block text-[10px] font-medium text-slate-500">
                {branding.appShortTagline}
              </span>
            )}
          </span>
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                activeTab === item.id
                  ? 'text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
              style={activeTab === item.id ? { borderBottomColor: headerAccent } : undefined}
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
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Keluar · {session.role.toUpperCase()}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-4 py-2 rounded-lg text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-opacity hover:opacity-90 inline-flex items-center gap-1.5"
              style={{ backgroundColor: headerAccent }}
            >
              <LogIn className="w-3.5 h-3.5" />
              Log In
            </button>
          )}
        </div>
      </header>

      {/* Mobile Compact Top Bar */}
      <header className="md:hidden sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 h-13 flex items-center justify-between gap-3 no-print">
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer min-w-0"
        >
          {(branding?.headerShowLogo ?? true) && (
            branding?.headerLogoUrl ? (
              <img
                src={branding.headerLogoUrl}
                alt={headerDisplayTitle}
                className="w-7 h-7 rounded-md object-contain bg-white border border-slate-200 p-0.5 shrink-0"
              />
            ) : (
              <span
                className="w-7 h-7 rounded-md text-white font-display text-[11px] font-extrabold flex items-center justify-center shrink-0"
                style={{ backgroundColor: headerAccent }}
              >
                {headerDisplayTitle.slice(0, 2).toUpperCase()}
              </span>
            )
          )}
          <span className="font-display text-base font-extrabold tracking-tight text-slate-900 truncate max-w-[180px]">
            {headerDisplayTitle}
          </span>
        </button>
        {session ? (
          <button
            type="button"
            onClick={handleLogout}
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Keluar ({session.role.toUpperCase()})
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="px-3 py-1.5 rounded-lg text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            style={{ backgroundColor: headerAccent }}
          >
            <LogIn className="w-3.5 h-3.5" />
            Log In
          </button>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 md:px-6 lg:px-8 pt-6 print:p-0 print:max-w-none">
        {activeTab === 'home' && <PublicHub state={state} onNavigate={setActiveTab} />}
        {activeTab === 'schedule' && <ScheduleAndLineupView state={state} />}
        {activeTab === 'gallery' && <GalleryView state={state} />}
        {activeTab === 'analytics' && canAccessAnalytics && (
          <AnalyticsAndAIView
            state={state}
            session={session}
            token={token}
            onOpenLogin={() => setAuthModalOpen(true)}
            onRefreshState={fetchState}
          />
        )}
        {activeTab === 'tickets' && (
          <TicketingView
            state={state}
            session={session}
            token={token}
            onOpenLogin={() => setAuthModalOpen(true)}
            onRefreshState={fetchState}
          />
        )}
        {activeTab === 'portal' && showPortalNav && (
          <div className="space-y-4">
            {session?.role === 'admin' && (
              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl p-2 w-fit no-print">
                <button
                  type="button"
                  onClick={() => setPortalSubMode('admin')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    portalSubMode === 'admin' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Panel Kontrol Admin
                </button>
                <button
                  type="button"
                  onClick={() => setPortalSubMode('team')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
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
      <footer className="border-t border-slate-200 bg-white mt-12 py-6 px-4 md:px-6 lg:px-10 no-print">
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
            className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid items-center h-16 pb-safe no-print"
            style={{ gridTemplateColumns: `repeat(${mobileNavItems.length}, minmax(0, 1fr))` }}
          >
            {mobileNavItems.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-[44px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                    active ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.8} />
                  <span className="text-[10px] font-semibold tracking-tight leading-none">{label}</span>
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

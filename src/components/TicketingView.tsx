import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Lock,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  Ticket as TicketIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AuthSession,
  PublicTournamentState,
  Ticket,
  TicketBgTemplate,
  TicketShape,
  TicketShapeStyle,
} from '../types';
import { formatRupiah, resizeImageFileToDataUrl } from '../utils/tournament';
import { downloadTicketsA4Pdf } from '../utils/ticketPdf';
import emeraldCourtBgUrl from '../assets/images/ticket_bg_template_1796537834658.jpg';
import { QrCodeSvg } from './QrCodeSvg';
import { QrCameraScanner } from './QrCameraScanner';
import { isApiUnavailableError, isCloudDirectToken, safeReadJson } from '../utils/api';

interface PublicTicketPackage {
  key: string;
  matchId: string;
  matchLabel: string;
  matchDate: string;
  category: string;
  price: number;
  availableCount: number;
  totalCount: number;
}

const MY_ONLINE_TICKETS_KEY = 'cfl_my_online_tickets_v1';

interface TicketingViewProps {
  state: PublicTournamentState;
  session: AuthSession | null;
  token: string | null;
  onOpenLogin: () => void;
  onRefreshState: () => void | Promise<void>;
  cloudConnected?: boolean;
  cloudSyncing?: boolean;
  onSyncToCloud?: () => Promise<void>;
  onCloudSaveState?: (nextState: PublicTournamentState) => Promise<void>;
}

type MatchTargetMode = 'ALL_PASS' | 'PER_MATCH' | string;
type CategoryPreset = 'Reguler' | 'VIP Tribun' | 'Tiket Terusan' | 'Kustom';

export const TicketingView: React.FC<TicketingViewProps> = ({
  state,
  session,
  token,
  onOpenLogin,
  onRefreshState,
  cloudConnected = false,
  cloudSyncing = false,
  onSyncToCloud,
  onCloudSaveState,
}) => {
  const isStaff = session?.role === 'admin' || session?.role === 'ticketing';
  const isAdmin = session?.role === 'admin';

  const [tab, setTab] = useState<'sales' | 'print_a4'>('sales');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | Ticket['status']>('all');
  const [scanCode, setScanCode] = useState('');
  const [isCheckingIn, setIsCheckingIn] = useState(false);
  const [scanResult, setScanResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Sell modal
  const [sellingTicket, setSellingTicket] = useState<Ticket | null>(null);
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');

  // QR preview modal
  const [previewTicket, setPreviewTicket] = useState<Ticket | null>(null);

  // Generate batch form
  const [genMatchTarget, setGenMatchTarget] = useState<MatchTargetMode>(
    state.matches[0]?.id ?? 'ALL_PASS'
  );
  const [genCategoryPreset, setGenCategoryPreset] = useState<CategoryPreset>('Reguler');
  const [customCategoryName, setCustomCategoryName] = useState<string>('Terusan Turnamen');
  const [genCustomPrice, setGenCustomPrice] = useState<string>(
    String(state.settings.ticketPriceRegular)
  );
  const [genQty, setGenQty] = useState<number>(20);
  const [isGenerating, setIsGenerating] = useState(false);

  // Delete confirmations (inline, zero window.confirm)
  const [confirmDeleteTicketId, setConfirmDeleteTicketId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<'available' | 'all' | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Print / PDF A4 range
  const [selectedPrintPage, setSelectedPrintPage] = useState<number>(1);
  const [printAllPages, setPrintAllPages] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [mobileTicketLimit, setMobileTicketLimit] = useState<number>(40);
  const [isSyncingTickets, setIsSyncingTickets] = useState<boolean>(false);

  // Design state (admin & ticketing)
  const makeDefaultShapeStyle = (
    shape: TicketShape,
    td = state.settings.ticketDesign
  ): TicketShapeStyle => {
    if (shape === 'wristband') {
      return (
        td.wristbandDesign ?? {
          bgTemplate: 'slate_night',
          customBgDataUrl: '',
          accentColor: td.accentColor || '#34d399',
          textColor: td.textColor || '#ffffff',
        }
      );
    }
    return (
      td.standardDesign ?? {
        bgTemplate: td.bgTemplate || 'emerald_court',
        customBgDataUrl: td.customBgDataUrl || '',
        accentColor: td.accentColor || '#10b981',
        textColor: td.textColor || '#ffffff',
      }
    );
  };

  const [ticketShape, setTicketShape] = useState<TicketShape>(
    state.settings.ticketDesign.ticketShape ?? 'standard'
  );
  const [standardDesign, setStandardDesign] = useState<TicketShapeStyle>(() =>
    makeDefaultShapeStyle('standard')
  );
  const [wristbandDesign, setWristbandDesign] = useState<TicketShapeStyle>(() =>
    makeDefaultShapeStyle('wristband')
  );
  const [organizerLabel, setOrganizerLabel] = useState<string>(
    state.settings.ticketDesign.organizerLabel || 'PANITIA RESMI'
  );
  const [showPriceOnTicket, setShowPriceOnTicket] = useState<boolean>(
    state.settings.ticketDesign.showPriceOnTicket ?? true
  );
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Public online ticketing state
  const [publicSearch, setPublicSearch] = useState('');
  const [publicOnlyAvailable, setPublicOnlyAvailable] = useState(false);
  const [buyingPkg, setBuyingPkg] = useState<PublicTicketPackage | null>(null);
  const [publicBuyQty, setPublicBuyQty] = useState(1);
  const [publicBuyerName, setPublicBuyerName] = useState('');
  const [publicBuyerPhone, setPublicBuyerPhone] = useState('');
  const [publicBuying, setPublicBuying] = useState(false);
  const [publicBuyError, setPublicBuyError] = useState<string | null>(null);
  const [purchasedReceiptTickets, setPurchasedReceiptTickets] = useState<Ticket[] | null>(null);
  const [myOnlineTickets, setMyOnlineTickets] = useState<Ticket[]>(() => {
    try {
      const raw = localStorage.getItem(MY_ONLINE_TICKETS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as Ticket[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(MY_ONLINE_TICKETS_KEY, JSON.stringify(myOnlineTickets));
    } catch {
      // ignore storage quota issues
    }
  }, [myOnlineTickets]);

  useEffect(() => {
    const td = state.settings.ticketDesign;
    setTicketShape(td.ticketShape ?? 'standard');
    setStandardDesign(makeDefaultShapeStyle('standard', td));
    setWristbandDesign(makeDefaultShapeStyle('wristband', td));
    setOrganizerLabel(td.organizerLabel || 'PANITIA RESMI');
    setShowPriceOnTicket(td.showPriceOnTicket ?? true);
  }, [state.settings.ticketDesign]);

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);

  const publicTicketPackages = useMemo<PublicTicketPackage[]>(() => {
    const map = new Map<string, PublicTicketPackage>();
    for (const t of state.tickets) {
      const key = `${t.matchId}::${t.category}::${t.price}`;
      let pkg = map.get(key);
      if (!pkg) {
        pkg = {
          key,
          matchId: t.matchId,
          matchLabel: t.matchLabel,
          matchDate: t.matchDate,
          category: t.category,
          price: t.price,
          availableCount: 0,
          totalCount: 0,
        };
        map.set(key, pkg);
      }
      pkg.totalCount += 1;
      if (t.status === 'available') pkg.availableCount += 1;
    }
    return Array.from(map.values()).sort((a, b) => {
      if ((a.availableCount > 0) !== (b.availableCount > 0)) {
        return a.availableCount > 0 ? -1 : 1;
      }
      if (a.matchId === 'ALL_MATCHES' && b.matchId !== 'ALL_MATCHES') return -1;
      if (b.matchId === 'ALL_MATCHES' && a.matchId !== 'ALL_MATCHES') return 1;
      return a.matchDate.localeCompare(b.matchDate);
    });
  }, [state.tickets]);

  const filteredPublicPackages = useMemo(() => {
    return publicTicketPackages.filter((pkg) => {
      if (publicOnlyAvailable && pkg.availableCount === 0) return false;
      if (publicSearch.trim()) {
        const q = publicSearch.toLowerCase();
        return (
          pkg.matchLabel.toLowerCase().includes(q) ||
          pkg.category.toLowerCase().includes(q) ||
          pkg.matchDate.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [publicTicketPackages, publicOnlyAvailable, publicSearch]);

  // Keep default match selection valid when matches change
  useEffect(() => {
    if (
      genMatchTarget !== 'ALL_PASS' &&
      genMatchTarget !== 'PER_MATCH' &&
      !state.matches.some((m) => m.id === genMatchTarget)
    ) {
      setGenMatchTarget(state.matches[0]?.id ?? 'ALL_PASS');
    }
  }, [state.matches, genMatchTarget]);

  const handleCategoryPresetChange = (preset: CategoryPreset) => {
    setGenCategoryPreset(preset);
    if (preset === 'Reguler') {
      setGenCustomPrice(String(state.settings.ticketPriceRegular));
    } else if (preset === 'VIP Tribun') {
      setGenCustomPrice(String(state.settings.ticketPriceVIP));
    } else if (preset === 'Tiket Terusan') {
      setGenCustomPrice(String(state.settings.ticketPriceVIP * 2));
    }
  };

  const resolvedCategory =
    genCategoryPreset === 'Kustom'
      ? customCategoryName.trim() || 'Kustom'
      : genCategoryPreset;

  const filteredTickets = useMemo(() => {
    return state.tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          t.code.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          (t.buyerName && t.buyerName.toLowerCase().includes(q)) ||
          t.matchLabel.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [state.tickets, statusFilter, searchQuery]);

  const stats = useMemo(() => {
    const available = state.tickets.filter((t) => t.status === 'available').length;
    const sold = state.tickets.filter((t) => t.status === 'sold').length;
    const checkedIn = state.tickets.filter((t) => t.status === 'checked_in').length;
    const revenue = state.tickets
      .filter((t) => t.status !== 'available')
      .reduce((acc, t) => acc + t.price, 0);
    return { available, sold, checkedIn, revenue };
  }, [state.tickets]);

  // Group into pages (20 standard cards/page or 10 wristband strips/page)
  const ticketsPerPage = ticketShape === 'wristband' ? 10 : 20;
  const ticketPages = useMemo(() => {
    const pages: Ticket[][] = [];
    for (let i = 0; i < state.tickets.length; i += ticketsPerPage) {
      pages.push(state.tickets.slice(i, i + ticketsPerPage));
    }
    return pages;
  }, [state.tickets, ticketsPerPage]);

  const safeSelectedPage = Math.max(1, Math.min(selectedPrintPage, Math.max(1, ticketPages.length)));

  const pagesToRender = useMemo(() => {
    if (printAllPages) return ticketPages;
    const p = ticketPages[safeSelectedPage - 1];
    return p ? [p] : [];
  }, [ticketPages, safeSelectedPage, printAllPages]);

  const canUseCloudFallback = Boolean(cloudConnected && onCloudSaveState);

  const handleSyncTickets = useCallback(async () => {
    if (isSyncingTickets) return;
    setIsSyncingTickets(true);
    setFeedback(null);
    try {
      const hasUnmaskedTickets = state.tickets.some((t) => t.code && !t.code.includes('•'));
      if (cloudConnected && onSyncToCloud && hasUnmaskedTickets) {
        await onSyncToCloud();
      } else if (!isCloudDirectToken(token)) {
        await fetch('/api/state/pull-cloud', {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }).catch(() => {});
      }
      await Promise.resolve(onRefreshState());
      setFeedback({
        ok: true,
        msg: 'Daftar tiket berhasil disinkronkan untuk semua perangkat (Web, Tablet, dan HP).',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal menyinkronkan tiket.',
      });
    } finally {
      setIsSyncingTickets(false);
    }
  }, [isSyncingTickets, state.tickets, cloudConnected, onSyncToCloud, token, onRefreshState]);

  const submitCheckIn = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim().toUpperCase();
      if (!token || !code) return;
      setIsCheckingIn(true);
      setScanResult(null);

      const fallbackCheckIn = async () => {
        if (!canUseCloudFallback || !onCloudSaveState) {
          throw new Error('Server API tidak aktif. Hubungkan akun Google Admin untuk Check-In.');
        }
        const target = state.tickets.find((t) => t.code.toUpperCase() === code);
        if (!target) {
          throw new Error(`QR Code "${code}" tidak terdaftar dalam sistem CFL.`);
        }
        if (target.status === 'checked_in') {
          throw new Error(`Tiket ${target.code} sudah digunakan untuk check-in.`);
        }
        const nowIso = new Date().toISOString();
        const updatedTickets = state.tickets.map((t) =>
          t.id === target.id
            ? {
                ...t,
                buyerName: t.buyerName || 'Penonton On-The-Spot',
                soldAt: t.soldAt || nowIso,
                status: 'checked_in' as const,
                checkedInAt: nowIso,
              }
            : t
        );
        await onCloudSaveState({ ...state, tickets: updatedTickets });
        setScanResult({
          ok: true,
          msg: `CHECK-IN BERHASIL: ${target.code} (${target.category}) — ${target.buyerName || 'Penonton On-The-Spot'}`,
        });
        setScanCode('');
      };

      try {
        if (isCloudDirectToken(token)) {
          await fallbackCheckIn();
          return;
        }
        const res = await fetch('/api/tickets/checkin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ code }),
        });
        if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
          const clonedText = await res.clone().text().catch(() => '');
          if (!clonedText.includes('tidak terdaftar')) {
            await fallbackCheckIn();
            return;
          }
        }
        const data = await safeReadJson<{
          error?: string;
          ticket?: { code: string; category: string; buyerName: string };
        }>(res);
        if (!res.ok || !data.ticket) {
          setScanResult({ ok: false, msg: data.error || 'Verifikasi QR Code gagal.' });
          return;
        }
        setScanResult({
          ok: true,
          msg: `CHECK-IN BERHASIL: ${data.ticket.code} (${data.ticket.category}) — ${data.ticket.buyerName}`,
        });
        setScanCode('');
        onRefreshState();
      } catch (err) {
        if (isApiUnavailableError(err) && canUseCloudFallback) {
          try {
            await fallbackCheckIn();
            return;
          } catch (cloudErr) {
            setScanResult({
              ok: false,
              msg: cloudErr instanceof Error ? cloudErr.message : 'Verifikasi QR Code gagal.',
            });
            return;
          }
        }
        setScanResult({
          ok: false,
          msg: err instanceof Error ? err.message : 'Gagal terhubung ke server saat validasi QR.',
        });
      } finally {
        setIsCheckingIn(false);
      }
    },
    [token, onRefreshState, canUseCloudFallback, onCloudSaveState, state]
  );

  const handleCheckInForm = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCheckIn(scanCode);
  };

  const handleCameraDetected = useCallback(
    (code: string) => {
      setScanCode(code);
      void submitCheckIn(code);
    },
    [submitCheckIn]
  );

  const handleSellTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !sellingTicket) return;

    const fallbackSell = async () => {
      if (!canUseCloudFallback || !onCloudSaveState) {
        throw new Error('Server API tidak aktif. Hubungkan Google Admin untuk menyimpan penjualan.');
      }
      const cleanName = buyerName.trim().slice(0, 80);
      const cleanPhone = buyerPhone.trim().slice(0, 30);
      if (!cleanName) throw new Error('Nama pembeli tiket wajib diisi.');
      const nowIso = new Date().toISOString();
      const nextTickets = state.tickets.map((t) =>
        t.id === sellingTicket.id
          ? {
              ...t,
              status: 'sold' as const,
              buyerName: cleanName,
              buyerPhone: cleanPhone,
              soldAt: nowIso,
              soldBy: session?.label || 'Admin Turnamen',
            }
          : t
      );
      await onCloudSaveState({ ...state, tickets: nextTickets });
      setFeedback({
        ok: true,
        msg: `Tiket ${sellingTicket.code} berhasil terjual kepada ${cleanName}.`,
      });
      setSellingTicket(null);
      setBuyerName('');
      setBuyerPhone('');
    };

    try {
      if (isCloudDirectToken(token)) {
        await fallbackSell();
        return;
      }
      const res = await fetch(`/api/tickets/${sellingTicket.id}/sell`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ buyerName, buyerPhone }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        const clonedText = await res.clone().text().catch(() => '');
        if (!clonedText.includes('Tiket tidak ditemukan')) {
          await fallbackSell();
          return;
        }
      }
      const data = await safeReadJson<{
        error?: string;
        ticket?: { code: string; buyerName: string };
      }>(res);
      if (!res.ok || !data.ticket) {
        setFeedback({ ok: false, msg: data.error || 'Gagal menjual tiket.' });
        return;
      }
      setFeedback({
        ok: true,
        msg: `Tiket ${data.ticket.code} berhasil terjual kepada ${data.ticket.buyerName}.`,
      });
      setSellingTicket(null);
      setBuyerName('');
      setBuyerPhone('');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        try {
          await fallbackSell();
          return;
        } catch (cloudErr) {
          setFeedback({
            ok: false,
            msg: cloudErr instanceof Error ? cloudErr.message : 'Gagal menjual tiket.',
          });
          return;
        }
      }
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menjual tiket.' });
    }
  };

  const handleGenerateBatch = async () => {
    if (!token) return;
    const matchScope =
      genMatchTarget === 'ALL_PASS'
        ? 'all_pass'
        : genMatchTarget === 'PER_MATCH'
        ? 'per_match'
        : 'single';
    const parsedPrice = genCustomPrice.trim() === '' ? undefined : Number(genCustomPrice);

    setIsGenerating(true);
    setFeedback(null);

    const fallbackGenerate = async () => {
      if (!canUseCloudFallback || !onCloudSaveState) {
        throw new Error('Server API tidak aktif. Hubungkan akun Google Admin untuk membuat batch tiket.');
      }
      const qty = Math.max(1, Math.min(200, Math.round(Number(genQty) || 20)));
      const price =
        parsedPrice !== undefined && Number.isFinite(parsedPrice)
          ? Math.round(Math.max(0, Math.min(10_000_000, parsedPrice)))
          : resolvedCategory === 'VIP Tribun'
          ? state.settings.ticketPriceVIP
          : state.settings.ticketPriceRegular;

      let maxSeq = 0;
      const usedCodes = new Set<string>();
      for (const t of state.tickets) {
        usedCodes.add(t.code.toUpperCase());
        const m = /^CFL26-(\d+)/i.exec(t.code.trim());
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
        }
      }
      let seq = maxSeq + 1;
      const alloc = () => {
        let c = '';
        let s = '';
        do {
          s = String(seq).padStart(4, '0');
          c = `CFL26-${s}`;
          seq += 1;
        } while (usedCodes.has(c));
        usedCodes.add(c);
        return { code: c, seqStr: s };
      };

      const created: Ticket[] = [];
      if (matchScope === 'all_pass') {
        const seasonDate = state.settings.scheduleStartDate
          ? `${state.settings.scheduleStartDate} · All Match`
          : state.settings.season || 'Full Turnamen';
        for (let i = 0; i < qty; i++) {
          const { code, seqStr } = alloc();
          created.push({
            id: `tkt-${seqStr}-${Math.random().toString(36).slice(2, 6)}`,
            code,
            matchId: 'ALL_MATCHES',
            matchLabel: 'Semua Pertandingan (Tiket Terusan)',
            matchDate: seasonDate,
            category: resolvedCategory,
            price,
            status: 'available',
          });
        }
      } else if (matchScope === 'per_match') {
        for (const match of state.matches) {
          const home = teamMap.get(match.homeTeamId);
          const away = teamMap.get(match.awayTeamId);
          for (let i = 0; i < qty; i++) {
            const { code, seqStr } = alloc();
            created.push({
              id: `tkt-${seqStr}-${Math.random().toString(36).slice(2, 6)}`,
              code,
              matchId: match.id,
              matchLabel: `${match.roundLabel} · ${home?.shortName ?? 'HOME'} vs ${away?.shortName ?? 'AWAY'}`,
              matchDate: `${match.date} · ${match.time}`,
              category: resolvedCategory,
              price,
              status: 'available',
            });
          }
        }
      } else {
        const match = state.matches.find((m) => m.id === genMatchTarget);
        if (!match) throw new Error('Pertandingan tujuan tiket tidak ditemukan.');
        const home = teamMap.get(match.homeTeamId);
        const away = teamMap.get(match.awayTeamId);
        for (let i = 0; i < qty; i++) {
          const { code, seqStr } = alloc();
          created.push({
            id: `tkt-${seqStr}-${Math.random().toString(36).slice(2, 6)}`,
            code,
            matchId: match.id,
            matchLabel: `${match.roundLabel} · ${home?.shortName ?? 'HOME'} vs ${away?.shortName ?? 'AWAY'}`,
            matchDate: `${match.date} · ${match.time}`,
            category: resolvedCategory,
            price,
            status: 'available',
          });
        }
      }

      const existingClean = state.tickets.filter((t) => t.code && !t.code.includes('•'));
      await onCloudSaveState({ ...state, tickets: [...existingClean, ...created] });
      setFeedback({
        ok: true,
        msg: `${created.length} tiket baru (${resolvedCategory} · ${formatRupiah(price)}) berhasil dibuat & disinkronkan ke Cloud.`,
      });
    };

    try {
      if (isCloudDirectToken(token)) {
        await fallbackGenerate();
        return;
      }
      const res = await fetch('/api/tickets/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          matchId: genMatchTarget,
          matchScope,
          category: resolvedCategory,
          customPrice: parsedPrice,
          quantity: genQty,
        }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await fallbackGenerate();
        return;
      }
      const data = await safeReadJson<{ error?: string; createdCount?: number }>(res);
      if (!res.ok) {
        setFeedback({ ok: false, msg: data.error || 'Gagal membuat batch tiket.' });
        return;
      }
      setFeedback({
        ok: true,
        msg: `${data.createdCount ?? 0} tiket baru dengan QR Code otomatis (${resolvedCategory} · ${formatRupiah(
          Number.isFinite(parsedPrice) ? Number(parsedPrice) : 0
        )}) berhasil dibuat.`,
      });
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        try {
          await fallbackGenerate();
          return;
        } catch (cloudErr) {
          setFeedback({
            ok: false,
            msg: cloudErr instanceof Error ? cloudErr.message : 'Gagal membuat batch tiket.',
          });
          return;
        }
      }
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : 'Gagal membuat batch tiket.' });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDeleteSingleTicket = async (ticketId: string) => {
    if (!token) return;
    setIsDeleting(true);
    setFeedback(null);

    const fallbackDeleteSingle = async () => {
      if (!canUseCloudFallback || !onCloudSaveState) {
        throw new Error('Server API tidak aktif. Hubungkan akun Google Admin untuk menghapus tiket.');
      }
      const target = state.tickets.find((t) => t.id === ticketId);
      await onCloudSaveState({
        ...state,
        tickets: state.tickets.filter((t) => t.id !== ticketId),
      });
      setConfirmDeleteTicketId(null);
      setFeedback({ ok: true, msg: `Tiket ${target?.code ?? ''} berhasil dihapus.` });
    };

    try {
      if (isCloudDirectToken(token)) {
        await fallbackDeleteSingle();
        return;
      }
      const res = await fetch(`/api/tickets/${ticketId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        const clonedText = await res.clone().text().catch(() => '');
        if (!clonedText.includes('Tiket tidak ditemukan')) {
          await fallbackDeleteSingle();
          return;
        }
      }
      const data = await safeReadJson<{ error?: string; deletedCode?: string }>(res);
      if (!res.ok) {
        setFeedback({ ok: false, msg: data.error || 'Gagal menghapus tiket.' });
        return;
      }
      setConfirmDeleteTicketId(null);
      setFeedback({ ok: true, msg: `Tiket ${data.deletedCode ?? ''} berhasil dihapus.` });
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        try {
          await fallbackDeleteSingle();
          return;
        } catch (cloudErr) {
          setFeedback({
            ok: false,
            msg: cloudErr instanceof Error ? cloudErr.message : 'Gagal menghapus tiket.',
          });
          return;
        }
      }
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menghapus tiket.' });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkDeleteTickets = async (scope: 'available' | 'all') => {
    if (!token) return;
    setIsDeleting(true);
    setFeedback(null);

    const fallbackBulkDelete = async () => {
      if (!canUseCloudFallback || !onCloudSaveState) {
        throw new Error('Server API tidak aktif. Hubungkan akun Google Admin untuk menghapus tiket.');
      }
      const nextTickets =
        scope === 'all' ? [] : state.tickets.filter((t) => t.status !== 'available');
      const deletedCount = state.tickets.length - nextTickets.length;
      await onCloudSaveState({ ...state, tickets: nextTickets });
      setConfirmBulkDelete(null);
      setFeedback({ ok: true, msg: `${deletedCount} tiket berhasil dihapus dari daftar.` });
    };

    try {
      if (isCloudDirectToken(token)) {
        await fallbackBulkDelete();
        return;
      }
      const res = await fetch(`/api/tickets?scope=${scope}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await fallbackBulkDelete();
        return;
      }
      const data = await safeReadJson<{ error?: string; deletedCount?: number }>(res);
      if (!res.ok) {
        setFeedback({ ok: false, msg: data.error || 'Gagal menghapus batch tiket.' });
        return;
      }
      setConfirmBulkDelete(null);
      setFeedback({
        ok: true,
        msg: `${data.deletedCount ?? 0} tiket berhasil dihapus dari daftar.`,
      });
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        try {
          await fallbackBulkDelete();
          return;
        } catch (cloudErr) {
          setFeedback({
            ok: false,
            msg: cloudErr instanceof Error ? cloudErr.message : 'Gagal menghapus batch tiket.',
          });
          return;
        }
      }
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menghapus batch tiket.' });
    } finally {
      setIsDeleting(false);
    }
  };

  const activeDesign = ticketShape === 'wristband' ? wristbandDesign : standardDesign;

  const updateActiveDesign = (patch: Partial<TicketShapeStyle>) => {
    if (ticketShape === 'wristband') {
      setWristbandDesign((prev) => ({ ...prev, ...patch }));
    } else {
      setStandardDesign((prev) => ({ ...prev, ...patch }));
    }
  };

  const handleUploadCustomBg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await resizeImageFileToDataUrl(file, ticketShape === 'wristband' ? 1200 : 900);
      updateActiveDesign({ customBgDataUrl: url, bgTemplate: 'custom' });
      setFeedback({
        ok: true,
        msg: `Background kustom untuk ${ticketShape === 'wristband' ? 'Tiket Gelang' : 'Tiket Standar'} dimuat. Klik Simpan Pengaturan untuk menyimpan permanen.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal memuat gambar background kustom.',
      });
    }
  };

  const handleSaveTicketDesign = async (override?: {
    showPrice?: boolean;
    shape?: TicketShape;
  }) => {
    if (!token) return;
    const nextShape = override?.shape ?? ticketShape;
    const nextShowPrice = override?.showPrice ?? showPriceOnTicket;
    const activeForSave = nextShape === 'wristband' ? wristbandDesign : standardDesign;

    const fallbackSaveDesign = async () => {
      if (!canUseCloudFallback || !onCloudSaveState) {
        throw new Error('Server API tidak aktif. Hubungkan akun Google Admin untuk menyimpan desain.');
      }
      await onCloudSaveState({
        ...state,
        settings: {
          ...state.settings,
          ticketDesign: {
            ...state.settings.ticketDesign,
            ticketShape: nextShape,
            bgTemplate: activeForSave.bgTemplate,
            customBgDataUrl: activeForSave.customBgDataUrl ?? '',
            accentColor: activeForSave.accentColor,
            textColor: activeForSave.textColor,
            organizerLabel,
            standardDesign,
            wristbandDesign,
            showPriceOnTicket: nextShowPrice,
          },
        },
      });
      setFeedback({
        ok: true,
        msg: `Desain ${nextShape === 'wristband' ? 'Tiket Gelang (10/Hal A4)' : 'Tiket Standar (20/Hal A4)'} berhasil disimpan ke Cloud.`,
      });
    };

    try {
      if (isCloudDirectToken(token)) {
        await fallbackSaveDesign();
        return;
      }
      const res = await fetch('/api/tickets/design', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ticketShape: nextShape,
          bgTemplate: activeForSave.bgTemplate,
          customBgDataUrl: activeForSave.customBgDataUrl ?? '',
          accentColor: activeForSave.accentColor,
          textColor: activeForSave.textColor,
          organizerLabel,
          standardDesign,
          wristbandDesign,
          showPriceOnTicket: nextShowPrice,
        }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await fallbackSaveDesign();
        return;
      }
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setFeedback({ ok: false, msg: data.error || 'Gagal menyimpan desain tiket.' });
        return;
      }
      setFeedback({
        ok: true,
        msg: `Desain ${nextShape === 'wristband' ? 'Tiket Gelang (10/Hal A4)' : 'Tiket Standar (20/Hal A4)'} berhasil diperbarui.`,
      });
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        try {
          await fallbackSaveDesign();
          return;
        } catch (cloudErr) {
          setFeedback({
            ok: false,
            msg: cloudErr instanceof Error ? cloudErr.message : 'Gagal menyimpan desain tiket.',
          });
          return;
        }
      }
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menyimpan desain tiket.' });
    }
  };

  const handleDownloadA4Pdf = async () => {
    if (pagesToRender.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    setFeedback(null);
    try {
      const styleForPdf = ticketShape === 'wristband' ? wristbandDesign : standardDesign;
      const shapeTag = ticketShape === 'wristband' ? 'Gelang' : 'Standar';
      const pageSuffix = printAllPages ? 'Semua-Hal' : `Hal-${safeSelectedPage}`;
      await downloadTicketsA4Pdf({
        pages: pagesToRender,
        ticketShape,
        design: styleForPdf,
        organizerLabel,
        tournamentName: state.settings.name,
        showPriceOnTicket,
        fileName: `Tiket-${shapeTag}-A4-${pageSuffix}.pdf`,
      });
      setFeedback({
        ok: true,
        msg: `File PDF tiket ${shapeTag} (${pagesToRender.length} halaman A4) berhasil diunduh.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal membuat file PDF tiket A4.',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleTogglePublicVisibility = async () => {
    if (!token || togglingVisibility) return;
    const nextVisible = !state.settings.ticketingEnabled;
    setTogglingVisibility(true);
    setFeedback(null);

    const fallbackToggleVis = async () => {
      if (!canUseCloudFallback || !onCloudSaveState) {
        throw new Error('Server API tidak aktif. Hubungkan akun Google Admin untuk mengubah visibilitas.');
      }
      await onCloudSaveState({
        ...state,
        settings: { ...state.settings, ticketingEnabled: nextVisible },
      });
      setFeedback({
        ok: true,
        msg: nextVisible
          ? 'Halaman Tiket sekarang DITAMPILKAN kembali di menu publik.'
          : 'Halaman Tiket sekarang DISEMBUNYIKAN dari menu publik (hanya Admin & Petugas Tiket yang dapat mengakses).',
      });
    };

    try {
      if (isCloudDirectToken(token)) {
        await fallbackToggleVis();
        return;
      }
      const res = await fetch('/api/tickets/visibility', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ticketingEnabled: nextVisible }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await fallbackToggleVis();
        return;
      }
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setFeedback({ ok: false, msg: data.error || 'Gagal mengubah visibilitas halaman tiket.' });
        return;
      }
      setFeedback({
        ok: true,
        msg: nextVisible
          ? 'Halaman Tiket sekarang DITAMPILKAN kembali di menu publik.'
          : 'Halaman Tiket sekarang DISEMBUNYIKAN dari menu publik (hanya Admin & Petugas Tiket yang dapat mengakses).',
      });
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        try {
          await fallbackToggleVis();
          return;
        } catch (cloudErr) {
          setFeedback({
            ok: false,
            msg: cloudErr instanceof Error ? cloudErr.message : 'Gagal mengubah visibilitas halaman tiket.',
          });
          return;
        }
      }
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal mengubah visibilitas halaman tiket.',
      });
    } finally {
      setTogglingVisibility(false);
    }
  };

  const handleOpenPublicBuy = (pkg: PublicTicketPackage) => {
    setBuyingPkg(pkg);
    setPublicBuyQty(1);
    setPublicBuyError(null);
  };

  const handlePublicBuySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buyingPkg || publicBuying) return;
    setPublicBuying(true);
    setPublicBuyError(null);
    try {
      const res = await fetch('/api/tickets/public-buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchId: buyingPkg.matchId,
          category: buyingPkg.category,
          price: buyingPkg.price,
          quantity: publicBuyQty,
          buyerName: publicBuyerName,
          buyerPhone: publicBuyerPhone,
        }),
      });
      const data = await safeReadJson<{ error?: string; tickets?: Ticket[] }>(res);
      if (!res.ok) {
        setPublicBuyError(data.error || 'Pembelian tiket gagal.');
        return;
      }
      const bought = data.tickets ?? [];
      if (bought.length > 0) {
        setMyOnlineTickets((prev) => [...bought, ...prev]);
        setPurchasedReceiptTickets(bought);
      }
      setBuyingPkg(null);
      setPublicBuyerName('');
      setPublicBuyerPhone('');
      onRefreshState();
    } catch (err) {
      setPublicBuyError(
        err instanceof Error ? err.message : 'Gagal terhubung ke server. Silakan coba lagi.'
      );
    } finally {
      setPublicBuying(false);
    }
  };

  const handleDownloadETicketPng = async (ticket: Ticket) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 560;
      canvas.height = 760;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Card background
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Header accent
      ctx.fillStyle = '#059669';
      ctx.fillRect(0, 0, canvas.width, 150);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(state.settings.name.toUpperCase(), 32, 46);

      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(ticket.matchLabel.slice(0, 34), 32, 88);

      ctx.fillStyle = '#d1fae5';
      ctx.font = '16px monospace';
      ctx.fillText(`${ticket.matchDate} · ${ticket.category}`, 32, 124);

      // White QR container
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 178, 480, 460);

      const qrCanvas = document.createElement('canvas');
      await QRCode.toCanvas(qrCanvas, ticket.code, {
        width: 360,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      ctx.drawImage(qrCanvas, 100, 198, 360, 360);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 30px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(ticket.code, 280, 608);

      // Footer buyer & price info
      ctx.textAlign = 'left';
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '18px sans-serif';
      ctx.fillText(`Pemegang: ${ticket.buyerName || 'Penonton'}`, 40, 682);
      ctx.fillStyle = '#34d399';
      ctx.font = 'bold 20px monospace';
      ctx.fillText(ticket.price === 0 ? 'GRATIS' : formatRupiah(ticket.price), 40, 718);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '14px sans-serif';
      ctx.fillText('Tunjukkan QR Code ini ke petugas pintu masuk arena.', 240, 718);

      const link = document.createElement('a');
      link.download = `E-Tiket-${ticket.code}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch {
      // Ignore download errors
    }
  };

  // Public view if ticketing disabled
  if (!state.settings.ticketingEnabled && !isStaff) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-5 sm:p-8 md:p-12 text-center max-w-xl mx-auto my-4 sm:my-8 space-y-4">
        <TicketIcon className="w-10 h-10 text-slate-400 mx-auto" />
        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
          Halaman Penjualan Tiket Sedang Ditutup
        </h2>
        <p className="text-xs sm:text-sm text-slate-600">
          Panitia Ciamis Futsal League sedang menonaktifkan penjualan tiket untuk sementara waktu. Silakan hubungi petugas loket atau masuk sebagai Petugas Tiketing / Admin.
        </p>
        <button
          type="button"
          onClick={onOpenLogin}
          className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer"
        >
          Masuk Petugas Tiketing / Admin
        </button>
      </div>
    );
  }

  // Public storefront & online ticket purchase when ticketing is ON
  if (!isStaff) {
    return (
      <div className="space-y-4 sm:space-y-6 pb-4 sm:pb-8">
        {/* Top Hero Banner */}
        <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-4 sm:p-5 md:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5">
          <div className="space-y-1.5 sm:space-y-2 max-w-2xl">
            <p className="text-[11px] sm:text-xs font-semibold text-emerald-700">
              Loket Online Resmi · {state.settings.venue}
            </p>
            <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-slate-900">
              Beli Tiket Online Pertandingan {state.settings.name}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Pilih pertandingan dan kategori tiket yang tersedia di bawah ini. Setelah konfirmasi pembelian, Anda langsung mendapatkan <strong>E-Tiket QR Code</strong> yang siap dipindai di pintu masuk arena.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5 sm:gap-3 w-full lg:w-auto shrink-0">
            <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl px-3.5 sm:px-4 py-2 sm:py-2.5 text-center">
              <p className="text-[10px] sm:text-[11px] font-medium text-emerald-800">Tiket Tersedia</p>
              <p className="font-mono text-lg sm:text-xl font-bold text-emerald-800 tabular-nums">
                {stats.available}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenLogin}
              className="px-3.5 sm:px-4 py-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5 text-emerald-700" />
              Portal Petugas / Admin
            </button>
          </div>
        </section>

        {/* Public Ticket Catalog (All Generated Ticket Packages) */}
        <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
                Daftar Tiket Tersedia
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                Menampilkan seluruh kategori tiket yang telah diterbitkan panitia — dapat dibeli langsung secara online
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
              <div className="relative w-full sm:w-56 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={publicSearch}
                  onChange={(e) => setPublicSearch(e.target.value)}
                  placeholder="Cari laga atau kategori..."
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 shrink-0">
                <input
                  type="checkbox"
                  checked={publicOnlyAvailable}
                  onChange={(e) => setPublicOnlyAvailable(e.target.checked)}
                />
                Hanya Tersedia
              </label>
            </div>
          </div>

          {filteredPublicPackages.length === 0 ? (
            <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {state.tickets.length === 0
                ? 'Belum ada batch tiket yang diterbitkan oleh panitia saat ini.'
                : 'Tidak ada kategori tiket yang sesuai dengan pencarian Anda.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              {filteredPublicPackages.map((pkg) => {
                const soldOut = pkg.availableCount === 0;
                const stockPct =
                  pkg.totalCount > 0 ? Math.round((pkg.availableCount / pkg.totalCount) * 100) : 0;
                return (
                  <div
                    key={pkg.key}
                    className={`min-w-0 rounded-xl sm:rounded-2xl border p-3.5 sm:p-4 flex flex-col justify-between gap-3 sm:gap-4 transition-shadow ${
                      soldOut
                        ? 'border-slate-200 bg-slate-50/70 opacity-80'
                        : 'border-slate-200 bg-white hover:shadow-sm'
                    }`}
                  >
                    <div className="space-y-1.5 sm:space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-2 sm:px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold uppercase tracking-wide truncate max-w-[65%] ${
                            pkg.category.toUpperCase().includes('VIP')
                              ? 'bg-amber-100 text-amber-900'
                              : pkg.matchId === 'ALL_MATCHES'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {pkg.category}
                        </span>
                        <span className="font-mono text-[10px] sm:text-[11px] text-slate-500 shrink-0">
                          {pkg.matchDate}
                        </span>
                      </div>

                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 leading-snug break-words">
                        {pkg.matchLabel}
                      </h3>

                      <div className="pt-0.5 sm:pt-1 flex items-baseline justify-between gap-2">
                        <p className="font-mono text-lg sm:text-xl font-extrabold text-slate-900 tabular-nums">
                          {pkg.price === 0 ? 'GRATIS' : formatRupiah(pkg.price)}
                        </p>
                        <span
                          className={`text-[11px] sm:text-xs font-semibold tabular-nums shrink-0 ${
                            soldOut ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {soldOut
                            ? 'Stok Habis'
                            : `Tersedia ${pkg.availableCount}/${pkg.totalCount}`}
                        </span>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            soldOut ? 'bg-slate-300' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${stockPct}%` }}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={soldOut}
                      onClick={() => handleOpenPublicBuy(pkg)}
                      className={`w-full py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        soldOut
                          ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      {soldOut ? 'Tiket Habis' : 'Beli Tiket Online'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Buyer's Saved Online E-Tickets */}
        {myOnlineTickets.length > 0 && (
          <section className="bg-white border border-emerald-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-3.5 sm:space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                  <QrCode className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 shrink-0" />
                  E-Tiket QR Saya ({myOnlineTickets.length})
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-500">
                  Simpan atau tunjukkan QR Code di bawah ini kepada petugas pintu masuk arena saat hari pertandingan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMyOnlineTickets([])}
                className="text-xs font-semibold text-slate-500 hover:text-red-600 cursor-pointer"
              >
                Bersihkan Riwayat Lokal
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              {myOnlineTickets.map((t) => (
                <div
                  key={t.id}
                  className="min-w-0 border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-4 bg-slate-50 flex flex-col items-center text-center gap-2.5 sm:gap-3"
                >
                  <div className="w-full flex items-center justify-between text-[11px] gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold truncate">
                      {t.category}
                    </span>
                    <span className="font-mono font-semibold text-slate-600 shrink-0">
                      {t.price === 0 ? 'GRATIS' : formatRupiah(t.price)}
                    </span>
                  </div>
                  <div className="min-w-0 w-full">
                    <p className="font-display font-bold text-xs sm:text-sm text-slate-900 break-words">{t.matchLabel}</p>
                    <p className="font-mono text-[10px] sm:text-[11px] text-slate-500">{t.matchDate}</p>
                  </div>
                  <div className="p-2 sm:p-2.5 bg-white rounded-xl border border-slate-200 shadow-sm">
                    <QrCodeSvg value={t.code} size={136} label={t.code} className="[&_svg]:w-28 [&_svg]:h-28 sm:[&_svg]:w-[136px] sm:[&_svg]:h-[136px]" />
                  </div>
                  <p className="text-xs text-slate-600">
                    Pemegang: <strong className="text-slate-900">{t.buyerName}</strong>
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleDownloadETicketPng(t)}
                    className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh E-Tiket (PNG)
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Public Online Checkout Modal */}
        {buyingPkg && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setBuyingPkg(null)}
          >
            <div
              className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Pembelian Tiket Online
                  </span>
                  <h3 className="font-display text-lg font-bold text-slate-900 mt-0.5">
                    {buyingPkg.matchLabel}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {buyingPkg.category} · {buyingPkg.matchDate} · Sisa {buyingPkg.availableCount} tiket
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBuyingPkg(null)}
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {publicBuyError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
                  {publicBuyError}
                </div>
              )}

              <form onSubmit={handlePublicBuySubmit} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nama Lengkap Penonton *
                  </label>
                  <input
                    required
                    minLength={2}
                    maxLength={80}
                    value={publicBuyerName}
                    onChange={(e) => setPublicBuyerName(e.target.value)}
                    placeholder="Contoh: Ahmad Fauzi"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    No. WhatsApp / HP *
                  </label>
                  <input
                    required
                    minLength={8}
                    maxLength={30}
                    value={publicBuyerPhone}
                    onChange={(e) => setPublicBuyerPhone(e.target.value)}
                    placeholder="0812-xxxx-xxxx"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Jumlah Tiket (maks. {Math.min(10, buyingPkg.availableCount)})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={Math.min(10, buyingPkg.availableCount)}
                    value={publicBuyQty}
                    onChange={(e) =>
                      setPublicBuyQty(
                        Math.max(1, Math.min(Math.min(10, buyingPkg.availableCount), Number(e.target.value) || 1))
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
                  />
                </div>

                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                  <span className="font-semibold text-emerald-900">Total Pembayaran</span>
                  <span className="font-mono text-base font-extrabold text-emerald-800">
                    {buyingPkg.price === 0
                      ? 'GRATIS'
                      : formatRupiah(buyingPkg.price * publicBuyQty)}
                  </span>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setBuyingPkg(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={publicBuying}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {publicBuying ? 'Memproses...' : 'Beli & Terbitkan QR Tiket'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Digital E-Ticket Receipt Modal after Public Purchase */}
        {purchasedReceiptTickets && purchasedReceiptTickets.length > 0 && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setPurchasedReceiptTickets(null)}
          >
            <div
              className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-700">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <div>
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      Pembelian Berhasil — E-Tiket Siap!
                    </h3>
                    <p className="text-xs text-slate-500">
                      Unduh atau screenshot QR Code berikut untuk dipindai saat masuk GOR
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPurchasedReceiptTickets(null)}
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                {purchasedReceiptTickets.map((t) => (
                  <div
                    key={t.id}
                    className="border border-slate-200 rounded-xl p-4 bg-slate-50 flex flex-col sm:flex-row items-center gap-4"
                  >
                    <div className="p-2 bg-white rounded-xl border border-slate-200 shrink-0">
                      <QrCodeSvg value={t.code} size={130} label={t.code} />
                    </div>
                    <div className="flex-1 text-center sm:text-left space-y-1 text-xs">
                      <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                        {t.category}
                      </span>
                      <p className="font-display font-bold text-sm text-slate-900">
                        {t.matchLabel}
                      </p>
                      <p className="font-mono text-slate-500">{t.matchDate}</p>
                      <p className="text-slate-700">
                        Nama: <strong>{t.buyerName}</strong>
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleDownloadETicketPng(t)}
                        className="mt-2 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> Unduh Gambar PNG
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const TICKET_BG_PRESETS: {
    id: TicketBgTemplate;
    label: string;
    desc: string;
  }[] = [
    { id: 'emerald_court', label: 'Emerald Court Official', desc: 'Lapangan futsal hijau resmi' },
    { id: 'slate_night', label: 'Slate Midnight', desc: 'Elegan gelap kontras tinggi' },
    { id: 'amber_gold', label: 'Championship Gold', desc: 'Nuansa emas trofi juara' },
    { id: 'crimson_arena', label: 'Crimson Arena', desc: 'Merah menyala penuh energi' },
    { id: 'royal_indigo', label: 'Royal Indigo', desc: 'Biru-indigo kompetitif' },
    { id: 'futsal_pattern', label: 'Futsal Line Grid', desc: 'Pola garis taktik lapangan' },
    { id: 'custom', label: 'Background Kustom', desc: 'Gambar upload milik Anda' },
  ];

  const getTicketBgStyle = (styleCfg: TicketShapeStyle = activeDesign): React.CSSProperties => {
    if (styleCfg.bgTemplate === 'custom' && styleCfg.customBgDataUrl) {
      return {
        backgroundImage: `url(${styleCfg.customBgDataUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      };
    }
    if (styleCfg.bgTemplate === 'emerald_court') {
      return {
        backgroundImage: `url(${emeraldCourtBgUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      };
    }
    if (styleCfg.bgTemplate === 'amber_gold') {
      return { background: 'linear-gradient(135deg, #451a03 0%, #b45309 55%, #1c1917 100%)' };
    }
    if (styleCfg.bgTemplate === 'crimson_arena') {
      return { background: 'linear-gradient(135deg, #450a0a 0%, #b91c1c 55%, #0f172a 100%)' };
    }
    if (styleCfg.bgTemplate === 'royal_indigo') {
      return { background: 'linear-gradient(135deg, #0f172a 0%, #3730a3 55%, #0369a1 100%)' };
    }
    if (styleCfg.bgTemplate === 'futsal_pattern') {
      return {
        backgroundColor: '#064e3b',
        backgroundImage:
          'repeating-linear-gradient(45deg, rgba(16,185,129,0.16) 0px, rgba(16,185,129,0.16) 1px, transparent 1px, transparent 14px), linear-gradient(135deg, #022c22 0%, #065f46 60%, #0f172a 100%)',
      };
    }
    return { background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)' };
  };

  const shortCategoryBadge = (cat: string) => {
    const upper = cat.toUpperCase();
    if (upper.includes('VIP')) return 'VIP';
    if (upper.includes('TERUSAN') || upper.includes('ALL')) return 'PASS';
    if (upper === 'REGULER') return 'REG';
    return upper.slice(0, 6);
  };

  const previewBatchCount =
    genMatchTarget === 'PER_MATCH'
      ? Math.max(1, Number(genQty) || 0) * state.matches.length
      : Math.max(1, Number(genQty) || 0);

  return (
    <div className="space-y-4 sm:space-y-6 pb-4 sm:pb-8">
      {/* Header & Tabs */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 no-print">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] sm:text-xs font-semibold text-emerald-700">
              Portal Tiketing Resmi · {session?.label}
            </p>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-semibold ${
                state.settings.ticketingEnabled
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {state.settings.ticketingEnabled ? 'Publik: Tampil' : 'Publik: Disembunyikan'}
            </span>
          </div>
          <h1 className="font-display text-lg sm:text-2xl font-bold text-slate-900 mt-0.5 leading-snug">
            Penjualan, Scan QR Kamera & Cetak Tiket A4 (20/Halaman)
          </h1>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full lg:w-auto">
          <button
            type="button"
            disabled={togglingVisibility}
            onClick={() => void handleTogglePublicVisibility()}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap border transition-colors ${
              state.settings.ticketingEnabled
                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                : 'border-emerald-300 bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {state.settings.ticketingEnabled ? (
              <>
                <EyeOff className="w-3.5 h-3.5" /> Sembunyikan Halaman Tiket
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" /> Tampilkan Halaman Tiket
              </>
            )}
          </button>

          <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setTab('sales')}
              className={`px-2 sm:px-3.5 py-2 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md cursor-pointer truncate text-center ${
                tab === 'sales' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Penjualan & Tiket ({state.tickets.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('print_a4')}
              className={`px-2 sm:px-3.5 py-2 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md cursor-pointer truncate text-center ${
                tab === 'print_a4' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Desain & Cetak A4
            </button>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 no-print ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedback.msg}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: SALES & QR SCANNER */}
      {tab === 'sales' && (
        <div className="space-y-4 sm:space-y-6 no-print">
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
              <p className="text-[11px] sm:text-xs text-slate-500">Tiket Tersedia</p>
              <p className="font-mono text-lg sm:text-2xl font-bold text-slate-900 mt-0.5 sm:mt-1 tabular-nums">{stats.available}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
              <p className="text-[11px] sm:text-xs text-slate-500">Tiket Terjual</p>
              <p className="font-mono text-lg sm:text-2xl font-bold text-indigo-700 mt-0.5 sm:mt-1 tabular-nums">{stats.sold}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
              <p className="text-[11px] sm:text-xs text-slate-500">Sudah Check-In</p>
              <p className="font-mono text-lg sm:text-2xl font-bold text-emerald-700 mt-0.5 sm:mt-1 tabular-nums">{stats.checkedIn}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
              <p className="text-[11px] sm:text-xs text-slate-500">Total Rekap Penjualan</p>
              <p className="font-mono text-base sm:text-xl font-bold text-slate-900 mt-0.5 sm:mt-1 tabular-nums truncate">
                {formatRupiah(stats.revenue)}
              </p>
            </div>
          </div>

          {/* Mobile Quick Action & Sync Bar */}
          <div className="grid grid-cols-3 gap-1.5 lg:hidden">
            <button
              type="button"
              onClick={() =>
                document
                  .getElementById('ticket-scanner-section')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="px-2 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
              <span className="truncate">Scan & Buat</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('print_a4')}
              className="px-2 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
              <span className="truncate">Desain A4</span>
            </button>
            <button
              type="button"
              disabled={isSyncingTickets || cloudSyncing}
              onClick={() => void handleSyncTickets()}
              className="px-2 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncingTickets || cloudSyncing ? 'animate-spin' : ''}`} />
              <span className="truncate">Sinkronkan</span>
            </button>
          </div>

          <div className="grid lg:grid-cols-12 gap-3.5 sm:gap-6 items-start">
            {/* QR Code Scanner / Check-In & Batch Generator */}
            <div
              id="ticket-scanner-section"
              className="order-2 lg:order-1 lg:col-span-5 min-w-0 w-full bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <QrCode className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 shrink-0" />
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 leading-snug">
                    Verifikasi & Check-In QR Code
                  </h2>
                </div>
              </div>

              {/* Camera / Webcam QR Scanner */}
              <QrCameraScanner onDetected={handleCameraDetected} disabled={isCheckingIn} />

              {/* Manual code fallback */}
              <form onSubmit={handleCheckInForm} className="space-y-2">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Atau ketik kode tiket secara manual:
                </label>
                <div className="flex items-stretch gap-1.5 sm:gap-2">
                  <input
                    value={scanCode}
                    onChange={(e) => setScanCode(e.target.value)}
                    placeholder="Contoh: CFL26-0010"
                    className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm font-mono uppercase"
                  />
                  <button
                    type="submit"
                    disabled={isCheckingIn || !scanCode.trim()}
                    className="px-3 sm:px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {isCheckingIn ? 'Cek...' : 'Check-In'}
                  </button>
                </div>
              </form>

              {scanResult && (
                <div
                  className={`p-3 sm:p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                    scanResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">{scanResult.msg}</span>
                </div>
              )}

              {/* Generate Ticket Batch */}
              <div className="pt-3.5 sm:pt-4 border-t border-slate-100 space-y-2.5 sm:space-y-3">
                <h3 className="font-display font-bold text-xs sm:text-sm text-slate-900">
                  Generate Batch Tiket QR Baru
                </h3>

                <div className="space-y-2 text-xs">
                  <div className="min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      Berlaku untuk Pertandingan
                    </label>
                    <select
                      value={genMatchTarget}
                      onChange={(e) => setGenMatchTarget(e.target.value)}
                      className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 bg-white text-xs truncate"
                    >
                      <option value="ALL_PASS">
                        Semua Pertandingan — Tiket Terusan (All Match Pass)
                      </option>
                      {state.matches.length > 0 && (
                        <option value="PER_MATCH">
                          Semua Pertandingan — Tiap Laga ({state.matches.length} Laga)
                        </option>
                      )}
                      {state.matches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.roundLabel} — {teamMap.get(m.homeTeamId)?.shortName ?? 'HOME'} vs{' '}
                          {teamMap.get(m.awayTeamId)?.shortName ?? 'AWAY'} ({m.date})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="block font-semibold text-slate-600 mb-1">Kategori</label>
                      <select
                        value={genCategoryPreset}
                        onChange={(e) =>
                          handleCategoryPresetChange(e.target.value as CategoryPreset)
                        }
                        className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 bg-white text-xs truncate"
                      >
                        <option value="Reguler">Reguler</option>
                        <option value="VIP Tribun">VIP Tribun</option>
                        <option value="Tiket Terusan">Tiket Terusan</option>
                        <option value="Kustom">Kategori Kustom</option>
                      </select>
                    </div>

                    <div className="min-w-0">
                      <label className="block font-semibold text-slate-600 mb-1 truncate">
                        {genMatchTarget === 'PER_MATCH' ? 'Jumlah / Laga' : 'Jumlah Tiket'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={genQty}
                        onChange={(e) => setGenQty(Number(e.target.value))}
                        className="w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 font-mono text-xs"
                        placeholder="20"
                      />
                    </div>
                  </div>

                  {genCategoryPreset === 'Kustom' && (
                    <div className="min-w-0">
                      <label className="block font-semibold text-slate-600 mb-1">
                        Nama Kategori Kustom
                      </label>
                      <input
                        value={customCategoryName}
                        onChange={(e) => setCustomCategoryName(e.target.value)}
                        maxLength={40}
                        placeholder="Contoh: VVIP Courtside / Pelajar"
                        className="w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 text-xs"
                      />
                    </div>
                  )}

                  <div className="min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      Harga Satuan Kustom (Rp)
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-2 text-slate-400 font-mono">Rp</span>
                      <input
                        type="number"
                        min={0}
                        max={10000000}
                        step={1000}
                        value={genCustomPrice}
                        onChange={(e) => setGenCustomPrice(e.target.value)}
                        className="w-full min-w-0 rounded-lg border border-slate-300 pl-9 pr-3 py-2 font-mono text-xs"
                        placeholder="15000"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => void handleGenerateBatch()}
                  className="w-full py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] sm:text-xs font-semibold cursor-pointer disabled:opacity-50 leading-snug"
                >
                  {isGenerating
                    ? 'Membuat Tiket...'
                    : `Buat ${previewBatchCount} Tiket QR (${resolvedCategory} · ${formatRupiah(
                        Number(genCustomPrice) || 0
                      )})`}
                </button>
              </div>
            </div>

            {/* Ticket Inventory Table (Mobile Card List + Desktop Table — first on HP & Portrait Tablet) */}
            <div
              id="generated-tickets-section"
              className="order-1 lg:order-2 lg:col-span-7 min-w-0 w-full bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3 sm:space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="min-w-0">
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 leading-snug">
                    Daftar Tiket yang Sudah Di-Generate ({filteredTickets.length})
                  </h2>
                  <p className="text-[11px] sm:text-xs text-slate-500">
                    Tiket QR aktif siap dijual, dicetak A4, atau dipindai saat masuk arena
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isSyncingTickets || cloudSyncing}
                    onClick={() => void handleSyncTickets()}
                    title="Sinkronkan daftar tiket lintas perangkat"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingTickets || cloudSyncing ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">Sinkronkan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('print_a4')}
                    className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Desain & Cetak A4
                  </button>
                </div>
              </div>

              {state.tickets.length > 0 && state.tickets.every((t) => !t.code || t.code.includes('•')) && (
                <div className="p-2.5 sm:p-3 rounded-xl border border-amber-200 bg-amber-50 text-[11px] sm:text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Kode QR unik sedang disamarkan pada sesi ini. Klik <strong>Sinkronkan</strong> atau masuk dengan akun Google Admin untuk memuat kode QR lengkap di perangkat ini.
                  </span>
                  <button
                    type="button"
                    disabled={isSyncingTickets || cloudSyncing}
                    onClick={() => void handleSyncTickets()}
                    className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[11px] cursor-pointer shrink-0"
                  >
                    Sinkronkan Sekarang
                  </button>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="relative w-full sm:flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setMobileTicketLimit(40);
                    }}
                    placeholder="Cari kode QR, kategori, atau pembeli..."
                    className="w-full min-w-0 rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as 'all' | Ticket['status']);
                    setMobileTicketLimit(40);
                  }}
                  className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                >
                  <option value="all">Semua Status ({state.tickets.length})</option>
                  <option value="available">Tersedia ({stats.available})</option>
                  <option value="sold">Terjual ({stats.sold})</option>
                  <option value="checked_in">Sudah Check-In ({stats.checkedIn})</option>
                </select>
              </div>

              {/* Bulk Delete Bar */}
              {state.tickets.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 sm:px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] sm:text-xs">
                  <span className="text-slate-600 font-medium">
                    Menampilkan <strong className="font-mono">{filteredTickets.length}</strong> dari{' '}
                    <strong className="font-mono">{state.tickets.length}</strong> tiket
                  </span>
                  <div className="grid grid-cols-2 sm:flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                    {stats.available > 0 && (
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDelete('available')}
                        className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap truncate"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Hapus Tersedia ({stats.available})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete('all')}
                      className={`px-2 sm:px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap truncate ${
                        stats.available === 0 ? 'col-span-2' : ''
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Hapus Semua ({state.tickets.length})</span>
                    </button>
                  </div>
                </div>
              )}

              {confirmBulkDelete && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-red-900 font-semibold min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                    <span className="break-words">
                      {confirmBulkDelete === 'all'
                        ? `Hapus SEMUA ${state.tickets.length} tiket (termasuk yang terjual/check-in)?`
                        : `Hapus seluruh ${stats.available} tiket berstatus Tersedia?`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => void handleBulkDeleteTickets(confirmBulkDelete)}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold cursor-pointer"
                    >
                      {isDeleting ? 'Menghapus...' : 'Ya, Hapus'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete(null)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}

              {/* Mobile Compact Ticket Card List (< sm) */}
              <div className="sm:hidden space-y-2">
                {filteredTickets.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    Belum ada tiket sesuai filter. Gunakan panel atas untuk generate batch tiket baru.
                  </p>
                ) : (
                  <>
                    {filteredTickets.slice(0, mobileTicketLimit).map((t) => (
                      <div
                        key={t.id}
                        className="border border-slate-200 rounded-xl p-2.5 bg-slate-50/60 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono font-bold text-slate-900 truncate">{t.code}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                t.status === 'checked_in'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : t.status === 'sold'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-200/80 text-slate-700'
                              }`}
                            >
                              {t.status === 'checked_in'
                                ? 'Check-In'
                                : t.status === 'sold'
                                ? 'Terjual'
                                : 'Tersedia'}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] font-bold text-emerald-700 shrink-0">
                            {formatRupiah(t.price)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 truncate">
                              {t.category} · <span className="font-normal text-slate-600">{t.matchLabel}</span>
                            </p>
                            {(t.buyerName || t.buyerPhone) && (
                              <p className="text-[10px] text-slate-500 truncate mt-0.5">
                                {t.buyerName || '-'}
                                {t.buyerPhone ? ` · ${t.buyerPhone}` : ''}
                              </p>
                            )}
                          </div>

                          <div className="shrink-0 flex items-center gap-1">
                            {confirmDeleteTicketId === t.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteSingleTicket(t.id)}
                                  className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTicketId(null)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 text-[11px] font-semibold cursor-pointer"
                                >
                                  Batal
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPreviewTicket(t)}
                                  title="Lihat QR Code"
                                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                {t.status === 'available' && (
                                  <button
                                    type="button"
                                    onClick={() => setSellingTicket(t)}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    Jual
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (t.status === 'available') {
                                      void handleDeleteSingleTicket(t.id);
                                    } else {
                                      setConfirmDeleteTicketId(t.id);
                                    }
                                  }}
                                  title="Hapus Tiket"
                                  className="p-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                    {filteredTickets.length > mobileTicketLimit && (
                      <button
                        type="button"
                        onClick={() => setMobileTicketLimit((n) => n + 40)}
                        className="w-full py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Tampilkan lebih banyak ({filteredTickets.length - mobileTicketLimit} tiket lainnya)
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Desktop / Tablet Ticket Table (sm+) */}
              <div className="hidden sm:block overflow-x-auto max-h-[460px] overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">Kode QR</th>
                      <th className="py-2 px-2">Kategori & Laga</th>
                      <th className="py-2 px-2">Pembeli</th>
                      <th className="py-2 px-2">Status</th>
                      <th className="py-2 pl-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredTickets.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400">
                          Belum ada tiket sesuai filter. Gunakan panel kiri untuk generate batch tiket baru.
                        </td>
                      </tr>
                    ) : (
                      filteredTickets.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pr-2 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {t.code}
                          </td>
                          <td className="py-2.5 px-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-800">{t.category}</span>
                              <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                                {formatRupiah(t.price)}
                              </span>
                            </div>
                            <span className="block text-[11px] text-slate-500 truncate max-w-[200px]">
                              {t.matchLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-slate-700">
                            {t.buyerName || '-'}
                            {t.buyerPhone && (
                              <span className="block text-[11px] font-mono text-slate-400">
                                {t.buyerPhone}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                t.status === 'checked_in'
                                  ? 'text-emerald-700'
                                  : t.status === 'sold'
                                  ? 'text-indigo-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {t.status === 'checked_in'
                                ? 'Check-In'
                                : t.status === 'sold'
                                ? 'Terjual'
                                : 'Tersedia'}
                            </span>
                          </td>
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                            {confirmDeleteTicketId === t.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteSingleTicket(t.id)}
                                  className="px-2 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
                                >
                                  Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTicketId(null)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 font-semibold cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPreviewTicket(t)}
                                  title="Lihat QR Code"
                                  className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                {t.status === 'available' && (
                                  <button
                                    type="button"
                                    onClick={() => setSellingTicket(t)}
                                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                                  >
                                    Jual
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (t.status === 'available') {
                                      void handleDeleteSingleTicket(t.id);
                                    } else {
                                      setConfirmDeleteTicketId(t.id);
                                    }
                                  }}
                                  title="Hapus Tiket"
                                  className="p-1.5 rounded border border-red-200 hover:bg-red-50 text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: A4 TICKET PRINT STUDIO (STANDARD 20/HAL & WRISTBAND 10/HAL) */}
      {tab === 'print_a4' && (
        <div className="space-y-4 sm:space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-5 no-print">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 border-b border-slate-100 pb-3.5 sm:pb-4">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Studio Desain & Cetak Massal Tiket QR A4 ({ticketShape === 'wristband' ? '10 Gelang' : '20 Tiket'} per Halaman)
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-500">
                  {ticketShape === 'wristband'
                    ? 'Mode Gelang Wristband: 10 strip gelang per lembar A4 lengkap dengan area perekat ujung & QR Code jernih'
                    : 'Mode Tiket Standar: Grid presisi 4 kolom × 5 baris = 20 tiket per lembar A4 lengkap dengan garis potong & QR Code besar'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDownloadA4Pdf()}
                disabled={pagesToRender.length === 0 || isExportingPdf}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-50 shrink-0"
              >
                <Download className="w-4 h-4" />
                {isExportingPdf ? 'Menyiapkan PDF...' : 'Download PDF'}
              </button>
            </div>

            {/* Live Single-Ticket Design Preview (always visible immediately on HP) */}
            {(() => {
              const sampleTicket: Ticket = state.tickets[0] ?? {
                id: 'sample_preview',
                code: 'CFL26-0001',
                matchId: 'ALL_MATCHES',
                matchLabel: state.matches[0]
                  ? `${teamMap.get(state.matches[0].homeTeamId)?.shortName ?? 'HOME'} vs ${
                      teamMap.get(state.matches[0].awayTeamId)?.shortName ?? 'AWAY'
                    }`
                  : 'Semua Pertandingan',
                matchDate: state.matches[0]?.date || '2026-12-12',
                category: 'Reguler',
                price: state.settings.ticketPriceRegular || 10000,
                status: 'available',
              };
              return (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-800">
                      Pratinjau Desain Tiket Aktif ({ticketShape === 'wristband' ? 'Gelang Wristband' : 'Kartu Standar'})
                    </p>
                    <span className="text-[11px] font-mono text-slate-500">
                      {state.tickets.length > 0
                        ? `Total ${state.tickets.length} tiket terbit`
                        : 'Contoh tampilan (belum ada tiket terbit)'}
                    </span>
                  </div>

                  {ticketShape === 'wristband' ? (
                    <div
                      className="relative rounded-lg overflow-hidden border border-dashed border-slate-400 flex items-stretch min-h-[68px] max-w-2xl mx-auto"
                      style={{
                        ...getTicketBgStyle(wristbandDesign),
                        color: wristbandDesign.textColor,
                      }}
                    >
                      <div className="absolute inset-0 bg-slate-950/45 pointer-events-none" />
                      <div className="relative z-10 w-8 sm:w-14 shrink-0 border-r border-dashed border-white/40 bg-black/25 flex items-center justify-center">
                        <span className="font-mono text-[6px] sm:text-[7px] font-bold tracking-wider uppercase opacity-80">
                          REKAT
                        </span>
                      </div>
                      <div className="relative z-10 flex-1 flex items-center justify-between gap-2.5 px-2.5 sm:px-3.5 py-1.5 min-w-0">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="px-1.5 py-0.5 rounded text-[7px] font-extrabold uppercase shrink-0 leading-none"
                              style={{ backgroundColor: wristbandDesign.accentColor, color: '#0f172a' }}
                            >
                              {shortCategoryBadge(sampleTicket.category)}
                            </span>
                            <p className="text-[7px] sm:text-[8px] font-bold tracking-wider uppercase opacity-90 truncate leading-none">
                              {organizerLabel || state.settings.name}
                            </p>
                          </div>
                          <p className="font-display font-extrabold text-[11px] sm:text-xs leading-tight truncate">
                            {sampleTicket.matchLabel}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-[8px] sm:text-[9px] font-mono">
                            <span className="opacity-90">{sampleTicket.matchDate}</span>
                            <span className="opacity-60">·</span>
                            <span className="font-extrabold">{sampleTicket.code}</span>
                            {showPriceOnTicket && (
                              <>
                                <span className="opacity-60">·</span>
                                <span className="px-1.5 py-0.5 rounded bg-white/90 text-emerald-800 font-bold leading-none">
                                  {sampleTicket.price === 0 ? 'GRATIS' : formatRupiah(sampleTicket.price)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="bg-white rounded p-1 shrink-0 shadow-sm">
                          <QrCodeSvg value={sampleTicket.code} size={52} />
                        </div>
                      </div>
                      <div className="relative z-10 w-8 sm:w-14 shrink-0 border-l border-dashed border-white/40 bg-black/25 flex items-center justify-center">
                        <span className="font-mono text-[6px] sm:text-[7px] font-bold tracking-wider uppercase opacity-80">
                          LIPAT
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div
                      className="relative rounded-xl overflow-hidden border border-dashed border-slate-400 flex flex-col justify-between p-2.5 w-48 sm:w-52 min-h-[190px] mx-auto"
                      style={{
                        ...getTicketBgStyle(standardDesign),
                        color: standardDesign.textColor,
                      }}
                    >
                      <div className="absolute inset-0 bg-slate-950/50 pointer-events-none" />
                      <div className="relative z-10 flex items-start justify-between gap-1.5">
                        <div className="min-w-0">
                          <p className="text-[7px] font-bold tracking-wider uppercase opacity-85 truncate leading-none">
                            {organizerLabel || state.settings.name} · {sampleTicket.matchDate}
                          </p>
                          <p className="font-display font-extrabold text-[10px] leading-tight mt-0.5 truncate">
                            {sampleTicket.matchLabel}
                          </p>
                        </div>
                        <span
                          className="px-1.5 py-0.5 rounded text-[7px] font-extrabold uppercase shrink-0 leading-none"
                          style={{ backgroundColor: standardDesign.accentColor, color: '#0f172a' }}
                        >
                          {shortCategoryBadge(sampleTicket.category)}
                        </span>
                      </div>
                      <div className="relative z-10 flex-1 mt-1.5 bg-white rounded-lg px-2 py-1.5 flex flex-col items-center justify-between shadow-sm">
                        <div className="flex-1 w-full flex items-center justify-center">
                          <QrCodeSvg value={sampleTicket.code} size={100} />
                        </div>
                        <div className="w-full flex items-center justify-between gap-1 pt-1 border-t border-slate-100 text-slate-900">
                          <span
                            className={`font-mono text-[9px] font-extrabold leading-none truncate ${
                              showPriceOnTicket ? '' : 'w-full text-center'
                            }`}
                          >
                            {sampleTicket.code}
                          </span>
                          {showPriceOnTicket && (
                            <span className="font-mono text-[8.5px] font-bold text-emerald-700 leading-none shrink-0">
                              {sampleTicket.price === 0 ? 'GRATIS' : formatRupiah(sampleTicket.price)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Ticket Shape Selector: Standard vs Wristband */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">Pilih Bentuk & Format Desain Tiket</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!isStaff}
                  onClick={() => setTicketShape('standard')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
                    ticketShape === 'standard'
                      ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-sm text-slate-900">
                      Desain Tiket Standar (Kartu)
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold">
                      20 / Hal A4
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Kartu grid 4×5 dengan QR Code ekstra besar, cocok untuk tiket loket kertas tebal / lanyard.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={!isStaff}
                  onClick={() => setTicketShape('wristband')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
                    ticketShape === 'wristband'
                      ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-sm text-slate-900">
                      Desain Tiket Berbentuk Gelang (Wristband)
                    </span>
                    <span className="px-2 py-0.5 rounded bg-indigo-600 text-white font-mono text-[10px] font-bold">
                      10 / Hal A4
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Strip gelang panjang 194×25 mm siap potong & lipat di pergelangan tangan penonton.
                  </p>
                </button>
              </div>
            </div>

            {/* Per-Shape Template Background Swatches (Built-in + Custom per Shape) */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">
                  Template Background ({ticketShape === 'wristband' ? 'Khusus Tiket Gelang' : 'Khusus Tiket Standar'})
                </p>
                <span className="text-[11px] text-slate-500">
                  Setiap bentuk tiket menyimpan template & background kustomnya masing-masing
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                {TICKET_BG_PRESETS.map((tpl) => {
                  const selected = activeDesign.bgTemplate === tpl.id;
                  const swatchStyle =
                    tpl.id === 'custom'
                      ? activeDesign.customBgDataUrl
                        ? {
                            backgroundImage: `url(${activeDesign.customBgDataUrl})`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }
                        : { background: 'linear-gradient(135deg, #334155 0%, #0f172a 100%)' }
                      : getTicketBgStyle({ ...activeDesign, bgTemplate: tpl.id });
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={!isStaff}
                      onClick={() => updateActiveDesign({ bgTemplate: tpl.id })}
                      className={`rounded-xl border p-1.5 text-left transition-all cursor-pointer disabled:opacity-60 ${
                        selected
                          ? 'border-emerald-600 ring-2 ring-emerald-500/30 bg-emerald-50/40'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div
                        className="h-10 rounded-lg border border-slate-300/40 mb-1.5 relative overflow-hidden flex items-center justify-center"
                        style={swatchStyle}
                      >
                        {tpl.id === 'custom' && !activeDesign.customBgDataUrl && (
                          <Upload className="w-3.5 h-3.5 text-slate-300" />
                        )}
                        {selected && (
                          <span className="absolute top-1 right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border border-white" />
                        )}
                      </div>
                      <p className="font-semibold text-[11px] text-slate-900 leading-tight truncate">
                        {tpl.label}
                      </p>
                      <p className="text-[10px] text-slate-500 leading-tight truncate">{tpl.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Upload + Colors + Organizer Label + Print Page */}
            <div className="grid md:grid-cols-4 gap-4 text-xs pt-2 border-t border-slate-100">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Upload Background Kustom ({ticketShape === 'wristband' ? 'Gelang' : 'Standar'})
                </label>
                <div className="flex items-center gap-1.5">
                  <label className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-2 cursor-pointer bg-slate-50 hover:bg-slate-100 font-semibold text-slate-700">
                    <Upload className="w-3.5 h-3.5" />
                    {activeDesign.customBgDataUrl ? 'Ganti Gambar' : 'Upload Gambar'}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={!isStaff}
                      onChange={handleUploadCustomBg}
                      className="hidden"
                    />
                  </label>
                  {activeDesign.customBgDataUrl && (
                    <button
                      type="button"
                      disabled={!isStaff}
                      onClick={() =>
                        updateActiveDesign({
                          customBgDataUrl: '',
                          bgTemplate:
                            activeDesign.bgTemplate === 'custom' ? 'emerald_court' : activeDesign.bgTemplate,
                        })
                      }
                      className="px-2.5 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                      title="Hapus background kustom"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Aksen</label>
                  <input
                    type="color"
                    disabled={!isStaff}
                    value={activeDesign.accentColor}
                    onChange={(e) => updateActiveDesign({ accentColor: e.target.value })}
                    className="w-full h-9 rounded border border-slate-300 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Teks</label>
                  <input
                    type="color"
                    disabled={!isStaff}
                    value={activeDesign.textColor}
                    onChange={(e) => updateActiveDesign({ textColor: e.target.value })}
                    className="w-full h-9 rounded border border-slate-300 cursor-pointer"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Label Panitia di Tiket</label>
                <input
                  disabled={!isStaff}
                  value={organizerLabel}
                  onChange={(e) => setOrganizerLabel(e.target.value)}
                  placeholder="PANITIA RESMI CFL"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pilih Halaman Cetak</label>
                <div className="flex items-center gap-2">
                  <select
                    disabled={printAllPages || ticketPages.length === 0}
                    value={safeSelectedPage}
                    onChange={(e) => setSelectedPrintPage(Number(e.target.value))}
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-2 bg-white disabled:opacity-50"
                  >
                    {ticketPages.length === 0 ? (
                      <option value={1}>Belum ada tiket</option>
                    ) : (
                      ticketPages.map((_, idx) => (
                        <option key={idx} value={idx + 1}>
                          Hal {idx + 1} (#{idx * ticketsPerPage + 1}–
                          {Math.min((idx + 1) * ticketsPerPage, state.tickets.length)})
                        </option>
                      ))
                    )}
                  </select>
                  <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={printAllPages}
                      onChange={(e) => setPrintAllPages(e.target.checked)}
                    />
                    Semua
                  </label>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none px-3 py-2 rounded-lg border border-slate-200 bg-slate-50">
                <input
                  type="checkbox"
                  checked={showPriceOnTicket}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowPriceOnTicket(next);
                    void handleSaveTicketDesign({ showPrice: next });
                  }}
                  className="rounded border-slate-300"
                />
                Tampilkan Harga di Desain Tiket
              </label>

              {(isAdmin || isStaff) && (
                <button
                  type="button"
                  onClick={() => void handleSaveTicketDesign()}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Simpan Pengaturan Desain Tiket
                </button>
              )}
            </div>
          </div>

          {/* A4 Pages Preview & Print Target */}
          {pagesToRender.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-5 sm:p-8 text-center text-xs sm:text-sm text-slate-500 no-print">
              Belum ada tiket untuk dicetak. Silakan buat batch tiket terlebih dahulu pada tab Penjualan & Tiket.
            </div>
          ) : ticketShape === 'wristband' ? (
            <div className="space-y-3 sm:overflow-x-auto pb-2 sm:pb-4 print:overflow-visible">
              <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
                <span className="font-display font-bold text-slate-900">
                  Pratinjau Lembar Cetak A4 — Tiket Gelang ({pagesToRender.length} Hal)
                </span>
                <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                  {state.tickets.length} tiket terbit
                </span>
              </div>
              {pagesToRender.map((pageTickets, pageIdx) => (
                <div
                  key={pageIdx}
                  className="a4-ticket-page-wristband w-full sm:w-[194mm] print:w-[194mm] bg-white border border-slate-300 print:border-0 rounded-xl sm:rounded-none p-2 sm:p-3 print:p-0 mx-auto mb-4 sm:mb-6 shadow-sm print:shadow-none flex flex-col gap-1.5 sm:gap-2"
                >
                  {pageTickets.map((ticket) => (
                    <div
                      key={ticket.id}
                      className="relative rounded-md overflow-hidden border border-dashed border-slate-400 flex items-stretch min-h-[64px] sm:h-[25.5mm] print:h-[25.5mm]"
                      style={{
                        ...getTicketBgStyle(wristbandDesign),
                        color: wristbandDesign.textColor,
                      }}
                    >
                      <div className="absolute inset-0 bg-slate-950/45 pointer-events-none" />

                      {/* Left Strap Adhesive Zone */}
                      <div className="relative z-10 w-8 sm:w-[26mm] print:w-[26mm] shrink-0 border-r border-dashed border-white/40 bg-black/25 flex flex-col items-center justify-center px-0.5 sm:px-1 text-center">
                        <span className="font-mono text-[5.5px] sm:text-[6.5px] font-bold tracking-wider sm:tracking-widest uppercase opacity-80 leading-tight">
                          REKAT
                        </span>
                        <span className="hidden sm:block print:block text-[5.5px] opacity-65 mt-0.5 leading-tight">
                          Tempel / Klip Gelang
                        </span>
                      </div>

                      {/* Center Wristband Display + Large Scannable QR */}
                      <div className="relative z-10 flex-1 flex items-center justify-between gap-2 sm:gap-3 px-2 sm:px-3 py-1 min-w-0">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                            <span
                              className="px-1 sm:px-1.5 py-0.5 rounded text-[6.5px] sm:text-[7px] font-extrabold uppercase shrink-0 tracking-wide leading-none"
                              style={{ backgroundColor: wristbandDesign.accentColor, color: '#0f172a' }}
                            >
                              {shortCategoryBadge(ticket.category)}
                            </span>
                            <p className="text-[6.5px] sm:text-[7px] font-bold tracking-wider uppercase opacity-90 truncate leading-none">
                              {organizerLabel || state.settings.name}
                            </p>
                          </div>
                          <p className="font-display font-extrabold text-[10px] sm:text-[11px] leading-tight truncate">
                            {ticket.matchLabel}
                          </p>
                          <div className="flex flex-wrap items-center gap-1 sm:gap-2 text-[7.5px] sm:text-[8px] font-mono">
                            <span className="opacity-90">{ticket.matchDate}</span>
                            <span className="opacity-60">·</span>
                            <span className="font-extrabold tracking-tight">{ticket.code}</span>
                            {showPriceOnTicket && (
                              <>
                                <span className="opacity-60">·</span>
                                <span className="px-1 sm:px-1.5 py-0.5 rounded bg-white/90 text-emerald-800 font-bold leading-none">
                                  {ticket.price === 0 ? 'GRATIS' : formatRupiah(ticket.price)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Crisp White QR Quiet-Zone */}
                        <div className="bg-white rounded p-0.5 sm:p-1 shrink-0 flex items-center justify-center shadow-sm">
                          <QrCodeSvg
                            value={ticket.code}
                            size={74}
                            className="[&_svg]:w-11 [&_svg]:h-11 sm:[&_svg]:w-[74px] sm:[&_svg]:h-[74px] print:[&_svg]:w-[74px] print:[&_svg]:h-[74px]"
                          />
                        </div>
                      </div>

                      {/* Right Strap End Zone */}
                      <div className="relative z-10 w-8 sm:w-[26mm] print:w-[26mm] shrink-0 border-l border-dashed border-white/40 bg-black/25 flex flex-col items-center justify-center px-0.5 sm:px-1 text-center">
                        <span className="font-mono text-[5.5px] sm:text-[6.5px] font-bold tracking-wider sm:tracking-widest uppercase opacity-80 leading-tight">
                          LIPAT
                        </span>
                        <span className="hidden sm:block print:block font-mono text-[7px] font-bold mt-0.5 tracking-tight opacity-90">
                          {ticket.code}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 sm:overflow-x-auto pb-2 sm:pb-4 print:overflow-visible">
              <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
                <span className="font-display font-bold text-slate-900">
                  Pratinjau Lembar Cetak A4 — Tiket Standar ({pagesToRender.length} Hal)
                </span>
                <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                  {state.tickets.length} tiket terbit
                </span>
              </div>
              {pagesToRender.map((pageTickets, pageIdx) => (
                <div
                  key={pageIdx}
                  className="a4-ticket-page w-full sm:w-[194mm] print:w-[194mm] bg-white border border-slate-300 print:border-0 rounded-xl sm:rounded-none p-2 sm:p-3 print:p-0 mx-auto mb-4 sm:mb-6 shadow-sm print:shadow-none grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 gap-1.5 sm:gap-2"
                >
                  {pageTickets.map((ticket) => (
                    <div
                      key={ticket.id}
                      className="relative rounded-lg overflow-hidden border border-dashed border-slate-400 flex flex-col justify-between p-1.5 min-h-[158px] sm:h-[52mm] print:h-[52mm]"
                      style={{
                        ...getTicketBgStyle(standardDesign),
                        color: standardDesign.textColor,
                      }}
                    >
                      <div className="absolute inset-0 bg-slate-950/50 pointer-events-none" />

                      {/* Compact Top Header */}
                      <div className="relative z-10 flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <p className="text-[6px] font-bold tracking-wider uppercase opacity-85 truncate leading-none">
                            {organizerLabel || state.settings.name} · {ticket.matchDate}
                          </p>
                          <p className="font-display font-extrabold text-[8px] leading-tight mt-0.5 truncate">
                            {ticket.matchLabel}
                          </p>
                        </div>
                        <span
                          className="px-1.5 py-0.5 rounded text-[6.5px] font-extrabold uppercase shrink-0 tracking-wide leading-none"
                          style={{ backgroundColor: standardDesign.accentColor, color: '#0f172a' }}
                        >
                          {shortCategoryBadge(ticket.category)}
                        </span>
                      </div>

                      {/* Dominant White QR Box — Extra Large for Effortless Scanning */}
                      <div className="relative z-10 flex-1 mt-1 bg-white rounded-md px-1.5 py-1 flex flex-col items-center justify-between shadow-sm">
                        <div className="flex-1 w-full flex items-center justify-center">
                          <QrCodeSvg
                            value={ticket.code}
                            size={showPriceOnTicket ? 114 : 118}
                            className="[&_svg]:w-24 [&_svg]:h-24 sm:[&_svg]:w-[114px] sm:[&_svg]:h-[114px] print:[&_svg]:w-[114px] print:[&_svg]:h-[114px]"
                          />
                        </div>
                        <div className="w-full flex items-center justify-between gap-1 pt-0.5 border-t border-slate-100 text-slate-900">
                          <span
                            className={`font-mono text-[8.5px] font-extrabold tracking-tight leading-none truncate ${
                              showPriceOnTicket ? '' : 'w-full text-center'
                            }`}
                          >
                            {ticket.code}
                          </span>
                          {showPriceOnTicket && (
                            <span className="font-mono text-[8px] font-bold text-emerald-700 leading-none shrink-0">
                              {formatRupiah(ticket.price)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* QR Ticket Preview Modal */}
      {previewTicket && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 no-print"
          onClick={() => setPreviewTicket(null)}
        >
          <div
            className="bg-white rounded-xl sm:rounded-2xl max-w-xs sm:max-w-sm w-full p-4 sm:p-6 space-y-3 sm:space-y-4 border border-slate-200 text-center max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-emerald-700 truncate">
                Tiket Digital QR · {previewTicket.category}
              </span>
              <button
                type="button"
                onClick={() => setPreviewTicket(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 break-words">
                {previewTicket.matchLabel}
              </h3>
              <p className="text-[11px] sm:text-xs font-mono text-slate-500 mt-0.5">{previewTicket.matchDate}</p>
            </div>
            <div className="inline-flex p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-slate-200 bg-white shadow-sm">
              <QrCodeSvg
                value={previewTicket.code}
                size={160}
                label={previewTicket.code}
                className="[&_svg]:w-36 [&_svg]:h-36 sm:[&_svg]:w-[160px] sm:[&_svg]:h-[160px]"
              />
            </div>
            <div className="text-xs text-slate-600 space-y-1">
              <p>
                Harga:{' '}
                <strong className="font-mono text-slate-900">
                  {formatRupiah(previewTicket.price)}
                </strong>
              </p>
              <p className="break-words">
                Status:{' '}
                <strong className="text-slate-900">
                  {previewTicket.status === 'checked_in'
                    ? 'Sudah Check-In'
                    : previewTicket.status === 'sold'
                    ? `Terjual (${previewTicket.buyerName})`
                    : 'Tersedia'}
                </strong>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Sell Ticket Modal */}
      {sellingTicket && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 no-print"
          onClick={() => setSellingTicket(null)}
        >
          <div
            className="bg-white rounded-xl sm:rounded-2xl max-w-sm sm:max-w-md w-full p-4 sm:p-6 space-y-3.5 sm:space-y-4 border border-slate-200 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
              Catat Penjualan Tiket {sellingTicket.code}
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 break-words">
              {sellingTicket.matchLabel} · {sellingTicket.category} ({formatRupiah(sellingTicket.price)})
            </p>
            <form onSubmit={handleSellTicket} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Pembeli *</label>
                <input
                  required
                  value={buyerName}
                  onChange={(e) => setBuyerName(e.target.value)}
                  placeholder="Nama lengkap penonton"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">No. WhatsApp / HP</label>
                <input
                  value={buyerPhone}
                  onChange={(e) => setBuyerPhone(e.target.value)}
                  placeholder="08xx-xxxx-xxxx"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSellingTicket(null)}
                  className="px-3.5 sm:px-4 py-2 rounded-lg border border-slate-300 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-3.5 sm:px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                >
                  Konfirmasi Terjual
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

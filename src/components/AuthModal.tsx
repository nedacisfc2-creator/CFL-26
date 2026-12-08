import React, { useEffect, useState } from 'react';
import { Cloud, KeyRound, ShieldCheck, X } from 'lucide-react';
import { ADMIN_BOOTSTRAP_EMAIL, signInWithGooglePopup, signOutFirebase } from '../firebase';
import { lookupAccessCodeInFirestoreClient } from '../services/firestoreSync';
import type { AuthSession } from '../types';
import {
  CLOUD_ACCESS_TOKEN,
  CLOUD_ADMIN_TOKEN,
  isApiUnavailableError,
  safeReadJson,
} from '../utils/api';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (token: string, session: AuthSession) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onSuccess }) => {
  const [code, setCode] = useState('');
  const [adminConfigured, setAdminConfigured] = useState<boolean>(true);
  const [mode, setMode] = useState<'login' | 'claim_admin'>('login');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    fetch('/api/auth/status')
      .then((r) => (r.ok ? safeReadJson<{ adminConfigured?: boolean }>(r) : { adminConfigured: true }))
      .then((d) => {
        const configured = d.adminConfigured !== false;
        setAdminConfigured(configured);
        setMode(configured ? 'login' : 'claim_admin');
      })
      .catch(() => {
        setAdminConfigured(true);
        setMode('login');
      });
  }, [open]);

  if (!open) return null;

  const handleGoogleAdminLogin = async () => {
    setGoogleLoading(true);
    setErrorMsg(null);
    try {
      const user = await signInWithGooglePopup();
      const idToken = await user.getIdToken();

      const fallbackGoogleAdmin = async () => {
        const email = user.email?.toLowerCase().trim() ?? '';
        if (user.emailVerified && email === ADMIN_BOOTSTRAP_EMAIL) {
          setCode('');
          onSuccess(CLOUD_ADMIN_TOKEN, {
            role: 'admin',
            label: `Admin Turnamen (${user.displayName || email})`,
          });
          onClose();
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
          await fallbackGoogleAdmin();
          return;
        }
        const data = await safeReadJson<{ token?: string; session?: AuthSession; error?: string }>(res);
        if (!res.ok || !data.token || !data.session) {
          await signOutFirebase().catch(() => {});
          throw new Error(data.error || 'Akun Google tidak memiliki izin Admin turnamen.');
        }
        setCode('');
        onSuccess(data.token, data.session);
        onClose();
      } catch (apiErr) {
        if (isApiUnavailableError(apiErr)) {
          await fallbackGoogleAdmin();
          return;
        }
        throw apiErr;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setErrorMsg(msg);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);

    const fallbackCloudAccessCodeLogin = async () => {
      const cleanCode = code.trim();
      const cloudLookup = await lookupAccessCodeInFirestoreClient(cleanCode);
      if (cloudLookup.found && cloudLookup.record) {
        if (!cloudLookup.record.active) {
          throw new Error('Kode akses ini sudah dinonaktifkan oleh admin.');
        }
        setCode('');
        onSuccess(CLOUD_ACCESS_TOKEN, {
          role: cloudLookup.record.role,
          label: cloudLookup.record.label,
          teamId: cloudLookup.record.teamId,
        });
        onClose();
        return;
      }
      if (mode === 'claim_admin') {
        throw new Error(
          'Server API belum aktif di URL ini. Gunakan "Masuk Admin dengan Google (Cloud DB)" untuk masuk sebagai Admin.'
        );
      }
      throw new Error(
        'Kode akses tidak ditemukan di Cloud Database. Pastikan kode aktif sudah dibuat Admin & tersinkron ke Cloud, lalu coba lagi.'
      );
    };

    try {
      const endpoint = mode === 'claim_admin' ? '/api/auth/claim-admin' : '/api/auth/login';
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code.trim() }),
        });
        if (res.status === 404 || res.status >= 502) {
          await fallbackCloudAccessCodeLogin();
          return;
        }
        const data = await safeReadJson<{ token?: string; session?: AuthSession; error?: string }>(res);
        if (!res.ok || !data.token || !data.session) {
          throw new Error(data.error || 'Gagal memverifikasi kode akses.');
        }
        setCode('');
        onSuccess(data.token, data.session);
        onClose();
      } catch (apiErr) {
        if (isApiUnavailableError(apiErr)) {
          await fallbackCloudAccessCodeLogin();
          return;
        }
        throw apiErr;
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Terjadi kesalahan.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl max-w-md w-full p-4 sm:p-6 space-y-4 sm:space-y-5 max-h-[92dvh] overflow-y-auto my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
              {mode === 'claim_admin' ? <ShieldCheck className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 leading-tight">
                {mode === 'claim_admin' ? 'Aktivasi Kode Admin Pertama Kali' : 'Masuk Portal CFL 2026'}
              </h2>
              <p className="text-xs text-slate-500">
                {mode === 'claim_admin'
                  ? 'Tetapkan kode admin turnamen atau masuk dengan akun Google Admin.'
                  : 'Tim & petugas cukup masuk dengan kode akses aktif tanpa login Google'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Google Admin Sign-In for Cross-Device Cloud Database Sync */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={handleGoogleAdminLogin}
            disabled={googleLoading || loading}
            className="w-full py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-2.5 shadow-xs"
          >
            <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {googleLoading
                ? 'Menghubungkan Akun Google...'
                : 'Masuk Admin dengan Google (Cloud DB)'}
            </span>
          </button>
          <p className="text-[11px] text-slate-500 text-center">
            Khusus Admin turnamen untuk sinkronisasi penuh Cloud DB lintas perangkat.
          </p>
        </div>

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-slate-200" />
          <span className="shrink mx-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
            atau masuk kode akses (tanpa Google)
          </span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        {!adminConfigured && (
          <div className="flex gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setMode('claim_admin')}
              className={`flex-1 py-1.5 rounded-md font-semibold cursor-pointer ${
                mode === 'claim_admin' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Aktivasi Admin
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-1.5 rounded-md font-semibold cursor-pointer ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Masuk Kode Tim / Petugas
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {mode === 'claim_admin' ? 'Kode Akses Admin Baru' : 'Kode Akses Tim / Petugas / Admin'}
            </label>
            <input
              type="password"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={
                mode === 'claim_admin'
                  ? 'Masukkan kode admin (min. 4 karakter)'
                  : 'Contoh: SMAN1-A4F2 (tanpa perlu akun Google)'
              }
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || googleLoading}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer transition-colors"
          >
            {loading
              ? 'Memverifikasi...'
              : mode === 'claim_admin'
              ? 'Aktifkan & Masuk Panel Admin'
              : 'Masuk Sekarang'}
          </button>
        </form>
      </div>
    </div>
  );
};

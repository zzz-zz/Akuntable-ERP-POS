import React, { useEffect, useState } from 'react';
import { ArrowRight, Eye, EyeOff, LogIn, UserPlus } from 'lucide-react';
import type { AuthUser } from '../types/erp';
import { apiFetch, setAuthToken } from '../utils/format';

interface AuthViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated }) => {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [companyCode, setCompanyCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiFetch<{ needsInitialSetup: boolean }>('/api/auth/status')
      .then((res) => {
        setNeedsSetup(res.needsInitialSetup);
      })
      .catch(() => {
        setNeedsSetup(false);
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (needsSetup) {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/setup-admin', {
          method: 'POST',
          body: JSON.stringify({ name, email, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'login') {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name,
            email,
            password,
            companyName,
            companyCode: companyCode.trim() || undefined,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Proses masuk gagal.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-7 sm:p-8 shadow-sm">
        {/* Brand Header */}
        <div className="flex items-center gap-3 mb-6">
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#0F766E" />
            <path d="M9 22L16 9L23 22H19.5L16 15.2L12.5 22H9Z" fill="white" />
            <rect x="13.5" y="19" width="5" height="2" fill="#99F6E4" />
          </svg>
          <div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white block leading-tight">
              AKUNTABLE ERP &amp; POS
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Masuk sesuai akun &amp; perusahaan Anda
            </span>
          </div>
        </div>

        {needsSetup === null ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Memuat halaman masuk...
          </div>
        ) : (
          <>
            <div className="mb-5">
              {needsSetup ? (
                <>
                  <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    Buat Akun Owner Utama
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Masukkan identitas Owner untuk mulai membuka perusahaan Anda.
                  </p>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-5 w-full">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError('');
                      }}
                      className={`flex-1 px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Masuk Akun
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError('');
                      }}
                      className={`flex-1 px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        mode === 'register'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Daftar Owner
                    </button>
                  </div>

                  <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    {mode === 'login' ? 'Masuk ke Ruang Kerja' : 'Daftar Akun Owner Baru'}
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {mode === 'login'
                      ? 'Gunakan email dan kata sandi masing-masing sesuai peran dan perusahaan Anda.'
                      : 'Buat akun Owner beserta perusahaan awal milik Anda.'}
                  </p>
                </>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {(needsSetup || mode === 'register') && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Nama Lengkap Owner
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Nama lengkap pemilik"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {needsSetup || mode === 'register' ? 'Email Owner' : 'Email Pengguna'}
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={needsSetup || mode === 'register' ? 'owner@perusahaan.id' : 'nama@perusahaan.id'}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Kata Sandi
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full px-3.5 py-2.5 pr-10 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {!needsSetup && mode === 'register' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div className="sm:col-span-2">
                    <label htmlFor="auth-company-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Nama Perusahaan Pertama
                    </label>
                    <input
                      id="auth-company-name"
                      type="text"
                      required
                      minLength={2}
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Contoh: PT Maju Bersama"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-company-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Kode
                    </label>
                    <input
                      id="auth-company-code"
                      type="text"
                      value={companyCode}
                      onChange={(e) => setCompanyCode(e.target.value)}
                      placeholder="Otomatis"
                      className="w-full px-3 py-2.5 text-sm font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {mode === 'register' && !needsSetup ? (
                  <UserPlus className="w-4 h-4" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>
                  {loading
                    ? 'Memproses...'
                    : needsSetup
                      ? 'Buat Akun Owner & Masuk'
                      : mode === 'login'
                        ? 'Masuk'
                        : 'Daftar Owner & Masuk'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};

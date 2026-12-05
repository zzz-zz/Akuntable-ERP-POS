import React, { useEffect, useState } from 'react';
import {
  Download,
  UserPlus,
  CheckCircle2,
  Pencil,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Building2,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/erp';
import { apiFetch } from '../utils/format';
import { ROLE_LABELS } from '../utils/rbac';

interface AdminUserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  is_active: number;
  company_id: number | null;
  companyIds: number[];
  companyCodes: string[];
  created_at: string;
}

interface AdminCompanyRow {
  id: number;
  code: string;
  name: string;
  business_type: string;
}

interface AdminOverview {
  users: AdminUserRow[];
  companies: AdminCompanyRow[];
  auditLogs: Array<{
    id: number;
    company_id?: number | null;
    user_email: string;
    action: string;
    entity_type: string;
    summary: string;
    created_at: string;
  }>;
  rolePermissions: Record<string, string[]>;
  canManageUsers: boolean;
  canFactoryReset: boolean;
}

interface AdminSecurityViewProps {
  currentUser: AuthUser;
  onSystemReset?: (nextCompanyId?: number) => void;
}

const RESET_BIZ_TYPES = [
  { value: 'RETAIL_DISTRIBUTION', label: 'Retail & Distribusi' },
  { value: 'FNB_HOSPITALITY', label: 'Restoran & F&B' },
  { value: 'MANUFACTURING', label: 'Manufaktur & Produksi' },
  { value: 'SERVICES_HARDWARE', label: 'Jasa & Teknologi' },
  { value: 'TRADING', label: 'Perdagangan Umum' },
];

export const AdminSecurityView: React.FC<AdminSecurityViewProps> = ({
  currentUser,
  onSystemReset,
}) => {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loadError, setLoadError] = useState('');

  // Create / Edit User Form State
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('FINANCE');
  const [isActive, setIsActive] = useState(true);
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<number[]>([]);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<number | null>(null);

  // Reset / Purge System State
  const [resetMode, setResetMode] = useState<'COMPANY_ZERO' | 'FACTORY_ZERO'>('COMPANY_ZERO');
  const [purgeCompanyId, setPurgeCompanyId] = useState<number>(0);
  const [factoryCode, setFactoryCode] = useState('UTAMA');
  const [factoryName, setFactoryName] = useState('Perusahaan Utama');
  const [factoryBizType, setFactoryBizType] = useState('RETAIL_DISTRIBUTION');
  const [resetConfirmText, setResetConfirmText] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadAdmin = async () => {
    setLoadError('');
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview');
      setData(res);
      setSelectedCompanyIds((prev) => {
        const valid = prev.filter((id) => res.companies.some((c) => c.id === id));
        if (valid.length > 0) return valid;
        return res.companies[0] ? [res.companies[0].id] : [];
      });
      setPurgeCompanyId((prev) =>
        res.companies.some((c) => c.id === prev) ? prev : res.companies[0]?.id || 0,
      );
      if (res.canFactoryReset) {
        setResetMode((prev) => prev || 'FACTORY_ZERO');
      } else {
        setResetMode('COMPANY_ZERO');
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Gagal memuat panel admin.');
    }
  };

  useEffect(() => {
    loadAdmin();
  }, []);

  const resetUserForm = (companiesList?: AdminCompanyRow[]) => {
    setEditingUserId(null);
    setName('');
    setEmail('');
    setPassword('');
    setRole('FINANCE');
    setIsActive(true);
    const comps = companiesList || data?.companies || [];
    setSelectedCompanyIds(comps[0] ? [comps[0].id] : []);
  };

  const startEditUser = (u: AdminUserRow) => {
    setError('');
    setSuccess('');
    setConfirmDeleteUserId(null);
    setEditingUserId(u.id);
    setName(u.name);
    setEmail(u.email);
    setPassword('');
    setRole(u.role);
    setIsActive(Boolean(u.is_active));
    setSelectedCompanyIds(
      u.companyIds.length > 0
        ? u.companyIds
        : data?.companies[0]
          ? [data.companies[0].id]
          : [],
    );
  };

  const toggleCompanySelection = (cid: number) => {
    setSelectedCompanyIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid],
    );
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      if (editingUserId !== null) {
        await apiFetch(`/api/admin/users/${editingUserId}`, {
          method: 'PUT',
          body: JSON.stringify({
            name,
            email,
            password: password || undefined,
            role,
            isActive,
            companyIds: selectedCompanyIds,
            primaryCompanyId: selectedCompanyIds[0] ?? null,
          }),
        });
        setSuccess(`Data pengguna ${email} (${role}) berhasil diperbarui.`);
      } else {
        await apiFetch('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            name,
            email,
            password,
            role,
            companyIds: selectedCompanyIds,
            primaryCompanyId: selectedCompanyIds[0] ?? null,
          }),
        });
        setSuccess(`Pengguna baru ${email} (${role}) berhasil dibuat.`);
      }
      resetUserForm();
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pengguna.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteUser = async (u: AdminUserRow) => {
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      setConfirmDeleteUserId(null);
      if (editingUserId === u.id) resetUserForm();
      setSuccess(`Pengguna ${u.name} (${u.email}) berhasil dihapus permanen.`);
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus pengguna.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSystem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const payload =
        resetMode === 'FACTORY_ZERO'
          ? {
              scope: 'FACTORY_ZERO',
              confirmationText: resetConfirmText,
              companyCode: factoryCode,
              companyName: factoryName,
              businessType: factoryBizType,
            }
          : {
              scope: 'COMPANY_ZERO',
              companyId: purgeCompanyId,
              confirmationText: resetConfirmText,
            };

      const res = await apiFetch<{
        ok: boolean;
        scope: string;
        companyId: number;
        companyCode: string;
        companyName: string;
      }>('/api/admin/reset-app', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setResetConfirmText('');
      if (res.scope === 'FACTORY_ZERO') {
        setSuccess(
          `Aplikasi berhasil direset menjadi nol. Entitas bersih baru: ${res.companyCode} · ${res.companyName}.`,
        );
      } else {
        setSuccess(
          `Seluruh data transaksi & master ${res.companyCode} · ${res.companyName} berhasil dikosongkan ke nol.`,
        );
      }
      await loadAdmin();
      onSystemReset?.(res.companyId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mereset data aplikasi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadBackup = async () => {
    setError('');
    try {
      const backup = await apiFetch<Record<string, unknown>>('/api/admin/backup');
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `akuntable-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setSuccess('Backup database sesuai perusahaan yang Anda miliki berhasil diunduh.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunduh backup.');
    }
  };

  if (loadError) {
    return (
      <div role="alert" className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
        {loadError}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="py-12 text-center text-sm text-slate-500">
        Memuat Admin &amp; Keamanan RBAC...
      </div>
    );
  }

  const availableRoles = Object.keys(data.rolePermissions);
  const selectedPurgeCompany = data.companies.find((c) => c.id === purgeCompanyId);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Admin Panel · Tim Perusahaan, RBAC &amp; Reset Data
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Kelola pengguna perusahaan Anda, batasi akses modul, jejak audit, backup, dan reset data perusahaan milik Anda ke nol.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadBackup}
          className="px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Unduh Backup Database (JSON)</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* User Table */}
        <div className={`${data.canManageUsers ? 'lg:col-span-7' : 'lg:col-span-12'} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto`}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Pengguna Dalam Ruang Lingkup ({data.users.length})
            </h2>
            {!data.canFactoryReset && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Terbatas pada perusahaan yang Anda miliki
              </span>
            )}
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-medium">Pengguna</th>
                <th className="py-2 pr-3 font-medium">Role</th>
                <th className="py-2 pr-3 font-medium">Perusahaan Dimiliki</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                {data.canManageUsers && <th className="py-2 font-medium text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.users.map((u) => {
                const isSelf = u.id === currentUser.id;
                const isEditing = editingUserId === u.id;
                const isConfirmingDel = confirmDeleteUserId === u.id;
                const isOwnerRow = u.role === 'OWNER';
                const canDeleteRow = !isSelf && !isOwnerRow && u.role !== 'SUPERADMIN';
                const canEditRow = isOwnerRow ? isSelf : u.role !== 'SUPERADMIN';

                return (
                  <tr key={u.id} className={isEditing ? 'bg-teal-50/40 dark:bg-teal-950/20' : ''}>
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-slate-900 dark:text-white">
                        {u.name}
                        {isSelf && (
                          <span className="ml-1.5 text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                            (Anda)
                          </span>
                        )}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="font-semibold text-teal-700 dark:text-teal-400">{u.role}</span>
                      {ROLE_LABELS[u.role] && (
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{ROLE_LABELS[u.role]}</p>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      {u.role === 'SUPERADMIN' ? (
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          Semua Perusahaan (Platform)
                        </span>
                      ) : u.companyCodes.length > 0 ? (
                        <div className="space-y-0.5">
                          {u.companyCodes.map((label, idx) => (
                            <p key={idx} className="text-[11px] text-slate-700 dark:text-slate-300 font-mono">
                              {label}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400">
                          Belum ditetapkan
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`text-[11px] font-semibold ${
                          u.is_active
                            ? 'text-teal-700 dark:text-teal-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {u.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    {data.canManageUsers && (
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEditRow && (
                            <button
                              type="button"
                              onClick={() => startEditUser(u)}
                              aria-label={`Edit pengguna ${u.email}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          )}

                          {canDeleteRow && !isConfirmingDel && (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteUserId(u.id);
                                setError('');
                              }}
                              aria-label={`Hapus pengguna ${u.email}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-[11px] font-medium"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus</span>
                            </button>
                          )}

                          {canDeleteRow && isConfirmingDel && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleDeleteUser(u)}
                                className="px-2 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                              >
                                Ya, Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(null)}
                                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px]"
                              >
                                Batal
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add / Edit User Form */}
        {data.canManageUsers && (
          <form
            onSubmit={handleSaveUser}
            className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold flex items-center gap-1.5 text-slate-900 dark:text-white">
                {editingUserId !== null ? (
                  <>
                    <Pencil className="w-4 h-4 text-teal-600" />
                    <span>Edit Pengguna</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4 text-teal-600" />
                    <span>Tambah Pengguna Baru</span>
                  </>
                )}
              </h3>
              {editingUserId !== null && (
                <button
                  type="button"
                  onClick={() => resetUserForm()}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Batal Edit</span>
                </button>
              )}
            </div>

            <div>
              <label htmlFor="admin-user-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Nama Lengkap *
              </label>
              <input
                id="admin-user-name"
                required
                placeholder="Nama Lengkap"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="admin-user-email" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Email Perusahaan *
              </label>
              <input
                id="admin-user-email"
                required
                type="email"
                placeholder="nama@perusahaan.id"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="admin-user-pass" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                {editingUserId !== null ? 'Password Baru (kosongkan jika tetap)' : 'Password (min. 6 karakter) *'}
              </label>
              <input
                id="admin-user-pass"
                required={editingUserId === null}
                type="password"
                minLength={editingUserId === null ? 6 : undefined}
                placeholder={editingUserId !== null ? 'Biarkan kosong jika tidak diubah' : 'Minimal 6 karakter'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className={editingUserId !== null && editingUserId !== currentUser.id ? '' : 'col-span-2'}>
                <label htmlFor="admin-user-role" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Role Akses *
                </label>
                {editingUserId === currentUser.id && role === 'OWNER' ? (
                  <input
                    id="admin-user-role"
                    readOnly
                    value="OWNER (Pemilik Perusahaan)"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-semibold"
                  />
                ) : (
                  <select
                    id="admin-user-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {availableRoles
                      .filter((r) => r !== 'OWNER' && r !== 'SUPERADMIN')
                      .map((r) => (
                        <option key={r} value={r}>
                          {r} — {ROLE_LABELS[r] || r}
                        </option>
                      ))}
                  </select>
                )}
              </div>
              {editingUserId !== null && editingUserId !== currentUser.id && (
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Akun Aktif</span>
                  </label>
                </div>
              )}
            </div>

            {role !== 'SUPERADMIN' && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-teal-600" />
                  <span>Perusahaan yang Diakses *</span>
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {data.companies.map((c) => {
                    const checked = selectedCompanyIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className="flex items-center gap-2 text-xs p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCompanySelection(c.id)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                          {c.code}
                        </span>
                        <span className="truncate text-slate-700 dark:text-slate-300">{c.name}</span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500">
                  Satu perusahaan hanya memiliki satu Owner. Pengguna baru hanya dapat mengakses perusahaan yang dicentang.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              {submitting
                ? 'Menyimpan...'
                : editingUserId !== null
                  ? 'Perbarui Pengguna'
                  : 'Simpan Pengguna Baru'}
            </button>
          </form>
        )}
      </div>

      {/* Reset Aplikasi / Pembersihan Data ke Nol */}
      {data.canManageUsers && (
        <div className="p-5 rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Reset Aplikasi Menjadi Nol &amp; Pengosongan Data Perusahaan
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Hapus seluruh data simulasi/transaksi agar perusahaan atau seluruh platform dimulai bersih dari saldo 0.
                </p>
              </div>
            </div>

            {data.canFactoryReset && (
              <div className="flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => {
                    setResetMode('COMPANY_ZERO');
                    setResetConfirmText('');
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium ${
                    resetMode === 'COMPANY_ZERO'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Kosongkan 1 Perusahaan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetMode('FACTORY_ZERO');
                    setResetConfirmText('');
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium ${
                    resetMode === 'FACTORY_ZERO'
                      ? 'bg-red-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Reset Total Aplikasi (Nol)
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleResetSystem} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            {resetMode === 'FACTORY_ZERO' && data.canFactoryReset ? (
              <>
                <div className="md:col-span-2">
                  <label htmlFor="reset-comp-code" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Kode Awal
                  </label>
                  <input
                    id="reset-comp-code"
                    required
                    value={factoryCode}
                    onChange={(e) => setFactoryCode(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="reset-comp-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nama Perusahaan Bersih
                  </label>
                  <input
                    id="reset-comp-name"
                    required
                    value={factoryName}
                    onChange={(e) => setFactoryName(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="reset-comp-biz" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Jenis Usaha
                  </label>
                  <select
                    id="reset-comp-biz"
                    value={factoryBizType}
                    onChange={(e) => setFactoryBizType(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    {RESET_BIZ_TYPES.map((bt) => (
                      <option key={bt.value} value={bt.value}>
                        {bt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="reset-confirm-phrase" className="block text-[11px] font-medium text-red-700 dark:text-red-400 mb-1">
                    Ketik &quot;RESET NOL&quot; *
                  </label>
                  <input
                    id="reset-confirm-phrase"
                    required
                    placeholder="RESET NOL"
                    value={resetConfirmText}
                    onChange={(e) => setResetConfirmText(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-slate-950"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2 px-3 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{submitting ? 'Mereset...' : 'Reset ke Nol'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="md:col-span-5">
                  <label htmlFor="purge-company-select" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Pilih Perusahaan yang Dikosongkan ke Nol
                  </label>
                  <select
                    id="purge-company-select"
                    value={purgeCompanyId}
                    onChange={(e) => setPurgeCompanyId(Number(e.target.value))}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    {data.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-4">
                  <label htmlFor="purge-confirm-code" className="block text-[11px] font-medium text-amber-700 dark:text-amber-400 mb-1">
                    Ketik kode perusahaan &quot;{selectedPurgeCompany?.code || ''}&quot; *
                  </label>
                  <input
                    id="purge-confirm-code"
                    required
                    placeholder={selectedPurgeCompany?.code || 'KODE'}
                    value={resetConfirmText}
                    onChange={(e) => setResetConfirmText(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-slate-950"
                  />
                </div>
                <div className="md:col-span-3">
                  <button
                    type="submit"
                    disabled={submitting || !purgeCompanyId}
                    className="w-full py-2 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{submitting ? 'Memproses...' : 'Kosongkan Data ke Nol'}</span>
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}

      {/* RBAC Matrix */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <h2 className="font-display text-sm font-semibold mb-3">Matriks Hak Akses Role-Based (RBAC)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {Object.entries(data.rolePermissions).map(([r, perms]) => (
            <div key={r} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
              <p className="font-semibold text-slate-900 dark:text-white">{r} — {ROLE_LABELS[r] || r}</p>
              <p className="font-mono text-[11px] text-slate-500 mt-1">{perms.join(', ')}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Audit Trail */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <h2 className="font-display text-sm font-semibold mb-3">Jejak Audit Sistem (Audit Trail)</h2>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <th className="py-2 font-medium">Waktu</th>
              <th className="py-2 font-medium">Pengguna</th>
              <th className="py-2 font-medium">Aksi</th>
              <th className="py-2 font-medium">Ringkasan Aktivitas</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.auditLogs.map((a) => (
              <tr key={a.id}>
                <td className="py-2 font-mono text-slate-500">{a.created_at}</td>
                <td className="py-2 font-mono">{a.user_email}</td>
                <td className="py-2 font-semibold">{a.action}</td>
                <td className="py-2">{a.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

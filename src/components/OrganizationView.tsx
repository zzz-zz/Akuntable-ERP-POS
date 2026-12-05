import React, { useEffect, useState } from 'react';
import { Building2, GitBranch, Warehouse as WarehouseIcon, Plus, CheckCircle2, ArrowRight, Trash2, RotateCcw, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../utils/format';

interface OrgCompanyRow {
  id: number;
  code: string;
  name: string;
  business_type: string;
  npwp: string;
  nib: string;
  address: string;
  currency: string;
  fiscal_year: number;
  branch_count: number;
  warehouse_count: number;
  product_count: number;
  account_count: number;
  owner_user_id?: number | null;
  owner_name?: string | null;
  owner_email?: string | null;
  usage_count?: number;
  can_delete?: boolean;
  can_force_delete?: boolean;
  delete_block_reason?: string;
}

interface OrgBranchRow {
  id: number;
  company_id: number;
  company_code: string;
  company_name: string;
  code: string;
  name: string;
  city: string;
  phone: string;
  is_hq: number;
  warehouse_count: number;
}

interface OrgWarehouseRow {
  id: number;
  company_id: number;
  branch_id: number;
  company_code: string;
  company_name: string;
  branch_code: string;
  branch_name: string;
  code: string;
  name: string;
  address: string;
  sku_count: number;
  total_qty: number;
}

interface OrgOverview {
  companies: OrgCompanyRow[];
  branches: OrgBranchRow[];
  warehouses: OrgWarehouseRow[];
  canManageCompanies?: boolean;
}

interface OrganizationViewProps {
  selectedCompanyId: number;
  selectedBranchId: number;
  selectedWarehouseId: number;
  onActivateContext: (next: { companyId?: number; branchId?: number; warehouseId?: number }) => void;
  onOrgUpdated: () => void;
}

type OrgTab = 'companies' | 'branches' | 'warehouses';

const BUSINESS_TYPES = [
  { value: 'RETAIL_DISTRIBUTION', label: 'Retail & Distribusi' },
  { value: 'MANUFACTURING', label: 'Manufaktur & Produksi' },
  { value: 'SERVICES_HARDWARE', label: 'Jasa & Teknologi' },
  { value: 'FNB_HOSPITALITY', label: 'Restoran & F&B' },
  { value: 'TRADING', label: 'Perdagangan Umum' },
  { value: 'FOUNDATION', label: 'Yayasan & Nirlaba' },
];

export const OrganizationView: React.FC<OrganizationViewProps> = ({
  selectedCompanyId,
  selectedBranchId,
  selectedWarehouseId,
  onActivateContext,
  onOrgUpdated,
}) => {
  const [tab, setTab] = useState<OrgTab>('companies');
  const [data, setData] = useState<OrgOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [dangerAction, setDangerAction] = useState<{
    mode: 'PURGE' | 'FORCE_DELETE';
    company: OrgCompanyRow;
  } | null>(null);
  const [dangerConfirmText, setDangerConfirmText] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Company Form State
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cBizType, setCBizType] = useState('RETAIL_DISTRIBUTION');
  const [cNpwp, setCNpwp] = useState('');
  const [cNib, setCNib] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [cCurrency, setCCurrency] = useState('IDR');
  const [cFiscalYear, setCFiscalYear] = useState('2026');
  const [cBranchCode, setCBranchCode] = useState('');
  const [cBranchName, setCBranchName] = useState('');
  const [cBranchCity, setCBranchCity] = useState('Jakarta');
  const [cWarehouseCode, setCWarehouseCode] = useState('');
  const [cWarehouseName, setCWarehouseName] = useState('');

  // Branch Form State
  const [bCompanyId, setBCompanyId] = useState<number>(selectedCompanyId);
  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [bCity, setBCity] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bIsHq, setBIsHq] = useState(false);
  const [bWithWh, setBWithWh] = useState(true);

  // Warehouse Form State
  const [wCompanyId, setWCompanyId] = useState<number>(selectedCompanyId);
  const [wBranchId, setWBranchId] = useState<number>(selectedBranchId);
  const [wCode, setWCode] = useState('');
  const [wName, setWName] = useState('');
  const [wAddress, setWAddress] = useState('');

  const loadOverview = async () => {
    setError('');
    try {
      const res = await apiFetch<OrgOverview>('/api/org/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data struktur perusahaan.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  useEffect(() => {
    if (!data) return;
    setBCompanyId((prev) => (data.companies.some((c) => c.id === prev) ? prev : selectedCompanyId));
    setWCompanyId((prev) => (data.companies.some((c) => c.id === prev) ? prev : selectedCompanyId));
  }, [data, selectedCompanyId]);

  useEffect(() => {
    if (!data) return;
    const validBranches = data.branches.filter((b) => b.company_id === wCompanyId);
    if (!validBranches.some((b) => b.id === wBranchId) && validBranches[0]) {
      setWBranchId(validBranches[0].id);
    }
  }, [data, wCompanyId, wBranchId]);

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        company: { id: number; code: string; name: string };
        branch: { id: number; code: string };
        warehouse: { id: number; code: string };
      }>('/api/org/companies', {
        method: 'POST',
        body: JSON.stringify({
          code: cCode,
          name: cName,
          businessType: cBizType,
          npwp: cNpwp,
          nib: cNib,
          address: cAddress,
          currency: cCurrency,
          fiscalYear: Number(cFiscalYear) || 2026,
          branchCode: cBranchCode || undefined,
          branchName: cBranchName || undefined,
          branchCity: cBranchCity || undefined,
          warehouseCode: cWarehouseCode || undefined,
          warehouseName: cWarehouseName || undefined,
        }),
      });

      setCCode('');
      setCName('');
      setCNpwp('');
      setCNib('');
      setCAddress('');
      setCBranchCode('');
      setCBranchName('');
      setCWarehouseCode('');
      setCWarehouseName('');

      setSuccess(
        `Perusahaan ${res.company.code} · ${res.company.name} berhasil ditambahkan beserta cabang ${res.branch.code}, gudang ${res.warehouse.code}, 20 akun COA, dan tarif pajak default.`,
      );
      await loadOverview();
      onOrgUpdated();
      onActivateContext({
        companyId: res.company.id,
        branchId: res.branch.id,
        warehouseId: res.warehouse.id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan perusahaan baru.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        branch: { id: number; company_id: number; code: string; name: string };
        warehouse: { id: number; code: string } | null;
      }>('/api/org/branches', {
        method: 'POST',
        body: JSON.stringify({
          companyId: bCompanyId,
          code: bCode,
          name: bName,
          city: bCity,
          phone: bPhone,
          isHq: bIsHq,
          createDefaultWarehouse: bWithWh,
        }),
      });

      setBCode('');
      setBName('');
      setBCity('');
      setBPhone('');
      setBIsHq(false);

      setSuccess(
        `Cabang ${res.branch.code} · ${res.branch.name} berhasil ditambahkan${
          res.warehouse ? ` bersama gudang ${res.warehouse.code}` : ''
        }.`,
      );
      await loadOverview();
      onOrgUpdated();
      onActivateContext({
        companyId: res.branch.company_id,
        branchId: res.branch.id,
        warehouseId: res.warehouse?.id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan cabang baru.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        warehouse: { id: number; company_id: number; branch_id: number; code: string; name: string };
        initializedProductsCount: number;
      }>('/api/org/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          companyId: wCompanyId,
          branchId: wBranchId,
          code: wCode,
          name: wName,
          address: wAddress,
        }),
      });

      setWCode('');
      setWName('');
      setWAddress('');

      setSuccess(
        `Gudang ${res.warehouse.code} · ${res.warehouse.name} berhasil ditambahkan (${res.initializedProductsCount} SKU diinisialisasi ke gudang ini).`,
      );
      await loadOverview();
      onOrgUpdated();
      onActivateContext({
        companyId: res.warehouse.company_id,
        branchId: res.warehouse.branch_id,
        warehouseId: res.warehouse.id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambahkan gudang baru.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCompany = async (company: OrgCompanyRow) => {
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; code: string; name: string; fallbackCompanyId: number }>(
        `/api/org/companies/${company.id}`,
        { method: 'DELETE' },
      );
      setConfirmDeleteId(null);
      setSuccess(`Perusahaan tidak terpakai ${res.code} · ${res.name} berhasil dihapus permanen.`);
      await loadOverview();
      onOrgUpdated();
      if (company.id === selectedCompanyId && res.fallbackCompanyId) {
        onActivateContext({ companyId: res.fallbackCompanyId });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus perusahaan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDangerAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dangerAction) return;
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      if (dangerAction.mode === 'PURGE') {
        const res = await apiFetch<{ ok: boolean; code: string; name: string }>(
          `/api/org/companies/${dangerAction.company.id}/purge-data`,
          {
            method: 'POST',
            body: JSON.stringify({ confirmationCode: dangerConfirmText }),
          },
        );
        setSuccess(
          `Seluruh data transaksi & master untuk ${res.code} · ${res.name} berhasil dikosongkan ke nol (0).`,
        );
      } else {
        const res = await apiFetch<{ ok: boolean; code: string; name: string; fallbackCompanyId: number }>(
          `/api/org/companies/${dangerAction.company.id}?force=true`,
          {
            method: 'DELETE',
            body: JSON.stringify({ force: true, confirmationCode: dangerConfirmText }),
          },
        );
        setSuccess(`Perusahaan ${res.code} · ${res.name} beserta seluruh datanya berhasil dihapus permanen.`);
        if (dangerAction.company.id === selectedCompanyId && res.fallbackCompanyId) {
          onActivateContext({ companyId: res.fallbackCompanyId });
        }
      }
      setDangerAction(null);
      setDangerConfirmText('');
      await loadOverview();
      onOrgUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses pembersihan data perusahaan.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
        Memuat data perusahaan, cabang, dan gudang...
      </div>
    );
  }

  const branchesForSelectedWhCompany = data.branches.filter((b) => b.company_id === wCompanyId);
  const canManageCompanies = data.canManageCompanies ?? true;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Manajemen Perusahaan, Cabang &amp; Gudang
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Kelola entitas perusahaan milik Anda (1 Owner dapat mengelola banyak perusahaan, setiap perusahaan memiliki 1 Owner).
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" role="tablist" aria-label="Kategori struktur organisasi">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'companies'}
            onClick={() => { setTab('companies'); setError(''); setSuccess(''); }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
              tab === 'companies'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Perusahaan ({data.companies.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'branches'}
            onClick={() => { setTab('branches'); setError(''); setSuccess(''); }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
              tab === 'branches'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>Cabang ({data.branches.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'warehouses'}
            onClick={() => { setTab('warehouses'); setError(''); setSuccess(''); }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
              tab === 'warehouses'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <WarehouseIcon className="w-3.5 h-3.5" />
            <span>Gudang ({data.warehouses.length})</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total Entitas Perusahaan</p>
          <p className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {data.companies.length}
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total Cabang Operasional</p>
          <p className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {data.branches.length}
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total Gudang Penyimpanan</p>
          <p className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {data.warehouses.length}
          </p>
        </div>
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

      {/* TAB 1: COMPANIES */}
      {tab === 'companies' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className={`${canManageCompanies ? 'lg:col-span-7' : 'lg:col-span-12'} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto`}>
            <h2 className="font-display text-sm font-semibold mb-3 text-slate-900 dark:text-white">
              Daftar Perusahaan Terdaftar
            </h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-medium">Kode</th>
                  <th className="py-2 pr-3 font-medium">Nama &amp; Legalitas</th>
                  <th className="py-2 pr-3 font-medium">Cabang / Gudang</th>
                  <th className="py-2 pr-3 font-medium">Status Pemakaian</th>
                  <th className="py-2 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.companies.map((c) => {
                  const isActive = c.id === selectedCompanyId;
                  const usageCount = Number(c.usage_count ?? 0);
                  const isConfirming = confirmDeleteId === c.id;
                  return (
                    <tr key={c.id}>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-teal-700 dark:text-teal-400">{c.code}</td>
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-slate-900 dark:text-white">{c.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {c.business_type} · {c.currency} · Tahun Buku {c.fiscal_year}
                        </p>
                        {c.owner_name && (
                          <p className="text-[11px] text-teal-700 dark:text-teal-400 font-medium">
                            Owner: {c.owner_name}{c.owner_email ? ` (${c.owner_email})` : ''}
                          </p>
                        )}
                        {c.npwp && (
                          <p className="text-[11px] font-mono text-slate-400">NPWP: {c.npwp}</p>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {c.branch_count} Cabang · {c.warehouse_count} Gudang
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">
                        {usageCount === 0 ? (
                          <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                            Belum dipakai (0 data)
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-600 dark:text-slate-400">
                            {usageCount} data aktif
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {isActive ? (
                            <span className="inline-block px-2 py-1 rounded-md bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[11px] font-semibold">
                              Aktif
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onActivateContext({ companyId: c.id })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                            >
                              <span>Aktifkan</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}

                          {canManageCompanies && c.can_delete && !isConfirming && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              aria-label={`Hapus perusahaan ${c.code}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-[11px] font-medium"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus</span>
                            </button>
                          )}

                          {canManageCompanies && c.can_delete && isConfirming && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleDeleteCompany(c)}
                                className="px-2 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                              >
                                Konfirmasi Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px]"
                              >
                                Batal
                              </button>
                            </div>
                          )}

                          {canManageCompanies && usageCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDangerAction({ mode: 'PURGE', company: c });
                                setDangerConfirmText('');
                                setError('');
                              }}
                              aria-label={`Kosongkan data ${c.code}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-200 dark:border-amber-900/60 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-[11px] font-medium"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Kosongkan Data</span>
                            </button>
                          )}

                          {canManageCompanies && !c.can_delete && c.can_force_delete && (
                            <button
                              type="button"
                              onClick={() => {
                                setDangerAction({ mode: 'FORCE_DELETE', company: c });
                                setDangerConfirmText('');
                                setError('');
                              }}
                              aria-label={`Hapus paksa perusahaan ${c.code}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-[11px] font-medium"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus &amp; Data</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {canManageCompanies && dangerAction && (
              <form
                onSubmit={handleConfirmDangerAction}
                className="mt-4 p-4 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1">
                    <p className="font-semibold text-red-900 dark:text-red-200">
                      {dangerAction.mode === 'PURGE'
                        ? `Kosongkan Seluruh Data ${dangerAction.company.code} · ${dangerAction.company.name} ke Nol`
                        : `Hapus Permanen Perusahaan ${dangerAction.company.code} · ${dangerAction.company.name} Beserta Datanya`}
                    </p>
                    <p className="text-red-700 dark:text-red-300">
                      {dangerAction.mode === 'PURGE'
                        ? 'Semua jurnal, faktur penjualan/pembelian, POS, F&B, stok produk, aset tetap, karyawan, dan log akan dihapus menjadi nol. Struktur perusahaan, cabang, gudang, dan COA tetap dipertahankan.'
                        : 'Entitas perusahaan beserta seluruh transaksi, cabang, gudang, akun COA, dan datanya akan dihapus permanen.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    required
                    value={dangerConfirmText}
                    onChange={(e) => setDangerConfirmText(e.target.value)}
                    placeholder={`Ketik "${dangerAction.company.code}" untuk konfirmasi`}
                    aria-label="Konfirmasi kode perusahaan"
                    className="flex-1 min-w-[200px] px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {submitting
                      ? 'Memproses...'
                      : dangerAction.mode === 'PURGE'
                        ? 'Ya, Kosongkan ke Nol'
                        : 'Ya, Hapus Perusahaan & Data'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDangerAction(null);
                      setDangerConfirmText('');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}
          </div>

          {canManageCompanies && (
          <form
            onSubmit={handleCreateCompany}
            className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit"
          >
            <h2 className="font-display text-sm font-semibold flex items-center gap-1.5 text-slate-900 dark:text-white">
              <Plus className="w-4 h-4 text-teal-600" />
              <span>Tambah Perusahaan Baru</span>
            </h2>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="org-comp-code" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Kode Entitas *
                </label>
                <input
                  id="org-comp-code"
                  required
                  placeholder="MJU"
                  value={cCode}
                  onChange={(e) => setCCode(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="col-span-2">
                <label htmlFor="org-comp-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nama Perusahaan *
                </label>
                <input
                  id="org-comp-name"
                  required
                  placeholder="PT Maju Jaya Utama"
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="org-comp-biz" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Jenis Usaha
                </label>
                <select
                  id="org-comp-biz"
                  value={cBizType}
                  onChange={(e) => setCBizType(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {BUSINESS_TYPES.map((bt) => (
                    <option key={bt.value} value={bt.value}>{bt.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="org-comp-curr" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Mata Uang
                  </label>
                  <input
                    id="org-comp-curr"
                    value={cCurrency}
                    onChange={(e) => setCCurrency(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="org-comp-year" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Tahun Buku
                  </label>
                  <input
                    id="org-comp-year"
                    type="number"
                    min={2000}
                    max={2100}
                    value={cFiscalYear}
                    onChange={(e) => setCFiscalYear(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="org-comp-npwp" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  NPWP
                </label>
                <input
                  id="org-comp-npwp"
                  placeholder="01.234.567.8-012.000"
                  value={cNpwp}
                  onChange={(e) => setCNpwp(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="org-comp-nib" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  NIB
                </label>
                <input
                  id="org-comp-nib"
                  placeholder="9120102938471"
                  value={cNib}
                  onChange={(e) => setCNib(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label htmlFor="org-comp-addr" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Alamat Kantor Pusat
              </label>
              <input
                id="org-comp-addr"
                placeholder="Jl. Gatot Subroto Kav. 18, Jakarta Selatan"
                value={cAddress}
                onChange={(e) => setCAddress(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Cabang Pusat &amp; Gudang Awal (Otomatis)
              </p>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="org-comp-bcode" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Kode Cabang
                  </label>
                  <input
                    id="org-comp-bcode"
                    placeholder="Otomatis"
                    value={cBranchCode}
                    onChange={(e) => setCBranchCode(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="org-comp-bname" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Nama Cabang
                  </label>
                  <input
                    id="org-comp-bname"
                    placeholder="Kantor Pusat"
                    value={cBranchName}
                    onChange={(e) => setCBranchName(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="org-comp-bcity" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Kota
                  </label>
                  <input
                    id="org-comp-bcity"
                    placeholder="Jakarta"
                    value={cBranchCity}
                    onChange={(e) => setCBranchCity(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="org-comp-wcode" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Kode Gudang
                  </label>
                  <input
                    id="org-comp-wcode"
                    placeholder="Otomatis"
                    value={cWarehouseCode}
                    onChange={(e) => setCWarehouseCode(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="col-span-2">
                  <label htmlFor="org-comp-wname" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Nama Gudang Utama
                  </label>
                  <input
                    id="org-comp-wname"
                    placeholder="Gudang Utama"
                    value={cWarehouseName}
                    onChange={(e) => setCWarehouseName(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              {submitting ? 'Menyimpan Perusahaan...' : 'Simpan & Inisialisasi Perusahaan'}
            </button>
          </form>
          )}
        </div>
      )}

      {/* TAB 2: BRANCHES */}
      {tab === 'branches' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <h2 className="font-display text-sm font-semibold mb-3 text-slate-900 dark:text-white">
              Daftar Cabang Seluruh Perusahaan
            </h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-medium">Perusahaan</th>
                  <th className="py-2 pr-3 font-medium">Kode</th>
                  <th className="py-2 pr-3 font-medium">Nama Cabang &amp; Kota</th>
                  <th className="py-2 pr-3 font-medium">Gudang</th>
                  <th className="py-2 font-medium text-right">Konteks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.branches.map((b) => {
                  const isActive = b.id === selectedBranchId && b.company_id === selectedCompanyId;
                  return (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-3">
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{b.company_code}</span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{b.company_name}</p>
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-teal-700 dark:text-teal-400">
                        {b.code}
                        {b.is_hq ? <span className="ml-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">(HQ)</span> : null}
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-slate-900 dark:text-white">{b.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {b.city}{b.phone ? ` · ${b.phone}` : ''}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {b.warehouse_count} Gudang
                      </td>
                      <td className="py-2.5 text-right">
                        {isActive ? (
                          <span className="inline-block px-2 py-1 rounded-md bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[11px] font-semibold">
                            Aktif
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onActivateContext({ companyId: b.company_id, branchId: b.id })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                          >
                            <span>Aktifkan</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleCreateBranch}
            className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit"
          >
            <h2 className="font-display text-sm font-semibold flex items-center gap-1.5 text-slate-900 dark:text-white">
              <Plus className="w-4 h-4 text-teal-600" />
              <span>Tambah Cabang Baru</span>
            </h2>

            <div>
              <label htmlFor="org-branch-company" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Perusahaan Induk *
              </label>
              <select
                id="org-branch-company"
                value={bCompanyId}
                onChange={(e) => setBCompanyId(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {data.companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="org-branch-code" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Kode Cabang *
                </label>
                <input
                  id="org-branch-code"
                  required
                  placeholder="BDG-02"
                  value={bCode}
                  onChange={(e) => setBCode(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="col-span-2">
                <label htmlFor="org-branch-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nama Cabang *
                </label>
                <input
                  id="org-branch-name"
                  required
                  placeholder="Cabang Bandung Dago"
                  value={bName}
                  onChange={(e) => setBName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="org-branch-city" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Kota *
                </label>
                <input
                  id="org-branch-city"
                  required
                  placeholder="Bandung"
                  value={bCity}
                  onChange={(e) => setBCity(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="org-branch-phone" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  No. Telepon Cabang
                </label>
                <input
                  id="org-branch-phone"
                  placeholder="022-7771234"
                  value={bPhone}
                  onChange={(e) => setBPhone(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bIsHq}
                  onChange={(e) => setBIsHq(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Tetapkan sebagai Kantor Pusat (HQ) perusahaan</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bWithWh}
                  onChange={(e) => setBWithWh(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Sekaligus buat gudang default untuk cabang ini</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              {submitting ? 'Menyimpan Cabang...' : 'Simpan Cabang Baru'}
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: WAREHOUSES */}
      {tab === 'warehouses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <h2 className="font-display text-sm font-semibold mb-3 text-slate-900 dark:text-white">
              Daftar Gudang Penyimpanan
            </h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-medium">Entitas &amp; Cabang</th>
                  <th className="py-2 pr-3 font-medium">Kode</th>
                  <th className="py-2 pr-3 font-medium">Nama &amp; Lokasi Gudang</th>
                  <th className="py-2 pr-3 font-medium">Stok SKU</th>
                  <th className="py-2 font-medium text-right">Konteks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.warehouses.map((w) => {
                  const isActive = w.id === selectedWarehouseId && w.company_id === selectedCompanyId;
                  return (
                    <tr key={w.id}>
                      <td className="py-2.5 pr-3">
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                          {w.company_code} · {w.branch_code}
                        </span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{w.branch_name}</p>
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-teal-700 dark:text-teal-400">{w.code}</td>
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-slate-900 dark:text-white">{w.name}</p>
                        {w.address && <p className="text-[11px] text-slate-500 dark:text-slate-400">{w.address}</p>}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {w.sku_count} SKU ({w.total_qty} unit)
                      </td>
                      <td className="py-2.5 text-right">
                        {isActive ? (
                          <span className="inline-block px-2 py-1 rounded-md bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[11px] font-semibold">
                            Aktif
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              onActivateContext({
                                companyId: w.company_id,
                                branchId: w.branch_id,
                                warehouseId: w.id,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                          >
                            <span>Aktifkan</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleCreateWarehouse}
            className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit"
          >
            <h2 className="font-display text-sm font-semibold flex items-center gap-1.5 text-slate-900 dark:text-white">
              <Plus className="w-4 h-4 text-teal-600" />
              <span>Tambah Gudang Baru</span>
            </h2>

            <div>
              <label htmlFor="org-wh-company" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Perusahaan *
              </label>
              <select
                id="org-wh-company"
                value={wCompanyId}
                onChange={(e) => setWCompanyId(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {data.companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="org-wh-branch" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Cabang Penempatan *
              </label>
              <select
                id="org-wh-branch"
                value={wBranchId}
                onChange={(e) => setWBranchId(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {branchesForSelectedWhCompany.map((b) => (
                  <option key={b.id} value={b.id}>{b.code} · {b.name} ({b.city})</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="org-wh-code" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Kode Gudang *
                </label>
                <input
                  id="org-wh-code"
                  required
                  placeholder="WH-JKT2"
                  value={wCode}
                  onChange={(e) => setWCode(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="col-span-2">
                <label htmlFor="org-wh-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nama Gudang *
                </label>
                <input
                  id="org-wh-name"
                  required
                  placeholder="Gudang Transit Kemayoran"
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label htmlFor="org-wh-address" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Alamat / Zona Gudang
              </label>
              <input
                id="org-wh-address"
                placeholder="Jl. Benyamin Sueb Blok A2, Kemayoran"
                value={wAddress}
                onChange={(e) => setWAddress(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || branchesForSelectedWhCompany.length === 0}
              className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              {submitting ? 'Menyimpan Gudang...' : 'Simpan Gudang Baru'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

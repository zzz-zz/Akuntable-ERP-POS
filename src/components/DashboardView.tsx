import React, { useEffect, useState } from 'react';
import { SlidersHorizontal, ArrowUp, ArrowDown, Eye, EyeOff, Save, RefreshCw, Plus } from 'lucide-react';
import type { DashboardWidgetConfig, ModuleKey } from '../types/erp';
import { apiFetch, formatIDR, formatNumber } from '../utils/format';
import { canAccessModule, hasAnyPermission, hasPermission, ROLE_LABELS } from '../utils/rbac';

interface DashboardData {
  capabilities?: {
    canViewFinancials: boolean;
    canViewAccounting: boolean;
    canViewSales: boolean;
    canViewPurchasing: boolean;
    canViewInventory: boolean;
    canViewPos?: boolean;
    canViewAudit: boolean;
  };
  kpis: {
    totalSales: number;
    posTransactionsCount: number;
    totalPurchases: number;
    revenue: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    netProfit: number;
    cashAndBank: number;
    receivables: number;
    payables: number;
    inventoryValue: number;
    assetsTotal: number;
  };
  branchPerf: Array<{ id: number; code: string; name: string; city: string; total_sales: number }>;
  topProducts: Array<{ id: number; sku: string; name: string; category: string; sell_price: number; total_stock: number; qty_sold: number }>;
  recentJournals: Array<{ id: number; journal_no: string; journal_date: string; source_type: string; description: string; total_debit: number; status: string }>;
  unpaidReceivables: Array<{ id: number; invoice_no: string; due_date: string; balance_due: number; customer_name: string }>;
  unpaidPayables: Array<{ id: number; bill_no: string; due_date: string; balance_due: number; supplier_name: string }>;
  recentAudits: Array<{ id: number; user_email: string; action: string; summary: string; created_at: string }>;
  trendSeries: Array<{ date_label: string; revenue: number; expense: number }>;
}

interface DashboardViewProps {
  companyId: number;
  branchId: number;
  userRole: string;
  initialWidgets: DashboardWidgetConfig[];
  onNavigate: (m: ModuleKey) => void;
  globalSearch: string;
}

const DEFAULT_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'kpi_grid', title: 'Ringkasan Eksekutif Keuangan', size: 'full', visible: true },
  { id: 'cashflow_chart', title: 'Grafik Penjualan, HPP & Laba Bersih', size: 'half', visible: true },
  { id: 'branch_perf', title: 'Performa Cabang & Tagihan Jatuh Tempo', size: 'half', visible: true },
  { id: 'top_products', title: 'Produk Terlaris & Status Stok', size: 'half', visible: true },
  { id: 'recent_journals', title: 'Jurnal Otomatis & Aktivitas Audit', size: 'half', visible: true },
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  companyId,
  branchId,
  userRole,
  initialWidgets,
  onNavigate,
  globalSearch,
}) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scopeAllBranches, setScopeAllBranches] = useState(true);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [widgets, setWidgets] = useState<DashboardWidgetConfig[]>(
    initialWidgets.length > 0 ? initialWidgets : DEFAULT_WIDGETS,
  );
  const [savingLayout, setSavingLayout] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (initialWidgets.length > 0) setWidgets(initialWidgets);
  }, [initialWidgets]);

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const q = scopeAllBranches
        ? `/api/dashboard?companyId=${companyId}`
        : `/api/dashboard?companyId=${companyId}&branchId=${branchId}`;
      const res = await apiFetch<DashboardData>(q);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [companyId, branchId, scopeAllBranches]);

  const moveWidget = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= widgets.length) return;
    const copy = [...widgets];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    setWidgets(copy);
  };

  const toggleWidgetVis = (id: string) => {
    setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)));
  };

  const toggleWidgetSize = (id: string) => {
    setWidgets((prev) =>
      prev.map((w) => (w.id === id ? { ...w, size: w.size === 'full' ? 'half' : 'full' } : w)),
    );
  };

  const saveLayout = async () => {
    setSavingLayout(true);
    setSavedMsg('');
    try {
      await apiFetch('/api/dashboard/config', {
        method: 'PUT',
        body: JSON.stringify({ companyId, templateName: 'Executive Custom', widgets }),
      });
      setSavedMsg('Tata letak dashboard tersimpan.');
      setTimeout(() => setSavedMsg(''), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan layout.');
    } finally {
      setSavingLayout(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-6 rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 text-sm text-red-600 dark:text-red-400">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const qLower = globalSearch.trim().toLowerCase();
  const filteredJournals = qLower
    ? data.recentJournals.filter(
        (j) => j.journal_no.toLowerCase().includes(qLower) || j.description.toLowerCase().includes(qLower),
      )
    : data.recentJournals;

  const maxTrend = Math.max(
    1,
    ...data.trendSeries.map((t) => Math.max(Number(t.revenue || 0), Number(t.expense || 0))),
  );

  const canBuildDashboard = hasPermission(userRole, 'builder:manage');
  const canPos = canAccessModule(userRole, 'pos');
  const canFnb = canAccessModule(userRole, 'fnb');
  const canSales = data.capabilities?.canViewSales ?? hasPermission(userRole, 'sales:view');
  const canPurchasing = data.capabilities?.canViewPurchasing ?? hasPermission(userRole, 'purchasing:view');
  const canInventory = data.capabilities?.canViewInventory ?? hasPermission(userRole, 'inventory:view');
  const canAccounting =
    data.capabilities?.canViewAccounting ?? hasAnyPermission(userRole, ['accounting:view', 'reports:view']);
  const canFinancials =
    data.capabilities?.canViewFinancials ??
    hasAnyPermission(userRole, ['accounting:view', 'finance:view', 'reports:view']);
  const canFinanceOps = canAccessModule(userRole, 'finance_ops');

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Dashboard Operasional · {ROLE_LABELS[userRole] || userRole}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Ringkasan modul dan data perusahaan sesuai hak akses peran Anda
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setScopeAllBranches(true)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                scopeAllBranches
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Semua Cabang
            </button>
            <button
              type="button"
              onClick={() => setScopeAllBranches(false)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                !scopeAllBranches
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Cabang Aktif
            </button>
          </div>

          {canBuildDashboard && (
            <button
              type="button"
              onClick={() => setBuilderOpen((o) => !o)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                builderOpen
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Dashboard Builder</span>
            </button>
          )}

          <button
            type="button"
            onClick={loadDashboard}
            aria-label="Muat ulang dashboard"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Dashboard Builder Panel */}
      {canBuildDashboard && builderOpen && (
        <section className="p-4 rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Dashboard Builder · Kustomisasi Widget &amp; Tata Letak
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Atur urutan, visibilitas, dan lebar panel sesuai kebutuhan peran pengguna.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {savedMsg && <span className="text-xs font-medium text-teal-700 dark:text-teal-400">{savedMsg}</span>}
              <button
                type="button"
                onClick={saveLayout}
                disabled={savingLayout}
                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingLayout ? 'Menyimpan...' : 'Simpan Tata Letak'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {widgets.map((w, idx) => (
              <div
                key={w.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{w.title}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Lebar: {w.size === 'full' ? 'Penuh (12 Kolom)' : 'Setengah (6 Kolom)'}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleWidgetSize(w.id)}
                    className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                  >
                    {w.size === 'full' ? '1/2' : 'Full'}
                  </button>
                  <button
                    type="button"
                    onClick={() => moveWidget(idx, -1)}
                    aria-label={`Naikkan ${w.title}`}
                    className="p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveWidget(idx, 1)}
                    aria-label={`Turunkan ${w.title}`}
                    className="p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleWidgetVis(w.id)}
                    aria-label={w.visible ? `Sembunyikan ${w.title}` : `Tampilkan ${w.title}`}
                    className={`p-1 rounded border ${
                      w.visible
                        ? 'border-teal-600 text-teal-700 dark:text-teal-400 bg-white dark:bg-slate-900'
                        : 'border-slate-200 dark:border-slate-700 text-slate-400 bg-slate-100 dark:bg-slate-800'
                    }`}
                  >
                    {w.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Quick Operational Launchers */}
      <div className="flex flex-wrap items-center gap-2">
        {canPos && (
          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Transaksi POS Baru</span>
          </button>
        )}
        {canFnb && (
          <button
            type="button"
            onClick={() => onNavigate('fnb')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
          >
            Restoran &amp; F&amp;B
          </button>
        )}
        {canAccessModule(userRole, 'sales') && (
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
          >
            {hasAnyPermission(userRole, ['sales:create', 'sales:approve']) ? 'Buat Faktur Penjualan' : 'Lihat Penjualan'}
          </button>
        )}
        {canAccessModule(userRole, 'purchasing') && (
          <button
            type="button"
            onClick={() => onNavigate('purchasing')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
          >
            {hasAnyPermission(userRole, ['purchasing:create', 'purchasing:approve']) ? 'Catat Pembelian' : 'Lihat Pembelian'}
          </button>
        )}
        {canAccessModule(userRole, 'inventory') && (
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
          >
            Persediaan &amp; Gudang
          </button>
        )}
        {canAccessModule(userRole, 'accounting') && (
          <button
            type="button"
            onClick={() => onNavigate('accounting')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
          >
            Lihat Neraca &amp; Laba Rugi
          </button>
        )}
        {canFinanceOps && (
          <button
            type="button"
            onClick={() => onNavigate('finance_ops')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
          >
            Operasional &amp; Payroll
          </button>
        )}
      </div>

      {/* Dynamic Widget Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {(() => {
          const isWidgetAllowed = (id: string) => {
            if (id === 'kpi_grid') return true;
            if (id === 'cashflow_chart') return canFinancials;
            if (id === 'branch_perf') return canSales;
            if (id === 'top_products') return canInventory;
            if (id === 'recent_journals') return canAccounting;
            return false;
          };
          const renderedWidgets = widgets.filter((w) => w.visible && isWidgetAllowed(w.id));
          const nonKpiCount = renderedWidgets.filter((w) => w.id !== 'kpi_grid').length;

          return renderedWidgets.map((w) => {
            const colSpan =
              w.size === 'full' || (w.id !== 'kpi_grid' && nonKpiCount === 1)
                ? 'lg:col-span-12'
                : 'lg:col-span-6';

            if (w.id === 'kpi_grid') {
              const metrics: Array<{ label: string; value: string; sub: string }> = [];
              if (canSales) {
                metrics.push({
                  label: 'Total Penjualan (Faktur + POS)',
                  value: formatIDR(data.kpis.totalSales),
                  sub: `${data.kpis.posTransactionsCount} transaksi POS`,
                });
              } else if (canPos) {
                metrics.push({
                  label: 'Total Transaksi POS',
                  value: formatIDR(data.kpis.totalSales),
                  sub: `${data.kpis.posTransactionsCount} struk kasir tercatat`,
                });
              }
              if (canPurchasing) {
                metrics.push({
                  label: 'Total Pembelian',
                  value: formatIDR(data.kpis.totalPurchases),
                  sub: 'Faktur pembelian tercatat',
                });
              }
              if (canFinancials) {
                metrics.push(
                  { label: 'Laba Kotor (Gross Profit)', value: formatIDR(data.kpis.grossProfit), sub: `HPP ${formatIDR(data.kpis.cogs)}` },
                  { label: 'Laba Bersih (Net Profit)', value: formatIDR(data.kpis.netProfit), sub: `Beban ${formatIDR(data.kpis.expenses)}` },
                  { label: 'Saldo Kas & Bank', value: formatIDR(data.kpis.cashAndBank), sub: 'Kasir, BCA & QRIS' },
                );
              }
              if (canSales && canFinancials) {
                metrics.push({
                  label: 'Piutang Usaha (AR)',
                  value: formatIDR(data.kpis.receivables),
                  sub: `${data.unpaidReceivables.length} faktur berjalan`,
                });
              }
              if (canPurchasing && canFinancials) {
                metrics.push({
                  label: 'Utang Usaha (AP)',
                  value: formatIDR(data.kpis.payables),
                  sub: `${data.unpaidPayables.length} tagihan pemasok`,
                });
              }
              if (canInventory && canFinancials) {
                metrics.push({
                  label: 'Nilai Persediaan & Aset',
                  value: formatIDR(data.kpis.inventoryValue),
                  sub: `Total Aset ${formatIDR(data.kpis.assetsTotal)}`,
                });
              }

              if (metrics.length === 0) {
                return (
                  <section
                    key={w.id}
                    className={`${colSpan} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}
                  >
                    <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                      Ruang Kerja Khusus · {ROLE_LABELS[userRole] || userRole}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      Gunakan tombol pintas di atas atau menu navigasi di sebelah kiri untuk membuka modul tugas Anda pada perusahaan ini. Data keuangan sensitif dan laporan entitas lain disembunyikan sesuai hak akses peran.
                    </p>
                  </section>
                );
              }

              const metricCols =
                metrics.length === 1
                  ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                  : metrics.length <= 3
                    ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                    : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';

              return (
                <section key={w.id} className={`${colSpan} grid ${metricCols} gap-3.5`}>
                  {metrics.map((m) => (
                    <div
                      key={m.label}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between"
                    >
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{m.label}</p>
                      <p className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-white mt-2">
                        {m.value}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{m.sub}</p>
                    </div>
                  ))}
                </section>
              );
            }

            if (w.id === 'cashflow_chart') {
              if (!canFinancials) return null;
              return (
                <section
                  key={w.id}
                  className={`${colSpan} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}
                >
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{w.title}</h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Perbandingan Pendapatan vs HPP &amp; Beban dari Buku Besar</p>
                    </div>
                    <div className="flex items-center gap-4 text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-teal-600 inline-block" /> Pendapatan
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> HPP &amp; Beban
                      </span>
                    </div>
                  </div>

                  {data.trendSeries.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-500">Belum ada pergerakan jurnal operasional.</div>
                  ) : (
                    <div className="space-y-3">
                      <div className="h-44 flex items-end gap-3 pt-4 border-b border-slate-200 dark:border-slate-800">
                        {data.trendSeries.map((pt) => {
                          const revH = Math.max(4, Math.round((Number(pt.revenue || 0) / maxTrend) * 140));
                          const expH = Math.max(4, Math.round((Number(pt.expense || 0) / maxTrend) * 140));
                          return (
                            <div key={pt.date_label} className="flex-1 flex flex-col items-center gap-1.5 min-w-[40px]">
                              <div className="w-full flex items-end justify-center gap-1.5 h-36">
                                <div
                                  title={`Pendapatan: ${formatIDR(pt.revenue)}`}
                                  style={{ height: `${revH}px` }}
                                  className="w-4 sm:w-5 rounded-t bg-teal-600 transition-all"
                                />
                                <div
                                  title={`HPP & Beban: ${formatIDR(pt.expense)}`}
                                  style={{ height: `${expH}px` }}
                                  className="w-4 sm:w-5 rounded-t bg-amber-500 transition-all"
                                />
                              </div>
                              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-full">
                                {pt.date_label.slice(5)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-3 gap-3 pt-1 text-xs">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Pendapatan Akuntansi</span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">{formatIDR(data.kpis.revenue)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Total HPP &amp; Beban</span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">{formatIDR(data.kpis.cogs + data.kpis.expenses)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block text-[11px]">Margin Bersih</span>
                          <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                            {data.kpis.revenue > 0 ? `${Math.round((data.kpis.netProfit / data.kpis.revenue) * 100)}%` : '0%'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              );
            }

            if (w.id === 'branch_perf') {
              if (!canSales) return null;
              return (
                <section
                  key={w.id}
                  className={`${colSpan} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4`}
                >
                  <div>
                    <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{w.title}</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Omzet per cabang serta daftar piutang &amp; utang terbuka</p>
                  </div>

                  <div className="space-y-2.5">
                    {data.branchPerf.map((b) => (
                      <div key={b.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0 text-xs">
                        <div>
                          <span className="font-medium text-slate-900 dark:text-white">{b.name}</span>
                          <span className="text-slate-500 dark:text-slate-400 ml-2">· {b.city}</span>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">{formatIDR(b.total_sales)}</span>
                      </div>
                    ))}
                  </div>

                  {canFinancials && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">Tagihan Piutang Terbuka</p>
                        {data.unpaidReceivables.length === 0 ? (
                          <p className="text-xs text-slate-400">Tidak ada piutang terbuka.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {data.unpaidReceivables.map((r) => (
                              <div key={r.id} className="flex items-center justify-between text-xs">
                                <span className="truncate text-slate-700 dark:text-slate-300 pr-2">{r.customer_name}</span>
                                <span className="font-mono text-amber-700 dark:text-amber-400 shrink-0">{formatIDR(r.balance_due)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      {canPurchasing && (
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">Utang Pemasok Jatuh Tempo</p>
                          {data.unpaidPayables.length === 0 ? (
                            <p className="text-xs text-slate-400">Tidak ada utang terbuka.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {data.unpaidPayables.map((p) => (
                                <div key={p.id} className="flex items-center justify-between text-xs">
                                  <span className="truncate text-slate-700 dark:text-slate-300 pr-2">{p.supplier_name}</span>
                                  <span className="font-mono text-red-700 dark:text-red-400 shrink-0">{formatIDR(p.balance_due)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            }

            if (w.id === 'top_products') {
              if (!canInventory) return null;
              return (
                <section
                  key={w.id}
                  className={`${colSpan} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{w.title}</h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('inventory')}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      Kelola Stok
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-left">
                          <th className="py-2 font-medium">Produk</th>
                          <th className="py-2 font-medium text-right">Harga Jual</th>
                          <th className="py-2 font-medium text-right">Terjual</th>
                          <th className="py-2 font-medium text-right">Stok</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.topProducts.map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                            <td className="py-2.5 pr-2">
                              <p className="font-medium text-slate-900 dark:text-white">{p.name}</p>
                              <p className="text-[11px] font-mono text-slate-500">{p.sku} · {p.category}</p>
                            </td>
                            <td className="py-2.5 text-right font-mono">{formatIDR(p.sell_price)}</td>
                            <td className="py-2.5 text-right font-mono">{formatNumber(p.qty_sold)}</td>
                            <td className="py-2.5 text-right font-mono font-medium">{formatNumber(p.total_stock)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            }

            if (w.id === 'recent_journals') {
              if (!canAccounting) return null;
              return (
                <section
                  key={w.id}
                  className={`${colSpan} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{w.title}</h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('accounting')}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      Buku Besar
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {filteredJournals.map((j) => (
                      <div key={j.id} className="flex items-start justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 dark:text-white truncate">{j.description}</p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {j.journal_no} · {j.journal_date} · {j.source_type}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white shrink-0">
                          {formatIDR(j.total_debit)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            }

            return null;
          });
        })()}
      </div>
    </div>
  );
};

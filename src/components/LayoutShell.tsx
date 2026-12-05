import React, { useState } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  BookOpen,
  TrendingUp,
  ShoppingBag,
  Package,
  Landmark,
  Wrench,
  Layers,
  Shield,
  Search,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  Bell,
  Star,
  Building2,
  UtensilsCrossed,
} from 'lucide-react';
import type { AuthUser, Branch, Company, ModuleKey, Warehouse } from '../types/erp';
import { canAccessModule, ROLE_LABELS } from '../utils/rbac';

interface NavItem {
  key: ModuleKey;
  label: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard Utama', group: 'Utama', icon: LayoutDashboard },
  { key: 'pos', label: 'POS / Kasir', group: 'Utama', icon: ShoppingCart },
  { key: 'fnb', label: 'Restoran & F&B', group: 'Keuangan & Operasional', icon: UtensilsCrossed },
  { key: 'accounting', label: 'Akuntansi & Laporan', group: 'Keuangan & Operasional', icon: BookOpen },
  { key: 'sales', label: 'Penjualan & Piutang', group: 'Keuangan & Operasional', icon: TrendingUp },
  { key: 'purchasing', label: 'Pembelian & Utang', group: 'Keuangan & Operasional', icon: ShoppingBag },
  { key: 'inventory', label: 'Persediaan & Gudang', group: 'Keuangan & Operasional', icon: Package },
  { key: 'finance_ops', label: 'Kas, Aset, Pajak & BOM', group: 'Keuangan & Operasional', icon: Landmark },
  { key: 'builders', label: 'Customization Studio', group: 'Platform & Sistem', icon: Wrench },
  { key: 'architecture', label: 'Arsitektur, ERD & Sync', group: 'Platform & Sistem', icon: Layers },
  { key: 'organization', label: 'Perusahaan, Cabang & Gudang', group: 'Platform & Sistem', icon: Building2 },
  { key: 'admin', label: 'Admin, RBAC & Backup', group: 'Platform & Sistem', icon: Shield },
];

interface LayoutShellProps {
  user: AuthUser;
  brandName: string;
  activeModule: ModuleKey;
  onSelectModule: (m: ModuleKey) => void;
  companies: Company[];
  branches: Branch[];
  warehouses: Warehouse[];
  selectedCompanyId: number;
  selectedBranchId: number;
  selectedWarehouseId: number;
  onChangeCompany: (id: number) => void;
  onChangeBranch: (id: number) => void;
  onChangeWarehouse: (id: number) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
  notifications: Array<{ title: string; detail: string }>;
  globalSearch: string;
  onGlobalSearchChange: (val: string) => void;
  children: React.ReactNode;
}

export const LayoutShell: React.FC<LayoutShellProps> = ({
  user,
  brandName,
  activeModule,
  onSelectModule,
  companies,
  branches,
  warehouses,
  selectedCompanyId,
  selectedBranchId,
  selectedWarehouseId,
  onChangeCompany,
  onChangeBranch,
  onChangeWarehouse,
  darkMode,
  onToggleDark,
  onLogout,
  notifications,
  globalSearch,
  onGlobalSearchChange,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [favorites, setFavorites] = useState<ModuleKey[]>(['pos', 'accounting']);

  const visibleNavItems = NAV_ITEMS.filter((item) => canAccessModule(user.role, item.key));
  const visibleFavorites = favorites.filter((favKey) => canAccessModule(user.role, favKey));
  const companyBranches = branches.filter((b) => b.company_id === selectedCompanyId);
  const branchWarehouses = warehouses.filter((w) => w.company_id === selectedCompanyId);
  const activeNav = visibleNavItems.find((i) => i.key === activeModule) || visibleNavItems[0] || NAV_ITEMS[0];

  const toggleFavorite = (key: ModuleKey, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const groups = ['Utama', 'Keuangan & Operasional', 'Platform & Sistem'];

  const renderNavContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none" className="shrink-0" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="#0F766E" />
            <path d="M9 22L16 9L23 22H19.5L16 15.2L12.5 22H9Z" fill="white" />
            <rect x="13.5" y="19" width="5" height="2" fill="#99F6E4" />
          </svg>
          <span className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
            {brandName || 'AKUNTABLE ERP & POS'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Tutup menu navigasi"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Company, Branch & Warehouse Context Selectors */}
      <div className="px-3 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50/60 dark:bg-slate-900/60">
        <div>
          <label htmlFor="ctx-company" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            Entitas Perusahaan
          </label>
          <select
            id="ctx-company"
            value={selectedCompanyId}
            onChange={(e) => onChangeCompany(Number(e.target.value))}
            className="w-full px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label htmlFor="ctx-branch" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Cabang
            </label>
            <select
              id="ctx-branch"
              value={selectedBranchId}
              onChange={(e) => onChangeBranch(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {companyBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ctx-warehouse" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Gudang
            </label>
            <select
              id="ctx-warehouse"
              value={selectedWarehouseId}
              onChange={(e) => onChangeWarehouse(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              {branchWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Navigasi modul ERP" className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {visibleFavorites.length > 0 && (
          <div>
            <p className="px-2.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 mb-1.5">
              Menu Favorit
            </p>
            <div className="space-y-0.5">
              {visibleFavorites.map((favKey) => {
                const item = visibleNavItems.find((i) => i.key === favKey);
                if (!item) return null;
                const Icon = item.icon;
                const active = activeModule === item.key;
                return (
                  <button
                    key={`fav-${item.key}`}
                    type="button"
                    onClick={() => {
                      onSelectModule(item.key);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors text-left ${
                      active
                        ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {groups.map((grp) => {
          const groupItems = visibleNavItems.filter((i) => i.group === grp);
          if (groupItems.length === 0) return null;
          return (
            <div key={grp}>
              <p className="px-2.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500 mb-1.5">
                {grp}
              </p>
              <div className="space-y-0.5">
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.key;
                  const isFav = favorites.includes(item.key);
                  return (
                    <div key={item.key} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectModule(item.key);
                          setMobileOpen(false);
                        }}
                        className={`flex-1 flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors text-left min-w-0 ${
                          active
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => toggleFavorite(item.key, e)}
                        aria-label={isFav ? `Hapus ${item.label} dari favorit` : `Tandai ${item.label} sebagai favorit`}
                        className={`p-1.5 rounded-md transition-opacity ${
                          isFav
                            ? 'text-amber-500 opacity-100'
                            : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-amber-500'
                        }`}
                      >
                        <Star className="w-3.5 h-3.5" fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Footer User Info */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/70">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate" title={ROLE_LABELS[user.role] || user.role}>
            {user.role} · {user.email}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          aria-label="Keluar dari aplikasi"
          className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[280px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 no-print">
        <div className="sticky top-0 h-screen">{renderNavContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 h-full z-10">
            {renderNavContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (3-Zone Contract) */}
        <header className="sticky top-0 z-30 h-14 px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur flex items-center justify-between gap-4 no-print">
          {/* Zone 1: Menu toggle + Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline font-medium text-slate-700 dark:text-slate-300">AKUNTABLE</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-display font-semibold text-sm text-slate-900 dark:text-white truncate">
                {activeNav.label}
              </span>
            </div>
          </div>

          {/* Zone 2: Global Search */}
          <div className="hidden md:flex items-center flex-1 max-w-md relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Cari transaksi, SKU, nomor faktur, akun..."
              aria-label="Pencarian global ERP"
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Zone 3: Quick POS + Theme + Notifications */}
          <div className="flex items-center gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label={darkMode ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Buka pusat notifikasi"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors relative"
              >
                <Bell className="w-4 h-4" />
                {notifications.length > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-600 text-white text-[10px] font-mono flex items-center justify-center">
                    {notifications.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg p-3 z-50">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">Pusat Notifikasi</span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Tutup
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center">Semua operasional berjalan normal.</p>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {notifications.map((n, idx) => (
                        <div key={idx} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{n.detail}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {activeModule !== 'pos' && canAccessModule(user.role, 'pos') && (
              <button
                type="button"
                onClick={() => onSelectModule('pos')}
                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>Buka Kasir POS</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};

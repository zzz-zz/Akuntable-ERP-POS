/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import type {
  AuthUser,
  Branch,
  Company,
  DashboardWidgetConfig,
  ModuleKey,
  TaxRate,
  Warehouse,
} from './types/erp';
import { apiFetch, setAuthToken } from './utils/format';
import { canAccessModule, getDefaultModuleForRole, hasPermission } from './utils/rbac';
import { AuthView } from './components/AuthView';
import { LayoutShell } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { PosView } from './components/PosView';
import { AccountingView } from './components/AccountingView';
import { SalesPurchasingView } from './components/SalesPurchasingView';
import { InventoryView } from './components/InventoryView';
import { FinanceOpsView } from './components/FinanceOpsView';
import { BuilderStudioView } from './components/BuilderStudioView';
import { ArchitectureSyncView } from './components/ArchitectureSyncView';
import { OrganizationView } from './components/OrganizationView';
import { AdminSecurityView } from './components/AdminSecurityView';
import { FnbView } from './components/FnbView';

interface ContextResponse {
  companies: Company[];
  branches: Branch[];
  warehouses: Warehouse[];
  taxRates: TaxRate[];
  dashboardConfig: { widgets_json: string } | null;
  pageBranding: { brand_name: string } | null;
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [darkMode, setDarkMode] = useState(false);

  const [companies, setCompanies] = useState<Company[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [dashboardWidgets, setDashboardWidgets] = useState<DashboardWidgetConfig[]>([]);
  const [brandName, setBrandName] = useState('AKUNTABLE ERP & POS');

  const [selectedCompanyId, setSelectedCompanyId] = useState(1);
  const [selectedBranchId, setSelectedBranchId] = useState(1);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(1);
  const [globalSearch, setGlobalSearch] = useState('');
  const [notifications, setNotifications] = useState<Array<{ title: string; detail: string }>>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Keyboard shortcuts for fast ERP switching
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || !user) return;
      if (e.key === '1' && canAccessModule(user.role, 'dashboard')) setActiveModule('dashboard');
      if (e.key === '2' && canAccessModule(user.role, 'pos')) setActiveModule('pos');
      if (e.key === '3' && canAccessModule(user.role, 'accounting')) setActiveModule('accounting');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  const loadContext = async (cid: number) => {
    try {
      const qs = cid > 0 ? `?companyId=${cid}` : '';
      const ctx = await apiFetch<ContextResponse>(`/api/context${qs}`);
      setCompanies(ctx.companies);
      setBranches(ctx.branches);
      setWarehouses(ctx.warehouses);
      setTaxRates(ctx.taxRates);
      if (ctx.dashboardConfig?.widgets_json) {
        setDashboardWidgets(JSON.parse(ctx.dashboardConfig.widgets_json));
      }
      if (ctx.pageBranding?.brand_name) {
        setBrandName(ctx.pageBranding.brand_name);
      }

      const activeCompany = ctx.companies.find((c) => c.id === cid) || ctx.companies[0];
      const effectiveCid = activeCompany?.id ?? 0;
      if (effectiveCid && effectiveCid !== cid) {
        setSelectedCompanyId(effectiveCid);
      }

      const compBranches = ctx.branches.filter((b) => b.company_id === effectiveCid);
      const validBranch = compBranches.find((b) => b.id === selectedBranchId) || compBranches[0];
      if (validBranch) setSelectedBranchId(validBranch.id);

      const compWhs = ctx.warehouses.filter((w) => w.company_id === effectiveCid);
      const validWh = compWhs.find((w) => w.id === selectedWarehouseId) || compWhs[0];
      if (validWh) setSelectedWarehouseId(validWh.id);

      if (!effectiveCid) {
        setNotifications([]);
        return;
      }

      // Load real operational alerts only for modules permitted to this user's role
      const canInv = user && hasPermission(user.role, 'inventory:view');
      const canBld = user && hasPermission(user.role, 'builder:manage');
      const [invRes, bldRes] = await Promise.all([
        canInv
          ? apiFetch<{ products: Array<{ name: string; totalQty: number; min_stock: number }> }>(`/api/inventory?companyId=${effectiveCid}`).catch(() => ({ products: [] }))
          : Promise.resolve({ products: [] }),
        canBld
          ? apiFetch<{ approvals: Array<{ doc_no: string; status: string; module: string }> }>(`/api/builders?companyId=${effectiveCid}`).catch(() => ({ approvals: [] }))
          : Promise.resolve({ approvals: [] }),
      ]);
      const alerts: Array<{ title: string; detail: string }> = [];
      invRes.products
        .filter((p) => p.totalQty <= p.min_stock)
        .slice(0, 3)
        .forEach((p) => alerts.push({ title: 'Stok Minimum', detail: `${p.name} tersisa ${p.totalQty} unit` }));
      bldRes.approvals
        .filter((a) => a.status === 'PENDING')
        .forEach((a) => alerts.push({ title: 'Menunggu Approval', detail: `${a.doc_no} (${a.module})` }));
      setNotifications(alerts);
    } catch {
      // handled per view
    }
  };

  useEffect(() => {
    if (user) {
      loadContext(selectedCompanyId);
    }
  }, [user, selectedCompanyId, refreshTick]);

  const handleCompanyChange = (newCid: number) => {
    setSelectedCompanyId(newCid);
    const firstB = branches.find((b) => b.company_id === newCid);
    if (firstB) setSelectedBranchId(firstB.id);
    const firstW = warehouses.find((w) => w.company_id === newCid);
    if (firstW) setSelectedWarehouseId(firstW.id);
  };

  const resetClientSessionState = (initialCid = 0) => {
    setCompanies([]);
    setBranches([]);
    setWarehouses([]);
    setTaxRates([]);
    setDashboardWidgets([]);
    setBrandName('AKUNTABLE ERP & POS');
    setNotifications([]);
    setGlobalSearch('');
    setSelectedCompanyId(initialCid);
    setSelectedBranchId(0);
    setSelectedWarehouseId(0);
    setActiveModule('dashboard');
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    resetClientSessionState(0);
  };

  const activeCompanyName = companies.find((c) => c.id === selectedCompanyId)?.name || brandName;

  if (!user) {
    return (
      <AuthView
        onAuthenticated={(u) => {
          const initialCid = u.primaryCompanyId || u.companyIds?.[0] || 0;
          resetClientSessionState(initialCid);
          setActiveModule(getDefaultModuleForRole(u.role));
          setUser(u);
        }}
      />
    );
  }

  const effectiveModule: ModuleKey = canAccessModule(user.role, activeModule)
    ? activeModule
    : getDefaultModuleForRole(user.role);

  return (
    <LayoutShell
      user={user}
      brandName={brandName}
      activeModule={effectiveModule}
      onSelectModule={(m) => {
        if (canAccessModule(user.role, m)) setActiveModule(m);
      }}
      companies={companies}
      branches={branches}
      warehouses={warehouses}
      selectedCompanyId={selectedCompanyId}
      selectedBranchId={selectedBranchId}
      selectedWarehouseId={selectedWarehouseId}
      onChangeCompany={handleCompanyChange}
      onChangeBranch={setSelectedBranchId}
      onChangeWarehouse={setSelectedWarehouseId}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      onLogout={handleLogout}
      notifications={notifications}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      {effectiveModule === 'dashboard' && (
        <DashboardView
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          userRole={user.role}
          initialWidgets={dashboardWidgets}
          onNavigate={(m) => {
            if (canAccessModule(user.role, m)) setActiveModule(m);
          }}
          globalSearch={globalSearch}
        />
      )}

      {effectiveModule === 'pos' && (
        <PosView
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          warehouseId={selectedWarehouseId}
          taxRates={taxRates}
          onTransactionComplete={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'fnb' && (
        <FnbView
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          warehouseId={selectedWarehouseId}
          companyName={activeCompanyName}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'accounting' && (
        <AccountingView
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          companyName={activeCompanyName}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'sales' && (
        <SalesPurchasingView
          mode="sales"
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          warehouseId={selectedWarehouseId}
          companyName={activeCompanyName}
          taxRates={taxRates}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'purchasing' && (
        <SalesPurchasingView
          mode="purchasing"
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          warehouseId={selectedWarehouseId}
          companyName={activeCompanyName}
          taxRates={taxRates}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'inventory' && (
        <InventoryView
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          warehouseId={selectedWarehouseId}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'finance_ops' && (
        <FinanceOpsView
          companyId={selectedCompanyId}
          branchId={selectedBranchId}
          warehouseId={selectedWarehouseId}
          companyName={activeCompanyName}
          userRole={user.role}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'builders' && (
        <BuilderStudioView
          companyId={selectedCompanyId}
          onBrandUpdated={(b) => setBrandName(b)}
        />
      )}

      {effectiveModule === 'architecture' && (
        <ArchitectureSyncView companyId={selectedCompanyId} />
      )}

      {effectiveModule === 'organization' && (
        <OrganizationView
          selectedCompanyId={selectedCompanyId}
          selectedBranchId={selectedBranchId}
          selectedWarehouseId={selectedWarehouseId}
          onActivateContext={({ companyId, branchId, warehouseId }) => {
            if (companyId) setSelectedCompanyId(companyId);
            if (branchId) setSelectedBranchId(branchId);
            if (warehouseId) setSelectedWarehouseId(warehouseId);
            setRefreshTick((t) => t + 1);
          }}
          onOrgUpdated={() => setRefreshTick((t) => t + 1)}
        />
      )}

      {effectiveModule === 'admin' && (
        <AdminSecurityView
          currentUser={user}
          onSystemReset={(nextCid) => {
            if (nextCid && nextCid > 0) setSelectedCompanyId(nextCid);
            setRefreshTick((t) => t + 1);
          }}
        />
      )}
    </LayoutShell>
  );
}

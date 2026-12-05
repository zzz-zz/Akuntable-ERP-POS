import type { ModuleKey } from '../types/erp';

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  SUPERADMIN: ['*'],
  ADMINISTRATOR: ['*'],
  OWNER: ['*'],
  DIREKTUR: [
    'dashboard:view',
    'accounting:view',
    'accounting:approve',
    'sales:view',
    'sales:approve',
    'purchasing:view',
    'purchasing:approve',
    'inventory:view',
    'pos:use',
    'finance:view',
    'reports:view',
    'builder:manage',
    'sync:view',
    'sync:manage',
    'org:manage',
  ],
  FINANCE: [
    'dashboard:view',
    'accounting:view',
    'accounting:post',
    'finance:view',
    'finance:post',
    'sales:view',
    'purchasing:view',
    'reports:view',
    'sync:view',
  ],
  ACCOUNTING: [
    'dashboard:view',
    'accounting:view',
    'accounting:post',
    'reports:view',
    'finance:view',
    'inventory:view',
  ],
  PURCHASING: [
    'dashboard:view',
    'purchasing:view',
    'purchasing:create',
    'inventory:view',
  ],
  SALES: [
    'dashboard:view',
    'sales:view',
    'sales:create',
    'crm:view',
    'inventory:view',
  ],
  WAREHOUSE: [
    'dashboard:view',
    'inventory:view',
    'inventory:adjust',
    'manufacturing:view',
  ],
  CASHIER: [
    'dashboard:view',
    'pos:use',
  ],
  HR: [
    'dashboard:view',
    'hrm:view',
    'hrm:post',
  ],
  AUDITOR: [
    'dashboard:view',
    'accounting:view',
    'reports:view',
    'audit:view',
  ],
};

export const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Owner (Pemilik Perusahaan)',
  ADMINISTRATOR: 'Administrator Perusahaan',
  DIREKTUR: 'Direktur Operasional',
  FINANCE: 'Keuangan & Kas/Bank',
  ACCOUNTING: 'Akuntansi & Laporan',
  PURCHASING: 'Pembelian & Pemasok',
  SALES: 'Penjualan & Piutang',
  WAREHOUSE: 'Gudang & Produksi',
  CASHIER: 'Kasir (POS & F&B)',
  HR: 'SDM & Payroll',
  AUDITOR: 'Auditor (Baca & Audit)',
  SUPERADMIN: 'Superadmin Platform',
};

export const MODULE_REQUIRED_PERMISSIONS: Record<ModuleKey, string[]> = {
  dashboard: ['dashboard:view'],
  pos: ['pos:use'],
  fnb: ['pos:use'],
  accounting: ['accounting:view', 'reports:view'],
  sales: ['sales:view'],
  purchasing: ['purchasing:view'],
  inventory: ['inventory:view'],
  finance_ops: ['finance:view', 'manufacturing:view', 'hrm:view'],
  builders: ['builder:manage'],
  architecture: ['sync:view', 'sync:manage'],
  organization: ['org:manage'],
  admin: ['admin:manage', 'audit:view'],
};

export type FinanceOpsTab = 'cashbank' | 'assets' | 'tax' | 'manufacturing' | 'hrm';

export function hasPermission(role: string | undefined | null, permission: string): boolean {
  const upper = String(role || '').trim().toUpperCase();
  const perms = ROLE_PERMISSIONS[upper] || [];
  if (perms.includes('*')) return true;
  if (perms.includes(permission)) return true;
  const prefix = permission.split(':')[0];
  return perms.includes(`${prefix}:*`);
}

export function hasAnyPermission(role: string | undefined | null, permissions: string[]): boolean {
  return permissions.some((p) => hasPermission(role, p));
}

export function canAccessModule(role: string | undefined | null, moduleKey: ModuleKey): boolean {
  const required = MODULE_REQUIRED_PERMISSIONS[moduleKey] || [];
  if (required.length === 0) return false;
  return hasAnyPermission(role, required);
}

export function getAllowedModulesForRole(role: string | undefined | null): ModuleKey[] {
  const keys: ModuleKey[] = [
    'dashboard',
    'pos',
    'fnb',
    'accounting',
    'sales',
    'purchasing',
    'inventory',
    'finance_ops',
    'builders',
    'architecture',
    'organization',
    'admin',
  ];
  return keys.filter((k) => canAccessModule(role, k));
}

export function getDefaultModuleForRole(role: string | undefined | null): ModuleKey {
  if (canAccessModule(role, 'dashboard')) return 'dashboard';
  const allowed = getAllowedModulesForRole(role);
  return allowed[0] ?? 'dashboard';
}

export function getAllowedFinanceOpsTabs(role: string | undefined | null): FinanceOpsTab[] {
  const tabs: FinanceOpsTab[] = [];
  if (hasAnyPermission(role, ['finance:view'])) {
    tabs.push('cashbank');
  }
  if (hasAnyPermission(role, ['accounting:view', 'finance:view'])) {
    tabs.push('assets', 'tax');
  }
  if (hasAnyPermission(role, ['manufacturing:view', 'inventory:adjust'])) {
    tabs.push('manufacturing');
  }
  if (hasAnyPermission(role, ['hrm:view', 'accounting:post', 'finance:post'])) {
    tabs.push('hrm');
  }
  return tabs;
}

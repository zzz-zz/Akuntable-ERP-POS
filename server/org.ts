export interface CompanyInput {
  code?: unknown;
  name?: unknown;
  businessType?: unknown;
  npwp?: unknown;
  nib?: unknown;
  address?: unknown;
  currency?: unknown;
  fiscalYear?: unknown;
  branchCode?: unknown;
  branchName?: unknown;
  branchCity?: unknown;
  branchPhone?: unknown;
  warehouseCode?: unknown;
  warehouseName?: unknown;
  warehouseAddress?: unknown;
}

export interface NormalizedCompanyInput {
  code: string;
  name: string;
  businessType: string;
  npwp: string;
  nib: string;
  address: string;
  currency: string;
  fiscalYear: number;
  branchCode: string;
  branchName: string;
  branchCity: string;
  branchPhone: string;
  warehouseCode: string;
  warehouseName: string;
  warehouseAddress: string;
}

export interface BranchInput {
  companyId?: unknown;
  code?: unknown;
  name?: unknown;
  city?: unknown;
  phone?: unknown;
  isHq?: unknown;
  createDefaultWarehouse?: unknown;
  warehouseCode?: unknown;
  warehouseName?: unknown;
  warehouseAddress?: unknown;
}

export interface NormalizedBranchInput {
  companyId: number;
  code: string;
  name: string;
  city: string;
  phone: string;
  isHq: boolean;
  createDefaultWarehouse: boolean;
  warehouseCode: string;
  warehouseName: string;
  warehouseAddress: string;
}

export interface WarehouseInput {
  companyId?: unknown;
  branchId?: unknown;
  code?: unknown;
  name?: unknown;
  address?: unknown;
}

export interface NormalizedWarehouseInput {
  companyId: number;
  branchId: number;
  code: string;
  name: string;
  address: string;
}

export function normalizeOrgCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 20);
}

const VALID_BUSINESS_TYPES = new Set([
  'RETAIL_DISTRIBUTION',
  'MANUFACTURING',
  'SERVICES_HARDWARE',
  'FNB_HOSPITALITY',
  'TRADING',
  'FOUNDATION',
]);

export function validateCompanyInput(input: CompanyInput): { ok: true; data: NormalizedCompanyInput } | { ok: false; error: string } {
  const code = normalizeOrgCode(input.code);
  const name = String(input.name || '').trim();
  if (code.length < 2) {
    return { ok: false, error: 'Kode perusahaan minimal 2 karakter (huruf/angka).' };
  }
  if (name.length < 3) {
    return { ok: false, error: 'Nama perusahaan minimal 3 karakter.' };
  }

  const rawBiz = String(input.businessType || 'RETAIL_DISTRIBUTION').trim().toUpperCase();
  const businessType = VALID_BUSINESS_TYPES.has(rawBiz) ? rawBiz : 'TRADING';
  const currency = normalizeOrgCode(input.currency || 'IDR') || 'IDR';
  const parsedYear = Number(input.fiscalYear || new Date().getFullYear());
  const fiscalYear = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100 ? parsedYear : 2026;
  const address = String(input.address || '').trim();
  const branchCity = String(input.branchCity || '').trim() || 'Jakarta';
  const branchCode = normalizeOrgCode(input.branchCode) || `${code}-01`;
  const branchName = String(input.branchName || '').trim() || `Kantor Pusat ${name}`;
  const branchPhone = String(input.branchPhone || '').trim();
  const warehouseCode = normalizeOrgCode(input.warehouseCode) || `WH-${code}`;
  const warehouseName = String(input.warehouseName || '').trim() || `Gudang Utama ${name}`;
  const warehouseAddress = String(input.warehouseAddress || '').trim() || address;

  return {
    ok: true,
    data: {
      code,
      name,
      businessType,
      npwp: String(input.npwp || '').trim(),
      nib: String(input.nib || '').trim(),
      address,
      currency,
      fiscalYear,
      branchCode,
      branchName,
      branchCity,
      branchPhone,
      warehouseCode,
      warehouseName,
      warehouseAddress,
    },
  };
}

export function validateBranchInput(input: BranchInput): { ok: true; data: NormalizedBranchInput } | { ok: false; error: string } {
  const companyId = Number(input.companyId);
  const code = normalizeOrgCode(input.code);
  const name = String(input.name || '').trim();
  const city = String(input.city || '').trim();

  if (!Number.isInteger(companyId) || companyId <= 0) {
    return { ok: false, error: 'Perusahaan induk wajib dipilih.' };
  }
  if (code.length < 2) {
    return { ok: false, error: 'Kode cabang minimal 2 karakter (mis. BDG-02).' };
  }
  if (name.length < 3) {
    return { ok: false, error: 'Nama cabang minimal 3 karakter.' };
  }
  if (city.length < 2) {
    return { ok: false, error: 'Kota cabang wajib diisi.' };
  }

  const createDefaultWarehouse = Boolean(input.createDefaultWarehouse);
  const warehouseCode = normalizeOrgCode(input.warehouseCode) || `WH-${code}`;
  const warehouseName = String(input.warehouseName || '').trim() || `Gudang ${name}`;
  const warehouseAddress = String(input.warehouseAddress || '').trim() || city;

  return {
    ok: true,
    data: {
      companyId,
      code,
      name,
      city,
      phone: String(input.phone || '').trim(),
      isHq: Boolean(input.isHq),
      createDefaultWarehouse,
      warehouseCode,
      warehouseName,
      warehouseAddress,
    },
  };
}

export function validateWarehouseInput(input: WarehouseInput): { ok: true; data: NormalizedWarehouseInput } | { ok: false; error: string } {
  const companyId = Number(input.companyId);
  const branchId = Number(input.branchId);
  const code = normalizeOrgCode(input.code);
  const name = String(input.name || '').trim();

  if (!Number.isInteger(companyId) || companyId <= 0) {
    return { ok: false, error: 'Perusahaan wajib dipilih.' };
  }
  if (!Number.isInteger(branchId) || branchId <= 0) {
    return { ok: false, error: 'Cabang penempatan gudang wajib dipilih.' };
  }
  if (code.length < 2) {
    return { ok: false, error: 'Kode gudang minimal 2 karakter (mis. WH-SBY2).' };
  }
  if (name.length < 3) {
    return { ok: false, error: 'Nama gudang minimal 3 karakter.' };
  }

  return {
    ok: true,
    data: {
      companyId,
      branchId,
      code,
      name,
      address: String(input.address || '').trim(),
    },
  };
}

export interface CompanyUsageMetrics {
  journalsCount: number;
  salesCount: number;
  purchasesCount: number;
  posCount: number;
  cashBankCount: number;
  assetsCount: number;
  productsCount: number;
}

export function evaluateCompanyDeletable(params: {
  totalCompanies: number;
  usage: CompanyUsageMetrics;
}): { deletable: boolean; usageTotal: number; reason?: string } {
  const u = params.usage;
  const usageTotal =
    Number(u.journalsCount || 0) +
    Number(u.salesCount || 0) +
    Number(u.purchasesCount || 0) +
    Number(u.posCount || 0) +
    Number(u.cashBankCount || 0) +
    Number(u.assetsCount || 0) +
    Number(u.productsCount || 0);

  if (params.totalCompanies <= 1) {
    return {
      deletable: false,
      usageTotal,
      reason: 'Tidak dapat menghapus satu-satunya entitas perusahaan yang tersisa.',
    };
  }
  if (usageTotal > 0) {
    return {
      deletable: false,
      usageTotal,
      reason: `Perusahaan masih memiliki ${usageTotal} data transaksi/produk/aset aktif dan tidak dapat dihapus.`,
    };
  }
  return { deletable: true, usageTotal: 0 };
}

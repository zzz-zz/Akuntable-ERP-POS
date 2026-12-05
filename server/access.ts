export interface UserAccessScope {
  id: number;
  role: string;
  allowedCompanyIds: number[] | 'ALL';
}

export function isPlatformSuperadmin(role: string | undefined | null): boolean {
  return String(role || '').trim().toUpperCase() === 'SUPERADMIN';
}

export function isOwnerRole(role: string | undefined | null): boolean {
  return String(role || '').trim().toUpperCase() === 'OWNER';
}

export function computeEffectiveCompanyScope(params: {
  userId: number;
  role: string;
  ownedCompanyIds: number[];
  assignedCompanyIds: number[];
  companyOwners?: Record<number, number | null>;
  ownerUserId?: number | null;
}): number[] | 'ALL' {
  if (isPlatformSuperadmin(params.role)) {
    return 'ALL';
  }
  if (isOwnerRole(params.role)) {
    return Array.from(new Set(params.ownedCompanyIds.filter((id) => Number.isInteger(id) && id > 0)));
  }
  const uniqueAssigned = Array.from(new Set(params.assignedCompanyIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (params.ownerUserId && params.companyOwners) {
    return uniqueAssigned.filter((cid) => params.companyOwners![cid] === params.ownerUserId);
  }
  return uniqueAssigned;
}

export interface CompanyOwnerRecord {
  id: number;
  code: string;
  name?: string;
  ownerUserId: number | null;
}

export function validateSingleOwnerPerCompany(params: {
  targetUserId: number | null;
  targetRole: string;
  companyIds: number[];
  companies: CompanyOwnerRecord[];
}): { ok: true } | { ok: false; status: number; error: string } {
  if (!isOwnerRole(params.targetRole)) {
    return { ok: true };
  }
  const companyMap = new Map(params.companies.map((c) => [c.id, c]));
  for (const cid of params.companyIds) {
    const comp = companyMap.get(cid);
    if (!comp) {
      return { ok: false, status: 404, error: `Perusahaan #${cid} tidak ditemukan.` };
    }
    if (comp.ownerUserId !== null && comp.ownerUserId !== params.targetUserId) {
      return {
        ok: false,
        status: 409,
        error: `Satu perusahaan hanya dapat memiliki satu Owner. Perusahaan ${comp.code}${comp.name ? ` (${comp.name})` : ''} sudah dimiliki oleh Owner lain.`,
      };
    }
  }
  return { ok: true };
}

export function canAccessCompany(allowedCompanyIds: number[] | 'ALL', companyId: number): boolean {
  if (!Number.isInteger(companyId) || companyId <= 0) return false;
  if (allowedCompanyIds === 'ALL') return true;
  return allowedCompanyIds.includes(companyId);
}

export function resolveScopedCompanyId(params: {
  allowed: number[] | 'ALL';
  requestedCompanyId?: unknown;
  fallbackCompanyId?: number;
}): { ok: true; companyId: number } | { ok: false; status: number; error: string } {
  const raw = params.requestedCompanyId;
  const hasExplicit = raw !== undefined && raw !== null && String(raw).trim() !== '';

  if (hasExplicit) {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return { ok: false, status: 400, error: 'ID perusahaan tidak valid.' };
    }
    if (!canAccessCompany(params.allowed, parsed)) {
      return {
        ok: false,
        status: 403,
        error: 'Akses ditolak. Anda hanya dapat membuka data perusahaan yang Anda miliki.',
      };
    }
    return { ok: true, companyId: parsed };
  }

  if (params.allowed === 'ALL') {
    return { ok: true, companyId: params.fallbackCompanyId && params.fallbackCompanyId > 0 ? params.fallbackCompanyId : 1 };
  }

  if (params.allowed.length === 0) {
    return {
      ok: false,
      status: 403,
      error: 'Akun Anda belum terhubung ke perusahaan mana pun. Tambahkan perusahaan baru terlebih dahulu.',
    };
  }

  return { ok: true, companyId: params.allowed[0] };
}

export function normalizeCompanyIdsInput(rawIds: unknown, primaryCompanyId?: unknown): number[] {
  const list = Array.isArray(rawIds) ? rawIds : [];
  const set = new Set<number>();
  for (const item of list) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0) set.add(n);
  }
  const p = Number(primaryCompanyId);
  if (Number.isInteger(p) && p > 0) {
    // Ensure primary comes first
    return [p, ...Array.from(set).filter((id) => id !== p)];
  }
  return Array.from(set);
}

export interface AdminUserMutationInput {
  name?: unknown;
  email?: unknown;
  password?: unknown;
  role?: unknown;
  isActive?: unknown;
  companyIds?: unknown;
  primaryCompanyId?: unknown;
}

export interface NormalizedAdminUserMutation {
  name: string;
  email: string;
  password: string;
  role: string;
  isActive: boolean;
  companyIds: number[];
  primaryCompanyId: number | null;
}

export function validateAdminUserPayload(params: {
  input: AdminUserMutationInput;
  actorRole: string;
  actorAllowedCompanyIds: number[] | 'ALL';
  availableRoles: string[];
  existingCompanyIds?: number[];
  isEdit?: boolean;
}): { ok: true; data: NormalizedAdminUserMutation } | { ok: false; status: number; error: string } {
  const name = String(params.input.name || '').trim();
  const email = String(params.input.email || '').trim().toLowerCase();
  const password = String(params.input.password || '');
  const role = String(params.input.role || '').trim().toUpperCase();
  const isActive = params.input.isActive === undefined ? true : Boolean(params.input.isActive);

  if (name.length < 2) {
    return { ok: false, status: 400, error: 'Nama pengguna minimal 2 karakter.' };
  }
  if (!email.includes('@') || email.length < 5) {
    return { ok: false, status: 400, error: 'Alamat email perusahaan tidak valid.' };
  }
  if (!params.isEdit && password.length < 6) {
    return { ok: false, status: 400, error: 'Password minimal 6 karakter wajib diisi.' };
  }
  if (params.isEdit && password.length > 0 && password.length < 6) {
    return { ok: false, status: 400, error: 'Password baru minimal 6 karakter.' };
  }
  if (!params.availableRoles.includes(role)) {
    return { ok: false, status: 400, error: `Role "${role}" tidak dikenali dalam sistem.` };
  }

  const actorIsSuper = isPlatformSuperadmin(params.actorRole);
  const actorAllowed = params.actorAllowedCompanyIds;
  if (!actorIsSuper && role === 'SUPERADMIN') {
    return { ok: false, status: 403, error: 'Role SUPERADMIN tidak dapat ditetapkan.' };
  }
  if (!actorIsSuper && !isOwnerRole(params.actorRole) && role === 'OWNER') {
    return { ok: false, status: 403, error: 'Hanya Owner yang dapat mengelola akun Owner.' };
  }

  let companyIds = normalizeCompanyIdsInput(params.input.companyIds, params.input.primaryCompanyId);
  if (companyIds.length === 0 && !actorIsSuper && Array.isArray(actorAllowed) && actorAllowed.length > 0) {
    companyIds = [actorAllowed[0]];
  }

  if (role !== 'SUPERADMIN' && companyIds.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'Pilih minimal 1 perusahaan yang dimiliki/diakses oleh pengguna ini.',
    };
  }

  if (!actorIsSuper && Array.isArray(actorAllowed)) {
    const unauthorized = companyIds.filter((cid) => !actorAllowed.includes(cid));
    if (unauthorized.length > 0) {
      return {
        ok: false,
        status: 403,
        error: 'Anda tidak memiliki izin memberikan akses ke perusahaan di luar kepemilikan Anda.',
      };
    }
  }

  // Verify existing user belongs to actor's scope on edit
  if (params.isEdit && !actorIsSuper && Array.isArray(actorAllowed)) {
    const existing = params.existingCompanyIds || [];
    const sharesCompany = existing.some((cid) => actorAllowed.includes(cid));
    if (!sharesCompany) {
      return {
        ok: false,
        status: 403,
        error: 'Anda tidak dapat mengedit pengguna dari perusahaan lain.',
      };
    }
  }

  return {
    ok: true,
    data: {
      name,
      email,
      password,
      role,
      isActive,
      companyIds,
      primaryCompanyId: companyIds[0] ?? null,
    },
  };
}

export function evaluateAdminUserDeletion(params: {
  actorId: number;
  actorRole: string;
  targetId: number;
  targetRole: string;
  targetCompanyIds: number[];
  actorAllowedCompanyIds: number[] | 'ALL';
  activeSuperadminCount: number;
}): { ok: true } | { ok: false; status: number; error: string } {
  if (params.actorId === params.targetId) {
    return { ok: false, status: 400, error: 'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif login.' };
  }

  const actorIsSuper = isPlatformSuperadmin(params.actorRole);
  const targetIsSuper = isPlatformSuperadmin(params.targetRole);
  const actorAllowed = params.actorAllowedCompanyIds;

  if (!actorIsSuper && targetIsSuper) {
    return { ok: false, status: 403, error: 'Anda tidak memiliki izin menghapus akun ini.' };
  }

  if (isOwnerRole(params.targetRole) && !actorIsSuper) {
    return { ok: false, status: 403, error: 'Akun Owner pemilik perusahaan tidak dapat dihapus oleh pengguna lain.' };
  }

  if (!actorIsSuper && Array.isArray(actorAllowed)) {
    const sharesCompany = params.targetCompanyIds.some((cid) => actorAllowed.includes(cid));
    if (!sharesCompany) {
      return { ok: false, status: 403, error: 'Anda tidak dapat menghapus pengguna dari perusahaan lain.' };
    }
  }

  if (targetIsSuper && params.activeSuperadminCount <= 1) {
    return { ok: false, status: 400, error: 'Tidak dapat menghapus satu-satunya akun SUPERADMIN yang tersisa.' };
  }

  return { ok: true };
}

export function validateConfirmationPhrase(expected: string, actual: unknown): boolean {
  return String(actual || '').trim() === expected.trim();
}

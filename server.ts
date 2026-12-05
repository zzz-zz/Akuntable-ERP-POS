import 'dotenv/config';
import express, { type Response } from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import {
  bootstrapCompanyDefaults,
  db,
  initSchema,
  postJournalInternal,
  purgeCompanyDataInternal,
  recordAudit,
  resetApplicationToZeroInternal,
  seedFnbTablesForBranch,
  seedInitialData,
  withTransaction,
} from './server/db';
import {
  evaluateCompanyDeletable,
  validateBranchInput,
  validateCompanyInput,
  validateWarehouseInput,
} from './server/org';
import {
  canAccessCompany,
  computeEffectiveCompanyScope,
  evaluateAdminUserDeletion,
  isOwnerRole,
  isPlatformSuperadmin,
  resolveScopedCompanyId,
  validateAdminUserPayload,
  validateConfirmationPhrase,
  validateSingleOwnerPerCompany,
} from './server/access';
import {
  buildCashFlowComparison,
  buildFinancialComparison,
  buildFixedAssetAcquisitionLines,
  buildFixedAssetDisposalLines,
  buildGeneralLedgerWithDailyBalances,
  buildPurchaseJournalLines,
  buildSalesJournalLines,
  calculateDocumentTotals,
  calculateMovingAverageCost,
  computeCashFlowStatement,
  computeFinancialStatements,
  roundMoney,
  validateJournalBalance,
  type AccountType,
  type CashFlowJournalInput,
  type CashFlowJournalLine,
  type JournalLineInput,
  type RawLedgerEntry,
} from './server/accounting';
import {
  computeFnbRecipeCost,
  computeIngredientDeductions,
  inferRecipeUnitDefaults,
  roundQty4,
  type IngredientRole,
  type IngredientSourceType,
} from './server/fnb';
import {
  hashPassword,
  hasAnyPermission,
  hasPermission,
  requireAnyPermission,
  requirePermission,
  ROLE_PERMISSIONS,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type AuthenticatedRequest,
} from './server/auth';
import {
  ERD_DOMAINS,
  ERP_ARCHITECTURE_LAYERS,
  GOOGLE_APPS_SCRIPT_CODE,
  GOOGLE_SHEETS_STRUCTURE,
  MYSQL_8_MIGRATION_SQL,
} from './server/erp-blueprints';

initSchema();
seedInitialData();

const app = express();
app.use(express.json({ limit: '2mb' }));

// Security headers & basic in-memory rate limiter for auth endpoints
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, max = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count += 1;
  return true;
}

function nextDocNo(prefix: string, table: string, col: string, companyId: number): string {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE company_id = ?`)
    .get(companyId) as { cnt: number };
  const seq = String((row?.cnt || 0) + 1).padStart(4, '0');
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  return `${prefix}-${ym}-${seq}`;
}

function nextJournalNo(companyId: number): string {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM journals WHERE company_id = ?`)
    .get(companyId) as { cnt: number };
  const seq = String((row?.cnt || 0) + 1).padStart(4, '0');
  return `JV-2026-${seq}`;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function getUserOwnerId(user: {
  id: number;
  role: string;
  owner_user_id?: number | null;
  company_id?: number | null;
}): number | null {
  if (isOwnerRole(user.role)) return user.id;
  if (user.owner_user_id && user.owner_user_id > 0) return user.owner_user_id;
  if (user.company_id && user.company_id > 0) {
    const comp = db.prepare('SELECT owner_user_id FROM companies WHERE id = ?').get(user.company_id) as
      | { owner_user_id: number | null }
      | undefined;
    if (comp?.owner_user_id) return comp.owner_user_id;
  }
  const linked = db
    .prepare(`
      SELECT c.owner_user_id
      FROM user_companies uc
      JOIN companies c ON c.id = uc.company_id
      WHERE uc.user_id = ? AND c.owner_user_id IS NOT NULL
      ORDER BY c.id LIMIT 1
    `)
    .get(user.id) as { owner_user_id: number | null } | undefined;
  return linked?.owner_user_id ?? null;
}

function getUserCompanyIds(userId: number): number[] {
  const userRow = db
    .prepare('SELECT id, role, company_id, owner_user_id FROM users WHERE id = ?')
    .get(userId) as
    | { id: number; role: string; company_id: number | null; owner_user_id: number | null }
    | undefined;

  if (userRow && isOwnerRole(userRow.role)) {
    const owned = db
      .prepare('SELECT id FROM companies WHERE owner_user_id = ? ORDER BY id')
      .all(userId) as Array<{ id: number }>;
    const ownedIds = owned.map((r) => r.id);
    if (userRow.company_id && ownedIds.includes(userRow.company_id)) {
      return [userRow.company_id, ...ownedIds.filter((id) => id !== userRow.company_id)];
    }
    return ownedIds;
  }

  const rows = db
    .prepare('SELECT company_id FROM user_companies WHERE user_id = ? ORDER BY company_id')
    .all(userId) as Array<{ company_id: number }>;
  const set = new Set<number>();
  if (userRow?.company_id && userRow.company_id > 0) set.add(userRow.company_id);
  for (const r of rows) {
    if (r.company_id > 0) set.add(r.company_id);
  }
  return Array.from(set);
}

function getUserAllowedCompanyIds(
  userId: number,
  role: string,
  primaryCompanyId: number | null,
  ownerUserId?: number | null,
): number[] | 'ALL' {
  if (isPlatformSuperadmin(role)) return 'ALL';
  if (isOwnerRole(role)) {
    const owned = db
      .prepare('SELECT id FROM companies WHERE owner_user_id = ? ORDER BY id')
      .all(userId) as Array<{ id: number }>;
    const ownedIds = owned.map((r) => r.id);
    if (primaryCompanyId && ownedIds.includes(primaryCompanyId)) {
      return [primaryCompanyId, ...ownedIds.filter((id) => id !== primaryCompanyId)];
    }
    return ownedIds;
  }

  const assignedIds = getUserCompanyIds(userId);
  const allComps = db.prepare('SELECT id, owner_user_id FROM companies').all() as Array<{
    id: number;
    owner_user_id: number | null;
  }>;
  const companyOwners: Record<number, number | null> = {};
  for (const c of allComps) companyOwners[c.id] = c.owner_user_id ?? null;

  const scoped = computeEffectiveCompanyScope({
    userId,
    role,
    ownedCompanyIds: [],
    assignedCompanyIds: assignedIds,
    companyOwners,
    ownerUserId: ownerUserId ?? null,
  });
  if (scoped === 'ALL') return 'ALL';
  if (primaryCompanyId && scoped.includes(primaryCompanyId)) {
    return [primaryCompanyId, ...scoped.filter((id) => id !== primaryCompanyId)];
  }
  return scoped;
}

function assertCompanyAccess(req: AuthenticatedRequest, res: Response, companyId: number): boolean {
  const allowed = req.authUser?.allowedCompanyIds;
  if (!allowed) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return false;
  }
  if (!canAccessCompany(allowed, companyId)) {
    res.status(403).json({
      error: 'Akses ditolak. Anda hanya dapat membuka data perusahaan yang Anda miliki.',
    });
    return false;
  }
  return true;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: () => void) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk kembali.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Token sesi tidak valid atau kedaluwarsa.' });
    return;
  }
  const session = db
    .prepare('SELECT id, user_id, owner_user_id, expires_at FROM sessions WHERE id = ?')
    .get(payload.sid) as { id: string; user_id: number; owner_user_id: number | null; expires_at: number } | undefined;
  if (!session || Date.now() > session.expires_at) {
    res.status(401).json({ error: 'Sesi telah berakhir. Silakan login ulang.' });
    return;
  }
  const user = db
    .prepare('SELECT id, name, email, role, is_active, company_id, owner_user_id FROM users WHERE id = ?')
    .get(session.user_id) as
    | {
        id: number;
        name: string;
        email: string;
        role: string;
        is_active: number;
        company_id: number | null;
        owner_user_id: number | null;
      }
    | undefined;
  if (!user || !user.is_active) {
    res.status(401).json({ error: 'Akun pengguna nonaktif atau tidak ditemukan.' });
    return;
  }

  const ownerUserId = session.owner_user_id ?? getUserOwnerId(user);
  const allowedCompanyIds = getUserAllowedCompanyIds(user.id, user.role, user.company_id, ownerUserId);
  const primaryCompanyId =
    Array.isArray(allowedCompanyIds) && allowedCompanyIds.length > 0
      ? allowedCompanyIds.includes(user.company_id || 0)
        ? user.company_id
        : allowedCompanyIds[0]
      : user.company_id;

  req.authUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    ownerUserId,
    sessionId: session.id,
    primaryCompanyId: primaryCompanyId ?? null,
    allowedCompanyIds,
  };

  // Enforce strict company ownership on company-scoped requests for all non-SUPERADMIN roles
  if (allowedCompanyIds !== 'ALL') {
    const pathUrl = req.path || '';
    const skipAutoScope =
      pathUrl.startsWith('/api/auth/') ||
      pathUrl.startsWith('/api/admin/') ||
      (pathUrl === '/api/org/companies' && req.method === 'POST');

    if (!skipAutoScope) {
      const qCid = req.query.companyId;
      const bCid = req.body && typeof req.body === 'object' ? req.body.companyId : undefined;
      const hasQuery = qCid !== undefined && qCid !== null && String(qCid).trim() !== '';
      const hasBody = bCid !== undefined && bCid !== null && String(bCid).trim() !== '';

      if (hasQuery && hasBody && Number(qCid) !== Number(bCid)) {
        res.status(400).json({ error: 'Parameter companyId pada query dan body tidak konsisten.' });
        return;
      }

      const explicitCompanyId = hasQuery ? qCid : hasBody ? bCid : undefined;
      const hasExplicit =
        explicitCompanyId !== undefined && explicitCompanyId !== null && String(explicitCompanyId).trim() !== '';

      if (hasExplicit) {
        const scoped = resolveScopedCompanyId({
          allowed: allowedCompanyIds,
          requestedCompanyId: explicitCompanyId,
        });
        if (!scoped.ok) {
          res.status(scoped.status).json({ error: scoped.error });
          return;
        }
      } else if (allowedCompanyIds.length > 0) {
        const defaultCid = allowedCompanyIds[0];
        if (req.query.companyId === undefined) {
          req.query.companyId = String(defaultCid);
        }
        if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.companyId === undefined) {
          req.body.companyId = defaultCid;
        }
      } else if (pathUrl !== '/api/org/overview' && pathUrl !== '/api/context') {
        res.status(403).json({
          error: 'Akun Anda belum memiliki perusahaan. Tambahkan perusahaan baru terlebih dahulu.',
        });
        return;
      }
    }
  }

  next();
}

function createSessionForUser(user: {
  id: number;
  name: string;
  email: string;
  role: string;
  company_id?: number | null;
  owner_user_id?: number | null;
}) {
  const sid = crypto.randomUUID();
  const exp = Date.now() + 1000 * 60 * 60 * 12; // 12h
  const ownerUserId = getUserOwnerId(user);
  db.prepare('INSERT INTO sessions (id, user_id, owner_user_id, expires_at) VALUES (?, ?, ?, ?)').run(
    sid,
    user.id,
    ownerUserId,
    exp,
  );
  const token = signSessionToken({ sid, uid: user.id, ownerUserId, email: user.email, role: user.role, exp });
  const scoped = getUserAllowedCompanyIds(user.id, user.role, user.company_id ?? null, ownerUserId);
  const companyIds = scoped === 'ALL' ? getUserCompanyIds(user.id) : scoped;
  const primaryCompanyId =
    user.company_id && companyIds.includes(user.company_id) ? user.company_id : companyIds[0] ?? null;
  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      ownerUserId,
      primaryCompanyId,
      companyIds,
    },
  };
}

// ======================= AUTH ROUTES =======================

app.get('/api/auth/status', (_req, res) => {
  const ownerCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role IN ('OWNER','SUPERADMIN','ADMINISTRATOR')")
    .get() as { cnt: number };
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  res.json({
    needsInitialSetup: ownerCount.cnt === 0 && !hasEnvPasscode,
    hasEnvPasscode,
  });
});

app.post('/api/auth/setup-admin', (req, res) => {
  const ip = req.ip || 'local';
  if (!checkRateLimit(`setup:${ip}`, 15)) {
    res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi sebentar.' });
    return;
  }
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (hasEnvPasscode) {
    res.status(409).json({ error: 'Admin passcode sudah dikonfigurasi di environment server.' });
    return;
  }
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Nama, email valid, dan password minimal 6 karakter wajib diisi.' });
    return;
  }

  try {
    const result = withTransaction(() => {
      const existing = db
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role IN ('OWNER','SUPERADMIN','ADMINISTRATOR')")
        .get() as { cnt: number };
      if (existing.cnt > 0) {
        throw new Error('ALREADY_CLAIMED');
      }
      const unownedCompanies = db
        .prepare('SELECT id FROM companies WHERE owner_user_id IS NULL ORDER BY id')
        .all() as Array<{ id: number }>;
      const cid = unownedCompanies[0]?.id ?? null;
      const firstBranch = cid
        ? (db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY id LIMIT 1').get(cid) as { id: number } | undefined)
        : undefined;
      const passwordHash = hashPassword(String(password));
      const cleanEmail = String(email).trim().toLowerCase();
      const cleanName = String(name).trim();
      const info = db
        .prepare(`INSERT INTO users (name, email, password_hash, role, company_id, branch_id) VALUES (?, ?, ?, 'OWNER', ?, ?)`)
        .run(cleanName, cleanEmail, passwordHash, cid, firstBranch?.id ?? null);
      const userId = Number(info.lastInsertRowid);
      db.prepare('UPDATE users SET owner_user_id = ? WHERE id = ?').run(userId, userId);

      // Assign all initial unowned companies strictly to the first Owner (1 company -> 1 owner)
      for (const comp of unownedCompanies) {
        db.prepare('UPDATE companies SET owner_user_id = ? WHERE id = ? AND owner_user_id IS NULL').run(userId, comp.id);
        db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)').run(userId, comp.id);
      }

      recordAudit({
        companyId: cid ?? undefined,
        userId,
        userEmail: cleanEmail,
        action: 'CLAIM_OWNER',
        entityType: 'users',
        entityId: userId,
        summary: `Owner pertama terdaftar: ${cleanEmail} (${unownedCompanies.length} perusahaan awal)`,
      });
      return createSessionForUser({
        id: userId,
        name: cleanName,
        email: cleanEmail,
        role: 'OWNER',
        company_id: cid,
        owner_user_id: userId,
      });
    });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
      res.status(409).json({ error: 'Akun Owner utama sudah terdaftar sebelumnya. Silakan Login.' });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat akun owner.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const ip = req.ip || 'local';
  if (!checkRateLimit(`login:${ip}`, 30)) {
    res.status(429).json({ error: 'Terlalu banyak percobaan login. Tunggu 1 menit.' });
    return;
  }
  const { email, password } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPass = String(password || '');
  if (!cleanEmail || !rawPass) {
    res.status(400).json({ error: 'Email dan password wajib diisi.' });
    return;
  }

  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass && cleanEmail === 'admin@akuntable.id') {
    const a = Buffer.from(rawPass);
    const b = Buffer.from(envPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      let adminUser = db
        .prepare('SELECT id, name, email, role, company_id, owner_user_id FROM users WHERE email = ?')
        .get(cleanEmail) as
        | { id: number; name: string; email: string; role: string; company_id: number | null; owner_user_id: number | null }
        | undefined;
      if (!adminUser) {
        const firstComp = db.prepare('SELECT id FROM companies WHERE owner_user_id IS NULL ORDER BY id LIMIT 1').get() as
          | { id: number }
          | undefined;
        const cid = firstComp?.id ?? null;
        const firstBranch = cid
          ? (db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY id LIMIT 1').get(cid) as { id: number } | undefined)
          : undefined;
        const info = db
          .prepare(`INSERT INTO users (name, email, password_hash, role, company_id, branch_id) VALUES ('Owner Utama', ?, ?, 'OWNER', ?, ?)`)
          .run(cleanEmail, hashPassword(envPass), cid, firstBranch?.id ?? null);
        const uid = Number(info.lastInsertRowid);
        db.prepare('UPDATE users SET owner_user_id = ? WHERE id = ?').run(uid, uid);
        db.prepare('UPDATE companies SET owner_user_id = ? WHERE owner_user_id IS NULL').run(uid);
        if (cid) db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)').run(uid, cid);
        adminUser = { id: uid, name: 'Owner Utama', email: cleanEmail, role: 'OWNER', company_id: cid, owner_user_id: uid };
      }
      recordAudit({ userId: adminUser.id, userEmail: cleanEmail, action: 'LOGIN', entityType: 'sessions', summary: 'Owner login' });
      res.json(createSessionForUser(adminUser));
      return;
    }
  }

  const user = db
    .prepare('SELECT id, name, email, password_hash, role, is_active, company_id, owner_user_id FROM users WHERE email = ?')
    .get(cleanEmail) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: string;
        is_active: number;
        company_id: number | null;
        owner_user_id: number | null;
      }
    | undefined;

  if (!user || !verifyPassword(rawPass, user.password_hash)) {
    res.status(401).json({ error: 'Email atau kata sandi tidak sesuai.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan oleh Owner atau Administrator perusahaan.' });
    return;
  }

  recordAudit({
    companyId: user.company_id ?? undefined,
    userId: user.id,
    userEmail: user.email,
    action: 'LOGIN',
    entityType: 'sessions',
    summary: `Login ${user.role}: ${user.email}`,
  });
  res.json(createSessionForUser(user));
});

app.post('/api/auth/register', (req, res) => {
  const { name, email, password, companyName, companyCode, businessType } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  const rawPass = String(password || '');
  const cleanCompanyName = String(companyName || '').trim();

  if (cleanName.length < 2 || !cleanEmail.includes('@') || rawPass.length < 6) {
    res.status(400).json({ error: 'Nama owner, email valid, dan kata sandi minimal 6 karakter wajib diisi.' });
    return;
  }
  if (cleanCompanyName.length < 2) {
    res.status(400).json({ error: 'Nama perusahaan pertama wajib diisi (minimal 2 karakter).' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'Email sudah terdaftar.' });
    return;
  }

  const requestedCodeBase = String(companyCode || cleanCompanyName)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 8) || 'COMP';

  try {
    const created = withTransaction(() => {
      // Ensure unique company code even if caller didn't specify one
      let finalCode = companyCode
        ? String(companyCode).trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 16)
        : requestedCodeBase;
      if (!finalCode || finalCode.length < 2) finalCode = 'OWN';
      if (db.prepare('SELECT id FROM companies WHERE code = ?').get(finalCode)) {
        if (companyCode) {
          throw new HttpError(409, `Kode perusahaan "${finalCode}" sudah digunakan.`);
        }
        finalCode = `${finalCode.slice(0, 5)}${Math.floor(100 + Math.random() * 900)}`;
      }

      const info = db
        .prepare(`INSERT INTO users (name, email, password_hash, role, company_id, branch_id) VALUES (?, ?, ?, 'OWNER', NULL, NULL)`)
        .run(cleanName, cleanEmail, hashPassword(rawPass));
      const userId = Number(info.lastInsertRowid);
      db.prepare('UPDATE users SET owner_user_id = ? WHERE id = ?').run(userId, userId);

      const biz = String(businessType || 'RETAIL_DISTRIBUTION').trim().toUpperCase();
      const companyId = Number(
        db
          .prepare(`INSERT INTO companies (code, name, business_type, currency, fiscal_year, owner_user_id) VALUES (?, ?, ?, 'IDR', ?, ?)`)
          .run(finalCode, cleanCompanyName, biz, new Date().getFullYear(), userId).lastInsertRowid,
      );
      const branchId = Number(
        db
          .prepare(`INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, ?, 'Kantor Pusat', 'Jakarta', '', 1)`)
          .run(companyId, `${finalCode}-01`).lastInsertRowid,
      );
      const warehouseId = Number(
        db
          .prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, ?, 'Gudang Utama', '')`)
          .run(companyId, branchId, `WH-${finalCode}`).lastInsertRowid,
      );

      bootstrapCompanyDefaults(companyId, { businessType: biz, branchId });
      db.prepare('UPDATE users SET company_id = ?, branch_id = ? WHERE id = ?').run(companyId, branchId, userId);
      db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)').run(userId, companyId);

      recordAudit({
        companyId,
        userId,
        userEmail: cleanEmail,
        action: 'REGISTER_OWNER',
        entityType: 'users',
        entityId: userId,
        summary: `Owner baru mendaftar: ${cleanEmail} dengan perusahaan ${finalCode} · ${cleanCompanyName} (gudang #${warehouseId})`,
      });

      return createSessionForUser({
        id: userId,
        name: cleanName,
        email: cleanEmail,
        role: 'OWNER',
        company_id: companyId,
        owner_user_id: userId,
      });
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({
      error: err instanceof Error ? err.message : 'Gagal mendaftarkan akun Owner.',
    });
  }
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.authUser) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.authUser.sessionId);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const companyIds = req.authUser ? getUserCompanyIds(req.authUser.id) : [];
  res.json({
    user: req.authUser
      ? {
          id: req.authUser.id,
          name: req.authUser.name,
          email: req.authUser.email,
          role: req.authUser.role,
          ownerUserId: req.authUser.ownerUserId,
          primaryCompanyId: req.authUser.primaryCompanyId,
          companyIds,
        }
      : null,
  });
});

// ======================= CONTEXT & DASHBOARD =======================

app.get('/api/context', requireAuth, (req: AuthenticatedRequest, res) => {
  const allowed = req.authUser!.allowedCompanyIds;
  const allCompanies = db.prepare('SELECT * FROM companies ORDER BY id').all() as Array<{ id: number }>;
  const companies =
    allowed === 'ALL' ? allCompanies : allCompanies.filter((c) => allowed.includes(c.id));

  const allowedIdsSet = new Set(companies.map((c) => c.id));
  const allBranches = db.prepare('SELECT * FROM branches ORDER BY company_id, id').all() as Array<{ company_id: number }>;
  const branches = allBranches.filter((b) => allowedIdsSet.has(b.company_id));

  const allWarehouses = db.prepare('SELECT * FROM warehouses ORDER BY company_id, id').all() as Array<{ company_id: number }>;
  const warehouses = allWarehouses.filter((w) => allowedIdsSet.has(w.company_id));

  const requestedCid = Number(req.query.companyId);
  const companyId =
    requestedCid && allowedIdsSet.has(requestedCid)
      ? requestedCid
      : companies[0]?.id ?? 0;

  const taxRates = companyId
    ? db.prepare('SELECT * FROM tax_rates WHERE company_id = ? AND is_active = 1').all(companyId)
    : [];
  const dashConfig = companyId
    ? db.prepare('SELECT * FROM dashboard_configs WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId)
    : null;
  const pageBranding = companyId
    ? db.prepare('SELECT * FROM page_templates WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId)
    : null;

  res.json({
    companies,
    branches,
    warehouses,
    taxRates,
    dashboardConfig: dashConfig,
    pageBranding,
  });
});

app.get('/api/dashboard', requireAuth, requirePermission('dashboard:view'), (req: AuthenticatedRequest, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const branchId = req.query.branchId ? Number(req.query.branchId) : null;
  const role = req.authUser?.role || '';
  const canViewFinancials = hasAnyPermission(role, ['accounting:view', 'finance:view', 'reports:view']);
  const canViewAccounting = hasPermission(role, 'accounting:view');
  const canViewSales = hasAnyPermission(role, ['sales:view', 'finance:view']);
  const canViewPurchasing = hasAnyPermission(role, ['purchasing:view', 'finance:view', 'accounting:view']);
  const canViewInventory = hasPermission(role, 'inventory:view');
  const canViewPos = hasPermission(role, 'pos:use');
  const canViewAudit = hasAnyPermission(role, ['audit:view', 'admin:manage']);

  // Compute live financial figures from GL
  const accountRows = db
    .prepare(`
      SELECT a.code, a.name, a.type, a.normal_balance AS normalBalance,
             COALESCE(SUM(jd.debit), 0) AS debitSum,
             COALESCE(SUM(jd.credit), 0) AS creditSum
      FROM accounts a
      LEFT JOIN journal_details jd ON jd.account_id = a.id
      LEFT JOIN journals j ON j.id = jd.journal_id AND j.status = 'POSTED' ${branchId ? 'AND j.branch_id = ?' : ''}
      WHERE a.company_id = ?
      GROUP BY a.id
      ORDER BY a.code
    `)
    .all(...(branchId ? [branchId, companyId] : [companyId])) as Array<{
      code: string;
      name: string;
      type: AccountType;
      normalBalance: 'DEBIT' | 'CREDIT';
      debitSum: number;
      creditSum: number;
    }>;

  const fsSummary = computeFinancialStatements(accountRows);

  const salesAgg = db
    .prepare(`
      SELECT COALESCE(SUM(grand_total), 0) AS total
      FROM sales_invoices
      WHERE company_id = ? AND status != 'VOIDED' ${branchId ? 'AND branch_id = ?' : ''}
    `)
    .get(...(branchId ? [companyId, branchId] : [companyId])) as { total: number };

  const posAgg = db
    .prepare(`
      SELECT COALESCE(SUM(grand_total), 0) AS total, COUNT(*) AS cnt
      FROM pos_transactions
      WHERE company_id = ? AND status = 'COMPLETED' ${branchId ? 'AND branch_id = ?' : ''}
    `)
    .get(...(branchId ? [companyId, branchId] : [companyId])) as { total: number; cnt: number };

  const purchaseAgg = db
    .prepare(`
      SELECT COALESCE(SUM(grand_total), 0) AS total
      FROM purchase_invoices
      WHERE company_id = ? AND status != 'VOIDED' ${branchId ? 'AND branch_id = ?' : ''}
    `)
    .get(...(branchId ? [companyId, branchId] : [companyId])) as { total: number };

  const branchPerf = db
    .prepare(`
      SELECT b.id, b.code, b.name, b.city,
        COALESCE((SELECT SUM(si.grand_total) FROM sales_invoices si WHERE si.branch_id = b.id), 0) +
        COALESCE((SELECT SUM(pt.grand_total) FROM pos_transactions pt WHERE pt.branch_id = b.id AND pt.status = 'COMPLETED'), 0) AS total_sales
      FROM branches b
      WHERE b.company_id = ?
    `)
    .all(companyId);

  const topProducts = db
    .prepare(`
      SELECT p.id, p.sku, p.name, p.category, p.sell_price,
             COALESCE((SELECT SUM(s.qty_on_hand) FROM stocks s WHERE s.product_id = p.id), 0) AS total_stock,
             COALESCE((SELECT SUM(d.qty) FROM pos_transaction_details d JOIN pos_transactions pt ON pt.id = d.pos_transaction_id WHERE d.product_id = p.id AND pt.status = 'COMPLETED'), 0) +
             COALESCE((SELECT SUM(sd.qty) FROM sales_invoice_details sd WHERE sd.product_id = p.id), 0) AS qty_sold
      FROM products p
      WHERE p.company_id = ?
      ORDER BY qty_sold DESC, total_stock DESC
      LIMIT 6
    `)
    .all(companyId);

  const recentJournals = db
    .prepare(`
      SELECT j.*, b.name AS branch_name
      FROM journals j
      LEFT JOIN branches b ON b.id = j.branch_id
      WHERE j.company_id = ? ${branchId ? 'AND j.branch_id = ?' : ''}
      ORDER BY j.id DESC
      LIMIT 8
    `)
    .all(...(branchId ? [companyId, branchId] : [companyId]));

  const unpaidReceivables = db
    .prepare(`
      SELECT si.id, si.invoice_no, si.due_date, si.grand_total, si.paid_amount, (si.grand_total - si.paid_amount) AS balance_due, c.name AS customer_name
      FROM sales_invoices si
      JOIN customers c ON c.id = si.customer_id
      WHERE si.company_id = ? AND (si.grand_total - si.paid_amount) > 0
      ORDER BY si.due_date ASC
      LIMIT 5
    `)
    .all(companyId);

  const unpaidPayables = db
    .prepare(`
      SELECT pi.id, pi.bill_no, pi.due_date, pi.grand_total, pi.paid_amount, (pi.grand_total - pi.paid_amount) AS balance_due, s.name AS supplier_name
      FROM purchase_invoices pi
      JOIN suppliers s ON s.id = pi.supplier_id
      WHERE pi.company_id = ? AND (pi.grand_total - pi.paid_amount) > 0
      ORDER BY pi.due_date ASC
      LIMIT 5
    `)
    .all(companyId);

  const recentAudits = canViewAudit
    ? db.prepare('SELECT * FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 6').all(companyId)
    : [];

  const trendSeries = canViewFinancials
    ? db
        .prepare(`
          SELECT substr(j.journal_date, 1, 10) AS date_label,
                 SUM(CASE WHEN a.type = 'REVENUE' THEN jd.credit - jd.debit ELSE 0 END) AS revenue,
                 SUM(CASE WHEN a.type IN ('COGS','EXPENSE') THEN jd.debit - jd.credit ELSE 0 END) AS expense
          FROM journal_details jd
          JOIN journals j ON j.id = jd.journal_id
          JOIN accounts a ON a.id = jd.account_id
          WHERE j.company_id = ? AND j.status = 'POSTED' AND j.source_type != 'OPENING_BALANCE'
          GROUP BY substr(j.journal_date, 1, 10)
          ORDER BY date_label ASC
          LIMIT 12
        `)
        .all(companyId)
    : [];

  res.json({
    capabilities: {
      canViewFinancials,
      canViewAccounting,
      canViewSales,
      canViewPurchasing,
      canViewInventory,
      canViewPos,
      canViewAudit,
    },
    kpis: {
      totalSales: canViewSales ? roundMoney(salesAgg.total + posAgg.total) : canViewPos ? roundMoney(posAgg.total) : 0,
      posTransactionsCount: canViewSales || canViewPos ? posAgg.cnt : 0,
      totalPurchases: canViewPurchasing ? roundMoney(purchaseAgg.total) : 0,
      revenue: canViewFinancials ? fsSummary.revenue : 0,
      cogs: canViewFinancials ? fsSummary.cogs : 0,
      grossProfit: canViewFinancials ? fsSummary.grossProfit : 0,
      expenses: canViewFinancials ? fsSummary.expenses : 0,
      netProfit: canViewFinancials ? fsSummary.netProfit : 0,
      cashAndBank: canViewFinancials ? fsSummary.cashAndBankBalance : 0,
      receivables: canViewSales && canViewFinancials ? fsSummary.receivablesBalance : 0,
      payables: canViewPurchasing && canViewFinancials ? fsSummary.payablesBalance : 0,
      inventoryValue: canViewInventory && canViewFinancials ? fsSummary.inventoryBalance : 0,
      assetsTotal: canViewFinancials ? fsSummary.assets : 0,
    },
    branchPerf: canViewSales ? branchPerf : [],
    topProducts: canViewInventory ? topProducts : [],
    recentJournals: canViewAccounting ? recentJournals : [],
    unpaidReceivables: canViewSales && canViewFinancials ? unpaidReceivables : [],
    unpaidPayables: canViewPurchasing && canViewFinancials ? unpaidPayables : [],
    recentAudits,
    trendSeries,
  });
});

app.put('/api/dashboard/config', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const { companyId, templateName, widgets } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!Array.isArray(widgets)) {
    res.status(400).json({ error: 'Format widget tidak valid.' });
    return;
  }
  const existing = db.prepare('SELECT id FROM dashboard_configs WHERE company_id = ? LIMIT 1').get(cid) as { id: number } | undefined;
  if (existing) {
    db.prepare(`UPDATE dashboard_configs SET template_name = ?, widgets_json = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(String(templateName || 'Executive Default'), JSON.stringify(widgets), existing.id);
  } else {
    db.prepare(`INSERT INTO dashboard_configs (company_id, template_name, widgets_json) VALUES (?, ?, ?)`)
      .run(cid, String(templateName || 'Executive Default'), JSON.stringify(widgets));
  }
  recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'UPDATE', entityType: 'dashboard_configs', summary: 'Updated Dashboard Builder layout' });
  res.json({ ok: true });
});

// ======================= ACCOUNTING CORE =======================

function sanitizeDateParam(raw: unknown): string {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function queryLedgerAccountTotals(companyId: number, startDate?: string, endDate?: string) {
  const dateClauses: string[] = ["j.status = 'POSTED'", 'j.company_id = ?'];
  const params: Array<string | number> = [companyId];
  if (startDate) {
    dateClauses.push('j.journal_date >= ?');
    params.push(startDate);
  }
  if (endDate) {
    dateClauses.push('j.journal_date <= ?');
    params.push(endDate);
  }
  params.push(companyId);

  return db
    .prepare(`
      SELECT a.id, a.code, a.name, a.type, a.normal_balance AS normalBalance, a.is_system,
             COALESCE(SUM(fl.debit), 0) AS debitSum,
             COALESCE(SUM(fl.credit), 0) AS creditSum
      FROM accounts a
      LEFT JOIN (
        SELECT jd.account_id, jd.debit, jd.credit
        FROM journal_details jd
        JOIN journals j ON j.id = jd.journal_id
        WHERE ${dateClauses.join(' AND ')}
      ) fl ON fl.account_id = a.id
      WHERE a.company_id = ?
      GROUP BY a.id
      ORDER BY a.code
    `)
    .all(...params) as Array<{
      id: number;
      code: string;
      name: string;
      type: AccountType;
      normalBalance: 'DEBIT' | 'CREDIT';
      is_system: number;
      debitSum: number;
      creditSum: number;
    }>;
}

function computeCashFlowForRange(companyId: number, startDate?: string, endDate?: string) {
  const cashAccounts = db
    .prepare(
      `SELECT code, name FROM accounts
       WHERE company_id = ? AND (code LIKE '1-10%' OR code LIKE '1-11%')
       ORDER BY code`,
    )
    .all(companyId) as Array<{ code: string; name: string }>;

  const openingCashBalancesByCode: Record<string, number> = {};
  if (startDate) {
    const priorRows = db
      .prepare(
        `SELECT jd.account_code, COALESCE(SUM(jd.debit - jd.credit), 0) AS net
         FROM journal_details jd
         JOIN journals j ON j.id = jd.journal_id
         WHERE j.company_id = ? AND j.status = 'POSTED' AND j.journal_date < ?
           AND (jd.account_code LIKE '1-10%' OR jd.account_code LIKE '1-11%')
         GROUP BY jd.account_code`,
      )
      .all(companyId, startDate) as Array<{ account_code: string; net: number }>;
    for (const r of priorRows) {
      openingCashBalancesByCode[r.account_code] = roundMoney(r.net || 0);
    }
  }

  const journalClauses: string[] = [
    'j.company_id = ?',
    "j.status = 'POSTED'",
    "EXISTS (SELECT 1 FROM journal_details jd2 WHERE jd2.journal_id = j.id AND (jd2.account_code LIKE '1-10%' OR jd2.account_code LIKE '1-11%'))",
  ];
  const jParams: Array<string | number> = [companyId];
  if (startDate) {
    journalClauses.push('j.journal_date >= ?');
    jParams.push(startDate);
  }
  if (endDate) {
    journalClauses.push('j.journal_date <= ?');
    jParams.push(endDate);
  }

  const jRows = db
    .prepare(
      `SELECT j.id, j.journal_no, j.journal_date, j.source_type, j.description
       FROM journals j
       WHERE ${journalClauses.join(' AND ')}
       ORDER BY j.journal_date ASC, j.id ASC`,
    )
    .all(...jParams) as Array<{
      id: number;
      journal_no: string;
      journal_date: string;
      source_type: string;
      description: string;
    }>;

  const lineStmt = db.prepare(
    `SELECT jd.account_code, jd.account_name, COALESCE(a.type, 'ASSET') AS account_type, jd.debit, jd.credit, jd.memo
     FROM journal_details jd
     LEFT JOIN accounts a ON a.id = jd.account_id
     WHERE jd.journal_id = ?
     ORDER BY jd.id ASC`,
  );

  const periodJournals: CashFlowJournalInput[] = jRows.map((j) => ({
    id: j.id,
    journal_no: j.journal_no,
    journal_date: j.journal_date,
    source_type: j.source_type,
    description: j.description,
    lines: lineStmt.all(j.id) as unknown as CashFlowJournalLine[],
  }));

  return computeCashFlowStatement({
    cashAccounts,
    openingCashBalancesByCode,
    periodJournals,
    startDate,
    endDate,
  });
}

app.get('/api/accounting/overview', requireAuth, requirePermission('accounting:view'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const accountFilter = String(req.query.accountCode || '').trim();
  const startDate = sanitizeDateParam(req.query.startDate);
  const endDate = sanitizeDateParam(req.query.endDate);
  const compareStartDate = sanitizeDateParam(req.query.compareStartDate);
  const compareEndDate = sanitizeDateParam(req.query.compareEndDate);

  // Period-filtered accounts for Trial Balance, COA mutations, and Income Statement
  const accounts = queryLedgerAccountTotals(companyId, startDate || undefined, endDate || undefined);
  // Cumulative-as-of accounts for Balance Sheet (so Assets = Liabilities + Equity always holds)
  const asOfAccounts = endDate ? queryLedgerAccountTotals(companyId, undefined, endDate) : queryLedgerAccountTotals(companyId);

  const journalFilters: string[] = ['j.company_id = ?'];
  const journalParams: Array<string | number> = [companyId];
  if (startDate) {
    journalFilters.push('j.journal_date >= ?');
    journalParams.push(startDate);
  }
  if (endDate) {
    journalFilters.push('j.journal_date <= ?');
    journalParams.push(endDate);
  }

  const journals = db
    .prepare(`
      SELECT j.*, b.name AS branch_name
      FROM journals j
      LEFT JOIN branches b ON b.id = j.branch_id
      WHERE ${journalFilters.join(' AND ')}
      ORDER BY j.journal_date DESC, j.id DESC
      LIMIT 80
    `)
    .all(...journalParams) as Array<Record<string, unknown>>;

  const detailsStmt = db.prepare('SELECT * FROM journal_details WHERE journal_id = ? ORDER BY id');
  const journalsWithLines = journals.map((j) => ({
    ...j,
    lines: detailsStmt.all(j.id as number),
  }));

  // Opening balances before startDate for chronological General Ledger running & daily balances
  const openingBalancesByAccount: Record<string, number> = {};
  if (startDate) {
    const priorLedgerFilters: string[] = ['j.company_id = ?', "j.status = 'POSTED'", 'j.journal_date < ?'];
    const priorLedgerParams: Array<string | number> = [companyId, startDate];
    if (accountFilter) {
      priorLedgerFilters.push('jd.account_code = ?');
      priorLedgerParams.push(accountFilter);
    }
    const priorBalances = db
      .prepare(`
        SELECT jd.account_code, COALESCE(a.normal_balance, 'DEBIT') AS normal_balance,
               COALESCE(SUM(jd.debit), 0) AS debitSum,
               COALESCE(SUM(jd.credit), 0) AS creditSum
        FROM journal_details jd
        JOIN journals j ON j.id = jd.journal_id
        LEFT JOIN accounts a ON a.id = jd.account_id
        WHERE ${priorLedgerFilters.join(' AND ')}
        GROUP BY jd.account_code, a.normal_balance
      `)
      .all(...priorLedgerParams) as Array<{
        account_code: string;
        normal_balance: 'DEBIT' | 'CREDIT';
        debitSum: number;
        creditSum: number;
      }>;
    for (const pb of priorBalances) {
      openingBalancesByAccount[pb.account_code] =
        pb.normal_balance === 'CREDIT'
          ? roundMoney((pb.creditSum || 0) - (pb.debitSum || 0))
          : roundMoney((pb.debitSum || 0) - (pb.creditSum || 0));
    }
  }

  const ledgerFilters: string[] = ['j.company_id = ?', "j.status = 'POSTED'"];
  const ledgerParams: Array<string | number> = [companyId];
  if (accountFilter) {
    ledgerFilters.push('jd.account_code = ?');
    ledgerParams.push(accountFilter);
  }
  if (startDate) {
    ledgerFilters.push('j.journal_date >= ?');
    ledgerParams.push(startDate);
  }
  if (endDate) {
    ledgerFilters.push('j.journal_date <= ?');
    ledgerParams.push(endDate);
  }

  const rawLedgerRows = db
    .prepare(`
      SELECT jd.id, jd.journal_id, j.journal_no, j.journal_date, j.source_type, j.description,
             jd.account_code, jd.account_name,
             COALESCE(a.normal_balance, 'DEBIT') AS normal_balance,
             jd.debit, jd.credit, jd.memo
      FROM journal_details jd
      JOIN journals j ON j.id = jd.journal_id
      LEFT JOIN accounts a ON a.id = jd.account_id
      WHERE ${ledgerFilters.join(' AND ')}
      ORDER BY j.journal_date ASC, j.id ASC, jd.id ASC
      LIMIT 1000
    `)
    .all(...ledgerParams) as unknown as RawLedgerEntry[];

  const ledgerResult = buildGeneralLedgerWithDailyBalances({
    entries: rawLedgerRows,
    openingBalancesByAccount,
    filteredAccountCode: accountFilter || undefined,
  });

  const periodStmt = computeFinancialStatements(accounts);
  const balanceSheetStmt = computeFinancialStatements(asOfAccounts);

  const statements = {
    revenue: periodStmt.revenue,
    cogs: periodStmt.cogs,
    grossProfit: periodStmt.grossProfit,
    expenses: periodStmt.expenses,
    netProfit: periodStmt.netProfit,
    cumulativeNetProfit: balanceSheetStmt.netProfit,
    assets: balanceSheetStmt.assets,
    liabilities: balanceSheetStmt.liabilities,
    equityWithNetProfit: balanceSheetStmt.equityWithNetProfit,
    isBalanceSheetBalanced: balanceSheetStmt.isBalanceSheetBalanced,
    cashAndBankBalance: balanceSheetStmt.cashAndBankBalance,
    receivablesBalance: balanceSheetStmt.receivablesBalance,
    payablesBalance: balanceSheetStmt.payablesBalance,
    inventoryBalance: balanceSheetStmt.inventoryBalance,
    taxInputBalance: balanceSheetStmt.taxInputBalance,
    fixedAssetsNetBalance: balanceSheetStmt.fixedAssetsNetBalance,
  };

  const cashFlow = computeCashFlowForRange(companyId, startDate || undefined, endDate || undefined);

  let comparison = null;
  let cashFlowComparison = null;
  if (compareStartDate || compareEndDate) {
    const cmpPeriodAccounts = queryLedgerAccountTotals(
      companyId,
      compareStartDate || undefined,
      compareEndDate || undefined,
    );
    const cmpAsOfAccounts = compareEndDate
      ? queryLedgerAccountTotals(companyId, undefined, compareEndDate)
      : queryLedgerAccountTotals(companyId);

    const cmpFlow = computeFinancialStatements(cmpPeriodAccounts);
    const cmpAsOf = computeFinancialStatements(cmpAsOfAccounts);

    comparison = buildFinancialComparison(
      {
        startDate: startDate || 'Awal',
        endDate: endDate || 'Sekarang',
        revenue: periodStmt.revenue,
        cogs: periodStmt.cogs,
        grossProfit: periodStmt.grossProfit,
        expenses: periodStmt.expenses,
        netProfit: periodStmt.netProfit,
        assets: balanceSheetStmt.assets,
        liabilities: balanceSheetStmt.liabilities,
        equityWithNetProfit: balanceSheetStmt.equityWithNetProfit,
        cashAndBankBalance: balanceSheetStmt.cashAndBankBalance,
        receivablesBalance: balanceSheetStmt.receivablesBalance,
        payablesBalance: balanceSheetStmt.payablesBalance,
        inventoryBalance: balanceSheetStmt.inventoryBalance,
      },
      {
        startDate: compareStartDate || 'Awal',
        endDate: compareEndDate || 'Sekarang',
        revenue: cmpFlow.revenue,
        cogs: cmpFlow.cogs,
        grossProfit: cmpFlow.grossProfit,
        expenses: cmpFlow.expenses,
        netProfit: cmpFlow.netProfit,
        assets: cmpAsOf.assets,
        liabilities: cmpAsOf.liabilities,
        equityWithNetProfit: cmpAsOf.equityWithNetProfit,
        cashAndBankBalance: cmpAsOf.cashAndBankBalance,
        receivablesBalance: cmpAsOf.receivablesBalance,
        payablesBalance: cmpAsOf.payablesBalance,
        inventoryBalance: cmpAsOf.inventoryBalance,
      },
    );

    const cmpCashFlow = computeCashFlowForRange(
      companyId,
      compareStartDate || undefined,
      compareEndDate || undefined,
    );
    cashFlowComparison = buildCashFlowComparison(cashFlow, cmpCashFlow);
  }

  res.json({
    accounts,
    journals: journalsWithLines,
    ledgerEntries: ledgerResult.entries,
    ledgerSummary: {
      openingBalance: ledgerResult.openingBalance,
      totalDebit: ledgerResult.totalDebit,
      totalCredit: ledgerResult.totalCredit,
      closingBalance: ledgerResult.closingBalance,
      dailySummaries: ledgerResult.dailySummaries,
    },
    statements,
    comparison,
    cashFlow,
    cashFlowComparison,
    appliedFilter: {
      startDate,
      endDate,
      compareStartDate,
      compareEndDate,
    },
  });
});

app.post('/api/accounting/accounts', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const { companyId, code, name, type, normalBalance } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!code || !name || !type || !normalBalance) {
    res.status(400).json({ error: 'Kode, nama, tipe akun, dan saldo normal wajib diisi.' });
    return;
  }
  try {
    const info = db
      .prepare('INSERT INTO accounts (company_id, code, name, type, normal_balance, is_system) VALUES (?, ?, ?, ?, ?, 0)')
      .run(cid, String(code).trim(), String(name).trim(), String(type), String(normalBalance));
    recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CREATE', entityType: 'accounts', entityId: String(info.lastInsertRowid), summary: `Added COA ${code} - ${name}` });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menambah akun.' });
  }
});

app.post('/api/accounting/journals', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, journalDate, description, lines, status } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const targetStatus = status === 'DRAFT' ? 'DRAFT' : 'POSTED';
  if (!description || !Array.isArray(lines)) {
    res.status(400).json({ error: 'Deskripsi dan baris jurnal wajib diisi.' });
    return;
  }

  try {
    const journalId = withTransaction(() => {
      const jNo = nextJournalNo(cid);
      const id = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: jNo,
        journalDate: String(journalDate || new Date().toISOString().slice(0, 10)),
        sourceType: 'MANUAL',
        description: String(description).trim(),
        lines: lines as JournalLineInput[],
        createdBy: req.authUser?.id,
        status: targetStatus,
      });
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'POST_JOURNAL', entityType: 'journals', entityId: id, summary: `Created manual journal ${jNo} (${targetStatus})` });
      return id;
    });
    res.status(201).json({ id: journalId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal memposting jurnal.' });
  }
});

app.put('/api/accounting/journals/:id', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const journalId = Number(req.params.id);
  const { journalDate, description, lines, status } = req.body || {};
  if (!description || !Array.isArray(lines)) {
    res.status(400).json({ error: 'Deskripsi dan baris jurnal wajib diisi.' });
    return;
  }

  try {
    withTransaction(() => {
      const orig = db.prepare('SELECT * FROM journals WHERE id = ?').get(journalId) as
        | { id: number; company_id: number; journal_no: string; source_type: string; status: string; is_validated: number }
        | undefined;
      if (!orig) throw new Error('Jurnal tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, orig.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat mengubah jurnal perusahaan yang Anda miliki.');
      }
      if (orig.is_validated) throw new Error('Jurnal yang sudah divalidasi tidak dapat diubah.');
      if (orig.status === 'REVERSED') throw new Error('Jurnal yang sudah dibalik tidak dapat diubah.');
      if (orig.source_type === 'OPENING_BALANCE') throw new Error('Saldo awal tidak dapat diubah langsung.');

      const parsedLines = lines as JournalLineInput[];
      const check = validateJournalBalance(parsedLines);
      if (!check.valid) throw new Error(check.error || 'Jurnal tidak seimbang.');

      const findAcc = db.prepare('SELECT id, name FROM accounts WHERE company_id = ? AND code = ?');
      const resolvedLines: Array<{ accountId: number; code: string; name: string; debit: number; credit: number; memo: string }> = [];
      for (const l of parsedLines) {
        const acc = findAcc.get(orig.company_id, l.accountCode) as { id: number; name: string } | undefined;
        if (!acc) throw new Error(`Kode akun ${l.accountCode} tidak ditemukan.`);
        resolvedLines.push({
          accountId: acc.id,
          code: l.accountCode,
          name: acc.name,
          debit: roundMoney(l.debit || 0),
          credit: roundMoney(l.credit || 0),
          memo: String(l.memo || description).trim(),
        });
      }

      const nextStatus = status === 'DRAFT' ? 'DRAFT' : 'POSTED';
      db.prepare(`
        UPDATE journals
        SET journal_date = ?, description = ?, total_debit = ?, total_credit = ?, status = ?
        WHERE id = ?
      `).run(
        String(journalDate || new Date().toISOString().slice(0, 10)),
        String(description).trim(),
        check.totalDebit,
        check.totalCredit,
        nextStatus,
        journalId,
      );

      db.prepare('DELETE FROM journal_details WHERE journal_id = ?').run(journalId);
      const insDet = db.prepare(`
        INSERT INTO journal_details (journal_id, account_id, account_code, account_name, debit, credit, memo)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of resolvedLines) {
        insDet.run(journalId, r.accountId, r.code, r.name, r.debit, r.credit, r.memo);
      }

      recordAudit({
        companyId: orig.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'UPDATE_JOURNAL',
        entityType: 'journals',
        entityId: journalId,
        summary: `Updated journal ${orig.journal_no} (Total Rp ${check.totalDebit})`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui jurnal.' });
  }
});

app.post('/api/accounting/journals/:id/validate', requireAuth, requireAnyPermission(['accounting:post', 'accounting:approve']), (req: AuthenticatedRequest, res) => {
  const journalId = Number(req.params.id);
  try {
    withTransaction(() => {
      const orig = db.prepare('SELECT * FROM journals WHERE id = ?').get(journalId) as
        | { id: number; company_id: number; journal_no: string; status: string; is_validated: number; total_debit: number; total_credit: number }
        | undefined;
      if (!orig) throw new Error('Jurnal tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, orig.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat memvalidasi jurnal perusahaan yang Anda miliki.');
      }
      if (orig.status === 'REVERSED') throw new Error('Jurnal yang sudah dibalik tidak perlu divalidasi.');
      if (Math.abs(orig.total_debit - orig.total_credit) > 0.01 || orig.total_debit <= 0) {
        throw new Error('Jurnal tidak seimbang dan gagal divalidasi.');
      }

      db.prepare(`
        UPDATE journals
        SET is_validated = 1,
            validated_by = ?,
            validated_at = datetime('now'),
            status = CASE WHEN status = 'DRAFT' THEN 'POSTED' ELSE status END
        WHERE id = ?
      `).run(req.authUser?.email || 'system', journalId);

      // Sync validation status to linked cash_bank_transactions if present
      db.prepare(`
        UPDATE cash_bank_transactions
        SET is_validated = 1, validated_by = ?, validated_at = datetime('now')
        WHERE journal_id = ?
      `).run(req.authUser?.email || 'system', journalId);

      recordAudit({
        companyId: orig.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'VALIDATE_JOURNAL',
        entityType: 'journals',
        entityId: journalId,
        summary: `Validated journal ${orig.journal_no}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal memvalidasi jurnal.' });
  }
});

app.delete('/api/accounting/journals/:id', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const journalId = Number(req.params.id);
  try {
    withTransaction(() => {
      const orig = db.prepare('SELECT * FROM journals WHERE id = ?').get(journalId) as
        | { id: number; company_id: number; journal_no: string; source_type: string; is_validated: number }
        | undefined;
      if (!orig) throw new Error('Jurnal tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, orig.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat menghapus jurnal perusahaan yang Anda miliki.');
      }
      if (orig.is_validated) throw new Error('Jurnal yang sudah divalidasi tidak dapat dihapus.');
      if (orig.source_type === 'OPENING_BALANCE') throw new Error('Jurnal saldo awal tidak dapat dihapus.');

      const linkedTables = [
        { tbl: 'sales_invoices', label: 'Faktur Penjualan' },
        { tbl: 'purchase_invoices', label: 'Faktur Pembelian' },
        { tbl: 'pos_transactions', label: 'Transaksi POS' },
        { tbl: 'cash_bank_transactions', label: 'Transaksi Kas/Bank' },
        { tbl: 'production_orders', label: 'Order Produksi' },
        { tbl: 'payroll_runs', label: 'Payroll' },
        { tbl: 'fnb_orders', label: 'Transaksi F&B' },
      ];
      for (const ref of linkedTables) {
        const found = db.prepare(`SELECT id FROM ${ref.tbl} WHERE journal_id = ? LIMIT 1`).get(journalId) as { id: number } | undefined;
        if (found) {
          throw new Error(`Jurnal terhubung langsung ke ${ref.label}. Hapus/batalkan dari modul asalnya.`);
        }
      }

      db.prepare('DELETE FROM journals WHERE id = ?').run(journalId);
      recordAudit({
        companyId: orig.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'DELETE_JOURNAL',
        entityType: 'journals',
        entityId: journalId,
        summary: `Deleted unvalidated journal ${orig.journal_no}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal menghapus jurnal.' });
  }
});

app.post('/api/accounting/journals/:id/reverse', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const journalId = Number(req.params.id);
  try {
    const revId = withTransaction(() => {
      const orig = db.prepare('SELECT * FROM journals WHERE id = ?').get(journalId) as
        | { id: number; company_id: number; branch_id: number; journal_no: string; description: string; status: string }
        | undefined;
      if (!orig) throw new Error('Jurnal tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, orig.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat membalik jurnal perusahaan yang Anda miliki.');
      }
      if (orig.status === 'REVERSED') throw new Error('Jurnal ini sudah dibalik (reversed).');

      const lines = db.prepare('SELECT account_code, debit, credit, memo FROM journal_details WHERE journal_id = ?').all(journalId) as Array<{
        account_code: string;
        debit: number;
        credit: number;
        memo: string;
      }>;
      const reversedLines: JournalLineInput[] = lines.map((l) => ({
        accountCode: l.account_code,
        debit: l.credit,
        credit: l.debit,
        memo: `Pembalik ${orig.journal_no}: ${l.memo}`,
      }));

      db.prepare("UPDATE journals SET status = 'REVERSED' WHERE id = ?").run(journalId);
      const revNo = nextJournalNo(orig.company_id);
      const newId = postJournalInternal({
        companyId: orig.company_id,
        branchId: orig.branch_id,
        journalNo: revNo,
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'REVERSAL',
        sourceId: orig.id,
        description: `Jurnal Pembalik atas ${orig.journal_no} (${orig.description})`,
        lines: reversedLines,
        createdBy: req.authUser?.id,
      });
      recordAudit({ companyId: orig.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'REVERSE_JOURNAL', entityType: 'journals', entityId: newId, summary: `Reversed ${orig.journal_no} via ${revNo}` });
      return newId;
    });
    res.json({ id: revId });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal membalik jurnal.' });
  }
});

// ======================= POS / KASIR =======================

app.get('/api/pos/state', requireAuth, requirePermission('pos:use'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const branchId = Number(req.query.branchId) || 1;
  const warehouseId = Number(req.query.warehouseId) || 1;

  const activeSession = db
    .prepare("SELECT * FROM pos_sessions WHERE company_id = ? AND branch_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1")
    .get(companyId, branchId);

  const products = db
    .prepare(`
      SELECT p.*, COALESCE(s.qty_on_hand, 0) AS qty_on_hand
      FROM products p
      LEFT JOIN stocks s ON s.product_id = p.id AND s.warehouse_id = ?
      WHERE p.company_id = ?
      ORDER BY p.category, p.name
    `)
    .all(warehouseId, companyId);

  const customers = db.prepare('SELECT id, code, name, segment, loyalty_points FROM customers WHERE company_id = ? ORDER BY id').all(companyId);

  const recentTransactions = db
    .prepare(`
      SELECT pt.*, c.name AS customer_name
      FROM pos_transactions pt
      LEFT JOIN customers c ON c.id = pt.customer_id
      WHERE pt.company_id = ? AND pt.branch_id = ? AND pt.status != 'HELD'
      ORDER BY pt.id DESC
      LIMIT 25
    `)
    .all(companyId, branchId);

  const heldTransactions = db
    .prepare(`
      SELECT pt.*, c.name AS customer_name
      FROM pos_transactions pt
      LEFT JOIN customers c ON c.id = pt.customer_id
      WHERE pt.company_id = ? AND pt.branch_id = ? AND pt.status = 'HELD'
      ORDER BY pt.id DESC
    `)
    .all(companyId, branchId) as Array<Record<string, unknown>>;

  const detailStmt = db.prepare('SELECT * FROM pos_transaction_details WHERE pos_transaction_id = ?');
  const heldWithItems = heldTransactions.map((h) => ({ ...h, items: detailStmt.all(h.id as number) }));
  const recentWithItems = (recentTransactions as Array<Record<string, unknown>>).map((t) => ({
    ...t,
    items: detailStmt.all(t.id as number),
  }));

  res.json({
    activeSession,
    products,
    customers,
    recentTransactions: recentWithItems,
    heldTransactions: heldWithItems,
  });
});

app.post('/api/pos/session/open', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, warehouseId, openingCash, terminalCode } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;
  const openAmt = roundMoney(Number(openingCash) || 0);

  const existing = db
    .prepare("SELECT id FROM pos_sessions WHERE company_id = ? AND branch_id = ? AND status = 'OPEN'")
    .get(cid, bid);
  if (existing) {
    res.status(409).json({ error: 'Shift kasir masih aktif untuk cabang ini.' });
    return;
  }

  const info = db
    .prepare(`
      INSERT INTO pos_sessions (company_id, branch_id, warehouse_id, user_id, terminal_code, opening_cash, expected_cash, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN')
    `)
    .run(cid, bid, wid, req.authUser?.id ?? null, String(terminalCode || 'POS-01'), openAmt, openAmt);
  recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'OPEN_SHIFT', entityType: 'pos_sessions', entityId: String(info.lastInsertRowid), summary: `Opened POS shift with Rp ${openAmt}` });
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.post('/api/pos/session/close', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const { sessionId, closingCash } = req.body || {};
  const sid = Number(sessionId);
  const closeAmt = roundMoney(Number(closingCash) || 0);
  const sess = db.prepare("SELECT * FROM pos_sessions WHERE id = ? AND status = 'OPEN'").get(sid) as
    | { id: number; company_id: number; expected_cash: number }
    | undefined;
  if (!sess) {
    res.status(404).json({ error: 'Shift aktif tidak ditemukan.' });
    return;
  }
  if (!assertCompanyAccess(req, res, sess.company_id)) return;
  db.prepare(`UPDATE pos_sessions SET status = 'CLOSED', closed_at = datetime('now'), closing_cash = ? WHERE id = ?`).run(closeAmt, sid);
  recordAudit({ companyId: sess.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CLOSE_SHIFT', entityType: 'pos_sessions', entityId: sid, summary: `Closed shift #${sid}, closing=${closeAmt}, expected=${sess.expected_cash}` });
  res.json({ ok: true, variance: roundMoney(closeAmt - sess.expected_cash) });
});

app.post('/api/pos/checkout', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const {
    companyId,
    branchId,
    warehouseId,
    sessionId,
    customerId,
    items,
    discountAmount,
    taxRate,
    paymentMethod,
    cashReceived,
    holdOnly,
    resumeHeldId,
  } = req.body || {};

  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;
  const sid = Number(sessionId);

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Keranjang POS kosong.' });
    return;
  }

  try {
    const result = withTransaction(() => {
      const session = db.prepare("SELECT * FROM pos_sessions WHERE id = ? AND status = 'OPEN'").get(sid) as
        | { id: number; expected_cash: number }
        | undefined;
      if (!session) throw new Error('Shift kasir belum dibuka. Buka shift terlebih dahulu.');

      // Remove old held bill if resuming
      if (resumeHeldId) {
        db.prepare("DELETE FROM pos_transactions WHERE id = ? AND status = 'HELD'").run(Number(resumeHeldId));
      }

      const resolvedItems: Array<{
        productId: number;
        name: string;
        qty: number;
        unitPrice: number;
        costPrice: number;
        lineTotal: number;
        isService: number;
      }> = [];

      for (const item of items) {
        const pid = Number(item.productId);
        const qty = Number(item.qty);
        if (qty <= 0) throw new Error('Kuantitas item harus lebih dari 0.');
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND company_id = ?').get(pid, cid) as
          | { id: number; name: string; avg_cost: number; sell_price: number; is_service: number }
          | undefined;
        if (!prod) throw new Error(`Produk #${pid} tidak ditemukan.`);

        const stockRow = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(wid, pid) as
          | { qty_on_hand: number }
          | undefined;
        const available = stockRow?.qty_on_hand ?? 0;
        if (!holdOnly && !prod.is_service && available < qty) {
          throw new Error(`Stok "${prod.name}" di gudang tidak cukup (tersedia ${available}, diminta ${qty}).`);
        }

        const unitPrice = Number(item.unitPrice ?? prod.sell_price);
        resolvedItems.push({
          productId: pid,
          name: prod.name,
          qty,
          unitPrice,
          costPrice: prod.avg_cost,
          lineTotal: roundMoney(qty * unitPrice),
          isService: prod.is_service,
        });
      }

      const totals = calculateDocumentTotals(
        resolvedItems.map((r) => ({ qty: r.qty, unitPrice: r.unitPrice, discountPercent: 0, costPrice: r.costPrice })),
        Number(discountAmount) || 0,
        Number(taxRate ?? 11),
      );

      const receiptNo = nextDocNo('POS', 'pos_transactions', 'receipt_no', cid);

      if (holdOnly) {
        const holdInfo = db
          .prepare(`
            INSERT INTO pos_transactions (company_id, branch_id, session_id, warehouse_id, customer_id, receipt_no, payment_method, subtotal, discount_amount, tax_rate, tax_amount, grand_total, status)
            VALUES (?, ?, ?, ?, ?, ?, 'HELD', ?, ?, ?, ?, ?, 'HELD')
          `)
          .run(cid, bid, sid, wid, customerId || null, `${receiptNo}-H`, totals.subtotal, totals.discountTotal, Number(taxRate ?? 11), totals.taxAmount, totals.grandTotal);
        const trxId = Number(holdInfo.lastInsertRowid);
        const insDet = db.prepare('INSERT INTO pos_transaction_details (pos_transaction_id, product_id, product_name, qty, unit_price, cost_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const r of resolvedItems) {
          insDet.run(trxId, r.productId, r.name, r.qty, r.unitPrice, r.costPrice, r.lineTotal);
        }
        return { trxId, receiptNo: `${receiptNo}-H`, status: 'HELD', grandTotal: totals.grandTotal };
      }

      // Settlement account mapping
      const method = String(paymentMethod || 'CASH').toUpperCase();
      const settlementCode =
        method === 'CASH' ? '1-1000' : method === 'QRIS' ? '1-1110' : '1-1100';

      // Step 5: Build & post balanced Double-Entry Journal
      const journalNo = nextJournalNo(cid);
      const journalLines = buildSalesJournalLines({
        settlementAccountCode: settlementCode,
        netSales: totals.netSales,
        taxAmount: totals.taxAmount,
        grandTotal: totals.grandTotal,
        totalCogs: totals.totalCogs,
        reference: receiptNo,
      });

      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo,
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'POS',
        description: `Penjualan POS ${receiptNo} (${method})`,
        lines: journalLines,
        createdBy: req.authUser?.id,
      });

      const received = method === 'CASH' ? roundMoney(Number(cashReceived) || totals.grandTotal) : totals.grandTotal;
      if (method === 'CASH' && received < totals.grandTotal) {
        throw new Error('Uang tunai diterima kurang dari total tagihan.');
      }
      const changeAmount = method === 'CASH' ? roundMoney(received - totals.grandTotal) : 0;

      // Step 1 & 3: Insert POS Transaction
      const trxInfo = db
        .prepare(`
          INSERT INTO pos_transactions (company_id, branch_id, session_id, warehouse_id, customer_id, receipt_no, payment_method, subtotal, discount_amount, tax_rate, tax_amount, grand_total, cash_received, change_amount, status, journal_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?)
        `)
        .run(
          cid,
          bid,
          sid,
          wid,
          customerId || null,
          receiptNo,
          method,
          totals.subtotal,
          totals.discountTotal,
          Number(taxRate ?? 11),
          totals.taxAmount,
          totals.grandTotal,
          received,
          changeAmount,
          journalId,
        );
      const trxId = Number(trxInfo.lastInsertRowid);

      const insDet = db.prepare('INSERT INTO pos_transaction_details (pos_transaction_id, product_id, product_name, qty, unit_price, cost_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const updStock = db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?');
      const getStock = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?');
      const insMove = db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'POS_OUT', ?, ?, ?, ?)`);

      // Step 2: Deduct Stock & Record Movements
      for (const r of resolvedItems) {
        insDet.run(trxId, r.productId, r.name, r.qty, r.unitPrice, r.costPrice, r.lineTotal);
        if (!r.isService) {
          updStock.run(r.qty, wid, r.productId);
          const after = (getStock.get(wid, r.productId) as { qty_on_hand: number })?.qty_on_hand ?? 0;
          insMove.run(cid, wid, r.productId, receiptNo, -r.qty, r.costPrice, after);
        }
      }

      // Step 4: Update Cash Session expected cash if paid in cash
      if (method === 'CASH') {
        db.prepare('UPDATE pos_sessions SET expected_cash = expected_cash + ? WHERE id = ?').run(totals.grandTotal, sid);
      }

      // CRM loyalty points (1 point per Rp 10,000)
      if (customerId) {
        const pts = Math.floor(totals.grandTotal / 10000);
        if (pts > 0) {
          db.prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?').run(pts, Number(customerId));
        }
      }

      recordAudit({
        companyId: cid,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'POS_CHECKOUT',
        entityType: 'pos_transactions',
        entityId: trxId,
        summary: `POS ${receiptNo} (${method}) Rp ${totals.grandTotal} -> Journal ${journalNo}`,
      });

      return {
        trxId,
        receiptNo,
        journalNo,
        status: 'COMPLETED',
        subtotal: totals.subtotal,
        discountAmount: totals.discountTotal,
        taxAmount: totals.taxAmount,
        grandTotal: totals.grandTotal,
        cashReceived: received,
        changeAmount,
        paymentMethod: method,
        items: resolvedItems,
      };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout POS gagal.' });
  }
});

app.post('/api/pos/transactions/:id/void', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const trxId = Number(req.params.id);
  try {
    withTransaction(() => {
      const trx = db.prepare("SELECT * FROM pos_transactions WHERE id = ? AND status = 'COMPLETED'").get(trxId) as
        | { id: number; company_id: number; branch_id: number; warehouse_id: number; session_id: number; receipt_no: string; payment_method: string; grand_total: number; journal_id: number }
        | undefined;
      if (!trx) throw new Error('Transaksi POS tidak ditemukan atau sudah dibatalkan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, trx.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat membatalkan transaksi POS perusahaan Anda.');
      }

      const items = db.prepare('SELECT * FROM pos_transaction_details WHERE pos_transaction_id = ?').all(trxId) as Array<{
        product_id: number;
        qty: number;
        cost_price: number;
      }>;

      for (const it of items) {
        db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand + ? WHERE warehouse_id = ? AND product_id = ?').run(it.qty, trx.warehouse_id, it.product_id);
        const after = (db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(trx.warehouse_id, it.product_id) as { qty_on_hand: number })?.qty_on_hand ?? 0;
        db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'POS_VOID_IN', ?, ?, ?, ?)`).run(
          trx.company_id,
          trx.warehouse_id,
          it.product_id,
          `VOID-${trx.receipt_no}`,
          it.qty,
          it.cost_price,
          after,
        );
      }

      if (trx.payment_method === 'CASH') {
        db.prepare('UPDATE pos_sessions SET expected_cash = expected_cash - ? WHERE id = ?').run(trx.grand_total, trx.session_id);
      }

      // Reverse journal
      if (trx.journal_id) {
        const origLines = db.prepare('SELECT account_code, debit, credit, memo FROM journal_details WHERE journal_id = ?').all(trx.journal_id) as Array<{
          account_code: string;
          debit: number;
          credit: number;
          memo: string;
        }>;
        db.prepare("UPDATE journals SET status = 'REVERSED' WHERE id = ?").run(trx.journal_id);
        postJournalInternal({
          companyId: trx.company_id,
          branchId: trx.branch_id,
          journalNo: nextJournalNo(trx.company_id),
          journalDate: new Date().toISOString().slice(0, 10),
          sourceType: 'POS_VOID',
          sourceId: trx.id,
          description: `Void POS ${trx.receipt_no}`,
          lines: origLines.map((l) => ({ accountCode: l.account_code, debit: l.credit, credit: l.debit, memo: `Void ${trx.receipt_no}` })),
          createdBy: req.authUser?.id,
        });
      }

      db.prepare("UPDATE pos_transactions SET status = 'VOIDED' WHERE id = ?").run(trxId);
      recordAudit({ companyId: trx.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'VOID_POS', entityType: 'pos_transactions', entityId: trxId, summary: `Voided POS ${trx.receipt_no}` });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal void transaksi POS.' });
  }
});

// ======================= SALES & PURCHASING =======================

app.get('/api/sales', requireAuth, requirePermission('sales:view'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const customers = db.prepare('SELECT * FROM customers WHERE company_id = ? ORDER BY id').all(companyId);
  const invoicesRaw = db
    .prepare(`
      SELECT si.*, c.name AS customer_name, w.name AS warehouse_name
      FROM sales_invoices si
      JOIN customers c ON c.id = si.customer_id
      JOIN warehouses w ON w.id = si.warehouse_id
      WHERE si.company_id = ?
      ORDER BY si.id DESC
    `)
    .all(companyId) as Array<Record<string, unknown>>;
  const detStmt = db.prepare('SELECT * FROM sales_invoice_details WHERE sales_invoice_id = ? ORDER BY id');
  const invoices = invoicesRaw.map((inv) => ({
    ...inv,
    items: detStmt.all(inv.id as number),
  }));
  res.json({ customers, invoices });
});

app.post('/api/customers', requireAuth, requireAnyPermission(['sales:create', 'sales:approve']), (req: AuthenticatedRequest, res) => {
  const { companyId, name, email, phone, segment, creditLimit } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!name) {
    res.status(400).json({ error: 'Nama pelanggan wajib diisi.' });
    return;
  }
  const code = nextDocNo('CUST', 'customers', 'code', cid);
  const info = db
    .prepare('INSERT INTO customers (company_id, code, name, email, phone, segment, credit_limit) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cid, code, String(name).trim(), String(email || ''), String(phone || ''), String(segment || 'REGULAR'), Number(creditLimit || 25000000));
  recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CREATE', entityType: 'customers', entityId: String(info.lastInsertRowid), summary: `Added customer ${name}` });
  res.status(201).json({ id: Number(info.lastInsertRowid), code });
});

app.post('/api/sales/invoices', requireAuth, requireAnyPermission(['sales:create', 'sales:approve']), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, warehouseId, customerId, paymentType, taxRate, items, invoiceDate } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;

  if (!customerId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Pelanggan dan item penjualan wajib diisi.' });
    return;
  }

  try {
    const out = withTransaction(() => {
      const resolved: Array<{ productId: number; name: string; qty: number; unitPrice: number; costPrice: number; lineTotal: number }> = [];
      for (const it of items) {
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND company_id = ?').get(Number(it.productId), cid) as
          | { id: number; name: string; avg_cost: number; sell_price: number; is_service: number }
          | undefined;
        if (!prod) throw new Error('Produk tidak ditemukan.');
        const qty = Number(it.qty);
        if (qty <= 0) throw new Error('Kuantitas harus > 0.');
        const stockRow = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(wid, prod.id) as { qty_on_hand: number } | undefined;
        if (!prod.is_service && (stockRow?.qty_on_hand ?? 0) < qty) {
          throw new Error(`Stok "${prod.name}" tidak mencukupi.`);
        }
        const unitPrice = Number(it.unitPrice ?? prod.sell_price);
        resolved.push({
          productId: prod.id,
          name: prod.name,
          qty,
          unitPrice,
          costPrice: prod.avg_cost,
          lineTotal: roundMoney(qty * unitPrice),
        });
      }

      const totals = calculateDocumentTotals(
        resolved.map((r) => ({ qty: r.qty, unitPrice: r.unitPrice, discountPercent: 0, costPrice: r.costPrice })),
        0,
        Number(taxRate ?? 11),
      );
      const invNo = nextDocNo('INV', 'sales_invoices', 'invoice_no', cid);
      const dateStr = String(invoiceDate || new Date().toISOString().slice(0, 10));
      const pType = paymentType === 'CASH' ? 'CASH' : 'CREDIT';
      const settlementCode = pType === 'CASH' ? '1-1100' : '1-1200';

      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: nextJournalNo(cid),
        journalDate: dateStr,
        sourceType: 'SALES_INVOICE',
        description: `Faktur Penjualan ${invNo} (${pType})`,
        lines: buildSalesJournalLines({
          settlementAccountCode: settlementCode,
          netSales: totals.netSales,
          taxAmount: totals.taxAmount,
          grandTotal: totals.grandTotal,
          totalCogs: totals.totalCogs,
          reference: invNo,
        }),
        createdBy: req.authUser?.id,
      });

      const invInfo = db
        .prepare(`
          INSERT INTO sales_invoices (company_id, branch_id, warehouse_id, customer_id, invoice_no, invoice_date, due_date, payment_type, subtotal, discount_amount, tax_rate, tax_amount, grand_total, paid_amount, status, journal_id)
          VALUES (?, ?, ?, ?, ?, ?, date(?, '+30 days'), ?, ?, 0, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          cid,
          bid,
          wid,
          Number(customerId),
          invNo,
          dateStr,
          dateStr,
          pType,
          totals.subtotal,
          Number(taxRate ?? 11),
          totals.taxAmount,
          totals.grandTotal,
          pType === 'CASH' ? totals.grandTotal : 0,
          pType === 'CASH' ? 'PAID' : 'UNPAID',
          journalId,
        );
      const invId = Number(invInfo.lastInsertRowid);

      for (const r of resolved) {
        db.prepare('INSERT INTO sales_invoice_details (sales_invoice_id, product_id, product_name, qty, unit_price, discount_pct, cost_price, line_total) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(
          invId,
          r.productId,
          r.name,
          r.qty,
          r.unitPrice,
          r.costPrice,
          r.lineTotal,
        );
        db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?').run(r.qty, wid, r.productId);
        const after = (db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(wid, r.productId) as { qty_on_hand: number })?.qty_on_hand ?? 0;
        db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'SALES_OUT', ?, ?, ?, ?)`).run(
          cid,
          wid,
          r.productId,
          invNo,
          -r.qty,
          r.costPrice,
          after,
        );
      }

      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'POST_SALES_INVOICE', entityType: 'sales_invoices', entityId: invId, summary: `Posted ${invNo} Rp ${totals.grandTotal}` });
      return { id: invId, invoiceNo: invNo, grandTotal: totals.grandTotal };
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat faktur penjualan.' });
  }
});

app.post('/api/sales/invoices/:id/pay', requireAuth, requireAnyPermission(['sales:create', 'finance:post', 'sales:approve']), (req: AuthenticatedRequest, res) => {
  const invId = Number(req.params.id);
  const amount = roundMoney(Number(req.body?.amount) || 0);
  try {
    withTransaction(() => {
      const inv = db.prepare('SELECT * FROM sales_invoices WHERE id = ?').get(invId) as
        | { id: number; company_id: number; branch_id: number; invoice_no: string; grand_total: number; paid_amount: number }
        | undefined;
      if (!inv) throw new Error('Faktur penjualan tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, inv.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat mengelola piutang perusahaan yang Anda miliki.');
      }
      const remaining = roundMoney(inv.grand_total - inv.paid_amount);
      if (amount <= 0 || amount > remaining + 0.01) throw new Error(`Jumlah pembayaran harus antara 1 dan ${remaining}.`);

      const newPaid = roundMoney(inv.paid_amount + amount);
      const status = newPaid >= inv.grand_total - 0.01 ? 'PAID' : 'PARTIAL';
      db.prepare('UPDATE sales_invoices SET paid_amount = ?, status = ? WHERE id = ?').run(newPaid, status, invId);

      postJournalInternal({
        companyId: inv.company_id,
        branchId: inv.branch_id,
        journalNo: nextJournalNo(inv.company_id),
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'AR_RECEIPT',
        sourceId: invId,
        description: `Penerimaan Piutang ${inv.invoice_no}`,
        lines: [
          { accountCode: '1-1100', debit: amount, credit: 0, memo: `Masuk Bank BCA (${inv.invoice_no})` },
          { accountCode: '1-1200', debit: 0, credit: amount, memo: `Pelunasan Piutang ${inv.invoice_no}` },
        ],
        createdBy: req.authUser?.id,
      });
      recordAudit({ companyId: inv.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'RECEIVE_AR', entityType: 'sales_invoices', entityId: invId, summary: `Received Rp ${amount} for ${inv.invoice_no}` });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal mencatat pelunasan.' });
  }
});

app.get('/api/purchasing', requireAuth, requirePermission('purchasing:view'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const suppliers = db.prepare('SELECT * FROM suppliers WHERE company_id = ? ORDER BY id').all(companyId);
  const billsRaw = db
    .prepare(`
      SELECT pi.*, s.name AS supplier_name, w.name AS warehouse_name
      FROM purchase_invoices pi
      JOIN suppliers s ON s.id = pi.supplier_id
      JOIN warehouses w ON w.id = pi.warehouse_id
      WHERE pi.company_id = ?
      ORDER BY pi.id DESC
    `)
    .all(companyId) as Array<Record<string, unknown>>;
  const detStmt = db.prepare('SELECT * FROM purchase_invoice_details WHERE purchase_invoice_id = ? ORDER BY id');
  const bills = billsRaw.map((b) => ({
    ...b,
    items: detStmt.all(b.id as number),
  }));
  res.json({ suppliers, bills });
});

app.post('/api/suppliers', requireAuth, requireAnyPermission(['purchasing:create', 'purchasing:approve']), (req: AuthenticatedRequest, res) => {
  const { companyId, name, email, phone, npwp, paymentTermsDays } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!name) {
    res.status(400).json({ error: 'Nama pemasok wajib diisi.' });
    return;
  }
  const code = nextDocNo('SUP', 'suppliers', 'code', cid);
  const info = db
    .prepare('INSERT INTO suppliers (company_id, code, name, email, phone, npwp, payment_terms_days) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cid, code, String(name).trim(), String(email || ''), String(phone || ''), String(npwp || ''), Number(paymentTermsDays || 30));
  res.status(201).json({ id: Number(info.lastInsertRowid), code });
});

app.post('/api/purchasing/invoices', requireAuth, requireAnyPermission(['purchasing:create', 'purchasing:approve']), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, warehouseId, supplierId, paymentType, taxRate, items, billDate } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;

  if (!supplierId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Pemasok dan item pembelian wajib diisi.' });
    return;
  }

  try {
    const out = withTransaction(() => {
      let subtotal = 0;
      const resolved: Array<{ productId: number; name: string; qty: number; unitCost: number; lineTotal: number }> = [];

      for (const it of items) {
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND company_id = ?').get(Number(it.productId), cid) as
          | { id: number; name: string; avg_cost: number }
          | undefined;
        if (!prod) throw new Error('Produk tidak ditemukan.');
        const qty = Number(it.qty);
        const unitCost = Number(it.unitCost ?? prod.avg_cost);
        if (qty <= 0 || unitCost < 0) throw new Error('Kuantitas & harga beli tidak valid.');
        const lineTotal = roundMoney(qty * unitCost);
        subtotal = roundMoney(subtotal + lineTotal);
        resolved.push({ productId: prod.id, name: prod.name, qty, unitCost, lineTotal });
      }

      const rate = Number(taxRate ?? 11);
      const taxAmount = roundMoney(subtotal * (rate / 100));
      const grandTotal = roundMoney(subtotal + taxAmount);
      const billNo = nextDocNo('BILL', 'purchase_invoices', 'bill_no', cid);
      const dateStr = String(billDate || new Date().toISOString().slice(0, 10));
      const pType = paymentType === 'CASH' ? 'CASH' : 'CREDIT';
      const settlementCode = pType === 'CASH' ? '1-1100' : '2-1100';

      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: nextJournalNo(cid),
        journalDate: dateStr,
        sourceType: 'PURCHASE_INVOICE',
        description: `Faktur Pembelian ${billNo} (${pType})`,
        lines: buildPurchaseJournalLines({
          settlementAccountCode: settlementCode,
          netPurchase: subtotal,
          taxAmount,
          grandTotal,
          reference: billNo,
        }),
        createdBy: req.authUser?.id,
      });

      const billInfo = db
        .prepare(`
          INSERT INTO purchase_invoices (company_id, branch_id, warehouse_id, supplier_id, bill_no, bill_date, due_date, payment_type, subtotal, tax_rate, tax_amount, grand_total, paid_amount, status, journal_id)
          VALUES (?, ?, ?, ?, ?, ?, date(?, '+30 days'), ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          cid,
          bid,
          wid,
          Number(supplierId),
          billNo,
          dateStr,
          dateStr,
          pType,
          subtotal,
          rate,
          taxAmount,
          grandTotal,
          pType === 'CASH' ? grandTotal : 0,
          pType === 'CASH' ? 'PAID' : 'UNPAID',
          journalId,
        );
      const billId = Number(billInfo.lastInsertRowid);

      for (const r of resolved) {
        db.prepare('INSERT INTO purchase_invoice_details (purchase_invoice_id, product_id, product_name, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)').run(
          billId,
          r.productId,
          r.name,
          r.qty,
          r.unitCost,
          r.lineTotal,
        );

        // Moving average cost calculation across all warehouses for the product
        const totalQtyRow = db
          .prepare('SELECT COALESCE(SUM(qty_on_hand), 0) AS qty FROM stocks WHERE product_id = ?')
          .get(r.productId) as { qty: number };
        const prodRow = db.prepare('SELECT avg_cost FROM products WHERE id = ?').get(r.productId) as { avg_cost: number };
        const newAvg = calculateMovingAverageCost(totalQtyRow.qty, prodRow.avg_cost, r.qty, r.unitCost);
        db.prepare('UPDATE products SET avg_cost = ? WHERE id = ?').run(newAvg, r.productId);

        db.prepare(`
          INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)
          ON CONFLICT(warehouse_id, product_id) DO UPDATE SET qty_on_hand = qty_on_hand + excluded.qty_on_hand
        `).run(wid, r.productId, r.qty);

        const after = (db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(wid, r.productId) as { qty_on_hand: number })?.qty_on_hand ?? r.qty;
        db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'PURCHASE_IN', ?, ?, ?, ?)`).run(
          cid,
          wid,
          r.productId,
          billNo,
          r.qty,
          r.unitCost,
          after,
        );
      }

      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'POST_PURCHASE_BILL', entityType: 'purchase_invoices', entityId: billId, summary: `Posted ${billNo} Rp ${grandTotal}` });
      return { id: billId, billNo, grandTotal };
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat faktur pembelian.' });
  }
});

app.post('/api/purchasing/invoices/:id/pay', requireAuth, requireAnyPermission(['purchasing:create', 'finance:post', 'purchasing:approve']), (req: AuthenticatedRequest, res) => {
  const billId = Number(req.params.id);
  const amount = roundMoney(Number(req.body?.amount) || 0);
  try {
    withTransaction(() => {
      const bill = db.prepare('SELECT * FROM purchase_invoices WHERE id = ?').get(billId) as
        | { id: number; company_id: number; branch_id: number; bill_no: string; grand_total: number; paid_amount: number }
        | undefined;
      if (!bill) throw new Error('Faktur pembelian tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, bill.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat mengelola utang perusahaan yang Anda miliki.');
      }
      const remaining = roundMoney(bill.grand_total - bill.paid_amount);
      if (amount <= 0 || amount > remaining + 0.01) throw new Error(`Jumlah bayar harus antara 1 dan ${remaining}.`);

      const newPaid = roundMoney(bill.paid_amount + amount);
      const status = newPaid >= bill.grand_total - 0.01 ? 'PAID' : 'PARTIAL';
      db.prepare('UPDATE purchase_invoices SET paid_amount = ?, status = ? WHERE id = ?').run(newPaid, status, billId);

      postJournalInternal({
        companyId: bill.company_id,
        branchId: bill.branch_id,
        journalNo: nextJournalNo(bill.company_id),
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'AP_PAYMENT',
        sourceId: billId,
        description: `Pembayaran Utang ${bill.bill_no}`,
        lines: [
          { accountCode: '2-1100', debit: amount, credit: 0, memo: `Pelunasan Utang ${bill.bill_no}` },
          { accountCode: '1-1100', debit: 0, credit: amount, memo: `Transfer Keluar Bank BCA (${bill.bill_no})` },
        ],
        createdBy: req.authUser?.id,
      });
      recordAudit({ companyId: bill.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'PAY_AP', entityType: 'purchase_invoices', entityId: billId, summary: `Paid Rp ${amount} for ${bill.bill_no}` });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal membayar utang.' });
  }
});

// ======================= INVENTORY =======================

app.get('/api/inventory', requireAuth, requirePermission('inventory:view'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const products = db.prepare('SELECT * FROM products WHERE company_id = ? ORDER BY id DESC').all(companyId) as Array<Record<string, unknown>>;
  const warehouses = db.prepare('SELECT * FROM warehouses WHERE company_id = ? ORDER BY id').all(companyId);
  const stocks = db
    .prepare(`
      SELECT s.*, w.name AS warehouse_name, w.code AS warehouse_code
      FROM stocks s
      JOIN warehouses w ON w.id = s.warehouse_id
      WHERE w.company_id = ?
    `)
    .all(companyId) as Array<{ product_id: number; warehouse_id: number; warehouse_name: string; qty_on_hand: number }>;

  const productsWithStock = products.map((p) => {
    const whStocks = stocks.filter((s) => s.product_id === p.id);
    const totalQty = whStocks.reduce((acc, s) => acc + s.qty_on_hand, 0);
    return {
      ...p,
      totalQty,
      valuation: roundMoney(totalQty * Number(p.avg_cost || 0)),
      warehouseStocks: whStocks,
    };
  });

  const movements = db
    .prepare(`
      SELECT sm.*, p.sku, p.name AS product_name, w.name AS warehouse_name
      FROM stock_movements sm
      JOIN products p ON p.id = sm.product_id
      JOIN warehouses w ON w.id = sm.warehouse_id
      WHERE sm.company_id = ?
      ORDER BY sm.id DESC
      LIMIT 40
    `)
    .all(companyId);

  res.json({ products: productsWithStock, warehouses, movements });
});

app.post('/api/inventory/products', requireAuth, requirePermission('inventory:adjust'), (req: AuthenticatedRequest, res) => {
  const { companyId, sku, barcode, name, category, unit, avgCost, sellPrice, minStock, initialWarehouseId, initialQty } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!sku || !name) {
    res.status(400).json({ error: 'SKU dan nama produk wajib diisi.' });
    return;
  }

  try {
    const pid = withTransaction(() => {
      const info = db
        .prepare(`INSERT INTO products (company_id, sku, barcode, name, category, unit, avg_cost, sell_price, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          cid,
          String(sku).trim().toUpperCase(),
          String(barcode || sku).trim(),
          String(name).trim(),
          String(category || 'General'),
          String(unit || 'PCS'),
          roundMoney(Number(avgCost) || 0),
          roundMoney(Number(sellPrice) || 0),
          Number(minStock ?? 5),
        );
      const id = Number(info.lastInsertRowid);
      const warehouses = db.prepare('SELECT id FROM warehouses WHERE company_id = ?').all(cid) as Array<{ id: number }>;
      for (const w of warehouses) {
        const q = w.id === Number(initialWarehouseId) ? Number(initialQty || 0) : 0;
        db.prepare('INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)').run(w.id, id, q);
      }
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CREATE', entityType: 'products', entityId: id, summary: `Created product ${sku} - ${name}` });
      return id;
    });
    res.status(201).json({ id: pid });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menambah produk.' });
  }
});

app.post('/api/inventory/transfer', requireAuth, requirePermission('inventory:adjust'), (req: AuthenticatedRequest, res) => {
  const { companyId, productId, fromWarehouseId, toWarehouseId, qty } = req.body || {};
  const cid = Number(companyId) || 1;
  const pid = Number(productId);
  const fromW = Number(fromWarehouseId);
  const toW = Number(toWarehouseId);
  const q = Number(qty);

  if (fromW === toW || q <= 0) {
    res.status(400).json({ error: 'Gudang asal, gudang tujuan, dan kuantitas harus valid.' });
    return;
  }

  try {
    withTransaction(() => {
      const prod = db.prepare('SELECT avg_cost, name FROM products WHERE id = ? AND company_id = ?').get(pid, cid) as { avg_cost: number; name: string } | undefined;
      if (!prod) throw new Error('Produk tidak ditemukan.');
      const whCount = (
        db
          .prepare('SELECT COUNT(*) AS cnt FROM warehouses WHERE company_id = ? AND id IN (?, ?)')
          .get(cid, fromW, toW) as { cnt: number }
      ).cnt;
      if (whCount < 2) throw new Error('Gudang asal dan tujuan harus berada pada perusahaan yang Anda miliki.');
      const src = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(fromW, pid) as { qty_on_hand: number } | undefined;
      if ((src?.qty_on_hand ?? 0) < q) throw new Error('Stok di gudang asal tidak mencukupi.');

      db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?').run(q, fromW, pid);
      db.prepare(`
        INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)
        ON CONFLICT(warehouse_id, product_id) DO UPDATE SET qty_on_hand = qty_on_hand + excluded.qty_on_hand
      `).run(toW, pid, q);

      const ref = `TRF-${Date.now().toString().slice(-6)}`;
      const srcAfter = (db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(fromW, pid) as { qty_on_hand: number }).qty_on_hand;
      const dstAfter = (db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(toW, pid) as { qty_on_hand: number }).qty_on_hand;

      db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'TRANSFER_OUT', ?, ?, ?, ?)`).run(cid, fromW, pid, ref, -q, prod.avg_cost, srcAfter);
      db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'TRANSFER_IN', ?, ?, ?, ?)`).run(cid, toW, pid, ref, q, prod.avg_cost, dstAfter);
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'STOCK_TRANSFER', entityType: 'stocks', summary: `Transferred ${q} x ${prod.name} (${ref})` });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer stok gagal.' });
  }
});

app.post('/api/inventory/adjust', requireAuth, requirePermission('inventory:adjust'), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, warehouseId, productId, actualQty, reason } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;
  const pid = Number(productId);
  const newQty = Number(actualQty);

  if (newQty < 0) {
    res.status(400).json({ error: 'Stok fisik tidak boleh negatif.' });
    return;
  }

  try {
    withTransaction(() => {
      const prod = db.prepare('SELECT name, avg_cost FROM products WHERE id = ? AND company_id = ?').get(pid, cid) as { name: string; avg_cost: number } | undefined;
      if (!prod) throw new Error('Produk tidak ditemukan.');
      const whValid = db.prepare('SELECT id FROM warehouses WHERE id = ? AND company_id = ?').get(wid, cid);
      if (!whValid) throw new Error('Gudang tidak ditemukan pada perusahaan ini.');
      const curRow = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(wid, pid) as { qty_on_hand: number } | undefined;
      const curQty = curRow?.qty_on_hand ?? 0;
      const delta = roundMoney(newQty - curQty);
      if (delta === 0) throw new Error('Tidak ada selisih stok untuk disesuaikan.');

      db.prepare(`
        INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)
        ON CONFLICT(warehouse_id, product_id) DO UPDATE SET qty_on_hand = excluded.qty_on_hand
      `).run(wid, pid, newQty);

      const ref = `OPN-${Date.now().toString().slice(-6)}`;
      db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'OPNAME_ADJ', ?, ?, ?, ?)`).run(
        cid,
        wid,
        pid,
        ref,
        delta,
        prod.avg_cost,
        newQty,
      );

      const valDelta = roundMoney(Math.abs(delta) * prod.avg_cost);
      if (valDelta > 0) {
        const lines: JournalLineInput[] =
          delta < 0
            ? [
                { accountCode: '6-4000', debit: valDelta, credit: 0, memo: `Selisih Kurang Opname ${prod.name}` },
                { accountCode: '1-1300', debit: 0, credit: valDelta, memo: `Penyesuaian Persediaan ${ref}` },
              ]
            : [
                { accountCode: '1-1300', debit: valDelta, credit: 0, memo: `Penambahan Opname ${prod.name}` },
                { accountCode: '4-2000', debit: 0, credit: valDelta, memo: `Selisih Lebih Opname ${ref}` },
              ];
        postJournalInternal({
          companyId: cid,
          branchId: bid,
          journalNo: nextJournalNo(cid),
          journalDate: new Date().toISOString().slice(0, 10),
          sourceType: 'STOCK_OPNAME',
          description: `Stock Opname ${prod.name} (${reason || 'Penyesuaian Fisik'})`,
          lines,
          createdBy: req.authUser?.id,
        });
      }
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'STOCK_OPNAME', entityType: 'stocks', summary: `Adjusted ${prod.name} by ${delta}` });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Stock opname gagal.' });
  }
});

// ======================= FINANCE, ASSETS, TAX, MANUFACTURING, HRM =======================

app.get(
  '/api/ops',
  requireAuth,
  requireAnyPermission(['finance:view', 'accounting:view', 'manufacturing:view', 'hrm:view']),
  (req: AuthenticatedRequest, res) => {
    const companyId = Number(req.query.companyId) || 1;
    const role = req.authUser?.role || '';
    const canFin = hasAnyPermission(role, ['finance:view', 'accounting:view']);
    const canMfg = hasAnyPermission(role, ['manufacturing:view', 'inventory:adjust']);
    const canHrm = hasAnyPermission(role, ['hrm:view', 'accounting:view', 'finance:view']);

    const cashTransactions = canFin
      ? db
          .prepare(`
            SELECT cb.*, j.journal_no
            FROM cash_bank_transactions cb
            LEFT JOIN journals j ON j.id = cb.journal_id
            WHERE cb.company_id = ?
            ORDER BY cb.id DESC
            LIMIT 40
          `)
          .all(companyId)
      : [];
    const fixedAssets = canFin
      ? db.prepare('SELECT * FROM fixed_assets WHERE company_id = ? ORDER BY id DESC').all(companyId)
      : [];
    const taxRates = canFin
      ? db.prepare('SELECT * FROM tax_rates WHERE company_id = ? ORDER BY id').all(companyId)
      : [];
    const boms = canMfg
      ? db
          .prepare(`SELECT b.*, p.name AS finished_product_name FROM boms b JOIN products p ON p.id = b.finished_product_id WHERE b.company_id = ?`)
          .all(companyId)
      : [];
    const productionOrders = canMfg
      ? db
          .prepare(`SELECT po.*, b.name AS bom_name FROM production_orders po JOIN boms b ON b.id = po.bom_id WHERE po.company_id = ? ORDER BY po.id DESC LIMIT 20`)
          .all(companyId)
      : [];
    const employees = canHrm
      ? db.prepare('SELECT * FROM employees WHERE company_id = ? ORDER BY id').all(companyId)
      : [];
    const payrollRuns = canHrm
      ? db.prepare('SELECT * FROM payroll_runs WHERE company_id = ? ORDER BY id DESC LIMIT 12').all(companyId)
      : [];
    const accounts = canFin
      ? db.prepare('SELECT code, name, type FROM accounts WHERE company_id = ? ORDER BY code').all(companyId)
      : [];

    res.json({
      cashTransactions,
      fixedAssets,
      taxRates,
      boms,
      productionOrders,
      employees,
      payrollRuns,
      accounts,
    });
  },
);

app.post('/api/ops/cash-bank', requireAuth, requireAnyPermission(['finance:post', 'accounting:post']), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, trxDate, trxType, fromAccountCode, toAccountCode, amount, memo } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const amt = roundMoney(Number(amount) || 0);
  const validTypes = ['CASH_IN', 'CASH_OUT', 'TRANSFER'];
  const cleanType = validTypes.includes(String(trxType || '').toUpperCase())
    ? String(trxType).toUpperCase()
    : 'TRANSFER';

  if (!fromAccountCode || !toAccountCode || amt <= 0) {
    res.status(400).json({ error: 'Akun asal, akun tujuan, dan nominal > 0 wajib diisi.' });
    return;
  }
  if (fromAccountCode === toAccountCode) {
    res.status(400).json({ error: 'Akun asal dan akun tujuan tidak boleh sama.' });
    return;
  }

  try {
    const created = withTransaction(() => {
      const trxNo = nextDocNo('CB', 'cash_bank_transactions', 'trx_no', cid);
      const dateStr = String(trxDate || new Date().toISOString().slice(0, 10));
      const cleanMemo = String(memo || `Transaksi Kas/Bank ${trxNo}`).trim();
      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: nextJournalNo(cid),
        journalDate: dateStr,
        sourceType: 'CASH_BANK',
        description: `${cleanMemo} (${trxNo})`,
        lines: [
          { accountCode: String(toAccountCode), debit: amt, credit: 0, memo: `${cleanMemo} (${trxNo})` },
          { accountCode: String(fromAccountCode), debit: 0, credit: amt, memo: `${cleanMemo} (${trxNo})` },
        ],
        createdBy: req.authUser?.id,
      });

      const info = db
        .prepare(`
          INSERT INTO cash_bank_transactions (company_id, branch_id, trx_no, trx_date, trx_type, from_account_code, to_account_code, amount, memo, journal_id, status, is_validated)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', 0)
        `)
        .run(cid, bid, trxNo, dateStr, cleanType, String(fromAccountCode), String(toAccountCode), amt, cleanMemo, journalId);
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CASH_BANK', entityType: 'cash_bank_transactions', entityId: String(info.lastInsertRowid), summary: `${trxNo} Rp ${amt}` });
      return { id: Number(info.lastInsertRowid), trxNo };
    });
    res.status(201).json({ ok: true, ...created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Transaksi kas/bank gagal.' });
  }
});

app.put('/api/ops/cash-bank/:id', requireAuth, requireAnyPermission(['finance:post', 'accounting:post']), (req: AuthenticatedRequest, res) => {
  const cbId = Number(req.params.id);
  const { trxDate, trxType, fromAccountCode, toAccountCode, amount, memo } = req.body || {};
  const amt = roundMoney(Number(amount) || 0);
  const validTypes = ['CASH_IN', 'CASH_OUT', 'TRANSFER'];
  const cleanType = validTypes.includes(String(trxType || '').toUpperCase())
    ? String(trxType).toUpperCase()
    : 'TRANSFER';

  if (!fromAccountCode || !toAccountCode || amt <= 0) {
    res.status(400).json({ error: 'Akun asal, akun tujuan, dan nominal > 0 wajib diisi.' });
    return;
  }
  if (fromAccountCode === toAccountCode) {
    res.status(400).json({ error: 'Akun asal dan akun tujuan tidak boleh sama.' });
    return;
  }

  try {
    withTransaction(() => {
      const existing = db.prepare('SELECT * FROM cash_bank_transactions WHERE id = ?').get(cbId) as
        | { id: number; company_id: number; trx_no: string; is_validated: number; journal_id: number | null }
        | undefined;
      if (!existing) throw new Error('Transaksi kas/bank tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, existing.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat mengubah transaksi kas perusahaan yang Anda miliki.');
      }
      if (existing.is_validated) throw new Error('Transaksi kas/bank yang sudah divalidasi tidak dapat diubah.');

      const dateStr = String(trxDate || new Date().toISOString().slice(0, 10));
      const cleanMemo = String(memo || `Transaksi Kas/Bank ${existing.trx_no}`).trim();

      db.prepare(`
        UPDATE cash_bank_transactions
        SET trx_date = ?, trx_type = ?, from_account_code = ?, to_account_code = ?, amount = ?, memo = ?
        WHERE id = ?
      `).run(dateStr, cleanType, String(fromAccountCode), String(toAccountCode), amt, cleanMemo, cbId);

      if (existing.journal_id) {
        const findAcc = db.prepare('SELECT id, name FROM accounts WHERE company_id = ? AND code = ?');
        const toAcc = findAcc.get(existing.company_id, String(toAccountCode)) as { id: number; name: string } | undefined;
        const fromAcc = findAcc.get(existing.company_id, String(fromAccountCode)) as { id: number; name: string } | undefined;
        if (!toAcc || !fromAcc) throw new Error('Kode akun tidak ditemukan.');

        db.prepare(`UPDATE journals SET journal_date = ?, description = ?, total_debit = ?, total_credit = ? WHERE id = ?`)
          .run(dateStr, `${cleanMemo} (${existing.trx_no})`, amt, amt, existing.journal_id);
        db.prepare('DELETE FROM journal_details WHERE journal_id = ?').run(existing.journal_id);
        const insDet = db.prepare(`INSERT INTO journal_details (journal_id, account_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)`);
        insDet.run(existing.journal_id, toAcc.id, String(toAccountCode), toAcc.name, amt, 0, cleanMemo);
        insDet.run(existing.journal_id, fromAcc.id, String(fromAccountCode), fromAcc.name, 0, amt, cleanMemo);
      }

      recordAudit({
        companyId: existing.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'UPDATE_CASH_BANK',
        entityType: 'cash_bank_transactions',
        entityId: cbId,
        summary: `Updated ${existing.trx_no} Rp ${amt}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui transaksi kas/bank.' });
  }
});

app.post('/api/ops/cash-bank/:id/validate', requireAuth, requireAnyPermission(['accounting:post', 'accounting:approve']), (req: AuthenticatedRequest, res) => {
  const cbId = Number(req.params.id);
  try {
    withTransaction(() => {
      const existing = db.prepare('SELECT * FROM cash_bank_transactions WHERE id = ?').get(cbId) as
        | { id: number; company_id: number; trx_no: string; is_validated: number; journal_id: number | null }
        | undefined;
      if (!existing) throw new Error('Transaksi kas/bank tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, existing.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat memvalidasi transaksi kas perusahaan yang Anda miliki.');
      }

      db.prepare(`
        UPDATE cash_bank_transactions
        SET is_validated = 1, validated_by = ?, validated_at = datetime('now'), status = 'VALIDATED'
        WHERE id = ?
      `).run(req.authUser?.email || 'system', cbId);

      if (existing.journal_id) {
        db.prepare(`
          UPDATE journals
          SET is_validated = 1, validated_by = ?, validated_at = datetime('now')
          WHERE id = ?
        `).run(req.authUser?.email || 'system', existing.journal_id);
      }

      recordAudit({
        companyId: existing.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'VALIDATE_CASH_BANK',
        entityType: 'cash_bank_transactions',
        entityId: cbId,
        summary: `Validated ${existing.trx_no}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal memvalidasi transaksi kas/bank.' });
  }
});

app.delete('/api/ops/cash-bank/:id', requireAuth, requireAnyPermission(['finance:post', 'accounting:post']), (req: AuthenticatedRequest, res) => {
  const cbId = Number(req.params.id);
  try {
    withTransaction(() => {
      const existing = db.prepare('SELECT * FROM cash_bank_transactions WHERE id = ?').get(cbId) as
        | { id: number; company_id: number; trx_no: string; is_validated: number; journal_id: number | null }
        | undefined;
      if (!existing) throw new Error('Transaksi kas/bank tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, existing.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat menghapus transaksi kas perusahaan yang Anda miliki.');
      }
      if (existing.is_validated) throw new Error('Transaksi kas/bank yang sudah divalidasi tidak dapat dihapus.');

      db.prepare('DELETE FROM cash_bank_transactions WHERE id = ?').run(cbId);
      if (existing.journal_id) {
        db.prepare('DELETE FROM journals WHERE id = ?').run(existing.journal_id);
      }
      recordAudit({
        companyId: existing.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'DELETE_CASH_BANK',
        entityType: 'cash_bank_transactions',
        entityId: cbId,
        summary: `Deleted unvalidated cash/bank ${existing.trx_no}`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal menghapus transaksi kas/bank.' });
  }
});

app.post('/api/ops/assets', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const {
    companyId,
    branchId,
    assetCode,
    name,
    category,
    acquisitionDate,
    acquisitionCost,
    usefulLifeMonths,
    fundingAccountCode,
  } = req.body || {};

  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const cost = roundMoney(Number(acquisitionCost) || 0);
  const life = Math.max(1, Math.round(Number(usefulLifeMonths) || 48));
  const cleanName = String(name || '').trim();
  const cleanCat = String(category || 'Peralatan & Mesin').trim();
  const dateStr = String(acquisitionDate || new Date().toISOString().slice(0, 10));
  const fundCode = String(fundingAccountCode || '1-1100').trim();

  if (!cleanName || cost <= 0) {
    res.status(400).json({ error: 'Nama aset tetap dan harga perolehan > 0 wajib diisi.' });
    return;
  }

  try {
    const out = withTransaction(() => {
      const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM fixed_assets WHERE company_id = ?').get(cid) as { cnt: number };
      const finalCode = String(assetCode || '').trim().toUpperCase() || `FA-${String(countRow.cnt + 1).padStart(3, '0')}`;

      const dup = db.prepare('SELECT id FROM fixed_assets WHERE company_id = ? AND asset_code = ?').get(cid, finalCode) as { id: number } | undefined;
      if (dup) throw new Error(`Kode aset "${finalCode}" sudah terdaftar.`);

      const lines = buildFixedAssetAcquisitionLines({
        acquisitionCost: cost,
        fundingAccountCode: fundCode,
        reference: `${finalCode} · ${cleanName}`,
      });

      const journalNo = nextJournalNo(cid);
      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo,
        journalDate: dateStr,
        sourceType: 'ASSET_ACQUISITION',
        description: `Penambahan Aset Tetap ${finalCode} · ${cleanName}`,
        lines,
        createdBy: req.authUser?.id,
      });

      const info = db
        .prepare(`
          INSERT INTO fixed_assets (company_id, asset_code, name, category, acquisition_date, acquisition_cost, useful_life_months, accumulated_dep, method, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'STRAIGHT_LINE', 'ACTIVE')
        `)
        .run(cid, finalCode, cleanName, cleanCat, dateStr, cost, life);

      const assetId = Number(info.lastInsertRowid);
      recordAudit({
        companyId: cid,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'ADD_FIXED_ASSET',
        entityType: 'fixed_assets',
        entityId: assetId,
        summary: `Added asset ${finalCode} (${cleanName}) Rp ${cost} via ${journalNo}`,
      });
      return { id: assetId, assetCode: finalCode, journalNo };
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menambah aset tetap.' });
  }
});

app.post('/api/ops/assets/:id/dispose', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const assetId = Number(req.params.id);
  const { branchId, disposalDate, disposalType, proceedsAmount, proceedsAccountCode, note } = req.body || {};
  const bid = Number(branchId) || 1;
  const cleanType = disposalType === 'SALE' ? 'SALE' : 'WRITEOFF';
  const proceeds = cleanType === 'SALE' ? roundMoney(Number(proceedsAmount) || 0) : 0;
  const dateStr = String(disposalDate || new Date().toISOString().slice(0, 10));
  const accCode = String(proceedsAccountCode || '1-1100').trim();
  const cleanNote = String(note || '').trim();

  if (cleanType === 'SALE' && proceeds <= 0) {
    res.status(400).json({ error: 'Nominal penjualan aset harus lebih dari 0.' });
    return;
  }

  try {
    const out = withTransaction(() => {
      const asset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(assetId) as
        | {
            id: number;
            company_id: number;
            asset_code: string;
            name: string;
            acquisition_cost: number;
            accumulated_dep: number;
            status?: string;
          }
        | undefined;
      if (!asset) throw new Error('Aset tetap tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, asset.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat melepas aset perusahaan yang Anda miliki.');
      }
      if ((asset.status || 'ACTIVE') === 'DISPOSED') throw new Error('Aset tetap ini sudah dilepas / dihapusbukukan.');

      const { lines, bookValue, gainOrLoss } = buildFixedAssetDisposalLines({
        acquisitionCost: asset.acquisition_cost,
        accumulatedDep: asset.accumulated_dep,
        disposalProceeds: proceeds,
        proceedsAccountCode: accCode,
        reference: `${asset.asset_code} · ${asset.name}`,
      });

      const journalNo = nextJournalNo(asset.company_id);
      postJournalInternal({
        companyId: asset.company_id,
        branchId: bid,
        journalNo,
        journalDate: dateStr,
        sourceType: 'ASSET_DISPOSAL',
        sourceId: asset.id,
        description: `Pengurangan / Pelepasan Aset ${asset.asset_code} · ${asset.name} (${cleanType})`,
        lines,
        createdBy: req.authUser?.id,
      });

      db.prepare(`
        UPDATE fixed_assets
        SET status = 'DISPOSED', disposal_date = ?, disposal_type = ?, disposal_proceeds = ?, disposal_note = ?
        WHERE id = ?
      `).run(dateStr, cleanType, proceeds, cleanNote, assetId);

      recordAudit({
        companyId: asset.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'DISPOSE_FIXED_ASSET',
        entityType: 'fixed_assets',
        entityId: assetId,
        summary: `Disposed ${asset.asset_code} (${cleanType}) Proceeds=${proceeds} Gain/Loss=${gainOrLoss} via ${journalNo}`,
      });
      return { assetCode: asset.asset_code, bookValue, gainOrLoss, journalNo };
    });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal memproses pengurangan aset tetap.' });
  }
});

app.post('/api/ops/assets/depreciate', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  try {
    const totalDep = withTransaction(() => {
      const assets = db
        .prepare("SELECT * FROM fixed_assets WHERE company_id = ? AND COALESCE(status, 'ACTIVE') = 'ACTIVE'")
        .all(cid) as Array<{
        id: number;
        name: string;
        acquisition_cost: number;
        useful_life_months: number;
        accumulated_dep: number;
      }>;
      let total = 0;
      for (const a of assets) {
        const remaining = roundMoney(a.acquisition_cost - a.accumulated_dep);
        if (remaining <= 0) continue;
        const monthly = Math.min(remaining, roundMoney(a.acquisition_cost / Math.max(1, a.useful_life_months)));
        if (monthly > 0) {
          db.prepare('UPDATE fixed_assets SET accumulated_dep = accumulated_dep + ? WHERE id = ?').run(monthly, a.id);
          total = roundMoney(total + monthly);
        }
      }
      if (total <= 0) throw new Error('Seluruh aset tetap aktif telah disusutkan penuh.');

      postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: nextJournalNo(cid),
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'DEPRECIATION',
        description: 'Penyusutan Bulanan Aset Tetap (Garis Lurus)',
        lines: [
          { accountCode: '6-3000', debit: total, credit: 0, memo: 'Beban Penyusutan Aset Tetap' },
          { accountCode: '1-2200', debit: 0, credit: total, memo: 'Akumulasi Penyusutan Aset Tetap' },
        ],
        createdBy: req.authUser?.id,
      });
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'DEPRECIATION', entityType: 'fixed_assets', summary: `Monthly depreciation run Rp ${total}` });
      return total;
    });
    res.json({ ok: true, totalDepreciation: totalDep });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menjalankan penyusutan.' });
  }
});

app.post('/api/ops/tax-rates', requireAuth, requirePermission('accounting:post'), (req: AuthenticatedRequest, res) => {
  const { companyId, code, name, ratePercent, direction, accountCode } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!code || !name) {
    res.status(400).json({ error: 'Kode dan nama pajak wajib diisi.' });
    return;
  }
  db.prepare(`
    INSERT INTO tax_rates (company_id, code, name, rate_percent, direction, account_code, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(company_id, code) DO UPDATE SET name = excluded.name, rate_percent = excluded.rate_percent
  `).run(cid, String(code).trim().toUpperCase(), String(name).trim(), Number(ratePercent || 0), String(direction || 'OUTPUT'), String(accountCode || '2-1200'));
  res.status(201).json({ ok: true });
});

app.post('/api/ops/production', requireAuth, requireAnyPermission(['manufacturing:view', 'inventory:adjust']), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, warehouseId, bomId, batches } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;
  const batchCount = Math.max(1, Number(batches) || 1);

  try {
    const out = withTransaction(() => {
      const bom = db.prepare('SELECT * FROM boms WHERE id = ? AND company_id = ?').get(Number(bomId), cid) as
        | { id: number; name: string; finished_product_id: number; output_qty: number; labor_cost: number; overhead_cost: number; materials_json: string }
        | undefined;
      if (!bom) throw new Error('Bill of Materials tidak ditemukan.');
      const materials = JSON.parse(bom.materials_json) as Array<{ productId: number; productName: string; qty: number }>;

      let materialCost = 0;
      for (const m of materials) {
        const reqQty = roundMoney(m.qty * batchCount);
        const prod = db.prepare('SELECT avg_cost FROM products WHERE id = ?').get(m.productId) as { avg_cost: number } | undefined;
        const stock = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(wid, m.productId) as { qty_on_hand: number } | undefined;
        if ((stock?.qty_on_hand ?? 0) < reqQty) {
          throw new Error(`Bahan baku "${m.productName}" tidak mencukupi (tersedia ${stock?.qty_on_hand ?? 0}, butuh ${reqQty}).`);
        }
        materialCost = roundMoney(materialCost + reqQty * (prod?.avg_cost ?? 0));
        db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?').run(reqQty, wid, m.productId);
      }

      const addedOverhead = roundMoney((bom.labor_cost + bom.overhead_cost) * batchCount);
      const totalProdCost = roundMoney(materialCost + addedOverhead);
      const producedQty = roundMoney(bom.output_qty * batchCount);
      const unitProdCost = roundMoney(totalProdCost / producedQty);

      // Update finished product moving average & stock
      const fgProd = db.prepare('SELECT avg_cost FROM products WHERE id = ?').get(bom.finished_product_id) as { avg_cost: number };
      const fgQtyRow = db.prepare('SELECT COALESCE(SUM(qty_on_hand), 0) AS qty FROM stocks WHERE product_id = ?').get(bom.finished_product_id) as { qty: number };
      const nextAvg = calculateMovingAverageCost(fgQtyRow.qty, fgProd.avg_cost, producedQty, unitProdCost);
      db.prepare('UPDATE products SET avg_cost = ? WHERE id = ?').run(nextAvg, bom.finished_product_id);
      db.prepare(`
        INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)
        ON CONFLICT(warehouse_id, product_id) DO UPDATE SET qty_on_hand = qty_on_hand + excluded.qty_on_hand
      `).run(wid, bom.finished_product_id, producedQty);

      const orderNo = nextDocNo('PRD', 'production_orders', 'order_no', cid);
      const lines: JournalLineInput[] = [
        { accountCode: '1-1300', debit: totalProdCost, credit: 0, memo: `Barang Jadi ${orderNo}` },
        { accountCode: '1-1300', debit: 0, credit: materialCost, memo: `Pemakaian Bahan Baku ${orderNo}` },
      ];
      if (addedOverhead > 0) {
        lines.push({ accountCode: '1-1000', debit: 0, credit: addedOverhead, memo: `Biaya Tenaga Kerja & Overhead ${orderNo}` });
      }
      // Note: two lines on 1-1300 is valid, or net finish + labor; validateJournalBalance handles it cleanly!
      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: nextJournalNo(cid),
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'MANUFACTURING',
        description: `Order Produksi ${orderNo} (${bom.name})`,
        lines,
        createdBy: req.authUser?.id,
      });

      db.prepare(`INSERT INTO production_orders (company_id, branch_id, warehouse_id, bom_id, order_no, qty_produced, total_cost, status, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?)`).run(
        cid,
        bid,
        wid,
        bom.id,
        orderNo,
        producedQty,
        totalProdCost,
        journalId,
      );
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'PRODUCTION_RUN', entityType: 'production_orders', summary: `Produced ${producedQty} units via ${orderNo}` });
      return { orderNo, producedQty, totalProdCost };
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Order produksi gagal.' });
  }
});

app.post('/api/ops/payroll', requireAuth, requireAnyPermission(['hrm:post', 'accounting:post']), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, periodLabel } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  try {
    const out = withTransaction(() => {
      const emps = db.prepare('SELECT * FROM employees WHERE company_id = ?').all(cid) as Array<{ base_salary: number; allowance: number }>;
      if (emps.length === 0) throw new Error('Belum ada data karyawan.');
      const totalGross = emps.reduce((s, e) => roundMoney(s + e.base_salary + e.allowance), 0);
      const totalPph21 = roundMoney(totalGross * 0.05);
      const totalNet = roundMoney(totalGross - totalPph21);

      const journalId = postJournalInternal({
        companyId: cid,
        branchId: bid,
        journalNo: nextJournalNo(cid),
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'PAYROLL',
        description: `Pembayaran Gaji Karyawan Periode ${periodLabel || 'Desember 2026'}`,
        lines: [
          { accountCode: '6-1000', debit: totalGross, credit: 0, memo: 'Beban Gaji & Tunjangan' },
          { accountCode: '2-1300', debit: 0, credit: totalPph21, memo: 'Potongan PPh 21' },
          { accountCode: '1-1100', debit: 0, credit: totalNet, memo: 'Transfer Gaji Bersih via Bank BCA' },
        ],
        createdBy: req.authUser?.id,
      });

      db.prepare(`INSERT INTO payroll_runs (company_id, branch_id, period_label, employee_count, total_gross, total_pph21, total_net, journal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        cid,
        bid,
        String(periodLabel || 'Desember 2026'),
        emps.length,
        totalGross,
        totalPph21,
        totalNet,
        journalId,
      );
      return { totalGross, totalPph21, totalNet };
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Payroll gagal diproses.' });
  }
});

// ======================= CUSTOMIZATION ENGINE (FORM, DB, WORKFLOW, PAGE BUILDER) =======================

app.get('/api/builders', requireAuth, requirePermission('builder:manage'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const forms = db.prepare('SELECT * FROM custom_forms WHERE company_id = ? ORDER BY id DESC').all(companyId) as Array<Record<string, unknown>>;
  const entryStmt = db.prepare('SELECT * FROM custom_form_entries WHERE form_id = ? ORDER BY id DESC LIMIT 20');
  const formsWithEntries = forms.map((f) => ({ ...f, entries: entryStmt.all(f.id as number) }));

  const customTables = db.prepare('SELECT * FROM custom_tables_metadata WHERE company_id = ? ORDER BY id DESC').all(companyId);
  const workflows = db.prepare('SELECT * FROM workflow_definitions WHERE company_id = ? ORDER BY id DESC').all(companyId);
  const approvals = db.prepare('SELECT * FROM approval_requests WHERE company_id = ? ORDER BY id DESC').all(companyId);
  const pageTemplate = db.prepare('SELECT * FROM page_templates WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId);

  res.json({ forms: formsWithEntries, customTables, workflows, approvals, pageTemplate });
});

app.post('/api/builders/forms', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const { companyId, title, description, fields } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!title || !Array.isArray(fields) || fields.length === 0) {
    res.status(400).json({ error: 'Judul formulir dan minimal 1 kolom wajib diisi.' });
    return;
  }
  const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Date.now().toString().slice(-4);
  const info = db
    .prepare('INSERT INTO custom_forms (company_id, slug, title, description, version, fields_json) VALUES (?, ?, ?, ?, 1, ?)')
    .run(cid, slug, String(title).trim(), String(description || ''), JSON.stringify(fields));
  recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CREATE_FORM', entityType: 'custom_forms', entityId: String(info.lastInsertRowid), summary: `Created custom form "${title}"` });
  res.status(201).json({ id: Number(info.lastInsertRowid), slug });
});

app.post('/api/builders/forms/:id/entries', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const formId = Number(req.params.id);
  const { companyId, data } = req.body || {};
  const cid = Number(companyId) || 1;
  const form = db.prepare('SELECT * FROM custom_forms WHERE id = ?').get(formId) as
    | { id: number; company_id: number; fields_json: string }
    | undefined;
  if (!form) {
    res.status(404).json({ error: 'Formulir tidak ditemukan.' });
    return;
  }
  if (!assertCompanyAccess(req, res, form.company_id)) return;
  const fields = JSON.parse(form.fields_json) as Array<{ key: string; label: string; required?: boolean }>;
  for (const f of fields) {
    if (f.required && (data?.[f.key] === undefined || data?.[f.key] === '')) {
      res.status(400).json({ error: `Kolom wajib "${f.label}" harus diisi.` });
      return;
    }
  }
  const entryNo = `FRM-${Date.now().toString().slice(-6)}`;
  const info = db
    .prepare('INSERT INTO custom_form_entries (form_id, company_id, entry_no, data_json, created_by) VALUES (?, ?, ?, ?, ?)')
    .run(formId, form.company_id, entryNo, JSON.stringify(data || {}), req.authUser?.email || 'user');
  res.status(201).json({ id: Number(info.lastInsertRowid), entryNo });
});

app.post('/api/builders/tables', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const { companyId, tableName, displayName, columns } = req.body || {};
  const cid = Number(companyId) || 1;
  const cleanName = 'ext_' + String(tableName || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!cleanName || cleanName === 'ext_' || !displayName || !Array.isArray(columns) || columns.length === 0) {
    res.status(400).json({ error: 'Nama tabel, label, dan kolom wajib diisi.' });
    return;
  }
  try {
    const info = db
      .prepare('INSERT INTO custom_tables_metadata (company_id, table_name, display_name, columns_json, rows_json) VALUES (?, ?, ?, ?, ?)')
      .run(cid, cleanName, String(displayName).trim(), JSON.stringify(columns), '[]');
    res.status(201).json({ id: Number(info.lastInsertRowid), tableName: cleanName });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat tabel metadata.' });
  }
});

app.post('/api/builders/tables/:id/rows', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const tableId = Number(req.params.id);
  const tbl = db.prepare('SELECT * FROM custom_tables_metadata WHERE id = ?').get(tableId) as
    | { id: number; company_id: number; rows_json: string }
    | undefined;
  if (!tbl) {
    res.status(404).json({ error: 'Tabel metadata tidak ditemukan.' });
    return;
  }
  if (!assertCompanyAccess(req, res, tbl.company_id)) return;
  const rows = JSON.parse(tbl.rows_json || '[]') as Array<Record<string, unknown>>;
  rows.unshift(req.body?.row || {});
  db.prepare('UPDATE custom_tables_metadata SET rows_json = ? WHERE id = ?').run(JSON.stringify(rows), tableId);
  res.status(201).json({ ok: true });
});

app.post('/api/builders/workflows', requireAuth, requirePermission('builder:manage'), (req, res) => {
  const { companyId, name, module, thresholdAmount, approverRoles } = req.body || {};
  const cid = Number(companyId) || 1;
  if (!name || !module) {
    res.status(400).json({ error: 'Nama workflow dan modul wajib diisi.' });
    return;
  }
  const info = db
    .prepare('INSERT INTO workflow_definitions (company_id, name, module, threshold_amount, approver_roles_json) VALUES (?, ?, ?, ?, ?)')
    .run(cid, String(name), String(module), Number(thresholdAmount || 0), JSON.stringify(approverRoles || ['FINANCE']));
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.post('/api/builders/approvals/:id/decide', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const approvalId = Number(req.params.id);
  const existing = db.prepare('SELECT id, company_id FROM approval_requests WHERE id = ?').get(approvalId) as
    | { id: number; company_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Permintaan persetujuan tidak ditemukan.' });
    return;
  }
  if (!assertCompanyAccess(req, res, existing.company_id)) return;
  const decision = req.body?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED';
  const note = String(req.body?.note || '');
  db.prepare('UPDATE approval_requests SET status = ?, decision_note = ? WHERE id = ?').run(decision, note || `Diputuskan oleh ${req.authUser?.name}`, approvalId);
  recordAudit({ companyId: existing.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: `APPROVAL_${decision}`, entityType: 'approval_requests', entityId: approvalId, summary: `Approval #${approvalId} -> ${decision}` });
  res.json({ ok: true });
});

app.put('/api/builders/branding', requireAuth, requirePermission('builder:manage'), (req: AuthenticatedRequest, res) => {
  const { companyId, brandName, accentColor, sidebarStyle, portalSections } = req.body || {};
  const cid = Number(companyId) || 1;
  const existing = db.prepare('SELECT id FROM page_templates WHERE company_id = ? LIMIT 1').get(cid) as { id: number } | undefined;
  if (existing) {
    db.prepare(`UPDATE page_templates SET brand_name = ?, accent_color = ?, sidebar_style = ?, portal_sections_json = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(String(brandName || 'AKUNTABLE ERP & POS'), String(accentColor || '#0F766E'), String(sidebarStyle || 'COMPACT'), JSON.stringify(portalSections || []), existing.id);
  } else {
    db.prepare(`INSERT INTO page_templates (company_id, brand_name, accent_color, sidebar_style, portal_sections_json) VALUES (?, ?, ?, ?, ?)`)
      .run(cid, String(brandName || 'AKUNTABLE ERP & POS'), String(accentColor || '#0F766E'), String(sidebarStyle || 'COMPACT'), JSON.stringify(portalSections || []));
  }
  res.json({ ok: true });
});

// ======================= ARCHITECTURE, HYBRID SYNC & ADMIN =======================

app.get('/api/architecture', requireAuth, requireAnyPermission(['sync:view', 'sync:manage']), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const syncLogs = db.prepare('SELECT * FROM sync_logs WHERE company_id = ? ORDER BY id DESC LIMIT 30').all(companyId);
  res.json({
    layers: ERP_ARCHITECTURE_LAYERS,
    erdDomains: ERD_DOMAINS,
    googleSheets: GOOGLE_SHEETS_STRUCTURE,
    mysqlDdl: MYSQL_8_MIGRATION_SQL,
    appsScriptCode: GOOGLE_APPS_SCRIPT_CODE,
    syncLogs,
  });
});

app.post('/api/sync/trigger', requireAuth, requirePermission('sync:manage'), (req: AuthenticatedRequest, res) => {
  const { companyId, domain, direction } = req.body || {};
  const cid = Number(companyId) || 1;
  const dom = String(domain || 'PRODUCTS_CATALOG').toUpperCase();
  const dir = String(direction || 'BIDIRECTIONAL').toUpperCase();

  let count = 0;
  if (dom === 'COA_MASTER') {
    count = (db.prepare('SELECT COUNT(*) AS cnt FROM accounts WHERE company_id = ?').get(cid) as { cnt: number }).cnt;
  } else if (dom === 'PRODUCTS_CATALOG') {
    count = (db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE company_id = ?').get(cid) as { cnt: number }).cnt;
  } else {
    count = (db.prepare('SELECT COUNT(*) AS cnt FROM journals WHERE company_id = ?').get(cid) as { cnt: number }).cnt;
  }

  const prev = db.prepare('SELECT MAX(version) AS v FROM sync_logs WHERE company_id = ? AND domain = ?').get(cid, dom) as { v: number | null };
  const nextVersion = (prev?.v || 0) + 1;
  const syncId = `SYNC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const hash = crypto.createHash('sha256').update(`${cid}:${dom}:${nextVersion}:${Date.now()}`).digest('hex');

  db.prepare(`
    INSERT INTO sync_logs (company_id, sync_id, domain, direction, version, status, records_count, conflict_policy, payload_hash, note)
    VALUES (?, ?, ?, ?, ?, 'SUCCESS', ?, 'MYSQL_MASTER_WINS', ?, ?)
  `).run(cid, syncId, dom, dir, nextVersion, count, hash, `Sinkronisasi ${dom} (${dir}) berhasil terverifikasi`);

  recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'HYBRID_SYNC', entityType: 'sync_logs', entityId: syncId, summary: `Synced ${dom} v${nextVersion} (${count} records)` });
  res.status(201).json({ syncId, version: nextVersion, recordsCount: count });
});

// ======================= FOOD & BEVERAGE (RESTORAN & CAFE) =======================

app.get('/api/fnb/overview', requireAuth, requirePermission('pos:use'), (req, res) => {
  const companyId = Number(req.query.companyId) || 1;
  const branchId = Number(req.query.branchId) || 1;
  const warehouseId = Number(req.query.warehouseId) || 1;

  // Ensure branch belongs to company; fallback to company's first branch
  const branchRow =
    (db.prepare('SELECT id FROM branches WHERE id = ? AND company_id = ?').get(branchId, companyId) as { id: number } | undefined) ||
    (db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId) as { id: number } | undefined);
  const effectiveBranchId = branchRow?.id || branchId;

  const tblCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM fnb_tables WHERE company_id = ? AND branch_id = ?').get(companyId, effectiveBranchId) as { cnt: number }
  ).cnt;
  if (tblCount === 0 && branchRow) {
    seedFnbTablesForBranch(companyId, effectiveBranchId);
  }

  const tables = db
    .prepare('SELECT * FROM fnb_tables WHERE company_id = ? AND branch_id = ? ORDER BY table_code')
    .all(companyId, effectiveBranchId);

  const ordersRaw = db
    .prepare(`
      SELECT o.*, t.table_code, t.zone, j.journal_no
      FROM fnb_orders o
      LEFT JOIN fnb_tables t ON t.id = o.table_id
      LEFT JOIN journals j ON j.id = o.journal_id
      WHERE o.company_id = ? AND o.branch_id = ?
      ORDER BY CASE WHEN o.payment_status = 'UNPAID' THEN 0 ELSE 1 END, o.id DESC
      LIMIT 40
    `)
    .all(companyId, effectiveBranchId) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare('SELECT * FROM fnb_order_items WHERE fnb_order_id = ? ORDER BY id');
  const orders = ordersRaw.map((o) => ({
    ...o,
    items: itemStmt.all(o.id as number),
  }));

  const menuRaw = db
    .prepare(`
      SELECT p.*, COALESCE(s.qty_on_hand, 0) AS qty_on_hand
      FROM products p
      LEFT JOIN stocks s ON s.product_id = p.id AND s.warehouse_id = ?
      WHERE p.company_id = ?
      ORDER BY p.category, p.name
    `)
    .all(warehouseId, companyId) as Array<{
      id: number;
      sku: string;
      name: string;
      category: string;
      unit: string;
      avg_cost: number;
      sell_price: number;
      is_service: number;
      qty_on_hand: number;
    }>;

  const inventoryItems = menuRaw.map((p) => {
    const defaults = inferRecipeUnitDefaults(p.name, p.unit);
    return {
      ...p,
      suggestedUsageUnit: defaults.usageUnit,
      suggestedConversionRate: defaults.conversionRate,
    };
  });

  const recipesRaw = db
    .prepare(`
      SELECT r.*, p.name AS product_name, p.sku AS product_sku, p.sell_price AS current_sell_price, p.unit AS product_unit
      FROM fnb_recipes r
      JOIN products p ON p.id = r.product_id
      WHERE r.company_id = ?
      ORDER BY p.name
    `)
    .all(companyId) as Array<{
      id: number;
      company_id: number;
      product_id: number;
      product_name: string;
      product_sku: string;
      current_sell_price: number;
      product_unit: string;
      yield_qty: number;
      labor_cost: number;
      overhead_cost: number;
      target_food_cost_pct: number;
      total_hpp: number;
      hpp_per_unit: number;
      notes: string;
      updated_at: string;
    }>;

  const recItemsStmt = db.prepare(`
    SELECT ri.*, p.avg_cost AS live_avg_cost, p.unit AS live_stock_unit, COALESCE(s.qty_on_hand, 0) AS live_stock_qty
    FROM fnb_recipe_items ri
    LEFT JOIN products p ON p.id = ri.product_id
    LEFT JOIN stocks s ON s.product_id = ri.product_id AND s.warehouse_id = ?
    WHERE ri.recipe_id = ?
    ORDER BY ri.id
  `);

  const recipes = recipesRaw.map((r) => {
    const rawItems = recItemsStmt.all(warehouseId, r.id) as Array<{
      id: number;
      recipe_id: number;
      ingredient_role: IngredientRole;
      source_type: IngredientSourceType;
      product_id: number | null;
      item_name: string;
      stock_unit: string;
      usage_qty: number;
      usage_unit: string;
      conversion_rate: number;
      unit_stock_cost: number;
      line_cost: number;
      live_avg_cost: number | null;
      live_stock_unit: string | null;
      live_stock_qty: number;
    }>;

    const computed = computeFnbRecipeCost({
      yieldQty: r.yield_qty,
      laborCost: r.labor_cost,
      overheadCost: r.overhead_cost,
      targetFoodCostPct: r.target_food_cost_pct,
      currentSellPrice: r.current_sell_price,
      lines: rawItems.map((it) => ({
        ingredientRole: it.ingredient_role,
        sourceType: it.source_type,
        productId: it.product_id,
        itemName: it.item_name,
        stockUnit: it.live_stock_unit || it.stock_unit,
        usageQty: it.usage_qty,
        usageUnit: it.usage_unit,
        conversionRate: it.conversion_rate,
        unitStockCost: it.source_type === 'INVENTORY' && it.live_avg_cost !== null ? it.live_avg_cost : it.unit_stock_cost,
        stockAvailable: it.source_type === 'INVENTORY' ? it.live_stock_qty : undefined,
      })),
    });

    return {
      ...r,
      live_hpp_per_unit: computed.hppPerUnit,
      max_servings_from_stock: computed.maxServingsFromStock,
      main_cost: computed.mainCost,
      supporting_cost: computed.supportingCost,
      packaging_cost: computed.packagingCost,
      items: rawItems.map((it, idx) => ({
        ...it,
        live_line_cost: computed.lines[idx]?.lineCost ?? it.line_cost,
        servings_possible: computed.lines[idx]?.servingsPossible ?? null,
      })),
    };
  });

  const recipeByProduct = new Map(recipes.map((r) => [r.product_id, r]));
  const menu = menuRaw.map((m) => {
    const rec = recipeByProduct.get(m.id);
    return {
      ...m,
      has_recipe: Boolean(rec),
      recipe_hpp: rec ? rec.live_hpp_per_unit : null,
      max_servings_from_stock: rec ? rec.max_servings_from_stock : m.is_service ? null : Math.floor(m.qty_on_hand),
    };
  });

  res.json({ tables, orders, menu, inventoryItems, recipes, branchId: effectiveBranchId });
});

app.post('/api/fnb/tables', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const { companyId, branchId, tableCode, zone, capacity } = req.body || {};
  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const code = String(tableCode || '').trim().toUpperCase();
  if (!code) {
    res.status(400).json({ error: 'Kode meja wajib diisi (misal T-05).' });
    return;
  }
  try {
    const info = db
      .prepare(`INSERT INTO fnb_tables (company_id, branch_id, table_code, zone, capacity, status) VALUES (?, ?, ?, ?, ?, 'AVAILABLE')`)
      .run(cid, bid, code, String(zone || 'INDOOR').toUpperCase(), Math.max(1, Number(capacity) || 4));
    recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CREATE_FNB_TABLE', entityType: 'fnb_tables', entityId: String(info.lastInsertRowid), summary: `Added F&B table ${code}` });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Kode meja sudah terdaftar pada cabang ini.' });
  }
});

app.post('/api/fnb/menu', requireAuth, requireAnyPermission(['inventory:adjust', 'org:manage']), (req: AuthenticatedRequest, res) => {
  const { companyId, sku, name, category, unit, avgCost, sellPrice, isService } = req.body || {};
  const cid = Number(companyId) || 1;
  const cleanName = String(name || '').trim();
  const cleanSku = String(sku || `FNB-${Date.now().toString().slice(-4)}`).trim().toUpperCase();
  const cost = roundMoney(Number(avgCost) || 0);
  const price = roundMoney(Number(sellPrice) || 0);
  if (!cleanName || price <= 0) {
    res.status(400).json({ error: 'Nama menu dan harga jual > 0 wajib diisi.' });
    return;
  }
  try {
    const pid = withTransaction(() => {
      const info = db
        .prepare(`INSERT INTO products (company_id, sku, barcode, name, category, unit, avg_cost, sell_price, min_stock, is_service) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
        .run(cid, cleanSku, cleanSku, cleanName, String(category || 'Food & Beverage'), String(unit || 'PORSI'), cost, price, isService === false ? 0 : 1);
      const id = Number(info.lastInsertRowid);
      const warehouses = db.prepare('SELECT id FROM warehouses WHERE company_id = ?').all(cid) as Array<{ id: number }>;
      for (const w of warehouses) {
        db.prepare('INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)').run(w.id, id, isService === false ? 20 : 0);
      }
      recordAudit({ companyId: cid, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'CREATE_FNB_MENU', entityType: 'products', entityId: id, summary: `Created F&B menu ${cleanSku} - ${cleanName}` });
      return id;
    });
    res.status(201).json({ id: pid });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menambah menu F&B.' });
  }
});

app.post('/api/fnb/orders', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const {
    companyId,
    branchId,
    warehouseId,
    orderType,
    tableId,
    customerName,
    guestCount,
    serviceChargePct,
    taxRate,
    notes,
    items,
  } = req.body || {};

  const cid = Number(companyId) || 1;
  const bid = Number(branchId) || 1;
  const wid = Number(warehouseId) || 1;
  const cleanOrderType = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'].includes(String(orderType || '').toUpperCase())
    ? String(orderType).toUpperCase()
    : 'DINE_IN';

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Pilih minimal 1 menu pesanan.' });
    return;
  }

  try {
    const created = withTransaction(() => {
      let subtotal = 0;
      const resolvedItems: Array<{ productId: number; name: string; qty: number; unitPrice: number; costPrice: number; lineTotal: number; kitchenNote: string }> = [];

      for (const it of items) {
        const pid = Number(it.productId);
        const qty = Number(it.qty);
        if (qty <= 0) throw new Error('Kuantitas pesanan harus lebih dari 0.');
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND company_id = ?').get(pid, cid) as
          | { id: number; name: string; avg_cost: number; sell_price: number }
          | undefined;
        if (!prod) throw new Error(`Menu #${pid} tidak ditemukan.`);
        const unitPrice = Number(it.unitPrice ?? prod.sell_price);
        const lineTotal = roundMoney(qty * unitPrice);
        subtotal = roundMoney(subtotal + lineTotal);
        resolvedItems.push({
          productId: prod.id,
          name: prod.name,
          qty,
          unitPrice,
          costPrice: prod.avg_cost,
          lineTotal,
          kitchenNote: String(it.kitchenNote || '').trim(),
        });
      }

      const svcPct = Number(serviceChargePct ?? (cleanOrderType === 'DINE_IN' ? 5 : 0));
      const serviceCharge = roundMoney(subtotal * (svcPct / 100));
      const pb1Rate = Number(taxRate ?? 10);
      const taxAmount = roundMoney((subtotal + serviceCharge) * (pb1Rate / 100));
      const grandTotal = roundMoney(subtotal + serviceCharge + taxAmount);

      const orderNo = nextDocNo('FNB', 'fnb_orders', 'order_no', cid);
      const tblId = cleanOrderType === 'DINE_IN' && tableId ? Number(tableId) : null;

      const info = db
        .prepare(`
          INSERT INTO fnb_orders (company_id, branch_id, warehouse_id, table_id, order_no, order_type, customer_name, guest_count, kitchen_status, payment_status, subtotal, service_charge_pct, service_charge, tax_rate, tax_amount, grand_total, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', 'UNPAID', ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          cid,
          bid,
          wid,
          tblId,
          orderNo,
          cleanOrderType,
          String(customerName || (tblId ? 'Tamu Dine-In' : 'Pelanggan Takeaway')).trim(),
          Math.max(1, Number(guestCount) || 1),
          subtotal,
          svcPct,
          serviceCharge,
          pb1Rate,
          taxAmount,
          grandTotal,
          String(notes || '').trim(),
        );
      const orderId = Number(info.lastInsertRowid);

      const insItem = db.prepare(`
        INSERT INTO fnb_order_items (fnb_order_id, product_id, product_name, qty, unit_price, cost_price, line_total, kitchen_note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of resolvedItems) {
        insItem.run(orderId, r.productId, r.name, r.qty, r.unitPrice, r.costPrice, r.lineTotal, r.kitchenNote);
      }

      if (tblId) {
        db.prepare(`UPDATE fnb_tables SET status = 'OCCUPIED' WHERE id = ?`).run(tblId);
      }

      recordAudit({
        companyId: cid,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'CREATE_FNB_ORDER',
        entityType: 'fnb_orders',
        entityId: orderId,
        summary: `Created F&B order ${orderNo} (${cleanOrderType}) Rp ${grandTotal}`,
      });
      return { id: orderId, orderNo, grandTotal };
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat pesanan F&B.' });
  }
});

app.patch('/api/fnb/orders/:id/kitchen', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const orderId = Number(req.params.id);
  const nextStatus = String(req.body?.kitchenStatus || '').toUpperCase();
  if (!['QUEUED', 'PREPARING', 'READY', 'SERVED'].includes(nextStatus)) {
    res.status(400).json({ error: 'Status dapur tidak valid.' });
    return;
  }
  const order = db.prepare('SELECT id, company_id, order_no FROM fnb_orders WHERE id = ?').get(orderId) as
    | { id: number; company_id: number; order_no: string }
    | undefined;
  if (!order) {
    res.status(404).json({ error: 'Pesanan F&B tidak ditemukan.' });
    return;
  }
  if (!assertCompanyAccess(req, res, order.company_id)) return;
  db.prepare('UPDATE fnb_orders SET kitchen_status = ? WHERE id = ?').run(nextStatus, orderId);
  recordAudit({ companyId: order.company_id, userId: req.authUser?.id, userEmail: req.authUser?.email, action: 'UPDATE_FNB_KDS', entityType: 'fnb_orders', entityId: orderId, summary: `KDS ${order.order_no} -> ${nextStatus}` });
  res.json({ ok: true });
});

app.post('/api/fnb/orders/:id/settle', requireAuth, requirePermission('pos:use'), (req: AuthenticatedRequest, res) => {
  const orderId = Number(req.params.id);
  const method = String(req.body?.paymentMethod || 'CASH').toUpperCase();

  try {
    const out = withTransaction(() => {
      const order = db.prepare('SELECT * FROM fnb_orders WHERE id = ?').get(orderId) as
        | {
            id: number;
            company_id: number;
            branch_id: number;
            warehouse_id: number;
            table_id: number | null;
            order_no: string;
            payment_status: string;
            subtotal: number;
            service_charge: number;
            tax_amount: number;
            grand_total: number;
          }
        | undefined;
      if (!order) throw new Error('Pesanan F&B tidak ditemukan.');
      if (!canAccessCompany(req.authUser!.allowedCompanyIds, order.company_id)) {
        throw new HttpError(403, 'Akses ditolak. Anda hanya dapat menyelesaikan pesanan perusahaan yang Anda miliki.');
      }
      if (order.payment_status === 'PAID') throw new Error('Pesanan ini sudah dilunasi.');

      const items = db.prepare('SELECT * FROM fnb_order_items WHERE fnb_order_id = ?').all(orderId) as Array<{
        product_id: number;
        product_name: string;
        qty: number;
        cost_price: number;
      }>;

      let stockedCogs = 0;

      // 1. Deduct recipe-linked inventory ingredients first (MAIN, SUPPORTING, PACKAGING)
      const recipeDeductionInputs: Array<{
        orderQty: number;
        yieldQty: number;
        ingredients: Array<{ productId: number; usageQty: number; conversionRate: number }>;
      }> = [];
      const recipeMenuIds = new Set<number>();

      for (const it of items) {
        const recipe = db
          .prepare('SELECT id, yield_qty, labor_cost, overhead_cost FROM fnb_recipes WHERE company_id = ? AND product_id = ?')
          .get(order.company_id, it.product_id) as
          | { id: number; yield_qty: number; labor_cost: number; overhead_cost: number }
          | undefined;
        if (recipe) {
          const recItems = db
            .prepare(`SELECT product_id, usage_qty, conversion_rate FROM fnb_recipe_items WHERE recipe_id = ? AND source_type = 'INVENTORY' AND product_id IS NOT NULL`)
            .all(recipe.id) as Array<{ product_id: number; usage_qty: number; conversion_rate: number }>;
          if (recItems.length > 0) {
            recipeMenuIds.add(it.product_id);
            recipeDeductionInputs.push({
              orderQty: it.qty,
              yieldQty: recipe.yield_qty,
              ingredients: recItems.map((ri) => ({
                productId: ri.product_id,
                usageQty: ri.usage_qty,
                conversionRate: ri.conversion_rate,
              })),
            });
          }
        }
      }

      const aggregatedDeductions = computeIngredientDeductions(recipeDeductionInputs);
      for (const ded of aggregatedDeductions) {
        const ingProd = db.prepare('SELECT avg_cost FROM products WHERE id = ?').get(ded.productId) as
          | { avg_cost: number }
          | undefined;
        if (!ingProd) continue;
        const stk = db
          .prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?')
          .get(order.warehouse_id, ded.productId) as { qty_on_hand: number } | undefined;
        const avail = Math.max(0, stk?.qty_on_hand ?? 0);
        const deductNow = roundQty4(Math.min(avail, ded.deductQty));
        if (deductNow > 0) {
          db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?').run(
            deductNow,
            order.warehouse_id,
            ded.productId,
          );
          const after = roundQty4(
            (db
              .prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?')
              .get(order.warehouse_id, ded.productId) as { qty_on_hand: number })?.qty_on_hand ?? 0,
          );
          db.prepare(
            `INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'FNB_RECIPE_OUT', ?, ?, ?, ?)`,
          ).run(
            order.company_id,
            order.warehouse_id,
            ded.productId,
            order.order_no,
            -deductNow,
            ingProd.avg_cost,
            after,
          );
          stockedCogs = roundMoney(stockedCogs + deductNow * ingProd.avg_cost);
        }
      }

      // 2. For menu items without recipe that track finished-good stock directly
      for (const it of items) {
        if (recipeMenuIds.has(it.product_id)) continue;
        const prod = db.prepare('SELECT is_service, avg_cost FROM products WHERE id = ?').get(it.product_id) as
          | { is_service: number; avg_cost: number }
          | undefined;
        if (prod && !prod.is_service) {
          const stk = db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(order.warehouse_id, it.product_id) as
            | { qty_on_hand: number }
            | undefined;
          if ((stk?.qty_on_hand ?? 0) >= it.qty) {
            db.prepare('UPDATE stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?').run(it.qty, order.warehouse_id, it.product_id);
            const after = (db.prepare('SELECT qty_on_hand FROM stocks WHERE warehouse_id = ? AND product_id = ?').get(order.warehouse_id, it.product_id) as { qty_on_hand: number })?.qty_on_hand ?? 0;
            db.prepare(`INSERT INTO stock_movements (company_id, warehouse_id, product_id, movement_type, ref_no, qty_delta, unit_cost, balance_after) VALUES (?, ?, ?, 'FNB_OUT', ?, ?, ?, ?)`).run(
              order.company_id,
              order.warehouse_id,
              it.product_id,
              order.order_no,
              -it.qty,
              prod.avg_cost,
              after,
            );
            stockedCogs = roundMoney(stockedCogs + it.qty * prod.avg_cost);
          }
        }
      }

      const settlementCode = method === 'CASH' ? '1-1000' : method === 'QRIS' ? '1-1110' : '1-1100';
      const netRevenue = roundMoney(order.subtotal + order.service_charge);
      const journalNo = nextJournalNo(order.company_id);
      const journalLines = buildSalesJournalLines({
        settlementAccountCode: settlementCode,
        netSales: netRevenue,
        taxAmount: order.tax_amount,
        grandTotal: order.grand_total,
        totalCogs: stockedCogs,
        reference: order.order_no,
      });

      const journalId = postJournalInternal({
        companyId: order.company_id,
        branchId: order.branch_id,
        journalNo,
        journalDate: new Date().toISOString().slice(0, 10),
        sourceType: 'FNB_POS',
        sourceId: order.id,
        description: `Pembayaran Restoran/F&B ${order.order_no} (${method})`,
        lines: journalLines,
        createdBy: req.authUser?.id,
      });

      db.prepare(`
        UPDATE fnb_orders
        SET payment_status = 'PAID', payment_method = ?, kitchen_status = 'SERVED', journal_id = ?
        WHERE id = ?
      `).run(method, journalId, orderId);

      if (order.table_id) {
        const otherActive = db
          .prepare(`SELECT id FROM fnb_orders WHERE table_id = ? AND payment_status = 'UNPAID' AND id != ? LIMIT 1`)
          .get(order.table_id, orderId) as { id: number } | undefined;
        if (!otherActive) {
          db.prepare(`UPDATE fnb_tables SET status = 'AVAILABLE' WHERE id = ?`).run(order.table_id);
        }
      }

      recordAudit({
        companyId: order.company_id,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'SETTLE_FNB_ORDER',
        entityType: 'fnb_orders',
        entityId: orderId,
        summary: `Settled ${order.order_no} (${method}) Rp ${order.grand_total} -> ${journalNo}`,
      });
      return { orderNo: order.order_no, journalNo };
    });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({ error: err instanceof Error ? err.message : 'Gagal menyelesaikan pembayaran F&B.' });
  }
});

app.post('/api/fnb/recipes', requireAuth, requireAnyPermission(['inventory:adjust', 'org:manage']), (req: AuthenticatedRequest, res) => {
  const {
    companyId,
    productId,
    yieldQty,
    laborCost,
    overheadCost,
    targetFoodCostPct,
    notes,
    items,
    updateSellPrice,
    newSellPrice,
  } = req.body || {};

  const cid = Number(companyId) || 1;
  const pid = Number(productId);
  if (!pid || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Pilih menu F&B dan tambahkan minimal 1 bahan / komponen HPP.' });
    return;
  }

  try {
    const saved = withTransaction(() => {
      const menuProd = db
        .prepare('SELECT id, name, sell_price FROM products WHERE id = ? AND company_id = ?')
        .get(pid, cid) as { id: number; name: string; sell_price: number } | undefined;
      if (!menuProd) throw new Error('Menu F&B tidak ditemukan pada perusahaan aktif.');

      const normalizedLines: Array<{
        ingredientRole: IngredientRole;
        sourceType: IngredientSourceType;
        productId: number | null;
        itemName: string;
        stockUnit: string;
        usageQty: number;
        usageUnit: string;
        conversionRate: number;
        unitStockCost: number;
      }> = [];

      for (const raw of items) {
        const role: IngredientRole = ['MAIN', 'SUPPORTING', 'PACKAGING'].includes(String(raw.ingredientRole))
          ? raw.ingredientRole
          : 'MAIN';
        const src: IngredientSourceType = raw.sourceType === 'MANUAL' ? 'MANUAL' : 'INVENTORY';
        const usageQty = Number(raw.usageQty) || 0;
        const convRate = Math.max(0.0001, Number(raw.conversionRate) || 1);
        if (usageQty <= 0) throw new Error('Takaran bahan harus lebih dari 0.');

        if (src === 'INVENTORY') {
          const ingPid = Number(raw.productId);
          if (!ingPid) throw new Error('Pilih item persediaan untuk baris bahan terkait stok.');
          const ingProd = db
            .prepare('SELECT id, name, unit, avg_cost FROM products WHERE id = ? AND company_id = ?')
            .get(ingPid, cid) as { id: number; name: string; unit: string; avg_cost: number } | undefined;
          if (!ingProd) throw new Error(`Item persediaan #${ingPid} tidak ditemukan.`);

          normalizedLines.push({
            ingredientRole: role,
            sourceType: 'INVENTORY',
            productId: ingProd.id,
            itemName: ingProd.name,
            stockUnit: ingProd.unit,
            usageQty,
            usageUnit: String(raw.usageUnit || ingProd.unit).trim(),
            conversionRate: convRate,
            unitStockCost: ingProd.avg_cost,
          });
        } else {
          const itemName = String(raw.itemName || '').trim();
          if (!itemName) throw new Error('Nama komponen biaya non-stok wajib diisi.');
          normalizedLines.push({
            ingredientRole: role,
            sourceType: 'MANUAL',
            productId: null,
            itemName,
            stockUnit: String(raw.usageUnit || 'UNIT').trim(),
            usageQty,
            usageUnit: String(raw.usageUnit || 'UNIT').trim(),
            conversionRate: 1,
            unitStockCost: Math.max(0, Number(raw.unitStockCost) || 0),
          });
        }
      }

      const sellPriceToUse =
        updateSellPrice && Number(newSellPrice) > 0 ? roundMoney(Number(newSellPrice)) : menuProd.sell_price;

      const summary = computeFnbRecipeCost({
        yieldQty: Math.max(0.01, Number(yieldQty) || 1),
        laborCost: Number(laborCost) || 0,
        overheadCost: Number(overheadCost) || 0,
        targetFoodCostPct: Number(targetFoodCostPct) || 30,
        currentSellPrice: sellPriceToUse,
        lines: normalizedLines,
      });

      const existing = db
        .prepare('SELECT id FROM fnb_recipes WHERE company_id = ? AND product_id = ?')
        .get(cid, pid) as { id: number } | undefined;

      let recipeId: number;
      if (existing) {
        recipeId = existing.id;
        db.prepare(`
          UPDATE fnb_recipes
          SET yield_qty = ?, labor_cost = ?, overhead_cost = ?, target_food_cost_pct = ?, total_hpp = ?, hpp_per_unit = ?, notes = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(
          summary.yieldQty,
          summary.laborCost,
          summary.overheadCost,
          summary.targetFoodCostPct,
          summary.totalBatchCost,
          summary.hppPerUnit,
          String(notes || '').trim(),
          recipeId,
        );
        db.prepare('DELETE FROM fnb_recipe_items WHERE recipe_id = ?').run(recipeId);
      } else {
        const info = db
          .prepare(`
            INSERT INTO fnb_recipes (company_id, product_id, yield_qty, labor_cost, overhead_cost, target_food_cost_pct, total_hpp, hpp_per_unit, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            cid,
            pid,
            summary.yieldQty,
            summary.laborCost,
            summary.overheadCost,
            summary.targetFoodCostPct,
            summary.totalBatchCost,
            summary.hppPerUnit,
            String(notes || '').trim(),
          );
        recipeId = Number(info.lastInsertRowid);
      }

      const insItem = db.prepare(`
        INSERT INTO fnb_recipe_items (recipe_id, ingredient_role, source_type, product_id, item_name, stock_unit, usage_qty, usage_unit, conversion_rate, unit_stock_cost, line_cost)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const line of summary.lines) {
        insItem.run(
          recipeId,
          line.ingredientRole,
          line.sourceType,
          line.productId ?? null,
          line.itemName,
          line.stockUnit,
          line.usageQty,
          line.usageUnit,
          line.conversionRate,
          line.unitStockCost,
          line.lineCost,
        );
      }

      // Sync calculated HPP directly to menu product's avg_cost (and optional sell_price)
      if (updateSellPrice && Number(newSellPrice) > 0) {
        db.prepare('UPDATE products SET avg_cost = ?, sell_price = ? WHERE id = ?').run(
          summary.hppPerUnit,
          sellPriceToUse,
          pid,
        );
      } else {
        db.prepare('UPDATE products SET avg_cost = ? WHERE id = ?').run(summary.hppPerUnit, pid);
      }

      recordAudit({
        companyId: cid,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'SAVE_FNB_RECIPE_HPP',
        entityType: 'fnb_recipes',
        entityId: recipeId,
        summary: `Saved recipe for ${menuProd.name}: HPP/porsi Rp ${summary.hppPerUnit} (${summary.lines.length} komponen)`,
      });

      return {
        recipeId,
        productId: pid,
        menuName: menuProd.name,
        hppPerUnit: summary.hppPerUnit,
        totalBatchCost: summary.totalBatchCost,
        suggestedSellPrice: summary.suggestedSellPrice,
      };
    });

    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan komposisi resep & HPP.' });
  }
});

app.delete('/api/fnb/recipes/:id', requireAuth, requireAnyPermission(['inventory:adjust', 'org:manage']), (req: AuthenticatedRequest, res) => {
  const recipeId = Number(req.params.id);
  const rec = db.prepare('SELECT id, company_id, product_id FROM fnb_recipes WHERE id = ?').get(recipeId) as
    | { id: number; company_id: number; product_id: number }
    | undefined;
  if (!rec) {
    res.status(404).json({ error: 'Resep tidak ditemukan.' });
    return;
  }
  if (!assertCompanyAccess(req, res, rec.company_id)) return;
  db.prepare('DELETE FROM fnb_recipes WHERE id = ?').run(recipeId);
  recordAudit({
    companyId: rec.company_id,
    userId: req.authUser?.id,
    userEmail: req.authUser?.email,
    action: 'DELETE_FNB_RECIPE',
    entityType: 'fnb_recipes',
    entityId: recipeId,
    summary: `Deleted recipe #${recipeId} for product #${rec.product_id}`,
  });
  res.json({ ok: true });
});

// ======================= ORGANIZATION: COMPANIES, BRANCHES & WAREHOUSES =======================

app.get('/api/org/overview', requireAuth, requirePermission('org:manage'), (req: AuthenticatedRequest, res) => {
  const allowed = req.authUser!.allowedCompanyIds;
  const companiesRawAll = db
    .prepare(`
      SELECT c.*,
             ou.name AS owner_name,
             ou.email AS owner_email,
             (SELECT COUNT(*) FROM branches b WHERE b.company_id = c.id) AS branch_count,
             (SELECT COUNT(*) FROM warehouses w WHERE w.company_id = c.id) AS warehouse_count,
             (SELECT COUNT(*) FROM products p WHERE p.company_id = c.id) AS product_count,
             (SELECT COUNT(*) FROM accounts a WHERE a.company_id = c.id) AS account_count,
             (SELECT COUNT(*) FROM journals j WHERE j.company_id = c.id) AS journals_count,
             (SELECT COUNT(*) FROM sales_invoices si WHERE si.company_id = c.id) AS sales_count,
             (SELECT COUNT(*) FROM purchase_invoices pi WHERE pi.company_id = c.id) AS purchases_count,
             (SELECT COUNT(*) FROM pos_transactions pt WHERE pt.company_id = c.id) AS pos_count,
             (SELECT COUNT(*) FROM cash_bank_transactions cb WHERE cb.company_id = c.id) AS cash_bank_count,
             (SELECT COUNT(*) FROM fixed_assets fa WHERE fa.company_id = c.id) AS assets_count
      FROM companies c
      LEFT JOIN users ou ON ou.id = c.owner_user_id
      ORDER BY c.id
    `)
    .all() as Array<Record<string, unknown>>;

  const companiesRaw =
    allowed === 'ALL' ? companiesRawAll : companiesRawAll.filter((c) => allowed.includes(Number(c.id)));
  const totalCompaniesInScope = companiesRaw.length;
  const totalCompaniesSystem = companiesRawAll.length;
  const allowedSet = new Set(companiesRaw.map((c) => Number(c.id)));

  const companies = companiesRaw.map((c) => {
    const evalRes = evaluateCompanyDeletable({
      totalCompanies: Math.min(totalCompaniesInScope, totalCompaniesSystem),
      usage: {
        journalsCount: Number(c.journals_count || 0),
        salesCount: Number(c.sales_count || 0),
        purchasesCount: Number(c.purchases_count || 0),
        posCount: Number(c.pos_count || 0),
        cashBankCount: Number(c.cash_bank_count || 0),
        assetsCount: Number(c.assets_count || 0),
        productsCount: Number(c.product_count || 0),
      },
    });
    return {
      ...c,
      usage_count: evalRes.usageTotal,
      can_delete: evalRes.deletable,
      can_force_delete: totalCompaniesInScope > 1,
      delete_block_reason: evalRes.reason || '',
    };
  });

  const branchesAll = db
    .prepare(`
      SELECT b.*,
             c.code AS company_code,
             c.name AS company_name,
             (SELECT COUNT(*) FROM warehouses w WHERE w.branch_id = b.id) AS warehouse_count
      FROM branches b
      JOIN companies c ON c.id = b.company_id
      ORDER BY b.company_id, b.id
    `)
    .all() as Array<{ company_id: number }>;

  const warehousesAll = db
    .prepare(`
      SELECT w.*,
             c.code AS company_code,
             c.name AS company_name,
             b.code AS branch_code,
             b.name AS branch_name,
             (SELECT COUNT(*) FROM stocks s WHERE s.warehouse_id = w.id) AS sku_count,
             (SELECT COALESCE(SUM(s.qty_on_hand), 0) FROM stocks s WHERE s.warehouse_id = w.id) AS total_qty
      FROM warehouses w
      JOIN companies c ON c.id = w.company_id
      JOIN branches b ON b.id = w.branch_id
      ORDER BY w.company_id, w.branch_id, w.id
    `)
    .all() as Array<{ company_id: number }>;

  res.json({
    companies,
    branches: branchesAll.filter((b) => allowedSet.has(b.company_id)),
    warehouses: warehousesAll.filter((w) => allowedSet.has(w.company_id)),
    canFactoryReset: isPlatformSuperadmin(req.authUser?.role) || isOwnerRole(req.authUser?.role),
    canManageCompanies: isPlatformSuperadmin(req.authUser?.role) || isOwnerRole(req.authUser?.role),
  });
});

app.post('/api/org/companies', requireAuth, requirePermission('org:manage'), (req: AuthenticatedRequest, res) => {
  if (!isOwnerRole(req.authUser?.role) && !isPlatformSuperadmin(req.authUser?.role)) {
    res.status(403).json({ error: 'Hanya Owner pemilik yang dapat menambahkan perusahaan baru.' });
    return;
  }
  const check = validateCompanyInput(req.body || {});
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }
  const v = check.data;

  const existing = db.prepare('SELECT id FROM companies WHERE code = ?').get(v.code) as { id: number } | undefined;
  if (existing) {
    res.status(409).json({ error: `Kode perusahaan "${v.code}" sudah digunakan.` });
    return;
  }

  // Enforce: 1 Company has exactly 1 Owner, while 1 Owner can have many Companies
  const companyOwnerId = isOwnerRole(req.authUser?.role)
    ? req.authUser!.id
    : req.authUser?.ownerUserId ?? req.authUser?.id ?? null;

  try {
    const created = withTransaction(() => {
      const companyId = Number(
        db
          .prepare(`
            INSERT INTO companies (code, name, business_type, npwp, nib, address, currency, fiscal_year, owner_user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(v.code, v.name, v.businessType, v.npwp, v.nib, v.address, v.currency, v.fiscalYear, companyOwnerId)
          .lastInsertRowid,
      );

      const branchId = Number(
        db
          .prepare(`INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, ?, ?, ?, ?, 1)`)
          .run(companyId, v.branchCode, v.branchName, v.branchCity, v.branchPhone).lastInsertRowid,
      );

      const warehouseId = Number(
        db
          .prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, ?, ?, ?)`)
          .run(companyId, branchId, v.warehouseCode, v.warehouseName, v.warehouseAddress).lastInsertRowid,
      );

      bootstrapCompanyDefaults(companyId, { businessType: v.businessType, branchId });

      // Grant access to the single Owner (and creator if staff)
      if (companyOwnerId) {
        db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)').run(
          companyOwnerId,
          companyId,
        );
        db.prepare('UPDATE users SET company_id = COALESCE(company_id, ?), branch_id = COALESCE(branch_id, ?) WHERE id = ?').run(
          companyId,
          branchId,
          companyOwnerId,
        );
      }
      if (req.authUser?.id && req.authUser.id !== companyOwnerId) {
        db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)').run(
          req.authUser.id,
          companyId,
        );
      }

      recordAudit({
        companyId,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'CREATE_COMPANY',
        entityType: 'companies',
        entityId: companyId,
        summary: `Menambahkan perusahaan ${v.code} · ${v.name} (Owner #${companyOwnerId}) beserta cabang ${v.branchCode} & gudang ${v.warehouseCode}`,
      });

      return { companyId, branchId, warehouseId };
    });

    res.status(201).json({
      company: db.prepare('SELECT * FROM companies WHERE id = ?').get(created.companyId),
      branch: db.prepare('SELECT * FROM branches WHERE id = ?').get(created.branchId),
      warehouse: db.prepare('SELECT * FROM warehouses WHERE id = ?').get(created.warehouseId),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat perusahaan baru.' });
  }
});

app.post('/api/org/companies/:id/purge-data', requireAuth, requirePermission('org:manage'), (req: AuthenticatedRequest, res) => {
  if (!isOwnerRole(req.authUser?.role) && !isPlatformSuperadmin(req.authUser?.role)) {
    res.status(403).json({ error: 'Hanya Owner pemilik yang dapat mengosongkan data perusahaan.' });
    return;
  }
  const companyId = Number(req.params.id);
  if (!assertCompanyAccess(req, res, companyId)) return;

  const confirmationCode = req.body?.confirmationCode;
  try {
    const purged = withTransaction(() => {
      const company = db.prepare('SELECT id, code, name FROM companies WHERE id = ?').get(companyId) as
        | { id: number; code: string; name: string }
        | undefined;
      if (!company) throw new HttpError(404, 'Perusahaan tidak ditemukan.');

      if (!validateConfirmationPhrase(company.code, confirmationCode)) {
        throw new HttpError(400, `Ketik kode perusahaan "${company.code}" untuk mengonfirmasi pengosongan data menjadi nol.`);
      }

      purgeCompanyDataInternal(companyId);

      recordAudit({
        companyId,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'PURGE_COMPANY_DATA',
        entityType: 'companies',
        entityId: companyId,
        summary: `Mengosongkan seluruh data transaksi & master ${company.code} · ${company.name} ke nol`,
      });

      return { code: company.code, name: company.name };
    });
    res.json({ ok: true, ...purged });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({
      error: err instanceof Error ? err.message : 'Gagal mengosongkan data perusahaan.',
    });
  }
});

app.delete('/api/org/companies/:id', requireAuth, requirePermission('org:manage'), (req: AuthenticatedRequest, res) => {
  if (!isOwnerRole(req.authUser?.role) && !isPlatformSuperadmin(req.authUser?.role)) {
    res.status(403).json({ error: 'Hanya Owner pemilik yang dapat menghapus perusahaan.' });
    return;
  }
  const companyId = Number(req.params.id);
  if (!assertCompanyAccess(req, res, companyId)) return;

  const force = req.query.force === 'true' || req.body?.force === true;
  const confirmationCode = req.body?.confirmationCode ?? req.query.confirm;

  try {
    const deleted = withTransaction(() => {
      const company = db.prepare('SELECT id, code, name, owner_user_id FROM companies WHERE id = ?').get(companyId) as
        | { id: number; code: string; name: string; owner_user_id: number | null }
        | undefined;
      if (!company) throw new HttpError(404, 'Perusahaan tidak ditemukan.');

      const allowed = req.authUser!.allowedCompanyIds;
      const scopeCount =
        allowed === 'ALL'
          ? (db.prepare('SELECT COUNT(*) AS cnt FROM companies').get() as { cnt: number }).cnt
          : allowed.length;
      if (scopeCount <= 1) {
        throw new HttpError(
          400,
          'Minimal harus ada 1 perusahaan aktif milik Anda. Gunakan "Kosongkan Data ke Nol" untuk mengosongkan transaksi.',
        );
      }

      if (force) {
        if (!validateConfirmationPhrase(company.code, confirmationCode)) {
          throw new HttpError(400, `Ketik kode perusahaan "${company.code}" untuk menghapus perusahaan beserta seluruh datanya.`);
        }
        purgeCompanyDataInternal(companyId);
      } else {
        const usage = {
          journalsCount: (db.prepare('SELECT COUNT(*) AS cnt FROM journals WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
          salesCount: (db.prepare('SELECT COUNT(*) AS cnt FROM sales_invoices WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
          purchasesCount: (db.prepare('SELECT COUNT(*) AS cnt FROM purchase_invoices WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
          posCount: (db.prepare('SELECT COUNT(*) AS cnt FROM pos_transactions WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
          cashBankCount: (db.prepare('SELECT COUNT(*) AS cnt FROM cash_bank_transactions WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
          assetsCount: (db.prepare('SELECT COUNT(*) AS cnt FROM fixed_assets WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
          productsCount: (db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE company_id = ?').get(companyId) as { cnt: number }).cnt,
        };
        const evalRes = evaluateCompanyDeletable({ totalCompanies: scopeCount, usage });
        if (!evalRes.deletable) {
          throw new HttpError(400, evalRes.reason || 'Perusahaan masih digunakan. Gunakan opsi Hapus Paksa Beserta Data.');
        }
      }

      // Remove company ownership links and cleanly reassign users' primary company_id if needed
      db.prepare('DELETE FROM user_companies WHERE company_id = ?').run(companyId);
      const affectedUsers = db.prepare('SELECT id FROM users WHERE company_id = ?').all(companyId) as Array<{ id: number }>;
      for (const au of affectedUsers) {
        const nextOwned = db
          .prepare('SELECT company_id FROM user_companies WHERE user_id = ? ORDER BY company_id LIMIT 1')
          .get(au.id) as { company_id: number } | undefined;
        const nextBranch = nextOwned
          ? (db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY id LIMIT 1').get(nextOwned.company_id) as { id: number } | undefined)
          : undefined;
        db.prepare('UPDATE users SET company_id = ?, branch_id = ? WHERE id = ?').run(
          nextOwned?.company_id ?? null,
          nextBranch?.id ?? null,
          au.id,
        );
      }

      db.prepare('UPDATE audit_logs SET company_id = NULL WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);

      recordAudit({
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: force ? 'FORCE_DELETE_COMPANY' : 'DELETE_COMPANY',
        entityType: 'companies',
        entityId: companyId,
        summary: `Menghapus perusahaan ${company.code} · ${company.name}${force ? ' beserta seluruh datanya' : ''}`,
      });

      const fallbackRow =
        allowed === 'ALL'
          ? (db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get() as { id: number } | undefined)
          : (db
              .prepare(
                `SELECT id FROM companies WHERE id IN (${allowed.filter((id) => id !== companyId).join(',') || '0'}) ORDER BY id LIMIT 1`,
              )
              .get() as { id: number } | undefined);

      return { code: company.code, name: company.name, fallbackCompanyId: fallbackRow?.id ?? 0 };
    });
    res.json({ ok: true, ...deleted });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({
      error: err instanceof Error ? err.message : 'Gagal menghapus perusahaan.',
    });
  }
});

app.post('/api/org/branches', requireAuth, requirePermission('org:manage'), (req: AuthenticatedRequest, res) => {
  const check = validateBranchInput(req.body || {});
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }
  const v = check.data;
  if (!assertCompanyAccess(req, res, v.companyId)) return;

  const company = db.prepare('SELECT id, code, name FROM companies WHERE id = ?').get(v.companyId) as
    | { id: number; code: string; name: string }
    | undefined;
  if (!company) {
    res.status(404).json({ error: 'Perusahaan induk tidak ditemukan.' });
    return;
  }

  const dupBranch = db
    .prepare('SELECT id FROM branches WHERE company_id = ? AND code = ?')
    .get(v.companyId, v.code) as { id: number } | undefined;
  if (dupBranch) {
    res.status(409).json({ error: `Kode cabang "${v.code}" sudah ada di ${company.name}.` });
    return;
  }

  if (v.createDefaultWarehouse) {
    const dupWh = db
      .prepare('SELECT id FROM warehouses WHERE company_id = ? AND code = ?')
      .get(v.companyId, v.warehouseCode) as { id: number } | undefined;
    if (dupWh) {
      res.status(409).json({ error: `Kode gudang "${v.warehouseCode}" sudah ada di ${company.name}.` });
      return;
    }
  }

  try {
    const created = withTransaction(() => {
      if (v.isHq) {
        db.prepare('UPDATE branches SET is_hq = 0 WHERE company_id = ?').run(v.companyId);
      }

      const branchId = Number(
        db
          .prepare(`INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(v.companyId, v.code, v.name, v.city, v.phone, v.isHq ? 1 : 0).lastInsertRowid,
      );

      let warehouseId: number | null = null;
      if (v.createDefaultWarehouse) {
        warehouseId = Number(
          db
            .prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, ?, ?, ?)`)
            .run(v.companyId, branchId, v.warehouseCode, v.warehouseName, v.warehouseAddress).lastInsertRowid,
        );
        const products = db.prepare('SELECT id FROM products WHERE company_id = ?').all(v.companyId) as Array<{ id: number }>;
        const initStock = db.prepare('INSERT OR IGNORE INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, 0)');
        for (const p of products) {
          initStock.run(warehouseId, p.id);
        }
      }

      recordAudit({
        companyId: v.companyId,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'CREATE_BRANCH',
        entityType: 'branches',
        entityId: branchId,
        summary: `Menambahkan cabang ${v.code} · ${v.name} pada ${company.code}${warehouseId ? ` (+ gudang ${v.warehouseCode})` : ''}`,
      });

      return { branchId, warehouseId };
    });

    res.status(201).json({
      branch: db.prepare('SELECT * FROM branches WHERE id = ?').get(created.branchId),
      warehouse: created.warehouseId ? db.prepare('SELECT * FROM warehouses WHERE id = ?').get(created.warehouseId) : null,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat cabang baru.' });
  }
});

app.post('/api/org/warehouses', requireAuth, requirePermission('org:manage'), (req: AuthenticatedRequest, res) => {
  const check = validateWarehouseInput(req.body || {});
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }
  const v = check.data;
  if (!assertCompanyAccess(req, res, v.companyId)) return;

  const branch = db
    .prepare('SELECT b.id, b.code, b.name, c.code AS company_code FROM branches b JOIN companies c ON c.id = b.company_id WHERE b.id = ? AND b.company_id = ?')
    .get(v.branchId, v.companyId) as { id: number; code: string; name: string; company_code: string } | undefined;

  if (!branch) {
    res.status(404).json({ error: 'Cabang yang dipilih tidak ditemukan pada perusahaan tersebut.' });
    return;
  }

  const dupWh = db
    .prepare('SELECT id FROM warehouses WHERE company_id = ? AND code = ?')
    .get(v.companyId, v.code) as { id: number } | undefined;
  if (dupWh) {
    res.status(409).json({ error: `Kode gudang "${v.code}" sudah terdaftar pada perusahaan ini.` });
    return;
  }

  try {
    const created = withTransaction(() => {
      const warehouseId = Number(
        db
          .prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, ?, ?, ?)`)
          .run(v.companyId, v.branchId, v.code, v.name, v.address).lastInsertRowid,
      );

      const products = db.prepare('SELECT id FROM products WHERE company_id = ?').all(v.companyId) as Array<{ id: number }>;
      const initStock = db.prepare('INSERT OR IGNORE INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, 0)');
      for (const p of products) {
        initStock.run(warehouseId, p.id);
      }

      recordAudit({
        companyId: v.companyId,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'CREATE_WAREHOUSE',
        entityType: 'warehouses',
        entityId: warehouseId,
        summary: `Menambahkan gudang ${v.code} · ${v.name} di cabang ${branch.code} (${products.length} SKU diinisialisasi)`,
      });

      return { warehouseId, initializedProductsCount: products.length };
    });

    res.status(201).json({
      warehouse: db.prepare('SELECT * FROM warehouses WHERE id = ?').get(created.warehouseId),
      initializedProductsCount: created.initializedProductsCount,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat gudang baru.' });
  }
});

// ======================= ADMIN, USER MANAGEMENT & SYSTEM RESET =======================

app.get('/api/admin/overview', requireAuth, (req: AuthenticatedRequest, res) => {
  const actorRole = req.authUser?.role || '';
  if (!['SUPERADMIN', 'ADMINISTRATOR', 'OWNER', 'AUDITOR'].includes(actorRole)) {
    res.status(403).json({
      error: 'Akses ditolak. Hanya Owner, Administrator, atau Auditor yang dapat membuka panel Admin.',
    });
    return;
  }

  const allowed = req.authUser!.allowedCompanyIds;
  const allCompanies = db
    .prepare('SELECT id, code, name, business_type, owner_user_id FROM companies ORDER BY id')
    .all() as Array<{
      id: number;
      code: string;
      name: string;
      business_type: string;
      owner_user_id: number | null;
    }>;
  const scopedCompanies =
    allowed === 'ALL' ? allCompanies : allCompanies.filter((c) => allowed.includes(c.id));
  const companyMap = new Map(allCompanies.map((c) => [c.id, c]));

  const usersRaw = db
    .prepare('SELECT id, name, email, role, is_active, company_id, owner_user_id, created_at FROM users ORDER BY id')
    .all() as Array<{
      id: number;
      name: string;
      email: string;
      role: string;
      is_active: number;
      company_id: number | null;
      owner_user_id: number | null;
      created_at: string;
    }>;

  const usersWithCompanies = usersRaw
    .map((u) => {
      const allUserCids = getUserCompanyIds(u.id);
      const visibleCids =
        allowed === 'ALL' ? allUserCids : allUserCids.filter((cid) => allowed.includes(cid));
      return {
        ...u,
        companyIds: visibleCids,
        companyCodes: visibleCids
          .map((cid) => companyMap.get(cid))
          .filter(Boolean)
          .map((c) => `${c!.code} · ${c!.name}`),
        _allUserCids: allUserCids,
      };
    })
    .filter((u) => {
      if (allowed === 'ALL') return true;
      if (isPlatformSuperadmin(u.role)) return false;
      if (u.id === req.authUser!.id) return true;
      return u.companyIds.length > 0;
    })
    .map(({ _allUserCids: _ignore, ...rest }) => rest);

  let auditLogs: Array<Record<string, unknown>>;
  if (allowed === 'ALL') {
    auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60').all() as Array<Record<string, unknown>>;
  } else if (allowed.length === 0) {
    auditLogs = [];
  } else {
    const placeholders = allowed.map(() => '?').join(',');
    auditLogs = db
      .prepare(`SELECT * FROM audit_logs WHERE company_id IN (${placeholders}) ORDER BY id DESC LIMIT 60`)
      .all(...allowed) as Array<Record<string, unknown>>;
  }

  const rolePermissions = isPlatformSuperadmin(actorRole)
    ? ROLE_PERMISSIONS
    : Object.fromEntries(Object.entries(ROLE_PERMISSIONS).filter(([k]) => k !== 'SUPERADMIN'));

  res.json({
    users: usersWithCompanies,
    companies: scopedCompanies,
    auditLogs,
    rolePermissions,
    canManageUsers: ['SUPERADMIN', 'ADMINISTRATOR', 'OWNER'].includes(actorRole),
    canFactoryReset: isPlatformSuperadmin(actorRole) || isOwnerRole(actorRole),
  });
});

app.post('/api/admin/users', requireAuth, (req: AuthenticatedRequest, res) => {
  const actorRole = req.authUser?.role || '';
  if (!['SUPERADMIN', 'ADMINISTRATOR', 'OWNER'].includes(actorRole)) {
    res.status(403).json({ error: 'Hanya Owner atau Administrator yang dapat membuat pengguna.' });
    return;
  }

  const check = validateAdminUserPayload({
    input: req.body || {},
    actorRole,
    actorAllowedCompanyIds: req.authUser!.allowedCompanyIds,
    availableRoles: Object.keys(ROLE_PERMISSIONS),
    isEdit: false,
  });
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const v = check.data;

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(v.email);
  if (existing) {
    res.status(409).json({ error: `Email "${v.email}" sudah terdaftar.` });
    return;
  }

  try {
    const createdId = withTransaction(() => {
      const companiesWithOwners = (
        db.prepare('SELECT id, code, name, owner_user_id FROM companies').all() as Array<{
          id: number;
          code: string;
          name: string;
          owner_user_id: number | null;
        }>
      ).map((c) => ({ id: c.id, code: c.code, name: c.name, ownerUserId: c.owner_user_id ?? null }));

      if (v.companyIds.length > 0) {
        const companyIdSet = new Set(companiesWithOwners.map((c) => c.id));
        if (v.companyIds.some((cid) => !companyIdSet.has(cid))) {
          throw new HttpError(404, 'Salah satu perusahaan yang dipilih tidak ditemukan.');
        }
      }

      // Enforce 1 Company = 1 Owner
      const singleOwnerCheck = validateSingleOwnerPerCompany({
        targetUserId: null,
        targetRole: v.role,
        companyIds: v.companyIds,
        companies: companiesWithOwners,
      });
      if (!singleOwnerCheck.ok) {
        throw new HttpError(singleOwnerCheck.status, singleOwnerCheck.error);
      }

      const primaryBranch = v.primaryCompanyId
        ? (db
            .prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY is_hq DESC, id LIMIT 1')
            .get(v.primaryCompanyId) as { id: number } | undefined)
        : undefined;

      const staffOwnerId = isOwnerRole(v.role)
        ? null
        : isOwnerRole(actorRole)
          ? req.authUser!.id
          : req.authUser!.ownerUserId ?? null;

      const info = db
        .prepare(
          'INSERT INTO users (name, email, password_hash, role, company_id, branch_id, owner_user_id, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          v.name,
          v.email,
          hashPassword(v.password),
          v.role,
          v.primaryCompanyId,
          primaryBranch?.id ?? null,
          staffOwnerId,
          v.isActive ? 1 : 0,
        );
      const userId = Number(info.lastInsertRowid);

      if (isOwnerRole(v.role)) {
        db.prepare('UPDATE users SET owner_user_id = ? WHERE id = ?').run(userId, userId);
        for (const cid of v.companyIds) {
          db.prepare('UPDATE companies SET owner_user_id = ? WHERE id = ? AND owner_user_id IS NULL').run(userId, cid);
        }
      }

      const insUc = db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)');
      for (const cid of v.companyIds) {
        insUc.run(userId, cid);
      }

      recordAudit({
        companyId: v.primaryCompanyId ?? undefined,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'CREATE_USER',
        entityType: 'users',
        entityId: userId,
        summary: `Membuat pengguna ${v.email} (${v.role}) untuk perusahaan [${v.companyIds.join(', ')}]`,
      });
      return userId;
    });

    res.status(201).json({ id: createdId });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({
      error: err instanceof Error ? err.message : 'Gagal membuat pengguna.',
    });
  }
});

app.put('/api/admin/users/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const actorRole = req.authUser?.role || '';
  if (!['SUPERADMIN', 'ADMINISTRATOR', 'OWNER'].includes(actorRole)) {
    res.status(403).json({ error: 'Hanya Owner atau Administrator yang dapat mengedit pengguna.' });
    return;
  }

  const targetId = Number(req.params.id);
  const target = db
    .prepare('SELECT id, name, email, role, is_active, company_id, owner_user_id FROM users WHERE id = ?')
    .get(targetId) as
    | {
        id: number;
        name: string;
        email: string;
        role: string;
        is_active: number;
        company_id: number | null;
        owner_user_id: number | null;
      }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }

  if (!isPlatformSuperadmin(actorRole) && isPlatformSuperadmin(target.role)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengubah akun ini.' });
    return;
  }

  if (!isPlatformSuperadmin(actorRole) && isOwnerRole(target.role) && target.id !== req.authUser!.id) {
    res.status(403).json({ error: 'Akun Owner hanya dapat diubah oleh Owner pemiliknya sendiri.' });
    return;
  }

  const existingCompanyIds = getUserCompanyIds(targetId);
  const check = validateAdminUserPayload({
    input: req.body || {},
    actorRole,
    actorAllowedCompanyIds: req.authUser!.allowedCompanyIds,
    availableRoles: Object.keys(ROLE_PERMISSIONS),
    existingCompanyIds,
    isEdit: true,
  });
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const v = check.data;

  if (targetId === req.authUser?.id && (!v.isActive || v.role !== target.role)) {
    res.status(400).json({ error: 'Anda tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri.' });
    return;
  }

  const dupEmail = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(v.email, targetId);
  if (dupEmail) {
    res.status(409).json({ error: `Email "${v.email}" sudah digunakan oleh pengguna lain.` });
    return;
  }

  try {
    withTransaction(() => {
      const companiesWithOwners = (
        db.prepare('SELECT id, code, name, owner_user_id FROM companies').all() as Array<{
          id: number;
          code: string;
          name: string;
          owner_user_id: number | null;
        }>
      ).map((c) => ({ id: c.id, code: c.code, name: c.name, ownerUserId: c.owner_user_id ?? null }));

      if (v.companyIds.length > 0) {
        const companyIdSet = new Set(companiesWithOwners.map((c) => c.id));
        if (v.companyIds.some((cid) => !companyIdSet.has(cid))) {
          throw new HttpError(404, 'Salah satu perusahaan yang dipilih tidak ditemukan.');
        }
      }

      // Enforce 1 Company = 1 Owner
      const singleOwnerCheck = validateSingleOwnerPerCompany({
        targetUserId: targetId,
        targetRole: v.role,
        companyIds: v.companyIds,
        companies: companiesWithOwners,
      });
      if (!singleOwnerCheck.ok) {
        throw new HttpError(singleOwnerCheck.status, singleOwnerCheck.error);
      }

      const allowed = req.authUser!.allowedCompanyIds;
      const finalCompanyIds =
        allowed === 'ALL'
          ? v.companyIds
          : Array.from(
              new Set([
                ...v.companyIds,
                ...existingCompanyIds.filter((cid) => !allowed.includes(cid)),
              ]),
            );
      const nextPrimaryCid = v.primaryCompanyId ?? finalCompanyIds[0] ?? null;
      const nextBranch = nextPrimaryCid
        ? (db
            .prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY is_hq DESC, id LIMIT 1')
            .get(nextPrimaryCid) as { id: number } | undefined)
        : undefined;

      if (v.password) {
        db.prepare(
          'UPDATE users SET name = ?, email = ?, password_hash = ?, role = ?, is_active = ?, company_id = ?, branch_id = ? WHERE id = ?',
        ).run(
          v.name,
          v.email,
          hashPassword(v.password),
          v.role,
          v.isActive ? 1 : 0,
          nextPrimaryCid,
          nextBranch?.id ?? null,
          targetId,
        );
      } else {
        db.prepare(
          'UPDATE users SET name = ?, email = ?, role = ?, is_active = ?, company_id = ?, branch_id = ? WHERE id = ?',
        ).run(
          v.name,
          v.email,
          v.role,
          v.isActive ? 1 : 0,
          nextPrimaryCid,
          nextBranch?.id ?? null,
          targetId,
        );
      }

      if (isOwnerRole(v.role)) {
        db.prepare('UPDATE users SET owner_user_id = ? WHERE id = ?').run(targetId, targetId);
        for (const cid of finalCompanyIds) {
          db.prepare('UPDATE companies SET owner_user_id = ? WHERE id = ? AND owner_user_id IS NULL').run(targetId, cid);
        }
      }

      db.prepare('DELETE FROM user_companies WHERE user_id = ?').run(targetId);
      const insUc = db.prepare('INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)');
      for (const cid of finalCompanyIds) {
        insUc.run(targetId, cid);
      }

      if (!v.isActive) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
      }

      recordAudit({
        companyId: nextPrimaryCid ?? undefined,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'UPDATE_USER',
        entityType: 'users',
        entityId: targetId,
        summary: `Memperbarui pengguna ${v.email} (${v.role}, aktif=${v.isActive}, perusahaan=[${finalCompanyIds.join(', ')}])`,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({
      error: err instanceof Error ? err.message : 'Gagal memperbarui pengguna.',
    });
  }
});

app.delete('/api/admin/users/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const actorRole = req.authUser?.role || '';
  if (!['SUPERADMIN', 'ADMINISTRATOR', 'OWNER'].includes(actorRole)) {
    res.status(403).json({ error: 'Hanya Owner atau Administrator yang dapat menghapus pengguna.' });
    return;
  }

  const targetId = Number(req.params.id);
  const target = db
    .prepare('SELECT id, name, email, role, company_id FROM users WHERE id = ?')
    .get(targetId) as { id: number; name: string; email: string; role: string; company_id: number | null } | undefined;
  if (!target) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }

  const activeSuperadminCount = (
    db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'SUPERADMIN' AND is_active = 1").get() as {
      cnt: number;
    }
  ).cnt;
  const targetCompanyIds = getUserCompanyIds(targetId);

  const evalDel = evaluateAdminUserDeletion({
    actorId: req.authUser!.id,
    actorRole,
    targetId,
    targetRole: target.role,
    targetCompanyIds,
    actorAllowedCompanyIds: req.authUser!.allowedCompanyIds,
    activeSuperadminCount,
  });
  if (!evalDel.ok) {
    res.status(evalDel.status).json({ error: evalDel.error });
    return;
  }

  try {
    withTransaction(() => {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
      db.prepare('UPDATE pos_sessions SET user_id = NULL WHERE user_id = ?').run(targetId);
      db.prepare('UPDATE journals SET created_by = NULL WHERE created_by = ?').run(targetId);
      db.prepare('DELETE FROM user_companies WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM users WHERE id = ?').run(targetId);

      recordAudit({
        companyId: target.company_id ?? undefined,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'DELETE_USER',
        entityType: 'users',
        entityId: targetId,
        summary: `Menghapus pengguna ${target.email} (${target.role})`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menghapus pengguna.' });
  }
});

app.post('/api/admin/reset-app', requireAuth, (req: AuthenticatedRequest, res) => {
  const actorRole = req.authUser?.role || '';
  if (!['SUPERADMIN', 'ADMINISTRATOR', 'OWNER'].includes(actorRole)) {
    res.status(403).json({ error: 'Hanya Owner atau Administrator yang dapat menjalankan reset data.' });
    return;
  }

  const { scope, companyId, confirmationText, companyCode, companyName, businessType } = req.body || {};
  const cleanScope = scope === 'FACTORY_ZERO' ? 'FACTORY_ZERO' : 'COMPANY_ZERO';

  if (cleanScope === 'FACTORY_ZERO') {
    if (!isPlatformSuperadmin(actorRole) && !isOwnerRole(actorRole)) {
      res.status(403).json({
        error: 'Hanya Owner perusahaan yang dapat mereset seluruh ruang kerja ke nol.',
      });
      return;
    }
    if (!validateConfirmationPhrase('RESET NOL', confirmationText)) {
      res.status(400).json({ error: 'Ketik "RESET NOL" pada kolom konfirmasi untuk mereset data menjadi nol.' });
      return;
    }

    try {
      const ownerScopeId = isOwnerRole(actorRole) ? req.authUser!.id : null;
      const out = withTransaction(() =>
        resetApplicationToZeroInternal({
          actorUserId: req.authUser!.id,
          actorEmail: req.authUser!.email,
          ownerUserId: ownerScopeId,
          companyCode: typeof companyCode === 'string' ? companyCode : undefined,
          companyName: typeof companyName === 'string' ? companyName : undefined,
          businessType: typeof businessType === 'string' ? businessType : undefined,
        }),
      );
      res.json({ ok: true, scope: 'FACTORY_ZERO', ...out });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mereset data menjadi nol.' });
    }
    return;
  }

  const cid = Number(companyId);
  if (!assertCompanyAccess(req, res, cid)) return;

  try {
    const out = withTransaction(() => {
      const comp = db.prepare('SELECT id, code, name FROM companies WHERE id = ?').get(cid) as
        | { id: number; code: string; name: string }
        | undefined;
      if (!comp) throw new HttpError(404, 'Perusahaan tidak ditemukan.');
      if (!validateConfirmationPhrase(comp.code, confirmationText)) {
        throw new HttpError(400, `Ketik kode perusahaan "${comp.code}" untuk mengosongkan data perusahaan ke nol.`);
      }
      purgeCompanyDataInternal(cid);
      recordAudit({
        companyId: cid,
        userId: req.authUser?.id,
        userEmail: req.authUser?.email,
        action: 'COMPANY_RESET_ZERO',
        entityType: 'companies',
        entityId: cid,
        summary: `Reset data perusahaan ${comp.code} · ${comp.name} menjadi nol via Admin Panel`,
      });
      return { companyId: cid, companyCode: comp.code, companyName: comp.name };
    });
    res.json({ ok: true, scope: 'COMPANY_ZERO', ...out });
  } catch (err) {
    res.status(err instanceof HttpError ? err.status : 400).json({
      error: err instanceof Error ? err.message : 'Gagal mengosongkan data perusahaan.',
    });
  }
});

app.get('/api/admin/backup', requireAuth, (req: AuthenticatedRequest, res) => {
  const actorRole = req.authUser?.role || '';
  if (!['SUPERADMIN', 'ADMINISTRATOR', 'OWNER', 'AUDITOR'].includes(actorRole)) {
    res.status(403).json({ error: 'Tidak memiliki izin unduh backup.' });
    return;
  }

  const allowed = req.authUser!.allowedCompanyIds;
  if (allowed === 'ALL') {
    const snapshot = {
      exportedAt: new Date().toISOString(),
      scope: 'ALL_COMPANIES',
      companies: db.prepare('SELECT * FROM companies').all(),
      branches: db.prepare('SELECT * FROM branches').all(),
      accounts: db.prepare('SELECT * FROM accounts').all(),
      journals: db.prepare('SELECT * FROM journals').all(),
      journalDetails: db.prepare('SELECT * FROM journal_details').all(),
      products: db.prepare('SELECT * FROM products').all(),
      stocks: db.prepare('SELECT * FROM stocks').all(),
      salesInvoices: db.prepare('SELECT * FROM sales_invoices').all(),
      purchaseInvoices: db.prepare('SELECT * FROM purchase_invoices').all(),
      posTransactions: db.prepare('SELECT * FROM pos_transactions').all(),
      syncLogs: db.prepare('SELECT * FROM sync_logs').all(),
    };
    res.json(snapshot);
    return;
  }

  if (allowed.length === 0) {
    res.json({
      exportedAt: new Date().toISOString(),
      scope: 'OWNED_COMPANIES',
      companies: [],
      branches: [],
      accounts: [],
      journals: [],
      journalDetails: [],
      products: [],
      stocks: [],
      salesInvoices: [],
      purchaseInvoices: [],
      posTransactions: [],
      syncLogs: [],
    });
    return;
  }

  const ph = allowed.map(() => '?').join(',');
  res.json({
    exportedAt: new Date().toISOString(),
    scope: 'OWNED_COMPANIES',
    companies: db.prepare(`SELECT * FROM companies WHERE id IN (${ph})`).all(...allowed),
    branches: db.prepare(`SELECT * FROM branches WHERE company_id IN (${ph})`).all(...allowed),
    accounts: db.prepare(`SELECT * FROM accounts WHERE company_id IN (${ph})`).all(...allowed),
    journals: db.prepare(`SELECT * FROM journals WHERE company_id IN (${ph})`).all(...allowed),
    journalDetails: db
      .prepare(`SELECT jd.* FROM journal_details jd JOIN journals j ON j.id = jd.journal_id WHERE j.company_id IN (${ph})`)
      .all(...allowed),
    products: db.prepare(`SELECT * FROM products WHERE company_id IN (${ph})`).all(...allowed),
    stocks: db
      .prepare(`SELECT s.* FROM stocks s JOIN warehouses w ON w.id = s.warehouse_id WHERE w.company_id IN (${ph})`)
      .all(...allowed),
    salesInvoices: db.prepare(`SELECT * FROM sales_invoices WHERE company_id IN (${ph})`).all(...allowed),
    purchaseInvoices: db.prepare(`SELECT * FROM purchase_invoices WHERE company_id IN (${ph})`).all(...allowed),
    posTransactions: db.prepare(`SELECT * FROM pos_transactions WHERE company_id IN (${ph})`).all(...allowed),
    syncLogs: db.prepare(`SELECT * FROM sync_logs WHERE company_id IN (${ph})`).all(...allowed),
  });
});

// ======================= SERVER STARTUP =======================

async function startServer() {
  const PORT = 3000;
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AKUNTABLE ERP & POS server listening on http://localhost:${PORT}`);
  });
}

startServer();

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateJournalBalance, type JournalLineInput, roundMoney } from './accounting';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_FILE = path.join(DATA_DIR, 'akuntable.db');
export const db = new DatabaseSync(DB_FILE);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function withTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      business_type TEXT NOT NULL DEFAULT 'TRADING',
      npwp TEXT NOT NULL DEFAULT '',
      nib TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'IDR',
      fiscal_year INTEGER NOT NULL DEFAULT 2026,
      owner_user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      is_hq INTEGER NOT NULL DEFAULT 0,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'ADMIN',
      company_id INTEGER REFERENCES companies(id),
      branch_id INTEGER REFERENCES branches(id),
      owner_user_id INTEGER REFERENCES users(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_user_id INTEGER REFERENCES users(id),
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER,
      user_id INTEGER,
      user_email TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('ASSET','LIABILITY','EQUITY','REVENUE','COGS','EXPENSE')),
      normal_balance TEXT NOT NULL CHECK(normal_balance IN ('DEBIT','CREDIT')),
      is_system INTEGER NOT NULL DEFAULT 0,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS journals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      journal_no TEXT NOT NULL,
      journal_date TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id INTEGER,
      description TEXT NOT NULL,
      total_debit REAL NOT NULL,
      total_credit REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'POSTED' CHECK(status IN ('DRAFT','POSTED','REVERSED')),
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, journal_no)
    );

    CREATE TABLE IF NOT EXISTS journal_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journal_id INTEGER NOT NULL REFERENCES journals(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      memo TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      segment TEXT NOT NULL DEFAULT 'REGULAR',
      credit_limit REAL NOT NULL DEFAULT 25000000,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      npwp TEXT NOT NULL DEFAULT '',
      payment_terms_days INTEGER NOT NULL DEFAULT 30,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      sku TEXT NOT NULL,
      barcode TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'PCS',
      avg_cost REAL NOT NULL DEFAULT 0,
      sell_price REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 5,
      is_service INTEGER NOT NULL DEFAULT 0,
      UNIQUE(company_id, sku)
    );

    CREATE TABLE IF NOT EXISTS stocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      qty_on_hand REAL NOT NULL DEFAULT 0,
      qty_reserved REAL NOT NULL DEFAULT 0,
      UNIQUE(warehouse_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      movement_type TEXT NOT NULL,
      ref_no TEXT NOT NULL,
      qty_delta REAL NOT NULL,
      unit_cost REAL NOT NULL,
      balance_after REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sales_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      invoice_no TEXT NOT NULL,
      invoice_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      payment_type TEXT NOT NULL CHECK(payment_type IN ('CASH','CREDIT')),
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 11,
      tax_amount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'POSTED',
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, invoice_no)
    );

    CREATE TABLE IF NOT EXISTS sales_invoice_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sales_invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      discount_pct REAL NOT NULL DEFAULT 0,
      cost_price REAL NOT NULL,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      bill_no TEXT NOT NULL,
      bill_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      payment_type TEXT NOT NULL CHECK(payment_type IN ('CASH','CREDIT')),
      subtotal REAL NOT NULL,
      tax_rate REAL NOT NULL DEFAULT 11,
      tax_amount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'POSTED',
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, bill_no)
    );

    CREATE TABLE IF NOT EXISTS purchase_invoice_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_cost REAL NOT NULL,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pos_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      user_id INTEGER REFERENCES users(id),
      terminal_code TEXT NOT NULL DEFAULT 'POS-01',
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT,
      opening_cash REAL NOT NULL DEFAULT 0,
      closing_cash REAL,
      expected_cash REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','CLOSED'))
    );

    CREATE TABLE IF NOT EXISTS pos_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      session_id INTEGER NOT NULL REFERENCES pos_sessions(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      customer_id INTEGER REFERENCES customers(id),
      receipt_no TEXT NOT NULL UNIQUE,
      payment_method TEXT NOT NULL,
      payment_breakdown_json TEXT NOT NULL DEFAULT '{}',
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 11,
      tax_amount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL,
      cash_received REAL NOT NULL DEFAULT 0,
      change_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED','HELD','VOIDED')),
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pos_transaction_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pos_transaction_id INTEGER NOT NULL REFERENCES pos_transactions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      cost_price REAL NOT NULL,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cash_bank_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      trx_no TEXT NOT NULL,
      trx_date TEXT NOT NULL,
      trx_type TEXT NOT NULL CHECK(trx_type IN ('CASH_IN','CASH_OUT','TRANSFER')),
      from_account_code TEXT NOT NULL,
      to_account_code TEXT NOT NULL,
      amount REAL NOT NULL,
      memo TEXT NOT NULL,
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fixed_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      asset_code TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      acquisition_date TEXT NOT NULL,
      acquisition_cost REAL NOT NULL,
      useful_life_months INTEGER NOT NULL DEFAULT 48,
      accumulated_dep REAL NOT NULL DEFAULT 0,
      method TEXT NOT NULL DEFAULT 'STRAIGHT_LINE',
      UNIQUE(company_id, asset_code)
    );

    CREATE TABLE IF NOT EXISTS tax_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      rate_percent REAL NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('OUTPUT','INPUT','WITHHOLDING')),
      account_code TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS boms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      bom_code TEXT NOT NULL,
      name TEXT NOT NULL,
      finished_product_id INTEGER NOT NULL REFERENCES products(id),
      output_qty REAL NOT NULL DEFAULT 1,
      labor_cost REAL NOT NULL DEFAULT 0,
      overhead_cost REAL NOT NULL DEFAULT 0,
      materials_json TEXT NOT NULL DEFAULT '[]',
      UNIQUE(company_id, bom_code)
    );

    CREATE TABLE IF NOT EXISTS production_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      bom_id INTEGER NOT NULL REFERENCES boms(id),
      order_no TEXT NOT NULL,
      qty_produced REAL NOT NULL,
      total_cost REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      nik TEXT NOT NULL,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      position TEXT NOT NULL,
      base_salary REAL NOT NULL,
      allowance REAL NOT NULL DEFAULT 0,
      UNIQUE(company_id, nik)
    );

    CREATE TABLE IF NOT EXISTS payroll_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      period_label TEXT NOT NULL,
      employee_count INTEGER NOT NULL,
      total_gross REAL NOT NULL,
      total_pph21 REAL NOT NULL,
      total_net REAL NOT NULL,
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS custom_forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      fields_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, slug)
    );

    CREATE TABLE IF NOT EXISTS custom_form_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      form_id INTEGER NOT NULL REFERENCES custom_forms(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      entry_no TEXT NOT NULL,
      data_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SUBMITTED',
      created_by TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS custom_tables_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      table_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      columns_json TEXT NOT NULL DEFAULT '[]',
      rows_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, table_name)
    );

    CREATE TABLE IF NOT EXISTS workflow_definitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      module TEXT NOT NULL,
      threshold_amount REAL NOT NULL DEFAULT 0,
      approver_roles_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      workflow_id INTEGER REFERENCES workflow_definitions(id),
      module TEXT NOT NULL,
      doc_no TEXT NOT NULL,
      amount REAL NOT NULL,
      requester TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
      decision_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dashboard_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      template_name TEXT NOT NULL DEFAULT 'Default Executive',
      widgets_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS page_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      brand_name TEXT NOT NULL DEFAULT 'AKUNTABLE ERP & POS',
      accent_color TEXT NOT NULL DEFAULT '#0F766E',
      sidebar_style TEXT NOT NULL DEFAULT 'COMPACT',
      portal_sections_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      sync_id TEXT NOT NULL UNIQUE,
      domain TEXT NOT NULL,
      direction TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL,
      records_count INTEGER NOT NULL DEFAULT 0,
      conflict_policy TEXT NOT NULL DEFAULT 'MYSQL_MASTER_WINS',
      payload_hash TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      synced_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fnb_tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      table_code TEXT NOT NULL,
      zone TEXT NOT NULL DEFAULT 'INDOOR',
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE','OCCUPIED','RESERVED')),
      UNIQUE(company_id, branch_id, table_code)
    );

    CREATE TABLE IF NOT EXISTS fnb_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      table_id INTEGER REFERENCES fnb_tables(id) ON DELETE SET NULL,
      order_no TEXT NOT NULL,
      order_type TEXT NOT NULL DEFAULT 'DINE_IN' CHECK(order_type IN ('DINE_IN','TAKEAWAY','DELIVERY')),
      customer_name TEXT NOT NULL DEFAULT 'Tamu Walk-In',
      guest_count INTEGER NOT NULL DEFAULT 2,
      kitchen_status TEXT NOT NULL DEFAULT 'QUEUED' CHECK(kitchen_status IN ('QUEUED','PREPARING','READY','SERVED')),
      payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(payment_status IN ('UNPAID','PAID','VOIDED')),
      payment_method TEXT NOT NULL DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      service_charge_pct REAL NOT NULL DEFAULT 5,
      service_charge REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 10,
      tax_amount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      journal_id INTEGER REFERENCES journals(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, order_no)
    );

    CREATE TABLE IF NOT EXISTS fnb_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fnb_order_id INTEGER NOT NULL REFERENCES fnb_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      cost_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL,
      kitchen_note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS fnb_recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      yield_qty REAL NOT NULL DEFAULT 1,
      labor_cost REAL NOT NULL DEFAULT 0,
      overhead_cost REAL NOT NULL DEFAULT 0,
      target_food_cost_pct REAL NOT NULL DEFAULT 30,
      total_hpp REAL NOT NULL DEFAULT 0,
      hpp_per_unit REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS fnb_recipe_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES fnb_recipes(id) ON DELETE CASCADE,
      ingredient_role TEXT NOT NULL DEFAULT 'MAIN' CHECK(ingredient_role IN ('MAIN','SUPPORTING','PACKAGING')),
      source_type TEXT NOT NULL DEFAULT 'INVENTORY' CHECK(source_type IN ('INVENTORY','MANUAL')),
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      item_name TEXT NOT NULL,
      stock_unit TEXT NOT NULL DEFAULT 'UNIT',
      usage_qty REAL NOT NULL,
      usage_unit TEXT NOT NULL,
      conversion_rate REAL NOT NULL DEFAULT 1,
      unit_stock_cost REAL NOT NULL DEFAULT 0,
      line_cost REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS user_companies (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, company_id)
    );
  `);

  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('journals', 'is_validated', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('journals', 'validated_by', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('journals', 'validated_at', "TEXT NOT NULL DEFAULT ''");

  ensureColumn('cash_bank_transactions', 'status', "TEXT NOT NULL DEFAULT 'POSTED'");
  ensureColumn('cash_bank_transactions', 'is_validated', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('cash_bank_transactions', 'validated_by', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cash_bank_transactions', 'validated_at', "TEXT NOT NULL DEFAULT ''");

  ensureColumn('fixed_assets', 'status', "TEXT NOT NULL DEFAULT 'ACTIVE'");
  ensureColumn('fixed_assets', 'disposal_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('fixed_assets', 'disposal_type', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('fixed_assets', 'disposal_proceeds', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('fixed_assets', 'disposal_note', "TEXT NOT NULL DEFAULT ''");

  ensureColumn('companies', 'owner_user_id', 'INTEGER');
  ensureColumn('users', 'owner_user_id', 'INTEGER');
  ensureColumn('sessions', 'owner_user_id', 'INTEGER');

  // Backfill user_companies from users.company_id for any existing users
  db.exec(`
    INSERT OR IGNORE INTO user_companies (user_id, company_id)
    SELECT u.id, u.company_id
    FROM users u
    JOIN companies c ON c.id = u.company_id
    WHERE u.company_id IS NOT NULL;
  `);

  // Backfill single owner_user_id for any unowned companies if an OWNER user exists
  db.exec(`
    UPDATE companies
    SET owner_user_id = (
      SELECT u.id
      FROM users u
      LEFT JOIN user_companies uc ON uc.user_id = u.id
      WHERE u.role = 'OWNER' AND (uc.company_id = companies.id OR u.company_id = companies.id)
      ORDER BY u.id
      LIMIT 1
    )
    WHERE owner_user_id IS NULL;
  `);

  // Self-link OWNER users and link staff to their company's owner
  db.exec(`
    UPDATE users SET owner_user_id = id WHERE role = 'OWNER' AND owner_user_id IS NULL;
    UPDATE users
    SET owner_user_id = (SELECT c.owner_user_id FROM companies c WHERE c.id = users.company_id)
    WHERE role != 'OWNER' AND owner_user_id IS NULL AND company_id IS NOT NULL;
  `);
}

export function postJournalInternal(params: {
  companyId: number;
  branchId: number;
  journalNo: string;
  journalDate: string;
  sourceType: string;
  sourceId?: number | null;
  description: string;
  lines: JournalLineInput[];
  createdBy?: number | null;
  status?: 'DRAFT' | 'POSTED';
}): number {
  const check = validateJournalBalance(params.lines);
  if (!check.valid) {
    throw new Error(check.error || 'Jurnal tidak seimbang.');
  }

  const insertJournal = db.prepare(`
    INSERT INTO journals (company_id, branch_id, journal_no, journal_date, source_type, source_id, description, total_debit, total_credit, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = insertJournal.run(
    params.companyId,
    params.branchId,
    params.journalNo,
    params.journalDate,
    params.sourceType,
    params.sourceId ?? null,
    params.description,
    check.totalDebit,
    check.totalCredit,
    params.status ?? 'POSTED',
    params.createdBy ?? null,
  );
  const journalId = Number(info.lastInsertRowid);

  const findAccount = db.prepare(`SELECT id, name FROM accounts WHERE company_id = ? AND code = ?`);
  const insertDetail = db.prepare(`
    INSERT INTO journal_details (journal_id, account_id, account_code, account_name, debit, credit, memo)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const line of params.lines) {
    const acc = findAccount.get(params.companyId, line.accountCode) as { id: number; name: string } | undefined;
    if (!acc) {
      throw new Error(`Kode akun ${line.accountCode} tidak ditemukan pada perusahaan #${params.companyId}.`);
    }
    insertDetail.run(
      journalId,
      acc.id,
      line.accountCode,
      acc.name,
      roundMoney(line.debit || 0),
      roundMoney(line.credit || 0),
      line.memo || params.description,
    );
  }

  return journalId;
}

export function recordAudit(params: {
  companyId?: number | null;
  userId?: number | null;
  userEmail?: string;
  action: string;
  entityType: string;
  entityId?: string | number;
  summary: string;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (company_id, user_id, user_email, action, entity_type, entity_id, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.companyId ?? null,
    params.userId ?? null,
    params.userEmail || 'system',
    params.action,
    params.entityType,
    String(params.entityId ?? ''),
    params.summary,
  );
}

export const DEFAULT_COA = [
  { code: '1-1000', name: 'Kas Besar & Kasir', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-1100', name: 'Bank BCA Operasional', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-1110', name: 'Bank Mandiri QRIS / Settlement', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-1200', name: 'Piutang Usaha', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-1300', name: 'Persediaan Barang Dagang', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-1400', name: 'PPN Masukan', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-2100', name: 'Aset Tetap Peralatan & Mesin', type: 'ASSET', normal: 'DEBIT', sys: 1 },
  { code: '1-2200', name: 'Akumulasi Penyusutan Aset Tetap', type: 'ASSET', normal: 'CREDIT', sys: 1 },
  { code: '2-1100', name: 'Utang Usaha', type: 'LIABILITY', normal: 'CREDIT', sys: 1 },
  { code: '2-1200', name: 'PPN Keluaran', type: 'LIABILITY', normal: 'CREDIT', sys: 1 },
  { code: '2-1300', name: 'Utang Pajak PPh 21', type: 'LIABILITY', normal: 'CREDIT', sys: 1 },
  { code: '3-1000', name: 'Modal Disetor Pemilik', type: 'EQUITY', normal: 'CREDIT', sys: 1 },
  { code: '3-2000', name: 'Laba Ditahan', type: 'EQUITY', normal: 'CREDIT', sys: 1 },
  { code: '4-1000', name: 'Pendapatan Penjualan', type: 'REVENUE', normal: 'CREDIT', sys: 1 },
  { code: '4-2000', name: 'Pendapatan Lain-lain', type: 'REVENUE', normal: 'CREDIT', sys: 0 },
  { code: '5-1000', name: 'Harga Pokok Penjualan (HPP)', type: 'COGS', normal: 'DEBIT', sys: 1 },
  { code: '6-1000', name: 'Beban Gaji & Tunjangan', type: 'EXPENSE', normal: 'DEBIT', sys: 1 },
  { code: '6-2000', name: 'Beban Sewa, Listrik & Operasional', type: 'EXPENSE', normal: 'DEBIT', sys: 0 },
  { code: '6-3000', name: 'Beban Penyusutan Aset Tetap', type: 'EXPENSE', normal: 'DEBIT', sys: 1 },
  { code: '6-4000', name: 'Beban Penyesuaian / Selisih Stok', type: 'EXPENSE', normal: 'DEBIT', sys: 1 },
];

export const DEFAULT_DASHBOARD_WIDGETS = [
  { id: 'kpi_grid', title: 'Ringkasan Eksekutif Keuangan', size: 'full', visible: true },
  { id: 'cashflow_chart', title: 'Grafik Penjualan, HPP & Laba Bersih', size: 'half', visible: true },
  { id: 'branch_perf', title: 'Performa Cabang & Saldo Kas/Bank', size: 'half', visible: true },
  { id: 'top_products', title: 'Produk Terlaris & Status Stok', size: 'half', visible: true },
  { id: 'recent_journals', title: 'Jurnal & Transaksi Terbaru', size: 'half', visible: true },
];

export function seedFnbTablesForBranch(companyId: number, branchId: number): void {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO fnb_tables (company_id, branch_id, table_code, zone, capacity, status) VALUES (?, ?, ?, ?, ?, 'AVAILABLE')`,
  );
  ins.run(companyId, branchId, 'T-01', 'INDOOR', 4);
  ins.run(companyId, branchId, 'T-02', 'INDOOR', 4);
  ins.run(companyId, branchId, 'T-03', 'OUTDOOR', 2);
  ins.run(companyId, branchId, 'VIP-01', 'VIP', 8);
}

export function bootstrapCompanyDefaults(
  companyId: number,
  options?: { businessType?: string; branchId?: number },
): void {
  const insertCoa = db.prepare(
    `INSERT OR IGNORE INTO accounts (company_id, code, name, type, normal_balance, is_system) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const acc of DEFAULT_COA) {
    insertCoa.run(companyId, acc.code, acc.name, acc.type, acc.normal, acc.sys);
  }

  const insertTax = db.prepare(
    `INSERT OR IGNORE INTO tax_rates (company_id, code, name, rate_percent, direction, account_code, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)`,
  );
  insertTax.run(companyId, 'PPN-11', 'PPN Keluaran 11%', 11, 'OUTPUT', '2-1200');
  insertTax.run(companyId, 'PPN-IN-11', 'PPN Masukan 11%', 11, 'INPUT', '1-1400');
  insertTax.run(companyId, 'PPH-21', 'PPh Pasal 21 Karyawan', 5, 'WITHHOLDING', '2-1300');
  insertTax.run(companyId, 'PPH-23', 'PPh Pasal 23 Jasa (2%)', 2, 'WITHHOLDING', '2-1300');
  insertTax.run(companyId, 'PPN-0', 'Bebas PPN (0%)', 0, 'OUTPUT', '2-1200');

  db.prepare(
    `INSERT OR IGNORE INTO customers (company_id, code, name, email, phone, segment, credit_limit, loyalty_points) VALUES (?, 'CUST-001', 'Pelanggan Umum / Walk-In', 'walkin@retail.id', '-', 'RETAIL', 0, 0)`,
  ).run(companyId);

  db.prepare(
    `INSERT INTO dashboard_configs (company_id, template_name, widgets_json) VALUES (?, 'Executive Default', ?)`,
  ).run(companyId, JSON.stringify(DEFAULT_DASHBOARD_WIDGETS));

  db.prepare(
    `INSERT INTO page_templates (company_id, brand_name, accent_color, sidebar_style, portal_sections_json) VALUES (?, 'AKUNTABLE ERP & POS', '#0F766E', 'COMPACT', ?)`,
  ).run(
    companyId,
    JSON.stringify([
      { id: 'hero', title: 'Portal Klien & Katalog Resmi', visible: true },
      { id: 'catalog', title: 'Daftar Produk & Harga Grosir', visible: true },
      { id: 'invoice_lookup', title: 'Cek Status Tagihan & Pengiriman', visible: true },
    ]),
  );

  if (options?.businessType === 'FNB_HOSPITALITY' && options.branchId) {
    seedFnbTablesForBranch(companyId, options.branchId);
  }
}

export function seedInitialData(): void {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM companies').get() as { cnt: number };
  if (existing.cnt > 0) return;

  withTransaction(() => {
    // 1. Companies
    const c1 = Number(
      db.prepare(`
        INSERT INTO companies (code, name, business_type, npwp, nib, address, currency, fiscal_year)
        VALUES ('NNU', 'PT Nusantara Niaga Utama', 'RETAIL_DISTRIBUTION', '01.345.678.9-012.000', '8120109283741', 'Jl. Jend. Sudirman Kav. 52, Jakarta Selatan', 'IDR', 2026)
      `).run().lastInsertRowid,
    );

    const c2 = Number(
      db.prepare(`
        INSERT INTO companies (code, name, business_type, npwp, nib, address, currency, fiscal_year)
        VALUES ('KMD', 'CV Karya Mandiri Digital', 'SERVICES_HARDWARE', '02.987.654.3-423.000', '9120201182934', 'Jl. Asia Afrika No. 114, Bandung', 'IDR', 2026)
      `).run().lastInsertRowid,
    );

    // 2. Branches & Warehouses
    const b1Jkt = Number(
      db.prepare(`INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, 'JKT-01', 'Cabang Jakarta Pusat', 'Jakarta', '021-5550101', 1)`).run(c1).lastInsertRowid,
    );
    const b1Sby = Number(
      db.prepare(`INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, 'SBY-01', 'Cabang Surabaya Timur', 'Surabaya', '031-5550202', 0)`).run(c1).lastInsertRowid,
    );
    const b2Bdg = Number(
      db.prepare(`INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, 'BDG-01', 'Cabang Bandung Utama', 'Bandung', '022-4200303', 1)`).run(c2).lastInsertRowid,
    );

    const w1Jkt = Number(
      db.prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, 'WH-JKT', 'Gudang Pusat Jakarta', 'Kawasan Industri Pulo Gadung')`).run(c1, b1Jkt).lastInsertRowid,
    );
    const w1Sby = Number(
      db.prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, 'WH-SBY', 'Gudang Rungkut Surabaya', 'Rungkut Industri Blok C4')`).run(c1, b1Sby).lastInsertRowid,
    );
    const w2Bdg = Number(
      db.prepare(`INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, 'WH-BDG', 'Gudang Dago Bandung', 'Jl. Ir. H. Juanda No. 88')`).run(c2, b2Bdg).lastInsertRowid,
    );

    // 3. Chart of Accounts for both companies
    const insertCoa = db.prepare(`INSERT INTO accounts (company_id, code, name, type, normal_balance, is_system) VALUES (?, ?, ?, ?, ?, ?)`);
    for (const cid of [c1, c2]) {
      for (const acc of DEFAULT_COA) {
        insertCoa.run(cid, acc.code, acc.name, acc.type, acc.normal, acc.sys);
      }
    }

    // 4. Tax Rates (Indonesia)
    const insertTax = db.prepare(`INSERT INTO tax_rates (company_id, code, name, rate_percent, direction, account_code, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)`);
    for (const cid of [c1, c2]) {
      insertTax.run(cid, 'PPN-11', 'PPN Keluaran 11%', 11, 'OUTPUT', '2-1200');
      insertTax.run(cid, 'PPN-IN-11', 'PPN Masukan 11%', 11, 'INPUT', '1-1400');
      insertTax.run(cid, 'PPH-21', 'PPh Pasal 21 Karyawan', 5, 'WITHHOLDING', '2-1300');
      insertTax.run(cid, 'PPH-23', 'PPh Pasal 23 Jasa (2%)', 2, 'WITHHOLDING', '2-1300');
      insertTax.run(cid, 'PPN-0', 'Bebas PPN (0%)', 0, 'OUTPUT', '2-1200');
    }

    // 5. Customers & Suppliers
    const cust1 = Number(db.prepare(`INSERT INTO customers (company_id, code, name, email, phone, segment, credit_limit, loyalty_points) VALUES (?, 'CUST-001', 'Pelanggan Umum / Walk-In', 'walkin@retail.id', '-', 'RETAIL', 0, 120)`).run(c1).lastInsertRowid);
    const cust2 = Number(db.prepare(`INSERT INTO customers (company_id, code, name, email, phone, segment, credit_limit, loyalty_points) VALUES (?, 'CUST-002', 'Kopi Kenangan Nusantara', 'purchasing@kopinusantara.id', '021-8891200', 'VIP_B2B', 100000000, 1450)`).run(c1).lastInsertRowid);
    const cust3 = Number(db.prepare(`INSERT INTO customers (company_id, code, name, email, phone, segment, credit_limit, loyalty_points) VALUES (?, 'CUST-003', 'Hotel Grand Melati', 'finance@grandmelati.co.id', '031-7712300', 'CORPORATE', 150000000, 890)`).run(c1).lastInsertRowid);
    const custC2 = Number(db.prepare(`INSERT INTO customers (company_id, code, name, email, phone, segment, credit_limit, loyalty_points) VALUES (?, 'CUST-101', 'PT Sinar Inovasi Bandung', 'ap@sinarinovasi.id', '022-889100', 'CORPORATE', 80000000, 420)`).run(c2).lastInsertRowid);

    const sup1 = Number(db.prepare(`INSERT INTO suppliers (company_id, code, name, email, phone, npwp, payment_terms_days) VALUES (?, 'SUP-001', 'PT Roastery Gayo Sejahtera', 'order@gayoroastery.co.id', '0643-21099', '03.111.222.3-101.000', 30)`).run(c1).lastInsertRowid);
    const sup2 = Number(db.prepare(`INSERT INTO suppliers (company_id, code, name, email, phone, npwp, payment_terms_days) VALUES (?, 'SUP-002', 'PT Mesin Kuliner Indonesia', 'sales@mesinkuliner.id', '021-6508821', '04.222.333.4-043.000', 14)`).run(c1).lastInsertRowid);
    db.prepare(`INSERT INTO suppliers (company_id, code, name, email, phone, npwp, payment_terms_days) VALUES (?, 'SUP-101', 'PT Distribusi Komponen Jaya', 'billing@komponenjaya.id', '021-6120099', '05.444.555.6-011.000', 30)`).run(c2);

    // 6. Products & Warehouse Stocks
    const productsC1 = [
      { sku: 'SKU-KP01', barcode: '8991001001', name: 'Kopi Arabika Gayo 250g', cat: 'Beverage', unit: 'PACK', cost: 65000, price: 115000, min: 15, qJkt: 85, qSby: 42 },
      { sku: 'SKU-KP02', barcode: '8991001002', name: 'Kopi Robusta Lampung 500g', cat: 'Beverage', unit: 'PACK', cost: 52000, price: 95000, min: 15, qJkt: 60, qSby: 35 },
      { sku: 'SKU-MC01', barcode: '8991002001', name: 'Mesin Espresso Barista Pro', cat: 'Equipment', unit: 'UNIT', cost: 4200000, price: 6450000, min: 3, qJkt: 8, qSby: 4 },
      { sku: 'SKU-GR01', barcode: '8991002002', name: 'Grinder Kopi Burr Digital', cat: 'Equipment', unit: 'UNIT', cost: 1350000, price: 2150000, min: 5, qJkt: 14, qSby: 7 },
      { sku: 'SKU-SY01', barcode: '8991003001', name: 'Sirup Hazelnut Premium 750ml', cat: 'Ingredients', unit: 'BTL', cost: 58000, price: 105000, min: 10, qJkt: 54, qSby: 28 },
      { sku: 'SKU-SY02', barcode: '8991003002', name: 'Sirup Caramel Salted 750ml', cat: 'Ingredients', unit: 'BTL', cost: 58000, price: 105000, min: 10, qJkt: 40, qSby: 20 },
      { sku: 'SKU-CP01', barcode: '8991004001', name: 'Paper Cup Double Wall 12oz (50pcs)', cat: 'Packaging', unit: 'SLEEVE', cost: 28000, price: 48000, min: 20, qJkt: 120, qSby: 65 },
      { sku: 'SKU-BN01', barcode: '8991005001', name: 'Green Bean Arabika Mentah 1kg (Bahan Baku)', cat: 'Raw Material', unit: 'KG', cost: 85000, price: 130000, min: 20, qJkt: 100, qSby: 30 },
    ];

    const prodIdsC1: Record<string, number> = {};
    for (const p of productsC1) {
      const pid = Number(
        db.prepare(`INSERT INTO products (company_id, sku, barcode, name, category, unit, avg_cost, sell_price, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(c1, p.sku, p.barcode, p.name, p.cat, p.unit, p.cost, p.price, p.min).lastInsertRowid,
      );
      prodIdsC1[p.sku] = pid;
      db.prepare(`INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)`).run(w1Jkt, pid, p.qJkt);
      db.prepare(`INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)`).run(w1Sby, pid, p.qSby);
    }

    const productsC2 = [
      { sku: 'IT-POS01', barcode: '8992001001', name: 'Terminal Kasir Touchscreen 15.6"', cat: 'Hardware', unit: 'UNIT', cost: 3400000, price: 4950000, min: 3, q: 12 },
      { sku: 'IT-PRT01', barcode: '8992001002', name: 'Thermal Receipt Printer 80mm USB+LAN', cat: 'Hardware', unit: 'UNIT', cost: 680000, price: 1150000, min: 5, q: 24 },
      { sku: 'IT-SCN01', barcode: '8992001003', name: 'Barcode Scanner Wireless 2D QR', cat: 'Hardware', unit: 'UNIT', cost: 420000, price: 750000, min: 5, q: 19 },
    ];
    for (const p of productsC2) {
      const pid = Number(
        db.prepare(`INSERT INTO products (company_id, sku, barcode, name, category, unit, avg_cost, sell_price, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(c2, p.sku, p.barcode, p.name, p.cat, p.unit, p.cost, p.price, p.min).lastInsertRowid,
      );
      db.prepare(`INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, ?)`).run(w2Bdg, pid, p.q);
    }

    // 7. Balanced Opening Balances & Initial Posted Transactions (Company 1)
    // Compute total inventory value for C1 so Inventory GL matches physical stock valuation!
    let c1InvValue = 0;
    for (const p of productsC1) {
      c1InvValue += p.cost * (p.qJkt + p.qSby);
    }
    const c1CashInit = 125000000;
    const c1BankInit = 380000000;
    const c1AssetInit = 96000000;
    const c1EquityInit = c1CashInit + c1BankInit + c1InvValue + c1AssetInit;

    postJournalInternal({
      companyId: c1,
      branchId: b1Jkt,
      journalNo: 'JV-2026-0001',
      journalDate: '2026-11-01',
      sourceType: 'OPENING_BALANCE',
      description: 'Saldo Awal Neraca Tahun Buku 2026 PT Nusantara Niaga Utama',
      lines: [
        { accountCode: '1-1000', debit: c1CashInit, credit: 0, memo: 'Saldo Awal Kas' },
        { accountCode: '1-1100', debit: c1BankInit, credit: 0, memo: 'Saldo Awal Bank BCA' },
        { accountCode: '1-1300', debit: c1InvValue, credit: 0, memo: 'Saldo Awal Persediaan Multi-Gudang' },
        { accountCode: '1-2100', debit: c1AssetInit, credit: 0, memo: 'Saldo Awal Aset Tetap' },
        { accountCode: '3-1000', debit: 0, credit: c1EquityInit, memo: 'Modal Disetor Pemilik' },
      ],
    });

    // Opening balance for Company 2
    let c2InvValue = 0;
    for (const p of productsC2) {
      c2InvValue += p.cost * p.q;
    }
    const c2Cash = 45000000;
    const c2Bank = 160000000;
    postJournalInternal({
      companyId: c2,
      branchId: b2Bdg,
      journalNo: 'JV-2026-0001',
      journalDate: '2026-11-01',
      sourceType: 'OPENING_BALANCE',
      description: 'Saldo Awal Neraca CV Karya Mandiri Digital',
      lines: [
        { accountCode: '1-1000', debit: c2Cash, credit: 0 },
        { accountCode: '1-1100', debit: c2Bank, credit: 0 },
        { accountCode: '1-1300', debit: c2InvValue, credit: 0 },
        { accountCode: '3-1000', debit: 0, credit: c2Cash + c2Bank + c2InvValue },
      ],
    });

    // Seed 2 realistic historical Sales Invoices & 1 Purchase Invoice for C1 so Dashboard/Reports have immediate live figures
    const jSales1 = postJournalInternal({
      companyId: c1,
      branchId: b1Jkt,
      journalNo: 'JV-2026-0002',
      journalDate: '2026-11-28',
      sourceType: 'SALES_INVOICE',
      description: 'Faktur Penjualan Kredit INV-2026-0001 (Kopi Kenangan Nusantara)',
      lines: [
        { accountCode: '1-1200', debit: 19203000, credit: 0, memo: 'Piutang Usaha INV-2026-0001' },
        { accountCode: '4-1000', debit: 0, credit: 17300000, memo: 'Penjualan INV-2026-0001' },
        { accountCode: '2-1200', debit: 0, credit: 1903000, memo: 'PPN Keluaran 11%' },
        { accountCode: '5-1000', debit: 11050000, credit: 0, memo: 'HPP INV-2026-0001' },
        { accountCode: '1-1300', debit: 0, credit: 11050000, memo: 'Persediaan Keluar' },
      ],
    });
    const si1 = Number(db.prepare(`
      INSERT INTO sales_invoices (company_id, branch_id, warehouse_id, customer_id, invoice_no, invoice_date, due_date, payment_type, subtotal, discount_amount, tax_rate, tax_amount, grand_total, paid_amount, status, journal_id)
      VALUES (?, ?, ?, ?, 'INV-2026-0001', '2026-11-28', '2026-12-28', 'CREDIT', 17300000, 0, 11, 1903000, 19203000, 5000000, 'PARTIAL', ?)
    `).run(c1, b1Jkt, w1Jkt, cust2, jSales1).lastInsertRowid);
    db.prepare(`INSERT INTO sales_invoice_details (sales_invoice_id, product_id, product_name, qty, unit_price, discount_pct, cost_price, line_total) VALUES (?, ?, 'Mesin Espresso Barista Pro', 2, 6450000, 0, 4200000, 12900000)`).run(si1, prodIdsC1['SKU-MC01']);
    db.prepare(`INSERT INTO sales_invoice_details (sales_invoice_id, product_id, product_name, qty, unit_price, discount_pct, cost_price, line_total) VALUES (?, ?, 'Grinder Kopi Burr Digital', 2, 2150000, 0, 1325000, 4300000)`).run(si1, prodIdsC1['SKU-GR01']);

    // Partial payment for INV-2026-0001
    postJournalInternal({
      companyId: c1,
      branchId: b1Jkt,
      journalNo: 'JV-2026-0003',
      journalDate: '2026-11-30',
      sourceType: 'AR_RECEIPT',
      description: 'Penerimaan Cicilan Piutang INV-2026-0001',
      lines: [
        { accountCode: '1-1100', debit: 5000000, credit: 0, memo: 'Transfer Masuk BCA' },
        { accountCode: '1-1200', debit: 0, credit: 5000000, memo: 'Pelunasan Sebagian Piutang' },
      ],
    });

    // Purchase Bill (Credit)
    const jPur1 = postJournalInternal({
      companyId: c1,
      branchId: b1Jkt,
      journalNo: 'JV-2026-0004',
      journalDate: '2026-11-29',
      sourceType: 'PURCHASE_INVOICE',
      description: 'Faktur Pembelian Kredit BILL-2026-0001 (PT Roastery Gayo Sejahtera)',
      lines: [
        { accountCode: '1-1300', debit: 9750000, credit: 0, memo: 'Persediaan Masuk BILL-2026-0001' },
        { accountCode: '1-1400', debit: 1072500, credit: 0, memo: 'PPN Masukan 11%' },
        { accountCode: '2-1100', debit: 0, credit: 10822500, memo: 'Utang Usaha PT Roastery Gayo' },
      ],
    });
    const pi1 = Number(db.prepare(`
      INSERT INTO purchase_invoices (company_id, branch_id, warehouse_id, supplier_id, bill_no, bill_date, due_date, payment_type, subtotal, tax_rate, tax_amount, grand_total, paid_amount, status, journal_id)
      VALUES (?, ?, ?, ?, 'BILL-2026-0001', '2026-11-29', '2026-12-29', 'CREDIT', 9750000, 11, 1072500, 10822500, 0, 'UNPAID', ?)
    `).run(c1, b1Jkt, w1Jkt, sup1, jPur1).lastInsertRowid);
    db.prepare(`INSERT INTO purchase_invoice_details (purchase_invoice_id, product_id, product_name, qty, unit_cost, line_total) VALUES (?, ?, 'Kopi Arabika Gayo 250g', 150, 65000, 9750000)`).run(pi1, prodIdsC1['SKU-KP01']);

    // Sample Operating Expense
    postJournalInternal({
      companyId: c1,
      branchId: b1Jkt,
      journalNo: 'JV-2026-0005',
      journalDate: '2026-12-01',
      sourceType: 'CASH_BANK',
      description: 'Pembayaran Listrik & Operasional Kantor Jakarta',
      lines: [
        { accountCode: '6-2000', debit: 2450000, credit: 0 },
        { accountCode: '1-1100', debit: 0, credit: 2450000 },
      ],
    });

    // Sample Sales Invoice for Company 2
    const jC2Sales = postJournalInternal({
      companyId: c2,
      branchId: b2Bdg,
      journalNo: 'JV-2026-0002',
      journalDate: '2026-12-01',
      sourceType: 'SALES_INVOICE',
      description: 'Faktur Penjualan INV-KMD-0001 (PT Sinar Inovasi Bandung)',
      lines: [
        { accountCode: '1-1100', debit: 13542000, credit: 0 },
        { accountCode: '4-1000', debit: 0, credit: 12200000 },
        { accountCode: '2-1200', debit: 0, credit: 1342000 },
        { accountCode: '5-1000', debit: 8160000, credit: 0 },
        { accountCode: '1-1300', debit: 0, credit: 8160000 },
      ],
    });
    db.prepare(`
      INSERT INTO sales_invoices (company_id, branch_id, warehouse_id, customer_id, invoice_no, invoice_date, due_date, payment_type, subtotal, discount_amount, tax_rate, tax_amount, grand_total, paid_amount, status, journal_id)
      VALUES (?, ?, ?, ?, 'INV-KMD-0001', '2026-12-01', '2026-12-01', 'CASH', 12200000, 0, 11, 1342000, 13542000, 13542000, 'PAID', ?)
    `).run(c2, b2Bdg, w2Bdg, custC2, jC2Sales);

    // 8. Fixed Assets
    db.prepare(`INSERT INTO fixed_assets (company_id, asset_code, name, category, acquisition_date, acquisition_cost, useful_life_months, accumulated_dep, method) VALUES (?, 'FA-001', 'Mesin Roaster Kopi Kapasitas 15kg', 'Mesin Produksi', '2026-01-15', 72000000, 60, 12000000, 'STRAIGHT_LINE')`).run(c1);
    db.prepare(`INSERT INTO fixed_assets (company_id, asset_code, name, category, acquisition_date, acquisition_cost, useful_life_months, accumulated_dep, method) VALUES (?, 'FA-002', 'Perangkat POS & Server Cabang', 'Peralatan IT', '2026-03-01', 24000000, 48, 4500000, 'STRAIGHT_LINE')`).run(c1);

    // 9. Manufacturing BOM
    db.prepare(`
      INSERT INTO boms (company_id, bom_code, name, finished_product_id, output_qty, labor_cost, overhead_cost, materials_json)
      VALUES (?, 'BOM-GAYO-250', 'Produksi Kemasan Kopi Arabika Gayo 250g (Batch 4 Pack)', ?, 4, 20000, 15000, ?)
    `).run(
      c1,
      prodIdsC1['SKU-KP01'],
      JSON.stringify([
        { productId: prodIdsC1['SKU-BN01'], productName: 'Green Bean Arabika Mentah 1kg (Bahan Baku)', qty: 1.2 },
      ]),
    );

    // 10. Employees
    db.prepare(`INSERT INTO employees (company_id, branch_id, nik, name, department, position, base_salary, allowance) VALUES (?, ?, 'EMP-001', 'Rina Wijaya', 'Finance & Accounting', 'Senior Accountant', 9500000, 1500000)`).run(c1, b1Jkt);
    db.prepare(`INSERT INTO employees (company_id, branch_id, nik, name, department, position, base_salary, allowance) VALUES (?, ?, 'EMP-002', 'Budi Santoso', 'Retail Operations', 'Head Cashier Jakarta', 6200000, 800000)`).run(c1, b1Jkt);
    db.prepare(`INSERT INTO employees (company_id, branch_id, nik, name, department, position, base_salary, allowance) VALUES (?, ?, 'EMP-003', 'Dian Pratama', 'Warehouse & Logistics', 'Warehouse Supervisor', 6800000, 1000000)`).run(c1, b1Sby);

    // 11. Custom Forms & Custom Tables Metadata
    db.prepare(`
      INSERT INTO custom_forms (company_id, slug, title, description, version, fields_json)
      VALUES (?, 'qc-penerimaan-gudang', 'Formulir Inspeksi QC Barang Masuk', 'Checklist kualitas barang dari pemasok sebelum masuk stok siap jual.', 1, ?)
    `).run(
      c1,
      JSON.stringify([
        { id: 'f1', key: 'supplier_name', label: 'Nama Pemasok', type: 'text', required: true, placeholder: 'PT Roastery Gayo' },
        { id: 'f2', key: 'batch_no', label: 'Nomor Batch / Lot', type: 'auto_number', required: true, defaultValue: 'QC-2026-AUTO' },
        { id: 'f3', key: 'qty_checked', label: 'Jumlah Sampel Diperiksa', type: 'number', required: true },
        { id: 'f4', key: 'condition_grade', label: 'Hasil Inspeksi Kualitas', type: 'dropdown', required: true, options: ['Lulus Standar (Grade A)', 'Lulus Bersyarat (Grade B)', 'Retur ke Pemasok'] },
        { id: 'f5', key: 'approved_qc', label: 'Disetujui Kepala Gudang', type: 'checkbox', required: false },
      ]),
    );

    db.prepare(`
      INSERT INTO custom_tables_metadata (company_id, table_name, display_name, columns_json, rows_json)
      VALUES (?, 'ext_delivery_fleet', 'Armada Pengiriman Cabang', ?, ?)
    `).run(
      c1,
      JSON.stringify([
        { name: 'plate_no', type: 'VARCHAR(16)', nullable: false, unique: true },
        { name: 'driver_name', type: 'VARCHAR(80)', nullable: false, unique: false },
        { name: 'capacity_kg', type: 'INT', nullable: false, unique: false },
        { name: 'status', type: 'VARCHAR(24)', nullable: false, unique: false },
      ]),
      JSON.stringify([
        { plate_no: 'B 9120 AKU', driver_name: 'Hendra Gunawan', capacity_kg: 1500, status: 'AVAILABLE' },
        { plate_no: 'L 8842 SBY', driver_name: 'Agus Setiawan', capacity_kg: 1200, status: 'ON_ROUTE' },
      ]),
    );

    // 12. Workflow Definitions & Sample Approval
    const wf1 = Number(db.prepare(`
      INSERT INTO workflow_definitions (company_id, name, module, threshold_amount, approver_roles_json)
      VALUES (?, 'Approval Pembelian > Rp 10 Juta', 'PURCHASING', 10000000, ?)
    `).run(c1, JSON.stringify(['FINANCE', 'DIREKTUR'])).lastInsertRowid);
    db.prepare(`
      INSERT INTO approval_requests (company_id, workflow_id, module, doc_no, amount, requester, status, decision_note)
      VALUES (?, ?, 'PURCHASING', 'PO-2026-0014', 18500000, 'Purchasing Team', 'PENDING', 'Menunggu persetujuan Finance & Direktur')
    `).run(c1, wf1);

    // 13. Dashboard Config & Page Branding Templates
    const defaultWidgets = [
      { id: 'kpi_grid', title: 'Ringkasan Eksekutif Keuangan', size: 'full', visible: true },
      { id: 'cashflow_chart', title: 'Grafik Penjualan, HPP & Laba Bersih', size: 'half', visible: true },
      { id: 'branch_perf', title: 'Performa Cabang & Saldo Kas/Bank', size: 'half', visible: true },
      { id: 'top_products', title: 'Produk Terlaris & Status Stok', size: 'half', visible: true },
      { id: 'recent_journals', title: 'Jurnal & Transaksi Terbaru', size: 'half', visible: true },
    ];
    for (const cid of [c1, c2]) {
      db.prepare(`INSERT INTO dashboard_configs (company_id, template_name, widgets_json) VALUES (?, 'Executive Default', ?)`).run(cid, JSON.stringify(defaultWidgets));
      db.prepare(`INSERT INTO page_templates (company_id, brand_name, accent_color, sidebar_style, portal_sections_json) VALUES (?, 'AKUNTABLE ERP & POS', '#0F766E', 'COMPACT', ?)`).run(
        cid,
        JSON.stringify([
          { id: 'hero', title: 'Portal Klien & Katalog Resmi', visible: true },
          { id: 'catalog', title: 'Daftar Produk & Harga Grosir', visible: true },
          { id: 'invoice_lookup', title: 'Cek Status Tagihan & Pengiriman', visible: true },
        ]),
      );
    }

    // 14. Initial Sync Logs (Google Sheets Hybrid Middleware)
    db.prepare(`
      INSERT INTO sync_logs (company_id, sync_id, domain, direction, version, status, records_count, conflict_policy, payload_hash, note)
      VALUES (?, 'SYNC-INIT-001', 'COA_MASTER', 'PUSH_TO_SHEETS', 1, 'SUCCESS', 20, 'MYSQL_MASTER_WINS', ?, 'Sinkronisasi awal Chart of Accounts ke AKUNTABLE_02_MASTER_DATA_SYNC')
    `).run(c1, crypto.createHash('sha256').update('COA_INIT').digest('hex'));
    db.prepare(`
      INSERT INTO sync_logs (company_id, sync_id, domain, direction, version, status, records_count, conflict_policy, payload_hash, note)
      VALUES (?, 'SYNC-INIT-002', 'PRODUCTS_CATALOG', 'BIDIRECTIONAL', 1, 'SUCCESS', 8, 'MYSQL_MASTER_WINS', ?, 'Sinkronisasi katalog produk & harga jual bertingkat')
    `).run(c1, crypto.createHash('sha256').update('PROD_INIT').digest('hex'));

    // 15. Open POS Session on JKT-01
    db.prepare(`
      INSERT INTO pos_sessions (company_id, branch_id, warehouse_id, terminal_code, opening_cash, expected_cash, status)
      VALUES (?, ?, ?, 'POS-JKT-01', 1000000, 1000000, 'OPEN')
    `).run(c1, b1Jkt, w1Jkt);

    // 16. F&B Starter Tables & Active Kitchen Order for NNU
    seedFnbTablesForBranch(c1, b1Jkt);
    const t2Row = db
      .prepare(`SELECT id FROM fnb_tables WHERE company_id = ? AND branch_id = ? AND table_code = 'T-02'`)
      .get(c1, b1Jkt) as { id: number } | undefined;
    if (t2Row) {
      db.prepare(`UPDATE fnb_tables SET status = 'OCCUPIED' WHERE id = ?`).run(t2Row.id);
      const ordId = Number(
        db.prepare(`
          INSERT INTO fnb_orders (company_id, branch_id, warehouse_id, table_id, order_no, order_type, customer_name, guest_count, kitchen_status, payment_status, subtotal, service_charge_pct, service_charge, tax_rate, tax_amount, grand_total, notes)
          VALUES (?, ?, ?, ?, 'FNB-202612-0001', 'DINE_IN', 'Meja T-02 · Bapak Hendra', 3, 'PREPARING', 'UNPAID', 325000, 5, 16250, 10, 34125, 375375, 'Seduh manual V60 + Less Sugar')
        `).run(c1, b1Jkt, w1Jkt, t2Row.id).lastInsertRowid,
      );
      db.prepare(`
        INSERT INTO fnb_order_items (fnb_order_id, product_id, product_name, qty, unit_price, cost_price, line_total, kitchen_note)
        VALUES (?, ?, 'Kopi Arabika Gayo 250g', 2, 115000, 65000, 230000, 'Giling halus')
      `).run(ordId, prodIdsC1['SKU-KP01']);
      db.prepare(`
        INSERT INTO fnb_order_items (fnb_order_id, product_id, product_name, qty, unit_price, cost_price, line_total, kitchen_note)
        VALUES (?, ?, 'Kopi Robusta Lampung 500g', 1, 95000, 52000, 95000, 'Normal')
      `).run(ordId, prodIdsC1['SKU-KP02']);
    }

    // 17. Seed starter F&B Menu with Complete Recipe Composition linked to Inventory
    const latteHpp = 9493.33;
    const latteId = Number(
      db.prepare(`
        INSERT INTO products (company_id, sku, barcode, name, category, unit, avg_cost, sell_price, min_stock, is_service)
        VALUES (?, 'MENU-CS01', 'MENU-CS01', 'Es Kopi Susu Salted Caramel', 'Coffee & Espresso', 'CUP', ?, 28000, 0, 1)
      `).run(c1, latteHpp).lastInsertRowid,
    );
    db.prepare(`INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, 0)`).run(w1Jkt, latteId);
    db.prepare(`INSERT INTO stocks (warehouse_id, product_id, qty_on_hand) VALUES (?, ?, 0)`).run(w1Sby, latteId);

    const recId = Number(
      db.prepare(`
        INSERT INTO fnb_recipes (company_id, product_id, yield_qty, labor_cost, overhead_cost, target_food_cost_pct, total_hpp, hpp_per_unit, notes)
        VALUES (?, ?, 1, 0, 500, 35, ?, ?, 'Resep standar 1 cup 12oz terhubung ke stok bahan & kemasan')
      `).run(c1, latteId, latteHpp, latteHpp).lastInsertRowid,
    );
    const insRecItem = db.prepare(`
      INSERT INTO fnb_recipe_items (recipe_id, ingredient_role, source_type, product_id, item_name, stock_unit, usage_qty, usage_unit, conversion_rate, unit_stock_cost, line_cost)
      VALUES (?, ?, 'INVENTORY', ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insRecItem.run(recId, 'MAIN', prodIdsC1['SKU-KP01'], 'Kopi Arabika Gayo 250g', 'PACK', 25, 'gram', 250, 65000, 6500);
    insRecItem.run(recId, 'SUPPORTING', prodIdsC1['SKU-SY02'], 'Sirup Caramel Salted 750ml', 'BTL', 25, 'ml', 750, 58000, 1933.33);
    insRecItem.run(recId, 'PACKAGING', prodIdsC1['SKU-CP01'], 'Paper Cup Double Wall 12oz (50pcs)', 'SLEEVE', 1, 'pcs', 50, 28000, 560);
  });
}

/**
 * Purges all transactional, master, inventory, F&B, asset, HR, builder, and sync records
 * of a single company back to zero while preserving its company/branch/warehouse/COA structure.
 */
export function purgeCompanyDataInternal(companyId: number): void {
  db.prepare(`DELETE FROM fnb_order_items WHERE fnb_order_id IN (SELECT id FROM fnb_orders WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM fnb_orders WHERE company_id = ?`).run(companyId);
  db.prepare(`UPDATE fnb_tables SET status = 'AVAILABLE' WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM fnb_recipe_items WHERE recipe_id IN (SELECT id FROM fnb_recipes WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM fnb_recipes WHERE company_id = ?`).run(companyId);

  db.prepare(`DELETE FROM pos_transaction_details WHERE pos_transaction_id IN (SELECT id FROM pos_transactions WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM pos_transactions WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM pos_sessions WHERE company_id = ?`).run(companyId);

  db.prepare(`DELETE FROM sales_invoice_details WHERE sales_invoice_id IN (SELECT id FROM sales_invoices WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM sales_invoices WHERE company_id = ?`).run(companyId);

  db.prepare(`DELETE FROM purchase_invoice_details WHERE purchase_invoice_id IN (SELECT id FROM purchase_invoices WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM purchase_invoices WHERE company_id = ?`).run(companyId);

  db.prepare(`DELETE FROM production_orders WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM boms WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM cash_bank_transactions WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM payroll_runs WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM employees WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM fixed_assets WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM stock_movements WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM stocks WHERE product_id IN (SELECT id FROM products WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM products WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM customers WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM suppliers WHERE company_id = ?`).run(companyId);

  db.prepare(`DELETE FROM journal_details WHERE journal_id IN (SELECT id FROM journals WHERE company_id = ?)`).run(companyId);
  db.prepare(`DELETE FROM journals WHERE company_id = ?`).run(companyId);

  db.prepare(`DELETE FROM custom_form_entries WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM custom_forms WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM custom_tables_metadata WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM approval_requests WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM workflow_definitions WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM sync_logs WHERE company_id = ?`).run(companyId);
  db.prepare(`DELETE FROM audit_logs WHERE company_id = ?`).run(companyId);

  // Re-create default Walk-In customer so POS remains ready
  db.prepare(
    `INSERT OR IGNORE INTO customers (company_id, code, name, email, phone, segment, credit_limit, loyalty_points) VALUES (?, 'CUST-001', 'Pelanggan Umum / Walk-In', 'walkin@retail.id', '-', 'RETAIL', 0, 0)`,
  ).run(companyId);
}

/**
 * Resets the entire application database to zero (all transactions, demo companies,
 * master data, and non-superadmin users wiped) and provisions 1 clean empty company.
 */
export function resetApplicationToZeroInternal(options: {
  actorUserId: number;
  actorEmail: string;
  ownerUserId?: number | null;
  companyCode?: string;
  companyName?: string;
  businessType?: string;
}): { companyId: number; branchId: number; warehouseId: number; companyCode: string; companyName: string } {
  const cleanCodeBase =
    String(options.companyCode || 'UTAMA')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 20) || 'UTAMA';
  const cleanName = String(options.companyName || 'Perusahaan Utama').trim() || 'Perusahaan Utama';
  const cleanBiz = String(options.businessType || 'RETAIL_DISTRIBUTION').trim().toUpperCase();

  const targetOwnerId = options.ownerUserId && options.ownerUserId > 0 ? options.ownerUserId : null;

  if (targetOwnerId) {
    // Owner-scoped reset: delete ONLY companies owned by targetOwnerId and staff belonging solely to targetOwnerId
    const ownedCompanies = db
      .prepare('SELECT id FROM companies WHERE owner_user_id = ?')
      .all(targetOwnerId) as Array<{ id: number }>;

    for (const c of ownedCompanies) {
      purgeCompanyDataInternal(c.id);
    }

    const ownedIds = ownedCompanies.map((c) => c.id);
    if (ownedIds.length > 0) {
      const ph = ownedIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM fnb_tables WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM tax_rates WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM accounts WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM dashboard_configs WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM page_templates WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM user_companies WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`UPDATE users SET company_id = NULL, branch_id = NULL WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM audit_logs WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM warehouses WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM branches WHERE company_id IN (${ph})`).run(...ownedIds);
      db.prepare(`DELETE FROM companies WHERE id IN (${ph})`).run(...ownedIds);
    }

    // Remove staff users created under this owner while keeping the owner account itself & other owners untouched
    db.prepare(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE owner_user_id = ? AND id != ?)`).run(
      targetOwnerId,
      targetOwnerId,
    );
    db.prepare(`DELETE FROM users WHERE owner_user_id = ? AND id != ?`).run(targetOwnerId, targetOwnerId);

    // Ensure company code is unique across remaining companies owned by other owners
    let cleanCode = cleanCodeBase;
    if (db.prepare('SELECT id FROM companies WHERE code = ?').get(cleanCode)) {
      cleanCode = `${cleanCodeBase.slice(0, 14)}-${targetOwnerId}`;
    }

    const companyId = Number(
      db
        .prepare(
          `INSERT INTO companies (code, name, business_type, currency, fiscal_year, owner_user_id) VALUES (?, ?, ?, 'IDR', ?, ?)`,
        )
        .run(cleanCode, cleanName, cleanBiz, new Date().getFullYear(), targetOwnerId).lastInsertRowid,
    );
    const branchId = Number(
      db
        .prepare(
          `INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, ?, 'Kantor Pusat', 'Jakarta', '', 1)`,
        )
        .run(companyId, `${cleanCode}-01`).lastInsertRowid,
    );
    const warehouseId = Number(
      db
        .prepare(
          `INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, ?, 'Gudang Utama', '')`,
        )
        .run(companyId, branchId, `WH-${cleanCode}`).lastInsertRowid,
    );

    bootstrapCompanyDefaults(companyId, { businessType: cleanBiz, branchId });

    db.prepare(`UPDATE users SET company_id = ?, branch_id = ? WHERE id = ?`).run(companyId, branchId, targetOwnerId);
    db.prepare(`INSERT OR IGNORE INTO user_companies (user_id, company_id) VALUES (?, ?)`).run(targetOwnerId, companyId);

    recordAudit({
      companyId,
      userId: options.actorUserId,
      userEmail: options.actorEmail,
      action: 'APP_RESET_ZERO',
      entityType: 'system',
      entityId: companyId,
      summary: `Reset ruang kerja owner ke nol. Entitas awal baru: ${cleanCode} · ${cleanName}`,
    });

    return { companyId, branchId, warehouseId, companyCode: cleanCode, companyName: cleanName };
  }

  // Legacy full-system reset when no specific owner scope is active
  const allCompanies = db.prepare('SELECT id FROM companies').all() as Array<{ id: number }>;
  for (const c of allCompanies) {
    purgeCompanyDataInternal(c.id);
  }

  db.exec(`
    DELETE FROM fnb_tables;
    DELETE FROM tax_rates;
    DELETE FROM accounts;
    DELETE FROM dashboard_configs;
    DELETE FROM page_templates;
    DELETE FROM user_companies;
    UPDATE users SET company_id = NULL, branch_id = NULL;
    DELETE FROM audit_logs;
    DELETE FROM warehouses;
    DELETE FROM branches;
    DELETE FROM companies;
  `);

  db.prepare(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role != 'SUPERADMIN')`).run();
  db.prepare(`DELETE FROM users WHERE role != 'SUPERADMIN'`).run();

  const companyId = Number(
    db
      .prepare(
        `INSERT INTO companies (code, name, business_type, currency, fiscal_year) VALUES (?, ?, ?, 'IDR', ?)`,
      )
      .run(cleanCodeBase, cleanName, cleanBiz, new Date().getFullYear()).lastInsertRowid,
  );
  const branchId = Number(
    db
      .prepare(
        `INSERT INTO branches (company_id, code, name, city, phone, is_hq) VALUES (?, ?, 'Kantor Pusat', 'Jakarta', '', 1)`,
      )
      .run(companyId, `${cleanCodeBase}-01`).lastInsertRowid,
  );
  const warehouseId = Number(
    db
      .prepare(
        `INSERT INTO warehouses (company_id, branch_id, code, name, address) VALUES (?, ?, ?, 'Gudang Utama', '')`,
      )
      .run(companyId, branchId, `WH-${cleanCodeBase}`).lastInsertRowid,
  );

  bootstrapCompanyDefaults(companyId, { businessType: cleanBiz, branchId });

  db.prepare(`UPDATE users SET company_id = ?, branch_id = ?`).run(companyId, branchId);
  db.exec(`INSERT OR IGNORE INTO user_companies (user_id, company_id) SELECT id, ${companyId} FROM users`);

  recordAudit({
    companyId,
    userId: options.actorUserId,
    userEmail: options.actorEmail,
    action: 'APP_RESET_ZERO',
    entityType: 'system',
    entityId: companyId,
    summary: `Reset aplikasi ke nol. Entitas awal baru: ${cleanCodeBase} · ${cleanName}`,
  });

  return { companyId, branchId, warehouseId, companyCode: cleanCodeBase, companyName: cleanName };
}

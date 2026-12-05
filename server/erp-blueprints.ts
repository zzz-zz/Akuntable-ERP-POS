export const ERP_ARCHITECTURE_LAYERS = [
  {
    layer: '01. Presentation & Multi-Experience Frontend',
    components: ['Web ERP Console (React + Tailwind PWA)', 'Touchscreen POS Terminal (Offline Queue Ready)', 'Public Portal & Page Builder Output', 'Admin & Security Console'],
    responsibility: 'Responsive UI, client-side validation, state hydration, thermal receipt printing, keyboard shortcuts, and Bearer session management.',
  },
  {
    layer: '02. API Gateway & Security Middleware',
    components: ['Express REST API / PHP 8.2+ Compatible Endpoints', 'HMAC / JWT Bearer Auth + RBAC Guard', 'Rate Limiter & Input Sanitizer', 'Audit Trail Interceptor'],
    responsibility: 'Authenticates every request, enforces role & company/branch scoping, validates payloads, and logs immutable audit entries.',
  },
  {
    layer: '03. Domain Business & Accounting Core',
    components: ['Double-Entry Journal Engine', 'Moving Average & FIFO Valuation Engine', 'POS 7-Step Atomic Settlement', 'Configurable Indonesian Tax Engine (PPN/PPh)', 'Approval Workflow State Machine'],
    responsibility: 'Guarantees Debit === Credit on all posted journals, links Sales/Purchasing/POS/Manufacturing directly to GL and Inventory.',
  },
  {
    layer: '04. Primary Transactional Relational Database',
    components: ['ACID SQL Engine (SQLite Live / MySQL 8+ Production DDL)', '15 Normalized Table Domains (60+ Entities)', 'Foreign Keys, Indexes & Soft Deletes', 'Metadata-Driven Custom Forms & Tables'],
    responsibility: 'Single source of truth for atomic financial transactions, multi-company ledgers, stock movements, and metadata definitions.',
  },
  {
    layer: '05. Google Workspace Hybrid Sync Middleware',
    components: ['Google Apps Script (Code.gs) Webhook Bridge', 'Google Sheets Domain Spreadsheets', 'Google Drive Attachment Vault', 'Sync Queue (Sync ID, Version, Conflict Resolution, Retry)'],
    responsibility: 'Two-way controlled sync for master data, configuration, form templates, and executive reporting without replacing atomic SQL transactions.',
  },
];

export const ERD_DOMAINS = [
  {
    domain: '1. System & Security',
    tables: [
      { name: 'users', pk: 'id', fks: ['role_id'], columns: 'id, name, email, password_hash, role, branch_scope, is_active, created_at' },
      { name: 'roles & permissions', pk: 'id', fks: ['role_id, permission_id'], columns: 'id, code, name, module, action_scope' },
      { name: 'sessions & audit_logs', pk: 'id', fks: ['user_id, company_id'], columns: 'id, user_id, action, entity_type, entity_id, payload_json, created_at' },
    ],
  },
  {
    domain: '2. Company & Organization',
    tables: [
      { name: 'companies', pk: 'id', fks: [], columns: 'id, code, name, npwp, nib, address, currency, fiscal_year_start' },
      { name: 'branches', pk: 'id', fks: ['company_id'], columns: 'id, company_id, code, name, city, phone, is_hq' },
      { name: 'warehouses', pk: 'id', fks: ['company_id, branch_id'], columns: 'id, company_id, branch_id, code, name, address' },
    ],
  },
  {
    domain: '3. Accounting Core',
    tables: [
      { name: 'accounts', pk: 'id', fks: ['company_id, parent_id'], columns: 'id, company_id, code, name, type, normal_balance, is_header' },
      { name: 'journals', pk: 'id', fks: ['company_id, branch_id, created_by'], columns: 'id, company_id, branch_id, journal_no, journal_date, source_type, source_id, status, total_debit, total_credit' },
      { name: 'journal_details', pk: 'id', fks: ['journal_id, account_id'], columns: 'id, journal_id, account_id, account_code, debit, credit, memo' },
    ],
  },
  {
    domain: '4. Sales & Receivables',
    tables: [
      { name: 'customers', pk: 'id', fks: ['company_id'], columns: 'id, company_id, code, name, email, phone, credit_limit, loyalty_points' },
      { name: 'sales_invoices', pk: 'id', fks: ['company_id, branch_id, customer_id, warehouse_id, journal_id'], columns: 'id, invoice_no, invoice_date, payment_type, subtotal, tax_amount, grand_total, paid_amount, status' },
      { name: 'sales_invoice_details', pk: 'id', fks: ['sales_invoice_id, product_id'], columns: 'id, sales_invoice_id, product_id, qty, unit_price, discount_pct, cost_price, line_total' },
    ],
  },
  {
    domain: '5. Purchasing & Payables',
    tables: [
      { name: 'suppliers', pk: 'id', fks: ['company_id'], columns: 'id, company_id, code, name, npwp, phone, payment_terms_days' },
      { name: 'purchase_invoices', pk: 'id', fks: ['company_id, branch_id, supplier_id, warehouse_id, journal_id'], columns: 'id, bill_no, bill_date, payment_type, subtotal, tax_amount, grand_total, paid_amount, status' },
      { name: 'purchase_invoice_details', pk: 'id', fks: ['purchase_invoice_id, product_id'], columns: 'id, purchase_invoice_id, product_id, qty, unit_cost, line_total' },
    ],
  },
  {
    domain: '6. Inventory & Warehousing',
    tables: [
      { name: 'products', pk: 'id', fks: ['company_id'], columns: 'id, company_id, sku, barcode, name, category, unit, avg_cost, sell_price, min_stock, is_service' },
      { name: 'stocks', pk: 'id', fks: ['warehouse_id, product_id'], columns: 'id, warehouse_id, product_id, qty_on_hand, qty_reserved, updated_at' },
      { name: 'stock_movements', pk: 'id', fks: ['company_id, warehouse_id, product_id'], columns: 'id, movement_type, ref_no, qty_delta, unit_cost, balance_after, created_at' },
    ],
  },
  {
    domain: '7. POS & Cashier Terminals',
    tables: [
      { name: 'pos_sessions', pk: 'id', fks: ['company_id, branch_id, user_id'], columns: 'id, terminal_code, opened_at, closed_at, opening_cash, closing_cash, expected_cash, status' },
      { name: 'pos_transactions', pk: 'id', fks: ['session_id, warehouse_id, journal_id'], columns: 'id, receipt_no, payment_method, subtotal, discount_amount, tax_amount, grand_total, cash_received, change_amount, status' },
      { name: 'pos_transaction_details', pk: 'id', fks: ['pos_transaction_id, product_id'], columns: 'id, pos_transaction_id, product_id, qty, unit_price, cost_price, line_total' },
    ],
  },
  {
    domain: '8. Cash & Bank / Finance',
    tables: [
      { name: 'cash_bank_transactions', pk: 'id', fks: ['company_id, branch_id, account_id, journal_id'], columns: 'id, trx_no, trx_date, trx_type, from_account_code, to_account_code, amount, memo' },
    ],
  },
  {
    domain: '9. Manufacturing',
    tables: [
      { name: 'bill_of_materials', pk: 'id', fks: ['company_id, finished_product_id'], columns: 'id, bom_code, finished_product_id, output_qty, labor_cost, overhead_cost' },
      { name: 'production_orders', pk: 'id', fks: ['company_id, warehouse_id, bom_id, journal_id'], columns: 'id, order_no, qty_planned, total_material_cost, total_cost, status' },
    ],
  },
  {
    domain: '10. Fixed Assets',
    tables: [
      { name: 'fixed_assets', pk: 'id', fks: ['company_id, asset_account_id'], columns: 'id, asset_code, name, category, acquisition_date, acquisition_cost, useful_life_months, accumulated_dep, net_book_value' },
    ],
  },
  {
    domain: '11. Taxation (Indonesia)',
    tables: [
      { name: 'tax_rates', pk: 'id', fks: ['company_id'], columns: 'id, code, name, rate_percent, direction, account_code, is_active, effective_date' },
    ],
  },
  {
    domain: '12. HRM & Payroll',
    tables: [
      { name: 'employees', pk: 'id', fks: ['company_id, branch_id'], columns: 'id, nik, name, department, position, base_salary, allowance, ptkp_status' },
      { name: 'payroll_runs', pk: 'id', fks: ['company_id, journal_id'], columns: 'id, period_month, total_gross, total_pph21, total_net, status' },
    ],
  },
  {
    domain: '13. Customization Engine',
    tables: [
      { name: 'custom_forms & custom_form_entries', pk: 'id', fks: ['company_id, form_id'], columns: 'id, slug, title, version, fields_json, entry_data_json, status' },
      { name: 'custom_tables_metadata', pk: 'id', fks: ['company_id'], columns: 'id, table_name, display_name, columns_json, rows_json' },
      { name: 'workflow_definitions & approval_requests', pk: 'id', fks: ['company_id'], columns: 'id, module, condition_field, threshold_amount, approver_roles_json, status' },
      { name: 'dashboard_configs & page_templates', pk: 'id', fks: ['company_id, user_id'], columns: 'id, widgets_json, branding_json, layout_mode' },
    ],
  },
  {
    domain: '14. Integration & Hybrid Sync',
    tables: [
      { name: 'sync_logs', pk: 'id', fks: ['company_id'], columns: 'id, sync_id, domain, direction, version, status, records_count, conflict_policy, payload_hash, synced_at' },
    ],
  },
];

export const GOOGLE_SHEETS_STRUCTURE = [
  {
    spreadsheet: 'AKUNTABLE_01_CONFIG_AND_METADATA',
    sheets: [
      { name: 'System_Config', columns: 'sync_id | company_code | config_key | config_value | version | updated_at', role: 'Pengaturan global, tarif pajak aktif, template nomor dokumen.' },
      { name: 'Custom_Forms_Meta', columns: 'sync_id | form_slug | title | fields_json | version | is_active', role: 'Backup & distribusi template Form Builder lintas cabang.' },
      { name: 'Workflow_Rules', columns: 'sync_id | rule_code | module | threshold_idr | approver_roles | version', role: 'Matriks persetujuan multi-level yang dapat diedit admin.' },
    ],
  },
  {
    spreadsheet: 'AKUNTABLE_02_MASTER_DATA_SYNC',
    sheets: [
      { name: 'COA_Master', columns: 'sync_id | company_code | account_code | account_name | type | normal_balance | version', role: 'Sinkronisasi dua arah Chart of Accounts.' },
      { name: 'Products_Catalog', columns: 'sync_id | sku | barcode | name | category | unit | avg_cost | sell_price | version', role: 'Import/export massal katalog produk & harga jual bertingkat.' },
      { name: 'Customers_Suppliers', columns: 'sync_id | partner_type | code | name | phone | npwp | credit_limit | version', role: 'Master pelanggan & pemasok terhubung dengan CRM Google Contacts.' },
    ],
  },
  {
    spreadsheet: 'AKUNTABLE_03_EXECUTIVE_REPORTS',
    sheets: [
      { name: 'Daily_POS_Summary', columns: 'sync_id | date | branch_code | trx_count | gross_sales | tax_ppn | cogs | net_margin', role: 'Ringkasan POS harian otomatis untuk dashboard Direksi di Google Sheets.' },
      { name: 'Trial_Balance_Snapshot', columns: 'sync_id | period | account_code | account_name | debit | credit | ending_balance', role: 'Snapshot Neraca Saldo berkala & rekonsiliasi auditor.' },
    ],
  },
];

export const MYSQL_8_MIGRATION_SQL = `-- AKUNTABLE ERP & POS — Production MySQL 8.0+ Migration Script
-- Charset: utf8mb4 | Engine: InnoDB (ACID Transactional)
CREATE DATABASE IF NOT EXISTS akuntable_erp CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE akuntable_erp;

CREATE TABLE companies (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  npwp VARCHAR(32) NULL,
  nib VARCHAR(32) NULL,
  address TEXT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'IDR',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE branches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(120) NOT NULL,
  city VARCHAR(80) NOT NULL,
  is_hq TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_branch_code (company_id, code),
  CONSTRAINT fk_branch_company FOREIGN KEY (company_id) REFERENCES companies(id)
) ENGINE=InnoDB;

CREATE TABLE warehouses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(120) NOT NULL,
  UNIQUE KEY uq_wh_code (company_id, code),
  CONSTRAINT fk_wh_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_wh_branch FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB;

CREATE TABLE accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(160) NOT NULL,
  type ENUM('ASSET','LIABILITY','EQUITY','REVENUE','COGS','EXPENSE') NOT NULL,
  normal_balance ENUM('DEBIT','CREDIT') NOT NULL,
  UNIQUE KEY uq_coa_code (company_id, code),
  CONSTRAINT fk_acc_company FOREIGN KEY (company_id) REFERENCES companies(id)
) ENGINE=InnoDB;

CREATE TABLE journals (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  journal_no VARCHAR(40) NOT NULL,
  journal_date DATE NOT NULL,
  source_type VARCHAR(32) NOT NULL,
  source_id BIGINT UNSIGNED NULL,
  description VARCHAR(255) NOT NULL,
  total_debit DECIMAL(18,2) NOT NULL,
  total_credit DECIMAL(18,2) NOT NULL,
  status ENUM('DRAFT','POSTED','REVERSED') NOT NULL DEFAULT 'POSTED',
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_journal_no (company_id, journal_no),
  INDEX idx_journal_date (company_id, journal_date),
  CONSTRAINT chk_journal_balanced CHECK (total_debit = total_credit AND total_debit > 0)
) ENGINE=InnoDB;

CREATE TABLE journal_details (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  journal_id BIGINT UNSIGNED NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  debit DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  credit DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  memo VARCHAR(255) NULL,
  CONSTRAINT fk_jd_journal FOREIGN KEY (journal_id) REFERENCES journals(id) ON DELETE CASCADE,
  CONSTRAINT fk_jd_account FOREIGN KEY (account_id) REFERENCES accounts(id)
) ENGINE=InnoDB;

CREATE TABLE products (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  sku VARCHAR(40) NOT NULL,
  barcode VARCHAR(64) NULL,
  name VARCHAR(180) NOT NULL,
  category VARCHAR(80) NOT NULL,
  unit VARCHAR(24) NOT NULL DEFAULT 'PCS',
  avg_cost DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  sell_price DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  min_stock DECIMAL(14,2) NOT NULL DEFAULT 5.00,
  UNIQUE KEY uq_sku (company_id, sku),
  INDEX idx_barcode (barcode)
) ENGINE=InnoDB;

CREATE TABLE stocks (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  warehouse_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  qty_on_hand DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  UNIQUE KEY uq_wh_prod (warehouse_id, product_id),
  CONSTRAINT fk_stk_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_stk_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB;

CREATE TABLE pos_transactions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  session_id BIGINT UNSIGNED NOT NULL,
  receipt_no VARCHAR(40) NOT NULL UNIQUE,
  payment_method ENUM('CASH','QRIS','TRANSFER','CARD','SPLIT') NOT NULL,
  subtotal DECIMAL(18,2) NOT NULL,
  discount_amount DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  tax_amount DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  grand_total DECIMAL(18,2) NOT NULL,
  journal_id BIGINT UNSIGNED NOT NULL,
  status ENUM('COMPLETED','VOIDED') NOT NULL DEFAULT 'COMPLETED',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE sync_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  company_id BIGINT UNSIGNED NOT NULL,
  sync_id VARCHAR(64) NOT NULL UNIQUE,
  domain VARCHAR(64) NOT NULL,
  direction ENUM('PUSH_TO_SHEETS','PULL_FROM_SHEETS','BIDIRECTIONAL') NOT NULL,
  version INT NOT NULL DEFAULT 1,
  status ENUM('SUCCESS','RETRYING','CONFLICT_RESOLVED','FAILED') NOT NULL,
  records_count INT NOT NULL DEFAULT 0,
  payload_hash CHAR(64) NOT NULL,
  synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;`;

export const GOOGLE_APPS_SCRIPT_CODE = `/**
 * AKUNTABLE ERP & POS — Google Apps Script Hybrid Sync Middleware (Code.gs)
 * Menghubungkan Google Sheets (Config, Master Data, Executive Snapshots)
 * dan Google Drive Attachments dengan REST API AKUNTABLE secara aman.
 */

const AKUNTABLE_CONFIG = {
  API_BASE_URL: PropertiesService.getScriptProperties().getProperty('AKUNTABLE_API_URL'),
  API_TOKEN: PropertiesService.getScriptProperties().getProperty('AKUNTABLE_SYNC_TOKEN'),
  SPREADSHEET_ID: SpreadsheetApp.getActiveSpreadsheet().getId(),
};

function syncMasterProductsFromERP() {
  const syncId = 'SYNC-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const response = UrlFetchApp.fetch(AKUNTABLE_CONFIG.API_BASE_URL + '/api/sync/export?domain=PRODUCTS', {
    method: 'get',
    headers: { 'Authorization': 'Bearer ' + AKUNTABLE_CONFIG.API_TOKEN },
    muteHttpExceptions: true
  });

  if (response.getResponseCode() !== 200) {
    logSyncResult(syncId, 'PRODUCTS', 'FAILED', 0, response.getContentText());
    throw new Error('ERP Sync failed: ' + response.getResponseCode());
  }

  const payload = JSON.parse(response.getContentText());
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Products_Catalog')
    || SpreadsheetApp.getActiveSpreadsheet().insertSheet('Products_Catalog');

  sheet.clearContents();
  const rows = [['sync_id', 'sku', 'barcode', 'name', 'category', 'unit', 'avg_cost', 'sell_price', 'version']];
  payload.records.forEach(item => {
    rows.push([syncId, item.sku, item.barcode, item.name, item.category, item.unit, item.avg_cost, item.sell_price, payload.version]);
  });

  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  logSyncResult(syncId, 'PRODUCTS', 'SUCCESS', payload.records.length, 'OK');
}

function logSyncResult(syncId, domain, status, count, note) {
  const logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Sync_Audit_Log')
    || SpreadsheetApp.getActiveSpreadsheet().insertSheet('Sync_Audit_Log');
  logSheet.appendRow([new Date().toISOString(), syncId, domain, status, count, note]);
}`;

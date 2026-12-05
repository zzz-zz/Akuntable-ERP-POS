export type ModuleKey =
  | 'dashboard'
  | 'pos'
  | 'fnb'
  | 'accounting'
  | 'sales'
  | 'purchasing'
  | 'inventory'
  | 'finance_ops'
  | 'builders'
  | 'architecture'
  | 'organization'
  | 'admin';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: string;
  ownerUserId?: number | null;
  primaryCompanyId?: number | null;
  companyIds?: number[];
}

export interface Company {
  id: number;
  code: string;
  name: string;
  business_type: string;
  npwp: string;
  nib: string;
  address: string;
  currency: string;
  fiscal_year: number;
}

export interface Branch {
  id: number;
  company_id: number;
  code: string;
  name: string;
  city: string;
  phone: string;
  is_hq: number;
}

export interface Warehouse {
  id: number;
  company_id: number;
  branch_id: number;
  code: string;
  name: string;
  address: string;
}

export interface TaxRate {
  id: number;
  company_id: number;
  code: string;
  name: string;
  rate_percent: number;
  direction: 'OUTPUT' | 'INPUT' | 'WITHHOLDING';
  account_code: string;
  is_active: number;
}

export interface DashboardWidgetConfig {
  id: string;
  title: string;
  size: 'half' | 'full';
  visible: boolean;
}

export interface Product {
  id: number;
  company_id: number;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  avg_cost: number;
  sell_price: number;
  min_stock: number;
  is_service: number;
  qty_on_hand?: number;
  totalQty?: number;
  valuation?: number;
  warehouseStocks?: Array<{ warehouse_id: number; warehouse_name: string; qty_on_hand: number }>;
}

export interface AccountRow {
  id: number;
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'COGS' | 'EXPENSE';
  normalBalance: 'DEBIT' | 'CREDIT';
  is_system: number;
  debitSum: number;
  creditSum: number;
}

export interface JournalLine {
  id: number;
  account_code: string;
  account_name: string;
  debit: number;
  credit: number;
  memo: string;
}

export interface JournalEntry {
  id: number;
  journal_no: string;
  journal_date: string;
  source_type: string;
  description: string;
  total_debit: number;
  total_credit: number;
  status: 'DRAFT' | 'POSTED' | 'REVERSED';
  is_validated?: number;
  validated_by?: string;
  validated_at?: string;
  branch_name?: string;
  lines: JournalLine[];
}

export interface CustomFieldDef {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'currency' | 'date' | 'dropdown' | 'checkbox' | 'auto_number';
  required: boolean;
  placeholder?: string;
  defaultValue?: string;
  options?: string[];
}

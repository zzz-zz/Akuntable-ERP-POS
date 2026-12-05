export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'COGS' | 'EXPENSE';

export interface JournalLineInput {
  accountCode: string;
  accountName?: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalValidationResult {
  valid: boolean;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  error?: string;
}

export function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function validateJournalBalance(lines: JournalLineInput[]): JournalValidationResult {
  if (!Array.isArray(lines) || lines.length < 2) {
    return {
      valid: false,
      totalDebit: 0,
      totalCredit: 0,
      difference: 0,
      error: 'Jurnal harus memiliki minimal 2 baris (debit dan kredit).',
    };
  }

  let totalDebit = 0;
  let totalCredit = 0;

  for (const line of lines) {
    const debit = roundMoney(line.debit || 0);
    const credit = roundMoney(line.credit || 0);
    if (debit < 0 || credit < 0) {
      return {
        valid: false,
        totalDebit: 0,
        totalCredit: 0,
        difference: 0,
        error: 'Nilai debit dan kredit tidak boleh negatif.',
      };
    }
    if (debit === 0 && credit === 0) {
      return {
        valid: false,
        totalDebit: 0,
        totalCredit: 0,
        difference: 0,
        error: 'Setiap baris jurnal harus memiliki nilai debit atau kredit lebih dari 0.',
      };
    }
    if (debit > 0 && credit > 0) {
      return {
        valid: false,
        totalDebit: 0,
        totalCredit: 0,
        difference: 0,
        error: 'Satu baris jurnal tidak boleh mengisi debit dan kredit secara bersamaan.',
      };
    }
    totalDebit = roundMoney(totalDebit + debit);
    totalCredit = roundMoney(totalCredit + credit);
  }

  const difference = roundMoney(Math.abs(totalDebit - totalCredit));
  if (totalDebit <= 0 || difference > 0.01) {
    return {
      valid: false,
      totalDebit,
      totalCredit,
      difference,
      error: `Jurnal tidak seimbang: Total Debit (${totalDebit}) ≠ Total Kredit (${totalCredit}).`,
    };
  }

  return {
    valid: true,
    totalDebit,
    totalCredit,
    difference: 0,
  };
}

export function calculateMovingAverageCost(
  currentQty: number,
  currentAvgCost: number,
  addedQty: number,
  unitPurchaseCost: number,
): number {
  const safeCurrentQty = Math.max(0, currentQty);
  const newTotalQty = safeCurrentQty + addedQty;
  if (newTotalQty <= 0) {
    return roundMoney(unitPurchaseCost);
  }
  const totalValue = safeCurrentQty * currentAvgCost + addedQty * unitPurchaseCost;
  return roundMoney(totalValue / newTotalQty);
}

export interface DocumentLineCalc {
  qty: number;
  unitPrice: number;
  discountPercent?: number;
  costPrice: number;
}

export interface DocumentTotals {
  subtotal: number;
  discountTotal: number;
  netSales: number;
  taxAmount: number;
  grandTotal: number;
  totalCogs: number;
}

export function calculateDocumentTotals(
  items: DocumentLineCalc[],
  headerDiscountAmount: number,
  taxRatePercent: number,
): DocumentTotals {
  let subtotal = 0;
  let itemDiscounts = 0;
  let totalCogs = 0;

  for (const item of items) {
    const lineGross = roundMoney(item.qty * item.unitPrice);
    const lineDisc = roundMoney(lineGross * ((item.discountPercent || 0) / 100));
    subtotal = roundMoney(subtotal + lineGross);
    itemDiscounts = roundMoney(itemDiscounts + lineDisc);
    totalCogs = roundMoney(totalCogs + item.qty * item.costPrice);
  }

  const discountTotal = roundMoney(itemDiscounts + Math.max(0, headerDiscountAmount || 0));
  const netSales = roundMoney(Math.max(0, subtotal - discountTotal));
  const taxAmount = roundMoney(netSales * (Math.max(0, taxRatePercent) / 100));
  const grandTotal = roundMoney(netSales + taxAmount);

  return {
    subtotal,
    discountTotal,
    netSales,
    taxAmount,
    grandTotal,
    totalCogs,
  };
}

export function buildSalesJournalLines(params: {
  settlementAccountCode: string; // e.g. 1-1000 Kas, 1-1100 Bank, or 1-1200 Piutang Usaha
  salesAccountCode?: string;
  taxOutputAccountCode?: string;
  cogsAccountCode?: string;
  inventoryAccountCode?: string;
  netSales: number;
  taxAmount: number;
  grandTotal: number;
  totalCogs: number;
  reference: string;
}): JournalLineInput[] {
  const lines: JournalLineInput[] = [];
  const salesCode = params.salesAccountCode || '4-1000';
  const taxCode = params.taxOutputAccountCode || '2-1200';
  const cogsCode = params.cogsAccountCode || '5-1000';
  const invCode = params.inventoryAccountCode || '1-1300';

  if (params.grandTotal > 0) {
    lines.push({
      accountCode: params.settlementAccountCode,
      debit: roundMoney(params.grandTotal),
      credit: 0,
      memo: `Penerimaan / Piutang ${params.reference}`,
    });
  }
  if (params.netSales > 0) {
    lines.push({
      accountCode: salesCode,
      debit: 0,
      credit: roundMoney(params.netSales),
      memo: `Pendapatan Penjualan ${params.reference}`,
    });
  }
  if (params.taxAmount > 0) {
    lines.push({
      accountCode: taxCode,
      debit: 0,
      credit: roundMoney(params.taxAmount),
      memo: `PPN Keluaran ${params.reference}`,
    });
  }
  if (params.totalCogs > 0) {
    lines.push({
      accountCode: cogsCode,
      debit: roundMoney(params.totalCogs),
      credit: 0,
      memo: `HPP ${params.reference}`,
    });
    lines.push({
      accountCode: invCode,
      debit: 0,
      credit: roundMoney(params.totalCogs),
      memo: `Pengurangan Persediaan ${params.reference}`,
    });
  }

  return lines;
}

export function buildPurchaseJournalLines(params: {
  settlementAccountCode: string; // 2-1100 Utang Usaha or 1-1000 Kas / 1-1100 Bank
  inventoryAccountCode?: string;
  taxInputAccountCode?: string;
  netPurchase: number;
  taxAmount: number;
  grandTotal: number;
  reference: string;
}): JournalLineInput[] {
  const lines: JournalLineInput[] = [];
  const invCode = params.inventoryAccountCode || '1-1300';
  const taxInCode = params.taxInputAccountCode || '1-1400';

  if (params.netPurchase > 0) {
    lines.push({
      accountCode: invCode,
      debit: roundMoney(params.netPurchase),
      credit: 0,
      memo: `Persediaan Masuk ${params.reference}`,
    });
  }
  if (params.taxAmount > 0) {
    lines.push({
      accountCode: taxInCode,
      debit: roundMoney(params.taxAmount),
      credit: 0,
      memo: `PPN Masukan ${params.reference}`,
    });
  }
  if (params.grandTotal > 0) {
    lines.push({
      accountCode: params.settlementAccountCode,
      debit: 0,
      credit: roundMoney(params.grandTotal),
      memo: `Utang / Pembayaran Pembelian ${params.reference}`,
    });
  }

  return lines;
}

export function buildFixedAssetAcquisitionLines(params: {
  assetAccountCode?: string;
  fundingAccountCode: string;
  acquisitionCost: number;
  reference: string;
}): JournalLineInput[] {
  const cost = roundMoney(params.acquisitionCost);
  return [
    {
      accountCode: params.assetAccountCode || '1-2100',
      debit: cost,
      credit: 0,
      memo: `Perolehan Aset Tetap ${params.reference}`,
    },
    {
      accountCode: params.fundingAccountCode,
      debit: 0,
      credit: cost,
      memo: `Pembayaran / Pendanaan Aset ${params.reference}`,
    },
  ];
}

export function buildFixedAssetDisposalLines(params: {
  acquisitionCost: number;
  accumulatedDep: number;
  disposalProceeds: number;
  proceedsAccountCode?: string;
  assetAccountCode?: string;
  accumDepAccountCode?: string;
  gainAccountCode?: string;
  lossAccountCode?: string;
  reference: string;
}): { lines: JournalLineInput[]; bookValue: number; gainOrLoss: number } {
  const cost = roundMoney(params.acquisitionCost);
  const accum = roundMoney(Math.min(cost, Math.max(0, params.accumulatedDep)));
  const proceeds = roundMoney(Math.max(0, params.disposalProceeds));
  const bookValue = roundMoney(cost - accum);
  const gainOrLoss = roundMoney(proceeds - bookValue);

  const lines: JournalLineInput[] = [];
  if (proceeds > 0) {
    lines.push({
      accountCode: params.proceedsAccountCode || '1-1100',
      debit: proceeds,
      credit: 0,
      memo: `Hasil Pelepasan Aset ${params.reference}`,
    });
  }
  if (accum > 0) {
    lines.push({
      accountCode: params.accumDepAccountCode || '1-2200',
      debit: accum,
      credit: 0,
      memo: `Penghapusan Akumulasi Penyusutan ${params.reference}`,
    });
  }
  if (gainOrLoss < -0.005) {
    lines.push({
      accountCode: params.lossAccountCode || '6-4000',
      debit: roundMoney(Math.abs(gainOrLoss)),
      credit: 0,
      memo: `Rugi Pelepasan / Penghapusan Aset ${params.reference}`,
    });
  }
  if (cost > 0) {
    lines.push({
      accountCode: params.assetAccountCode || '1-2100',
      debit: 0,
      credit: cost,
      memo: `Pengurangan Nilai Perolehan Aset ${params.reference}`,
    });
  }
  if (gainOrLoss > 0.005) {
    lines.push({
      accountCode: params.gainAccountCode || '4-2000',
      debit: 0,
      credit: gainOrLoss,
      memo: `Laba Pelepasan Aset ${params.reference}`,
    });
  }

  return { lines, bookValue, gainOrLoss };
}

export interface LedgerAccountRow {
  code: string;
  name: string;
  type: AccountType;
  normalBalance: 'DEBIT' | 'CREDIT';
  debitSum: number;
  creditSum: number;
}

export interface FinancialStatementSummary {
  revenue: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  assets: number;
  liabilities: number;
  equityWithNetProfit: number;
  isBalanceSheetBalanced: boolean;
  cashAndBankBalance: number;
  receivablesBalance: number;
  payablesBalance: number;
  inventoryBalance: number;
  taxInputBalance: number;
  fixedAssetsNetBalance: number;
}

export function computeFinancialStatements(accounts: LedgerAccountRow[]): FinancialStatementSummary {
  let revenue = 0;
  let cogs = 0;
  let expenses = 0;
  let assets = 0;
  let liabilities = 0;
  let baseEquity = 0;

  let cashAndBankBalance = 0;
  let receivablesBalance = 0;
  let payablesBalance = 0;
  let inventoryBalance = 0;
  let taxInputBalance = 0;
  let fixedAssetsNetBalance = 0;

  for (const acc of accounts) {
    const netDebit = roundMoney(acc.debitSum - acc.creditSum);
    const netCredit = roundMoney(acc.creditSum - acc.debitSum);

    switch (acc.type) {
      case 'ASSET':
        assets = roundMoney(assets + netDebit);
        if (acc.code.startsWith('1-10') || acc.code.startsWith('1-11')) {
          cashAndBankBalance = roundMoney(cashAndBankBalance + netDebit);
        } else if (acc.code.startsWith('1-12')) {
          receivablesBalance = roundMoney(receivablesBalance + netDebit);
        } else if (acc.code.startsWith('1-13')) {
          inventoryBalance = roundMoney(inventoryBalance + netDebit);
        } else if (acc.code.startsWith('1-14')) {
          taxInputBalance = roundMoney(taxInputBalance + netDebit);
        } else {
          fixedAssetsNetBalance = roundMoney(fixedAssetsNetBalance + netDebit);
        }
        break;
      case 'LIABILITY':
        liabilities = roundMoney(liabilities + netCredit);
        if (acc.code.startsWith('2-11')) {
          payablesBalance = roundMoney(payablesBalance + netCredit);
        }
        break;
      case 'EQUITY':
        baseEquity = roundMoney(baseEquity + netCredit);
        break;
      case 'REVENUE':
        revenue = roundMoney(revenue + netCredit);
        break;
      case 'COGS':
        cogs = roundMoney(cogs + netDebit);
        break;
      case 'EXPENSE':
        expenses = roundMoney(expenses + netDebit);
        break;
    }
  }

  const grossProfit = roundMoney(revenue - cogs);
  const netProfit = roundMoney(grossProfit - expenses);
  const equityWithNetProfit = roundMoney(baseEquity + netProfit);
  const isBalanceSheetBalanced = Math.abs(roundMoney(assets - (liabilities + equityWithNetProfit))) <= 1;

  return {
    revenue,
    cogs,
    grossProfit,
    expenses,
    netProfit,
    assets,
    liabilities,
    equityWithNetProfit,
    isBalanceSheetBalanced,
    cashAndBankBalance,
    receivablesBalance,
    payablesBalance,
    inventoryBalance,
    taxInputBalance,
    fixedAssetsNetBalance,
  };
}

export interface PeriodReportSnapshot {
  startDate: string;
  endDate: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  assets: number;
  liabilities: number;
  equityWithNetProfit: number;
  cashAndBankBalance: number;
  receivablesBalance: number;
  payablesBalance: number;
  inventoryBalance: number;
}

export interface ComparisonMetricRow {
  key: keyof Omit<PeriodReportSnapshot, 'startDate' | 'endDate'>;
  label: string;
  section: 'INCOME_STATEMENT' | 'BALANCE_SHEET';
  primaryValue: number;
  compareValue: number;
  diff: number;
  diffPct: number | null;
}

export interface FinancialComparisonResult {
  primaryPeriod: { startDate: string; endDate: string };
  comparePeriod: { startDate: string; endDate: string };
  rows: ComparisonMetricRow[];
}

export function buildFinancialComparison(
  primary: PeriodReportSnapshot,
  compare: PeriodReportSnapshot,
): FinancialComparisonResult {
  const specs: Array<{
    key: ComparisonMetricRow['key'];
    label: string;
    section: ComparisonMetricRow['section'];
  }> = [
    { key: 'revenue', label: 'Pendapatan Penjualan', section: 'INCOME_STATEMENT' },
    { key: 'cogs', label: 'Harga Pokok Penjualan (HPP)', section: 'INCOME_STATEMENT' },
    { key: 'grossProfit', label: 'Laba Kotor (Gross Profit)', section: 'INCOME_STATEMENT' },
    { key: 'expenses', label: 'Beban Operasional & Penyusutan', section: 'INCOME_STATEMENT' },
    { key: 'netProfit', label: 'Laba Bersih (Net Profit)', section: 'INCOME_STATEMENT' },
    { key: 'cashAndBankBalance', label: 'Saldo Kas & Bank (Akhir Periode)', section: 'BALANCE_SHEET' },
    { key: 'receivablesBalance', label: 'Piutang Usaha', section: 'BALANCE_SHEET' },
    { key: 'inventoryBalance', label: 'Persediaan Barang & Bahan', section: 'BALANCE_SHEET' },
    { key: 'payablesBalance', label: 'Utang Usaha', section: 'BALANCE_SHEET' },
    { key: 'assets', label: 'Total Aset', section: 'BALANCE_SHEET' },
    { key: 'liabilities', label: 'Total Kewajiban', section: 'BALANCE_SHEET' },
    { key: 'equityWithNetProfit', label: 'Ekuitas + Laba Berjalan', section: 'BALANCE_SHEET' },
  ];

  const rows: ComparisonMetricRow[] = specs.map((spec) => {
    const primaryValue = roundMoney(primary[spec.key]);
    const compareValue = roundMoney(compare[spec.key]);
    const diff = roundMoney(primaryValue - compareValue);
    const diffPct =
      Math.abs(compareValue) > 0.005
        ? roundMoney((diff / Math.abs(compareValue)) * 100)
        : null;
    return {
      key: spec.key,
      label: spec.label,
      section: spec.section,
      primaryValue,
      compareValue,
      diff,
      diffPct,
    };
  });

  return {
    primaryPeriod: { startDate: primary.startDate, endDate: primary.endDate },
    comparePeriod: { startDate: compare.startDate, endDate: compare.endDate },
    rows,
  };
}

export interface RawLedgerEntry {
  id: number;
  journal_id?: number;
  journal_no: string;
  journal_date: string;
  source_type: string;
  description: string;
  account_code: string;
  account_name: string;
  normal_balance: 'DEBIT' | 'CREDIT';
  debit: number;
  credit: number;
  memo: string;
}

export interface EnrichedLedgerEntry extends RawLedgerEntry {
  runningBalance: number;
  dailyBalance: number;
  isLastOfDayForAccount: boolean;
  isLastOfDayOverall: boolean;
}

export interface LedgerDailySummary {
  date: string;
  debitTotal: number;
  creditTotal: number;
  closingBalance: number | null;
}

export interface GeneralLedgerResult {
  openingBalance: number | null;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number | null;
  entries: EnrichedLedgerEntry[];
  dailySummaries: LedgerDailySummary[];
}

export function buildGeneralLedgerWithDailyBalances(params: {
  entries: RawLedgerEntry[];
  openingBalancesByAccount?: Record<string, number>;
  filteredAccountCode?: string;
}): GeneralLedgerResult {
  const openingMap = params.openingBalancesByAccount || {};
  const filteredCode = (params.filteredAccountCode || '').trim();
  const runningByAccount = new Map<string, number>();

  for (const [code, bal] of Object.entries(openingMap)) {
    runningByAccount.set(code, roundMoney(bal));
  }

  // First pass: calculate running balance per account in chronological order
  const withRunning = params.entries.map((row) => {
    const prev = runningByAccount.get(row.account_code) ?? 0;
    const debit = roundMoney(row.debit || 0);
    const credit = roundMoney(row.credit || 0);
    const delta = row.normal_balance === 'CREDIT' ? credit - debit : debit - credit;
    const runningBalance = roundMoney(prev + delta);
    runningByAccount.set(row.account_code, runningBalance);
    return {
      ...row,
      debit,
      credit,
      runningBalance,
    };
  });

  // Compute daily closing balance for each (journal_date, account_code) pair and last row markers
  const lastIdxByDateAccount = new Map<string, number>();
  const lastIdxByDate = new Map<string, number>();
  const dailyClosingByDateAccount = new Map<string, number>();

  withRunning.forEach((row, idx) => {
    const key = `${row.journal_date}::${row.account_code}`;
    lastIdxByDateAccount.set(key, idx);
    lastIdxByDate.set(row.journal_date, idx);
    dailyClosingByDateAccount.set(key, row.runningBalance);
  });

  let totalDebit = 0;
  let totalCredit = 0;
  const dailyMap = new Map<string, { debitTotal: number; creditTotal: number; closingBalance: number | null }>();

  const enriched: EnrichedLedgerEntry[] = withRunning.map((row, idx) => {
    totalDebit = roundMoney(totalDebit + row.debit);
    totalCredit = roundMoney(totalCredit + row.credit);
    const dateAccKey = `${row.journal_date}::${row.account_code}`;
    const dailyBalance = dailyClosingByDateAccount.get(dateAccKey) ?? row.runningBalance;

    const existingDaily = dailyMap.get(row.journal_date) || {
      debitTotal: 0,
      creditTotal: 0,
      closingBalance: null,
    };
    existingDaily.debitTotal = roundMoney(existingDaily.debitTotal + row.debit);
    existingDaily.creditTotal = roundMoney(existingDaily.creditTotal + row.credit);
    if (filteredCode && row.account_code === filteredCode) {
      existingDaily.closingBalance = dailyBalance;
    }
    dailyMap.set(row.journal_date, existingDaily);

    return {
      ...row,
      dailyBalance,
      isLastOfDayForAccount: lastIdxByDateAccount.get(dateAccKey) === idx,
      isLastOfDayOverall: lastIdxByDate.get(row.journal_date) === idx,
    };
  });

  const openingBalance = filteredCode ? roundMoney(openingMap[filteredCode] ?? 0) : null;
  const closingBalance = filteredCode
    ? roundMoney(
        enriched.length > 0
          ? enriched[enriched.length - 1].runningBalance
          : openingBalance ?? 0,
      )
    : null;

  const dailySummaries: LedgerDailySummary[] = Array.from(dailyMap.entries()).map(([date, info]) => ({
    date,
    debitTotal: info.debitTotal,
    creditTotal: info.creditTotal,
    closingBalance: info.closingBalance,
  }));

  return {
    openingBalance,
    totalDebit,
    totalCredit,
    closingBalance,
    entries: enriched,
    dailySummaries,
  };
}

export type CashFlowActivity = 'OPERATING' | 'INVESTING' | 'FINANCING';

export interface CashFlowJournalLine {
  account_code: string;
  account_name: string;
  account_type: AccountType;
  debit: number;
  credit: number;
  memo?: string;
}

export interface CashFlowJournalInput {
  id: number;
  journal_no: string;
  journal_date: string;
  source_type: string;
  description: string;
  lines: CashFlowJournalLine[];
}

export interface CashFlowLineItem {
  key: string;
  label: string;
  activity: CashFlowActivity;
  amount: number;
  txCount: number;
}

export interface CashAccountMovement {
  code: string;
  name: string;
  openingBalance: number;
  inflow: number;
  outflow: number;
  netChange: number;
  closingBalance: number;
}

export interface CashFlowTransactionRow {
  journalId: number;
  journalNo: string;
  journalDate: string;
  sourceType: string;
  description: string;
  activity: CashFlowActivity | 'INTERNAL_TRANSFER';
  categoryLabel: string;
  cashIn: number;
  cashOut: number;
  netCash: number;
}

export interface CashFlowStatementResult {
  startDate: string;
  endDate: string;
  openingCashBalance: number;
  closingCashBalance: number;
  netCashChange: number;
  operatingCashFlow: number;
  investingCashFlow: number;
  financingCashFlow: number;
  internalTransferVolume: number;
  isReconciled: boolean;
  operatingItems: CashFlowLineItem[];
  investingItems: CashFlowLineItem[];
  financingItems: CashFlowLineItem[];
  accountMovements: CashAccountMovement[];
  transactions: CashFlowTransactionRow[];
}

export function isCashEquivalentCode(accountCode: string): boolean {
  return accountCode.startsWith('1-10') || accountCode.startsWith('1-11');
}

function classifyCounterpartyLine(
  line: CashFlowJournalLine,
  effectOnCash: number,
): { activity: CashFlowActivity; key: string; label: string } {
  const code = line.account_code;
  if (code.startsWith('1-2')) {
    return {
      activity: 'INVESTING',
      key: effectOnCash >= 0 ? 'INV_DISPOSAL' : 'INV_ACQUISITION',
      label:
        effectOnCash >= 0
          ? 'Hasil Pelepasan / Penjualan Aset Tetap'
          : 'Perolehan / Pembelian Aset Tetap',
    };
  }
  if (line.account_type === 'EQUITY' || code.startsWith('3-')) {
    return {
      activity: 'FINANCING',
      key: effectOnCash >= 0 ? 'FIN_EQUITY_IN' : 'FIN_EQUITY_OUT',
      label:
        effectOnCash >= 0
          ? 'Setoran Modal Pemilik / Ekuitas'
          : 'Penarikan Modal (Prive) & Dividen',
    };
  }
  if (code.startsWith('2-2')) {
    return {
      activity: 'FINANCING',
      key: effectOnCash >= 0 ? 'FIN_LOAN_IN' : 'FIN_LOAN_OUT',
      label:
        effectOnCash >= 0
          ? 'Penerimaan Pinjaman Jangka Panjang'
          : 'Pembayaran Pokok Pinjaman Jangka Panjang',
    };
  }
  if (code.startsWith('4-1')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_SALES_CASH' : 'OP_SALES_REFUND',
      label:
        effectOnCash >= 0
          ? 'Penerimaan Penjualan Tunai & POS'
          : 'Pengembalian / Retur Penjualan Tunai',
    };
  }
  if (line.account_type === 'REVENUE' || code.startsWith('4-2')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_OTHER_INCOME' : 'OP_OTHER_INCOME_REV',
      label:
        effectOnCash >= 0
          ? 'Penerimaan Pendapatan Lain-lain'
          : 'Koreksi Pendapatan Lain-lain',
    };
  }
  if (code.startsWith('1-12')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_AR_COLLECTION' : 'OP_AR_OUT',
      label:
        effectOnCash >= 0
          ? 'Penerimaan Pelunasan Piutang Usaha'
          : 'Pemberian / Koreksi Piutang Usaha',
    };
  }
  if (code.startsWith('2-11')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_AP_IN' : 'OP_AP_PAYMENT',
      label:
        effectOnCash >= 0
          ? 'Penerimaan Uang Muka / Retur Pemasok'
          : 'Pembayaran Utang Usaha & Pemasok',
    };
  }
  if (code.startsWith('1-13')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_INV_REFUND' : 'OP_INV_PURCHASE',
      label:
        effectOnCash >= 0
          ? 'Retur / Pengurangan Persediaan Tunai'
          : 'Pembelian Tunai Persediaan & Bahan Baku',
    };
  }
  if (code.startsWith('1-14') || code.startsWith('2-12') || code.startsWith('2-13')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_TAX_IN' : 'OP_TAX_OUT',
      label:
        effectOnCash >= 0
          ? 'Pungutan / Restitusi Pajak (PPN & PPh)'
          : 'Pembayaran / Setoran Pajak (PPN & PPh)',
    };
  }
  if (code.startsWith('6-1')) {
    return {
      activity: 'OPERATING',
      key: 'OP_PAYROLL',
      label: 'Pembayaran Gaji & Tunjangan Karyawan',
    };
  }
  if (line.account_type === 'EXPENSE' || line.account_type === 'COGS' || code.startsWith('6-') || code.startsWith('5-')) {
    return {
      activity: 'OPERATING',
      key: effectOnCash < 0 ? 'OP_EXPENSE' : 'OP_EXPENSE_REIMBURSE',
      label:
        effectOnCash < 0
          ? 'Pembayaran Beban Operasional & Lainnya'
          : 'Pengembalian / Reimburse Beban',
    };
  }
  if (line.account_type === 'LIABILITY') {
    return {
      activity: 'OPERATING',
      key: effectOnCash >= 0 ? 'OP_OTHER_LIAB_IN' : 'OP_OTHER_LIAB_OUT',
      label:
        effectOnCash >= 0
          ? 'Penerimaan Kewajiban Jangka Pendek'
          : 'Pembayaran Kewajiban Jangka Pendek',
    };
  }
  return {
    activity: 'OPERATING',
    key: effectOnCash >= 0 ? 'OP_OTHER_IN' : 'OP_OTHER_OUT',
    label: effectOnCash >= 0 ? 'Penerimaan Kas Operasional Lainnya' : 'Pengeluaran Kas Operasional Lainnya',
  };
}

export function computeCashFlowStatement(params: {
  cashAccounts: Array<{ code: string; name: string }>;
  openingCashBalancesByCode: Record<string, number>;
  periodJournals: CashFlowJournalInput[];
  startDate?: string;
  endDate?: string;
}): CashFlowStatementResult {
  const accountMap = new Map<string, CashAccountMovement>();
  for (const acc of params.cashAccounts) {
    const opening = roundMoney(params.openingCashBalancesByCode[acc.code] ?? 0);
    accountMap.set(acc.code, {
      code: acc.code,
      name: acc.name,
      openingBalance: opening,
      inflow: 0,
      outflow: 0,
      netChange: 0,
      closingBalance: opening,
    });
  }

  const bucketMap = new Map<string, CashFlowLineItem>();
  const addToBucket = (activity: CashFlowActivity, key: string, label: string, delta: number) => {
    const existing = bucketMap.get(key) || {
      key,
      label,
      activity,
      amount: 0,
      txCount: 0,
    };
    existing.amount = roundMoney(existing.amount + delta);
    existing.txCount += 1;
    bucketMap.set(key, existing);
  };

  let internalTransferVolume = 0;
  const transactions: CashFlowTransactionRow[] = [];

  for (const j of params.periodJournals) {
    const cashLines = j.lines.filter((l) => isCashEquivalentCode(l.account_code));
    if (cashLines.length === 0) continue;

    let cashIn = 0;
    let cashOut = 0;
    for (const cl of cashLines) {
      const deb = roundMoney(cl.debit || 0);
      const cred = roundMoney(cl.credit || 0);
      cashIn = roundMoney(cashIn + deb);
      cashOut = roundMoney(cashOut + cred);

      const accEntry = accountMap.get(cl.account_code) || {
        code: cl.account_code,
        name: cl.account_name,
        openingBalance: roundMoney(params.openingCashBalancesByCode[cl.account_code] ?? 0),
        inflow: 0,
        outflow: 0,
        netChange: 0,
        closingBalance: roundMoney(params.openingCashBalancesByCode[cl.account_code] ?? 0),
      };
      accEntry.inflow = roundMoney(accEntry.inflow + deb);
      accEntry.outflow = roundMoney(accEntry.outflow + cred);
      accEntry.netChange = roundMoney(accEntry.inflow - accEntry.outflow);
      accEntry.closingBalance = roundMoney(accEntry.openingBalance + accEntry.netChange);
      accountMap.set(cl.account_code, accEntry);
    }

    const cashNet = roundMoney(cashIn - cashOut);
    if (Math.abs(cashNet) < 0.005) {
      internalTransferVolume = roundMoney(internalTransferVolume + cashIn);
      transactions.push({
        journalId: j.id,
        journalNo: j.journal_no,
        journalDate: j.journal_date,
        sourceType: j.source_type,
        description: j.description,
        activity: 'INTERNAL_TRANSFER',
        categoryLabel: 'Transfer Internal Kas / Bank (Netral)',
        cashIn,
        cashOut,
        netCash: 0,
      });
      continue;
    }

    const nonCashLines = j.lines.filter((l) => !isCashEquivalentCode(l.account_code));
    const hasFixedAssetLine = nonCashLines.some((l) => l.account_code.startsWith('1-21'));

    // Whole-journal classification for fixed asset acquisition/disposal and opening balance
    if (j.source_type === 'OPENING_BALANCE') {
      const label = 'Setoran Modal Awal & Saldo Awal Kas/Bank';
      addToBucket('FINANCING', 'FIN_OPENING_CAPITAL', label, cashNet);
      transactions.push({
        journalId: j.id,
        journalNo: j.journal_no,
        journalDate: j.journal_date,
        sourceType: j.source_type,
        description: j.description,
        activity: 'FINANCING',
        categoryLabel: label,
        cashIn,
        cashOut,
        netCash: cashNet,
      });
      continue;
    }

    if (j.source_type === 'FIXED_ASSET_DISPOSAL' || (hasFixedAssetLine && cashNet > 0)) {
      const label = 'Hasil Pelepasan / Penjualan Aset Tetap';
      addToBucket('INVESTING', 'INV_DISPOSAL', label, cashNet);
      transactions.push({
        journalId: j.id,
        journalNo: j.journal_no,
        journalDate: j.journal_date,
        sourceType: j.source_type,
        description: j.description,
        activity: 'INVESTING',
        categoryLabel: label,
        cashIn,
        cashOut,
        netCash: cashNet,
      });
      continue;
    }

    if (j.source_type === 'FIXED_ASSET' || (hasFixedAssetLine && cashNet < 0)) {
      const label = 'Perolehan / Pembelian Aset Tetap';
      addToBucket('INVESTING', 'INV_ACQUISITION', label, cashNet);
      transactions.push({
        journalId: j.id,
        journalNo: j.journal_no,
        journalDate: j.journal_date,
        sourceType: j.source_type,
        description: j.description,
        activity: 'INVESTING',
        categoryLabel: label,
        cashIn,
        cashOut,
        netCash: cashNet,
      });
      continue;
    }

    // Cancel out internal COGS + Inventory recognition lines on sales journals
    const hasRevenueLine = nonCashLines.some((l) => l.account_type === 'REVENUE' || l.account_code.startsWith('4-'));
    const cogsSum = roundMoney(
      nonCashLines
        .filter((l) => l.account_type === 'COGS' || l.account_code.startsWith('5-'))
        .reduce((s, l) => s + roundMoney((l.debit || 0) - (l.credit || 0)), 0),
    );
    const invCreditSum = roundMoney(
      nonCashLines
        .filter((l) => l.account_code.startsWith('1-13'))
        .reduce((s, l) => s + roundMoney((l.credit || 0) - (l.debit || 0)), 0),
    );
    const skipPairedCogsInv =
      hasRevenueLine && cogsSum > 0 && invCreditSum > 0 && Math.abs(cogsSum - invCreditSum) < 0.01;

    const contributions: Array<{ activity: CashFlowActivity; key: string; label: string; effect: number }> = [];
    for (const l of nonCashLines) {
      if (skipPairedCogsInv && (l.account_type === 'COGS' || l.account_code.startsWith('5-') || l.account_code.startsWith('1-13'))) {
        continue;
      }
      const effect = roundMoney((l.credit || 0) - (l.debit || 0));
      if (Math.abs(effect) < 0.005) continue;
      const classified = classifyCounterpartyLine(l, effect);
      contributions.push({ ...classified, effect });
    }

    if (contributions.length === 0) {
      addToBucket(
        'OPERATING',
        cashNet >= 0 ? 'OP_OTHER_IN' : 'OP_OTHER_OUT',
        cashNet >= 0 ? 'Penerimaan Kas Operasional Lainnya' : 'Pengeluaran Kas Operasional Lainnya',
        cashNet,
      );
      transactions.push({
        journalId: j.id,
        journalNo: j.journal_no,
        journalDate: j.journal_date,
        sourceType: j.source_type,
        description: j.description,
        activity: 'OPERATING',
        categoryLabel: cashNet >= 0 ? 'Penerimaan Kas Operasional Lainnya' : 'Pengeluaran Kas Operasional Lainnya',
        cashIn,
        cashOut,
        netCash: cashNet,
      });
      continue;
    }

    // Reconcile any rounding or residual discrepancy onto primary counterparty contribution
    const contribSum = roundMoney(contributions.reduce((s, c) => s + c.effect, 0));
    const diff = roundMoney(cashNet - contribSum);
    if (Math.abs(diff) >= 0.005) {
      contributions[0].effect = roundMoney(contributions[0].effect + diff);
    }

    for (const c of contributions) {
      addToBucket(c.activity, c.key, c.label, c.effect);
    }

    // Pick dominant contribution for transaction log display
    const dominant = contributions.reduce((best, cur) =>
      Math.abs(cur.effect) > Math.abs(best.effect) ? cur : best,
    );
    transactions.push({
      journalId: j.id,
      journalNo: j.journal_no,
      journalDate: j.journal_date,
      sourceType: j.source_type,
      description: j.description,
      activity: dominant.activity,
      categoryLabel: dominant.label,
      cashIn,
      cashOut,
      netCash: cashNet,
    });
  }

  const allItems = Array.from(bucketMap.values()).filter((i) => Math.abs(i.amount) >= 0.005);
  const sortItems = (items: CashFlowLineItem[]) =>
    items.sort((a, b) => (b.amount >= 0 ? 1 : -1) - (a.amount >= 0 ? 1 : -1) || Math.abs(b.amount) - Math.abs(a.amount));

  const operatingItems = sortItems(allItems.filter((i) => i.activity === 'OPERATING'));
  const investingItems = sortItems(allItems.filter((i) => i.activity === 'INVESTING'));
  const financingItems = sortItems(allItems.filter((i) => i.activity === 'FINANCING'));

  const operatingCashFlow = roundMoney(operatingItems.reduce((s, i) => s + i.amount, 0));
  const investingCashFlow = roundMoney(investingItems.reduce((s, i) => s + i.amount, 0));
  const financingCashFlow = roundMoney(financingItems.reduce((s, i) => s + i.amount, 0));

  const accountMovements = Array.from(accountMap.values()).sort((a, b) => a.code.localeCompare(b.code));
  const openingCashBalance = roundMoney(accountMovements.reduce((s, a) => s + a.openingBalance, 0));
  const closingCashBalance = roundMoney(accountMovements.reduce((s, a) => s + a.closingBalance, 0));
  const netCashChange = roundMoney(operatingCashFlow + investingCashFlow + financingCashFlow);
  const isReconciled = Math.abs(roundMoney(openingCashBalance + netCashChange - closingCashBalance)) <= 1;

  return {
    startDate: params.startDate || 'Awal',
    endDate: params.endDate || 'Sekarang',
    openingCashBalance,
    closingCashBalance,
    netCashChange,
    operatingCashFlow,
    investingCashFlow,
    financingCashFlow,
    internalTransferVolume,
    isReconciled,
    operatingItems,
    investingItems,
    financingItems,
    accountMovements,
    transactions,
  };
}

export interface CashFlowComparisonRow {
  key:
    | 'operatingCashFlow'
    | 'investingCashFlow'
    | 'financingCashFlow'
    | 'netCashChange'
    | 'openingCashBalance'
    | 'closingCashBalance';
  label: string;
  primaryValue: number;
  compareValue: number;
  diff: number;
  diffPct: number | null;
}

export interface CashFlowComparisonResult {
  primaryPeriod: { startDate: string; endDate: string };
  comparePeriod: { startDate: string; endDate: string };
  rows: CashFlowComparisonRow[];
}

export function buildCashFlowComparison(
  primary: CashFlowStatementResult,
  compare: CashFlowStatementResult,
): CashFlowComparisonResult {
  const specs: Array<{ key: CashFlowComparisonRow['key']; label: string }> = [
    { key: 'operatingCashFlow', label: 'Arus Kas Bersih Aktivitas Operasi' },
    { key: 'investingCashFlow', label: 'Arus Kas Bersih Aktivitas Investasi' },
    { key: 'financingCashFlow', label: 'Arus Kas Bersih Aktivitas Pendanaan' },
    { key: 'netCashChange', label: 'Kenaikan / (Penurunan) Bersih Kas & Bank' },
    { key: 'openingCashBalance', label: 'Saldo Kas & Bank Awal Periode' },
    { key: 'closingCashBalance', label: 'Saldo Kas & Bank Akhir Periode' },
  ];

  const rows: CashFlowComparisonRow[] = specs.map((spec) => {
    const primaryValue = roundMoney(primary[spec.key]);
    const compareValue = roundMoney(compare[spec.key]);
    const diff = roundMoney(primaryValue - compareValue);
    const diffPct =
      Math.abs(compareValue) > 0.005 ? roundMoney((diff / Math.abs(compareValue)) * 100) : null;
    return {
      key: spec.key,
      label: spec.label,
      primaryValue,
      compareValue,
      diff,
      diffPct,
    };
  });

  return {
    primaryPeriod: { startDate: primary.startDate, endDate: primary.endDate },
    comparePeriod: { startDate: compare.startDate, endDate: compare.endDate },
    rows,
  };
}


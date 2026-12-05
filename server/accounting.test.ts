import test from 'node:test';
import assert from 'node:assert/strict';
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
  validateJournalBalance,
} from './accounting';

test('validateJournalBalance accepts balanced double-entry lines', () => {
  const res = validateJournalBalance([
    { accountCode: '1-1000', debit: 111000, credit: 0 },
    { accountCode: '4-1000', debit: 0, credit: 100000 },
    { accountCode: '2-1200', debit: 0, credit: 11000 },
  ]);
  assert.equal(res.valid, true);
  assert.equal(res.totalDebit, 111000);
  assert.equal(res.totalCredit, 111000);
  assert.equal(res.difference, 0);
});

test('validateJournalBalance rejects unbalanced lines', () => {
  const res = validateJournalBalance([
    { accountCode: '1-1000', debit: 100000, credit: 0 },
    { accountCode: '4-1000', debit: 0, credit: 95000 },
  ]);
  assert.equal(res.valid, false);
  assert.equal(res.difference, 5000);
});

test('calculateMovingAverageCost computes weighted average correctly', () => {
  const nextAvg = calculateMovingAverageCost(10, 50000, 10, 70000);
  assert.equal(nextAvg, 60000);
});

test('POS / Sales transaction builds balanced 5-line journal including PPN and COGS', () => {
  const totals = calculateDocumentTotals(
    [
      { qty: 2, unitPrice: 100000, discountPercent: 10, costPrice: 60000 },
    ],
    0,
    11,
  );
  // 2 * 100,000 = 200,000; 10% disc = 20,000; netSales = 180,000; PPN 11% = 19,800; grand = 199,800; COGS = 120,000
  assert.equal(totals.netSales, 180000);
  assert.equal(totals.taxAmount, 19800);
  assert.equal(totals.grandTotal, 199800);
  assert.equal(totals.totalCogs, 120000);

  const lines = buildSalesJournalLines({
    settlementAccountCode: '1-1000',
    netSales: totals.netSales,
    taxAmount: totals.taxAmount,
    grandTotal: totals.grandTotal,
    totalCogs: totals.totalCogs,
    reference: 'POS-001',
  });
  const check = validateJournalBalance(lines);
  assert.equal(check.valid, true);
  assert.equal(check.totalDebit, 319800);
  assert.equal(check.totalCredit, 319800);
});

test('Purchase transaction builds balanced journal with PPN Masukan', () => {
  const lines = buildPurchaseJournalLines({
    settlementAccountCode: '2-1100',
    netPurchase: 500000,
    taxAmount: 55000,
    grandTotal: 555000,
    reference: 'PUR-001',
  });
  const check = validateJournalBalance(lines);
  assert.equal(check.valid, true);
  assert.equal(check.totalDebit, 555000);
});

test('computeFinancialStatements maintains Assets = Liabilities + Equity equation', () => {
  const summary = computeFinancialStatements([
    { code: '1-1000', name: 'Kas', type: 'ASSET', normalBalance: 'DEBIT', debitSum: 50000000, creditSum: 10000000 },
    { code: '1-1300', name: 'Persediaan', type: 'ASSET', normalBalance: 'DEBIT', debitSum: 20000000, creditSum: 6000000 },
    { code: '2-1100', name: 'Utang Usaha', type: 'LIABILITY', normalBalance: 'CREDIT', debitSum: 0, creditSum: 14000000 },
    { code: '3-1000', name: 'Modal Disetor', type: 'EQUITY', normalBalance: 'CREDIT', debitSum: 0, creditSum: 36000000 },
    { code: '4-1000', name: 'Penjualan', type: 'REVENUE', normalBalance: 'CREDIT', debitSum: 0, creditSum: 12000000 },
    { code: '5-1000', name: 'HPP', type: 'COGS', normalBalance: 'DEBIT', debitSum: 6000000, creditSum: 0 },
    { code: '6-1000', name: 'Beban Gaji', type: 'EXPENSE', normalBalance: 'DEBIT', debitSum: 2000000, creditSum: 0 },
  ]);

  assert.equal(summary.revenue, 12000000);
  assert.equal(summary.cogs, 6000000);
  assert.equal(summary.grossProfit, 6000000);
  assert.equal(summary.netProfit, 4000000);
  assert.equal(summary.assets, 54000000);
  assert.equal(summary.liabilities, 14000000);
  assert.equal(summary.equityWithNetProfit, 40000000);
  assert.equal(summary.isBalanceSheetBalanced, true);
});

test('Fixed Asset acquisition and disposal (gain & write-off) always produce balanced journals', () => {
  const acqLines = buildFixedAssetAcquisitionLines({
    fundingAccountCode: '1-1100',
    acquisitionCost: 25000000,
    reference: 'FA-003',
  });
  assert.equal(validateJournalBalance(acqLines).valid, true);

  // Disposal by sale above book value (gain)
  const saleGain = buildFixedAssetDisposalLines({
    acquisitionCost: 24000000,
    accumulatedDep: 10000000,
    disposalProceeds: 16500000,
    reference: 'FA-002',
  });
  assert.equal(saleGain.bookValue, 14000000);
  assert.equal(saleGain.gainOrLoss, 2500000);
  assert.equal(validateJournalBalance(saleGain.lines).valid, true);

  // Disposal by write-off (loss)
  const writeOff = buildFixedAssetDisposalLines({
    acquisitionCost: 24000000,
    accumulatedDep: 4500000,
    disposalProceeds: 0,
    reference: 'FA-002',
  });
  assert.equal(writeOff.bookValue, 19500000);
  assert.equal(writeOff.gainOrLoss, -19500000);
  assert.equal(validateJournalBalance(writeOff.lines).valid, true);
});

test('buildFinancialComparison computes variances and percentage changes accurately', () => {
  const cmp = buildFinancialComparison(
    {
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      revenue: 15000000,
      cogs: 7500000,
      grossProfit: 7500000,
      expenses: 2500000,
      netProfit: 5000000,
      assets: 120000000,
      liabilities: 20000000,
      equityWithNetProfit: 100000000,
      cashAndBankBalance: 60000000,
      receivablesBalance: 10000000,
      payablesBalance: 15000000,
      inventoryBalance: 30000000,
    },
    {
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      revenue: 10000000,
      cogs: 6000000,
      grossProfit: 4000000,
      expenses: 2000000,
      netProfit: 2000000,
      assets: 110000000,
      liabilities: 15000000,
      equityWithNetProfit: 95000000,
      cashAndBankBalance: 50000000,
      receivablesBalance: 12000000,
      payablesBalance: 12000000,
      inventoryBalance: 28000000,
    },
  );

  const revRow = cmp.rows.find((r) => r.key === 'revenue');
  const netRow = cmp.rows.find((r) => r.key === 'netProfit');
  assert.equal(revRow?.diff, 5000000);
  assert.equal(revRow?.diffPct, 50);
  assert.equal(netRow?.diff, 3000000);
  assert.equal(netRow?.diffPct, 150);
});

test('buildGeneralLedgerWithDailyBalances computes opening, running, daily EOD balances, and totals', () => {
  const result = buildGeneralLedgerWithDailyBalances({
    filteredAccountCode: '1-1100',
    openingBalancesByAccount: { '1-1100': 10000000 },
    entries: [
      {
        id: 1,
        journal_no: 'JV-001',
        journal_date: '2026-12-01',
        source_type: 'CASH_BANK',
        description: 'Setoran Penjualan',
        account_code: '1-1100',
        account_name: 'Bank BCA',
        normal_balance: 'DEBIT',
        debit: 5000000,
        credit: 0,
        memo: 'Masuk pagi',
      },
      {
        id: 2,
        journal_no: 'JV-002',
        journal_date: '2026-12-01',
        source_type: 'CASH_BANK',
        description: 'Bayar Listrik',
        account_code: '1-1100',
        account_name: 'Bank BCA',
        normal_balance: 'DEBIT',
        debit: 0,
        credit: 1500000,
        memo: 'Keluar sore',
      },
      {
        id: 3,
        journal_no: 'JV-003',
        journal_date: '2026-12-02',
        source_type: 'SALES',
        description: 'Pelunasan Piutang',
        account_code: '1-1100',
        account_name: 'Bank BCA',
        normal_balance: 'DEBIT',
        debit: 3000000,
        credit: 0,
        memo: 'Transfer masuk',
      },
    ],
  });

  assert.equal(result.openingBalance, 10000000);
  assert.equal(result.totalDebit, 8000000);
  assert.equal(result.totalCredit, 1500000);
  assert.equal(result.closingBalance, 16500000);

  // Day 1 entries both carry dailyBalance = 13,500,000, only second is last of day
  assert.equal(result.entries[0].runningBalance, 15000000);
  assert.equal(result.entries[0].dailyBalance, 13500000);
  assert.equal(result.entries[0].isLastOfDayForAccount, false);

  assert.equal(result.entries[1].runningBalance, 13500000);
  assert.equal(result.entries[1].dailyBalance, 13500000);
  assert.equal(result.entries[1].isLastOfDayForAccount, true);

  assert.equal(result.entries[2].runningBalance, 16500000);
  assert.equal(result.entries[2].dailyBalance, 16500000);
  assert.equal(result.entries[2].isLastOfDayForAccount, true);

  assert.equal(result.dailySummaries.length, 2);
  assert.equal(result.dailySummaries[0].closingBalance, 13500000);
  assert.equal(result.dailySummaries[1].closingBalance, 16500000);
});

test('computeCashFlowStatement reconciles operating, investing, financing, and internal transfers', () => {
  const cf = computeCashFlowStatement({
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    cashAccounts: [
      { code: '1-1000', name: 'Kas Besar' },
      { code: '1-1100', name: 'Bank BCA' },
    ],
    openingCashBalancesByCode: {
      '1-1000': 10000000,
      '1-1100': 40000000,
    },
    periodJournals: [
      // 1. POS cash sale (+1,110,000 net cash, with paired COGS + Inventory = 0)
      {
        id: 10,
        journal_no: 'JV-10',
        journal_date: '2026-12-01',
        source_type: 'POS',
        description: 'Penjualan POS',
        lines: [
          { account_code: '1-1000', account_name: 'Kas Besar', account_type: 'ASSET', debit: 1110000, credit: 0 },
          { account_code: '4-1000', account_name: 'Penjualan', account_type: 'REVENUE', debit: 0, credit: 1000000 },
          { account_code: '2-1200', account_name: 'PPN Keluaran', account_type: 'LIABILITY', debit: 0, credit: 110000 },
          { account_code: '5-1000', account_name: 'HPP', account_type: 'COGS', debit: 600000, credit: 0 },
          { account_code: '1-1300', account_name: 'Persediaan', account_type: 'ASSET', debit: 0, credit: 600000 },
        ],
      },
      // 2. Operating expense (-500,000)
      {
        id: 11,
        journal_no: 'JV-11',
        journal_date: '2026-12-02',
        source_type: 'CASH_BANK',
        description: 'Bayar Listrik',
        lines: [
          { account_code: '6-2000', account_name: 'Beban Listrik', account_type: 'EXPENSE', debit: 500000, credit: 0 },
          { account_code: '1-1100', account_name: 'Bank BCA', account_type: 'ASSET', debit: 0, credit: 500000 },
        ],
      },
      // 3. Internal transfer Kas -> Bank (net cash change = 0)
      {
        id: 12,
        journal_no: 'JV-12',
        journal_date: '2026-12-03',
        source_type: 'CASH_BANK',
        description: 'Setor Kas ke BCA',
        lines: [
          { account_code: '1-1100', account_name: 'Bank BCA', account_type: 'ASSET', debit: 3000000, credit: 0 },
          { account_code: '1-1000', account_name: 'Kas Besar', account_type: 'ASSET', debit: 0, credit: 3000000 },
        ],
      },
      // 4. Fixed asset acquisition (-12,000,000 Investing)
      {
        id: 13,
        journal_no: 'JV-13',
        journal_date: '2026-12-04',
        source_type: 'FIXED_ASSET',
        description: 'Beli Mesin Kopi',
        lines: [
          { account_code: '1-2100', account_name: 'Aset Tetap', account_type: 'ASSET', debit: 12000000, credit: 0 },
          { account_code: '1-1100', account_name: 'Bank BCA', account_type: 'ASSET', debit: 0, credit: 12000000 },
        ],
      },
      // 5. Fixed asset disposal (+4,000,000 Investing even with gain)
      {
        id: 14,
        journal_no: 'JV-14',
        journal_date: '2026-12-05',
        source_type: 'FIXED_ASSET_DISPOSAL',
        description: 'Jual Mesin Lama',
        lines: [
          { account_code: '1-1100', account_name: 'Bank BCA', account_type: 'ASSET', debit: 4000000, credit: 0 },
          { account_code: '1-2200', account_name: 'Akum Penyusutan', account_type: 'ASSET', debit: 2000000, credit: 0 },
          { account_code: '1-2100', account_name: 'Aset Tetap', account_type: 'ASSET', debit: 0, credit: 5000000 },
          { account_code: '4-2000', account_name: 'Laba Pelepasan', account_type: 'REVENUE', debit: 0, credit: 1000000 },
        ],
      },
      // 6. Owner equity injection (+20,000,000 Financing)
      {
        id: 15,
        journal_no: 'JV-15',
        journal_date: '2026-12-06',
        source_type: 'MANUAL',
        description: 'Tambahan Modal',
        lines: [
          { account_code: '1-1100', account_name: 'Bank BCA', account_type: 'ASSET', debit: 20000000, credit: 0 },
          { account_code: '3-1000', account_name: 'Modal Disetor', account_type: 'EQUITY', debit: 0, credit: 20000000 },
        ],
      },
    ],
  });

  assert.equal(cf.openingCashBalance, 50000000);
  assert.equal(cf.operatingCashFlow, 610000); // 1,110,000 - 500,000
  assert.equal(cf.investingCashFlow, -8000000); // -12,000,000 + 4,000,000
  assert.equal(cf.financingCashFlow, 20000000);
  assert.equal(cf.netCashChange, 12610000);
  assert.equal(cf.closingCashBalance, 62610000);
  assert.equal(cf.internalTransferVolume, 3000000);
  assert.equal(cf.isReconciled, true);
  // Ensure paired COGS + Inventory lines did not pollute operatingItems
  assert.equal(cf.operatingItems.some((i) => i.key === 'OP_INV_REFUND'), false);

  const cmp = buildCashFlowComparison(cf, {
    ...cf,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    operatingCashFlow: 500000,
    netCashChange: 500000,
  });
  const opRow = cmp.rows.find((r) => r.key === 'operatingCashFlow');
  assert.equal(opRow?.diff, 110000);
  assert.equal(opRow?.diffPct, 22);
});


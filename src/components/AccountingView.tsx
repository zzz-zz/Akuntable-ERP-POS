import React, { useEffect, useState } from 'react';
import {
  Plus,
  RotateCcw,
  Download,
  Printer,
  CheckCircle2,
  Pencil,
  Trash2,
  ShieldCheck,
  CalendarRange,
  GitCompare,
  Wallet,
} from 'lucide-react';
import type { AccountRow, JournalEntry } from '../types/erp';
import { apiFetch, downloadCSV, formatIDR } from '../utils/format';
import { PrintVoucherModal, type PrintVoucherData } from './PrintVoucherModal';
import {
  PrintAccountingReportModal,
  type PrintAccountingReportPayload,
  type PrintableCashFlowComparison,
  type PrintableCashFlowData,
  type PrintableLedgerDailySummary,
  type PrintableLedgerEntry,
} from './PrintAccountingReportModal';

interface FinancialStatements {
  revenue: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  cumulativeNetProfit?: number;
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

interface ComparisonRow {
  key: string;
  label: string;
  section: 'INCOME_STATEMENT' | 'BALANCE_SHEET';
  primaryValue: number;
  compareValue: number;
  diff: number;
  diffPct: number | null;
}

interface FinancialComparison {
  primaryPeriod: { startDate: string; endDate: string };
  comparePeriod: { startDate: string; endDate: string };
  rows: ComparisonRow[];
}

interface CashFlowTransactionRow {
  journalId: number;
  journalNo: string;
  journalDate: string;
  sourceType: string;
  description: string;
  activity: 'OPERATING' | 'INVESTING' | 'FINANCING' | 'INTERNAL_TRANSFER';
  categoryLabel: string;
  cashIn: number;
  cashOut: number;
  netCash: number;
}

interface CashFlowFullData extends PrintableCashFlowData {
  transactions: CashFlowTransactionRow[];
}

interface AccountingOverview {
  accounts: AccountRow[];
  journals: JournalEntry[];
  ledgerEntries: Array<
    PrintableLedgerEntry & {
      isLastOfDayOverall: boolean;
    }
  >;
  ledgerSummary?: {
    openingBalance: number | null;
    totalDebit: number;
    totalCredit: number;
    closingBalance: number | null;
    dailySummaries: PrintableLedgerDailySummary[];
  };
  statements: FinancialStatements;
  comparison?: FinancialComparison | null;
  cashFlow?: CashFlowFullData;
  cashFlowComparison?: PrintableCashFlowComparison | null;
  appliedFilter?: {
    startDate: string;
    endDate: string;
    compareStartDate: string;
    compareEndDate: string;
  };
}

interface AccountingViewProps {
  companyId: number;
  branchId: number;
  companyName?: string;
  onDataChanged: () => void;
}

export const AccountingView: React.FC<AccountingViewProps> = ({ companyId, branchId, companyName, onDataChanged }) => {
  const [data, setData] = useState<AccountingOverview | null>(null);
  const [tab, setTab] = useState<'journals' | 'coa' | 'ledger' | 'trial' | 'statements' | 'cashflow'>('journals');
  const [accountFilter, setAccountFilter] = useState('');
  const [cashFlowActivityFilter, setCashFlowActivityFilter] = useState<'ALL' | 'OPERATING' | 'INVESTING' | 'FINANCING' | 'INTERNAL_TRANSFER'>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareStartDate, setCompareStartDate] = useState('');
  const [compareEndDate, setCompareEndDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Manual Journal form (Create or Edit)
  const [showJournalForm, setShowJournalForm] = useState(false);
  const [editingJournalId, setEditingJournalId] = useState<number | null>(null);
  const [editingJournalNo, setEditingJournalNo] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [printVoucher, setPrintVoucher] = useState<PrintVoucherData | null>(null);
  const [printReport, setPrintReport] = useState<PrintAccountingReportPayload | null>(null);
  const [journalDesc, setJournalDesc] = useState('');
  const [journalDate, setJournalDate] = useState(new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState([
    { accountCode: '6-2000', debit: 0, credit: 0, memo: '' },
    { accountCode: '1-1000', debit: 0, credit: 0, memo: '' },
  ]);

  // Add Account form
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState<'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'COGS' | 'EXPENSE'>('EXPENSE');

  const getMonthBounds = (offsetMonths: number) => {
    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1);
    const y = target.getFullYear();
    const m = target.getMonth();
    const first = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m + 1, 0).getDate();
    const last = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { first, last };
  };

  const applyPreset = (preset: 'ALL' | 'THIS_MONTH' | 'LAST_MONTH' | 'COMPARE_MOM') => {
    const thisM = getMonthBounds(0);
    const prevM = getMonthBounds(-1);
    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
      setCompareEnabled(false);
      setCompareStartDate('');
      setCompareEndDate('');
    } else if (preset === 'THIS_MONTH') {
      setStartDate(thisM.first);
      setEndDate(thisM.last);
    } else if (preset === 'LAST_MONTH') {
      setStartDate(prevM.first);
      setEndDate(prevM.last);
    } else if (preset === 'COMPARE_MOM') {
      setStartDate(thisM.first);
      setEndDate(thisM.last);
      setCompareEnabled(true);
      setCompareStartDate(prevM.first);
      setCompareEndDate(prevM.last);
      if (tab !== 'cashflow') {
        setTab('statements');
      }
    }
  };

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ companyId: String(companyId) });
      if (accountFilter) qs.set('accountCode', accountFilter);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (compareEnabled && (compareStartDate || compareEndDate)) {
        if (compareStartDate) qs.set('compareStartDate', compareStartDate);
        if (compareEndDate) qs.set('compareEndDate', compareEndDate);
      }
      const res = await apiFetch<AccountingOverview>(`/api/accounting/overview?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat akuntansi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [companyId, accountFilter, startDate, endDate, compareEnabled, compareStartDate, compareEndDate]);

  const totalDebitInput = lines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const totalCreditInput = lines.reduce((s, l) => s + Number(l.credit || 0), 0);
  const isBalancedInput = totalDebitInput > 0 && Math.abs(totalDebitInput - totalCreditInput) < 0.01;

  const resetJournalComposer = () => {
    setShowJournalForm(false);
    setEditingJournalId(null);
    setEditingJournalNo('');
    setJournalDesc('');
    setJournalDate(new Date().toISOString().slice(0, 10));
    setLines([
      { accountCode: '6-2000', debit: 0, credit: 0, memo: '' },
      { accountCode: '1-1000', debit: 0, credit: 0, memo: '' },
    ]);
  };

  const startEditJournal = (j: JournalEntry) => {
    setError('');
    setSuccess('');
    setEditingJournalId(j.id);
    setEditingJournalNo(j.journal_no);
    setJournalDate(j.journal_date);
    setJournalDesc(j.description);
    setLines(
      j.lines.map((l) => ({
        accountCode: l.account_code,
        debit: Number(l.debit || 0),
        credit: Number(l.credit || 0),
        memo: l.memo || '',
      })),
    );
    setShowJournalForm(true);
  };

  const handlePostJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (editingJournalId) {
        await apiFetch(`/api/accounting/journals/${editingJournalId}`, {
          method: 'PUT',
          body: JSON.stringify({
            journalDate,
            description: journalDesc,
            lines,
          }),
        });
        setSuccess(`Jurnal ${editingJournalNo} berhasil diperbarui.`);
      } else {
        await apiFetch('/api/accounting/journals', {
          method: 'POST',
          body: JSON.stringify({
            companyId,
            branchId,
            journalDate,
            description: journalDesc,
            lines,
          }),
        });
        setSuccess('Jurnal umum seimbang berhasil diposting ke Buku Besar.');
      }
      resetJournalComposer();
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memposting jurnal.');
    }
  };

  const handleValidateJournal = async (j: JournalEntry) => {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/accounting/journals/${j.id}/validate`, { method: 'POST' });
      setSuccess(`Jurnal ${j.journal_no} telah divalidasi dan dikunci.`);
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memvalidasi jurnal.');
    }
  };

  const handleDeleteJournal = async (j: JournalEntry) => {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/accounting/journals/${j.id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setSuccess(`Jurnal ${j.journal_no} berhasil dihapus.`);
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus jurnal.');
    }
  };

  const handleReverseJournal = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/accounting/journals/${id}/reverse`, { method: 'POST' });
      setSuccess('Jurnal pembalik (Reversal) berhasil dibuat.');
      await loadData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membalik jurnal.');
    }
  };

  const openPrintJournal = (j: JournalEntry) => {
    setPrintVoucher({
      docType: 'JOURNAL',
      docNo: j.journal_no,
      docDate: j.journal_date,
      companyName,
      subtitle: j.description,
      referenceNo: j.source_type,
      statusLabel: j.status,
      isValidated: Boolean(j.is_validated),
      validatedBy: j.validated_by || undefined,
      lines: j.lines.map((l) => ({
        label: `${l.account_code} · ${l.account_name}`,
        sublabel: l.memo || j.description,
        debit: l.debit,
        credit: l.credit,
      })),
      totalDebit: j.total_debit,
      totalCredit: j.total_credit,
      grandTotal: j.total_debit,
    });
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const normalBalance = ['ASSET', 'COGS', 'EXPENSE'].includes(newAccType) ? 'DEBIT' : 'CREDIT';
    try {
      await apiFetch('/api/accounting/accounts', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          code: newAccCode,
          name: newAccName,
          type: newAccType,
          normalBalance,
        }),
      });
      setNewAccCode('');
      setNewAccName('');
      setSuccess('Akun baru berhasil ditambahkan ke Chart of Accounts.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah akun.');
    }
  };

  const exportTrialBalanceCSV = () => {
    if (!data) return;
    downloadCSV(
      `neraca-saldo-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Kode Akun', 'Nama Akun', 'Tipe', 'Mutasi Debit', 'Mutasi Kredit', 'Saldo Akhir'],
      data.accounts.map((a) => {
        const net = a.normalBalance === 'DEBIT' ? a.debitSum - a.creditSum : a.creditSum - a.debitSum;
        return [a.code, a.name, a.type, a.debitSum, a.creditSum, net];
      }),
    );
  };

  const getPeriodLabel = () =>
    startDate || endDate ? `${startDate || 'Awal'} s/d ${endDate || 'Sekarang'}` : 'Semua Periode';

  const getAccountFilterLabel = () => {
    if (!accountFilter || !data) return 'Semua Akun';
    const found = data.accounts.find((a) => a.code === accountFilter);
    return found ? `${found.code} — ${found.name}` : accountFilter;
  };

  const exportGeneralLedgerCSV = () => {
    if (!data) return;
    const totalDebit = data.ledgerSummary?.totalDebit ?? data.ledgerEntries.reduce((s, r) => s + Number(r.debit || 0), 0);
    const totalCredit = data.ledgerSummary?.totalCredit ?? data.ledgerEntries.reduce((s, r) => s + Number(r.credit || 0), 0);
    const rows: Array<Array<string | number>> = [];
    if (accountFilter && data.ledgerSummary?.openingBalance !== null && data.ledgerSummary?.openingBalance !== undefined) {
      rows.push(['-', '-', accountFilter, 'Saldo Awal Sebelum Periode', 0, 0, data.ledgerSummary.openingBalance, data.ledgerSummary.openingBalance]);
    }
    for (const r of data.ledgerEntries) {
      rows.push([
        r.journal_date,
        r.journal_no,
        `${r.account_code} · ${r.account_name}`,
        r.memo || r.description,
        r.debit,
        r.credit,
        r.runningBalance,
        r.isLastOfDayForAccount ? r.dailyBalance : '',
      ]);
    }
    rows.push(['TOTAL', '', '', 'Total Debit & Kredit', totalDebit, totalCredit, data.ledgerSummary?.closingBalance ?? '', '']);
    downloadCSV(
      `buku-besar-${accountFilter || 'semua'}-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Tanggal', 'No. Jurnal', 'Akun', 'Keterangan', 'Debit', 'Kredit', 'Saldo', 'Saldo Harian'],
      rows,
    );
  };

  const exportCashFlowCSV = () => {
    if (!data?.cashFlow) return;
    const cf = data.cashFlow;
    const rows: Array<Array<string | number>> = [
      ['Aktivitas Operasi', 'Ringkasan', cf.operatingCashFlow, ''],
      ...cf.operatingItems.map((i) => ['Aktivitas Operasi', i.label, i.amount, i.txCount]),
      ['Aktivitas Investasi', 'Ringkasan', cf.investingCashFlow, ''],
      ...cf.investingItems.map((i) => ['Aktivitas Investasi', i.label, i.amount, i.txCount]),
      ['Aktivitas Pendanaan', 'Ringkasan', cf.financingCashFlow, ''],
      ...cf.financingItems.map((i) => ['Aktivitas Pendanaan', i.label, i.amount, i.txCount]),
      ['Rekonsiliasi Kas', 'Kenaikan / (Penurunan) Bersih Kas', cf.netCashChange, ''],
      ['Rekonsiliasi Kas', 'Saldo Kas & Bank Awal Periode', cf.openingCashBalance, ''],
      ['Rekonsiliasi Kas', 'Saldo Kas & Bank Akhir Periode', cf.closingCashBalance, ''],
    ];
    downloadCSV(
      `laporan-arus-kas-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Kategori', 'Uraian Arus Kas', 'Jumlah (IDR)', 'Jumlah Transaksi'],
      rows,
    );
  };

  const handleOpenPrintLedger = () => {
    if (!data) return;
    const totalDebit = data.ledgerSummary?.totalDebit ?? data.ledgerEntries.reduce((s, r) => s + Number(r.debit || 0), 0);
    const totalCredit = data.ledgerSummary?.totalCredit ?? data.ledgerEntries.reduce((s, r) => s + Number(r.credit || 0), 0);
    setPrintReport({
      kind: 'GENERAL_LEDGER',
      companyName,
      accountLabel: getAccountFilterLabel(),
      periodLabel: getPeriodLabel(),
      openingBalance: data.ledgerSummary?.openingBalance ?? null,
      totalDebit,
      totalCredit,
      closingBalance: data.ledgerSummary?.closingBalance ?? null,
      entries: data.ledgerEntries,
      dailySummaries: data.ledgerSummary?.dailySummaries ?? [],
      hasAccountFilter: Boolean(accountFilter),
    });
  };

  const handleOpenPrintCashFlow = () => {
    if (!data?.cashFlow) return;
    setPrintReport({
      kind: 'CASH_FLOW',
      companyName,
      periodLabel: getPeriodLabel(),
      cashFlow: data.cashFlow,
      comparison: data.cashFlowComparison ?? null,
    });
  };

  const handleHeaderExportCSV = () => {
    if (tab === 'ledger') exportGeneralLedgerCSV();
    else if (tab === 'cashflow') exportCashFlowCSV();
    else exportTrialBalanceCSV();
  };

  const handleHeaderPrint = () => {
    if (tab === 'ledger') handleOpenPrintLedger();
    else if (tab === 'cashflow') handleOpenPrintCashFlow();
    else window.print();
  };

  if (loading && !data) {
    return <div className="py-12 text-center text-sm text-slate-500">Memuat modul akuntansi &amp; laporan keuangan...</div>;
  }

  return (
    <div className="space-y-5">
      <PrintVoucherModal voucher={printVoucher} onClose={() => setPrintVoucher(null)} />
      <PrintAccountingReportModal report={printReport} onClose={() => setPrintReport(null)} />

      {/* Sub-navigation & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              ['journals', 'Jurnal Umum'],
              ['coa', 'Chart of Accounts'],
              ['ledger', 'Buku Besar'],
              ['trial', 'Neraca Saldo'],
              ['statements', 'Laba Rugi & Neraca'],
              ['cashflow', 'Arus Kas'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === k ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            onClick={handleHeaderExportCSV}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={handleHeaderPrint}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (showJournalForm) resetJournalComposer();
              else setShowJournalForm(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Buat Jurnal Manual</span>
          </button>
        </div>
      </div>

      {/* Date-Range Report Filter & Comparison Bar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <CalendarRange className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>Filter Periode Laporan &amp; Perbandingan Tanggal</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset('ALL')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                !startDate && !endDate && !compareEnabled
                  ? 'bg-teal-700 border-teal-700 text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              Semua Periode
            </button>
            <button
              type="button"
              onClick={() => applyPreset('THIS_MONTH')}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Bulan Ini
            </button>
            <button
              type="button"
              onClick={() => applyPreset('LAST_MONTH')}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Bulan Lalu
            </button>
            <button
              type="button"
              onClick={() => applyPreset('COMPARE_MOM')}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center gap-1"
            >
              <GitCompare className="w-3 h-3" />
              <span>Bandingkan Bulan Ini vs Lalu</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-2">
            <label htmlFor="rpt-start-date" className="block text-[10px] font-medium text-slate-500 mb-1">
              Dari Tanggal
            </label>
            <input
              id="rpt-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
          <div className="lg:col-span-2">
            <label htmlFor="rpt-end-date" className="block text-[10px] font-medium text-slate-500 mb-1">
              Sampai Tanggal
            </label>
            <input
              id="rpt-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="lg:col-span-3 flex items-center h-8">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                id="rpt-compare-toggle"
                type="checkbox"
                checked={compareEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setCompareEnabled(checked);
                  if (checked && !compareStartDate && !compareEndDate) {
                    const prevM = getMonthBounds(-1);
                    setCompareStartDate(prevM.first);
                    setCompareEndDate(prevM.last);
                  }
                }}
              />
              <span>Bandingkan dengan Periode Lain</span>
            </label>
          </div>

          {compareEnabled && (
            <>
              <div className="lg:col-span-2">
                <label htmlFor="rpt-comp-start" className="block text-[10px] font-medium text-slate-500 mb-1">
                  Pembanding Dari
                </label>
                <input
                  id="rpt-comp-start"
                  type="date"
                  value={compareStartDate}
                  onChange={(e) => setCompareStartDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="lg:col-span-2">
                <label htmlFor="rpt-comp-end" className="block text-[10px] font-medium text-slate-500 mb-1">
                  Pembanding Sampai
                </label>
                <input
                  id="rpt-comp-end"
                  type="date"
                  value={compareEndDate}
                  onChange={(e) => setCompareEndDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </>
          )}

          {(startDate || endDate || compareEnabled) && (
            <div className="lg:col-span-1 flex justify-end">
              <button
                type="button"
                onClick={() => applyPreset('ALL')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Reset
              </button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Manual Journal Composer */}
      {showJournalForm && data && (
        <form onSubmit={handlePostJournal} className="p-5 rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold">
              {editingJournalId ? `Edit Jurnal ${editingJournalNo}` : 'Entri Jurnal Umum Double-Entry'}
            </h2>
            <span className={`font-mono text-xs font-semibold ${isBalancedInput ? 'text-teal-700 dark:text-teal-400' : 'text-amber-600'}`}>
              Debit {formatIDR(totalDebitInput)} · Kredit {formatIDR(totalCreditInput)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="jv-date" className="block text-[11px] font-medium mb-1">Tanggal Jurnal</label>
              <input
                id="jv-date"
                type="date"
                required
                value={journalDate}
                onChange={(e) => setJournalDate(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="jv-desc" className="block text-[11px] font-medium mb-1">Keterangan / Memo Transaksi</label>
              <input
                id="jv-desc"
                type="text"
                required
                placeholder="Contoh: Biaya sewa ruang usaha bulan Desember"
                value={journalDesc}
                onChange={(e) => setJournalDesc(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  aria-label={`Akun baris ${idx + 1}`}
                  value={line.accountCode}
                  onChange={(e) =>
                    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, accountCode: e.target.value } : l)))
                  }
                  className="col-span-5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {data.accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  placeholder="Debit"
                  aria-label={`Debit baris ${idx + 1}`}
                  value={line.debit || ''}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, debit: Number(e.target.value) || 0, credit: 0 } : l)),
                    )
                  }
                  className="col-span-3 px-2.5 py-1.5 text-xs font-mono text-right rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Kredit"
                  aria-label={`Kredit baris ${idx + 1}`}
                  value={line.credit || ''}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, credit: Number(e.target.value) || 0, debit: 0 } : l)),
                    )
                  }
                  className="col-span-3 px-2.5 py-1.5 text-xs font-mono text-right rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => lines.length > 2 && setLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 text-xs text-slate-400 hover:text-red-600"
                >
                  Hapus
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setLines((p) => [...p, { accountCode: '1-1000', debit: 0, credit: 0, memo: '' }])}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              + Tambah Baris Akun
            </button>
            <div className="flex gap-2">
              <button type="button" onClick={resetJournalComposer} className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700">
                Batal
              </button>
              <button
                type="submit"
                disabled={!isBalancedInput}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white disabled:opacity-50"
              >
                {editingJournalId ? 'Simpan Perubahan' : 'Posting Jurnal'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 1: JOURNALS */}
      {tab === 'journals' && data && (
        <div className="space-y-3">
          {data.journals.map((j) => {
            const canEditOrDelete = !j.is_validated && j.status !== 'REVERSED' && j.source_type !== 'OPENING_BALANCE';
            const canValidate = !j.is_validated && j.status !== 'REVERSED';
            const isConfirmingDel = confirmDeleteId === j.id;
            return (
            <div key={j.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{j.journal_no}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-xs text-slate-500">{j.journal_date}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-xs font-medium text-teal-700 dark:text-teal-400">{j.source_type}</span>
                  {j.is_validated ? (
                    <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                      <ShieldCheck className="w-3 h-3" /> Tervalidasi
                    </span>
                  ) : null}
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-200 mt-0.5">{j.description}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-xs font-medium mr-1 ${j.status === 'REVERSED' ? 'text-amber-600' : 'text-teal-700 dark:text-teal-400'}`}>
                    {j.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => openPrintJournal(j)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Printer className="w-3 h-3" />
                    <span>Cetak</span>
                  </button>
                  {canValidate && (
                    <button
                      type="button"
                      onClick={() => handleValidateJournal(j)}
                      className="px-2 py-1 rounded border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-400 text-[11px] font-medium hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center gap-1"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>Validasi</span>
                    </button>
                  )}
                  {canEditOrDelete && (
                    <button
                      type="button"
                      onClick={() => startEditJournal(j)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                  )}
                  {canEditOrDelete && !isConfirmingDel && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(j.id)}
                      className="px-2 py-1 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Hapus</span>
                    </button>
                  )}
                  {canEditOrDelete && isConfirmingDel && (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDeleteJournal(j)}
                        className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold"
                      >
                        Konfirmasi Hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px]"
                      >
                        Batal
                      </button>
                    </div>
                  )}
                  {j.status === 'POSTED' && j.source_type !== 'OPENING_BALANCE' && (
                    <button
                      type="button"
                      onClick={() => handleReverseJournal(j.id)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Jurnal Pembalik</span>
                    </button>
                  )}
                </div>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-slate-400 text-left">
                    <th className="py-1 font-medium">Akun</th>
                    <th className="py-1 font-medium">Keterangan Baris</th>
                    <th className="py-1 font-medium text-right">Debit</th>
                    <th className="py-1 font-medium text-right">Kredit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {j.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-1.5 font-mono">{l.account_code} · {l.account_name}</td>
                      <td className="py-1.5 text-slate-500">{l.memo}</td>
                      <td className="py-1.5 text-right font-mono">{l.debit > 0 ? formatIDR(l.debit) : '-'}</td>
                      <td className="py-1.5 text-right font-mono">{l.credit > 0 ? formatIDR(l.credit) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: CHART OF ACCOUNTS */}
      {tab === 'coa' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <h2 className="font-display text-sm font-semibold mb-3">Daftar Akun (Chart of Accounts)</h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">Kode</th>
                  <th className="py-2 font-medium">Nama Akun</th>
                  <th className="py-2 font-medium">Tipe</th>
                  <th className="py-2 font-medium text-right">Saldo Berjalan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.accounts.map((a) => {
                  const net = a.normalBalance === 'DEBIT' ? a.debitSum - a.creditSum : a.creditSum - a.debitSum;
                  return (
                    <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2 font-mono font-semibold">{a.code}</td>
                      <td className="py-2">{a.name}</td>
                      <td className="py-2 text-slate-500">{a.type}</td>
                      <td className="py-2 text-right font-mono font-semibold">{formatIDR(net)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleAddAccount} className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
            <h3 className="font-display text-sm font-semibold">Tambah Akun COA Baru</h3>
            <div>
              <label htmlFor="coa-code" className="block text-[11px] font-medium mb-1">Kode Akun</label>
              <input id="coa-code" required value={newAccCode} onChange={(e) => setNewAccCode(e.target.value)} placeholder="Contoh: 6-5000" className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <div>
              <label htmlFor="coa-name" className="block text-[11px] font-medium mb-1">Nama Akun</label>
              <input id="coa-name" required value={newAccName} onChange={(e) => setNewAccName(e.target.value)} placeholder="Contoh: Beban Pemasaran Digital" className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <div>
              <label htmlFor="coa-type" className="block text-[11px] font-medium mb-1">Kategori Akun</label>
              <select id="coa-type" value={newAccType} onChange={(e) => setNewAccType(e.target.value as typeof newAccType)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                <option value="ASSET">ASSET (Harta)</option>
                <option value="LIABILITY">LIABILITY (Kewajiban)</option>
                <option value="EQUITY">EQUITY (Modal)</option>
                <option value="REVENUE">REVENUE (Pendapatan)</option>
                <option value="COGS">COGS (HPP)</option>
                <option value="EXPENSE">EXPENSE (Beban)</option>
              </select>
            </div>
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">
              Simpan Akun Baru
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: GENERAL LEDGER */}
      {tab === 'ledger' && data && (() => {
        const totalDebit = data.ledgerSummary?.totalDebit ?? data.ledgerEntries.reduce((s, r) => s + Number(r.debit || 0), 0);
        const totalCredit = data.ledgerSummary?.totalCredit ?? data.ledgerEntries.reduce((s, r) => s + Number(r.credit || 0), 0);
        const openingBal = data.ledgerSummary?.openingBalance ?? null;
        const closingBal = data.ledgerSummary?.closingBalance ?? null;
        const dailySummaries = data.ledgerSummary?.dailySummaries ?? [];

        return (
          <div className="space-y-5">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-semibold">Buku Besar (General Ledger)</h2>
                  <p className="text-[11px] text-slate-500">
                    Kronologis transaksi, saldo berjalan, saldo akhir harian, dan total mutasi periode.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 no-print">
                  <select
                    aria-label="Filter akun buku besar"
                    value={accountFilter}
                    onChange={(e) => setAccountFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="">Semua Akun</option>
                    {data.accounts.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={exportGeneralLedgerCSV}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenPrintLedger}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Buku Besar</span>
                  </button>
                </div>
              </div>

              {accountFilter && openingBal !== null && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                  <div>
                    <p className="text-[10px] text-slate-500">Saldo Awal Periode</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">{formatIDR(openingBal)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">Total Mutasi Debit</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">{formatIDR(totalDebit)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">Total Mutasi Kredit</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">{formatIDR(totalCredit)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">Saldo Akhir Akun</p>
                    <p className="font-mono font-bold text-teal-700 dark:text-teal-400 mt-0.5">
                      {closingBal !== null ? formatIDR(closingBal) : '-'}
                    </p>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                      <th className="py-2 pr-2 font-medium">Tanggal</th>
                      <th className="py-2 pr-2 font-medium">No. Jurnal</th>
                      <th className="py-2 pr-2 font-medium">Akun</th>
                      <th className="py-2 pr-2 font-medium">Keterangan</th>
                      <th className="py-2 pr-2 font-medium text-right">Debit</th>
                      <th className="py-2 pr-2 font-medium text-right">Kredit</th>
                      <th className="py-2 pr-2 font-medium text-right">Saldo</th>
                      <th className="py-2 font-medium text-right">Saldo Harian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {accountFilter && openingBal !== null && (
                      <tr className="bg-slate-50/80 dark:bg-slate-950/60 font-medium text-slate-700 dark:text-slate-200">
                        <td colSpan={4} className="py-2 pr-2">
                          Saldo Awal Sebelum Periode ({startDate || 'Awal'})
                        </td>
                        <td className="py-2 pr-2 text-right font-mono">-</td>
                        <td className="py-2 pr-2 text-right font-mono">-</td>
                        <td className="py-2 pr-2 text-right font-mono tabular-nums">{formatIDR(openingBal)}</td>
                        <td className="py-2 text-right font-mono tabular-nums text-teal-700 dark:text-teal-400 font-semibold">
                          {formatIDR(openingBal)}
                        </td>
                      </tr>
                    )}
                    {data.ledgerEntries.map((row, idx) => {
                      const prevDate = idx > 0 ? data.ledgerEntries[idx - 1].journal_date : row.journal_date;
                      const isNewDate = idx > 0 && row.journal_date !== prevDate;
                      return (
                        <tr
                          key={row.id}
                          className={isNewDate ? 'border-t border-slate-300 dark:border-slate-700' : ''}
                        >
                          <td className="py-2 pr-3 font-mono whitespace-nowrap">{row.journal_date}</td>
                          <td className="py-2 pr-3 font-mono whitespace-nowrap">{row.journal_no}</td>
                          <td className="py-2 pr-3 font-mono whitespace-nowrap">{row.account_code} · {row.account_name}</td>
                          <td className="py-2 pr-3 text-slate-600 dark:text-slate-300 min-w-[200px]">{row.memo || row.description}</td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap">{row.debit > 0 ? formatIDR(row.debit) : '-'}</td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap">{row.credit > 0 ? formatIDR(row.credit) : '-'}</td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap">{formatIDR(row.runningBalance)}</td>
                          <td
                            className={`py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              row.isLastOfDayForAccount
                                ? 'font-semibold text-teal-700 dark:text-teal-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {row.isLastOfDayForAccount ? formatIDR(row.dailyBalance) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                    {data.ledgerEntries.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-500">
                          Belum ada transaksi buku besar pada akun dan rentang tanggal yang dipilih.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-bold text-slate-900 dark:text-white">
                      <td colSpan={4} className="py-2.5 pr-3 text-right">
                        Total Debit &amp; Kredit ({data.ledgerEntries.length} baris transaksi)
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">{formatIDR(totalDebit)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">{formatIDR(totalCredit)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap text-teal-700 dark:text-teal-400">
                        {accountFilter && closingBal !== null ? formatIDR(closingBal) : '-'}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-teal-700 dark:text-teal-400">
                        {accountFilter && closingBal !== null ? formatIDR(closingBal) : '-'}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {accountFilter && dailySummaries.length > 0 && (
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 overflow-x-auto">
                <h3 className="font-display text-sm font-semibold">
                  Ringkasan Saldo Akhir Setiap Hari ({getAccountFilterLabel()})
                </h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                      <th className="py-2 font-medium">Tanggal</th>
                      <th className="py-2 font-medium text-right">Total Debit Hari</th>
                      <th className="py-2 font-medium text-right">Total Kredit Hari</th>
                      <th className="py-2 font-medium text-right">Saldo Akhir Hari</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {dailySummaries.map((d) => (
                      <tr key={d.date}>
                        <td className="py-2 font-mono">{d.date}</td>
                        <td className="py-2 text-right font-mono tabular-nums">{formatIDR(d.debitTotal)}</td>
                        <td className="py-2 text-right font-mono tabular-nums">{formatIDR(d.creditTotal)}</td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-teal-700 dark:text-teal-400">
                          {d.closingBalance !== null ? formatIDR(d.closingBalance) : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 4: TRIAL BALANCE */}
      {tab === 'trial' && data && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <h2 className="font-display text-sm font-semibold mb-3">Neraca Saldo (Trial Balance)</h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2 font-medium">Kode</th>
                <th className="py-2 font-medium">Nama Akun</th>
                <th className="py-2 font-medium text-right">Total Debit</th>
                <th className="py-2 font-medium text-right">Total Kredit</th>
                <th className="py-2 font-medium text-right">Saldo Bersih</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.accounts.map((a) => {
                const net = a.normalBalance === 'DEBIT' ? a.debitSum - a.creditSum : a.creditSum - a.debitSum;
                return (
                  <tr key={a.id}>
                    <td className="py-2 font-mono">{a.code}</td>
                    <td className="py-2">{a.name}</td>
                    <td className="py-2 text-right font-mono">{formatIDR(a.debitSum)}</td>
                    <td className="py-2 text-right font-mono">{formatIDR(a.creditSum)}</td>
                    <td className="py-2 text-right font-mono font-semibold">{formatIDR(net)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 dark:border-slate-700 font-semibold">
                <td colSpan={2} className="py-2.5">Total Keseluruhan</td>
                <td className="py-2.5 text-right font-mono">{formatIDR(data.accounts.reduce((s, a) => s + a.debitSum, 0))}</td>
                <td className="py-2.5 text-right font-mono">{formatIDR(data.accounts.reduce((s, a) => s + a.creditSum, 0))}</td>
                <td className="py-2.5 text-right font-mono text-teal-700 dark:text-teal-400">SEIMBANG</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* TAB 5: FINANCIAL STATEMENTS */}
      {tab === 'statements' && data && (
        <div className="space-y-5">
          {/* Period Comparison Table when active */}
          {data.comparison && (
            <div className="p-5 rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 overflow-x-auto space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>Perbandingan Laporan Keuangan Antar Periode</span>
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Utama: {data.comparison.primaryPeriod.startDate} s/d {data.comparison.primaryPeriod.endDate} vs Pembanding: {data.comparison.comparePeriod.startDate} s/d {data.comparison.comparePeriod.endDate}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <th className="py-2 pr-3 font-medium">Pos Laporan Keuangan</th>
                    <th className="py-2 pr-3 font-medium text-right">
                      Periode Utama ({data.comparison.primaryPeriod.startDate} – {data.comparison.primaryPeriod.endDate})
                    </th>
                    <th className="py-2 pr-3 font-medium text-right">
                      Pembanding ({data.comparison.comparePeriod.startDate} – {data.comparison.comparePeriod.endDate})
                    </th>
                    <th className="py-2 pr-3 font-medium text-right">Selisih (Rp)</th>
                    <th className="py-2 font-medium text-right">Perubahan (%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.comparison.rows.map((r) => {
                    const isExpenseOrCost = r.key === 'cogs' || r.key === 'expenses' || r.key === 'liabilities' || r.key === 'payablesBalance';
                    const isPositiveGood = isExpenseOrCost ? r.diff <= 0 : r.diff >= 0;
                    return (
                      <tr key={r.key} className={r.key === 'netProfit' || r.key === 'assets' ? 'bg-slate-50/70 dark:bg-slate-950/50 font-semibold' : ''}>
                        <td className="py-2 pr-3 text-slate-800 dark:text-slate-100">{r.label}</td>
                        <td className="py-2 pr-3 text-right font-mono">{formatIDR(r.primaryValue)}</td>
                        <td className="py-2 pr-3 text-right font-mono text-slate-600 dark:text-slate-300">
                          {formatIDR(r.compareValue)}
                        </td>
                        <td
                          className={`py-2 pr-3 text-right font-mono ${
                            r.diff === 0
                              ? 'text-slate-500'
                              : isPositiveGood
                                ? 'text-teal-700 dark:text-teal-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {r.diff > 0 ? `+${formatIDR(r.diff)}` : formatIDR(r.diff)}
                        </td>
                        <td
                          className={`py-2 text-right font-mono ${
                            r.diffPct === null
                              ? 'text-slate-400'
                              : isPositiveGood
                                ? 'text-teal-700 dark:text-teal-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {r.diffPct === null ? '-' : `${r.diffPct > 0 ? '+' : ''}${r.diffPct}%`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Laba Rugi */}
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <h2 className="font-display text-sm font-semibold">
                  Laporan Laba Rugi (Income Statement)
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {startDate || endDate ? `${startDate || 'Awal'} s/d ${endDate || 'Sekarang'}` : 'Semua Periode'}
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1">
                  <span>Pendapatan Penjualan</span>
                  <span className="font-mono font-semibold">{formatIDR(data.statements.revenue)}</span>
                </div>
                <div className="flex justify-between py-1 text-slate-500">
                  <span>Harga Pokok Penjualan (HPP)</span>
                  <span className="font-mono">({formatIDR(data.statements.cogs)})</span>
                </div>
                <div className="flex justify-between py-2 border-t border-slate-200 dark:border-slate-800 font-semibold">
                  <span>Laba Kotor (Gross Profit)</span>
                  <span className="font-mono">{formatIDR(data.statements.grossProfit)}</span>
                </div>
                <div className="flex justify-between py-1 text-slate-500">
                  <span>Beban Operasional, Gaji &amp; Penyusutan</span>
                  <span className="font-mono">({formatIDR(data.statements.expenses)})</span>
                </div>
                <div className="flex justify-between py-2.5 border-t-2 border-slate-300 dark:border-slate-700 text-sm font-bold text-teal-700 dark:text-teal-400">
                  <span>Laba Bersih Periode Ini</span>
                  <span className="font-mono">{formatIDR(data.statements.netProfit)}</span>
                </div>
              </div>
            </div>

            {/* Neraca */}
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <div>
                  <h2 className="font-display text-sm font-semibold">Neraca (Balance Sheet)</h2>
                  <p className="text-[10px] font-mono text-slate-500">
                    Posisi s/d {endDate || 'Tanggal Berjalan'}
                  </p>
                </div>
                <span className="text-[11px] font-mono text-teal-700 dark:text-teal-400">
                  {data.statements.isBalanceSheetBalanced ? 'Aset = Kewajiban + Ekuitas (Valid)' : 'Periksa Selisih'}
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <p className="font-semibold text-slate-500">Aset</p>
                <div className="flex justify-between pl-2"><span>Kas &amp; Bank</span><span className="font-mono">{formatIDR(data.statements.cashAndBankBalance)}</span></div>
                <div className="flex justify-between pl-2"><span>Piutang Usaha</span><span className="font-mono">{formatIDR(data.statements.receivablesBalance)}</span></div>
                <div className="flex justify-between pl-2"><span>Persediaan Barang</span><span className="font-mono">{formatIDR(data.statements.inventoryBalance)}</span></div>
                <div className="flex justify-between pl-2"><span>PPN Masukan &amp; Pajak Dibayar Dimuka</span><span className="font-mono">{formatIDR(data.statements.taxInputBalance)}</span></div>
                <div className="flex justify-between pl-2"><span>Aset Tetap (Nilai Buku Neto)</span><span className="font-mono">{formatIDR(data.statements.fixedAssetsNetBalance)}</span></div>
                <div className="flex justify-between py-2 border-t border-slate-200 dark:border-slate-800 font-bold">
                  <span>Total Aset</span>
                  <span className="font-mono">{formatIDR(data.statements.assets)}</span>
                </div>

                <p className="font-semibold text-slate-500 pt-2">Kewajiban &amp; Ekuitas</p>
                <div className="flex justify-between pl-2"><span>Total Kewajiban (Utang &amp; Pajak)</span><span className="font-mono">{formatIDR(data.statements.liabilities)}</span></div>
                <div className="flex justify-between pl-2"><span>Ekuitas + Laba Tahun Berjalan</span><span className="font-mono">{formatIDR(data.statements.equityWithNetProfit)}</span></div>
                <div className="flex justify-between py-2 border-t-2 border-slate-300 dark:border-slate-700 font-bold text-teal-700 dark:text-teal-400">
                  <span>Total Kewajiban + Ekuitas</span>
                  <span className="font-mono">{formatIDR(data.statements.liabilities + data.statements.equityWithNetProfit)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* TAB 6: CASH FLOW STATEMENT */}
      {tab === 'cashflow' && data?.cashFlow && (() => {
        const cf = data.cashFlow;
        const filteredTx =
          cashFlowActivityFilter === 'ALL'
            ? cf.transactions
            : cf.transactions.filter((t) => t.activity === cashFlowActivityFilter);

        return (
          <div className="space-y-5">
            {/* Header & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>Laporan Arus Kas (Cash Flow Statement)</span>
                </h2>
                <p className="text-xs text-slate-500">
                  Metode Langsung (PSAK 2) · Periode {getPeriodLabel()} · Terrekonsiliasi langsung dari jurnal Kas &amp; Bank.
                </p>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={exportCashFlowCSV}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV Arus Kas</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenPrintCashFlow}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Arus Kas</span>
                </button>
              </div>
            </div>

            {/* 4 KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <p className="text-xs text-slate-500 dark:text-slate-400">Arus Kas Operasi</p>
                <p className={`mt-1 font-display text-xl font-bold font-mono tabular-nums ${cf.operatingCashFlow >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-amber-700 dark:text-amber-400'}`}>
                  {formatIDR(cf.operatingCashFlow)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">{cf.operatingItems.length} kelompok aktivitas</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <p className="text-xs text-slate-500 dark:text-slate-400">Arus Kas Investasi</p>
                <p className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatIDR(cf.investingCashFlow)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">Perolehan &amp; pelepasan aset tetap</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <p className="text-xs text-slate-500 dark:text-slate-400">Arus Kas Pendanaan</p>
                <p className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatIDR(cf.financingCashFlow)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">Ekuitas, prive &amp; pendanaan</p>
              </div>
              <div className="p-4 rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/20">
                <p className="text-xs text-slate-600 dark:text-slate-300">Saldo Kas &amp; Bank Akhir</p>
                <p className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400 whitespace-nowrap">
                  {formatIDR(cf.closingCashBalance)}
                </p>
                <p className="mt-0.5 text-[11px] font-mono text-slate-500">
                  <span className="whitespace-nowrap">Awal {formatIDR(cf.openingCashBalance)}</span>
                  {' · '}
                  <span className="whitespace-nowrap">
                    {cf.netCashChange >= 0 ? `+${formatIDR(cf.netCashChange)}` : formatIDR(cf.netCashChange)}
                  </span>
                </p>
              </div>
            </div>

            {/* Period Comparison Table when active */}
            {data.cashFlowComparison && (
              <div className="p-5 rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 overflow-x-auto space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <GitCompare className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>Perbandingan Arus Kas Antar Periode</span>
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500">
                    Utama: {data.cashFlowComparison.primaryPeriod.startDate} s/d {data.cashFlowComparison.primaryPeriod.endDate} vs Pembanding: {data.cashFlowComparison.comparePeriod.startDate} s/d {data.cashFlowComparison.comparePeriod.endDate}
                  </span>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                      <th className="py-2 pr-3 font-medium">Komponen Arus Kas</th>
                      <th className="py-2 pr-3 font-medium text-right">
                        Periode Utama ({data.cashFlowComparison.primaryPeriod.startDate} – {data.cashFlowComparison.primaryPeriod.endDate})
                      </th>
                      <th className="py-2 pr-3 font-medium text-right">
                        Pembanding ({data.cashFlowComparison.comparePeriod.startDate} – {data.cashFlowComparison.comparePeriod.endDate})
                      </th>
                      <th className="py-2 pr-3 font-medium text-right">Selisih (Rp)</th>
                      <th className="py-2 font-medium text-right">Perubahan (%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.cashFlowComparison.rows.map((r) => (
                      <tr key={r.key} className={r.key === 'closingCashBalance' || r.key === 'netCashChange' ? 'bg-slate-50/70 dark:bg-slate-950/50 font-semibold' : ''}>
                        <td className="py-2 pr-3">{r.label}</td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap">{formatIDR(r.primaryValue)}</td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                          {formatIDR(r.compareValue)}
                        </td>
                        <td className={`py-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap ${r.diff === 0 ? 'text-slate-500' : r.diff > 0 ? 'text-teal-700 dark:text-teal-400' : 'text-amber-700 dark:text-amber-400'}`}>
                          {r.diff > 0 ? `+${formatIDR(r.diff)}` : formatIDR(r.diff)}
                        </td>
                        <td className={`py-2 text-right font-mono tabular-nums whitespace-nowrap ${r.diffPct === null ? 'text-slate-400' : r.diffPct >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-amber-700 dark:text-amber-400'}`}>
                          {r.diffPct === null ? '-' : `${r.diffPct > 0 ? '+' : ''}${r.diffPct}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Structured PSAK 2 Cash Flow Statement */}
              <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-display text-sm font-semibold">Rincian Arus Kas per Aktivitas</h3>
                  <span className="text-[11px] font-mono text-teal-700 dark:text-teal-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{cf.isReconciled ? 'Terrekonsiliasi = Saldo Kas Neraca' : 'Periksa Selisih Kas'}</span>
                  </span>
                </div>

                {/* A. Operating */}
                <div className="space-y-1.5 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">A. Aktivitas Operasi</p>
                  {cf.operatingItems.map((item) => (
                    <div key={item.key} className="flex justify-between py-1 pl-3 text-slate-600 dark:text-slate-300">
                      <span>{item.label} <span className="text-[10px] text-slate-400">({item.txCount}x)</span></span>
                      <span className="font-mono tabular-nums">{formatIDR(item.amount)}</span>
                    </div>
                  ))}
                  {cf.operatingItems.length === 0 && (
                    <p className="pl-3 text-slate-400">Tidak ada arus kas operasi pada periode ini.</p>
                  )}
                  <div className="flex justify-between py-1.5 border-t border-slate-200 dark:border-slate-800 font-semibold">
                    <span>Arus Kas Bersih Aktivitas Operasi</span>
                    <span className="font-mono tabular-nums">{formatIDR(cf.operatingCashFlow)}</span>
                  </div>
                </div>

                {/* B. Investing */}
                <div className="space-y-1.5 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">B. Aktivitas Investasi</p>
                  {cf.investingItems.map((item) => (
                    <div key={item.key} className="flex justify-between py-1 pl-3 text-slate-600 dark:text-slate-300">
                      <span>{item.label} <span className="text-[10px] text-slate-400">({item.txCount}x)</span></span>
                      <span className="font-mono tabular-nums">{formatIDR(item.amount)}</span>
                    </div>
                  ))}
                  {cf.investingItems.length === 0 && (
                    <p className="pl-3 text-slate-400">Tidak ada arus kas investasi pada periode ini.</p>
                  )}
                  <div className="flex justify-between py-1.5 border-t border-slate-200 dark:border-slate-800 font-semibold">
                    <span>Arus Kas Bersih Aktivitas Investasi</span>
                    <span className="font-mono tabular-nums">{formatIDR(cf.investingCashFlow)}</span>
                  </div>
                </div>

                {/* C. Financing */}
                <div className="space-y-1.5 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">C. Aktivitas Pendanaan</p>
                  {cf.financingItems.map((item) => (
                    <div key={item.key} className="flex justify-between py-1 pl-3 text-slate-600 dark:text-slate-300">
                      <span>{item.label} <span className="text-[10px] text-slate-400">({item.txCount}x)</span></span>
                      <span className="font-mono tabular-nums">{formatIDR(item.amount)}</span>
                    </div>
                  ))}
                  {cf.financingItems.length === 0 && (
                    <p className="pl-3 text-slate-400">Tidak ada arus kas pendanaan pada periode ini.</p>
                  )}
                  <div className="flex justify-between py-1.5 border-t border-slate-200 dark:border-slate-800 font-semibold">
                    <span>Arus Kas Bersih Aktivitas Pendanaan</span>
                    <span className="font-mono tabular-nums">{formatIDR(cf.financingCashFlow)}</span>
                  </div>
                </div>

                {/* Reconciliation Totals */}
                <div className="pt-2 border-t-2 border-slate-300 dark:border-slate-700 space-y-1.5 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span>Kenaikan / (Penurunan) Bersih Kas &amp; Setara Kas</span>
                    <span className="font-mono tabular-nums">{formatIDR(cf.netCashChange)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Saldo Kas &amp; Bank Awal Periode</span>
                    <span className="font-mono tabular-nums">{formatIDR(cf.openingCashBalance)}</span>
                  </div>
                  <div className="flex justify-between py-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-teal-700 dark:text-teal-400">
                    <span>Saldo Kas &amp; Bank Akhir Periode</span>
                    <span className="font-mono tabular-nums">{formatIDR(cf.closingCashBalance)}</span>
                  </div>
                  {cf.internalTransferVolume > 0 && (
                    <p className="text-[11px] text-slate-500">
                      Catatan: Terdapat transfer internal antar rekening Kas/Bank sebesar{' '}
                      <span className="font-mono font-semibold">{formatIDR(cf.internalTransferVolume)}</span>{' '}
                      (dinetralkan sehingga tidak menggandakan arus kas).
                    </p>
                  )}
                </div>
              </div>

              {/* Cash & Bank Account Breakdown */}
              <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 overflow-x-auto h-fit">
                <h3 className="font-display text-sm font-semibold">Mutasi per Rekening Kas &amp; Bank</h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                      <th className="py-2 pr-2 font-medium">Rekening</th>
                      <th className="py-2 pr-2 font-medium text-right whitespace-nowrap">Awal</th>
                      <th className="py-2 pr-2 font-medium text-right whitespace-nowrap">Masuk</th>
                      <th className="py-2 pr-2 font-medium text-right whitespace-nowrap">Keluar</th>
                      <th className="py-2 font-medium text-right whitespace-nowrap">Akhir</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {cf.accountMovements.map((acc) => (
                      <tr key={acc.code}>
                        <td className="py-2 pr-2">
                          <p className="font-mono font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">{acc.code}</p>
                          <p className="text-[11px] text-slate-500 truncate max-w-[140px]">{acc.name}</p>
                        </td>
                        <td className="py-2 pr-2 text-right font-mono tabular-nums whitespace-nowrap">{formatIDR(acc.openingBalance)}</td>
                        <td className="py-2 pr-2 text-right font-mono tabular-nums whitespace-nowrap text-teal-700 dark:text-teal-400">
                          {formatIDR(acc.inflow)}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono tabular-nums whitespace-nowrap text-amber-700 dark:text-amber-400">
                          {formatIDR(acc.outflow)}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums whitespace-nowrap font-bold">{formatIDR(acc.closingBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Detailed Cash Transactions Table */}
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold">
                  Daftar Mutasi Transaksi Kas &amp; Bank ({filteredTx.length})
                </h3>
                <div className="flex flex-wrap items-center gap-1 no-print">
                  {(
                    [
                      ['ALL', 'Semua'],
                      ['OPERATING', 'Operasi'],
                      ['INVESTING', 'Investasi'],
                      ['FINANCING', 'Pendanaan'],
                      ['INTERNAL_TRANSFER', 'Transfer Internal'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setCashFlowActivityFilter(k)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                        cashFlowActivityFilter === k
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <th className="py-2 pr-2 font-medium">Tanggal</th>
                    <th className="py-2 pr-2 font-medium">No. Jurnal</th>
                    <th className="py-2 pr-2 font-medium">Aktivitas</th>
                    <th className="py-2 pr-2 font-medium">Uraian Transaksi</th>
                    <th className="py-2 pr-2 font-medium text-right">Kas Masuk</th>
                    <th className="py-2 pr-2 font-medium text-right">Kas Keluar</th>
                    <th className="py-2 font-medium text-right">Dampak Bersih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredTx.map((t) => (
                    <tr key={t.journalId}>
                      <td className="py-2 pr-2 font-mono">{t.journalDate}</td>
                      <td className="py-2 pr-2 font-mono">{t.journalNo}</td>
                      <td className="py-2 pr-2 text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                        {t.activity === 'INTERNAL_TRANSFER' ? 'TRANSFER' : t.activity}
                      </td>
                      <td className="py-2 pr-2">
                        <p className="text-slate-800 dark:text-slate-100">{t.description}</p>
                        <p className="text-[11px] text-slate-500">{t.categoryLabel}</p>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums text-teal-700 dark:text-teal-400">
                        {t.cashIn > 0 ? formatIDR(t.cashIn) : '-'}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {t.cashOut > 0 ? formatIDR(t.cashOut) : '-'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold">
                        {t.netCash > 0 ? `+${formatIDR(t.netCash)}` : formatIDR(t.netCash)}
                      </td>
                    </tr>
                  ))}
                  {filteredTx.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        Tidak ada mutasi kas/bank pada filter ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

import React, { useEffect } from 'react';
import { Printer, X, CheckCircle2 } from 'lucide-react';
import { formatIDR } from '../utils/format';

export interface PrintableLedgerEntry {
  id: number;
  journal_no: string;
  journal_date: string;
  source_type: string;
  description: string;
  account_code: string;
  account_name: string;
  debit: number;
  credit: number;
  memo: string;
  runningBalance: number;
  dailyBalance: number;
  isLastOfDayForAccount: boolean;
}

export interface PrintableLedgerDailySummary {
  date: string;
  debitTotal: number;
  creditTotal: number;
  closingBalance: number | null;
}

export interface PrintableCashFlowItem {
  key: string;
  label: string;
  amount: number;
  txCount: number;
}

export interface PrintableCashAccountMovement {
  code: string;
  name: string;
  openingBalance: number;
  inflow: number;
  outflow: number;
  netChange: number;
  closingBalance: number;
}

export interface PrintableCashFlowData {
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
  operatingItems: PrintableCashFlowItem[];
  investingItems: PrintableCashFlowItem[];
  financingItems: PrintableCashFlowItem[];
  accountMovements: PrintableCashAccountMovement[];
}

export interface PrintableCashFlowComparison {
  primaryPeriod: { startDate: string; endDate: string };
  comparePeriod: { startDate: string; endDate: string };
  rows: Array<{
    key: string;
    label: string;
    primaryValue: number;
    compareValue: number;
    diff: number;
    diffPct: number | null;
  }>;
}

export type PrintAccountingReportPayload =
  | {
      kind: 'GENERAL_LEDGER';
      companyName?: string;
      accountLabel: string;
      periodLabel: string;
      openingBalance: number | null;
      totalDebit: number;
      totalCredit: number;
      closingBalance: number | null;
      entries: PrintableLedgerEntry[];
      dailySummaries: PrintableLedgerDailySummary[];
      hasAccountFilter: boolean;
    }
  | {
      kind: 'CASH_FLOW';
      companyName?: string;
      periodLabel: string;
      cashFlow: PrintableCashFlowData;
      comparison?: PrintableCashFlowComparison | null;
    };

interface PrintAccountingReportModalProps {
  report: PrintAccountingReportPayload | null;
  onClose: () => void;
}

export const PrintAccountingReportModal: React.FC<PrintAccountingReportModalProps> = ({
  report,
  onClose,
}) => {
  useEffect(() => {
    if (!report) return;
    document.body.classList.add('printing-voucher');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('printing-voucher');
      window.removeEventListener('keydown', onKey);
    };
  }, [report, onClose]);

  if (!report) return null;

  const docTitle =
    report.kind === 'GENERAL_LEDGER'
      ? 'LAPORAN BUKU BESAR (GENERAL LEDGER)'
      : 'LAPORAN ARUS KAS (CASH FLOW STATEMENT)';

  const printedAt = new Date().toISOString().slice(0, 10);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau cetak ${docTitle}`}
    >
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top Action Bar (Hidden on print) */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950 no-print">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              Pratinjau Cetak · <span className="text-teal-700 dark:text-teal-400">{docTitle}</span>
            </p>
            <p className="text-[11px] text-slate-500">
              Format siap cetak resmi lengkap dengan saldo &amp; total periode.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Laporan</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau cetak laporan"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet */}
        <div id="print-voucher-sheet" className="p-6 overflow-y-auto space-y-5 bg-white text-slate-900">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
            <div>
              <p className="font-display text-base font-bold tracking-tight text-slate-900">
                {report.companyName || 'AKUNTABLE ERP & POS'}
              </p>
              <p className="text-xs font-semibold text-teal-800 mt-0.5">{docTitle}</p>
              <p className="text-xs text-slate-600 mt-1">
                {report.kind === 'GENERAL_LEDGER'
                  ? `Akun: ${report.accountLabel}`
                  : 'Metode Langsung (PSAK 2) · Terrekonsiliasi dengan Buku Besar Kas & Bank'}
              </p>
            </div>
            <div className="text-right space-y-1">
              <p className="text-[11px] text-slate-500 uppercase tracking-wider">Periode Laporan</p>
              <p className="font-mono text-xs font-bold text-slate-900">{report.periodLabel}</p>
              <p className="text-[11px] font-mono text-slate-600">Dicetak: {printedAt}</p>
            </div>
          </div>

          {report.kind === 'GENERAL_LEDGER' ? (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Jumlah Baris</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">{report.entries.length} transaksi</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Total Debit</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">{formatIDR(report.totalDebit)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Total Kredit</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">{formatIDR(report.totalCredit)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">
                    {report.hasAccountFilter ? 'Saldo Akhir Akun' : 'Saldo Awal / Akhir'}
                  </p>
                  <p className="font-mono font-bold text-teal-800 mt-0.5">
                    {report.hasAccountFilter && report.closingBalance !== null
                      ? formatIDR(report.closingBalance)
                      : 'Multi-Akun'}
                  </p>
                </div>
              </div>

              {/* Main Ledger Table */}
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-y border-slate-300 bg-slate-100 text-left text-slate-700">
                    <th className="py-2 px-2 font-semibold">Tanggal</th>
                    <th className="py-2 px-2 font-semibold">No. Jurnal</th>
                    <th className="py-2 px-2 font-semibold">Akun</th>
                    <th className="py-2 px-2 font-semibold">Keterangan</th>
                    <th className="py-2 px-2 font-semibold text-right">Debit</th>
                    <th className="py-2 px-2 font-semibold text-right">Kredit</th>
                    <th className="py-2 px-2 font-semibold text-right">Saldo</th>
                    <th className="py-2 px-2 font-semibold text-right">Saldo Harian</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {report.hasAccountFilter && report.openingBalance !== null && (
                    <tr className="bg-slate-50 font-semibold text-slate-700">
                      <td colSpan={4} className="py-2 px-2">
                        Saldo Awal Akun Sebelum Periode
                      </td>
                      <td className="py-2 px-2 text-right font-mono">-</td>
                      <td className="py-2 px-2 text-right font-mono">-</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">
                        {formatIDR(report.openingBalance)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">
                        {formatIDR(report.openingBalance)}
                      </td>
                    </tr>
                  )}
                  {report.entries.map((row) => (
                    <tr key={row.id}>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">{row.journal_date}</td>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">{row.journal_no}</td>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                        {row.account_code} · {row.account_name}
                      </td>
                      <td className="py-1.5 px-2 text-slate-700">{row.memo || row.description}</td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.debit > 0 ? formatIDR(row.debit) : '-'}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.credit > 0 ? formatIDR(row.credit) : '-'}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatIDR(row.runningBalance)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap font-semibold text-teal-800">
                        {row.isLastOfDayForAccount ? formatIDR(row.dailyBalance) : '—'}
                      </td>
                    </tr>
                  ))}
                  {report.entries.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-4 text-center text-slate-500">
                        Tidak ada mutasi jurnal pada filter yang dipilih.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
                    <td colSpan={4} className="py-2.5 px-2 text-right">
                      TOTAL DEBIT &amp; KREDIT (TRANSAKSI TERAKHIR)
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIDR(report.totalDebit)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIDR(report.totalCredit)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-teal-800">
                      {report.hasAccountFilter && report.closingBalance !== null
                        ? formatIDR(report.closingBalance)
                        : '-'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-teal-800">
                      {report.hasAccountFilter && report.closingBalance !== null
                        ? formatIDR(report.closingBalance)
                        : '-'}
                    </td>
                  </tr>
                </tfoot>
              </table>

              {report.hasAccountFilter && report.dailySummaries.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-semibold text-slate-800">Rekapitulasi Saldo Harian</p>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-y border-slate-300 bg-slate-50 text-left text-slate-600">
                        <th className="py-1.5 px-2 font-medium">Tanggal</th>
                        <th className="py-1.5 px-2 font-medium text-right">Mutasi Debit</th>
                        <th className="py-1.5 px-2 font-medium text-right">Mutasi Kredit</th>
                        <th className="py-1.5 px-2 font-medium text-right">Saldo Akhir Hari</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {report.dailySummaries.map((d) => (
                        <tr key={d.date}>
                          <td className="py-1.5 px-2 font-mono">{d.date}</td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(d.debitTotal)}</td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(d.creditTotal)}</td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums font-semibold text-teal-800">
                            {d.closingBalance !== null ? formatIDR(d.closingBalance) : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Cash Flow Reconciliation Banner */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Arus Kas Operasi</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">
                    {formatIDR(report.cashFlow.operatingCashFlow)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Arus Kas Investasi</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">
                    {formatIDR(report.cashFlow.investingCashFlow)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Arus Kas Pendanaan</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">
                    {formatIDR(report.cashFlow.financingCashFlow)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase">Saldo Kas Akhir</p>
                  <p className="font-mono font-bold text-teal-800 mt-0.5">
                    {formatIDR(report.cashFlow.closingCashBalance)}
                  </p>
                </div>
              </div>

              {/* Cash Flow Statement Table */}
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-y border-slate-300 bg-slate-100 text-left text-slate-700">
                    <th className="py-2 px-2.5 font-semibold">Aktivitas &amp; Komponen Arus Kas</th>
                    <th className="py-2 px-2.5 font-semibold text-right w-24">Jml Transaksi</th>
                    <th className="py-2 px-2.5 font-semibold text-right w-44">Jumlah (IDR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr className="bg-slate-50 font-semibold text-slate-800">
                    <td colSpan={3} className="py-2 px-2.5">A. Arus Kas dari Aktivitas Operasi</td>
                  </tr>
                  {report.cashFlow.operatingItems.map((item) => (
                    <tr key={item.key}>
                      <td className="py-1.5 px-2.5 pl-6 text-slate-700">{item.label}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-500">{item.txCount}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{formatIDR(item.amount)}</td>
                    </tr>
                  ))}
                  {report.cashFlow.operatingItems.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 px-2.5 pl-6 text-slate-400">Tidak ada arus kas operasi.</td>
                    </tr>
                  )}
                  <tr className="bg-slate-50/70 font-semibold">
                    <td colSpan={2} className="py-2 px-2.5">Arus Kas Bersih dari Aktivitas Operasi</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {formatIDR(report.cashFlow.operatingCashFlow)}
                    </td>
                  </tr>

                  <tr className="bg-slate-50 font-semibold text-slate-800">
                    <td colSpan={3} className="py-2 px-2.5">B. Arus Kas dari Aktivitas Investasi</td>
                  </tr>
                  {report.cashFlow.investingItems.map((item) => (
                    <tr key={item.key}>
                      <td className="py-1.5 px-2.5 pl-6 text-slate-700">{item.label}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-500">{item.txCount}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{formatIDR(item.amount)}</td>
                    </tr>
                  ))}
                  {report.cashFlow.investingItems.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 px-2.5 pl-6 text-slate-400">Tidak ada arus kas investasi.</td>
                    </tr>
                  )}
                  <tr className="bg-slate-50/70 font-semibold">
                    <td colSpan={2} className="py-2 px-2.5">Arus Kas Bersih dari Aktivitas Investasi</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {formatIDR(report.cashFlow.investingCashFlow)}
                    </td>
                  </tr>

                  <tr className="bg-slate-50 font-semibold text-slate-800">
                    <td colSpan={3} className="py-2 px-2.5">C. Arus Kas dari Aktivitas Pendanaan</td>
                  </tr>
                  {report.cashFlow.financingItems.map((item) => (
                    <tr key={item.key}>
                      <td className="py-1.5 px-2.5 pl-6 text-slate-700">{item.label}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-500">{item.txCount}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{formatIDR(item.amount)}</td>
                    </tr>
                  ))}
                  {report.cashFlow.financingItems.length === 0 && (
                    <tr>
                      <td colSpan={3} className="py-2 px-2.5 pl-6 text-slate-400">Tidak ada arus kas pendanaan.</td>
                    </tr>
                  )}
                  <tr className="bg-slate-50/70 font-semibold">
                    <td colSpan={2} className="py-2 px-2.5">Arus Kas Bersih dari Aktivitas Pendanaan</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {formatIDR(report.cashFlow.financingCashFlow)}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-300 font-semibold">
                    <td colSpan={2} className="py-2 px-2.5">Kenaikan / (Penurunan) Bersih Kas &amp; Setara Kas</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {formatIDR(report.cashFlow.netCashChange)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="py-1.5 px-2.5 text-slate-600">Saldo Kas &amp; Setara Kas Awal Periode</td>
                    <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatIDR(report.cashFlow.openingCashBalance)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-slate-900 bg-slate-100 font-bold text-slate-900 text-sm">
                    <td colSpan={2} className="py-2.5 px-2.5">
                      SALDO KAS &amp; SETARA KAS AKHIR PERIODE
                      {report.cashFlow.isReconciled && (
                        <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-semibold text-teal-800">
                          <CheckCircle2 className="w-3 h-3" /> TERREKONSILIASI
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-teal-800">
                      {formatIDR(report.cashFlow.closingCashBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>

              {/* Cash & Bank Account Breakdown */}
              <div className="space-y-2 pt-2">
                <p className="text-xs font-semibold text-slate-800">Rincian Mutasi Akun Kas &amp; Bank</p>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-y border-slate-300 bg-slate-50 text-left text-slate-600">
                      <th className="py-1.5 px-2 font-medium">Akun Kas / Bank</th>
                      <th className="py-1.5 px-2 font-medium text-right">Saldo Awal</th>
                      <th className="py-1.5 px-2 font-medium text-right">Kas Masuk</th>
                      <th className="py-1.5 px-2 font-medium text-right">Kas Keluar</th>
                      <th className="py-1.5 px-2 font-medium text-right">Saldo Akhir</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {report.cashFlow.accountMovements.map((m) => (
                      <tr key={m.code}>
                        <td className="py-1.5 px-2 font-mono">{m.code} · {m.name}</td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(m.openingBalance)}</td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(m.inflow)}</td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(m.outflow)}</td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums font-semibold text-teal-800">
                          {formatIDR(m.closingBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {report.comparison && (
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-semibold text-slate-800">Perbandingan Arus Kas Antar Periode</p>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-y border-slate-300 bg-slate-50 text-left text-slate-600">
                        <th className="py-1.5 px-2 font-medium">Komponen</th>
                        <th className="py-1.5 px-2 font-medium text-right">
                          Utama ({report.comparison.primaryPeriod.startDate} – {report.comparison.primaryPeriod.endDate})
                        </th>
                        <th className="py-1.5 px-2 font-medium text-right">
                          Pembanding ({report.comparison.comparePeriod.startDate} – {report.comparison.comparePeriod.endDate})
                        </th>
                        <th className="py-1.5 px-2 font-medium text-right">Selisih</th>
                        <th className="py-1.5 px-2 font-medium text-right">%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {report.comparison.rows.map((r) => (
                        <tr key={r.key}>
                          <td className="py-1.5 px-2">{r.label}</td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(r.primaryValue)}</td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatIDR(r.compareValue)}</td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                            {r.diff > 0 ? `+${formatIDR(r.diff)}` : formatIDR(r.diff)}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                            {r.diffPct === null ? '-' : `${r.diffPct > 0 ? '+' : ''}${r.diffPct}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* Signatures */}
          <div className="grid grid-cols-3 gap-6 pt-6 text-center text-xs text-slate-600">
            <div>
              <p className="font-medium">Disiapkan Oleh,</p>
              <div className="h-14 border-b border-slate-300 mt-4" />
              <p className="mt-1 text-[11px]">Staff Accounting / Finance</p>
            </div>
            <div>
              <p className="font-medium">Diperiksa Oleh,</p>
              <div className="h-14 border-b border-slate-300 mt-4" />
              <p className="mt-1 text-[11px]">Accounting Manager</p>
            </div>
            <div>
              <p className="font-medium">Disetujui Oleh,</p>
              <div className="h-14 border-b border-slate-300 mt-4" />
              <p className="mt-1 text-[11px]">Direktur / Pimpinan</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

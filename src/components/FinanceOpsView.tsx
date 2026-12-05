import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, Plus, Pencil, Trash2, ShieldCheck, Printer, ArrowDownCircle } from 'lucide-react';
import { apiFetch, formatIDR } from '../utils/format';
import { getAllowedFinanceOpsTabs, hasAnyPermission, type FinanceOpsTab } from '../utils/rbac';
import { PrintVoucherModal, type PrintVoucherData } from './PrintVoucherModal';

interface CashBankRow {
  id: number;
  trx_no: string;
  trx_date: string;
  trx_type: string;
  from_account_code: string;
  to_account_code: string;
  amount: number;
  memo: string;
  status?: string;
  is_validated?: number;
  validated_by?: string;
  journal_no?: string;
}

interface FixedAssetRow {
  id: number;
  asset_code: string;
  name: string;
  category: string;
  acquisition_date: string;
  acquisition_cost: number;
  useful_life_months: number;
  accumulated_dep: number;
  status?: string;
  disposal_date?: string;
  disposal_type?: string;
  disposal_proceeds?: number;
  disposal_note?: string;
}

interface OpsResponse {
  cashTransactions: CashBankRow[];
  fixedAssets: FixedAssetRow[];
  taxRates: Array<{ id: number; code: string; name: string; rate_percent: number; direction: string; account_code: string }>;
  boms: Array<{ id: number; bom_code: string; name: string; finished_product_name: string; output_qty: number; labor_cost: number; overhead_cost: number }>;
  productionOrders: Array<{ id: number; order_no: string; bom_name: string; qty_produced: number; total_cost: number; status: string }>;
  employees: Array<{ id: number; nik: string; name: string; department: string; position: string; base_salary: number; allowance: number }>;
  payrollRuns: Array<{ id: number; period_label: string; employee_count: number; total_gross: number; total_pph21: number; total_net: number }>;
  accounts: Array<{ code: string; name: string; type: string }>;
}

interface FinanceOpsViewProps {
  companyId: number;
  branchId: number;
  warehouseId: number;
  companyName?: string;
  userRole: string;
  onDataChanged: () => void;
}

export const FinanceOpsView: React.FC<FinanceOpsViewProps> = ({ companyId, branchId, warehouseId, companyName, userRole, onDataChanged }) => {
  const allowedTabs = getAllowedFinanceOpsTabs(userRole);
  const [data, setData] = useState<OpsResponse | null>(null);
  const [tab, setTab] = useState<FinanceOpsTab>(() => getAllowedFinanceOpsTabs(userRole)[0] ?? 'cashbank');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [printVoucher, setPrintVoucher] = useState<PrintVoucherData | null>(null);

  // Cash/Bank form (Create or Edit)
  const [editingCbId, setEditingCbId] = useState<number | null>(null);
  const [editingCbNo, setEditingCbNo] = useState('');
  const [confirmDeleteCbId, setConfirmDeleteCbId] = useState<number | null>(null);
  const [cbType, setCbType] = useState<'TRANSFER' | 'CASH_IN' | 'CASH_OUT'>('TRANSFER');
  const [cbDate, setCbDate] = useState(new Date().toISOString().slice(0, 10));
  const [fromAcc, setFromAcc] = useState('1-1100');
  const [toAcc, setToAcc] = useState('1-1000');
  const [cbAmt, setCbAmt] = useState('5000000');
  const [cbMemo, setCbMemo] = useState('Pengisian Kasir dari Bank BCA');

  // Fixed Asset Acquisition & Disposal State
  const [showAddAsset, setShowAddAsset] = useState(false);
  const [faCode, setFaCode] = useState('');
  const [faName, setFaName] = useState('');
  const [faCat, setFaCat] = useState('Peralatan & Mesin');
  const [faDate, setFaDate] = useState(new Date().toISOString().slice(0, 10));
  const [faCost, setFaCost] = useState('15000000');
  const [faLife, setFaLife] = useState('48');
  const [faFundAcc, setFaFundAcc] = useState('1-1100');

  const [disposingAsset, setDisposingAsset] = useState<FixedAssetRow | null>(null);
  const [dispType, setDispType] = useState<'SALE' | 'WRITEOFF'>('SALE');
  const [dispDate, setDispDate] = useState(new Date().toISOString().slice(0, 10));
  const [dispProceeds, setDispProceeds] = useState('0');
  const [dispAcc, setDispAcc] = useState('1-1100');
  const [dispNote, setDispNote] = useState('');

  // Tax form
  const [taxCode, setTaxCode] = useState('');
  const [taxName, setTaxName] = useState('');
  const [taxPct, setTaxPct] = useState('12');

  // Production
  const [bomId, setBomId] = useState(0);
  const [batches, setBatches] = useState('1');

  // Payroll
  const [payrollPeriod, setPayrollPeriod] = useState('Desember 2026');

  const loadOps = async () => {
    setError('');
    try {
      const res = await apiFetch<OpsResponse>(`/api/ops?companyId=${companyId}`);
      setData(res);
      if (res.boms.length > 0 && bomId === 0) setBomId(res.boms[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat operasional.');
    }
  };

  useEffect(() => {
    setBomId(0);
    loadOps();
  }, [companyId]);

  useEffect(() => {
    if (allowedTabs.length > 0 && !allowedTabs.includes(tab)) {
      setTab(allowedTabs[0]);
    }
  }, [userRole]);

  const resetCashBankForm = () => {
    setEditingCbId(null);
    setEditingCbNo('');
    setCbType('TRANSFER');
    setCbDate(new Date().toISOString().slice(0, 10));
    setFromAcc('1-1100');
    setToAcc('1-1000');
    setCbAmt('5000000');
    setCbMemo('Pengisian Kasir dari Bank BCA');
  };

  const startEditCashBank = (c: CashBankRow) => {
    setError('');
    setSuccess('');
    setEditingCbId(c.id);
    setEditingCbNo(c.trx_no);
    setCbType((c.trx_type as 'TRANSFER' | 'CASH_IN' | 'CASH_OUT') || 'TRANSFER');
    setCbDate(c.trx_date);
    setFromAcc(c.from_account_code);
    setToAcc(c.to_account_code);
    setCbAmt(String(c.amount));
    setCbMemo(c.memo);
  };

  const submitCashBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (editingCbId) {
        await apiFetch(`/api/ops/cash-bank/${editingCbId}`, {
          method: 'PUT',
          body: JSON.stringify({
            trxDate: cbDate,
            trxType: cbType,
            fromAccountCode: fromAcc,
            toAccountCode: toAcc,
            amount: Number(cbAmt),
            memo: cbMemo,
          }),
        });
        setSuccess(`Transaksi ${editingCbNo} & jurnal terkait berhasil diperbarui.`);
      } else {
        await apiFetch('/api/ops/cash-bank', {
          method: 'POST',
          body: JSON.stringify({
            companyId,
            branchId,
            trxDate: cbDate,
            trxType: cbType,
            fromAccountCode: fromAcc,
            toAccountCode: toAcc,
            amount: Number(cbAmt),
            memo: cbMemo,
          }),
        });
        setSuccess('Transaksi Kas & Bank tercatat beserta jurnal otomatis.');
      }
      resetCashBankForm();
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat kas/bank.');
    }
  };

  const validateCashBank = async (c: CashBankRow) => {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/ops/cash-bank/${c.id}/validate`, { method: 'POST' });
      setSuccess(`Transaksi ${c.trx_no} tervalidasi dan dikunci.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memvalidasi transaksi kas/bank.');
    }
  };

  const deleteCashBank = async (c: CashBankRow) => {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/ops/cash-bank/${c.id}`, { method: 'DELETE' });
      setConfirmDeleteCbId(null);
      setSuccess(`Transaksi ${c.trx_no} dan jurnal terkait telah dihapus.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus transaksi kas/bank.');
    }
  };

  const openPrintCashBank = (c: CashBankRow) => {
    const accMap = new Map((data?.accounts || []).map((a) => [a.code, a.name]));
    setPrintVoucher({
      docType: 'CASH_BANK',
      docNo: c.trx_no,
      docDate: c.trx_date,
      companyName,
      subtitle: `${c.trx_type} · ${c.memo}`,
      referenceNo: c.journal_no || undefined,
      statusLabel: c.status || 'POSTED',
      isValidated: Boolean(c.is_validated),
      validatedBy: c.validated_by || undefined,
      lines: [
        {
          label: `${c.to_account_code} · ${accMap.get(c.to_account_code) || 'Akun Tujuan'}`,
          sublabel: c.memo,
          debit: c.amount,
          credit: 0,
        },
        {
          label: `${c.from_account_code} · ${accMap.get(c.from_account_code) || 'Akun Sumber'}`,
          sublabel: c.memo,
          debit: 0,
          credit: c.amount,
        },
      ],
      totalDebit: c.amount,
      totalCredit: c.amount,
      grandTotal: c.amount,
    });
  };

  const handleAddFixedAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const res = await apiFetch<{ assetCode: string; journalNo: string }>('/api/ops/assets', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          branchId,
          assetCode: faCode,
          name: faName,
          category: faCat,
          acquisitionDate: faDate,
          acquisitionCost: Number(faCost),
          usefulLifeMonths: Number(faLife),
          fundingAccountCode: faFundAcc,
        }),
      });
      setFaCode('');
      setFaName('');
      setShowAddAsset(false);
      setSuccess(`Aset tetap ${res.assetCode} ditambahkan & jurnal perolehan ${res.journalNo} diposting.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah aset tetap.');
    }
  };

  const handleDisposeAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disposingAsset) return;
    setError('');
    setSuccess('');
    try {
      const res = await apiFetch<{ assetCode: string; journalNo: string; gainOrLoss: number }>(
        `/api/ops/assets/${disposingAsset.id}/dispose`,
        {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            disposalDate: dispDate,
            disposalType: dispType,
            proceedsAmount: dispType === 'SALE' ? Number(dispProceeds) : 0,
            proceedsAccountCode: dispAcc,
            note: dispNote,
          }),
        },
      );
      setDisposingAsset(null);
      setDispNote('');
      setSuccess(`Aset tetap ${res.assetCode} dilepas/dikurangi via jurnal ${res.journalNo}.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengurangi aset tetap.');
    }
  };

  const runDepreciation = async () => {
    setError('');
    try {
      const res = await apiFetch<{ totalDepreciation: number }>('/api/ops/assets/depreciate', {
        method: 'POST',
        body: JSON.stringify({ companyId, branchId }),
      });
      setSuccess(`Penyusutan bulanan berhasil diposting: ${formatIDR(res.totalDepreciation)}.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Penyusutan gagal.');
    }
  };

  const submitTaxRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/ops/tax-rates', {
        method: 'POST',
        body: JSON.stringify({ companyId, code: taxCode, name: taxName, ratePercent: Number(taxPct), direction: 'OUTPUT', accountCode: '2-1200' }),
      });
      setTaxCode('');
      setTaxName('');
      setSuccess('Tarif pajak diperbarui dan langsung aktif di POS & Faktur.');
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan tarif pajak.');
    }
  };

  const runProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ orderNo: string; producedQty: number }>('/api/ops/production', {
        method: 'POST',
        body: JSON.stringify({ companyId, branchId, warehouseId, bomId, batches: Number(batches) }),
      });
      setSuccess(`Produksi ${res.orderNo} selesai (${res.producedQty} unit). Bahan baku dipotong & HPP diperbarui.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Produksi gagal.');
    }
  };

  const runPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ totalNet: number }>('/api/ops/payroll', {
        method: 'POST',
        body: JSON.stringify({ companyId, branchId, periodLabel: payrollPeriod }),
      });
      setSuccess(`Payroll ${payrollPeriod} diposting. Total transfer bersih: ${formatIDR(res.totalNet)}.`);
      await loadOps();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payroll gagal.');
    }
  };

  if (!data) return <div className="py-12 text-center text-sm text-slate-500">Memuat modul keuangan &amp; operasional...</div>;

  const canPostCashBank = hasAnyPermission(userRole, ['finance:post', 'accounting:post']);
  const canValidateCashBank = hasAnyPermission(userRole, ['accounting:post', 'accounting:approve']);
  const canManageAssetsTax = hasAnyPermission(userRole, ['finance:post', 'accounting:post', 'accounting:approve']);
  const canRunPayroll = hasAnyPermission(userRole, ['hrm:post', 'accounting:post']);

  const allTabDefs: Array<{ key: FinanceOpsTab; label: string }> = [
    { key: 'cashbank', label: 'Kas & Bank' },
    { key: 'assets', label: 'Aset Tetap' },
    { key: 'tax', label: 'Perpajakan RI' },
    { key: 'manufacturing', label: 'Manufaktur (BOM)' },
    { key: 'hrm', label: 'HRM & Payroll' },
  ];
  const visibleTabs = allTabDefs.filter((t) => allowedTabs.includes(t.key));

  return (
    <div className="space-y-5">
      <PrintVoucherModal voucher={printVoucher} onClose={() => setPrintVoucher(null)} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold">
            {visibleTabs.map((t) => t.label).join(' · ') || 'Operasional'}
          </h1>
          <p className="text-xs text-slate-500">Seluruh operasi keuangan dan produksi terhubung langsung ke Jurnal Umum &amp; Persediaan sesuai peran Anda.</p>
        </div>
        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {visibleTabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === t.key ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {success && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {tab === 'cashbank' && allowedTabs.includes('cashbank') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canPostCashBank && (
            <form onSubmit={submitCashBank} className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">
                {editingCbId ? `Edit ${editingCbNo}` : 'Transfer / Kas Masuk & Keluar'}
              </h2>
              {editingCbId && (
                <button type="button" onClick={resetCashBankForm} className="text-[11px] text-slate-500 hover:underline">
                  Batal Edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="cb-type" className="block text-[11px] font-medium mb-1">Jenis Transaksi</label>
                <select
                  id="cb-type"
                  value={cbType}
                  onChange={(e) => setCbType(e.target.value as 'TRANSFER' | 'CASH_IN' | 'CASH_OUT')}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="TRANSFER">Transfer Antar Akun</option>
                  <option value="CASH_IN">Kas / Bank Masuk</option>
                  <option value="CASH_OUT">Kas / Bank Keluar</option>
                </select>
              </div>
              <div>
                <label htmlFor="cb-date" className="block text-[11px] font-medium mb-1">Tanggal</label>
                <input
                  id="cb-date"
                  type="date"
                  value={cbDate}
                  onChange={(e) => setCbDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>
            <div>
              <label htmlFor="cb-from" className="block text-[11px] font-medium mb-1">Dari Akun (Kredit)</label>
              <select id="cb-from" value={fromAcc} onChange={(e) => setFromAcc(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                {data.accounts.map((a) => (<option key={a.code} value={a.code}>{a.code} — {a.name}</option>))}
              </select>
            </div>
            <div>
              <label htmlFor="cb-to" className="block text-[11px] font-medium mb-1">Ke Akun (Debit)</label>
              <select id="cb-to" value={toAcc} onChange={(e) => setToAcc(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                {data.accounts.map((a) => (<option key={a.code} value={a.code}>{a.code} — {a.name}</option>))}
              </select>
            </div>
            <div>
              <label htmlFor="cb-amt" className="block text-[11px] font-medium mb-1">Nominal (Rp)</label>
              <input id="cb-amt" type="number" min={1} value={cbAmt} onChange={(e) => setCbAmt(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <div>
              <label htmlFor="cb-memo" className="block text-[11px] font-medium mb-1">Keterangan</label>
              <input id="cb-memo" value={cbMemo} onChange={(e) => setCbMemo(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold">
              {editingCbId ? 'Simpan Perubahan Kas / Bank' : 'Posting Kas / Bank'}
            </button>
          </form>
          )}

          <div className={`${canPostCashBank ? 'lg:col-span-8' : 'lg:col-span-12'} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto`}>
            <h3 className="font-display text-sm font-semibold mb-3">Riwayat Transaksi Kas &amp; Bank</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 pr-2 font-medium">No. Bukti</th>
                  <th className="py-2 pr-2 font-medium">Dari → Ke</th>
                  <th className="py-2 pr-2 font-medium">Keterangan</th>
                  <th className="py-2 pr-2 font-medium text-right">Nominal</th>
                  <th className="py-2 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.cashTransactions.length === 0 ? (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">Belum ada transfer kas/bank baru.</td></tr>
                ) : (
                  data.cashTransactions.map((c) => {
                    const isValidated = Boolean(c.is_validated);
                    const isConfirmingDel = confirmDeleteCbId === c.id;
                    return (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-2">
                          <span className="font-mono font-semibold">{c.trx_no}</span>
                          <p className="text-[10px] font-mono text-slate-500">{c.trx_date} · {c.trx_type}</p>
                        </td>
                        <td className="py-2.5 pr-2 font-mono text-[11px]">{c.from_account_code} → {c.to_account_code}</td>
                        <td className="py-2.5 pr-2">
                          <p>{c.memo}</p>
                          {isValidated && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                              <ShieldCheck className="w-3 h-3" /> Tervalidasi
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono font-semibold">{formatIDR(c.amount)}</td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openPrintCashBank(c)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                            >
                              <Printer className="w-3 h-3" />
                              <span>Cetak</span>
                            </button>
                            {!isValidated && (
                              <>
                                {canValidateCashBank && (
                                  <button
                                    type="button"
                                    onClick={() => validateCashBank(c)}
                                    className="px-2 py-1 rounded border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-400 text-[11px] hover:bg-teal-50 dark:hover:bg-teal-950/40 inline-flex items-center gap-1"
                                  >
                                    <ShieldCheck className="w-3 h-3" />
                                    <span>Validasi</span>
                                  </button>
                                )}
                                {canPostCashBank && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => startEditCashBank(c)}
                                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      <span>Edit</span>
                                    </button>
                                    {!isConfirmingDel ? (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteCbId(c.id)}
                                        className="px-2 py-1 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 text-[11px] hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        <span>Hapus</span>
                                      </button>
                                    ) : (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => deleteCashBank(c)}
                                          className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-semibold"
                                        >
                                          Konfirmasi Hapus
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteCbId(null)}
                                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px]"
                                        >
                                          Batal
                                        </button>
                                      </div>
                                    )}
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'assets' && allowedTabs.includes('assets') && (
        <div className="space-y-4">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold">Daftar Aset Tetap, Penambahan &amp; Pengurangan Nilai Aset</h2>
              {canManageAssetsTax && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddAsset((v) => !v)}
                    className="px-3 py-1.5 rounded-lg border border-teal-700 text-teal-700 dark:text-teal-400 text-xs font-semibold flex items-center gap-1.5 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Aset Tetap
                  </button>
                  <button
                    type="button"
                    onClick={runDepreciation}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" /> Jalankan Penyusutan Bulan Ini
                  </button>
                </div>
              )}
            </div>

            {showAddAsset && (
              <form onSubmit={handleAddFixedAsset} className="p-4 rounded-xl border border-teal-200 dark:border-teal-900 bg-slate-50 dark:bg-slate-950 space-y-3">
                <h3 className="font-display text-xs font-semibold text-teal-800 dark:text-teal-300">
                  Formulir Penambahan / Perolehan Aset Tetap Baru
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label htmlFor="fa-code" className="block text-[11px] font-medium mb-1">Kode Aset (Opsional)</label>
                    <input id="fa-code" placeholder="Otomatis (FA-003)" value={faCode} onChange={(e) => setFaCode(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="fa-name" className="block text-[11px] font-medium mb-1">Nama Aset Tetap *</label>
                    <input id="fa-name" required placeholder="Contoh: Kendaraan Operasional Box" value={faName} onChange={(e) => setFaName(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                  <div>
                    <label htmlFor="fa-cat" className="block text-[11px] font-medium mb-1">Kategori</label>
                    <input id="fa-cat" value={faCat} onChange={(e) => setFaCat(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label htmlFor="fa-date" className="block text-[11px] font-medium mb-1">Tanggal Perolehan</label>
                    <input id="fa-date" type="date" value={faDate} onChange={(e) => setFaDate(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                  <div>
                    <label htmlFor="fa-cost" className="block text-[11px] font-medium mb-1">Harga Perolehan (Rp) *</label>
                    <input id="fa-cost" type="number" min={1} required value={faCost} onChange={(e) => setFaCost(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                  <div>
                    <label htmlFor="fa-life" className="block text-[11px] font-medium mb-1">Masa Manfaat (Bulan)</label>
                    <input id="fa-life" type="number" min={1} value={faLife} onChange={(e) => setFaLife(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                  <div>
                    <label htmlFor="fa-fund" className="block text-[11px] font-medium mb-1">Sumber Dana (Kredit)</label>
                    <select id="fa-fund" value={faFundAcc} onChange={(e) => setFaFundAcc(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                      <option value="1-1100">1-1100 · Bank BCA Operasional</option>
                      <option value="1-1000">1-1000 · Kas Besar</option>
                      <option value="2-1100">2-1100 · Utang Pembelian Aset</option>
                      <option value="3-1000">3-1000 · Setoran Modal Aset</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowAddAsset(false)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700">Batal</button>
                  <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white">Simpan &amp; Posting Jurnal Perolehan</button>
                </div>
              </form>
            )}

            {disposingAsset && (
              <form onSubmit={handleDisposeAsset} className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-xs font-semibold text-amber-900 dark:text-amber-300">
                    Pengurangan / Pelepasan Aset Tetap: {disposingAsset.asset_code} · {disposingAsset.name}
                  </h3>
                  <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
                    Nilai Buku Saat Ini: {formatIDR(disposingAsset.acquisition_cost - disposingAsset.accumulated_dep)}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label htmlFor="disp-type" className="block text-[11px] font-medium mb-1">Metode Pengurangan</label>
                    <select id="disp-type" value={dispType} onChange={(e) => setDispType(e.target.value as 'SALE' | 'WRITEOFF')} className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                      <option value="SALE">Penjualan Aset Tetap</option>
                      <option value="WRITEOFF">Penghapusan / Afkir (Write-off)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="disp-date" className="block text-[11px] font-medium mb-1">Tanggal Pelepasan</label>
                    <input id="disp-date" type="date" value={dispDate} onChange={(e) => setDispDate(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                  {dispType === 'SALE' && (
                    <>
                      <div>
                        <label htmlFor="disp-proceeds" className="block text-[11px] font-medium mb-1">Harga Jual (Rp)</label>
                        <input id="disp-proceeds" type="number" min={1} required value={dispProceeds} onChange={(e) => setDispProceeds(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                      </div>
                      <div>
                        <label htmlFor="disp-acc" className="block text-[11px] font-medium mb-1">Masuk ke Kas/Bank</label>
                        <select id="disp-acc" value={dispAcc} onChange={(e) => setDispAcc(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                          <option value="1-1100">1-1100 · Bank BCA</option>
                          <option value="1-1000">1-1000 · Kas Besar</option>
                        </select>
                      </div>
                    </>
                  )}
                  <div className={dispType === 'WRITEOFF' ? 'sm:col-span-2' : 'sm:col-span-4'}>
                    <label htmlFor="disp-note" className="block text-[11px] font-medium mb-1">Alasan / Catatan Pelepasan</label>
                    <input id="disp-note" placeholder="Contoh: Dijual ke pihak ketiga / Rusak permanen" value={dispNote} onChange={(e) => setDispNote(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setDisposingAsset(null)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700">Batal</button>
                  <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-700 hover:bg-amber-800 text-white">
                    Konfirmasi Pengurangan Aset &amp; Posting Jurnal
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <th className="py-2 pr-2 font-medium">Kode</th>
                    <th className="py-2 pr-2 font-medium">Nama Aset</th>
                    <th className="py-2 pr-2 font-medium">Status</th>
                    <th className="py-2 pr-2 font-medium text-right">Harga Perolehan</th>
                    <th className="py-2 pr-2 font-medium text-right">Akumulasi Susut</th>
                    <th className="py-2 pr-2 font-medium text-right">Nilai Buku</th>
                    <th className="py-2 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.fixedAssets.map((a) => {
                    const isDisposed = (a.status || 'ACTIVE') === 'DISPOSED';
                    const bookVal = isDisposed ? 0 : a.acquisition_cost - a.accumulated_dep;
                    return (
                      <tr key={a.id} className={isDisposed ? 'opacity-65' : ''}>
                        <td className="py-2.5 pr-2 font-mono">{a.asset_code}</td>
                        <td className="py-2.5 pr-2">
                          <p className="font-medium">{a.name}</p>
                          <p className="text-[11px] text-slate-500">
                            {a.category} · Perolehan {a.acquisition_date}
                          </p>
                        </td>
                        <td className="py-2.5 pr-2 font-mono text-[11px]">
                          {isDisposed ? (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">
                              DILEPAS ({a.disposal_type})
                            </span>
                          ) : (
                            <span className="text-teal-700 dark:text-teal-400 font-semibold">AKTIF</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono">{formatIDR(a.acquisition_cost)}</td>
                        <td className="py-2.5 pr-2 text-right font-mono text-amber-600">{formatIDR(a.accumulated_dep)}</td>
                        <td className="py-2.5 pr-2 text-right font-mono font-semibold">{formatIDR(bookVal)}</td>
                        <td className="py-2.5 text-right">
                          {!isDisposed ? (
                            canManageAssetsTax ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setDisposingAsset(a);
                                  setDispType('SALE');
                                  setDispProceeds(String(Math.max(0, a.acquisition_cost - a.accumulated_dep)));
                                }}
                                className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[11px] font-medium hover:bg-amber-50 dark:hover:bg-amber-950/30 inline-flex items-center gap-1"
                              >
                                <ArrowDownCircle className="w-3 h-3" />
                                <span>Kurangi / Lepas</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">-</span>
                            )
                          ) : (
                            <span className="text-[11px] text-slate-400 font-mono">{a.disposal_date}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'tax' && allowedTabs.includes('tax') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className={`${canManageAssetsTax ? 'lg:col-span-8' : 'lg:col-span-12'} p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}>
            <h2 className="font-display text-sm font-semibold mb-3">Konfigurasi Tarif Pajak Indonesia (Dinamis)</h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">Kode</th>
                  <th className="py-2 font-medium">Nama Pajak</th>
                  <th className="py-2 font-medium">Arah</th>
                  <th className="py-2 font-medium">Akun GL</th>
                  <th className="py-2 font-medium text-right">Tarif (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.taxRates.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 font-mono font-semibold">{t.code}</td>
                    <td className="py-2">{t.name}</td>
                    <td className="py-2 text-slate-500">{t.direction}</td>
                    <td className="py-2 font-mono">{t.account_code}</td>
                    <td className="py-2 text-right font-mono font-semibold">{t.rate_percent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManageAssetsTax && (
            <form onSubmit={submitTaxRate} className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
              <h3 className="font-display text-sm font-semibold">Tambah / Perbarui Tarif Pajak</h3>
              <input required placeholder="Kode (misal: PPN-12)" value={taxCode} onChange={(e) => setTaxCode(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              <input required placeholder="Nama Pajak (misal: PPN 12%)" value={taxName} onChange={(e) => setTaxName(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              <input required type="number" step="0.1" min={0} placeholder="Tarif %" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
              <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">Simpan Tarif Pajak</button>
            </form>
          )}
        </div>
      )}

      {tab === 'manufacturing' && allowedTabs.includes('manufacturing') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={runProduction} className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit">
            <h2 className="font-display text-sm font-semibold">Eksekusi Order Produksi (BOM)</h2>
            <select value={bomId} onChange={(e) => setBomId(Number(e.target.value))} className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
              {data.boms.map((b) => (
                <option key={b.id} value={b.id}>{b.bom_code} — {b.name} (Hasil: {b.output_qty} unit)</option>
              ))}
            </select>
            <div>
              <label className="block text-[11px] font-medium mb-1">Jumlah Batch Produksi</label>
              <input type="number" min={1} value={batches} onChange={(e) => setBatches(e.target.value)} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
            <button type="submit" disabled={data.boms.length === 0} className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-50">
              Proses Produksi &amp; Hitung HPP
            </button>
          </form>
          <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <h3 className="font-display text-sm font-semibold mb-3">Riwayat Order Produksi</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">No. Order</th>
                  <th className="py-2 font-medium">Resep BOM</th>
                  <th className="py-2 font-medium text-right">Qty Jadi</th>
                  <th className="py-2 font-medium text-right">Total HPP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.productionOrders.length === 0 ? (
                  <tr><td colSpan={4} className="py-6 text-center text-slate-400">Belum ada order produksi dijalankan.</td></tr>
                ) : (
                  data.productionOrders.map((po) => (
                    <tr key={po.id}>
                      <td className="py-2 font-mono">{po.order_no}</td>
                      <td className="py-2">{po.bom_name}</td>
                      <td className="py-2 text-right font-mono">{po.qty_produced}</td>
                      <td className="py-2 text-right font-mono font-semibold">{formatIDR(po.total_cost)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'hrm' && allowedTabs.includes('hrm') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <h2 className="font-display text-sm font-semibold mb-3">Daftar Karyawan &amp; Komponen Gaji</h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">NIK</th>
                  <th className="py-2 font-medium">Nama / Jabatan</th>
                  <th className="py-2 font-medium text-right">Gaji Pokok</th>
                  <th className="py-2 font-medium text-right">Tunjangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.employees.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 font-mono">{e.nik}</td>
                    <td className="py-2">{e.name} · <span className="text-slate-500">{e.position}</span></td>
                    <td className="py-2 text-right font-mono">{formatIDR(e.base_salary)}</td>
                    <td className="py-2 text-right font-mono">{formatIDR(e.allowance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            {canRunPayroll && (
              <form onSubmit={runPayroll} className="space-y-3">
                <h3 className="font-display text-sm font-semibold">Proses Penggajian (Payroll Run)</h3>
                <input value={payrollPeriod} onChange={(e) => setPayrollPeriod(e.target.value)} className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
                <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">
                  Proses Payroll &amp; Jurnal PPh 21
                </button>
              </form>
            )}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 text-xs">
              <p className="font-semibold text-slate-500">Riwayat Payroll</p>
              {data.payrollRuns.map((pr) => (
                <div key={pr.id} className="flex justify-between">
                  <span>{pr.period_label} ({pr.employee_count} staf)</span>
                  <span className="font-mono font-semibold">{formatIDR(pr.total_net)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { Plus, CheckCircle2, CreditCard, Printer } from 'lucide-react';
import type { Product, TaxRate } from '../types/erp';
import { apiFetch, formatIDR } from '../utils/format';
import { PrintVoucherModal, type PrintVoucherData } from './PrintVoucherModal';

interface SalesPurchasingProps {
  mode: 'sales' | 'purchasing';
  companyId: number;
  branchId: number;
  warehouseId: number;
  companyName?: string;
  taxRates: TaxRate[];
  onDataChanged: () => void;
}

interface DocLineItem {
  product_name: string;
  qty: number;
  unit_price?: number;
  unit_cost?: number;
  line_total: number;
}

interface DocRow {
  id: number;
  docNo: string;
  date: string;
  dueDate: string;
  partnerName: string;
  paymentType: string;
  subtotal: number;
  taxAmount: number;
  grandTotal: number;
  paidAmount: number;
  status: string;
  items: DocLineItem[];
}

export const SalesPurchasingView: React.FC<SalesPurchasingProps> = ({
  mode,
  companyId,
  branchId,
  warehouseId,
  companyName,
  taxRates,
  onDataChanged,
}) => {
  const isSales = mode === 'sales';
  const [partners, setPartners] = useState<Array<{ id: number; code: string; name: string; phone: string; segment?: string; payment_terms_days?: number }>>([]);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [printVoucher, setPrintVoucher] = useState<PrintVoucherData | null>(null);

  // Form state
  const [showDocForm, setShowDocForm] = useState(false);
  const [partnerId, setPartnerId] = useState(0);
  const [paymentType, setPaymentType] = useState<'CASH' | 'CREDIT'>('CREDIT');
  const [taxRate, setTaxRate] = useState(11);
  const [items, setItems] = useState<Array<{ productId: number; qty: number; price: number }>>([]);

  // New partner form
  const [newPartnerName, setNewPartnerName] = useState('');
  const [newPartnerPhone, setNewPartnerPhone] = useState('');

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const invRes = await apiFetch<{ products: Product[] }>(`/api/inventory?companyId=${companyId}`);
      setProducts(invRes.products);

      if (isSales) {
        const res = await apiFetch<{
          customers: Array<{ id: number; code: string; name: string; phone: string; segment: string }>;
          invoices: Array<{ id: number; invoice_no: string; invoice_date: string; due_date: string; customer_name: string; payment_type: string; subtotal: number; tax_amount: number; grand_total: number; paid_amount: number; status: string; items?: DocLineItem[] }>;
        }>(`/api/sales?companyId=${companyId}`);
        setPartners(res.customers);
        if (res.customers.length > 0 && partnerId === 0) setPartnerId(res.customers[0].id);
        setDocs(
          res.invoices.map((i) => ({
            id: i.id,
            docNo: i.invoice_no,
            date: i.invoice_date,
            dueDate: i.due_date,
            partnerName: i.customer_name,
            paymentType: i.payment_type,
            subtotal: i.subtotal,
            taxAmount: i.tax_amount,
            grandTotal: i.grand_total,
            paidAmount: i.paid_amount,
            status: i.status,
            items: i.items || [],
          })),
        );
      } else {
        const res = await apiFetch<{
          suppliers: Array<{ id: number; code: string; name: string; phone: string; payment_terms_days: number }>;
          bills: Array<{ id: number; bill_no: string; bill_date: string; due_date: string; supplier_name: string; payment_type: string; subtotal: number; tax_amount: number; grand_total: number; paid_amount: number; status: string; items?: DocLineItem[] }>;
        }>(`/api/purchasing?companyId=${companyId}`);
        setPartners(res.suppliers);
        if (res.suppliers.length > 0 && partnerId === 0) setPartnerId(res.suppliers[0].id);
        setDocs(
          res.bills.map((b) => ({
            id: b.id,
            docNo: b.bill_no,
            date: b.bill_date,
            dueDate: b.due_date,
            partnerName: b.supplier_name,
            paymentType: b.payment_type,
            subtotal: b.subtotal,
            taxAmount: b.tax_amount,
            grandTotal: b.grand_total,
            paidAmount: b.paid_amount,
            status: b.status,
            items: b.items || [],
          })),
        );
      }

      if (invRes.products.length > 0 && items.length === 0) {
        const first = invRes.products[0];
        setItems([{ productId: first.id, qty: 1, price: isSales ? first.sell_price : first.avg_cost }]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPartnerId(0);
    setItems([]);
    loadAll();
  }, [mode, companyId]);

  const handleSubmitDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (isSales) {
        const res = await apiFetch<{ invoiceNo: string }>('/api/sales/invoices', {
          method: 'POST',
          body: JSON.stringify({
            companyId,
            branchId,
            warehouseId,
            customerId: partnerId,
            paymentType,
            taxRate,
            items: items.map((i) => ({ productId: i.productId, qty: i.qty, unitPrice: i.price })),
          }),
        });
        setSuccess(`Faktur Penjualan ${res.invoiceNo} diposting. Stok berkurang & jurnal otomatis terbentuk.`);
      } else {
        const res = await apiFetch<{ billNo: string }>('/api/purchasing/invoices', {
          method: 'POST',
          body: JSON.stringify({
            companyId,
            branchId,
            warehouseId,
            supplierId: partnerId,
            paymentType,
            taxRate,
            items: items.map((i) => ({ productId: i.productId, qty: i.qty, unitCost: i.price })),
          }),
        });
        setSuccess(`Faktur Pembelian ${res.billNo} diposting. Stok bertambah & HPP Moving Average diperbarui.`);
      }
      setShowDocForm(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan transaksi.');
    }
  };

  const handleSettleBalance = async (docId: number, balance: number) => {
    setError('');
    try {
      const endpoint = isSales ? `/api/sales/invoices/${docId}/pay` : `/api/purchasing/invoices/${docId}/pay`;
      await apiFetch(endpoint, { method: 'POST', body: JSON.stringify({ amount: balance }) });
      setSuccess(isSales ? 'Pelunasan piutang tercatat & jurnal kas/bank diposting.' : 'Pembayaran utang pemasok selesai.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses pelunasan.');
    }
  };

  const handleCreatePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPartnerName.trim()) return;
    setError('');
    try {
      await apiFetch(isSales ? '/api/customers' : '/api/suppliers', {
        method: 'POST',
        body: JSON.stringify({ companyId, name: newPartnerName, phone: newPartnerPhone }),
      });
      setNewPartnerName('');
      setNewPartnerPhone('');
      setSuccess(isSales ? 'Pelanggan baru ditambahkan.' : 'Pemasok baru ditambahkan.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah partner.');
    }
  };

  const estimatedSubtotal = items.reduce((s, i) => s + i.qty * i.price, 0);
  const estimatedTotal = Math.round(estimatedSubtotal * (1 + taxRate / 100));

  const openPrintDoc = (d: DocRow) => {
    setPrintVoucher({
      docType: isSales ? 'SALES_INVOICE' : 'PURCHASE_INVOICE',
      docNo: d.docNo,
      docDate: d.date,
      companyName,
      subtitle: `Termin ${d.paymentType} · Jatuh Tempo ${d.dueDate}`,
      counterpartyLabel: isSales ? 'Pelanggan' : 'Pemasok',
      counterpartyValue: d.partnerName,
      statusLabel: d.status,
      isValidated: true,
      lines:
        d.items.length > 0
          ? d.items.map((it) => ({
              label: it.product_name,
              sublabel: d.docNo,
              qty: it.qty,
              unitPrice: isSales ? it.unit_price ?? 0 : it.unit_cost ?? 0,
              total: it.line_total,
            }))
          : [
              {
                label: isSales ? `Penjualan ${d.docNo}` : `Pembelian ${d.docNo}`,
                sublabel: d.partnerName,
                qty: 1,
                unitPrice: d.subtotal,
                total: d.subtotal,
              },
            ],
      subtotal: d.subtotal,
      taxAmount: d.taxAmount,
      grandTotal: d.grandTotal,
    });
  };

  return (
    <div className="space-y-5">
      <PrintVoucherModal voucher={printVoucher} onClose={() => setPrintVoucher(null)} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            {isSales ? 'Penjualan & Piutang Usaha (AR)' : 'Pembelian & Utang Pemasok (AP)'}
          </h1>
          <p className="text-xs text-slate-500">
            {isSales
              ? 'Faktur penjualan otomatis memotong stok gudang, mencatat HPP, dan memposting jurnal.'
              : 'Faktur pembelian menambah stok gudang, menghitung Moving Average cost, dan mencatat utang.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDocForm((v) => !v)}
          className="px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{isSales ? 'Buat Faktur Penjualan' : 'Catat Faktur Pembelian'}</span>
        </button>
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

      {showDocForm && (
        <form onSubmit={handleSubmitDoc} className="p-5 rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-sm font-semibold">
            {isSales ? 'Formulir Faktur Penjualan Baru' : 'Formulir Faktur Pembelian Baru'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="sp-partner" className="block text-[11px] font-medium mb-1">
                {isSales ? 'Pelanggan' : 'Pemasok'}
              </label>
              <select
                id="sp-partner"
                value={partnerId}
                onChange={(e) => setPartnerId(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sp-paytype" className="block text-[11px] font-medium mb-1">Termin Pembayaran</label>
              <select
                id="sp-paytype"
                value={paymentType}
                onChange={(e) => setPaymentType(e.target.value as 'CASH' | 'CREDIT')}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="CREDIT">Kredit (Tempo 30 Hari)</option>
                <option value="CASH">Tunai / Transfer Langsung</option>
              </select>
            </div>
            <div>
              <label htmlFor="sp-tax" className="block text-[11px] font-medium mb-1">Pajak (PPN)</label>
              <select
                id="sp-tax"
                value={taxRate}
                onChange={(e) => setTaxRate(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {taxRates
                  .filter((t) => (isSales ? t.direction === 'OUTPUT' : t.direction === 'INPUT' || t.rate_percent === 0))
                  .map((t) => (
                    <option key={t.id} value={t.rate_percent}>{t.name}</option>
                  ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            {items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  aria-label={`Produk baris ${idx + 1}`}
                  value={it.productId}
                  onChange={(e) => {
                    const pid = Number(e.target.value);
                    const p = products.find((x) => x.id === pid);
                    setItems((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? { ...row, productId: pid, price: p ? (isSales ? p.sell_price : p.avg_cost) : row.price }
                          : row,
                      ),
                    );
                  }}
                  className="col-span-6 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name} (Stok {p.totalQty ?? 0})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  aria-label={`Kuantitas baris ${idx + 1}`}
                  value={it.qty}
                  onChange={(e) =>
                    setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, qty: Math.max(1, Number(e.target.value) || 1) } : row)))
                  }
                  className="col-span-2 px-2.5 py-1.5 text-xs font-mono text-right rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="number"
                  min={0}
                  aria-label={`Harga baris ${idx + 1}`}
                  value={it.price}
                  onChange={(e) =>
                    setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, price: Number(e.target.value) || 0 } : row)))
                  }
                  className="col-span-3 px-2.5 py-1.5 text-xs font-mono text-right rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => items.length > 1 && setItems((p) => p.filter((_, i) => i !== idx))}
                  className="col-span-1 text-xs text-slate-400 hover:text-red-600"
                >
                  Hapus
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                const first = products[0];
                if (first) setItems((p) => [...p, { productId: first.id, qty: 1, price: isSales ? first.sell_price : first.avg_cost }]);
              }}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              + Tambah Item
            </button>
            <div className="flex items-center gap-4">
              <span className="text-xs font-semibold">
                Estimasi Total: <span className="font-mono text-teal-700 dark:text-teal-400">{formatIDR(estimatedTotal)}</span>
              </span>
              <button type="button" onClick={() => setShowDocForm(false)} className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700">
                Batal
              </button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white">
                Posting Transaksi
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Documents Table */}
        <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <h2 className="font-display text-sm font-semibold mb-3">
            {isSales ? 'Daftar Faktur Penjualan' : 'Daftar Faktur Pembelian'}
          </h2>
          {loading ? (
            <p className="py-8 text-center text-xs text-slate-500">Memuat dokumen...</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 font-medium">No. Dokumen</th>
                  <th className="py-2 font-medium">{isSales ? 'Pelanggan' : 'Pemasok'}</th>
                  <th className="py-2 font-medium">Jatuh Tempo</th>
                  <th className="py-2 font-medium text-right">Total</th>
                  <th className="py-2 font-medium text-right">Sisa Tagihan</th>
                  <th className="py-2 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {docs.map((d) => {
                  const balance = Math.max(0, d.grandTotal - d.paidAmount);
                  return (
                    <tr key={d.id}>
                      <td className="py-2.5 font-mono font-semibold">{d.docNo}</td>
                      <td className="py-2.5">{d.partnerName}</td>
                      <td className="py-2.5 font-mono text-slate-500">{d.dueDate}</td>
                      <td className="py-2.5 text-right font-mono">{formatIDR(d.grandTotal)}</td>
                      <td className={`py-2.5 text-right font-mono font-semibold ${balance > 0 ? 'text-amber-600' : 'text-teal-700 dark:text-teal-400'}`}>
                        {balance > 0 ? formatIDR(balance) : 'LUNAS'}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPrintDoc(d)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                          >
                            <Printer className="w-3 h-3" />
                            <span>Cetak</span>
                          </button>
                          {balance > 0 && (
                            <button
                              type="button"
                              onClick={() => handleSettleBalance(d.id, balance)}
                              className="px-2.5 py-1 rounded bg-teal-700 text-white text-[11px] font-medium inline-flex items-center gap-1"
                            >
                              <CreditCard className="w-3 h-3" />
                              <span>{isSales ? 'Terima Pelunasan' : 'Bayar Utang'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Partner Directory + Quick Add */}
        <div className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="font-display text-sm font-semibold">
            {isSales ? 'Direktori Pelanggan (CRM)' : 'Direktori Pemasok (Vendor)'}
          </h3>
          <div className="space-y-2 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {partners.map((p) => (
              <div key={p.id} className="pt-2 first:pt-0 text-xs">
                <p className="font-medium text-slate-900 dark:text-white">{p.name}</p>
                <p className="text-[11px] font-mono text-slate-500">{p.code} · {p.phone || '-'}</p>
              </div>
            ))}
          </div>
          <form onSubmit={handleCreatePartner} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <p className="text-xs font-semibold">{isSales ? 'Tambah Pelanggan Baru' : 'Tambah Pemasok Baru'}</p>
            <input
              type="text"
              required
              placeholder={isSales ? 'Nama pelanggan / perusahaan' : 'Nama pemasok / distributor'}
              value={newPartnerName}
              onChange={(e) => setNewPartnerName(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <input
              type="text"
              placeholder="No. Telepon / WhatsApp"
              value={newPartnerPhone}
              onChange={(e) => setNewPartnerPhone(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button type="submit" className="w-full py-1.5 rounded-lg border border-teal-700 text-teal-700 dark:text-teal-400 text-xs font-semibold hover:bg-teal-50 dark:hover:bg-teal-950/30">
              Simpan Data
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

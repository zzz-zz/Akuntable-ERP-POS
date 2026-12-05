import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Printer,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  LockOpen,
  Lock,
  CheckCircle2,
} from 'lucide-react';
import type { Product, TaxRate } from '../types/erp';
import { apiFetch, formatIDR, formatNumber } from '../utils/format';

interface PosSession {
  id: number;
  terminal_code: string;
  opened_at: string;
  opening_cash: number;
  expected_cash: number;
  status: 'OPEN' | 'CLOSED';
}

interface PosTransactionItem {
  product_id: number;
  product_name: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

interface PosTransaction {
  id: number;
  receipt_no: string;
  payment_method: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  grand_total: number;
  cash_received: number;
  change_amount: number;
  status: 'COMPLETED' | 'HELD' | 'VOIDED';
  customer_name?: string;
  created_at: string;
  items: PosTransactionItem[];
}

interface PosStateResponse {
  activeSession: PosSession | null;
  products: Product[];
  customers: Array<{ id: number; code: string; name: string; segment: string; loyalty_points: number }>;
  recentTransactions: PosTransaction[];
  heldTransactions: PosTransaction[];
}

interface CartItem {
  productId: number;
  sku: string;
  name: string;
  unitPrice: number;
  qty: number;
  maxStock: number;
}

interface ReceiptPreview {
  receiptNo: string;
  journalNo: string;
  paymentMethod: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  grandTotal: number;
  cashReceived: number;
  changeAmount: number;
  items: Array<{ name: string; qty: number; unitPrice: number; lineTotal: number }>;
}

interface PosViewProps {
  companyId: number;
  branchId: number;
  warehouseId: number;
  taxRates: TaxRate[];
  onTransactionComplete: () => void;
}

export const PosView: React.FC<PosViewProps> = ({
  companyId,
  branchId,
  warehouseId,
  taxRates,
  onTransactionComplete,
}) => {
  const [state, setState] = useState<PosStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [tab, setTab] = useState<'terminal' | 'history' | 'held'>('terminal');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerId, setCustomerId] = useState<number>(0);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [selectedTaxRate, setSelectedTaxRate] = useState<number>(11);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'QRIS' | 'TRANSFER' | 'SPLIT'>('CASH');
  const [cashReceived, setCashReceived] = useState<string>('');
  const [resumingHeldId, setResumingHeldId] = useState<number | null>(null);

  const [openingCashInput, setOpeningCashInput] = useState('1000000');
  const [closingCashInput, setClosingCashInput] = useState('');
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptPreview | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadPosState = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<PosStateResponse>(
        `/api/pos/state?companyId=${companyId}&branchId=${branchId}&warehouseId=${warehouseId}`,
      );
      setState(res);
      if (res.customers.length > 0 && customerId === 0) {
        setCustomerId(res.customers[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat terminal POS.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setCart([]);
    setCustomerId(0);
    loadPosState();
  }, [companyId, branchId, warehouseId]);

  const categories = useMemo(() => {
    if (!state) return ['ALL'];
    const set = new Set(state.products.map((p) => p.category));
    return ['ALL', ...Array.from(set)];
  }, [state]);

  const filteredProducts = useMemo(() => {
    if (!state) return [];
    const q = search.trim().toLowerCase();
    return state.products.filter((p) => {
      const catOk = selectedCategory === 'ALL' || p.category === selectedCategory;
      const qOk =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [state, search, selectedCategory]);

  const addToCart = (prod: Product) => {
    const stock = Number(prod.qty_on_hand || 0);
    if (!prod.is_service && stock <= 0) {
      setError(`Stok "${prod.name}" di gudang ini kosong.`);
      return;
    }
    setError('');
    setCart((prev) => {
      const existing = prev.find((c) => c.productId === prod.id);
      if (existing) {
        if (!prod.is_service && existing.qty + 1 > stock) {
          setError(`Maksimal stok tersedia untuk "${prod.name}" adalah ${stock}.`);
          return prev;
        }
        return prev.map((c) => (c.productId === prod.id ? { ...c, qty: c.qty + 1 } : c));
      }
      return [
        ...prev,
        {
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          unitPrice: prod.sell_price,
          qty: 1,
          maxStock: prod.is_service ? 999999 : stock,
        },
      ];
    });
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!state || !search.trim()) return;
    const exact = state.products.find(
      (p) => p.barcode.toLowerCase() === search.trim().toLowerCase() || p.sku.toLowerCase() === search.trim().toLowerCase(),
    );
    if (exact) {
      addToCart(exact);
      setSearch('');
    }
  };

  const updateQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.productId !== productId) return c;
          const next = c.qty + delta;
          if (next <= 0) return null;
          if (next > c.maxStock) {
            setError(`Stok tersedia untuk "${c.name}" hanya ${c.maxStock}.`);
            return c;
          }
          return { ...c, qty: next };
        })
        .filter(Boolean) as CartItem[],
    );
  };

  const subtotal = cart.reduce((s, c) => s + c.qty * c.unitPrice, 0);
  const netSales = Math.max(0, subtotal - (discountAmount || 0));
  const taxAmount = Math.round(netSales * (selectedTaxRate / 100));
  const grandTotal = netSales + taxAmount;
  const cashNum = Number(cashReceived) || grandTotal;
  const changeAmount = paymentMethod === 'CASH' ? Math.max(0, cashNum - grandTotal) : 0;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/pos/session/open', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          branchId,
          warehouseId,
          openingCash: Number(openingCashInput) || 0,
        }),
      });
      await loadPosState();
      setSuccessMsg('Shift kasir berhasil dibuka.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka shift.');
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state?.activeSession) return;
    setError('');
    try {
      const res = await apiFetch<{ variance: number }>('/api/pos/session/close', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSession.id,
          closingCash: Number(closingCashInput) || 0,
        }),
      });
      setShowCloseModal(false);
      await loadPosState();
      setSuccessMsg(`Shift kasir ditutup. Selisih kas: ${formatIDR(res.variance)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menutup shift.');
    }
  };

  const handleCheckout = async (holdOnly = false) => {
    if (!state?.activeSession) {
      setError('Buka shift kasir terlebih dahulu sebelum memproses transaksi.');
      return;
    }
    if (cart.length === 0) {
      setError('Tambahkan minimal 1 produk ke keranjang.');
      return;
    }
    if (!holdOnly && paymentMethod === 'CASH' && cashNum < grandTotal) {
      setError('Nominal uang tunai diterima kurang dari total tagihan.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await apiFetch<ReceiptPreview & { status: string }>('/api/pos/checkout', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          branchId,
          warehouseId,
          sessionId: state.activeSession.id,
          customerId: customerId || null,
          items: cart.map((c) => ({ productId: c.productId, qty: c.qty, unitPrice: c.unitPrice })),
          discountAmount,
          taxRate: selectedTaxRate,
          paymentMethod,
          cashReceived: paymentMethod === 'CASH' ? cashNum : grandTotal,
          holdOnly,
          resumeHeldId: resumingHeldId,
        }),
      });

      setCart([]);
      setDiscountAmount(0);
      setCashReceived('');
      setResumingHeldId(null);

      if (holdOnly) {
        setSuccessMsg(`Tagihan ${res.receiptNo} berhasil ditahan (Hold Bill).`);
      } else {
        setReceipt(res);
        setSuccessMsg(`Transaksi ${res.receiptNo} selesai & jurnal ${res.journalNo} terposting otomatis.`);
      }
      await loadPosState();
      onTransactionComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResumeHeld = (held: PosTransaction) => {
    if (!state) return;
    const restored: CartItem[] = held.items.map((it) => {
      const prod = state.products.find((p) => p.id === it.product_id);
      return {
        productId: it.product_id,
        sku: prod?.sku || '',
        name: it.product_name,
        unitPrice: it.unit_price,
        qty: it.qty,
        maxStock: Number(prod?.qty_on_hand || 999),
      };
    });
    setCart(restored);
    setResumingHeldId(held.id);
    setTab('terminal');
  };

  const handleVoid = async (trxId: number) => {
    setError('');
    try {
      await apiFetch(`/api/pos/transactions/${trxId}/void`, { method: 'POST' });
      setSuccessMsg('Transaksi berhasil dibatalkan (Void). Stok & jurnal telah dikembalikan.');
      await loadPosState();
      onTransactionComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal void transaksi.');
    }
  };

  if (loading && !state) {
    return <div className="py-12 text-center text-sm text-slate-500">Memuat Terminal Kasir POS...</div>;
  }

  return (
    <div className="space-y-4">
      {/* POS Top Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('terminal')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === 'terminal' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Kasir Touchscreen
            </button>
            <button
              type="button"
              onClick={() => setTab('held')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === 'held' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Hold Bill ({state?.heldTransactions.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === 'history' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Riwayat Struk ({state?.recentTransactions.length || 0})
            </button>
          </div>

          {state?.activeSession && (
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-teal-700 dark:text-teal-400">Shift Aktif</span>
              <span className="mx-1.5">·</span>
              <span className="font-mono">{state.activeSession.terminal_code}</span>
              <span className="mx-1.5">·</span>
              <span>Estimasi Kas Laci: <strong className="font-mono">{formatIDR(state.activeSession.expected_cash)}</strong></span>
            </div>
          )}
        </div>

        <div>
          {state?.activeSession ? (
            <button
              type="button"
              onClick={() => {
                setClosingCashInput(String(state.activeSession?.expected_cash || 0));
                setShowCloseModal(true);
              }}
              className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5 hover:bg-amber-50 dark:hover:bg-amber-950/30 whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Tutup Shift Kasir</span>
            </button>
          ) : (
            <form onSubmit={handleOpenShift} className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                value={openingCashInput}
                onChange={(e) => setOpeningCashInput(e.target.value)}
                aria-label="Modal kas awal shift"
                className="w-32 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <LockOpen className="w-3.5 h-3.5" />
                <span>Buka Shift Kasir</span>
              </button>
            </form>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {tab === 'terminal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Product Picker */}
          <div className="lg:col-span-7 space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <form onSubmit={handleBarcodeSubmit} className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Scan barcode atau ketik nama / SKU produk (tekan Enter untuk langsung masuk keranjang)..."
                  aria-label="Cari atau scan barcode produk"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </form>

              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      selectedCategory === cat
                        ? 'bg-teal-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cat === 'ALL' ? 'Semua Kategori' : cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredProducts.map((p) => {
                const stock = Number(p.qty_on_hand || 0);
                const outOfStock = !p.is_service && stock <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={outOfStock}
                    onClick={() => addToCart(p)}
                    className={`p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between min-h-[112px] ${
                      outOfStock
                        ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/50 opacity-50 cursor-not-allowed'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-teal-600 dark:hover:border-teal-500'
                    }`}
                  >
                    <div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {p.sku} · {p.category}
                      </p>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white mt-1 line-clamp-2">
                        {p.name}
                      </p>
                    </div>
                    <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 w-full">
                      <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-400">
                        {formatIDR(p.sell_price)}
                      </span>
                      <span className={`font-mono text-[11px] ${stock <= p.min_stock ? 'text-amber-600' : 'text-slate-500'}`}>
                        Stok {formatNumber(stock)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Cart & Payment */}
          <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Keranjang Belanja ({cart.reduce((s, c) => s + c.qty, 0)} item)
                </h2>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs text-red-600 hover:underline"
                >
                  Kosongkan
                </button>
              )}
            </div>

            <div>
              <label htmlFor="pos-customer" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Pelanggan / Member Loyalty
              </label>
              <select
                id="pos-customer"
                value={customerId}
                onChange={(e) => setCustomerId(Number(e.target.value))}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {state?.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.loyalty_points} pts)
                  </option>
                ))}
              </select>
            </div>

            {/* Cart Lines */}
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {cart.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">
                  Klik produk di sebelah kiri atau scan barcode untuk menambahkan item.
                </p>
              ) : (
                cart.map((item) => (
                  <div key={item.productId} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900 dark:text-white truncate">{item.name}</p>
                      <p className="text-[11px] font-mono text-slate-500">{formatIDR(item.unitPrice)} / unit</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQty(item.productId, -1)}
                        aria-label={`Kurangi ${item.name}`}
                        className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-7 text-center font-mono text-xs font-semibold">{item.qty}</span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.productId, 1)}
                        aria-label={`Tambah ${item.name}`}
                        className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <span className="w-20 text-right font-mono text-xs font-semibold">
                        {formatIDR(item.qty * item.unitPrice)}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.productId, -item.qty)}
                        aria-label={`Hapus ${item.name}`}
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Discount & Tax */}
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label htmlFor="pos-disc" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Diskon / Voucher (Rp)
                </label>
                <input
                  id="pos-disc"
                  type="number"
                  min={0}
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="pos-tax" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Pajak Penjualan
                </label>
                <select
                  id="pos-tax"
                  value={selectedTaxRate}
                  onChange={(e) => setSelectedTaxRate(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  {taxRates
                    .filter((t) => t.direction === 'OUTPUT')
                    .map((t) => (
                      <option key={t.id} value={t.rate_percent}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {/* Totals Breakdown */}
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-500">
                <span>Subtotal</span>
                <span className="font-mono">{formatIDR(subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>Diskon</span>
                <span className="font-mono">-{formatIDR(discountAmount)}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>PPN ({selectedTaxRate}%)</span>
                <span className="font-mono">{formatIDR(taxAmount)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-white">
                <span>Total Bayar</span>
                <span className="font-mono text-teal-700 dark:text-teal-400">{formatIDR(grandTotal)}</span>
              </div>
            </div>

            {/* Payment Method */}
            <div className="space-y-2">
              <span className="block text-[11px] font-medium text-slate-500">Metode Pembayaran</span>
              <div className="grid grid-cols-4 gap-1.5">
                {(['CASH', 'QRIS', 'TRANSFER', 'SPLIT'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      paymentMethod === m
                        ? 'border-teal-700 bg-teal-700 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {paymentMethod === 'CASH' && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="pos-cash-in" className="text-xs text-slate-600 dark:text-slate-300">
                      Tunai Diterima
                    </label>
                    <input
                      id="pos-cash-in"
                      type="number"
                      min={0}
                      placeholder={String(grandTotal)}
                      value={cashReceived}
                      onChange={(e) => setCashReceived(e.target.value)}
                      className="w-40 px-2.5 py-1.5 text-right text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[grandTotal, 100000, 200000, 500000].map((amt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setCashReceived(String(amt))}
                        className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {i === 0 ? 'Uang Pas' : formatIDR(amt)}
                      </button>
                    ))}
                  </div>
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="text-slate-500">Kembalian</span>
                    <span className="font-mono text-slate-900 dark:text-white">{formatIDR(changeAmount)}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-3 gap-2 pt-2">
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => handleCheckout(true)}
                className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <PauseCircle className="w-4 h-4" />
                <span>Tahan</span>
              </button>
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => handleCheckout(false)}
                className="col-span-2 px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                <span>{submitting ? 'Memproses...' : 'Bayar & Cetak Struk'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'held' && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h2 className="font-display text-sm font-semibold mb-3">Tagihan Ditahan (Hold Bills)</h2>
          {state?.heldTransactions.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">Tidak ada tagihan yang ditahan saat ini.</p>
          ) : (
            <div className="space-y-2.5">
              {state?.heldTransactions.map((h) => (
                <div key={h.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs font-semibold">{h.receipt_no}</p>
                    <p className="text-xs text-slate-500">
                      {h.items.length} item · Total {formatIDR(h.grand_total)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResumeHeld(h)}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>Lanjutkan</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <h2 className="font-display text-sm font-semibold mb-3">Riwayat Transaksi POS</h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2 font-medium">No. Struk</th>
                <th className="py-2 font-medium">Pelanggan</th>
                <th className="py-2 font-medium">Metode</th>
                <th className="py-2 font-medium text-right">Total</th>
                <th className="py-2 font-medium">Status</th>
                <th className="py-2 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {state?.recentTransactions.map((t) => (
                <tr key={t.id}>
                  <td className="py-2.5 font-mono font-semibold">{t.receipt_no}</td>
                  <td className="py-2.5">{t.customer_name || 'Walk-In'}</td>
                  <td className="py-2.5 font-mono">{t.payment_method}</td>
                  <td className="py-2.5 text-right font-mono font-semibold">{formatIDR(t.grand_total)}</td>
                  <td className="py-2.5">
                    <span className={t.status === 'VOIDED' ? 'text-red-600 font-medium' : 'text-teal-700 dark:text-teal-400 font-medium'}>
                      {t.status}
                    </span>
                  </td>
                  <td className="py-2.5 text-right">
                    {t.status === 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() => handleVoid(t.id)}
                        className="px-2.5 py-1 rounded border border-red-200 dark:border-red-900 text-red-600 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Void</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Close Shift Modal */}
      {showCloseModal && state?.activeSession && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleCloseShift} className="w-full max-w-md p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="font-display text-base font-semibold">Tutup Shift &amp; Rekonsiliasi Kas</h3>
            <p className="text-xs text-slate-500">
              Kas diharapkan sistem: <strong className="font-mono text-slate-900 dark:text-white">{formatIDR(state.activeSession.expected_cash)}</strong>
            </p>
            <div>
              <label htmlFor="close-cash-amt" className="block text-xs font-medium mb-1">
                Uang Tunai Fisik Dihitung (Rp)
              </label>
              <input
                id="close-cash-amt"
                type="number"
                required
                value={closingCashInput}
                onChange={(e) => setClosingCashInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCloseModal(false)} className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-700 text-white">
                Konfirmasi Tutup Shift
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Thermal Receipt Preview Modal */}
      {receipt && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="text-center border-b border-dashed border-slate-300 dark:border-slate-700 pb-3">
              <p className="font-display font-bold text-sm">AKUNTABLE POS RECEIPT</p>
              <p className="font-mono text-xs text-slate-500 mt-0.5">{receipt.receiptNo}</p>
              <p className="font-mono text-[11px] text-teal-700 dark:text-teal-400">Jurnal: {receipt.journalNo}</p>
            </div>
            <div className="space-y-1.5 text-xs">
              {receipt.items.map((it, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>
                    {it.name} x{it.qty}
                  </span>
                  <span className="font-mono">{formatIDR(it.lineTotal)}</span>
                </div>
              ))}
            </div>
            <div className="border-t border-dashed border-slate-300 dark:border-slate-700 pt-2 space-y-1 text-xs">
              <div className="flex justify-between"><span>Subtotal</span><span className="font-mono">{formatIDR(receipt.subtotal)}</span></div>
              <div className="flex justify-between"><span>PPN</span><span className="font-mono">{formatIDR(receipt.taxAmount)}</span></div>
              <div className="flex justify-between font-bold text-sm pt-1"><span>Total ({receipt.paymentMethod})</span><span className="font-mono">{formatIDR(receipt.grandTotal)}</span></div>
              {receipt.paymentMethod === 'CASH' && (
                <>
                  <div className="flex justify-between text-slate-500"><span>Diterima</span><span className="font-mono">{formatIDR(receipt.cashReceived)}</span></div>
                  <div className="flex justify-between text-slate-500"><span>Kembalian</span><span className="font-mono">{formatIDR(receipt.changeAmount)}</span></div>
                </>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 no-print">
              <button type="button" onClick={() => window.print()} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5" /> Cetak Struk
              </button>
              <button type="button" onClick={() => setReceipt(null)} className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold">
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

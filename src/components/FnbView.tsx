import React, { useEffect, useState } from 'react';
import {
  UtensilsCrossed,
  Plus,
  ChefHat,
  CreditCard,
  Printer,
  CheckCircle2,
  Users,
  Trash2,
  Calculator,
} from 'lucide-react';
import { apiFetch, formatIDR } from '../utils/format';
import { PrintVoucherModal, type PrintVoucherData } from './PrintVoucherModal';
import {
  FnbHppCalculator,
  type FnbInventoryItem,
  type FnbMenuItemBasic,
  type FnbRecipe,
} from './FnbHppCalculator';

interface FnbTable {
  id: number;
  table_code: string;
  zone: string;
  capacity: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
}

interface FnbOrderItem {
  id: number;
  product_id: number;
  product_name: string;
  qty: number;
  unit_price: number;
  cost_price: number;
  line_total: number;
  kitchen_note: string;
}

interface FnbOrder {
  id: number;
  order_no: string;
  order_type: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  table_id: number | null;
  table_code?: string | null;
  zone?: string | null;
  customer_name: string;
  guest_count: number;
  kitchen_status: 'QUEUED' | 'PREPARING' | 'READY' | 'SERVED';
  payment_status: 'UNPAID' | 'PAID' | 'VOIDED';
  payment_method: string;
  subtotal: number;
  service_charge_pct: number;
  service_charge: number;
  tax_rate: number;
  tax_amount: number;
  grand_total: number;
  notes: string;
  journal_no?: string | null;
  created_at: string;
  items: FnbOrderItem[];
}

interface FnbOverviewResponse {
  tables: FnbTable[];
  orders: FnbOrder[];
  menu: FnbMenuItemBasic[];
  inventoryItems: FnbInventoryItem[];
  recipes: FnbRecipe[];
  branchId: number;
}

interface FnbViewProps {
  companyId: number;
  branchId: number;
  warehouseId: number;
  companyName?: string;
  onDataChanged: () => void;
}

export const FnbView: React.FC<FnbViewProps> = ({
  companyId,
  branchId,
  warehouseId,
  companyName,
  onDataChanged,
}) => {
  const [data, setData] = useState<FnbOverviewResponse | null>(null);
  const [tab, setTab] = useState<'order_floor' | 'kds' | 'menu' | 'hpp'>('order_floor');
  const [selectedHppMenuId, setSelectedHppMenuId] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [printVoucher, setPrintVoucher] = useState<PrintVoucherData | null>(null);

  // Order builder state
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>('DINE_IN');
  const [selectedTableId, setSelectedTableId] = useState<number>(0);
  const [customerName, setCustomerName] = useState('');
  const [guestCount, setGuestCount] = useState('2');
  const [orderNotes, setOrderNotes] = useState('');
  const [servicePct, setServicePct] = useState('5');
  const [pb1Pct, setPb1Pct] = useState('10');
  const [menuSearch, setMenuSearch] = useState('');
  const [cart, setCart] = useState<
    Array<{ productId: number; name: string; unitPrice: number; qty: number; kitchenNote: string }>
  >([]);

  // Settlement payment method per order
  const [payMethodByOrder, setPayMethodByOrder] = useState<Record<number, string>>({});

  // Quick Add Table
  const [showTableForm, setShowTableForm] = useState(false);
  const [newTableCode, setNewTableCode] = useState('');
  const [newTableZone, setNewTableZone] = useState('INDOOR');
  const [newTableCap, setNewTableCap] = useState('4');

  // Quick Add Menu
  const [menuSku, setMenuSku] = useState('');
  const [menuName, setMenuName] = useState('');
  const [menuCategory, setMenuCategory] = useState('Food');
  const [menuCost, setMenuCost] = useState('18000');
  const [menuPrice, setMenuPrice] = useState('45000');
  const [menuTrackStock, setMenuTrackStock] = useState(false);

  const loadFnb = async () => {
    setError('');
    try {
      const res = await apiFetch<FnbOverviewResponse>(
        `/api/fnb/overview?companyId=${companyId}&branchId=${branchId}&warehouseId=${warehouseId}`,
      );
      setData(res);
      const firstAvail = res.tables.find((t) => t.status === 'AVAILABLE') || res.tables[0];
      if (firstAvail && selectedTableId === 0) {
        setSelectedTableId(firstAvail.id);
      }
      if (res.menu.length > 0 && (selectedHppMenuId === 0 || !res.menu.some((m) => m.id === selectedHppMenuId))) {
        const preferred = res.recipes[0]?.product_id || res.menu[0].id;
        setSelectedHppMenuId(preferred);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat modul Restoran & F&B.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedTableId(0);
    setSelectedHppMenuId(0);
    setCart([]);
    loadFnb();
  }, [companyId, branchId, warehouseId]);

  const addToCart = (item: FnbMenuItemBasic) => {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.productId === item.id);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + 1 } : c));
      }
      return [
        ...prev,
        { productId: item.id, name: item.name, unitPrice: item.sell_price, qty: 1, kitchenNote: '' },
      ];
    });
  };

  const subtotal = cart.reduce((s, c) => s + c.qty * c.unitPrice, 0);
  const svcVal = Math.round(subtotal * ((orderType === 'DINE_IN' ? Number(servicePct || 0) : 0) / 100));
  const pb1Val = Math.round((subtotal + svcVal) * (Number(pb1Pct || 0) / 100));
  const estTotal = subtotal + svcVal + pb1Val;

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) {
      setError('Tambahkan minimal 1 menu ke pesanan.');
      return;
    }
    setError('');
    setSuccess('');
    try {
      const res = await apiFetch<{ id: number; orderNo: string; grandTotal: number }>('/api/fnb/orders', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          branchId: data?.branchId || branchId,
          warehouseId,
          orderType,
          tableId: orderType === 'DINE_IN' ? selectedTableId || null : null,
          customerName: customerName.trim() || undefined,
          guestCount: Number(guestCount) || 1,
          serviceChargePct: orderType === 'DINE_IN' ? Number(servicePct || 0) : 0,
          taxRate: Number(pb1Pct || 0),
          notes: orderNotes,
          items: cart.map((c) => ({
            productId: c.productId,
            qty: c.qty,
            unitPrice: c.unitPrice,
            kitchenNote: c.kitchenNote,
          })),
        }),
      });
      setCart([]);
      setCustomerName('');
      setOrderNotes('');
      setSuccess(`Order ${res.orderNo} (${formatIDR(res.grandTotal)}) dikirim ke Kitchen Display.`);
      setTab('kds');
      await loadFnb();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat pesanan F&B.');
    }
  };

  const handleUpdateKds = async (orderId: number, kitchenStatus: string) => {
    setError('');
    try {
      await apiFetch(`/api/fnb/orders/${orderId}/kitchen`, {
        method: 'PATCH',
        body: JSON.stringify({ kitchenStatus }),
      });
      setSuccess(`Status dapur diperbarui ke ${kitchenStatus}.`);
      await loadFnb();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status dapur.');
    }
  };

  const handleSettleOrder = async (order: FnbOrder) => {
    setError('');
    setSuccess('');
    const method = payMethodByOrder[order.id] || 'CASH';
    try {
      const res = await apiFetch<{ orderNo: string; journalNo: string }>(`/api/fnb/orders/${order.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({ paymentMethod: method }),
      });
      setSuccess(`Pembayaran ${res.orderNo} (${method}) selesai & jurnal ${res.journalNo} diposting.`);
      await loadFnb();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses pembayaran F&B.');
    }
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/fnb/tables', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          branchId: data?.branchId || branchId,
          tableCode: newTableCode,
          zone: newTableZone,
          capacity: Number(newTableCap) || 4,
        }),
      });
      setNewTableCode('');
      setShowTableForm(false);
      setSuccess('Meja restoran baru berhasil ditambahkan.');
      await loadFnb();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah meja.');
    }
  };

  const handleCreateMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const created = await apiFetch<{ id: number }>('/api/fnb/menu', {
        method: 'POST',
        body: JSON.stringify({
          companyId,
          sku: menuSku,
          name: menuName,
          category: menuCategory,
          unit: 'PORSI',
          avgCost: Number(menuCost) || 0,
          sellPrice: Number(menuPrice) || 0,
          isService: !menuTrackStock,
        }),
      });
      setMenuSku('');
      setMenuName('');
      setSelectedHppMenuId(created.id);
      setSuccess('Menu F&B baru berhasil ditambahkan. Anda bisa menyusun komposisi bahan di tab Kalkulator HPP & Resep.');
      await loadFnb();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah menu F&B.');
    }
  };

  const openPrintFnbBill = (o: FnbOrder) => {
    setPrintVoucher({
      docType: 'FNB_BILL',
      docNo: o.order_no,
      docDate: o.created_at.slice(0, 10),
      companyName,
      subtitle: `${o.order_type}${o.table_code ? ` · Meja ${o.table_code} (${o.zone || ''})` : ''} · ${o.guest_count} Tamu`,
      counterpartyLabel: 'Tamu / Pelanggan',
      counterpartyValue: o.customer_name,
      referenceNo: o.journal_no || undefined,
      statusLabel: `${o.payment_status}${o.payment_method ? ` (${o.payment_method})` : ''}`,
      isValidated: o.payment_status === 'PAID',
      lines: o.items.map((it) => ({
        label: it.product_name,
        sublabel: it.kitchen_note || '-',
        qty: it.qty,
        unitPrice: it.unit_price,
        total: it.line_total,
      })),
      subtotal: o.subtotal,
      serviceCharge: o.service_charge,
      taxAmount: o.tax_amount,
      grandTotal: o.grand_total,
      notes: o.notes,
    });
  };

  if (loading || !data) {
    return (
      <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
        Memuat operasional Restoran, Meja &amp; Kitchen Display...
      </div>
    );
  }

  const activeOrders = data.orders.filter((o) => o.payment_status === 'UNPAID');
  const paidRevenue = data.orders
    .filter((o) => o.payment_status === 'PAID')
    .reduce((s, o) => s + o.grand_total, 0);
  const occupiedCount = data.tables.filter((t) => t.status === 'OCCUPIED').length;

  const filteredMenu = data.menu.filter(
    (m) =>
      !menuSearch.trim() ||
      m.name.toLowerCase().includes(menuSearch.toLowerCase()) ||
      m.category.toLowerCase().includes(menuSearch.toLowerCase()) ||
      m.sku.toLowerCase().includes(menuSearch.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <PrintVoucherModal voucher={printVoucher} onClose={() => setPrintVoucher(null)} />

      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <UtensilsCrossed className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>Restoran, Kafe &amp; Food &amp; Beverage (F&amp;B)</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manajemen meja Dine-In, Kitchen Display System (KDS), Service Charge, PB1 10%, dan cetak bill FNB ke Jurnal Umum.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setTab('order_floor')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${
              tab === 'order_floor'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Meja &amp; Order Baru
          </button>
          <button
            type="button"
            onClick={() => setTab('kds')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${
              tab === 'kds'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Dapur &amp; Tagihan ({activeOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('menu')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${
              tab === 'menu'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Menu &amp; Food Cost ({data.menu.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('hpp')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 ${
              tab === 'hpp'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Calculator className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>Kalkulator HPP &amp; Resep ({data.recipes.length})</span>
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500">Okupansi Meja Cabang</p>
          <p className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {occupiedCount} / {data.tables.length} Terisi
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500">Order Aktif di Dapur / Kasir</p>
          <p className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-amber-600">
            {activeOrders.length} Pesanan
          </p>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500">Omzet F&amp;B Lunas (Sesi Ini)</p>
          <p className="mt-1 font-display text-xl font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
            {formatIDR(paidRevenue)}
          </p>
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

      {/* TAB 1: FLOOR TABLES & ORDER ENTRY */}
      {tab === 'order_floor' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Floor Tables + Menu Catalog */}
          <div className="lg:col-span-7 space-y-5">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Denah Meja Restoran
                </h2>
                <button
                  type="button"
                  onClick={() => setShowTableForm((v) => !v)}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Meja</span>
                </button>
              </div>

              {showTableForm && (
                <form onSubmit={handleCreateTable} className="grid grid-cols-4 gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <input
                    required
                    placeholder="Kode (T-05)"
                    value={newTableCode}
                    onChange={(e) => setNewTableCode(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono uppercase rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <select
                    value={newTableZone}
                    onChange={(e) => setNewTableZone(e.target.value)}
                    className="px-2 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="INDOOR">INDOOR</option>
                    <option value="OUTDOOR">OUTDOOR</option>
                    <option value="VIP">VIP</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    placeholder="Kapasitas"
                    value={newTableCap}
                    onChange={(e) => setNewTableCap(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button type="submit" className="px-3 py-1.5 rounded bg-teal-700 text-white text-xs font-semibold">
                    Simpan
                  </button>
                </form>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {data.tables.map((t) => {
                  const selected = orderType === 'DINE_IN' && selectedTableId === t.id;
                  const occupied = t.status === 'OCCUPIED';
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setOrderType('DINE_IN');
                        setSelectedTableId(t.id);
                      }}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        selected
                          ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/50'
                          : occupied
                            ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">{t.table_code}</span>
                        <span
                          className={`text-[10px] font-mono font-semibold ${
                            occupied ? 'text-amber-700 dark:text-amber-400' : 'text-teal-700 dark:text-teal-400'
                          }`}
                        >
                          {occupied ? 'TERISI' : 'KOSONG'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        <span>{t.capacity} pax · {t.zone}</span>
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Menu Picker */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Pilih Menu Hidangan &amp; Minuman
                </h2>
                <input
                  type="search"
                  value={menuSearch}
                  onChange={(e) => setMenuSearch(e.target.value)}
                  placeholder="Cari menu..."
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 w-48"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                {filteredMenu.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => addToCart(m)}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-teal-600 text-left flex items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-950/50 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{m.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {m.category} · <span className="font-mono">{m.sku}</span>
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold text-teal-700 dark:text-teal-400 shrink-0">
                      {formatIDR(m.sell_price)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Order Ticket Composer */}
          <form
            onSubmit={handleSubmitOrder}
            className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit"
          >
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Tiket Pesanan Baru
            </h2>

            <div className="grid grid-cols-3 gap-1.5">
              {(['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setOrderType(tp)}
                  className={`py-1.5 rounded-lg text-xs font-medium border ${
                    orderType === tp
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {tp === 'DINE_IN' ? 'Dine-In' : tp === 'TAKEAWAY' ? 'Takeaway' : 'Delivery'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {orderType === 'DINE_IN' && (
                <div>
                  <label htmlFor="fnb-table-sel" className="block text-[11px] font-medium mb-1">
                    Meja
                  </label>
                  <select
                    id="fnb-table-sel"
                    value={selectedTableId}
                    onChange={(e) => setSelectedTableId(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    {data.tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.table_code} ({t.zone})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className={orderType === 'DINE_IN' ? '' : 'col-span-2'}>
                <label htmlFor="fnb-cust" className="block text-[11px] font-medium mb-1">
                  Nama Tamu / Pemesan
                </label>
                <input
                  id="fnb-cust"
                  placeholder="Contoh: Ibu Sari / Meja 1"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>

            {/* Cart Items */}
            <div className="border-t border-b border-slate-200 dark:border-slate-800 py-3 space-y-2.5 max-h-64 overflow-y-auto">
              {cart.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">
                  Klik menu di sebelah kiri untuk menambahkan ke pesanan.
                </p>
              ) : (
                cart.map((c, idx) => (
                  <div key={c.productId} className="space-y-1 p-2 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-900 dark:text-white truncate">{c.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          min={1}
                          aria-label={`Qty ${c.name}`}
                          value={c.qty}
                          onChange={(e) =>
                            setCart((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, qty: Math.max(1, Number(e.target.value) || 1) } : row,
                              ),
                            )
                          }
                          className="w-12 px-1.5 py-0.5 text-xs font-mono text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <span className="font-mono font-semibold w-20 text-right">
                          {formatIDR(c.qty * c.unitPrice)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Hapus ${c.name}`}
                          className="text-slate-400 hover:text-red-600 p-0.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      placeholder="Catatan dapur (opsional, misal: Less Sugar / Pedas)"
                      value={c.kitchenNote}
                      onChange={(e) =>
                        setCart((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, kitchenNote: e.target.value } : row)),
                        )
                      }
                      className="w-full px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    />
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Jml Tamu</label>
                <input
                  type="number"
                  min={1}
                  value={guestCount}
                  onChange={(e) => setGuestCount(e.target.value)}
                  className="w-full px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Service (%)</label>
                <input
                  type="number"
                  min={0}
                  value={orderType === 'DINE_IN' ? servicePct : '0'}
                  disabled={orderType !== 'DINE_IN'}
                  onChange={(e) => setServicePct(e.target.value)}
                  className="w-full px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">PB1 Resto (%)</label>
                <input
                  type="number"
                  min={0}
                  value={pb1Pct}
                  onChange={(e) => setPb1Pct(e.target.value)}
                  className="w-full px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>

            <input
              placeholder="Catatan tambahan order..."
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />

            <div className="space-y-1 text-xs pt-1">
              <div className="flex justify-between text-slate-500">
                <span>Subtotal</span>
                <span className="font-mono">{formatIDR(subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>Service Charge + PB1</span>
                <span className="font-mono">{formatIDR(svcVal + pb1Val)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-white pt-1 border-t border-slate-200 dark:border-slate-800">
                <span>Estimasi Tagihan</span>
                <span className="font-mono text-teal-700 dark:text-teal-400">{formatIDR(estTotal)}</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={cart.length === 0}
              className="w-full py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <ChefHat className="w-4 h-4" />
              <span>Kirim Order ke Dapur (KDS)</span>
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: KITCHEN DISPLAY & SETTLEMENT */}
      {tab === 'kds' && (
        <div className="space-y-3">
          {data.orders.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              Belum ada pesanan F&amp;B.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {data.orders.map((o) => {
                const isPaid = o.payment_status === 'PAID';
                const nextKds =
                  o.kitchen_status === 'QUEUED'
                    ? 'PREPARING'
                    : o.kitchen_status === 'PREPARING'
                      ? 'READY'
                      : o.kitchen_status === 'READY'
                        ? 'SERVED'
                        : null;
                return (
                  <div
                    key={o.id}
                    className={`p-4 rounded-xl border bg-white dark:bg-slate-900 space-y-3 ${
                      isPaid
                        ? 'border-slate-200 dark:border-slate-800'
                        : 'border-amber-300 dark:border-amber-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                            {o.order_no}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-semibold">
                            {o.order_type}
                            {o.table_code ? ` · ${o.table_code}` : ''}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {o.customer_name} ({o.guest_count} tamu)
                        </p>
                      </div>
                      <div className="text-right">
                        <span
                          className={`text-[11px] font-mono font-semibold ${
                            o.kitchen_status === 'READY' || o.kitchen_status === 'SERVED'
                              ? 'text-teal-700 dark:text-teal-400'
                              : 'text-amber-600'
                          }`}
                        >
                          DAPUR: {o.kitchen_status}
                        </span>
                        <p className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                          {formatIDR(o.grand_total)}
                        </p>
                      </div>
                    </div>

                    <ul className="space-y-1 text-xs">
                      {o.items.map((it) => (
                        <li key={it.id} className="flex justify-between gap-2">
                          <span>
                            <span className="font-mono font-semibold">{it.qty}x</span> {it.product_name}
                            {it.kitchen_note ? (
                              <span className="text-amber-700 dark:text-amber-400 ml-1">({it.kitchen_note})</span>
                            ) : null}
                          </span>
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {formatIDR(it.line_total)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openPrintFnbBill(o)}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Cetak Bill</span>
                        </button>
                        {nextKds && !isPaid && (
                          <button
                            type="button"
                            onClick={() => handleUpdateKds(o.id, nextKds)}
                            className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-medium hover:bg-amber-50 dark:hover:bg-amber-950/30"
                          >
                            Set {nextKds}
                          </button>
                        )}
                      </div>

                      {isPaid ? (
                        <span className="text-[11px] font-mono font-semibold text-teal-700 dark:text-teal-400">
                          LUNAS ({o.payment_method}) · {o.journal_no}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Metode bayar ${o.order_no}`}
                            value={payMethodByOrder[o.id] || 'CASH'}
                            onChange={(e) =>
                              setPayMethodByOrder((prev) => ({ ...prev, [o.id]: e.target.value }))
                            }
                            className="px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          >
                            <option value="CASH">TUNAI</option>
                            <option value="QRIS">QRIS</option>
                            <option value="CARD">KARTU</option>
                            <option value="TRANSFER">TRANSFER</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleSettleOrder(o)}
                            className="px-3 py-1 rounded bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold flex items-center gap-1"
                          >
                            <CreditCard className="w-3 h-3" />
                            <span>Bayar &amp; Posting</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MENU & FOOD COST */}
      {tab === 'menu' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <h2 className="font-display text-sm font-semibold mb-3">Katalog Menu &amp; Analisis Food Cost</h2>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2 pr-2 font-medium">SKU</th>
                  <th className="py-2 pr-2 font-medium">Nama Menu</th>
                  <th className="py-2 pr-2 font-medium">Sumber HPP &amp; Stok</th>
                  <th className="py-2 pr-2 font-medium text-right">Food Cost (HPP)</th>
                  <th className="py-2 pr-2 font-medium text-right">Harga Jual</th>
                  <th className="py-2 pr-2 font-medium text-right">Margin</th>
                  <th className="py-2 font-medium text-right">Resep</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.menu.map((m) => {
                  const effectiveHpp = m.recipe_hpp ?? m.avg_cost;
                  const marginPct =
                    m.sell_price > 0 ? Math.round(((m.sell_price - effectiveHpp) / m.sell_price) * 100) : 0;
                  return (
                    <tr key={m.id}>
                      <td className="py-2 pr-2 font-mono">{m.sku}</td>
                      <td className="py-2 pr-2">
                        <p className="font-medium text-slate-900 dark:text-white">{m.name}</p>
                        <p className="text-[11px] text-slate-500">{m.category}</p>
                      </td>
                      <td className="py-2 pr-2 text-[11px]">
                        {m.has_recipe ? (
                          <span className="font-medium text-teal-700 dark:text-teal-400">
                            Resep Aktif ({m.max_servings_from_stock !== null ? `±${m.max_servings_from_stock} porsi` : 'Non-Stok'})
                          </span>
                        ) : (
                          <span className="text-slate-500">Manual / Master Produk</span>
                        )}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">{formatIDR(effectiveHpp)}</td>
                      <td className="py-2 pr-2 text-right font-mono font-semibold">{formatIDR(m.sell_price)}</td>
                      <td className="py-2 pr-2 text-right font-mono text-teal-700 dark:text-teal-400">{marginPct}%</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedHppMenuId(m.id);
                            setTab('hpp');
                          }}
                          className="px-2.5 py-1 rounded border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-400 text-[11px] font-medium hover:bg-teal-50 dark:hover:bg-teal-950/30"
                        >
                          Atur HPP
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleCreateMenu}
            className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 h-fit"
          >
            <h3 className="font-display text-sm font-semibold flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-teal-600" />
              <span>Tambah Menu Restoran / Kafe</span>
            </h3>
            <div>
              <label htmlFor="fnb-m-sku" className="block text-[11px] font-medium mb-1">Kode Menu / SKU</label>
              <input
                id="fnb-m-sku"
                placeholder="MENU-001 (Otomatis jika kosong)"
                value={menuSku}
                onChange={(e) => setMenuSku(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="fnb-m-name" className="block text-[11px] font-medium mb-1">Nama Hidangan / Minuman *</label>
              <input
                id="fnb-m-name"
                required
                placeholder="Nasi Goreng Spesial Nusantara"
                value={menuName}
                onChange={(e) => setMenuName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="fnb-m-cat" className="block text-[11px] font-medium mb-1">Kategori</label>
              <select
                id="fnb-m-cat"
                value={menuCategory}
                onChange={(e) => setMenuCategory(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="Food">Food / Makanan</option>
                <option value="Beverage">Beverage / Minuman</option>
                <option value="Coffee">Coffee &amp; Espresso</option>
                <option value="Pastry">Pastry &amp; Dessert</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="fnb-m-cost" className="block text-[11px] font-medium mb-1">Food Cost (Rp)</label>
                <input
                  id="fnb-m-cost"
                  type="number"
                  min={0}
                  value={menuCost}
                  onChange={(e) => setMenuCost(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="fnb-m-price" className="block text-[11px] font-medium mb-1">Harga Jual (Rp) *</label>
                <input
                  id="fnb-m-price"
                  type="number"
                  min={1}
                  required
                  value={menuPrice}
                  onChange={(e) => setMenuPrice(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={menuTrackStock}
                onChange={(e) => setMenuTrackStock(e.target.checked)}
              />
              <span>Lacak stok fisik produk jadi (mis. minuman kemasan)</span>
            </label>
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold">
              Simpan Menu Baru
            </button>
          </form>
        </div>
      )}

      {/* TAB 4: HPP CALCULATOR & INVENTORY-LINKED RECIPE COMPOSITION */}
      {tab === 'hpp' && (
        <FnbHppCalculator
          companyId={companyId}
          menuItems={data.menu}
          inventoryItems={data.inventoryItems}
          recipes={data.recipes}
          selectedMenuId={selectedHppMenuId}
          onSelectMenuId={setSelectedHppMenuId}
          onSaved={async (msg) => {
            setError('');
            setSuccess(msg);
            await loadFnb();
            onDataChanged();
          }}
          onError={(msg) => setError(msg)}
        />
      )}
    </div>
  );
};
